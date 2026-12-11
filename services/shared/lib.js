// Cross-cutting helpers shared by every microservice (copied into each image at build time).
import os from 'node:os';
import express from 'express';
import jwt from 'jsonwebtoken';

export const INSTANCE = os.hostname();

export const JWT = {
  issuer: 'cat-adoption-auth',
  audience: 'cat-adoption-api',
  algorithm: 'HS256',
};

export function jwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) throw new Error('JWT_SECRET must be set and at least 32 characters long');
  return secret;
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Wraps an async route handler so rejected promises reach the error middleware. */
export const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function logger(service) {
  const prefix = `[${service}@${INSTANCE}]`;
  return {
    info: (...args) => console.log(prefix, ...args),
    error: (...args) => console.error(prefix, ...args),
  };
}

export function verifyToken(token) {
  return jwt.verify(token, jwtSecret(), {
    algorithms: [JWT.algorithm],
    issuer: JWT.issuer,
    audience: JWT.audience,
  });
}

function bearerToken(req) {
  const [scheme, token] = (req.headers.authorization ?? '').split(' ');
  return scheme === 'Bearer' && token ? token : null;
}

/** Requires a valid JWT; optionally restricts access to the given roles. */
export function requireAuth(...roles) {
  return (req, res, next) => {
    const token = bearerToken(req);
    if (!token) return res.status(401).json({ error: 'Missing bearer token' });
    try {
      req.user = verifyToken(token);
    } catch {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }
    if (roles.length && !roles.includes(req.user.role)) {
      return res.status(403).json({ error: `Requires role: ${roles.join(' or ')}` });
    }
    next();
  };
}

/** Attaches req.user when a valid token is present, but lets anonymous requests through. */
export function optionalAuth(req, res, next) {
  const token = bearerToken(req);
  if (token) {
    try {
      req.user = verifyToken(token);
    } catch {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }
  }
  next();
}

export function createApp(service, { jsonLimit = '100kb' } = {}) {
  const log = logger(service);
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  app.use(express.json({ limit: jsonLimit }));
  app.use((req, res, next) => {
    res.setHeader('X-Instance', INSTANCE);
    const started = Date.now();
    res.on('finish', () => {
      if (req.path === '/health') return;
      log.info(`${req.method} ${req.originalUrl.split('?')[0]} ${res.statusCode} ${Date.now() - started}ms req=${req.headers['x-request-id'] ?? '-'}`);
    });
    next();
  });
  app.get('/health', (req, res) => res.json({ service, instance: INSTANCE, status: 'ok' }));
  return app;
}

/** Adds the 404 and error handlers. Call after all routes are registered. */
export function finalize(app, service) {
  const log = logger(service);
  app.use((req, res) => res.status(404).json({ error: 'Not found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Payload too large' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
    const status = err.status ?? 500;
    if (status >= 500) log.error(err);
    res.status(status).json({ error: status >= 500 && !err.expose ? 'Internal server error' : err.message });
  });
}

/** Retries `fn` until it succeeds - dependencies (DB, brokers) may still be starting. */
export async function retry(fn, { name = 'dependency', attempts = 40, delayMs = 2000 } = {}) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= attempts) throw err;
      console.log(`[${INSTANCE}] waiting for ${name} (${i}/${attempts}): ${err.message}`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

export function onShutdown(fn) {
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.once(signal, async () => {
      try {
        await fn();
      } finally {
        process.exit(0);
      }
    });
  }
}

export function parseId(value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Invalid id');
  return id;
}
