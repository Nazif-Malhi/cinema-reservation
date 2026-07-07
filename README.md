# Flow — Real-Time Cinema Seat Reservation System

A real-time cinema seat reservation system where multiple users can reserve seats for a movie showing. Designed for **correctness under high concurrency** and **horizontal scalability** across multiple server instances.

## Architecture Overview

```
┌─────────────┐     ┌─────────────┐     ┌─────────────┐
│   Client    │────▶│  Load       │────▶│  Server A   │
│  (React +   │     │  Balancer   │     │  (Node.js)  │──┐
│  Apollo WS) │     │             │     │             │  │
└─────────────┘     └─────────────┘     └─────────────┘  │
                                                         │
                     ┌─────────────┐                      │
                     │  Server B   │──────────────────────┤
                     │  (Node.js)  │                      │
                     └─────────────┘                      │
                                                         │
                     ┌─────────────┐                      │
                     │ PostgreSQL  │◀─────────────────────┘
                     │  (FOR UPDATE│
                     │   locking)  │
                     └─────────────┘
```

### Tech Stack

| Layer | Technology |
|-------|-----------|
| **Frontend** | React 19, TypeScript, Vite, Tailwind CSS v4, shadcn/ui |
| **Backend** | Node.js, Express v5, Apollo Server v5 (GraphQL) |
| **Real-time** | graphql-ws (WebSocket subscriptions over Apollo) |
| **Database** | PostgreSQL via Prisma ORM v7 |
| **Auth** | JWT (access + refresh tokens) |

## Setup Instructions

### Prerequisites

- Node.js >= 20
- PostgreSQL >= 14
- npm

### Quick Start (without Docker)

```bash
# 1. Set up the database
createdb reservation

# 2. Configure environment
cp server/.env.example server/.env
# Edit server/.env — set DATABASE_URL with your PostgreSQL credentials

# 3. Install and build server
cd server
npm install
npx prisma generate
npx prisma migrate deploy
npm run dev    # Starts on :4000

# 4. In a new terminal — install and run client
cd client
npm install
npm run dev    # Starts on :5173
```

The server seeds itself on startup with a demo show ("Inception", 50 seats) and test users.

### Quick Start (with Docker)

```bash
docker compose up --build
```

- Client: http://localhost:5173
- Server: http://localhost:4000
- GraphQL playground: http://localhost:4000/graphql

### Login Credentials (seeded)

| Email | Password | Role |
|-------|----------|------|
| sysadmin@mail.com | 123 | SYSADMIN |

Register new users via the signup page or use the seeded accounts.

---

## Running the Concurrency Simulation

Three ways to run the 100-user concurrency simulation:

### 1. UI Button

Open the Cinema page and click **"Run 100-User Simulation"**. Check **"Route via third-party API"** to test the third-party booking path.

### 2. GraphQL Mutation

```graphql
mutation {
  runConcurrencySimulation(input: {
    userCount: 100
    seatsPerRequest: 2
    requestsFromThirdParty: false
  }) {
    data {
      totalRequests
      successful
      failed
      doubleBookings
      duration
    }
  }
}
```

### 3. REST API

```bash
curl -X POST http://localhost:4000/api/simulation/concurrent-reservations \
  -H "Content-Type: application/json" \
  -d '{"userCount": 100, "seatsPerRequest": 2, "useThirdParty": false}'
```

The simulation reports successful/failed reservations and verifies **zero double-bookings**.

---

## Running Tests

```bash
cd server
npm test
```

Test coverage includes:
- Basic single/multi-seat reservations
- Double-booking prevention under concurrency (same seat race, overlapping seats)
- Third-party booking API (valid/invalid keys, concurrency with frontend)
- Reservation cancellation (own vs. others)
- Reservation expiration (manual expire and release)

---

## API Reference

### GraphQL Endpoint: `/graphql`

