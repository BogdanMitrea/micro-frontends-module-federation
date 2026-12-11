# Cat Adoption Platform

A cat adoption platform built from different kinds of services: secured REST microservices behind an
nginx load balancer, a message broker (RabbitMQ), event streaming (Kafka), a serverless function (FaaS),
real-time server-side notifications scaled with Redis, and a web app built as **micro frontends**.
Everything runs in Docker.

Adopters browse cats and apply to adopt them. Shelter staff list cats (photos are processed by a function)
and approve or reject applications. Both see what happens **live**.

## Requirements coverage

| Requirement | Where |
|---|---|
| Secured REST API | JWT (HS256, `iss`/`aud`/`exp` checked) issued by [`auth-service`](services/auth-service/src/index.js), verified in **every** service with role checks ([`shared/lib.js`](services/shared/lib.js)); bcrypt passwords; nginx login rate limiting, security headers |
| > 2 microservices | `auth`, `catalog`, `adoption`, `notification`, `stats` (+ the `image-processor` function) |
| Load balancer | [nginx gateway](gateway/nginx.conf): `least_conn` across 2× `catalog-service`, round robin across 2× `notification-service`, DNS re-resolution for `--scale` |
| Scalable WebSockets (Redis) | [`notification-service`](services/notification-service/src/index.js): 2 replicas, Redis pub/sub fan-out, no sticky sessions |
| Message broker | RabbitMQ topic exchange `adoptions` → durable work queue with competing consumers + dead-letter queue |
| Event streaming | Kafka (KRaft) topics `cat-events` and `adoption-events`, consumed by catalog, notification and stats (consumer groups, keyed partitions, idempotent consumers) |
| FaaS | [`functions/image-processor`](functions/image-processor/index.mjs): AWS Lambda container image (sharp) run locally with the Lambda Runtime Interface Emulator |
| Web app + server-side notifications | React shell with a WebSocket client, toasts, a notification bell and live-refreshing views |
| Micro frontends | Module Federation: [`shell`](frontend/shell) host + [`browse-mfe`](frontend/browse-mfe), [`adoption-mfe`](frontend/adoption-mfe), [`shelter-mfe`](frontend/shelter-mfe), each built and deployed as its own container |
| Containers | [`docker-compose.yml`](docker-compose.yml): 17 containers, healthchecks, replicas, volumes |
| UML / C4 docs | [`docs/architecture.md`](docs/architecture.md): C4 context, container and component diagrams; UML sequence, state, deployment and data model diagrams |

## Architecture

```
                         ┌──────────────────────── nginx gateway :8080 ─────────────────────────┐
 Browser ──HTTP/WS──────▶│ /            /mfe/*        /api/*                         /ws          │
                         └──┬────────────┬─────────────┬────────────────────────────────┬────────┘
                    shell (host)   browse | adoption | shelter            notification ×2 ◀─▶ Redis pub/sub
                                   (Module Federation remotes)                   ▲   ▲
       ┌──────────────┬───────────────┬──────────────────┬────────────┐         │   │
   auth-service  catalog ×2 ──invoke──▶ image-processor λ  adoption ──AMQP──▶ RabbitMQ
       │          │    ▲                                   │  │                    │
       └─ Postgres ┘    └─────── Kafka: cat-events, adoption-events ◀──┘           └─▶ (DLQ)
       (db per service)                 │
                                  stats-service ──▶ Redis (read model)
```

See [docs/architecture.md](docs/architecture.md) for the full C4 and UML diagrams.
Tutorial: [Micro frontends with Module Federation](docs/tutorial-micro-frontends.md).

## Run it

Requirements: Docker with Compose v2 (Docker Desktop, Colima or similar) and ~6 GB RAM for the containers.

```bash
docker compose up -d --build
```

The first build takes a few minutes. Then open **http://localhost:8080**.

| What | Where |
|---|---|
| Web app | http://localhost:8080 |
| RabbitMQ management | http://localhost:15672 (`cats` / `cats`) |
| Kafka UI (optional) | `docker compose --profile tools up -d kafka-ui` → http://localhost:8081 |

**Accounts:** register any adopter account in the UI. A staff account is seeded from `SEED_STAFF_EMAIL` /
`SEED_STAFF_PASSWORD` in `docker-compose.yml` (default `staff@shelter.cat` / `whiskers123`, for local development only).
Override `JWT_SECRET` and `SEED_STAFF_PASSWORD` through an `.env` file for anything that isn't a local demo.

### End-to-end test

