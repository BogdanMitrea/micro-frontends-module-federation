// notification-service: real-time notifications for the web app.
//
//   RabbitMQ (adoption.*) ─┐                         ┌─> replica 1 ──ws──> browsers connected to replica 1
//                          ├─> dispatch() ─> Redis ──┤
//   Kafka (cat-events) ────┘     (one replica)  pub/sub └─> replica 2 ──ws──> browsers connected to replica 2
//
// Brokers deliver each message to ONE replica (competing consumers), but the user may be connected
// to ANY replica. Redis pub/sub fans the notification out to all replicas, and each one pushes it to
// its own local sockets. That is what makes the WebSocket tier horizontally scalable without sticky sessions.
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { createClient } from 'redis';
import { createApp, finalize, ah, optionalAuth, retry, onShutdown, logger, verifyToken, INSTANCE } from './shared/lib.js';
import { createKafka, ensureTopics, TOPICS } from './shared/kafka.js';
import { connectRabbit, EXCHANGE, DEAD_LETTER_EXCHANGE } from './shared/rabbit.js';

const SERVICE = 'notification-service';
const log = logger(SERVICE);
const CHANNEL = 'notifications';
const QUEUE = 'notification-service.adoptions';
const DEAD_LETTER_QUEUE = 'notification-service.adoptions.dead-letter';
const HISTORY_SIZE = 50;

const redis = createClient({ url: process.env.REDIS_URL });
const subscriber = redis.duplicate();
const kafka = createKafka(SERVICE);
const consumer = kafka.consumer({ groupId: SERVICE });

/** @type {Map<import('ws').WebSocket, {sub?: string, role: string, name?: string}>} */
const sockets = new Map();

// ---------------------------------------------------------------- dispatch (runs on the replica that got the message)

const historyKeys = (target) =>
  target.all ? ['notif:all'] : [target.userId && `notif:user:${target.userId}`, target.role && `notif:role:${target.role}`].filter(Boolean);

async function dispatch(target, { type, title, body, data }) {
  const notification = { id: randomUUID(), type, title, body, data, createdAt: new Date().toISOString() };
  const json = JSON.stringify(notification);
  const multi = redis.multi();
  for (const key of historyKeys(target)) multi.lPush(key, json).lTrim(key, 0, HISTORY_SIZE - 1);
  multi.publish(CHANNEL, JSON.stringify({ target, notification, origin: INSTANCE }));
  await multi.exec();
}

function sendEmail(to, subject) {
  // Stand-in for a real mail provider; keeps the demo self-contained.
  log.info(`email to ${to}: "${subject}"`);
}

// ---------------------------------------------------------------- RabbitMQ: adoption workflow messages

async function handleAdoptionMessage(event) {
  const a = event.data;
  const user = { userId: a.applicant.id };
  const staff = { role: 'staff' };
  const data = { applicationId: a.id, catId: a.catId };

  switch (event.type) {
    case 'adoption.requested':
      await dispatch(user, { type: event.type, title: 'Application received', body: `Your application for ${a.catName} has been received and is awaiting review.`, data });
      await dispatch(staff, { type: event.type, title: 'New adoption application', body: `${a.applicant.name} wants to adopt ${a.catName}.`, data });
      sendEmail(a.applicant.email, `Application received: ${a.catName}`);
      break;
    case 'adoption.approved':
      await dispatch(user, { type: event.type, title: 'Application approved', body: `Your application to adopt ${a.catName} has been approved. The shelter will contact you to arrange the handover.`, data });
      await dispatch(staff, { type: event.type, title: 'Application approved', body: `${a.applicant.name}'s application for ${a.catName} was approved.`, data });
      sendEmail(a.applicant.email, `Application approved: ${a.catName}`);
      break;
    case 'adoption.rejected':
      await dispatch(user, { type: event.type, title: 'Application update', body: `Your application for ${a.catName} was not approved.${a.reviewNote ? ` ${a.reviewNote}` : ''}`, data });
      sendEmail(a.applicant.email, `Update on your application for ${a.catName}`);
      break;
    case 'adoption.cancelled':
      await dispatch(staff, { type: event.type, title: 'Application withdrawn', body: `${a.applicant.name} withdrew their application for ${a.catName}.`, data });
      break;
    default:
      log.info(`ignoring ${event.type}`);
  }
}