| Operation | Description | Auth Required |
|-----------|-------------|---------------|
| `shows` | List all shows | No |
| `show(id)` | Single show with seats | No |
| `seats(showId)` | Seat availability for a show | No |
| `myReservations` | Current user's reservations | Yes |
| `reserveSeats(showId, seatIds)` | Reserve seats | Yes |
| `cancelReservation(id)` | Cancel own reservation | Yes |
| `thirdPartyReserveSeats(showId, seatIds, apiKey)` | Third-party booking | API Key |
| `runConcurrencySimulation(input)` | Stress test | No |
| `resetShow(showId)` | Reset all seats | No |
| **Subscription** | | |
| `seatUpdates(showId)` | Real-time seat changes | No |

### REST Endpoint: `/api/booking/reserve`

```bash
curl -X POST http://localhost:4000/api/booking/reserve \
  -H "Content-Type: application/json" \
  -d '{"showId": "...", "seatIds": ["..."], "apiKey": "flow-booking-secret-key-2026"}'
```

---

## Architectural Decisions

### Concurrency Handling — `SELECT ... FOR UPDATE`

The core concurrency guarantee is implemented using **PostgreSQL row-level locking** inside a Prisma transaction:

```
1. BEGIN TRANSACTION
2. SELECT ... FROM seats WHERE id IN (...) FOR UPDATE
   → Locks the seat rows. Other transactions attempting
     to lock the same rows will wait.
3. Check all seats are AVAILABLE
4. Create Reservation + SeatReservation records
5. UPDATE seats SET status = 'RESERVED'
6. COMMIT
```

This guarantees that even when 100 users attempt to reserve the same seat simultaneously, exactly one succeeds. The locking happens at the **database level**, so it works correctly across all server instances behind a load balancer.

### Shared Booking Logic

Both the frontend-facing API (`reserveSeats` mutation) and the third-party API (`thirdPartyReserveSeats` mutation, `POST /api/booking/reserve`) call the **same underlying function**: `reservationService.reserveSeats()`. The only difference is authentication — frontend uses JWT, third-party uses an API key. All business rules, concurrency protections, and real-time pub/sub broadcasts go through identical code paths.

### Real-Time Updates

- **WebSocket transport** via `graphql-ws` on Apollo Server
- After every reservation/cancellation/expiration, the server publishes a `SEAT_UPDATES` event
- All connected clients receive updated seat state via the `seatUpdates` subscription
- Client replaces seat state atomically on each event — no polling, no HTTP refetch

### Reservation Expiration

Reservations auto-expire after 5 minutes (configurable via `RESERVATION_EXPIRY_MINUTES`). A background service runs every 30 seconds, finds `CONFIRMED` reservations past their `expiresAt`, releases seats, and broadcasts updates via pubsub.

### Optimistic UI

When a user clicks "Reserve", the client immediately marks selected seats as `RESERVED` in the local state before the server responds. On error, the previous state is restored. The subscription eventually confirms the authoritative server state.

### Retry Mechanism

Apollo Client's `RetryLink` with exponential backoff (300ms initial, 3s max, jitter, max 3 attempts) transparently retries mutations on network or server errors. Business-logic errors (e.g., seat already taken) are not retried.

---

## Trade-Offs

| Decision | Trade-Off |
|----------|-----------|
| **`SELECT ... FOR UPDATE`** over optimistic locking | Row locks serialize concurrent access to the same seats, which can slightly reduce throughput under extreme contention. However, it's simpler to reason about and guarantees correctness. |
| **In-memory PubSub** (EventEmitter) | Works perfectly for single-instance. For multi-instance, replace with Redis Pub/Sub (see below). |
| **Local React state** for seats (not Apollo cache) | Subscription updates replace the entire seat array atomically, avoiding stale cache issues. Trade-off is no automatic cache persistence. |
| **`graphql-ws`** over raw WebSockets | Leverages Apollo's subscription infrastructure. Tightly couples us to the GraphQL ecosystem but eliminates manual message handling. |
| **Simple interval-based expiration** over scheduled jobs | No external dependency (no Redis TTL, no cron). Acceptable for a demo; a production system might use a job queue. |
| **No sticky sessions required** for auth | JWT is stateless. WebSocket connections need to reconnect on instance failover, but the `graphql-ws` client handles this with infinite retries. |

---

