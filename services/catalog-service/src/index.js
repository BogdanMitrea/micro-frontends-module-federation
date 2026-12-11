// catalog-service: the cats. Runs as several replicas behind the nginx load balancer.
//  - REST: browse (public), manage cats (staff)
//  - Kafka producer: cat.listed / cat.viewed / cat.adopted / cat.removed  -> topic cat-events
//  - Kafka consumer: adoption.approved                                   <- topic adoption-events
//  - FaaS client: photos are resized by the image-processor function
import pg from 'pg';
import { createApp, finalize, ah, HttpError, requireAuth, retry, onShutdown, logger, parseId, INSTANCE } from './shared/lib.js';
import { createKafka, createProducer, ensureTopics, envelope, publishEvent, TOPICS } from './shared/kafka.js';

const SERVICE = 'catalog-service';
const log = logger(SERVICE);
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const kafka = createKafka(SERVICE);
const producer = createProducer(kafka);
const consumer = kafka.consumer({ groupId: SERVICE });

const SEXES = ['male', 'female'];
const SEED_CATS = [
  { name: 'Miso', breed: 'Tabby', ageMonths: 8, sex: 'female', color: 'brown', tags: ['playful', 'affectionate'], description: 'Young and energetic. Enjoys interactive play and adapts well to new environments.' },
  { name: 'Pixel', breed: 'Siamese', ageMonths: 24, sex: 'male', color: 'cream', tags: ['vocal', 'social'], description: 'Very social and vocal. Prefers a household where someone is home for most of the day.' },
  { name: 'Biscuit', breed: 'Maine Coon', ageMonths: 36, sex: 'male', color: 'ginger', tags: ['calm', 'good with children'], description: 'Large and even-tempered. Has lived with children and dogs without issues.' },
  { name: 'Luna', breed: 'Bombay', ageMonths: 14, sex: 'female', color: 'black', tags: ['shy', 'indoor'], description: 'Reserved with new people and needs a quiet adjustment period. Best suited to an indoor home.' },
  { name: 'Mochi', breed: 'Ragdoll', ageMonths: 5, sex: 'female', color: 'white', tags: ['kitten', 'affectionate'], description: 'Five-month-old kitten, fully vaccinated. Comfortable being handled.' },
  { name: 'Pumpkin', breed: 'British Shorthair', ageMonths: 60, sex: 'male', color: 'grey', tags: ['calm', 'senior'], description: 'Senior cat with a calm temperament. Well suited to a quiet household.' },
  { name: 'Nimbus', breed: 'Persian', ageMonths: 48, sex: 'female', color: 'white', tags: ['long-haired', 'indoor'], description: 'Long coat that requires daily grooming. Prefers a calm, indoor environment.' },
];

// ---------------------------------------------------------------- persistence

async function migrateAndSeed() {
  const client = await pool.connect();
  try {
    // Several replicas start at the same time: serialize schema creation + seeding.
    await client.query('SELECT pg_advisory_lock(4242)');
    await client.query(`
      CREATE TABLE IF NOT EXISTS cats (
        id          SERIAL PRIMARY KEY,
        name        TEXT NOT NULL,
        breed       TEXT NOT NULL,
        age_months  INT  NOT NULL CHECK (age_months >= 0),
        sex         TEXT NOT NULL CHECK (sex IN ('male', 'female')),
        color       TEXT,
        description TEXT NOT NULL DEFAULT '',
        tags        TEXT[] NOT NULL DEFAULT '{}',
        status      TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'adopted')),
        photo       BYTEA,
        thumbnail   BYTEA,
        photo_type  TEXT,
        created_by  TEXT,
        adopted_by  TEXT,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
        adopted_at  TIMESTAMPTZ
      )`);

    const { rows } = await client.query('SELECT count(*)::int AS n FROM cats');
    if (rows[0].n > 0) return;

    for (const cat of SEED_CATS) {
      const { rows: [row] } = await client.query(
        `INSERT INTO cats (name, breed, age_months, sex, color, description, tags, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'seed') RETURNING ${COLUMNS}`,
        [cat.name, cat.breed, cat.ageMonths, cat.sex, cat.color, cat.description, cat.tags],
      );
      await emitCatEvent('cat.listed', row);
    }
    log.info(`seeded ${SEED_CATS.length} cats`);
  } finally {
    await client.query('SELECT pg_advisory_unlock(4242)').catch(() => {});
    client.release();
  }
}

// Never select the image blobs in list queries.
const COLUMNS = `id, name, breed, age_months, sex, color, description, tags, status,
  created_at, updated_at, adopted_at, (photo IS NOT NULL) AS has_photo`;

