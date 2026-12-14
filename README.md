# Concert Ticket Booking System

A concert ticket booking application built with **Next.js/React, TypeScript, NestJS, PostgreSQL, Prisma, Redis, and BullMQ**.

The application supports ticket availability, booking creation, idempotent requests, simulated payments, and automatic booking expiration.

## 1. System Requirements

The application is designed to meet the following assignment requirements.

### Functional Requirements

- Build an end-to-end concert ticket booking application.
- Use React with TypeScript for the frontend.
- Use Node.js with TypeScript for the backend.
- Prevent double-booking and ticket overbooking, including under concurrent requests.
- Support users accessing the application from different countries.
- Display available tickets and their prices.
- Allow users to book one or more tickets from different ticket categories.
- Provide a clean and functional user interface.
- Users can be mocked; user management and authentication logic are not required.

### Ticket Categories

| Ticket Type | Price |
|---|---:|
| VIP | $100 |
| Front Row | $50 |
| GA | $10 |

All prices are displayed in USD.

### Non-Functional Requirements

- **Availability:** Design for a 99.99% availability target.
- **Scalability:** Support a system design suitable for approximately 1 million daily active users and peak traffic of around 50,000 concurrent users.
- **Performance:** Target a booking API response time of less than 500 ms at p95.
- **Concurrency:** Prevent overselling when multiple users attempt to reserve the same ticket inventory.
- **Reliability:** Handle retries and failures without accidentally creating duplicate bookings or payments.

The availability, scalability, and performance figures are design targets. They are not claims that the current local development setup has been load-tested against those targets.

## 2. Technology Stack

| Technology | Purpose |
|---|---|
| Next.js / React | Frontend application |
| TypeScript | Type safety |
| NestJS | Backend API |
| PostgreSQL | Persistent application data |
| Prisma | Database access and transactions |
| Redis | Caching and shared queue infrastructure |
| BullMQ | Background booking expiration jobs |
| Docker Compose | Local development environment |

## 3. Implemented Features

The following describes the current application implementation.

### Ticket Availability

- The application provides three ticket categories: VIP, Front Row, and GA.
- Each category has a configured price and inventory.
- The ticket API returns the available ticket information.
- Users can select ticket quantities and submit a booking.

### Booking Creation

The booking process is handled by the backend.

When a user submits a booking:

1. The backend receives the requested ticket categories and quantities.
2. It calculates a request hash using the user ID and requested ticket items.
3. It checks the idempotency key to determine whether the request has already been processed.
4. It checks the requested ticket inventory.
5. It reserves the requested inventory within a PostgreSQL transaction.
6. It creates a pending booking with its ticket item and price snapshots.
7. It creates a pending payment record.
8. It schedules a booking expiration job.
9. It completes the idempotency record and returns the booking information.

The booking stores the ticket price at the time of purchase. This means a later ticket price change does not change the amount of an existing booking.

### Preventing Double-Booking and Overbooking

The application uses PostgreSQL transactions and inventory reservation logic to protect ticket availability.

The inventory reservation must be performed as an atomic database operation. This ensures that concurrent requests cannot reserve the same remaining tickets.

For example, if only one VIP ticket is available and two users try to book it at the same time, only one reservation should succeed. The other request should receive an appropriate conflict response.

The reservation and booking creation are handled within a database transaction. If the booking operation fails, the database transaction rolls back the inventory changes.

This makes PostgreSQL the authoritative source for ticket inventory. Redis caching is not used to make the final reservation decision.

### Idempotency

The booking API supports idempotency through the `Idempotency-Key` request header.

This protects against duplicate bookings when:

- A user submits the same booking more than once.
- A network request times out after the server has processed it.
- The frontend retries a request because it did not receive a response.

The backend stores the idempotency key and a hash of the booking request.

- Reusing the same key with the same request returns the existing booking when available.
- Reusing the same key with a different request is rejected.
- A request that is already being processed is not processed as a separate booking.

The frontend should reuse the same idempotency key when retrying the same booking operation.

### Simulated Payment

The application uses a simulated payment provider rather than a real payment gateway, as required by the assignment.

The payment flow is designed around payment and booking statuses.

- A payment is created with a pending status when a booking is created.
- A successful simulated payment confirms the payment and booking.
- A failed or cancelled payment must not leave the booking in a confirmed state.
- Payment confirmation is idempotent, so repeating an already successful confirmation does not create another payment.

The payment record stores the provider, reference, amount, currency, and payment status.

No real money is charged, and no external payment provider is integrated.

### Booking Expiration

A booking is not intended to hold ticket inventory indefinitely.

When a booking is created:

- It starts with a pending status.
- An expiration time is calculated using the configured booking expiration duration.
- A delayed BullMQ job is scheduled using that expiration time.
- The job identifies the booking that needs to be expired.