## Horizontal Scalability (Multi-Instance)

### What Works Across Instances

1. **Database-level locking** — `SELECT ... FOR UPDATE` is managed by PostgreSQL. Instance A and Instance B both lock the same rows through the same database. Correctness is guaranteed regardless of how many server instances are behind the load balancer.

2. **Stateless REST/GraphQL APIs** — JWT authentication is stateless. Any instance can handle any request.

3. **Seeding** — Runs on startup but uses `findFirst` to check if data already exists, so only one instance actually seeds.

### What Needs Redis for Multi-Instance

The in-memory `EventEmitter`-based PubSub (`Apollo5PubSub` in `src/graphql/pubsub/index.js`) is the **only component that breaks across instances**. When server A publishes a `SEAT_UPDATES` event, only clients connected to server A receive it. Clients on server B won't see the update.

**Fix:** Replace `EventEmitter` with Redis Pub/Sub:

```javascript
import Redis from 'ioredis';

const publisher = new Redis();
const subscriber = new Redis();

publish(trigger, payload) {
  publisher.publish(trigger, JSON.stringify(payload));
}

asyncIterator(triggers) {
  subscriber.subscribe(...triggers);
  subscriber.on('message', (channel, message) => {
    pushQueue.push(JSON.parse(message));
  });
  // ... yield from pullQueue
}
```

With this change, a reservation on any instance publishes to Redis, which fans out to all subscribed instances, which then push the update to their local WebSocket clients. The `FOR UPDATE` locking continues to work at the database level without any changes.

---

## Third-Party Booking API

### Endpoints

- **REST:** `POST /api/booking/reserve` — accepts `{ showId, seatIds, apiKey }`
- **GraphQL:** `thirdPartyReserveSeats(showId, seatIds, apiKey)` — mutation

### Authentication

API key passed in the request body, compared against `THIRD_PARTY_API_KEY` env var.

### Shared Logic

Both APIs call `reservationService.reserveSeats()`, the same function used by the frontend. This ensures:
- Same `SELECT ... FOR UPDATE` row-level locking
- Same business validation (seat availability checks)
- Same real-time pub/sub broadcast
- Same transactional guarantees

The only difference is the authentication mechanism and the user identity stored on the reservation (frontend uses the authenticated user; third-party reserves under the `SYSADMIN` account).

---

## Project Structure

```
flow/
├── server/
│   ├── src/
│   │   ├── index.js                    # Entry point (HTTP + WS + Apollo)
│   │   ├── services/
│   │   │   ├── reservationService.js   # Core booking logic
│   │   │   └── expirationService.js    # Background expiry checker
│   │   ├── graphql/
│   │   │   ├── server.js               # Apollo Server setup
│   │   │   ├── schema/                 # GraphQL type definitions
│   │   │   ├── resolvers/              # Resolver implementations
│   │   │   └── pubsub/                 # Event pub/sub (EventEmitter)
│   │   ├── express/
│   │   │   ├── server.js               # Express app setup
│   │   │   ├── routes/                 # REST routes
│   │   │   ├── controllers/            # Request handlers
│   │   │   └── middleware/             # Auth, error, rate-limit
│   │   └── lib/
│   │       └── prisma.js              # Prisma client singleton
│   ├── prisma/
│   │   ├── schema.prisma              # Root schema (delegates to schema/)
│   │   └── schema/
│   │       ├── cinema.prisma          # Show, Seat, Reservation models
│   │       └── auth.prisma            # User model
│   └── tests/
│       ├── concurrency.test.js        # Basic concurrency tests
│       └── reservation.test.js        # Comprehensive tests
├── client/
│   ├── src/
│   │   ├── pages/cinema/CinemaPage.tsx # Main seat reservation page
│   │   ├── components/seat.tsx         # Individual seat component
│   │   ├── components/seat-grid.tsx    # Seat grid layout
│   │   ├── graphql/                    # Queries, mutations, subscriptions
│   │   └── lib/api/graphql-client.ts  # Apollo Client with WS + retry
│   └── Dockerfile
├── docker-compose.yml
└── README.md
```
