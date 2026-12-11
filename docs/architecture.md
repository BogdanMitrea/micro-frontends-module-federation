# Cat Adoption Platform: Architecture

This document describes the Cat Adoption Platform with the **C4 model** (levels 1–3) and **UML** diagrams
(sequence, state machine, deployment, data model). All diagrams are Mermaid, so GitHub and VS Code render them inline.

- [1. System context (C4 L1)](#1-system-context-c4-level-1)
- [2. Containers (C4 L2)](#2-containers-c4-level-2)
- [3. Components (C4 L3)](#3-components-c4-level-3)
- [4. Key flows (UML sequence diagrams)](#4-key-flows-uml-sequence-diagrams)
- [5. Application lifecycle (UML state machine)](#5-application-lifecycle-uml-state-machine)
- [6. Data model (database per service)](#6-data-model-database-per-service)
- [7. Deployment (UML deployment view)](#7-deployment-uml-deployment-view)
- [8. Event & message catalog](#8-event--message-catalog)
- [9. Design decisions](#9-design-decisions)

---

## 1. System context (C4 level 1)

```mermaid
C4Context
  title System Context: Cat Adoption Platform

  Person(adopter, "Adopter", "A person who wants to adopt a cat. Browses cats, applies, follows the application status.")
  Person(staff, "Shelter staff", "Lists cats, reviews applications, watches adoption insights.")

  System(platform, "Cat Adoption Platform", "Web platform for cat adoption with real-time notifications.")

  System_Ext(mail, "Email provider", "Delivers notification emails (simulated in this project).")
  System_Ext(lambda, "AWS Lambda", "Runs the image-processing function in production (emulated locally).")

  Rel(adopter, platform, "Browses cats, applies for adoption, receives live updates", "HTTPS / WSS")
  Rel(staff, platform, "Manages cats and applications", "HTTPS / WSS")
  Rel(platform, mail, "Sends emails", "SMTP/API")
  Rel(platform, lambda, "Invokes image processing", "HTTPS")

  UpdateLayoutConfig($c4ShapeInRow="2", $c4BoundaryInRow="1")
```

## 2. Containers (C4 level 2)

```mermaid
C4Container
  title Containers: Cat Adoption Platform

  Person(user, "Adopter / Staff", "Uses a web browser")

  System_Boundary(fe, "Web app (micro frontends)") {
    Container(shell, "Shell (host)", "React 18, Vite, Module Federation", "Layout, login, routing, WebSocket client, toasts. Loads remotes at runtime.")
    Container(browse, "browse-mfe", "React remote", "Cat gallery, filters, cat details, adoption form")
    Container(adoptionMfe, "adoption-mfe", "React remote", "Adopter's applications with live status")
    Container(shelter, "shelter-mfe", "React remote", "Staff: review applications, list cats, insights")
  }

  System_Boundary(be, "Backend") {
    Container(gw, "API gateway / load balancer", "nginx 1.28", "Single entry point. Routes REST, WebSocket and MFE assets; load-balances replicas; rate-limits login.")
    Container(auth, "auth-service", "Node.js, Express", "Registration, login, issues JWT (HS256)")
    Container(catalog, "catalog-service ×2", "Node.js, Express", "Cats CRUD, photos; produces cat events; consumes adoption events")
    Container(adopt, "adoption-service", "Node.js, Express", "Application workflow; publishes to RabbitMQ and Kafka")
    Container(notif, "notification-service ×2", "Node.js, ws", "WebSocket server; consumes RabbitMQ and Kafka; fans out with Redis pub/sub")
    Container(stats, "stats-service", "Node.js, Express", "Analytics projection built from Kafka topics")
    Container(fn, "image-processor (FaaS)", "AWS Lambda container, sharp", "Resizes photos, creates smart-cropped thumbnails")
    ContainerDb(pg, "PostgreSQL 16", "auth_db / catalog_db / adoption_db", "Database per service")
    ContainerQueue(rabbit, "RabbitMQ 3.13", "Topic exchange: adoptions", "Work queue for notifications + dead-letter queue")
    ContainerQueue(kafka, "Kafka 3.8 (KRaft)", "cat-events, adoption-events", "Replayable event log, 3 partitions/topic")
    ContainerDb(redis, "Redis 7", "pub/sub + hashes", "WebSocket fan-out, notification history, stats read model")
  }

  Rel(user, gw, "HTTPS / WSS")
  Rel(gw, shell, "/")
  Rel(gw, browse, "/mfe/browse/")
  Rel(gw, adoptionMfe, "/mfe/adoption/")
  Rel(gw, shelter, "/mfe/shelter/")
  Rel(gw, auth, "/api/auth/*")
  Rel(gw, catalog, "/api/cats/* (least_conn)")
  Rel(gw, adopt, "/api/adoptions/*")
  Rel(gw, notif, "/ws, /api/notifications/*")
  Rel(gw, stats, "/api/stats/*")

  Rel(catalog, fn, "Invoke", "HTTP (Lambda API)")
  Rel(adopt, catalog, "Check cat availability", "REST")
  Rel(adopt, rabbit, "Publish adoption.*", "AMQP")
  Rel(adopt, kafka, "Produce adoption-events", "Kafka")
  Rel(catalog, kafka, "Produce cat-events / consume adoption-events", "Kafka")
  Rel(notif, rabbit, "Consume adoption.*", "AMQP")
  Rel(notif, kafka, "Consume cat-events", "Kafka")
  Rel(notif, redis, "PUBLISH / SUBSCRIBE")
  Rel(stats, kafka, "Consume both topics", "Kafka")
  Rel(stats, redis, "Counters, rankings")
  Rel(auth, pg, "SQL")
  Rel(catalog, pg, "SQL")
  Rel(adopt, pg, "SQL")

  UpdateLayoutConfig($c4ShapeInRow="4", $c4BoundaryInRow="1")
```

A simpler block view of the same thing:

```mermaid
flowchart LR
  B[Browser] -->|HTTP + WS| G[nginx gateway<br/>load balancer]
  subgraph MFE[Micro frontends]
    S[shell] -.runtime import.-> BR[browse-mfe]
    S -.-> AD[adoption-mfe]
    S -.-> SH[shelter-mfe]
  end
  G --> MFE
  G --> AU[auth-service]
  G --> C1[catalog #1] & C2[catalog #2]
  G --> AS[adoption-service]
  G --> N1[notification #1] & N2[notification #2]
  G --> ST[stats-service]
  C1 & C2 -->|invoke| FN[[image-processor λ]]
  AS -->|adoption.*| RMQ[(RabbitMQ)]
  RMQ --> N1 & N2
  AS -->|adoption-events| K[(Kafka)]
  C1 & C2 <-->|cat-events / adoption-events| K
  K --> N1 & N2
  K --> ST
  N1 & N2 <-->|pub/sub| R[(Redis)]
  ST --> R
  AU & C1 & C2 & AS --> PG[(PostgreSQL)]
```

## 3. Components (C4 level 3)

### adoption-service

```mermaid
C4Component
  title Components: adoption-service

  Container_Boundary(as, "adoption-service") {
    Component(routes, "REST routes", "Express router", "POST /, GET /mine, GET /, PATCH /:id, DELETE /:id")
    Component(authz, "requireAuth()", "JWT middleware", "Verifies signature, issuer, audience, expiry; checks role")
    Component(workflow, "Application workflow", "Transaction + advisory lock", "pending → approved/rejected/cancelled; auto-rejects competing applications")
    Component(catalogClient, "Catalog client", "fetch", "Checks the cat exists and is available")
    Component(announcer, "Announcer", "amqplib + kafkajs", "Publishes each fact to RabbitMQ (confirm channel) and Kafka")
  }
  ContainerDb(db, "adoption_db", "PostgreSQL")
  Container(catalog, "catalog-service")
  ContainerQueue(rabbit, "RabbitMQ")
  ContainerQueue(kafka, "Kafka")

  Rel(routes, authz, "uses")
  Rel(routes, workflow, "calls")
  Rel(routes, catalogClient, "calls")
  Rel(workflow, db, "SQL")
  Rel(catalogClient, catalog, "GET /:id")
  Rel(routes, announcer, "announce(type, application)")
  Rel(announcer, rabbit, "exchange adoptions")
  Rel(announcer, kafka, "topic adoption-events")
```

### notification-service

```mermaid
C4Component
  title Components: notification-service (one replica)

  Container_Boundary(ns, "notification-service replica") {
    Component(rmq, "Adoption consumer", "amqplib", "Queue notification-service.adoptions (competing consumers, DLQ)")
    Component(kc, "Cat event consumer", "kafkajs, group notification-service", "cat.listed, cat.adopted")
    Component(dispatch, "Dispatcher", "", "Builds notification, stores history, PUBLISHes to Redis")
    Component(sub, "Redis subscriber", "node-redis", "Receives every notification from every replica")
    Component(ws, "WebSocket server", "ws", "JWT checked on HTTP upgrade; holds local sockets; heartbeat")
    Component(hist, "History API", "Express", "GET /history")
  }
  ContainerDb(redis, "Redis")
  Person(browser, "Browser")

  Rel(rmq, dispatch, "adoption.*")
  Rel(kc, dispatch, "cat.*")
  Rel(dispatch, redis, "LPUSH + PUBLISH notifications")
  Rel(redis, sub, "message")
  Rel(sub, ws, "deliver to matching local sockets")
  Rel(ws, browser, "push", "WSS")
  Rel(hist, redis, "LRANGE")
```

## 4. Key flows (UML sequence diagrams)

### 4.1 Applying for a cat → staff gets notified live

```mermaid
sequenceDiagram
  autonumber
  actor A as Adopter (browse-mfe)
  participant G as nginx
  participant AS as adoption-service
  participant C as catalog-service
  participant DB as adoption_db
  participant Q as RabbitMQ
  participant K as Kafka
  participant N1 as notification #1
  participant R as Redis
  participant N2 as notification #2
  actor S as Staff (shelter-mfe)

  A->>G: POST /api/adoptions/ (Bearer JWT)
  G->>AS: POST /
  AS->>AS: verify JWT (role = adopter)
  AS->>C: GET /:catId (X-Internal-Call)
  C-->>AS: 200 {status: available}
  AS->>DB: INSERT application (pending)
  par publish
    AS->>Q: adoption.requested (persistent, confirmed)
  and
    AS->>K: adoption-events key=catId
  end
  AS-->>A: 201 Created
  Q->>N1: deliver (one replica only)
  N1->>R: LPUSH history + PUBLISH notifications
  R-->>N1: message
  R-->>N2: message
  N2->>S: WebSocket push "New adoption application"
  N1->>A: WebSocket push "Application received"
  S->>S: shelter-mfe refreshes the list
```

### 4.2 Approving an application (choreography through Kafka)

```mermaid
sequenceDiagram
  autonumber
  actor S as Staff
  participant AS as adoption-service
  participant K as Kafka (adoption-events)
  participant C as catalog-service
  participant KC as Kafka (cat-events)
  participant ST as stats-service
  participant N as notification-service
  actor A as Adopter

  S->>AS: PATCH /:id {decision: approved}
  AS->>AS: BEGIN, advisory lock(catId), approve, auto-reject other pending, COMMIT
  AS->>K: adoption.approved (+ adoption.rejected for the others)
  AS-->>S: 200
  K->>C: adoption.approved (group catalog-service)
  C->>C: UPDATE cats SET status='adopted' WHERE status='available' (idempotent)
  C->>KC: cat.adopted
  K->>ST: adoption.approved (group stats-service)
  KC->>ST: cat.adopted → time-to-adoption
  KC->>N: cat.adopted → broadcast "Cat adopted"
  N->>A: push "Application approved" (via RabbitMQ path)
```

### 4.3 Listing a cat with a photo (FaaS)

```mermaid
sequenceDiagram
  autonumber
  actor S as Staff (shelter-mfe)
  participant G as nginx
  participant C as catalog-service (any replica)
  participant F as image-processor λ
  participant DB as catalog_db
  participant K as Kafka

  S->>G: POST /api/cats/ {…, image: data URL}
  G->>C: least_conn → replica
  C->>F: POST /2015-03-31/functions/function/invocations {image}
  F->>F: sharp: rotate, resize 900px WebP, 320px attention crop
  F-->>C: {photo, thumbnail, contentType}
  alt function fails / times out
    C->>C: degrade gracefully: save without photo + warning
  end
  C->>DB: INSERT cat (+ photo bytes)
  C->>K: cat.listed
  C-->>S: 201 Created
```

## 5. Application lifecycle (UML state machine)

```mermaid
stateDiagram-v2
  [*] --> pending: adopter applies
  pending --> approved: staff approves
  pending --> rejected: staff rejects
  pending --> rejected: another application for the same cat is approved
  pending --> cancelled: adopter withdraws
  approved --> [*]
  rejected --> [*]
  cancelled --> [*]
```

Cat lifecycle: `available` → `adopted` (triggered by `adoption.approved`) or removed (`cat.removed`).

## 6. Data model (database per service)

```mermaid
erDiagram
  USERS {
    int id PK
    text email UK
    text name
    text password_hash "bcrypt"
    text role "adopter | staff"
  }
  CATS {
    int id PK
    text name
    text breed
    int age_months
    text sex
    text color
    text[] tags
    text status "available | adopted"
    bytea photo "WebP from FaaS"
    bytea thumbnail
    timestamptz adopted_at
  }
  APPLICATIONS {
    int id PK
    int cat_id "ref by id only"
    text cat_name "denormalised"
    text applicant_id "JWT sub"
    text message
    text home_type
    text status "pending|approved|rejected|cancelled"
  }
  USERS ||..o{ APPLICATIONS : "applicant_id (no FK, other DB)"
  CATS ||..o{ APPLICATIONS : "cat_id (no FK, other DB)"
```

Each table lives in a **different database** (`auth_db`, `catalog_db`, `adoption_db`). The services reference
each other only by id; there are no cross-database foreign keys and no shared tables.

## 7. Deployment (UML deployment view)

```mermaid
flowchart TB
  subgraph host["«device» Developer machine / VM"]
    subgraph docker["«execution environment» Docker Engine, compose project cat-adoption, network cat-adoption_default"]
      gw["«container» gateway<br/>nginx:1.28.0-alpine<br/>:80 → host :8080"]
      subgraph fe["frontends"]
        shell["«container» shell<br/>nginx + static bundle"]
        b["«container» browse-mfe"]
        a["«container» adoption-mfe"]
        s["«container» shelter-mfe"]
      end
      subgraph svc["services"]
        au["«container» auth-service"]
        c1["«container» catalog-service-1"]
        c2["«container» catalog-service-2"]
        ad["«container» adoption-service"]
        n1["«container» notification-service-1"]
        n2["«container» notification-service-2"]
        st["«container» stats-service"]
        fn["«container» image-processor<br/>public.ecr.aws/lambda/nodejs:20"]
      end
      subgraph infra["infrastructure"]
        pg[("«container» postgres<br/>volume pgdata")]
        rd[("«container» redis<br/>volume redisdata, AOF")]
        mq[("«container» rabbitmq<br/>:15672 mgmt UI")]
        kf[("«container» kafka KRaft")]
      end
    end
  end
  gw --> fe & svc
  svc --> infra
```

Scaling a tier is one command, and nginx picks up the new replicas via DNS re-resolution (`server … resolve`):

```bash
docker compose up -d --scale catalog-service=3 --scale notification-service=3
```

## 8. Event & message catalog

All events share one envelope: `{ id, type, source, occurredAt, data }`. The `id` lets consumers deduplicate.

| Channel | Name | Producer | Consumers | Purpose |
|---|---|---|---|---|
| Kafka topic `cat-events` (key = catId) | `cat.listed` | catalog | notification, stats | broadcast "new cat", count breeds |
| | `cat.viewed` | catalog | stats | popularity ranking |
| | `cat.adopted` | catalog | notification, stats | broadcast, time-to-adoption |
| | `cat.removed` | catalog | stats | availability count |
| Kafka topic `adoption-events` (key = catId) | `adoption.requested/approved/rejected/cancelled` | adoption | catalog (approved), stats (all) | state change in catalog, analytics |
| RabbitMQ exchange `adoptions` (topic) → queue `notification-service.adoptions` | routing key `adoption.*` | adoption | notification (competing consumers) | send WebSocket notifications + emails |
| RabbitMQ `adoptions.dlx` → `notification-service.adoptions.dead-letter` | failed messages | notification (nack) | humans via management UI | poison message handling |
| Redis pub/sub channel `notifications` | `{target, notification}` | any notification replica | all notification replicas | WebSocket fan-out |

## 9. Design decisions

| Decision | Why |
|---|---|
| **nginx as gateway + load balancer** | One origin for the browser (no CORS), central place for rate limiting, security headers and routing; `least_conn` across catalog replicas; `resolve` picks up scaled replicas. |
| **JWT (HS256) verified in every service** | Stateless auth that scales with replicas; zero-trust inside the network (gateway does not decide alone). Claims checked: signature, `iss`, `aud`, `exp`, role. |
| **RabbitMQ *and* Kafka** | RabbitMQ for *work to be done once* (send this notification/email; ack, retry, dead-letter). Kafka for *facts that many services read independently* and can replay (catalog state, analytics). |
| **Redis pub/sub for WebSockets** | A broker delivers a message to one replica, but the user's socket may be on another. Redis fans out to all replicas, so no sticky sessions are needed. |
| **FaaS for image processing** | CPU-heavy, stateless, bursty work: ideal for a function. Packaged as a Lambda container image so the same artifact runs locally (RIE) and on AWS. |
| **Database per service** | Services own their data and evolve independently; collaboration only through APIs and events. |
| **Micro frontends via Module Federation** | Each UI area is built and deployed as its own container; the shell loads `remoteEntry.js` at runtime. Errors are isolated with an error boundary per remote. Shell ↔ MFE contract = props (`api`, `user`) + DOM events (`cat:notification`, `cat:toast`, `cat:navigate`, `cat:login-required`). |
| **Idempotent consumers** | Kafka is at-least-once: catalog updates are conditional (`WHERE status='available'`), stats deduplicates by event id. |
| **Known limitation: dual write** | adoption-service writes to Postgres and then publishes. A crash in between loses the event; the production fix is the *transactional outbox* pattern. |
