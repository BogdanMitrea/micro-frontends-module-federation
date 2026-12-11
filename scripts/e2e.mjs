// End-to-end smoke test against a running stack: node scripts/e2e.mjs [http://localhost:8080]
// Exercises auth, load balancing, FaaS, RabbitMQ, Kafka and WebSocket fan-out across replicas.
// Needs Node 22+ (global fetch + WebSocket).
const BASE = process.argv[2] ?? 'http://localhost:8080';
const WS_BASE = BASE.replace(/^http/, 'ws');
const STAFF = { email: process.env.STAFF_EMAIL ?? 'staff@shelter.cat', password: process.env.STAFF_PASSWORD ?? 'whiskers123' };

let failures = 0;
const ok = (cond, label, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? ` - ${extra}` : ''}`);
  if (!cond) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  return { status: res.status, data, headers: res.headers };
}

function openSocket(token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_BASE}/ws${token ? `?token=${token}` : ''}`);
    const messages = [];
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      messages.push(msg);
      if (msg.type === 'welcome') resolve({ ws, messages, instance: msg.instance });
    };
    ws.onerror = () => reject(new Error('WebSocket failed'));
  });
}

/** Opens sockets until one lands on a different replica than `avoid` (round robin makes this quick). */
async function socketOnOtherReplica(token, avoid) {
  for (let i = 0; i < 10; i++) {
    const s = await openSocket(token);
    if (s.instance !== avoid) return s;
    s.ws.close();
  }
  throw new Error('could not reach a second notification replica');
}

const waitFor = async (fn, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(250);
  }
  return null;
};

// A tiny valid PNG (2x2 orange square).
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4/58BCBgY/oMBA4wLAMVaD/G+YsNPAAAAAElFTkSuQmCC';

// ------------------------------------------------------------------ 1. load balancing
const upstreams = new Set();
for (let i = 0; i < 8; i++) upstreams.add((await call('/api/cats/')).headers.get('x-upstream'));
ok(upstreams.size >= 2, 'nginx balances catalog-service across replicas', [...upstreams].join(', '));

// ------------------------------------------------------------------ 2. security
ok((await call('/api/cats/', { method: 'POST', body: { name: 'x' } })).status === 401, 'POST /api/cats without token -> 401');
ok((await call('/api/stats/', { token: 'not.a.jwt' })).status === 401, 'forged token -> 401');

const email = `e2e-${Date.now()}@example.test`;
const reg = await call('/api/auth/register', { method: 'POST', body: { email, name: 'E2E Adopter', password: 'adopter-pass-1' } });
ok(reg.status === 201, 'adopter registers', email);
const adopter = reg.data.token;

const staffLogin = await call('/api/auth/login', { method: 'POST', body: STAFF });
ok(staffLogin.status === 200 && staffLogin.data.user.role === 'staff', 'staff logs in');
const staff = staffLogin.data.token;

ok((await call('/api/cats/', { method: 'POST', token: adopter, body: { name: 'x' } })).status === 403, 'adopter cannot list cats -> 403');
ok((await call('/api/auth/me', { token: adopter })).data?.email === email, 'GET /api/auth/me returns the adopter');

// ------------------------------------------------------------------ 3. WebSockets on different replicas
const staffSocket = await openSocket(staff);
const adopterSocket = await socketOnOtherReplica(adopter, staffSocket.instance);
ok(staffSocket.instance !== adopterSocket.instance, 'staff and adopter connected to different notification replicas',
  `${staffSocket.instance} / ${adopterSocket.instance}`);

// ------------------------------------------------------------------ 4. FaaS: list a cat with a photo
const created = await call('/api/cats/', {
  method: 'POST',
  token: staff,
  body: { name: `E2E Test Cat ${Date.now() % 1000}`, breed: 'Test Tabby', ageMonths: 10, sex: 'male', color: 'ginger', tags: ['test'], description: 'Created by the e2e test', image: PNG },
});
ok(created.status === 201 && !created.data.warning, 'staff lists a cat with a photo', created.data?.warning ?? `#${created.data?.id}`);
const cat = created.data;
const thumb = await fetch(BASE + cat.thumbnailUrl);
ok(thumb.ok && thumb.headers.get('content-type') === 'image/webp', 'thumbnail produced by image-processor function (image/webp)');

const listed = await waitFor(() => adopterSocket.messages.find((m) => m.notification?.type === 'cat.listed' && m.notification.data.catId === cat.id));
ok(listed, 'Kafka cat.listed -> broadcast to adopter over WebSocket', listed && `dispatched by ${listed.dispatchedBy}, delivered by ${listed.deliveredBy}`);

// ------------------------------------------------------------------ 5. adoption workflow over RabbitMQ
const applied = await call('/api/adoptions/', { method: 'POST', token: adopter, body: { catId: cat.id, message: 'We have a quiet apartment and experience with cats.', homeType: 'house', hasOtherPets: false } });
ok(applied.status === 201, 'adopter applies for the cat');
ok((await call('/api/adoptions/', { method: 'POST', token: adopter, body: { catId: cat.id, message: 'Applying a second time!', homeType: 'house' } })).status === 409, 'duplicate pending application -> 409');

const staffNote = await waitFor(() => staffSocket.messages.find((m) => m.notification?.type === 'adoption.requested' && m.notification.data.applicationId === applied.data.id));
ok(staffNote, 'RabbitMQ adoption.requested -> staff notified live', staffNote && `delivered by ${staffNote.deliveredBy}`);

const decided = await call(`/api/adoptions/${applied.data.id}`, { method: 'PATCH', token: staff, body: { decision: 'approved', note: 'Welcome!' } });
ok(decided.status === 200 && decided.data.status === 'approved', 'staff approves the application');

const approvedNote = await waitFor(() => adopterSocket.messages.find((m) => m.notification?.type === 'adoption.approved'));
ok(approvedNote, 'adopter receives "approved" notification live');

const adopted = await waitFor(async () => (await call(`/api/cats/${cat.id}`)).data?.status === 'adopted');
ok(adopted, 'catalog marks cat adopted (Kafka adoption.approved -> catalog-service)');

const history = await call('/api/notifications/history', { token: adopter });
ok(history.data?.some((n) => n.type === 'adoption.approved'), 'notification history persisted in Redis');

// ------------------------------------------------------------------ 6. stats projection from Kafka
const stats = await waitFor(async () => {
  const s = await call('/api/stats/', { token: staff });
  return s.data?.totals.adopted >= 1 && s.data.totals.applications >= 1 ? s.data : null;
});
ok(stats, 'stats-service aggregated events from Kafka', stats && JSON.stringify(stats.totals));
ok((await call('/api/stats/', { token: adopter })).status === 403, 'adopter cannot read stats -> 403');

// ------------------------------------------------------------------ 7. rate limiting
const codes = await Promise.all([...Array(20)].map(() => call('/api/auth/login', { method: 'POST', body: { email, password: 'wrong-password' } }).then((r) => r.status)));
ok(codes.includes(429), 'login is rate limited by nginx (429)', `${codes.filter((c) => c === 429).length}/20 throttled`);

// cleanup
await call(`/api/cats/${cat.id}`, { method: 'DELETE', token: staff });
staffSocket.ws.close();
adopterSocket.ws.close();

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
