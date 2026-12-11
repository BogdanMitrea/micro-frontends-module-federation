// stats-service: analytics built purely from the Kafka event log (a read model / projection).
// It never calls the other services: replaying the topics from the beginning rebuilds every number.
import { createClient } from 'redis';
import { createApp, finalize, ah, requireAuth, retry, onShutdown, logger } from './shared/lib.js';
import { createKafka, ensureTopics, TOPICS } from './shared/kafka.js';

const SERVICE = 'stats-service';
const log = logger(SERVICE);
const redis = createClient({ url: process.env.REDIS_URL });
const kafka = createKafka(SERVICE);
const consumer = kafka.consumer({ groupId: SERVICE });

const K = {
  counters: 'stats:counters',
  breeds: 'stats:breeds',
  names: 'stats:cat:names',
  views: 'stats:views',
  wanted: 'stats:applications',
  daily: (day) => `stats:daily:${day}`,
  seen: (id) => `stats:seen:${id}`,
};

async function project({ message }) {
  const event = JSON.parse(message.value.toString());

  // Kafka is at-least-once: skip events we've already counted.
  const fresh = await redis.set(K.seen(event.id), '1', { NX: true, EX: 30 * 24 * 3600 });
  if (!fresh) return;

  const d = event.data;
  const m = redis.multi();
  m.hIncrBy(K.daily(event.occurredAt.slice(0, 10)), event.type, 1);
  m.expire(K.daily(event.occurredAt.slice(0, 10)), 60 * 24 * 3600);

  switch (event.type) {
    case 'cat.listed':
      m.hIncrBy(K.counters, 'listed', 1);
      m.hIncrBy(K.breeds, d.breed, 1);
      m.hSet(K.names, String(d.catId), d.name);
      break;
    case 'cat.viewed':
      m.hIncrBy(K.counters, 'views', 1);
      m.zIncrBy(K.views, 1, String(d.catId));
      m.hSet(K.names, String(d.catId), d.name);
      break;
    case 'cat.adopted': {
      const hours = (new Date(d.adoptedAt) - new Date(d.listedAt)) / 3_600_000;
      m.hIncrBy(K.counters, 'adopted', 1);
      m.hIncrByFloat(K.counters, 'hoursToAdoption', Math.max(0, hours));
      break;
    }
    case 'cat.removed':
      m.hIncrBy(K.counters, 'removed', 1);
      break;
    case 'adoption.requested':
      m.hIncrBy(K.counters, 'applications', 1);
      m.zIncrBy(K.wanted, 1, String(d.catId));
      m.hSet(K.names, String(d.catId), d.catName);
      break;
    case 'adoption.approved':
    case 'adoption.rejected':
    case 'adoption.cancelled':
      m.hIncrBy(K.counters, event.type.split('.')[1], 1);
      break;
    default:
      break;
  }
  await m.exec();
}

async function top(key, names, n = 5) {
  const rows = await redis.zRangeWithScores(key, 0, n - 1, { REV: true });
  return rows.map((r) => ({ catId: Number(r.value), name: names[r.value] ?? `#${r.value}`, count: r.score }));
}

const app = createApp(SERVICE);

app.get('/', requireAuth('staff'), ah(async (req, res) => {
  const [counters, breeds, names] = await Promise.all([redis.hGetAll(K.counters), redis.hGetAll(K.breeds), redis.hGetAll(K.names)]);
  const n = (k) => Number(counters[k] ?? 0);

  const days = [...Array(7)].map((_, i) => new Date(Date.now() - (6 - i) * 86_400_000).toISOString().slice(0, 10));
  const daily = await Promise.all(days.map((day) => redis.hGetAll(K.daily(day))));

  const decided = n('approved') + n('rejected');
  res.json({
    totals: {
      listed: n('listed'),
      adopted: n('adopted'),
      available: n('listed') - n('adopted') - n('removed'),
      views: n('views'),
      applications: n('applications'),
      approved: n('approved'),
      rejected: n('rejected'),
      cancelled: n('cancelled'),
    },
    approvalRate: decided ? n('approved') / decided : null,
    avgHoursToAdoption: n('adopted') ? n('hoursToAdoption') / n('adopted') : null,
    breeds: Object.entries(breeds).map(([breed, count]) => ({ breed, count: Number(count) })).sort((a, b) => b.count - a.count),
    mostViewed: await top(K.views, names),
    mostWanted: await top(K.wanted, names),
    last7Days: days.map((date, i) => ({
      date,
      views: Number(daily[i]['cat.viewed'] ?? 0),
      applications: Number(daily[i]['adoption.requested'] ?? 0),
      adoptions: Number(daily[i]['cat.adopted'] ?? 0),
    })),
  });
}));

finalize(app, SERVICE);

await retry(() => redis.connect(), { name: 'redis' });
await retry(() => ensureTopics(kafka), { name: 'kafka' });
await consumer.connect();
await consumer.subscribe({ topics: [TOPICS.CAT_EVENTS, TOPICS.ADOPTION_EVENTS], fromBeginning: true });
await consumer.run({ eachMessage: project });

const server = app.listen(Number(process.env.PORT ?? 3000), () => log.info('listening'));

onShutdown(async () => {
  server.close();
  await consumer.disconnect();
  await redis.quit();
});
