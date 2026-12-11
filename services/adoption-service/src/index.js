// adoption-service: the adoption application workflow (pending -> approved | rejected | cancelled).
//  - RabbitMQ: publishes adoption.* messages to the `adoptions` topic exchange (work for notification-service)
//  - Kafka:    publishes the same facts to `adoption-events` (catalog-service + stats-service react to them)
import pg from 'pg';
import { createApp, finalize, ah, HttpError, requireAuth, retry, onShutdown, logger, parseId } from './shared/lib.js';
import { createKafka, createProducer, ensureTopics, envelope, publishEvent, TOPICS } from './shared/kafka.js';
import { connectRabbit, EXCHANGE } from './shared/rabbit.js';

const SERVICE = 'adoption-service';
const log = logger(SERVICE);
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const kafka = createKafka(SERVICE);
const producer = createProducer(kafka);
let channel; // RabbitMQ confirm channel

const HOME_TYPES = ['apartment', 'house', 'house-with-garden', 'farm'];
const DECISIONS = ['approved', 'rejected'];

async function migrate() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS applications (
      id              SERIAL PRIMARY KEY,
      cat_id          INT  NOT NULL,
      cat_name        TEXT NOT NULL,
      applicant_id    TEXT NOT NULL,
      applicant_name  TEXT NOT NULL,
      applicant_email TEXT NOT NULL,
      message         TEXT NOT NULL,
      home_type       TEXT NOT NULL,
      has_other_pets  BOOLEAN NOT NULL DEFAULT false,
      status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
      review_note     TEXT,
      reviewed_by     TEXT,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_pending_application_per_cat_and_user
      ON applications (cat_id, applicant_id) WHERE status = 'pending';`);
}

function toDto(row) {
  return {
    id: row.id,
    catId: row.cat_id,
    catName: row.cat_name,
    applicant: { id: row.applicant_id, name: row.applicant_name, email: row.applicant_email },
    message: row.message,
    homeType: row.home_type,
    hasOtherPets: row.has_other_pets,
    status: row.status,
    reviewNote: row.review_note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// ---------------------------------------------------------------- messaging

function publishToRabbit(routingKey, event) {
  return new Promise((resolve, reject) => {
    channel.publish(
      EXCHANGE,
      routingKey,
      Buffer.from(JSON.stringify(event)),
      { persistent: true, contentType: 'application/json', messageId: event.id, type: event.type, timestamp: Date.now() },
      (err) => (err ? reject(err) : resolve()), // broker confirm
    );
  });
}

/**
 * One business fact, two channels:
 *  - RabbitMQ: a message to be *processed* (notify people), consumed once by any notification replica.
 *  - Kafka:    an immutable event in a replayable log, read independently by every interested service.
 * (A production system would use the transactional outbox pattern to make DB write + publish atomic.)
 */
async function announce(type, row) {
  const event = envelope(type, SERVICE, toDto(row));
  await Promise.all([
    publishToRabbit(type, event),
    publishEvent(producer, TOPICS.ADOPTION_EVENTS, row.cat_id, event),
  ]);
  log.info(`${type} #${row.id} (${row.cat_name}, ${row.applicant_email})`);
}

async function fetchCat(catId) {
  const res = await fetch(`${process.env.CATALOG_URL}/${catId}`, {
    headers: { 'X-Internal-Call': SERVICE },
    signal: AbortSignal.timeout(5000),
  });
  if (res.status === 404) throw new HttpError(404, 'Cat not found');
  if (!res.ok) throw new HttpError(503, 'Catalog is unavailable, please try again');
  return res.json();
}

// ---------------------------------------------------------------- REST API

const app = createApp(SERVICE);

