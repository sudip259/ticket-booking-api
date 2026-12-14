# Concert Ticket Booking System

A full-stack concert ticket booking app built with Next.js, React, TypeScript, NestJS, PostgreSQL, Prisma, Redis, and BullMQ.

## 1. System Requirements

The goal is a working end-to-end app where users can see ticket availability and book tickets in several categories, without two people ever booking the same remaining inventory at the same time.

### Functional Requirements

- **Ticket catalog and tiers:** Three ticket categories:
  - VIP: $100
  - Front Row: $50
  - General Admission (GA): $10
- **Availability:** Show how many tickets are left in each category.
- **Booking:** Let users book one or more tickets across different categories in one booking.
- **No double-booking:** If two users try to grab the same remaining tickets at once, only one should succeed.
- **Global users:** Users can access the app from any country. Prices are shown in USD.

### Non-Functional Requirements

- **Availability:** The production target is 99.99% availability. High availability and multi-region setups are covered as recommendations only. They are not implemented.
- **Scale:** Designed with roughly 1,000,000 daily active users and 50,000 peak concurrent users in mind.
- **Performance:** The booking API should have a p95 latency under 500ms at expected load.

### Constraints

- **Frontend:** React + TypeScript (built with Next.js).
- **Backend:** Node.js + TypeScript (built with NestJS).
- **Database:** A transactional database (PostgreSQL).
- **Payments:** Simulated. Payments succeed or fail on demand, and there is no real payment provider.
- **Authentication:** Not required. Users are mocked.
- **Consistency:** Booking and inventory operations must stay consistent under concurrent requests.

## 2. Implementation (What Is Done)

### Technology Stack

| Technology | Purpose |
|---|---|
| Next.js / React | Frontend |
| TypeScript | Language for the whole app |
| NestJS | Backend API |
| PostgreSQL 16 | Transactional database |
| Prisma | Database access and transactions |
| Redis | Caching and queue storage |
| BullMQ | Background booking expiration |
| Docker Compose | Local development |
| Swagger | API documentation |

### 2.1 Ticket Catalog and Inventory

- Supports VIP ($100), Front Row ($50), and GA ($10).
- A single booking can include multiple categories and quantities.
- Each booking item stores the price at the time of booking.
- The API returns the available quantity for each category.
- PostgreSQL holds the real inventory numbers.

### 2.2 Idempotent Booking Requests

The booking API reads an `Idempotency-Key` from the request header. This makes it safe for clients to retry a request.

**How it works:**

1. The client generates a unique key for each booking attempt.
2. The backend hashes the booking payload.
3. Before doing any work, the backend checks whether the key has been used before.
4. If the key exists and the payload matches, the stored result is returned.
5. If the key exists but the payload is different, the request is rejected.
6. If the key is new, the booking is processed and the result is stored.

**What this covers:**

- A client retry does not create a duplicate booking.
- After a network timeout, the client can retry with the same key.
- Reusing a key with a different payload is rejected.
- Concurrent requests with the same key cannot each create their own booking.

### 2.3 Overbooking and Double-Booking Protection

Inventory is protected with PostgreSQL transactions and atomic updates.

**How it works:**

1. The backend opens a PostgreSQL transaction.
2. For each requested category, it runs an atomic update that lowers the inventory count.
3. Each update only goes through if enough tickets are left.
4. PostgreSQL makes conflicting updates to the same inventory row run one after another.
5. If every category has enough tickets, the booking, booking items, and payment records are created.
6. If any category does not have enough, the whole transaction is rolled back.

**Example:**

Say one VIP ticket is left and two users try to book it at the same moment. Only one request gets it. The other gets an insufficient inventory response.

Redis is not used to decide who gets the last tickets. PostgreSQL is the source of truth.

### 2.4 Simulated Payment

- There is no real payment gateway. Payments are simulated.
- A pending payment record is created when the booking is made.
- You can simulate a payment success or a failure.
- Booking and payment statuses are updated to match the result.
- Confirming the same payment more than once is handled safely.
- No real money is charged.

### 2.5 Automatic Booking Expiration

- Every booking is created with an expiration time.
- BullMQ delayed jobs handle the expiration.
- Only bookings that are still pending can expire.
- When a booking expires, its reserved inventory is released.
- A delayed job cannot expire a booking that was already confirmed.

**Booking lifecycle:**

1. A user creates a booking and the inventory is reserved.
2. A pending booking is created with an expiration time.
3. A BullMQ delayed job is scheduled.
4. If payment succeeds before the booking expires, the booking is confirmed.
5. If the booking is still pending when the job runs, it is expired and the inventory is released.

The expiration worker checks the booking's current status before it releases anything.

