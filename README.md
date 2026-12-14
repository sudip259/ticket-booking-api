# Ticket Booking API (`ticket-booking-api`)

A NestJS, Prisma, PostgreSQL, and Redis/BullMQ backend service for concert ticket inventory, idempotent reservations, simulated payment confirmation/cancellation, and automatic booking expiration.

> **Important Scope Note:** This repository currently runs as a single-node local/Docker Compose development stack (one NestJS API container, one PostgreSQL 16 instance, and one Redis 7 instance). Proposed production infrastructure (AWS ALB, multiple API instances, PostgreSQL streaming read replicas, CloudFront CDN, S3 presigned uploads, and CloudWatch monitoring) is documented separately and explicitly marked as **Not Implemented – We Need to Do This**.

---

## Table of Contents

1. [Project Overview and Performance Targets](#1-project-overview-and-performance-targets)
2. [Technology Stack](#2-technology-stack)
3. [Folder Structure and Module Responsibilities](#3-folder-structure-and-module-responsibilities)
4. [Overall System Architecture](#4-overall-system-architecture)
5. [API Endpoints and Validation](#5-api-endpoints-and-validation)
6. [Database Schema, Relationships, and Seed Data](#6-database-schema-relationships-and-seed-data)
7. [Prisma Configuration and Connection Pooling](#7-prisma-configuration-and-connection-pooling)
8. [Booking Flow and Double-Booking Prevention](#8-booking-flow-and-double-booking-prevention)
9. [Idempotency and Network Retries](#9-idempotency-and-network-retries)
10. [Payment Simulation and Future Real Payment Integration](#10-payment-simulation-and-future-real-payment-integration)
11. [Booking Expiration and Inventory Release](#11-booking-expiration-and-inventory-release)
12. [Redis and Caching Strategy](#12-redis-and-caching-strategy)
13. [PostgreSQL Primary and Read Replica Architecture](#13-postgresql-primary-and-read-replica-architecture)
14. [Rate Limiting](#14-rate-limiting)
15. [Proposed Production AWS Infrastructure](#15-proposed-production-aws-infrastructure)
16. [Scaling, Capacity Planning, and Load Testing](#16-scaling-capacity-planning-and-load-testing)
17. [Development Setup, Commands, and Environment Variables](#17-development-setup-commands-and-environment-variables)
18. [Current Implementation and What We Still Need to Do](#current-implementation-and-what-we-still-need-to-do)

---

## 1. Project Overview and Performance Targets

`ticket-booking-api` handles ticket tier listing, atomic multi-tier ticket reservation, idempotent booking creation, simulated payment lifecycle transitions, and delayed expiration of unpaid holds.

### Target Scale and Latency Requirements

| Requirement | Target |
|---|---:|
| Daily Active Users | 1 million |
| Concurrent users | 50,000 |
| API response time | Under 500 ms |
| Latency percentile | p95 |

What these targets mean in practice:

- **1 million DAU does not mean 1 million users are active at the same second.** Daily active users are spread across 24 hours, with peaks during ticket drops or event announcements.
- **50,000 concurrent users does not mean 50,000 requests per second (RPS).** Most concurrent users are reading pages, viewing countdowns, or filling out checkout forms; actual RPS depends on think time, polling frequency, and burst behavior.
- **p95 under 500 ms** means 95% of measured API requests must complete within 500 ms under defined test conditions, while the remaining 5% tail depends on lock contention, garbage collection, database queries, and downstream dependencies.
- **Current status:** These targets are **design goals, not proven benchmarks**. No load tests have been executed yet, and the current single-instance development setup is not sufficient for 50,000 concurrent users without horizontal scaling, distributed rate limiting, dedicated workers, and database tuning.

---

## 2. Technology Stack

| Layer | Technology / Package | Version / Notes |
|---|---|---|
| Runtime | Node.js | `>=22` (Docker image `node:24-alpine`) |
| Package Manager | pnpm | `10.12.1` |
| Framework | NestJS (`@nestjs/core`, `@nestjs/platform-express`) | `^12.6.3` |
| Language | TypeScript | `^6.0.3` (strict mode enabled) |
| Validation & Serialization | `class-validator`, `class-transformer` | Global `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`, `transform`) |
| ORM & Database Driver | Prisma (`@prisma/client`, `@prisma/adapter-pg`, `pg`) | Prisma `7.10.1`, PostgreSQL `16-alpine` |
| Read Replica Package | `@prisma/extension-read-replicas` | `^0.5.0` (installed in `package.json`, **not yet wired into `PrismaService`**) |
| Queue & Background Jobs | BullMQ (`@nestjs/bullmq`, `bullmq`) | `^12.0.2` / `^6.7.14` |
| Cache Client | `ioredis` | `^6.1.1` connecting to Redis `7-alpine` |
| API Documentation | `@nestjs/swagger` | `^12.1.3` served at `/api-docs` and `/api-docs-json` |

---

## 3. Folder Structure and Module Responsibilities

```text
ticket-booking-api/
├── docker-compose.dev.yml              # Local dev stack: api, postgres (16-alpine), redis (7-alpine)
├── Dockerfile.dev                      # Node 24 Alpine dev image running prisma generate + start:dev
├── Makefile                            # Docker Compose wrapper targets (up, down, migrate, seed, lint, etc.)
├── prisma.config.ts                    # Prisma 7 CLI configuration (schema, migrations, seed command)
├── prisma/
│   ├── schema.prisma                   # Models and enums (TicketInventory, Booking, BookingItem, Payment, IdempotencyKey)
│   ├── migrations/                     # SQL migration history
│   └── seeds/
│       ├── index.ts                    # Standalone PrismaPg + PrismaClient seed runner
│       └── ticket.seed.ts              # Upserts VIP, FRONT_ROW, and GA inventory tiers
└── src/
    ├── main.ts                         # Nest bootstrap, global '/api' prefix, ValidationPipe, CORS, Swagger, shutdown hooks
    ├── app.module.ts                   # Root module: ConfigModule, DatabaseModule, CacheModule, feature modules, BullModule
    ├── common/
    │   └── dto/
    │       └── pagination-query.dto.ts # Shared PaginationQueryDto (page >= 1, limit 1..100)
    ├── config/
    │   └── configuration.ts            # Environment config loader (port, databaseUrl, redisUrl, nodeEnv, bookingTtlMs)
    ├── docs/
    │   └── swagger.ts                  # OpenAPI DocumentBuilder setup at /api-docs and /api-docs-json
    └── modules/
        ├── database/
        │   ├── database.module.ts      # @Global() module exporting PrismaService
        │   └── services/
        │       └── prisma.service.ts   # PrismaClient subclass using PrismaPg connection pool
        ├── cache/
        │   ├── cache.module.ts         # @Global() module exporting CacheService
        │   └── services/
        │       └── cache.service.ts    # ioredis wrapper with 800ms timeout, 15s default TTL, fail-open fallback
        ├── tickets/
        │   ├── tickets.module.ts
        │   ├── controllers/tickets.controller.ts
        │   ├── dto/tickets.dto.ts
        │   ├── services/tickets.service.ts
        │   └── repositories/tickets.repository.ts
        ├── bookings/
        │   ├── bookings.module.ts
        │   ├── constants/bookings.constants.ts
        │   ├── controllers/bookings.controller.ts
        │   ├── dto/bookings.dto.ts
        │   ├── processors/booking-expiration.processor.ts
        │   ├── repositories/bookings.repository.ts
        │   └── services/
        │       ├── bookings.service.ts
        │       └── booking-expiration.service.ts
        ├── payments/
        │   ├── payments.module.ts
        │   ├── controllers/payments.controller.ts
        │   ├── dto/payments.dto.ts
        │   ├── repositories/payments.repository.ts
        │   └── services/payments.service.ts
        ├── idempotency/
        │   ├── idempotency.module.ts
        │   └── repositories/idempotency.repository.ts
        └── health/
            ├── health.module.ts
            ├── controllers/health.controller.ts
            ├── dto/health.dto.ts
            ├── interfaces/health.interface.ts
            ├── repositories/prisma-health.repository.ts
            └── services/health.service.ts
```

### Architectural Pattern and Module Communication

The application uses a strict **Controller → Service → Repository** layering inside NestJS feature modules:

- **Controllers** handle HTTP routing, parameter parsing (`ParseUUIDPipe`, `@Headers`, `@Query`, `@Body`), and response serialization via `plainToInstance(..., { excludeExtraneousValues: true })` so only `@Expose()`-decorated DTO properties are returned.
- **Services** enforce business rules, orchestrate `prisma.$transaction(...)` boundaries, compute idempotency hashes, enqueue BullMQ delayed jobs, and interact with `CacheService`.
- **Repositories** encapsulate all Prisma queries and accept an optional or required `Prisma.TransactionClient` (`tx`) so multiple repositories participate in the same database transaction.

How modules connect:

- `DatabaseModule` and `CacheModule` are marked `@Global()`, injecting `PrismaService` and `CacheService` across all modules without re-importing.
- `BookingsModule` imports `TicketsModule`, `IdempotencyModule`, `PaymentsModule`, and registers the `booking-expiration` BullMQ queue. `BookingsService` directly calls `BookingsRepository`, `TicketsRepository`, `IdempotencyRepository`, `PaymentsRepository`, and `CacheService`.
- `PaymentsModule` is imported by `BookingsModule` (which exposes `PaymentsController` routes). To avoid a circular module import between `BookingsModule` and `PaymentsModule`, `PaymentsService` implements `OnModuleInit` and resolves `BookingsRepository` and `TicketsRepository` at startup via NestJS `ModuleRef.get(..., { strict: false })`.
- `HealthModule` binds `PrismaHealthRepository` to the `HEALTH_REPOSITORY` symbol token and exposes `HealthService` to `HealthController`.

---

## 4. Overall System Architecture

The diagram below separates what **currently runs** in development from what is **proposed for production**.

```mermaid
flowchart TB
    subgraph Current["Current Local / Development Architecture (Implemented)"]
        UserDev["Browser / Next.js UI (ticket-booking-ui :3000)"]
        ApiDev["Single NestJS API Process (:4000)<br/>+ In-Process BullMQ Worker"]
        PgPrimaryDev[("PostgreSQL 16 Primary<br/>(Single Instance)")]
        RedisDev[("Redis 7<br/>(BullMQ Queue + CacheService)")]

        UserDev -->|"HTTP /api/*"| ApiDev
        ApiDev -->|"PrismaPg Pool (max: 10)"| PgPrimaryDev
        ApiDev -->|"ioredis + BullMQ"| RedisDev
    end

    subgraph Proposed["Proposed Production AWS Architecture (Not Yet Implemented)"]
        UsersProd["Users (1M DAU / 50k Concurrent)"]
        CF["Amazon CloudFront CDN<br/>(Static UI + Public S3 Media)"]
        S3[("Amazon S3<br/>(Presigned Uploads)")]
        ALB["AWS Application Load Balancer<br/>(Target Group + /api/health)"]
        API1["NestJS API Instance 1"]
        API2["NestJS API Instance N"]
        Workers["Dedicated BullMQ Workers"]
        RedisQueue[("Redis Cluster / ElastiCache<br/>(BullMQ + Rate Limiting)")]
        RedisCache[("Dedicated Redis Cache<br/>(Read-Heavy Caching)")]
        PgPrimary[("PostgreSQL Primary<br/>(Writes & Transactions)")]
        PgReplica[("PostgreSQL Read Replica<br/>(Eligible Reads)")]
        PayGW["Real Payment Gateway<br/>(Webhooks & Reconciliation)"]
        CW["AWS CloudWatch<br/>(Metrics, Logs, Alarms)"]

        UsersProd --> CF
        CF --> S3
        UsersProd -->|"Dynamic API Requests"| ALB
        ALB --> API1
        ALB --> API2
        API1 --> RedisQueue
        API2 --> RedisQueue
        API1 --> RedisCache
        API2 --> RedisCache
        API1 -->|"Writes / Booking Tx"| PgPrimary
        API2 -->|"Writes / Booking Tx"| PgPrimary
        API1 -.->|"Read-Only Queries"| PgReplica
        API2 -.->|"Read-Only Queries"| PgReplica
        PgPrimary -->|"Streaming Replication"| PgReplica
        RedisQueue --> Workers
        Workers --> PgPrimary
        API1 --> PayGW
        PayGW -.->|"Webhooks"| ALB
        API1 -.-> S3
        ALB -.-> CW
        PgPrimary -.-> CW
        RedisCache -.-> CW
    end
```

### Request Travel Path (Current Implementation)

1. The Next.js frontend sends HTTP requests via Axios to `NEXT_PUBLIC_API_URL` (`http://localhost:4000/api`).
2. `main.ts` routes all endpoints under the global `/api` prefix (while Swagger is mounted at `/api-docs`) and runs the global `ValidationPipe`.
3. The matched controller delegates to its service.
4. For writes (`POST /api/bookings`, `PATCH /api/payments/:id/confirm`, `PATCH /api/payments/:id/cancel`), the service opens an interactive `prisma.$transaction`, performs atomic updates against PostgreSQL via repositories, and (for bookings) schedules a delayed BullMQ job in Redis.
5. For reads, `TicketsController.list` queries PostgreSQL directly, whereas `BookingsController.findById` and `BookingsController.findAll` check `CacheService` in Redis before querying PostgreSQL.

---

## 5. API Endpoints and Validation

All application endpoints share the global prefix `/api` configured in `src/main.ts`. Global validation uses `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })`, which strips unknown fields and rejects requests containing non-whitelisted properties with `400 Bad Request`.

| Method & Route | Controller Method | Request Inputs & Validation | Response & Serialization |
|---|---|---|---|
| `GET /api/tickets` | `TicketsController.list` | None | `TicketResponseDto[]` ordered by `priceCents` descending (`id`, `tier`, `currency: "USD"`, `priceCents`, `total`, `available`). |
| `POST /api/bookings` | `BookingsController.create` | Header: `idempotency-key` (`string`). Body `CreateBookingDto`: `userId` (`@IsString`, `@IsNotEmpty`), `items` (`@IsArray`, `@ArrayMinSize(1)`, `@ArrayUnique` by `tier`, nested `CreateBookingItemDto`: `tier` in `TicketTier`, `quantity` integer `>= 1`). | `BookingResponseDto` (`id`, `userId`, `status`, `currency`, `totalCents`, `expiresAt`, `createdAt`, `items[]`, `payment`). |
| `GET /api/bookings` | `BookingsController.findAll` | Query `BookingQueryDto` (extends `PaginationQueryDto`): `page` (int `>= 1`, default `1`), `limit` (int `1..100`, default `10`), optional `status` (`BookingStatus`). | `BookingListResponseDto` (`data: BookingResponseDto[]`, `total`, `page`, `limit`). |
| `GET /api/bookings/:id` | `BookingsController.findById` | Route param `id` (`string`). | `BookingResponseDto` with `items` and `payment`. Throws `404` if not found. |
| `PATCH /api/payments/:id/confirm` | `PaymentsController.confirm` | Route param `id` (`ParseUUIDPipe`). Body `PaymentConfirmationDto`: `userId` (`@IsString`). | Updated `Payment` record including nested `booking` and `items`. |
| `PATCH /api/payments/:id/cancel` | `PaymentsController.cancel` | Route param `id` (`ParseUUIDPipe`). Body `PaymentConfirmationDto`: `userId` (`@IsString`). | `Payment` record including nested `booking` (now `CANCELLED`) and `items`. |
| `GET /api/health` | `HealthController.check` | None | `HealthResponseDto`: `{ status: "ok", database: "ok" }` after `SELECT 1`. |

### Swagger / OpenAPI

Configured in `src/docs/swagger.ts`:

- **Swagger UI:** `http://localhost:4000/api-docs`
- **OpenAPI JSON:** `http://localhost:4000/api-docs-json`
- Tags registered in `DocumentBuilder`: `Tickets`, `Bookings`, `Health`. (Note: `TicketsController` and `HealthController` have `@ApiTags`, `@ApiOperation`, and `@ApiOkResponse` decorators; `BookingsController` and `PaymentsController` rely on NestJS Swagger's controller discovery without explicit `@ApiTags` decorators.)

### Implementation Notes Observed in Controllers

- In `BookingsController.create`, `@Headers('idempotency-key')` is passed directly to `BookingsService.create` without a pipe validating that the header is non-empty. Adding a dedicated guard or header validation pipe is a straightforward hardening step.
- In `BookingsController.findAll`, `query` (`BookingQueryDto`) is passed as the first argument to `this.bookingsService.findAll(query)` without passing `query.status` as the second `status` argument, so `status` filtering on `GET /api/bookings?status=PENDING` is currently ignored by the controller even though `BookingsService.findAll` and `BookingsRepository.findAll` implement the `status` parameter.

---

## 6. Database Schema, Relationships, and Seed Data

Defined in `prisma/schema.prisma` using PostgreSQL enums and UUID primary keys.

### Models and Relationships

```mermaid
erDiagram
    TicketInventory {
        uuid id PK
        TicketTier tier UK
        int priceCents
        int total
        int available
    }

    Booking {
        uuid id PK
        string userId
        BookingStatus status
        char3 currency
        int totalCents
        datetime expiresAt
        datetime createdAt
    }

    BookingItem {
        uuid id PK
        uuid bookingId FK
        TicketTier tier
        int quantity
        int unitPriceCents
        int lineTotalCents
    }

    Payment {
        uuid id PK
        uuid bookingId FK,UK
        string reference UK
        int amount
        char3 currency
        PaymentStatus status
        PaymentProvider provider
        datetime createdAt
        datetime updatedAt
    }

    IdempotencyKey {
        uuid id PK
        string key UK
        string requestHash
        IdempotencyStatus status
        uuid bookingId FK
        datetime createdAt
    }

    Booking ||--|{ BookingItem : "has items (cascade)"
    Booking ||--o| Payment : "has payment (cascade)"
    Booking ||--o{ IdempotencyKey : "tracks retries (cascade)"
```

### Enums

- **`BookingStatus`:** `PENDING`, `CONFIRMED`, `FAILED`, `EXPIRED`, `CANCELLED`
- **`TicketTier`:** `VIP`, `FRONT_ROW`, `GA`
- **`IdempotencyStatus`:** `PROCESSING`, `COMPLETED`
- **`PaymentStatus`:** `PENDING`, `CONFIRMED`, `FAILED`
- **`PaymentProvider`:** `SIMULATOR`

### Indexes

- `TicketInventory`: unique index on `tier`
- `Booking`: composite indexes on `(userId, createdAt)` and `(status, expiresAt)`
- `BookingItem`: index on `bookingId`
- `Payment`: unique indexes on `bookingId` and `reference`
- `IdempotencyKey`: unique index on `key`, index on `createdAt`

### Seeded Inventory (`prisma/seeds/ticket.seed.ts`)

| Tier | `priceCents` | Display Price | `total` | `available` |
|---|---:|---:|---:|---:|
| `VIP` | `10000` | $100.00 | `100,000` | `100,000` |
| `FRONT_ROW` | `5000` | $50.00 | `1,000,000` | `1,000,000` |
| `GA` | `1000` | $10.00 | `100,000,000` | `100,000,000` |

`seedTickets` uses `upsert` on `tier` with an empty `update: {}`, so re-running seeds is safe and preserves existing remaining inventory.

---

## 7. Prisma Configuration and Connection Pooling

`PrismaService` (`src/modules/database/services/prisma.service.ts`) extends `PrismaClient` using Prisma 7's driver adapter `@prisma/adapter-pg` (`PrismaPg`).

### Actual Pool Settings

| Setting | Value in `PrismaService` | Purpose |
|---|---:|---|
| `connectionString` | `process.env.DATABASE_URL` | Connects to PostgreSQL primary |
| `max` | `10` | Maximum concurrent connections in this process's pool |
| `connectionTimeoutMillis` | `2000` (2 seconds) | Maximum wait time for an available pool connection before failing |
| `idleTimeoutMillis` | `30000` (30 seconds) | Closes idle connections after 30 seconds |

### Why Connection Pooling Matters When Scaling

Each PostgreSQL connection consumes memory and backend worker resources on the database server. With `max: 10`, one NestJS API process opens at most 10 database connections. However, when scaling horizontally:

- **10 API instances × `max: 10` = up to 100 connections.**
- **30 API instances + separate worker processes × `max: 10` = 300+ connections**, which can exceed PostgreSQL's `max_connections` limit if unbudgeted.
- Adding more NestJS instances without adjusting per-instance `max` or introducing **PgBouncer / AWS RDS Proxy** (transaction-mode pooling) can exhaust PostgreSQL connection slots and degrade latency for all instances.

> **Current vs. Future:** The current `max: 10` pool works for single-instance development. Before scaling out behind an ALB, we need to calculate total connections across all API and worker tasks and introduce PgBouncer or RDS Proxy if connection counts approach PostgreSQL's limit.

---

## 8. Booking Flow and Double-Booking Prevention

PostgreSQL is the single source of truth for ticket availability. The frontend displays inventory for convenience, but all reservation checks and decrements happen atomically inside PostgreSQL.

### Step-by-Step Code Trace

1. **Request Intake (`BookingsController.create`):** Receives `POST /api/bookings` with header `idempotency-key` and validated `CreateBookingDto` (`userId`, `items[]`).
2. **Canonical Request Hashing (`BookingsService.#hashRequest`):** Sorts `dto.items` alphabetically by `tier` (`FRONT_ROW`, `GA`, `VIP`) and computes a SHA-256 hex digest of `{ userId, items }`. Sorting items ensures consistent ordering across retries and consistent lock acquisition order across multi-tier bookings.
3. **Interactive Transaction (`BookingsService.create`):** Opens `this.prisma.$transaction(async (tx) => { ... })`. All subsequent reads and writes share `tx`.
4. **Idempotency Check & Lock (`#resolveExistingBooking` & `IdempotencyRepository.create`):**
   - Looks up `idempotencyKey` via `IdempotencyRepository.findByKey(idempotencyKey, tx)`.
   - If not found, inserts `{ key: idempotencyKey, requestHash, status: PROCESSING }` using `createMany({ skipDuplicates: true })`. If `count === 0` (concurrent duplicate beat this transaction), throws `409 Conflict` (`"Booking is already being processed"`).
5. **Inventory Lookup (`TicketsRepository.findByTiers`):** Fetches `TicketInventory` rows matching all requested tiers. If any tier is missing (`inventory.length !== bookings.length`), throws `404 Not Found`.
6. **Atomic Inventory Reservation (`BookingsService.#resolveBookingItems` → `TicketsRepository.reserveTickets`):**
   - For each sorted item, performs a quick check (`ticket.available < item.quantity`) and then calls `TicketsRepository.reserveTickets(item.tier, item.quantity, tx)`.
   - `reserveTickets` runs `tx.ticketInventory.updateMany({ where: { tier, available: { gte: quantity } }, data: { available: { decrement: quantity } } })`.
   - **How PostgreSQL prevents overbooking:** Under PostgreSQL's `READ COMMITTED` isolation, an `UPDATE` with `WHERE tier = $1 AND available >= $2` acquires a row-level lock on that `TicketInventory` row. If two concurrent transactions attempt to reserve the last 2 `VIP` tickets at the exact same moment:
     - Transaction A locks the `VIP` row, sees `available >= 2`, decrements `available` to `0`, and holds the row lock until commit.
     - Transaction B blocks on the `VIP` row lock until Transaction A commits. Once A commits, PostgreSQL re-evaluates the `WHERE` predicate (`available >= 2`) against the newly committed row (`available = 0`), matches `0` rows, and returns `reserved.count === 0`.
     - `BookingsService` sees `!reserved.count`, throws `ConflictException("Insufficient tickets available for VIP")`, and Prisma rolls back Transaction B completely (including any earlier tier decrements in the loop and its `IdempotencyKey` insert).
7. **Booking & BookingItem Creation (`BookingsRepository.create`):** Computes `expiresAt = now + BOOKING_EXPIRATION_MINUTES * 60 * 1000` (5 minutes) and creates the `Booking` (`status: PENDING`) with nested `BookingItem` rows capturing `unitPriceCents` and `lineTotalCents`.
8. **Expiration Job Enqueue (`expirationQueue.add`):** Enqueues `expire-booking` on the BullMQ `booking-expiration` queue with `delay: Math.max(0, expiresAt.getTime() - Date.now())` and `jobId: expire-booking-${booking.id}`.
9. **Simulated Payment Creation (`PaymentsRepository.create`):** Creates a linked `Payment` (`status: PENDING`, `provider: SIMULATOR`, `reference: pay-${booking.id}-${Date.now()}`, `amount: totalCents`).
10. **Idempotency Completion & Commit (`IdempotencyRepository.complete`):** Updates `IdempotencyKey` to `status: COMPLETED` with `bookingId`, commits the transaction, and returns the booking + payment via `BookingResponseDto`.

```mermaid
sequenceDiagram
    actor UserA as User A
    actor UserB as User B
    participant API as NestJS BookingsController / BookingsService
    participant DB as PostgreSQL (prisma.$transaction)
    participant Redis as Redis (BullMQ)

    par Concurrent requests for last 2 VIP tickets
        UserA->>API: POST /api/bookings (VIP x2, key-A)
        UserB->>API: POST /api/bookings (VIP x2, key-B)
    end

    API->>DB: Tx A: Insert IdempotencyKey (PROCESSING)
    API->>DB: Tx B: Insert IdempotencyKey (PROCESSING)

    API->>DB: Tx A: reserveTickets (UPDATE available -= 2 WHERE available >= 2)
    Note over DB: Tx A acquires row lock on VIP row (available: 2 -> 0)
    API->>DB: Tx B: reserveTickets (blocks waiting on VIP row lock)

    API->>DB: Tx A: Create Booking (PENDING) + BookingItems + Payment (PENDING)
    API->>Redis: Tx A: Enqueue expire-booking (delay 5m)
    API->>DB: Tx A: Update IdempotencyKey (COMPLETED) & COMMIT
    DB-->>API: Tx A committed (available = 0)
    API-->>UserA: 201 Created (BookingResponseDto)

    Note over DB: Tx B wakes up, re-evaluates WHERE available >= 2 -> 0 rows matched
    DB-->>API: Tx B reserveTickets returns count = 0
    API->>DB: Tx B throws ConflictException -> ROLLBACK
    API-->>UserB: 409 Conflict ("Insufficient tickets available for VIP")
```

### What This Design Prevents (and One Defense-in-Depth Gap)

- **Double booking / overbooking:** Prevented by PostgreSQL row-level locking on conditional `available >= quantity` updates.
- **Partial booking creation:** Prevented because multi-tier reservations, `Booking`, `BookingItem[]`, `Payment`, and `IdempotencyKey` all execute inside one `prisma.$transaction`.
- **Negative inventory:** Prevented by the `available: { gte: quantity }` predicate in `reserveTickets`. As an extra database-level safeguard, we should also add a PostgreSQL `CHECK ("available" >= 0)` constraint in a future migration.

---

## 9. Idempotency and Network Retries

`BookingsService.create` requires an `idempotency-key` HTTP header and persists its lifecycle in the `IdempotencyKey` table (`key` has a unique index).

### How Duplicate and Concurrent Requests Are Handled

| Scenario | Database State Found in `IdempotencyRepository.findByKey` / `create` | Backend Behavior |
|---|---|---|
| **First request** | No existing `IdempotencyKey` row | Inserts `status: PROCESSING`, reserves inventory, creates booking, marks `status: COMPLETED` with `bookingId`, returns booking. |
| **Network retry after success** (same `key`, same payload hash) | Existing row with `booking` attached and `existing.requestHash === requestHash` | Returns the already-created `existing.booking` without reserving inventory again or creating a second booking. |
| **Same key, different payload** (same `key`, `existing.requestHash !== requestHash`) | Existing row with mismatched SHA-256 hash | Throws `400 Bad Request`: `"This request key has already been used for a different booking."` |
| **Concurrent retry while in-flight** (same `key`, `booking` still `null`) | Either `findByKey` sees `existing` without `booking`, or `createMany({ skipDuplicates: true })` returns `count: 0` | Throws `409 Conflict`: `"Your booking is being processed. Please wait a moment."` (or `"Booking is already being processed"`). |

### Example: Client Timeout After Backend Commit

If a user submits `POST /api/bookings` and the connection drops after PostgreSQL commits the transaction but before the browser receives the HTTP `201` response:

1. Because the transaction committed, `TicketInventory` was decremented once, `Booking` exists, and `IdempotencyKey` has `status: COMPLETED` and `bookingId`.
2. If the client retries with the **exact same `Idempotency-Key` header and identical body**, `BookingsService.#resolveExistingBooking` finds the completed `IdempotencyKey` record, verifies the SHA-256 `requestHash`, and returns the existing booking without double-reserving tickets.

### Current Limitations in Idempotency

1. **Frontend key generation:** Currently, `ticket-booking-ui` calls `crypto.randomUUID()` inside `createBooking` on every mutation call instead of preserving one idempotency key per checkout attempt across retries.
2. **Replay payload shape:** `IdempotencyRepository.findByKey` includes `booking: { include: { items: true } }` (it omits the `payment` relation), whereas initial booking creation returns `{ ...booking, payment }`.
3. **Header presence validation & cleanup:** `BookingsController.create` does not validate that `idempotency-key` is non-empty before entering the service, and there is no scheduled job cleaning up expired `IdempotencyKey` records (though `@@index([createdAt])` already exists for future cleanup).

---

## 10. Payment Simulation and Future Real Payment Integration

The current system uses a **simulated payment provider (`PaymentProvider.SIMULATOR`)** so the full booking-to-payment-to-release lifecycle can be tested end-to-end without external gateway credentials.

### Current Simulated Payment Flow

1. **Creation:** When `BookingsService.create` creates a `PENDING` booking, it creates a 1-to-1 `Payment` record in the same transaction:
   - `status: PaymentStatus.PENDING`
   - `provider: PaymentProvider.SIMULATOR`
   - `amount: totalCents`, `currency: booking.currency` (`"USD"`)
   - `reference: pay-${booking.id}-${Date.now()}`
2. **Confirm (`PATCH /api/payments/:id/confirm` with `{ userId }`):**
   - Runs inside `prisma.$transaction`.
   - Fetches payment + `booking` + `items`; throws `404 Not Found` if missing or `payment.booking.userId !== userId`.
   - If `payment.status === CONFIRMED`, returns `payment` immediately (idempotent).
   - If `payment.status !== PENDING`, throws `409 Conflict`.
   - Conditionally updates `Booking` (`where: { id: payment.bookingId, status: PENDING }`) to `CONFIRMED`. If `count === 0` (e.g., booking already expired or cancelled), throws `409 Conflict ("Booking cannot be confirmed")` and rolls back.
   - Conditionally updates `Payment` (`where: { id, status: PENDING }`) to `CONFIRMED`.
3. **Cancel (`PATCH /api/payments/:id/cancel` with `{ userId }`):**
   - Runs inside `prisma.$transaction`.
   - Verifies ownership (`payment.booking.userId === userId`).
   - If `payment.status === FAILED`, returns `payment`. If `payment.status !== PENDING`, throws `409 Conflict`.
   - Conditionally updates `Booking` from `PENDING` to `CANCELLED`. If `count === 0`, throws `409 Conflict`.
   - Iterates over `payment.booking.items` and restores inventory via `TicketsRepository.releaseTickets(item.tier, item.quantity, tx)`.

```mermaid
stateDiagram-v2
    [*] --> PENDING: POST /api/bookings<br/>(Booking: PENDING, Payment: PENDING)
    PENDING --> CONFIRMED: PATCH /api/payments/:id/confirm<br/>(Booking: CONFIRMED, Payment: CONFIRMED)
    PENDING --> CANCELLED: PATCH /api/payments/:id/cancel<br/>(Releases inventory; Booking: CANCELLED)
    PENDING --> EXPIRED: BullMQ expire-booking after 5m<br/>(Releases inventory; Booking: EXPIRED)
```

### Important Quirks in the Current Simulation

- **Cancelled payment status:** `PaymentsService.cancel` updates `Booking.status` to `CANCELLED` and releases tickets, **but does not call `paymentsRepository.updateStatus(paymentId, PaymentStatus.FAILED, tx)`**, so the `Payment` row remains `PENDING` after cancellation.
- **No failure simulation endpoint:** `BookingStatus.FAILED` and `PaymentStatus.FAILED` exist in the Prisma schema and frontend badges, but no backend endpoint currently transitions a payment or booking to `FAILED`.

### What We Need Before Integrating a Real Payment Gateway (Stripe / Adyen / etc.)

1. **Provider transaction references:** Create real PaymentIntents / checkout sessions and store the gateway's external ID in `Payment.reference` (and expand `PaymentProvider` enum).
2. **Provider-side idempotency:** Pass deterministic idempotency keys (e.g., `booking.id`) to the payment provider API to prevent duplicate charges on network retries.
3. **Webhook endpoint & signature verification:** Add a verified webhook endpoint (using raw request bodies and HMAC/SDK signature verification) as the authoritative confirmation channel when users close their browser before returning from checkout.
4. **Duplicate webhook handling:** Handle out-of-order and repeated webhook deliveries idempotently using conditional status updates and/or stored event IDs.
5. **Network timeout & reconciliation:** Add a background reconciliation job that queries the gateway for `PENDING` payments near/past expiration before releasing inventory, avoiding the race where a user paid at the gateway right as the hold expired.

---

## 11. Booking Expiration and Inventory Release

Unpaid `PENDING` bookings hold inventory temporarily so tickets are not locked indefinitely.

### Actual Implementation

- **Configured Duration:** `BOOKING_EXPIRATION_MINUTES = 5` (5 minutes / 300,000 ms) in `src/modules/bookings/constants/bookings.constants.ts`. (`src/config/configuration.ts` also parses `BOOKING_TTL_MS` defaulting to `300000`, though `BookingsService` currently uses `BOOKING_EXPIRATION_MINUTES` directly.)
- **Expiration Timestamp:** Set on `Booking.expiresAt` at creation time (`Date.now() + 5 * 60 * 1000`).
- **Scheduling:** `BookingsService.create` adds a delayed BullMQ job named `expire-booking` (`BOOKING_EXPIRATION_JOB`) to queue `booking-expiration` (`BOOKING_EXPIRATION_QUEUE`) with `jobId: expire-booking-${booking.id}`, `delay: Math.max(0, expiresAt.getTime() - Date.now())`, and `removeOnComplete: true`.
- **Detection & Execution:** `BookingExpirationProcessor` (`@Processor('booking-expiration')` extending `WorkerHost`) consumes the delayed job and calls `BookingExpirationService.expireBooking(job.data.bookingId)`.
- **Safe Inventory Release & Race Protection:**
  1. `expireBooking` opens a `prisma.$transaction`.
  2. Fetches the booking and its `items`. If missing or `booking.status !== BookingStatus.PENDING` (e.g., already `CONFIRMED` or `CANCELLED`), it exits without touching inventory.
  3. Executes `BookingsRepository.updateStatus(bookingId, BookingStatus.PENDING, BookingStatus.EXPIRED, tx)` (`updateMany` with `where: { id, status: PENDING }`).
  4. **Preventing double release & payment-vs-expiration races:** If `PaymentsService.confirm` and `expireBooking` execute concurrently around the 5-minute mark, PostgreSQL serializes their updates on the `Booking` row. Whichever commits first moves `status` out of `PENDING`; the second sees `updateMany` return `count: 0`, aborts/returns, and never confirms an expired booking or releases inventory for a confirmed/already-expired booking.
  5. Only when `updated.count > 0` does `expireBooking` loop over `booking.items` and increment `TicketInventory.available` via `TicketsRepository.releaseTickets`.

```mermaid
flowchart TD
    A["BullMQ triggers expire-booking job after 5 min"] --> B["Open prisma.$transaction"]
    B --> C["Fetch Booking + BookingItems"]
    C --> D{"Booking exists AND<br/>status === PENDING?"}
    D -- No --> E["Exit (already CONFIRMED / CANCELLED / EXPIRED)"]
    D -- Yes --> F["UPDATE Booking SET status = EXPIRED<br/>WHERE id = ? AND status = PENDING"]
    F --> G{"updated.count > 0?"}
    G -- "No (concurrent confirm/cancel won)" --> E
    G -- Yes --> H["Loop BookingItems: TicketsRepository.releaseTickets<br/>(increment available)"]
    H --> I["Commit transaction (tickets available again)"]
```

### Example

If User A reserves 2 `GA` tickets at `12:00:00`, `expiresAt` is `12:05:00` and a delayed job is queued for 300,000 ms. If User A does not confirm payment by `12:05:00`, `BookingExpirationProcessor` runs `expireBooking`, transitions the booking to `EXPIRED`, and adds 2 back to `GA.available` so User B can immediately reserve them.

### What We Still Need to Do for Expiration Reliability

- **Database fallback sweep:** If Redis restarts without AOF/RDB persistence or a BullMQ job is lost, `PENDING` bookings can remain un-expired indefinitely. We need a periodic background sweep querying `Booking` for `status = 'PENDING' AND expiresAt < NOW()` (using the existing `@@index([status, expiresAt])` index).
- **BullMQ Redis config:** `AppModule` currently hardcodes `BullModule.forRoot({ connection: { host: 'redis', port: 6379 } })` instead of parsing `REDIS_URL`, which breaks non-Docker local runs unless a `redis` host alias exists.
- **Dedicated worker process:** Currently `BookingExpirationProcessor` runs inside the API server process; in production, queue workers should run as separate processes/containers so scaling API instances does not create unnecessary worker contention.

---

## 12. Redis and Caching Strategy

Redis 7 currently serves **two roles** in `ticket-booking-api`:

1. **BullMQ Job Queue (`booking-expiration`):** Stores delayed expiration jobs via `@nestjs/bullmq`.
2. **Application Cache (`CacheService`):** `src/modules/cache/services/cache.service.ts` wraps `ioredis` (`REDIS_URL`) with:
   - `DEFAULT_CACHE_TTL_SECONDS = 15`
   - `CACHE_REQUEST_TIMEOUT_MS = 800`, `connectTimeout: 1000`, `maxRetriesPerRequest: 1`, `enableOfflineQueue: false`
   - Fail-open error handling (`execute()` catches Redis errors, logs warnings, and returns `null`/`undefined` so Redis outages do not crash API requests).

### Where Caching Is and Is Not Currently Used

| Endpoint / Method | Uses `CacheService`? | Current Behavior & Details |
|---|---|---|
| `BookingsService.findOne(id)` (`GET /api/bookings/:id`) | **Yes** | Reads/writes key `booking:${id}` with a 15-second TTL. |
| `BookingsService.findAll(pagination, status)` (`GET /api/bookings`) | **Yes** | Reads/writes key `bookings:${page}:${limit}:${status ?? 'all'}` with a 15-second TTL. |
| `TicketsService.findAll()` (`GET /api/tickets`) | **No** | Queries PostgreSQL directly on every request. |

### Caching Gaps and Rules We Must Follow

1. **Missing cache invalidation (important current gap):** `BookingsService.create`, `PaymentsService.confirm`, `PaymentsService.cancel`, and `BookingExpirationService.expireBooking` do **not** call `cacheService.delete(...)` on `booking:${id}` or invalidate `bookings:*` list keys. As a result, `GET /api/bookings/:id` and `GET /api/bookings` can serve stale booking/payment status for up to 15 seconds after payment confirmation, cancellation, or expiration.
2. **Public read-heavy endpoints are uncached:** `GET /api/tickets` hits PostgreSQL on every page load. Adding a short-TTL cache (e.g., 1–5 seconds) with invalidation on reservation/release—or introducing caching when CloudWatch shows read load—would reduce repetitive `TicketInventory` reads.
3. **Correctness rules:**
   - **PostgreSQL remains the source of truth for inventory.** `BookingsService.create` must always execute reservation against PostgreSQL, never against cached counts.
   - **Checkout/payment views must not trust stale cache data** without invalidation on state changes.
   - **Separate Redis deployments in production:** Consider separating the BullMQ Redis instance (persistence-enabled for durable jobs) from the cache Redis instance (eviction-configured such as `allkeys-lru`).

---

## 13. PostgreSQL Primary and Read Replica Architecture

### Current Configuration

We currently run a **single PostgreSQL 16 instance** (`postgres:16-alpine` in `docker-compose.dev.yml`) connected via `process.env.DATABASE_URL`.

Although `@prisma/extension-read-replicas` (`^0.5.0`) is present in `package.json` and an unused `postgres_replica_data` volume is declared in `docker-compose.dev.yml`, **no replica container, streaming replication, `DATABASE_REPLICA_URL`, or Prisma `readReplicas` extension is configured in `PrismaService`**.

### Intended Production Primary/Replica Strategy

- **Primary Database:** Handles all writes (`BookingsService.create`, `PaymentsService.confirm`/`cancel`, `BookingExpirationService.expireBooking`), all Prisma migrations, and consistency-critical reads (checkout status checks right after payment, booking verification).
- **Read Replica(s):** Handle eligible read-heavy queries that can tolerate slight replication lag, such as `GET /api/tickets` (display availability) or historical `GET /api/bookings` browsing.
- **Important operational constraints:**
  - Read replicas improve **read capacity, not write throughput** (every write still lands on the primary and must be replicated).
  - Replication lag can cause read-after-write anomalies (e.g., a user redirected to `/checkout/[bookingId]` immediately after `POST /api/bookings` might get a `404` if routed to a lagging replica). Consistency-sensitive reads must route to the primary.
  - Read replicas are **not a substitute for backups** or automated failover (which requires RDS Multi-AZ / Patroni / managed failover).
  - **What we need to do:** Provision an actual PostgreSQL streaming replica, configure `DATABASE_REPLICA_URL`, wire `@prisma/extension-read-replicas` into `PrismaService`, and explicitly route checkout/payment reads to `$primary()`.

---

## 14. Rate Limiting

**Current Status: Not Implemented – We Need to Do This.**

There is currently no rate limiting (`@nestjs/throttler`, Express middleware, or Redis-backed limiter) on any endpoint.

### Why We Need It and How to Implement It

- Without rate limiting, bots or misbehaving clients can flood `POST /api/bookings` (causing row-lock contention on `TicketInventory`), `PATCH /api/payments/:id/*`, and `GET /api/bookings`.
- **Why in-memory rate limiting is insufficient:** When scaling horizontally across multiple NestJS instances behind an ALB, an in-memory counter tracks requests per instance only, allowing clients to bypass limits by distributing requests across instances.
- **What we need to build:** Install `@nestjs/throttler` with a **Redis-backed storage adapter** (sharing rate-limit counters across all API instances) and apply stricter limits on write endpoints (`POST /api/bookings`, `PATCH /api/payments/:id/confirm`, `PATCH /api/payments/:id/cancel`) than on read endpoints (`GET /api/tickets`).

---

## 15. Proposed Production AWS Infrastructure

None of the AWS components below are currently provisioned or implemented in this repository. They represent the target production deployment architecture.

### AWS Application Load Balancer (ALB)

We need to deploy and configure an AWS Application Load Balancer before distributing production traffic across multiple backend instances.

```mermaid
flowchart LR
    Client["Client / Next.js UI"] --> ALB["AWS Application Load Balancer"]
    subgraph TG["ALB Target Group (Health check: GET /api/health)"]
        API1["NestJS Instance 1"]
        API2["NestJS Instance 2"]
        API3["NestJS Instance N"]
    end
    ALB -->|"Healthy Targets"| API1
    ALB -->|"Healthy Targets"| API2
    ALB -->|"Healthy Targets"| API3
```

- **Request flow:** Client request → ALB listener (HTTPS) → ALB evaluates Target Group health (`GET /api/health` checking PostgreSQL connectivity via `SELECT 1`) → forwards to a healthy NestJS instance → returns response through ALB.
- **Stateless API requirement:** Our NestJS API keeps session/booking/queue state in PostgreSQL and Redis rather than local memory, allowing an Auto Scaling Group or ECS service to add or remove instances safely. (Rate limiting must also be moved to Redis before multi-instance deployment.)
- **Limitation:** An ALB distributes traffic across instances; it does not increase per-instance capacity, fix slow database queries, or guarantee sub-500 ms p95 latency on its own.

### Amazon S3 Presigned Uploads

**Not Implemented – We Need to Do This.** Currently tickets and events have no image or file upload functionality. If event banners, venue maps, or user attachments are added:

1. Frontend requests an upload URL from an authenticated backend endpoint.
2. Backend validates authorization, file size limits, and allowed MIME types, generating a unique object key and a short-lived S3 presigned `PUT` URL.
3. Frontend uploads the binary directly to a private S3 bucket (keeping large file payloads off NestJS API instances).
4. Backend stores only the S3 object key in PostgreSQL, serving public images via CloudFront.

### CloudFront CDN

**Not Implemented – We Need to Do This.**

```mermaid
flowchart LR
    User["User Browser"] --> CF["CloudFront Edge Location"]
    CF -->|"Cache Hit (static JS/CSS, public S3 images)"| User
    CF -->|"Cache Miss (static assets)"| Origin["Next.js / S3 Origin"]
    User -->|"Dynamic API (no public CDN cache)"| ALB["AWS ALB -> NestJS API"]
```

- CloudFront caches versioned Next.js static assets (`/_next/static/*`) and public S3 event images at edge locations using `Cache-Control` headers and TTLs.
- Private or mutable API responses—such as `GET /api/bookings`, `GET /api/bookings/:id`, and payment endpoints—must **not** be cached on a public CDN (`Cache-Control: no-store`).

### AWS CloudWatch Monitoring

**Not Implemented – We Need to Do This.** Currently the application only logs to stdout via NestJS `Logger`. Before production, we need CloudWatch metrics, structured logs, and alarms covering:

- **ALB & NestJS:** Request count, target response time (p50, p95, p99), HTTP `4xx`/`5xx` rates, healthy/unhealthy target counts, CPU/memory.
- **PostgreSQL:** CPU, active database connections vs. `max_connections`, lock wait times / slow queries on `TicketInventory`, storage IOPS, and read replica lag (once configured).
- **Redis:** Memory usage, evictions, CPU, connected clients, and `CacheService` hit/miss ratios.
- **BullMQ Workers:** Queue depth on `booking-expiration`, job processing duration, and failed/stalled jobs.

Monitoring should drive scaling decisions empirically—for example, adding API instances when API CPU rises, tuning queries or adding read replicas when DB CPU climbs, sizing pools/PgBouncer when connection counts spike, and expanding `CacheService` only where repeated expensive reads are measured.

---

## 16. Scaling, Capacity Planning, and Load Testing

### Bottlenecks and Realistic Limits

Scaling toward **1 million DAU, 50,000 concurrent users, and p95 < 500 ms** requires understanding what each component can and cannot solve:

- **Hot-row contention on `TicketInventory`:** There are only 3 rows (`VIP`, `FRONT_ROW`, `GA`) in `TicketInventory`. During a high-demand ticket drop where thousands of users attempt to book `VIP` simultaneously, PostgreSQL row-level locking serializes concurrent `reserveTickets` updates on that single `VIP` row. Adding 20 API instances will not speed up that single row lock—and can make lock queues longer if connection limits aren't managed. Potential future mitigations include sharded inventory buckets, virtual waiting rooms/queues for drops, or Redis pre-gating before database confirmation.
- **ALB / Horizontal API Scaling:** Helps CPU-bound NestJS work (validation, JSON serialization, hashing), not database write contention.
- **Read Replicas:** Scale read-only queries, not write throughput.
- **Connection Pooling:** Prevents connection exhaustion, not slow queries.
- **Redis Caching:** Cuts repeated reads (such as `GET /api/tickets` once cached), but cannot replace authoritative PostgreSQL inventory checks.
- **External Payment Gateways:** Real payment providers introduce network latency outside our database's control; asynchronous webhooks and decoupled checkout UX become essential.

### Load Testing Strategy (Not Yet Run)

Before claiming performance targets are met, we need load tests (e.g., k6 or Artillery) covering:

1. Normal ticket browsing (`GET /api/tickets`).
2. High-concurrency availability polling mixed with booking submissions.
3. Contention bursts where thousands of virtual users compete for the last remaining `VIP` tickets.
4. End-to-end booking + payment confirmation + expiration jobs running concurrently.
5. Network retry simulations reusing identical `Idempotency-Key` headers.
6. Multi-instance API runs behind a load balancer.

Key metrics to record: requests/sec, p50/p95/p99 latency, HTTP error/conflict rates, PostgreSQL CPU/connections/lock waits, Redis CPU/memory, and exact inventory conservation (`available + confirmed_and_pending_items == total`).

---

## 17. Development Setup, Commands, and Environment Variables

### Environment Variables (`.env.example`)

| Variable | Description | Example / Default |
|---|---|---|
| `NODE_ENV` | Application environment | `development` |
| `PORT` | HTTP port bound on `0.0.0.0` | `4000` |
| `POSTGRES_DB` | PostgreSQL database name (Docker Compose) | `ticket_booking` |
| `POSTGRES_USER` | PostgreSQL user (Docker Compose) | `ticket_user` |
| `POSTGRES_PASSWORD` | PostgreSQL password (Docker Compose) | `local_dev_password` |
| `DATABASE_URL` | PostgreSQL connection string (validated required on startup) | `postgresql://ticket_user:local_dev_password@postgres:5432/ticket_booking?schema=public` |
| `REDIS_URL` | Redis connection URL used by `CacheService` | `redis://redis:6379` |
| `CORS_ORIGIN` | Allowed CORS origins (`*` or comma-separated list) | `*` |
| `BOOKING_TTL_MS` | Parsed into config (`bookingTtlMs`), defaults to `300000` | `300000` |

> Note: `docker-compose.dev.yml` exposes PostgreSQL on host port `5432` and Redis on host port `${REDIS_PORT:-6380}` (mapped to container port `6379`). Inside `AppModule`, `BullModule.forRoot` connects to `host: 'redis', port: 6379` on the Docker network.

### Running with Docker Compose and Makefile (Recommended)

```bash
# 1. Create .env from .env.example (adjust credentials if needed)
cp .env.example .env

# 2. Build and start api, postgres, and redis containers
make up

# 3. Apply Prisma migrations and generate client
make migrate

# 4. Seed VIP, FRONT_ROW, and GA ticket tiers
make seed

# 5. Follow API logs
make api-logs
```

Useful `Makefile` targets:

| Command | Action |
|---|---|
| `make up` / `make down` | Start / stop development containers |
| `make build` | Build Docker images |
| `make restart` | Restart the `api` container |
| `make shell` | Open a shell inside the `api` container |
| `make migrate` | Run `pnpm prisma migrate dev` inside `api` |
| `make reset-db` | Run `pnpm prisma migrate reset` inside `api` |
| `make seed` | Run `pnpm prisma db seed` inside `api` |
| `make prisma-generate` | Run `pnpm prisma generate` inside `api` |
| `make lint` / `make format` | Run ESLint / Prettier inside `api` |
| `make clean` | Stop containers, remove volumes, and prune unused images |

### Local `package.json` Scripts (Without Docker)

```bash
pnpm install
pnpm prisma:generate
pnpm prisma:migrate
pnpm prisma db seed
pnpm start:dev       # Watch mode on PORT (default 4000)
pnpm build           # nest build && tsc-alias -p tsconfig.build.json
pnpm start:prod      # node dist/main.js
pnpm lint            # eslint "{src,prisma}/**/*.ts"
pnpm format          # prettier --write "src/**/*.ts" "prisma/**/*.ts"
```

### Automated Tests

**No unit, integration, or end-to-end test suite exists yet** in `ticket-booking-api` (no `*.spec.ts` files and no `test` script in `package.json`). Adding concurrency, idempotency, payment state-machine, and expiration tests is a high-priority next step.

---

## Current Implementation and What We Still Need to Do

| Feature | Current Status | What We Still Need to Do |
|---|---|---|
| **Booking concurrency** | **Implemented** | Atomic conditional inventory decrements inside `prisma.$transaction` with deterministic tier sorting are working. Still need load testing under heavy single-tier contention and evaluation of hot-row mitigation if drops saturate a single `TicketInventory` row. |
| **Double-booking prevention** | **Implemented** | Conditional `available >= quantity` updates in `TicketsRepository.reserveTickets` prevent overbooking at the database row level. Add a PostgreSQL `CHECK ("available" >= 0)` constraint as defense-in-depth. |
| **Idempotency** | **Partially Implemented** | Backend enforces unique `IdempotencyKey` rows with SHA-256 `requestHash` validation inside `$transaction`. Still need: (1) validate `idempotency-key` header presence in `BookingsController.create`, (2) include `payment` in `IdempotencyRepository.findByKey` replay responses, (3) persist/reuse idempotency keys on frontend retries, and (4) add periodic cleanup of old `IdempotencyKey` rows. |
| **Payment simulation** | **Implemented** | Simulated confirm/cancel endpoints and `Payment` records (`SIMULATOR`) work inside transactions. Note: `PaymentsService.cancel` leaves `Payment.status` as `PENDING` instead of updating it to `FAILED`, and there is no failure-simulation endpoint. Before real payments: integrate a real payment provider, provider-side idempotency, webhook signature verification, duplicate webhook handling, and reconciliation. |
| **Booking expiration** | **Partially Implemented** | 5-minute `PENDING` hold (`BOOKING_EXPIRATION_MINUTES = 5`) and BullMQ delayed `expire-booking` jobs safely release inventory with conditional status checks. Still need: (1) a periodic DB sweep for expired `PENDING` bookings if Redis drops a job, (2) BullMQ Redis config read from `REDIS_URL` instead of hardcoded `redis:6379`, and (3) honor `BOOKING_TTL_MS` from `configuration.ts` consistently. |
| **Redis module** | **Implemented** | `CacheModule` / `CacheService` (`ioredis` with 800 ms timeout and fail-open behavior) and `@nestjs/bullmq` both connect to Redis 7. In production, separate queue Redis (persistent) from cache Redis (eviction-tuned) and unify Redis URL configuration. |
| **Application caching** | **Partially Implemented** | `CacheService` caches `BookingsService.findOne` (`booking:${id}`) and `BookingsService.findAll` for 15 seconds, but **does not invalidate cache keys** on booking creation, payment confirm/cancel, or expiration (causing up to 15s stale reads). Also, `GET /api/tickets` is not cached yet. Fix invalidation first, then add short-TTL caching to `GET /api/tickets` if read metrics justify it. |
| **Connection pooling** | **Implemented** | `PrismaService` configures `PrismaPg` with `max: 10`, `connectionTimeoutMillis: 2_000`, and `idleTimeoutMillis: 30_000`. Before horizontal scaling, budget total connections across API and worker replicas and consider PgBouncer or AWS RDS Proxy. |
| **Rate limiting** | **Not Implemented – We Need to Do This** | Add Redis-backed distributed rate limiting (e.g., `@nestjs/throttler` with Redis storage) so limits apply consistently across multiple API instances, prioritizing `POST /api/bookings` and `PATCH /api/payments/:id/*`. |
| **PostgreSQL read replica** | **Not Implemented – We Need to Do This** | `@prisma/extension-read-replicas` is installed in `package.json` and `postgres_replica_data` is declared in `docker-compose.dev.yml`, but only one PostgreSQL instance runs. Configure actual streaming replication, `DATABASE_REPLICA_URL`, and `PrismaService` read/write routing for eligible read queries. |
| **AWS ALB** | **Not Implemented – We Need to Do This** | Deploy an AWS Application Load Balancer, target group with `/api/health` checks, and Auto Scaling Group / ECS service to distribute traffic across multiple stateless API instances. |
| **S3 presigned uploads** | **Not Implemented – We Need to Do This** | Build authorized presigned URL generation, MIME/size validation, private S3 bucket policies, and DB key storage if image/file uploads are needed. |
| **CloudFront CDN** | **Not Implemented – We Need to Do This** | Configure CloudFront in front of static frontend assets and public S3 media while keeping private booking/payment API responses uncached. |
| **CloudWatch monitoring** | **Not Implemented – We Need to Do This** | Configure structured logging, ALB/API latency (p95/p99), PostgreSQL CPU/connections/locks, Redis memory/hit rates, BullMQ depth/failures, and CloudWatch alarms. |
| **Background processing** | **Partially Implemented** | BullMQ `BookingExpirationProcessor` runs inside the NestJS API process. Extract workers into dedicated processes/containers for production, add the missed-expiration DB sweep, and add `IdempotencyKey` cleanup jobs. |

### Prioritized Roadmap

1. **Correctness & Security (Before Any Production Traffic):**
   - Add cache invalidation on booking/payment/expiration mutations (or remove `CacheService` from `BookingsService.findOne`/`findAll` until invalidation is complete).
   - Update `PaymentsService.cancel` to transition `Payment.status` to `FAILED`, and forward `query.status` in `BookingsController.findAll`.
   - Validate `idempotency-key` header in `BookingsController.create` and include `payment` on idempotency replay.
   - Add real authentication/JWT verification so `userId` cannot be spoofed in request bodies.
   - Add a PostgreSQL `CHECK ("available" >= 0)` constraint and an automated test suite (concurrency, idempotency, payment, expiration).
2. **Required Before Production:**
   - Implement Redis-backed distributed rate limiting.
   - Add a database fallback sweep for expired `PENDING` bookings and configure BullMQ from `REDIS_URL`.
   - Integrate a real payment gateway with verified webhooks and reconciliation.
   - Provision AWS ALB, multi-instance API deployment, dedicated BullMQ worker containers, backups, and CloudWatch monitoring/alarms.
3. **Required When Scaling:**
   - Configure PostgreSQL streaming read replicas and Prisma read/write routing.
   - Add PgBouncer / RDS Proxy and tune per-instance `PrismaPg` pool sizes.
   - Add short-TTL caching on `GET /api/tickets` (with invalidation) and dedicated Redis instances for queue vs. cache.
   - Run full load tests targeting 50,000 concurrent users and p95 < 500 ms.
4. **Optional Future Improvements:**
   - S3 presigned uploads and CloudFront distribution for event/venue media.
   - Virtual waiting room or inventory sharding if single-tier drop contention exceeds PostgreSQL row-lock throughput.
