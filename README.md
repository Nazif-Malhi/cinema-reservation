# Flow — Cinema Seat Reservation System

Real-time cinema seat booking with concurrency correctness, horizontal scalability, and a third-party booking API.

## Architecture

```
┌─────────────┐     ┌──────────────┐     ┌────────────┐
│  React SPA  │────▶│  Apollo/Express  │────▶│ PostgreSQL │
│  (Vite + TS)│     │  (Node.js)   │     │            │
│             │◀────│  + WebSocket │◀────│            │
└─────────────┘     └──────────────┘     └────────────┘
       │                   │
       │   GraphQL         │   REST /api/booking/*
       │   (queries/       │   (third-party API)
       │    mutations/     │
       │    subscriptions) │
       └───────────────────┘
```

- **Server**: Apollo Server 5 on Express 5, Prisma 7 + PostgreSQL, WebSocket subscriptions for real-time seat updates
- **Client**: React 19 + Vite, Apollo Client 4 with RetryLink, optimistic UI
- **Docker**: Three services — `postgres` (16-alpine), `server`, `client` (nginx)

## Setup

### Prerequisites

- Node.js >= 20
- PostgreSQL 16 (or Docker)
- Docker (optional, for containerized setup)

> **⚠️ Important:** Before running locally, edit `server/.env` and change `DATABASE_URL` to match your PostgreSQL credentials. The default uses password `dbpass` and database `db` — replace with your own values. The format is:
> ```
> postgresql://USER:PASSWORD@HOST:PORT/DATABASE
> ```

### Local Development (without Docker)

```bash
# 1. Clone and install server dependencies
cd server
npm install

# 2. Set up environment — update DATABASE_URL with your PostgreSQL credentials
#    Format: postgresql://USER:PASSWORD@HOST:PORT/DATABASE
notepad .env

# 3. Generate Prisma client and run migrations
npx prisma generate
npx prisma migrate deploy

# 4. Seed the database
npm start    # seeds on first run

# 5. Run tests
npm run test:win

# 6. Start the server
npm run dev

# 7. In another terminal, install and start the client
cd ../client
npm install
npm run dev
```

> **Note:** Docker Desktop must be running. On first build, images are downloaded and cached — subsequent builds are faster.

### Docker

```bash
# Build and start all services
docker compose up --build

# Run in detached mode
docker compose up --build -d

# Stop all services
docker compose down

# View logs
docker compose logs -f

# Reset database (delete volume)
docker compose down -v && docker compose up --build
```

#### What's in each Docker file

**`server/Dockerfile`**
- Two-stage build from `node:20-alpine`
- Stage 1: runs `npm ci`, generates Prisma client (`npx prisma generate`), copies all source
- Stage 2: installs `tini` (init system) and `openssl` (required by Prisma), copies only `node_modules`, `generated/prisma/`, `src/`, `prisma/`, `prisma.config.ts`, and `package.json`
- Entrypoint uses `tini` for proper signal handling and zombie reaping
- Exposes port `4000`

**`client/Dockerfile`**
- Two-stage build
- Stage 1: accepts `VITE_GRAPHQL_URL` and `VITE_GRAPHQL_WS_URL` as build args (defaults to `/graphql` and `wss://localhost/graphql`), runs `npm ci` then `vite build`
- Stage 2: serves the built `dist/` via `nginx:alpine` with a custom config
- Exposes port `80`

**`client/nginx.conf`**
- Serves static files from `/usr/share/nginx/html`
- Proxies `/graphql` (with WebSocket upgrade support) to `server:4000/graphql`
- Proxies `/api` to `server:4000/api`
- SPA fallback: all other routes serve `index.html`

**`docker-compose.yml`**
- Three services:

| Service | Image | Port | Depends on |
|---|---|---|---|
| `postgres` | `postgres:16-alpine` | `5432` | — |
| `server` | built from `./server` | `4000` | `postgres` (healthy) |
| `client` | built from `./client` | `5173` → nginx `80` | `server` |

- PostgreSQL has a health check via `pg_isready`; the server waits for it before starting
- Server runs `npx prisma migrate deploy && node src/index.js` on startup — migrations run automatically
- Persistent volume `pgdata` for the database

| Service | URL |
|---|---|
| Client | http://localhost:5173 |
| GraphQL API | http://localhost:4000/graphql |
| Third-party API | http://localhost:4000/api/booking |
| PostgreSQL | localhost:5432 |

## Concurrency Correctness

### How double-booking is prevented