When the expiration job runs, the backend should check the booking's current status before changing it. Only a booking that is still pending should be expired and have its reserved inventory released.

A confirmed booking must not be expired or have its inventory released by an old expiration job.

After inventory is successfully released, those tickets become available for other users.

The expiration duration is controlled by the `BOOKING_EXPIRATION_MINUTES` configuration.

### Redis and Caching

The application includes a Redis-backed cache module.

Redis is used for caching supported booking read operations, reducing repeated database reads.

The booking read operations use cache keys based on booking IDs or listing parameters such as page, limit, and status.

Redis is also used by BullMQ for background job processing.

**Important:** Cached booking information is not the source of truth for booking or inventory state. PostgreSQL remains authoritative.

Cache entries should be invalidated or refreshed when booking or payment state changes to avoid returning stale information.

### Database Transactions

Prisma transactions are used for operations that need to maintain consistency across related database changes.

For example, booking creation involves inventory reservation, booking creation, payment creation, and idempotency record updates.

Payment confirmation and cancellation also use database transactions to keep related status changes and inventory operations consistent.

### Database Connection Pooling

The PostgreSQL adapter is configured with connection pool settings.

The pool reuses database connections instead of opening a new connection for every request.

The configured maximum pool size applies to each API process. If the application runs multiple API instances, the total possible database connections must be considered when configuring the database.

## 4. Local Development Setup

The project provides Docker Compose configurations for development and production-style container builds.

The current development setup runs:

- NestJS API
- PostgreSQL 16
- Redis 7

This is a local development environment, not a production high-availability deployment.

### Prerequisites

- Docker
- Docker Compose
- Node.js and pnpm if running commands locally

### Environment Configuration

Create an environment file from the example:

```bash
cp .env.example .env
```

Update the environment variables as required.

### Start the Application

Use the Makefile commands:

```bash
make up
```

### Useful Commands

```bash
make down
make up
make build
make api-logs
make db-logs
make migrate
make seed
make prisma-generate
```

Check the Makefile for the complete list of available commands.

## 5. Production Recommendations

The current application is a single-region local development setup. The following are recommendations for deploying and scaling it in production.

These are proposed infrastructure and reliability improvements, not infrastructure already deployed by this repository.

### Application Deployment and Load Balancing

I recommend deploying the NestJS API on AWS EC2 instances inside an Auto Scaling Group.

A possible setup:

- Run multiple API instances across at least two Availability Zones.
- Place an AWS Application Load Balancer (ALB) in front of the instances.
- Use health checks so unhealthy instances stop receiving traffic.
- Automatically add or remove instances based on traffic and resource usage.

The ALB distributes incoming requests across healthy API instances.

For an initial load-testing environment, I would consider:

- EC2 instance type: `m7i.xlarge` (4 vCPU, 16 GiB RAM).
- Minimum instances: 2.
- Desired instances: 2.
- Initial maximum: 10.

These are starting values for testing, not guaranteed capacity estimates. Actual instance sizing and Auto Scaling thresholds should be determined through load testing.

### Database

I recommend Amazon RDS for PostgreSQL with Multi-AZ deployment.

This provides a managed database with high availability and automated failover capabilities.

For scaling:

- Keep inventory reservations and consistency-sensitive writes on the primary database.
- Add read replicas for suitable read-heavy operations.
- Avoid using read replicas for decisions that require the latest inventory state because replication lag can return stale data.
- Configure database connection pools carefully across all API instances.
- Consider PgBouncer or another connection-pooling solution if connection management becomes a bottleneck.

The database must remain the authoritative source for inventory and booking state.

### Redis

I recommend Amazon ElastiCache for Redis in production.

Redis can support:

- Application caching.
- BullMQ background jobs.
- Shared rate-limiting counters.
- Other short-lived application data.

At higher scale, I would consider separating cache workloads from queue workloads so that heavy caching traffic does not affect background job processing.

For reliable booking expiration, I would also consider a transactional outbox pattern. Booking creation and an outbox event would be stored in the same PostgreSQL transaction, and a background publisher would deliver the event to Redis/BullMQ. This reduces the risk of a database booking being created while its expiration job is not successfully scheduled.

### CDN and Static Content Delivery

I recommend Amazon CloudFront in front of the frontend's static assets.

CloudFront can cache and distribute:

- JavaScript bundles.
- CSS files.
- Fonts.
- Images.
- Other static frontend assets.

Public event information can also be cached where appropriate.

However, I would not cache user-specific booking or payment information in the CDN. Ticket availability shown in the UI may be slightly stale, but the backend must always verify current inventory before confirming a reservation.

### Rate Limiting and Traffic Protection