function toDto(row) {
  const v = new Date(row.updated_at).getTime();
  return {
    id: row.id,
    name: row.name,
    breed: row.breed,
    ageMonths: row.age_months,
    sex: row.sex,
    color: row.color,
    description: row.description,
    tags: row.tags,
    status: row.status,
    createdAt: row.created_at,
    adoptedAt: row.adopted_at,
    photoUrl: row.has_photo ? `/api/cats/${row.id}/photo?v=${v}` : null,
    thumbnailUrl: row.has_photo ? `/api/cats/${row.id}/thumbnail?v=${v}` : null,
  };
}

async function findCat(id) {
  const { rows } = await pool.query(`SELECT ${COLUMNS} FROM cats WHERE id = $1`, [id]);
  if (!rows.length) throw new HttpError(404, 'Cat not found');
  return rows[0];
}

// ---------------------------------------------------------------- events

function catEventData(row) {
  return {
    catId: row.id,
    name: row.name,
    breed: row.breed,
    ageMonths: row.age_months,
    sex: row.sex,
    listedAt: row.created_at,
    adoptedAt: row.adopted_at ?? undefined,
  };
}

async function emitCatEvent(type, row, extra = {}) {
  await publishEvent(producer, TOPICS.CAT_EVENTS, row.id, envelope(type, SERVICE, { ...catEventData(row), ...extra }));
}

async function onAdoptionEvent({ message }) {
  const event = JSON.parse(message.value.toString());
  if (event.type !== 'adoption.approved') return;

  // Idempotent: a redelivered event finds the cat already adopted and does nothing.
  const { rows } = await pool.query(
    `UPDATE cats SET status = 'adopted', adopted_at = now(), adopted_by = $2, updated_at = now()
     WHERE id = $1 AND status = 'available' RETURNING ${COLUMNS}`,
    [event.data.catId, event.data.applicant.id],
  );
  if (rows.length) {
    log.info(`cat ${rows[0].name} (#${rows[0].id}) adopted`);
    await emitCatEvent('cat.adopted', rows[0], { adopterId: event.data.applicant.id });
  }
}

// ---------------------------------------------------------------- FaaS: image-processor

/** Sends the uploaded photo to the image-processor function; returns a resized photo + thumbnail. */
async function processImage(dataUrl) {
  const match = /^data:image\/(png|jpe?g|webp|gif);base64,(.+)$/s.exec(dataUrl ?? '');
  if (!match) throw new HttpError(400, 'image must be a base64 data URL (png, jpeg, webp or gif)');

  const res = await fetch(process.env.IMAGE_FN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image: match[2] }),
    signal: AbortSignal.timeout(30_000),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok || out.errorMessage) {
    throw new HttpError(502, `image-processor failed: ${out.errorMessage ?? `HTTP ${res.status}`}`);
  }
  return {
    photo: Buffer.from(out.photo, 'base64'),
    thumbnail: Buffer.from(out.thumbnail, 'base64'),
    type: out.contentType,
  };
}

// ---------------------------------------------------------------- validation

function validateCat(body, { partial = false } = {}) {
  const out = {};
  const has = (k) => body[k] !== undefined;
  const need = (k) => !partial || has(k);

  if (need('name')) {
    const name = String(body.name ?? '').trim();
    if (name.length < 1 || name.length > 40) throw new HttpError(400, 'name must be 1-40 characters');
    out.name = name;
  }
  if (need('breed')) {
    const breed = String(body.breed ?? '').trim();
    if (breed.length < 2 || breed.length > 40) throw new HttpError(400, 'breed must be 2-40 characters');
    out.breed = breed;
  }
  if (need('ageMonths')) {
    const age = Number(body.ageMonths);
    if (!Number.isInteger(age) || age < 0 || age > 300) throw new HttpError(400, 'ageMonths must be an integer between 0 and 300');
    out.age_months = age;
  }
  if (need('sex')) {
    if (!SEXES.includes(body.sex)) throw new HttpError(400, `sex must be one of ${SEXES.join(', ')}`);
    out.sex = body.sex;
  }
  if (has('color')) out.color = String(body.color).trim().slice(0, 20) || null;
  if (has('description')) out.description = String(body.description).trim().slice(0, 1000);
  if (has('tags')) {
    if (!Array.isArray(body.tags)) throw new HttpError(400, 'tags must be an array');
    out.tags = body.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean).slice(0, 8);
  }
  return out;
}

// ---------------------------------------------------------------- REST API

const app = createApp(SERVICE, { jsonLimit: '12mb' });

// Public: list cats. Filters: ?status=available|adopted|all &breed= &sex= &q=
app.get('/', ah(async (req, res) => {
  const where = [];
  const params = [];
  const status = req.query.status ?? 'available';
  if (status !== 'all') {
    params.push(status);
    where.push(`status = $${params.length}`);
  }
  if (req.query.breed) {
    params.push(req.query.breed);
    where.push(`breed = $${params.length}`);
  }
  if (req.query.sex) {
    params.push(req.query.sex);
    where.push(`sex = $${params.length}`);
  }
  if (req.query.q) {
    params.push(`%${req.query.q}%`);
    where.push(`(name ILIKE $${params.length} OR description ILIKE $${params.length} OR array_to_string(tags, ' ') ILIKE $${params.length})`);
  }
  const { rows } = await pool.query(
    `SELECT ${COLUMNS} FROM cats ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY (status = 'available') DESC, created_at DESC`,
    params,
  );
  res.json({ servedBy: INSTANCE, cats: rows.map(toDto) });
}));