### 2.6 Redis Caching and Background Processing

Redis does two things here:

- **Caching:** A dedicated cache module cuts down repeated database reads for data that is safe to cache.
- **Background jobs:** BullMQ uses Redis to schedule and run the delayed expiration jobs.

PostgreSQL stays the authority for inventory and booking decisions.

### 2.7 Database Connection Pooling

- Uses Prisma's `PrismaPg` adapter.
- Allows at most 10 database connections per API process.
- Has a connection timeout of 2 seconds.
- Closes idle connections after 30 seconds.
- Reuses connections instead of opening new ones each time.

The limit of 10 applies to each API process. When you scale to more API instances, multiply by the instance count to see the total number of connections.

## 3. Production Recommendations

Right now the project runs as a single-node development setup. Everything in this section is a proposed AWS architecture. None of it is deployed.

The sizing below is a starting point for load testing against the assumed 50,000 peak concurrent users. It is not a verified capacity estimate.

### 3.1 Frontend and CDN

**Recommended resources:**

- **Amazon CloudFront:** Global CDN for the frontend.
- **Amazon S3:** Static assets and images.
- **Amazon Route 53:** DNS.
- **AWS Certificate Manager:** HTTPS certificates.

If you use Next.js server-side rendering, deploy the Next.js app separately on ECS Fargate or AWS Amplify Hosting, with CloudFront in front of it.

**Caching strategy:**

- Cache versioned JavaScript, CSS, fonts, and images for one year with immutable cache headers.
- Cache public static assets at CloudFront edge locations.
- Use short TTLs for public event catalog data where it makes sense.
- Do not publicly cache personalized or booking-related responses.
- Do not treat CDN-cached availability as the final answer when booking.

### 3.2 Load Balancer and API Instances

**Recommended resources:**

- **Application Load Balancer (ALB):** Distributes HTTP/HTTPS traffic.
- **Amazon ECS with AWS Fargate:** Runs the NestJS API.
- **Amazon ECR:** Stores the API container images.
- **AWS Auto Scaling:** Scales API instances based on traffic and resource use.

**Initial configuration:**

| Resource | Initial Recommendation |
|---|---|
| Load balancer | 1 Application Load Balancer |
| Availability Zones | 3 |
| API instances | 6 Fargate tasks |
| Tasks per AZ | 2 |
| CPU per API task | 1 vCPU |
| Memory per API task | 2 GB |
| Minimum tasks | 6 |
| Maximum tasks | 30 |
| Scaling | CPU, memory, and request load |

I recommend spreading the API instances across three Availability Zones.

I recommend using ALB health checks to take unhealthy instances out of rotation and configuring ECS auto scaling to add tasks during traffic spikes.

Six tasks is just a baseline. The real number should come from realistic load testing.

### 3.3 PostgreSQL Database

**Recommended resources:**

- **Amazon RDS for PostgreSQL:** Managed transactional database.
- **Multi-AZ deployment:** High availability with automatic failover.
- **RDS Proxy:** Connection pooling and management.
- **Read replicas:** For read-heavy queries.

**Initial configuration:**

| Resource | Recommendation |
|---|---|
| Primary database | 1 RDS PostgreSQL instance |
| Standby | 1 Multi-AZ standby |
| Read replicas | 2 |
| Initial instance class | db.r7g.2xlarge |
| Storage | gp3 SSD |
| Storage capacity | Start at 500 GB, then monitor and scale |
| Connection management | RDS Proxy |

**Read/write strategy:**

- **Primary database:** All writes that matter for bookings: booking creation, inventory reservation, payment updates, and expiration.
- **Read replica 1:** Event catalog and other read-heavy queries.
- **Read replica 2:** Reporting and other read-heavy work.

Availability data can come from Redis or the primary database, depending on how strict the consistency needs to be. Read replicas can return stale data because of replication lag.

Every final inventory reservation decision must happen on the primary database.

I recommend keeping inventory writes on one authoritative database unless you have a well-defined strategy for maintaining consistency across writable databases.

### 3.4 Redis and Background Workers

**Recommended resources:**

- **Amazon ElastiCache for Redis:** Managed Redis.
- Separate Redis deployments for caching and BullMQ queues as traffic grows.
- **Amazon ECS Fargate:** Runs the BullMQ workers separately from the API instances.

**Initial worker configuration:**

| Resource | Initial Recommendation |
|---|---|
| Cache Redis | 1 primary with 1 replica |
| Queue Redis | 1 primary with 1 replica |
| BullMQ workers | 2 ECS tasks |
| Worker CPU | 1 vCPU |
| Worker memory | 2 GB |

I recommend scaling workers based on queue depth and job processing time.