```bash
node scripts/e2e.mjs
```

Needs Node 22+. It checks load balancing, 401/403 handling, the FaaS photo pipeline, RabbitMQ and Kafka flows,
WebSocket delivery **across two different notification replicas**, the stats projection and rate limiting.

## Demo script

1. **Two browsers side by side.** Log in as staff in one and register an adopter in the other (use a private window).
2. **Adopter** opens a cat and applies. The staff window shows a toast and the application appears without a refresh
   (RabbitMQ → notification replica → Redis → the other replica → WebSocket).
3. **Staff** approves. The adopter receives an "Application approved" notification. The cat becomes *Adopted* in the gallery
   (Kafka `adoption.approved` → catalog → `cat.adopted` → broadcast).
4. **Staff → Cats** lists a new cat with a photo. The photo is resized by the **image-processor function**, and every
   connected browser receives a "New cat available" notification.
5. **Staff → Insights** shows numbers computed only from the Kafka topics.
6. **Load balancing:** the gallery shows "catalog served by replica …". Refresh and it changes. Or:
   ```bash
   for i in 1 2 3 4 5 6; do curl -s -o /dev/null -D - localhost:8080/api/cats/ | grep -i x-upstream; done
   ```
7. **Scale out:** `docker compose up -d --scale catalog-service=3 --scale notification-service=3`.
8. **Resilience:** `docker compose stop shelter-mfe`. Only the dashboard shows an "unavailable" message; the rest of the app keeps working.
   `docker compose stop image-processor`. Cats are still listed, without a photo and with a warning.

## API (through the gateway)

| Method & path | Auth | Description |
|---|---|---|
| `POST /api/auth/register` | public | Create an adopter account → `{ token, user }` |
| `POST /api/auth/login` | public, rate limited | → `{ token, user }` |
| `GET /api/auth/me` | any | Current user |
| `GET /api/cats/?status=&breed=&sex=&q=` | public | List cats |
| `GET /api/cats/breeds` | public | Distinct breeds |
| `GET /api/cats/:id` | public | Cat details (emits `cat.viewed`) |
| `GET /api/cats/:id/photo` · `/thumbnail` | public | WebP images |
| `POST /api/cats/` | staff | List a cat (`image` = base64 data URL, optional) |
| `PATCH /api/cats/:id` · `PUT /api/cats/:id/photo` · `DELETE /api/cats/:id` | staff | Manage cats |
| `POST /api/adoptions/` | adopter | Apply `{ catId, message, homeType, hasOtherPets }` |
| `GET /api/adoptions/mine` | any | My applications |
| `DELETE /api/adoptions/:id` | owner | Withdraw a pending application |
| `GET /api/adoptions/?status=` | staff | All applications |
| `PATCH /api/adoptions/:id` | staff | `{ decision: approved\|rejected, note? }` |
| `GET /api/notifications/history` | optional | Recent notifications |
| `GET /api/stats/` | staff | Analytics from Kafka |
| `WS /ws?token=<jwt>` | optional | Live notifications (guests get public broadcasts) |

## Project layout

```
gateway/nginx.conf             API gateway + load balancer
services/
  shared/                      JWT, HTTP, Kafka and RabbitMQ helpers (copied into each image)
  auth-service/                users, JWT
  catalog-service/             cats, photos (via FaaS), Kafka producer/consumer
  adoption-service/            applications, RabbitMQ + Kafka publisher
  notification-service/        WebSockets, RabbitMQ + Kafka consumer, Redis fan-out
  stats-service/               Kafka → Redis analytics projection
functions/image-processor/     FaaS (AWS Lambda container image)
frontend/
  shell/                       host app (auth, layout, WebSocket, toasts)
  browse-mfe/ adoption-mfe/ shelter-mfe/   remote micro frontends
infra/postgres/init.sql        database per service
docs/architecture.md           C4 + UML
scripts/e2e.mjs                end-to-end test
```

## Developing a single micro frontend

With the stack running:

```bash
cd frontend/browse-mfe && npm install && npm run dev   # http://localhost:5001/mfe/browse/
```

The standalone dev server proxies `/api` to the gateway.

## Tech stack

Node.js 20 · Express · kafkajs · amqplib · node-redis · ws · PostgreSQL 16 · Redis 7 · RabbitMQ 3.13 ·
Kafka 3.8 (KRaft) · nginx 1.28 · AWS Lambda Node.js 20 base image + sharp · React 18 · Vite 5 ·
@originjs/vite-plugin-federation · Docker Compose