Each reservation executes inside a Prisma interactive transaction:

```js
await prisma.$transaction(async (tx) => {
  // Atomically claim seats — only AVAILABLE rows are updated
  const updated = await tx.seat.updateMany({
    where: { id: { in: seatIds }, showId, status: 'AVAILABLE' },
    data: { status: 'RESERVED', version: { increment: 1 } },
  });
  if (updated.count !== seatIds.length) {
    throw new Error('Seat(s) already reserved');
  }
  // Create reservation + seat assignments
  await tx.reservation.create({ ... });
}, { maxWait: 10000, timeout: 15000 });
```

`updateMany` with a `where` clause on `status: 'AVAILABLE'` is **atomic** — PostgreSQL row-level locking ensures only one concurrent transaction can claim a given seat. Subsequent transactions see 0 updated rows and fail.

> **✅ Guarantee:** The system guarantees no double-booking even under 100+ concurrent users racing for the same seat. Verified by automated tests (`concurrency.test.js`) and the built-in simulation.

### Multi-instance correctness

The system is correct across **multiple server instances** because:

1. **Atomic database operations** — Seat claiming via `updateMany` + `WHERE status = 'AVAILABLE'` is serialized by PostgreSQL's MVCC, regardless of which instance executes it
2. **Shared database** — All instances connect to the same PostgreSQL; row-level locking is enforced at the database level
3. **No in-memory state** — All seat state lives in the database; the server is stateless with respect to reservations
4. **Real-time updates** — Each instance publishes seat changes via PubSub; for true multi-instance the in-memory PubSub should be swapped for Redis (see Trade-offs)

### Reservation Expiration

- **Location**: `server/src/services/reservationService.js` (core), `server/src/services/expirationService.js` (background)
- Reservations get `expiresAt = now + 5min` (configurable via `RESERVATION_EXPIRY_MINUTES` env var)
- A background service runs every 30 seconds: queries expired `CONFIRMED` reservations, releases their seats, marks them `EXPIRED`, and broadcasts seat updates
- The timer uses `.unref()` so it doesn't prevent process shutdown

```bash
# Configure expiry duration
RESERVATION_EXPIRY_MINUTES=10
```

### Retry Mechanism

- **Location**: `client/src/lib/api/graphql-client.ts`
- Apollo `RetryLink` with exponential backoff: 300ms initial → 3s max, jitter enabled, max 3 attempts
- Placed before error/response/auth links so retries are transparent for network/server errors
- Only affects HTTP operations (queries/mutations), not WebSocket subscriptions

### Optimistic UI Updates

- **Location**: `client/src/pages/cinema/CinemaPage.tsx`, `handleReserve` function
- Before the mutation fires, the current seat state is **snapshotted**
- Selected seats are immediately marked `RESERVED` in local state and the selection is cleared
- If the mutation errors (network failure or business-logic rejection like "seat already taken"), the snapshot is **restored** to rollback the optimistic UI

## Third-Party Booking API

### REST Endpoints

| Method | Path | Description |
|---|---|---|
| POST | `/api/booking/reserve` | Reserve seats with API key |
| GET | `/api/booking/seats/:showId` | List seats for a show |

### Sharing reservation logic

The third-party API does **not** duplicate reservation logic. It calls the same `reservationService.reserveSeats()` function used by the GraphQL mutations:

```
POST /api/booking/reserve         GraphQL mutation reserveSeats
         │                                 │
         └─────────────┬───────────────────┘
                       ▼
          reservationService.reserveSeats()
                       │
                       ▼
            Prisma transaction (atomic)
```

This guarantees identical concurrency guarantees — same locking, same expiry, same real-time seat updates. The only difference is authentication: third-party requests use an API key (`x-api-key` header or `apiKey` body field) instead of a JWT.

```bash
# Reserve a seat via the REST API
curl -X POST http://localhost:4000/api/booking/reserve \
  -H "Content-Type: application/json" \
  -d '{
    "showId": "<show-uuid>",
    "seatIds": ["<seat-uuid>"],
    "apiKey": "flow-booking-secret-key-2026"
  }'
```

## Concurrency Simulation

The system includes a built-in simulation accessible via GraphQL mutation:

```graphql
mutation {
  runConcurrencySimulation(input: {
    userCount: 100
    seatsPerRequest: 2
    requestsFromThirdParty: false
  }) {
    status
    message
    data {
      successful
      failed
      duration
      doubleBookings
    }
  }
}
```