I recommend using durable job scheduling, retries, idempotent workers, and the transactional outbox pattern to make expiration scheduling more reliable.

### 3.5 Global Traffic and Availability

**Recommended resources:**

- **Amazon CloudFront:** Global content delivery.
- **AWS Global Accelerator:** Better network routing to the application endpoints.
- **Amazon Route 53:** DNS routing and health checks.
- **Multi-AZ ECS and RDS:** Keeps the app running through infrastructure failures.

I recommend starting with one authoritative application and database region while serving static content globally.

If you decide to move to multiple regions later, I recommend defining clearly which region owns each inventory. Inventory writes will still need to remain consistent.

### 3.6 Security and Monitoring

**Recommended resources:**

- **AWS WAF:** Protects public endpoints.
- **AWS Secrets Manager:** Stores application and database credentials.
- **AWS IAM:** Least-privilege permissions for services.
- **Amazon CloudWatch:** Logs, metrics, alarms, and dashboards.
- **AWS X-Ray / OpenTelemetry:** Distributed request tracing.

Things to monitor:

- API p95 and p99 latency.
- Booking success and failure rates.
- Database CPU, connections, and lock contention.
- Redis memory and CPU usage.
- BullMQ queue depth and failed jobs.
- Booking expiration delays.
- Availability and application error rates.

### 3.7 Backups and Disaster Recovery

**Recommended resources:**

- Amazon RDS automated backups and point-in-time recovery.
- Amazon S3 for extra backup storage.
- AWS Backup for central backup policies.

I recommend defining recovery point objectives (RPO) and recovery time objectives (RTO), and regularly testing database restores and disaster recovery procedures.

### 3.8 Meeting the Non-Functional Requirements

**99.99% availability**

99.99% allows about 52.6 minutes of downtime per year.

The proposed architecture aims for this with:

- Multiple API instances across three Availability Zones.
- ALB health checks and automatic traffic distribution.
- RDS Multi-AZ failover.
- Redis replication and a recovery plan.
- Background workers that run independently.
- Central monitoring and alerting.
- Automated backups and tested recovery procedures.

The current local setup does not reach this target, and it is not measured.

**1,000,000 DAU and 50,000 peak concurrent users**

The scaling plan is:

- I recommend scaling ECS API instances horizontally.
- I recommend using CloudFront for global static asset delivery.
- I recommend using Redis for reads that are safe to cache.
- I recommend using PostgreSQL read replicas for read-heavy workloads that can tolerate replication lag.
- I recommend sending all inventory-changing operations to the primary database.
- I recommend running BullMQ workers independently from the API instances.
- I recommend using RDS Proxy and controlled connection pooling.
- I recommend running load tests to validate capacity and identify bottlenecks.

The instance counts are starting assumptions, not proven capacity.

**Booking API p95 below 500ms**

Things that should help:

- I recommend keeping PostgreSQL transactions short.
- I recommend using atomic inventory updates.
- I recommend adding appropriate database indexes.
- I recommend using connection pooling.
- I recommend keeping the API and database in the same region.
- I recommend moving non-critical work to background workers.
- I recommend caching reads where it is safe.
- I recommend monitoring lock contention and long-running transactions.

The 500ms target has to be checked with load tests that simulate realistic concurrent booking traffic.

## 4. How to Run the Project

### Prerequisites

- Docker
- Docker Compose
- Git
- Make

### 4.1 Clone the Repositories

```bash
git clone <frontend-repository-url>
git clone <backend-repository-url>
```

### 4.2 Configure Backend Environment

Go to the backend folder:

```bash
cd ticket-booking-api
cp .env.example .env
```

Then fill in the environment variables in `.env`.

### 4.3 Start Backend Services

```bash
make up
```

### 4.4 Run Database Migrations

```bash
make migrate
```

### 4.5 Seed the Database

```bash
make seed
```

### 4.6 Generate Prisma Client

```bash
make prisma-generate
```

### 4.7 Start the Frontend

In a new terminal:

```bash
cd ticket-booking-ui
cp .env.example .env
```

Then start the frontend:

```bash
docker compose up -d
```

### 4.8 Useful Commands

**Backend:**

| Command | Description |
|---|---|
| `make up` | Start development services |
| `make down` | Stop development services |
| `make build` | Build the application |
| `make migrate` | Run database migrations |
| `make seed` | Seed the database |
| `make prisma-generate` | Generate the Prisma client |
| `make api-logs` | View API logs |
| `make db-logs` | View database logs |

**Frontend:**

| Command | Description |
|---|---|
| `docker compose build` | Build FE |
| `docker compose up -d` | Start the development server |

Check each Makefile for what the commands actually run.

---