app.post('/', requireAuth('adopter'), ah(async (req, res) => {
  const catId = parseId(req.body?.catId);
  const message = String(req.body?.message ?? '').trim();
  const homeType = req.body?.homeType;
  const hasOtherPets = Boolean(req.body?.hasOtherPets);

  if (message.length < 10 || message.length > 1000) throw new HttpError(400, 'Tell us a bit more (10-1000 characters)');
  if (!HOME_TYPES.includes(homeType)) throw new HttpError(400, `homeType must be one of ${HOME_TYPES.join(', ')}`);

  const cat = await fetchCat(catId);
  if (cat.status !== 'available') throw new HttpError(409, `${cat.name} has already been adopted`);

  let row;
  try {
    ({ rows: [row] } = await pool.query(
      `INSERT INTO applications (cat_id, cat_name, applicant_id, applicant_name, applicant_email, message, home_type, has_other_pets)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [cat.id, cat.name, req.user.sub, req.user.name, req.user.email, message, homeType, hasOtherPets],
    ));
  } catch (err) {
    if (err.code === '23505') throw new HttpError(409, `You already have a pending application for ${cat.name}`);
    throw err;
  }

  await announce('adoption.requested', row);
  res.status(201).json(toDto(row));
}));

app.get('/mine', requireAuth(), ah(async (req, res) => {
  const { rows } = await pool.query(
    'SELECT * FROM applications WHERE applicant_id = $1 ORDER BY created_at DESC',
    [req.user.sub],
  );
  res.json(rows.map(toDto));
}));

app.get('/', requireAuth('staff'), ah(async (req, res) => {
  const params = [];
  let where = '';
  if (req.query.status && req.query.status !== 'all') {
    params.push(req.query.status);
    where = 'WHERE status = $1';
  }
  const { rows } = await pool.query(
    `SELECT * FROM applications ${where} ORDER BY (status = 'pending') DESC, created_at DESC LIMIT 200`,
    params,
  );
  res.json(rows.map(toDto));
}));

// Staff decision. Approving one application automatically rejects the other pending ones for the same cat.
app.patch('/:id', requireAuth('staff'), ah(async (req, res) => {
  const id = parseId(req.params.id);
  const { decision } = req.body ?? {};
  const note = req.body?.note ? String(req.body.note).trim().slice(0, 500) : null;
  if (!DECISIONS.includes(decision)) throw new HttpError(400, `decision must be one of ${DECISIONS.join(', ')}`);

  const client = await pool.connect();
  let decided;
  let autoRejected = [];
  try {
    await client.query('BEGIN');
    const { rows: [current] } = await client.query('SELECT cat_id FROM applications WHERE id = $1', [id]);
    if (!current) throw new HttpError(404, 'Application not found');

    // One decision per cat at a time, so two staff members cannot approve two adopters concurrently.
    await client.query('SELECT pg_advisory_xact_lock($1)', [current.cat_id]);
    const { rows: [app] } = await client.query('SELECT * FROM applications WHERE id = $1 FOR UPDATE', [id]);
    if (app.status !== 'pending') throw new HttpError(409, `Application is already ${app.status}`);

    ({ rows: [decided] } = await client.query(
      `UPDATE applications SET status = $2, review_note = $3, reviewed_by = $4, updated_at = now()
       WHERE id = $1 RETURNING *`,
      [id, decision, note, req.user.sub],
    ));

    if (decision === 'approved') {
      ({ rows: autoRejected } = await client.query(
        `UPDATE applications SET status = 'rejected', review_note = $3, reviewed_by = $4, updated_at = now()
         WHERE cat_id = $1 AND id <> $2 AND status = 'pending' RETURNING *`,
        [app.cat_id, id, `${app.cat_name} has been adopted by another applicant`, req.user.sub],
      ));
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  await announce(`adoption.${decision}`, decided);
  for (const row of autoRejected) await announce('adoption.rejected', row);
  res.json(toDto(decided));
}));

// Adopter withdraws their own pending application.
app.delete('/:id', requireAuth(), ah(async (req, res) => {
  const { rows } = await pool.query(
    `UPDATE applications SET status = 'cancelled', updated_at = now()
     WHERE id = $1 AND applicant_id = $2 AND status = 'pending' RETURNING *`,
    [parseId(req.params.id), req.user.sub],
  );
  if (!rows.length) throw new HttpError(404, 'No pending application of yours with this id');
  await announce('adoption.cancelled', rows[0]);
  res.json(toDto(rows[0]));
}));

finalize(app, SERVICE);

// ---------------------------------------------------------------- startup

await retry(migrate, { name: 'postgres' });
await retry(() => ensureTopics(kafka), { name: 'kafka' });
await producer.connect();

const rabbit = await retry(() => connectRabbit(), { name: 'rabbitmq' });
channel = await rabbit.createConfirmChannel();
await channel.assertExchange(EXCHANGE, 'topic', { durable: true });

const server = app.listen(Number(process.env.PORT ?? 3000), () => log.info('listening'));

onShutdown(async () => {
  server.close();
  await producer.disconnect();
  await pool.end();
});