async function startRabbitConsumer() {
  const conn = await connectRabbit();
  const ch = await conn.createChannel();
  await ch.assertExchange(EXCHANGE, 'topic', { durable: true });
  await ch.assertExchange(DEAD_LETTER_EXCHANGE, 'fanout', { durable: true });
  await ch.assertQueue(DEAD_LETTER_QUEUE, { durable: true });
  await ch.bindQueue(DEAD_LETTER_QUEUE, DEAD_LETTER_EXCHANGE, '');
  await ch.assertQueue(QUEUE, { durable: true, arguments: { 'x-dead-letter-exchange': DEAD_LETTER_EXCHANGE } });
  await ch.bindQueue(QUEUE, EXCHANGE, 'adoption.*');
  await ch.prefetch(10);

  await ch.consume(QUEUE, async (msg) => {
    if (!msg) return;
    try {
      await handleAdoptionMessage(JSON.parse(msg.content.toString()));
      ch.ack(msg);
    } catch (err) {
      log.error(`failed to handle ${msg.fields.routingKey}, dead-lettering:`, err.message);
      ch.nack(msg, false, false); // -> dead-letter queue, inspectable in the RabbitMQ UI
    }
  });
}

// ---------------------------------------------------------------- Kafka: catalog events (broadcast to everyone)

async function handleCatEvent({ message }) {
  const event = JSON.parse(message.value.toString());
  const c = event.data;
  const data = { catId: c.catId };
  if (event.type === 'cat.listed') {
    await dispatch({ all: true }, { type: event.type, title: 'New cat available', body: `${c.name} (${c.breed}) is now available for adoption.`, data });
  } else if (event.type === 'cat.adopted') {
    await dispatch({ all: true }, { type: event.type, title: 'Cat adopted', body: `${c.name} has been adopted.`, data });
  }
}

// ---------------------------------------------------------------- delivery (runs on EVERY replica)

function matches(target, user) {
  if (target.all) return true;
  if (target.userId && target.userId === user.sub) return true;
  if (target.role && target.role === user.role) return true;
  return false;
}

function deliverLocally(raw) {
  const { target, notification, origin } = JSON.parse(raw);
  const frame = JSON.stringify({ type: 'notification', notification, deliveredBy: INSTANCE, dispatchedBy: origin });
  let count = 0;
  for (const [ws, user] of sockets) {
    if (ws.readyState === ws.OPEN && matches(target, user)) {
      ws.send(frame);
      count++;
    }
  }
  if (count) log.info(`delivered "${notification.title}" to ${count} local socket(s)`);
}

// ---------------------------------------------------------------- HTTP + WebSocket server

const app = createApp(SERVICE);

// Recent notifications for the current user (or public ones for guests).
app.get('/history', optionalAuth, ah(async (req, res) => {
  const keys = ['notif:all'];
  if (req.user) keys.push(`notif:user:${req.user.sub}`, `notif:role:${req.user.role}`);
  const lists = await Promise.all(keys.map((k) => redis.lRange(k, 0, HISTORY_SIZE - 1)));
  const items = lists.flat().map((s) => JSON.parse(s)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json(items.slice(0, 30));
}));

finalize(app, SERVICE);

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

// Authenticate during the HTTP upgrade: browsers cannot set headers on WebSockets, so the JWT
// comes as ?token=. No token = guest (public broadcasts only); a bad token is rejected with 401.
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://internal');
  if (url.pathname !== '/ws') return socket.destroy();

  let user = { role: 'guest' };
  const token = url.searchParams.get('token');
  if (token) {
    try {
      user = verifyToken(token);
    } catch {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      return socket.destroy();
    }
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, user));
});

wss.on('connection', (ws, user) => {
  sockets.set(ws, user);
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('close', () => sockets.delete(ws));
  ws.send(JSON.stringify({ type: 'welcome', instance: INSTANCE, role: user.role }));
  log.info(`socket connected (${user.role}${user.email ? ` ${user.email}` : ''}), ${sockets.size} local`);
});

// Heartbeat: drop dead connections and keep idle ones alive through the proxy.
const heartbeat = setInterval(() => {
  for (const ws of sockets.keys()) {
    if (!ws.isAlive) {
      ws.terminate();
      sockets.delete(ws);
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 25_000);

// ---------------------------------------------------------------- startup

await retry(() => redis.connect(), { name: 'redis' });
await subscriber.connect();
await subscriber.subscribe(CHANNEL, deliverLocally);

await retry(startRabbitConsumer, { name: 'rabbitmq' });

await retry(() => ensureTopics(kafka), { name: 'kafka' });
await consumer.connect();
await consumer.subscribe({ topic: TOPICS.CAT_EVENTS });
await consumer.run({ eachMessage: handleCatEvent });

server.listen(Number(process.env.PORT ?? 3000), () => log.info('listening (HTTP + WebSocket /ws)'));

onShutdown(async () => {
  clearInterval(heartbeat);
  for (const ws of sockets.keys()) ws.close(1012, 'Service restarting'); // clients reconnect to another replica
  server.close();
  await consumer.disconnect();
  await subscriber.quit();
  await redis.quit();
});