app.get('/breeds', ah(async (req, res) => {
  const { rows } = await pool.query('SELECT DISTINCT breed FROM cats ORDER BY breed');
  res.json(rows.map((r) => r.breed));
}));

app.get('/:id', ah(async (req, res) => {
  const cat = await findCat(parseId(req.params.id));
  // Internal service-to-service lookups (adoption-service) are not "views".
  if (!req.headers['x-internal-call']) {
    emitCatEvent('cat.viewed', cat).catch((err) => log.error('cat.viewed publish failed', err.message));
  }
  res.json(toDto(cat));
}));

for (const kind of ['photo', 'thumbnail']) {
  app.get(`/:id/${kind}`, ah(async (req, res) => {
    const { rows } = await pool.query(`SELECT ${kind} AS data, photo_type FROM cats WHERE id = $1`, [parseId(req.params.id)]);
    if (!rows[0]?.data) throw new HttpError(404, 'No photo');
    res.set('Content-Type', rows[0].photo_type ?? 'image/webp');
    res.set('Cache-Control', 'public, max-age=86400, immutable'); // URLs are versioned with ?v=
    res.send(rows[0].data);
  }));
}

// Staff: list a new cat (optionally with a photo).
app.post('/', requireAuth('staff'), ah(async (req, res) => {
  const cat = validateCat(req.body ?? {});
  let image = null;
  let warning;
  if (req.body?.image) {
    try {
      image = await processImage(req.body.image);
    } catch (err) {
      if (err.status === 400) throw err;
      // Degrade gracefully: the cat is still listed, the photo can be uploaded later.
      warning = `Cat saved without photo: ${err.message}`;
      log.error(warning);
    }
  }

  const { rows: [row] } = await pool.query(
    `INSERT INTO cats (name, breed, age_months, sex, color, description, tags, photo, thumbnail, photo_type, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING ${COLUMNS}`,
    [cat.name, cat.breed, cat.age_months, cat.sex, cat.color ?? null, cat.description ?? '', cat.tags ?? [],
      image?.photo ?? null, image?.thumbnail ?? null, image?.type ?? null, req.user.sub],
  );
  await emitCatEvent('cat.listed', row);
  res.status(201).json({ ...toDto(row), warning });
}));

app.patch('/:id', requireAuth('staff'), ah(async (req, res) => {
  const id = parseId(req.params.id);
  const fields = validateCat(req.body ?? {}, { partial: true });
  const keys = Object.keys(fields);
  if (!keys.length) throw new HttpError(400, 'Nothing to update');

  const sets = keys.map((k, i) => `${k} = $${i + 2}`);
  const { rows } = await pool.query(
    `UPDATE cats SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 RETURNING ${COLUMNS}`,
    [id, ...keys.map((k) => fields[k])],
  );
  if (!rows.length) throw new HttpError(404, 'Cat not found');
  res.json(toDto(rows[0]));
}));

app.put('/:id/photo', requireAuth('staff'), ah(async (req, res) => {
  const id = parseId(req.params.id);
  await findCat(id);
  const image = await processImage(req.body?.image);
  const { rows } = await pool.query(
    `UPDATE cats SET photo = $2, thumbnail = $3, photo_type = $4, updated_at = now() WHERE id = $1 RETURNING ${COLUMNS}`,
    [id, image.photo, image.thumbnail, image.type],
  );
  res.json(toDto(rows[0]));
}));

app.delete('/:id', requireAuth('staff'), ah(async (req, res) => {
  const { rows } = await pool.query(`DELETE FROM cats WHERE id = $1 RETURNING ${COLUMNS}`, [parseId(req.params.id)]);
  if (!rows.length) throw new HttpError(404, 'Cat not found');
  await emitCatEvent('cat.removed', rows[0]);
  res.status(204).end();
}));

finalize(app, SERVICE);

// ---------------------------------------------------------------- startup

await retry(() => ensureTopics(kafka), { name: 'kafka' });
await producer.connect();
await retry(migrateAndSeed, { name: 'postgres' });

await consumer.connect();
await consumer.subscribe({ topic: TOPICS.ADOPTION_EVENTS });
await consumer.run({ eachMessage: onAdoptionEvent });

const server = app.listen(Number(process.env.PORT ?? 3000), () => log.info('listening'));

onShutdown(async () => {
  server.close();
  await consumer.disconnect();
  await producer.disconnect();
  await pool.end();
});
