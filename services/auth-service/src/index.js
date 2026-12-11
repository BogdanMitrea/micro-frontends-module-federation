// auth-service: user accounts + JWT issuing. The only service that knows passwords.
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import { createApp, finalize, ah, HttpError, requireAuth, retry, onShutdown, logger, JWT, jwtSecret } from './shared/lib.js';

const SERVICE = 'auth-service';
const log = logger(SERVICE);
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Compared against when the email is unknown, so login takes the same time either way.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

async function migrate() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id            SERIAL PRIMARY KEY,
      email         TEXT UNIQUE NOT NULL,
      name          TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role          TEXT NOT NULL DEFAULT 'adopter' CHECK (role IN ('adopter', 'staff')),
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);

  const { SEED_STAFF_EMAIL: email, SEED_STAFF_PASSWORD: password } = process.env;
  if (email && password) {
    await pool.query(
      `INSERT INTO users (email, name, password_hash, role) VALUES ($1, $2, $3, 'staff') ON CONFLICT (email) DO NOTHING`,
      [email, 'Shelter Staff', await bcrypt.hash(password, 10)],
    );
  }
}

function issueToken(user) {
  return jwt.sign(
    { sub: String(user.id), email: user.email, name: user.name, role: user.role },
    jwtSecret(),
    {
      algorithm: JWT.algorithm,
      expiresIn: process.env.JWT_EXPIRES_IN ?? '2h',
      issuer: JWT.issuer,
      audience: JWT.audience,
    },
  );
}

const toPublicUser = (u) => ({ id: String(u.id), email: u.email, name: u.name, role: u.role });

const app = createApp(SERVICE);

app.post('/register', ah(async (req, res) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const name = String(req.body?.name ?? '').trim();
  const password = String(req.body?.password ?? '');

  if (!EMAIL_RE.test(email)) throw new HttpError(400, 'A valid email is required');
  if (name.length < 2 || name.length > 60) throw new HttpError(400, 'Name must be between 2 and 60 characters');
  if (password.length < 8) throw new HttpError(400, 'Password must be at least 8 characters');

  // Self-registration always creates adopters; staff accounts are provisioned by the shelter.
  const { rows } = await pool.query(
    `INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO NOTHING RETURNING *`,
    [email, name, await bcrypt.hash(password, 10)],
  );
  if (!rows.length) throw new HttpError(409, 'An account with this email already exists');

  log.info(`registered adopter ${email}`);
  res.status(201).json({ token: issueToken(rows[0]), user: toPublicUser(rows[0]) });
}));

app.post('/login', ah(async (req, res) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const password = String(req.body?.password ?? '');

  const { rows } = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
  const user = rows[0];
  const ok = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !ok) throw new HttpError(401, 'Invalid email or password');

  res.json({ token: issueToken(user), user: toPublicUser(user) });
}));

app.get('/me', requireAuth(), ah(async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [req.user.sub]);
  if (!rows.length) throw new HttpError(404, 'User not found');
  res.json(toPublicUser(rows[0]));
}));

finalize(app, SERVICE);

jwtSecret(); // fail fast on a missing/weak secret
await retry(migrate, { name: 'postgres' });
const server = app.listen(Number(process.env.PORT ?? 3000), () => log.info('listening'));

onShutdown(async () => {
  server.close();
  await pool.end();
});