**Parameters**:
- `userCount` — number of simulated concurrent users (default 100)
- `seatsPerRequest` — seats each user tries to reserve (default 2)
- `requestsFromThirdParty` — if true, uses the REST API instead of GraphQL

**From the UI**: The Cinema page includes a "Run Simulation" button that executes this with the default parameters.

**Verification**: After simulation, the response includes `doubleBookings` count. A correctly working system will always report `0`. You can also verify by counting unique `RESERVED` seats:

```sql
SELECT COUNT(*) FROM seats WHERE status = 'RESERVED';
```

**Automated tests**: `server/tests/concurrency.test.js` and `server/tests/reservation.test.js` include concurrency tests that validate no double-booking occurs under load.

```bash
cd server
npm run test:win
```

## Assumptions

1. **PostgreSQL** is the only supported database — the locking mechanism (`updateMany` with `WHERE`) and transaction isolation rely on PostgreSQL semantics
2. **Single-region deployment** — No cross-region replication or conflict resolution is implemented
3. **In-memory PubSub** — Real-time seat updates work across clients connected to the same server instance; multi-instance requires a shared PubSub (Redis)
4. **JWT-based auth** — The third-party API authenticates via a shared API key, not OAuth or mTLS
5. **5-minute default expiry** — Configurable, but the expiration service only runs every 30 seconds so the effective expiration window is up to 30s past the configured duration

## Architectural Decisions & Trade-offs

| Decision | Rationale | Trade-off |
|---|---|---|
| `updateMany` + `WHERE status='AVAILABLE'` vs. `FOR UPDATE` | Simpler, avoids explicit row locks and deadlocks | Slightly less explicit about locking intent |
| Interactive Prisma transactions vs. raw SQL | Prisma handles connection pooling, retry logic | Added complexity with transaction timeout configuration |
| GraphQL + REST for third-party | REST is simpler for external integrators; GraphQL for the SPA | Two API surfaces to maintain |
| In-memory PubSub vs. Redis | Zero infrastructure for single-instance deploys | Does not scale to multiple instances |
| Vite build without `tsc -b` in Docker | Faster Docker builds, type checking done in CI | Type errors only caught in CI, not during Docker build |
| `npm ci` vs. `npm install` in Docker | Deterministic builds from lockfile | Requires lockfile to be in sync |

## Multi-instance PubSub (Redis)

The current PubSub implementation is in-memory (`server/src/graphql/pubsub/index.js`). For multi-instance deployments, swap it for Redis:

```js
import { RedisPubSub } from 'graphql-redis-subscriptions';
const pubsub = new RedisPubSub({
  connection: { host: 'redis', port: 6379 },
});
```

This ensures seat updates published by any server instance are broadcast to all connected clients, regardless of which instance they're connected to. The reservation logic itself is already correct across instances (see Multi-instance correctness above).

## Test Suite

```
cd server
npm run test:win

23 tests — 4 suites
├── setup.test.js         — Express server health
├── graphql.test.js       — Apollo hello query
├── concurrency.test.js   — Race conditions, double-booking
└── reservation.test.js   — CRUD, expiry, third-party, concurrent access
```

> **📋 Requirements:** Tests require a running PostgreSQL with seeded data. Start PostgreSQL first (`docker compose up -d postgres`), then run migrations and seeding before testing. The full Docker setup (`docker compose up --build`) handles this automatically.

## Project Structure

```
flow/
├── server/
│   ├── prisma/
│   │   ├── schema/           # Prisma models
│   │   └── migrations/       # Database migrations
│   ├── src/
│   │   ├── services/
│   │   │   ├── reservationService.js   # Core booking logic
│   │   │   └── expirationService.js    # Background expiry checker
│   │   ├── graphql/
│   │   │   ├── resolvers/              # Query/mutation/subscription resolvers
│   │   │   └── pubsub/                 # PubSub (in-memory)
│   │   ├── express/
│   │   │   └── routes/
│   │   │       └── bookingRoutes.js    # Third-party REST API
│   │   └── index.js
│   ├── tests/
│   │   ├── reservation.test.js
│   │   └── concurrency.test.js
│   ├── Dockerfile
│   └── package.json
├── client/
│   ├── src/
│   │   ├── pages/cinema/CinemaPage.tsx  # UI with optimistic updates
│   │   └── lib/api/graphql-client.ts    # Apollo client with RetryLink
│   ├── Dockerfile
│   ├── nginx.conf
│   └── package.json
├── docker-compose.yml
└── README.md
```