I recommend using AWS WAF rate-based rules in front of the Application Load Balancer.

At the application level, NestJS rate limiting should use Redis as a shared store.

This is important because multiple API instances must share rate-limit counters. An in-memory counter on each instance would allow requests to bypass the intended limit by reaching different instances.

Rate limits should be applied to sensitive endpoints, especially booking creation and payment operations.

### Background Processing

BullMQ is suitable for the current booking expiration workflow.

It allows expiration jobs to run outside the normal HTTP request lifecycle.

In production, I recommend running background workers separately from API instances so that job processing does not compete unnecessarily with API request handling.

For more complex long-running workflows, a workflow engine could be considered later. It is not necessary for the current booking expiration requirement.

### Monitoring and Logging

I recommend using Amazon CloudWatch for:

- API logs.
- CPU and memory metrics.
- Database metrics.
- Redis metrics.
- ALB request counts and latency.
- Error rates.
- Background job failures.
- Application health checks.

Alerts should be configured for high error rates, elevated latency, database connection exhaustion, Redis issues, and failed or delayed expiration jobs.

Distributed tracing can also be introduced to follow requests across the API, database, and background workers.

## 6. Scalability and Performance Considerations

### 50,000 Concurrent Users

50,000 concurrent users does not necessarily mean 50,000 requests per second.

The actual infrastructure requirement depends on user behavior, request frequency, booking traffic, and the amount of work performed by each request.

I recommend using load testing to determine:

- Requests per second.
- API CPU and memory usage.
- Database connection usage.
- Database query latency.
- Redis throughput.
- Booking API p95 latency.
- Error rates under concurrent booking attempts.

The results should guide EC2 instance sizing, Auto Scaling policies, database capacity, and connection pool configuration.

### Booking API p95 Under 500 ms

The target is for 95% of booking requests to complete within 500 ms.

To work toward this target:

- Keep booking transactions short.
- Use appropriate database indexes.
- Use atomic inventory reservation operations.
- Configure connection pooling.
- Avoid unnecessary database queries.
- Keep external payment processing out of the database transaction.
- Move expiration and other background work to workers.
- Monitor p95 latency under realistic concurrent load.

The current local setup has not been presented as a benchmark proving this target. It should be verified through load testing in a production-like environment.

### 99.99% Availability

A 99.99% availability target requires redundant infrastructure and operational monitoring.

For production, I recommend:

- Multiple API instances across Availability Zones.
- An Application Load Balancer with health checks.
- Multi-AZ PostgreSQL.
- Managed Redis with an appropriate availability configuration.
- Automated database backups and recovery procedures.
- Monitoring, alerting, and operational runbooks.

The current single-node local setup does not provide 99.99% availability.

## 7. Global User Support

The application supports users from different countries at the application level and uses USD as the single currency.

For production, CloudFront can improve frontend delivery latency for users around the world.

The initial production recommendation is a single authoritative database region with Multi-AZ availability.

I would not immediately introduce multi-region writes for ticket inventory. Inventory is a consistency-sensitive resource, and allowing multiple regions to independently reserve the same inventory can create overselling problems.

If multi-region deployment becomes necessary, the inventory reservation design must ensure a single authoritative writer or use a carefully designed global consistency mechanism.

## 8. Current Implementation vs. Production Recommendations

| Area | Current Implementation | Production Recommendation |
|---|---|---|
| Backend | NestJS API | Multiple API instances with Auto Scaling |
| Database | PostgreSQL in Docker | Amazon RDS PostgreSQL Multi-AZ |
| ORM | Prisma | Continue using Prisma |
| Cache | Redis-backed cache module | Amazon ElastiCache for Redis |
| Background jobs | BullMQ with Redis | Separate worker deployment |
| Load balancing | Not included in local setup | AWS Application Load Balancer |
| Static content | Served by the application setup | Amazon CloudFront |
| Rate limiting | Application-level protection can be extended | AWS WAF and shared Redis-backed limits |
| Monitoring | Local development logs | CloudWatch, alarms, and tracing |
| Availability | Single-node development setup | Multi-AZ redundant infrastructure |
| Global delivery | USD and globally accessible application design | CloudFront and a carefully designed regional strategy |
| Reliability | Database transactions and idempotency | Transactional outbox, recovery procedures, and load testing |

## 9. Design Priorities

The most important design priority is protecting ticket inventory and booking consistency.

The system should never rely on frontend availability data or cached values to decide whether a ticket can be reserved.

PostgreSQL is the source of truth for inventory, booking, and payment state. Idempotency protects booking retries, transactions protect related database changes, and background jobs handle booking expiration.

For production, I would first strengthen deployment redundancy, monitoring, queue reliability, and load testing before introducing more complex multi-region infrastructure.

