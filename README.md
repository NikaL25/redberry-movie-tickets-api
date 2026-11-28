# Kino XII — Backend API

A modular **NestJS** backend powering the **Kino XII** cinema ticketing platform. Built to seamlessly serve the React/Vite client with zero frontend source modifications, providing movie catalog discovery, real-time seat locking, atomic checkout, and scheduled release notifications.

---

## Tech Stack

- **Framework:** NestJS 11 (TypeScript, Express)
- **Database & ORM:** PostgreSQL 17 + Prisma 7 (`@prisma/adapter-pg`)
- **Queues & Background Jobs:** Redis 7 + BullMQ (`@nestjs/bullmq`, `@nestjs/schedule`)
- **Authentication & Security:** JWT (`@nestjs/jwt`), Argon2id password hashing, Helmet, Rate Limiting (`@nestjs/throttler`), DTO validation (`class-validator`)
- **Media & Emails:** Cloudinary / Local disk (avatars & posters), Nodemailer (SMTP / Mailpit)
- **Observability & Docs:** Pino (`nestjs-pino`) with sensitive-field redaction, OpenAPI / Swagger (`/api/docs`)
- **Testing:** Jest & Supertest (unit + end-to-end integration tests)

---

## Project Overview

The API manages the complete cinema booking lifecycle:
- **Catalog & Showtimes:** Browse featured, now-playing, and coming-soon movies; filter sessions by date, venue, hall format, language, and time band (`Asia/Tbilisi` timezone).
- **Identity & Profile:** Registration with optional avatar upload, revocable database-backed JWT sessions, profile completion, and server-side age verification against movie ratings.
- **Transactional Seat Booking:** Concurrency-safe seat holds (up to 8 seats for 10 minutes), deterministic price snapshots in integer *tetri* (serialized as GEL), checkout via sandbox payment gateway, and self-service refunds up to 2 hours before showtime.
- **Release Reminders:** Idempotent subscriptions for upcoming movies delivered via BullMQ delayed email jobs on release day.

---

## Architecture & Domain Relationships

### Module Structure

```text
src/
├── auth/           # Registration, login, logout, revocable JWT AuthSession guard
├── profile/        # User profile updates & avatar upload (local/Cloudinary)
├── catalog/        # Movies, genres, formats, venues, search & filter metadata
├── sessions/       # Showtime filtering, pagination & live hall seat map state
├── booking/        # Atomic seat holds, hold expiry checks & BullMQ cleanup worker
├── orders/         # Checkout, ticket issuance, sandbox payment & 2h-cutoff refunds
├── notifications/  # Movie release subscriptions & BullMQ SMTP email processor
├── prisma/         # Prisma client & PostgreSQL connection pool
├── health/         # Liveness/readiness endpoint
└── common/         # Global exception filters, serializers, guards & utilities
```

### Entity & Infrastructure Flow

```mermaid
flowchart LR
    Client["React / Vite Client"] <-->|REST /api| API["NestJS API"]
    API -->|Prisma ORM| PG[("PostgreSQL 17\n(Source of Truth)")]
    API -->|Enqueue / Schedule| Redis[("Redis 7\n(BullMQ)")]
    Redis -->|Process Jobs| Workers["Queue Workers\n(Hold Cleanup & Reminders)"]
    Workers -->|Nodemailer| SMTP["SMTP / Mailpit"]
    API -->|Media Uploads| Storage["Cloudinary / Local Disk"]
```

### Core Data Relationships

- **Cinema Topology:** `Venue` 1:N `Hall` 1:N `Seat` | `Venue` M:N `Format`
- **Catalog & Scheduling:** `Movie` (with `AgeRating`, M:N `Genre`, M:N `Format`) → scheduled as `Session` (`Movie` + `Hall` + `Format` + `Language` + `startsAt`).
- **Users & Auth:** `User` 1:N `AuthSession` (tracks active/revoked JWT IDs) and `User` 1:N `MovieNotification`.
- **Booking & Inventory:**
  - `User` acquires a `SeatHold` on a `Session`, reserving multiple `HeldSeat` rows (`@@unique([sessionId, seatId])`).
  - Checkout converts a `SeatHold` 1:1 into an `Order` and issues `Ticket` rows (`@@unique([sessionId, seatId])`).
  - **Concurrency Guard:** PostgreSQL is the sole authority for seat availability. Hold, order, and refund mutations lock the `Session` row in a transaction, expire stale holds synchronously, and rely on composite unique constraints to prevent double-booking.

---

## Getting Started

### Prerequisites

- **Node.js** >= 22.22.3 (or 24+) & **npm**
- **Docker** & **Docker Compose** (for local PostgreSQL, Redis, and Mailpit)

### 1. Configure Environment

```bash
cp .env.example .env
```

Update `.env` with a strong `JWT_SECRET` (32+ chars) and point `DATABASE_URL` / `DIRECT_URL` to your local Docker container or Neon Postgres instance:

```env
DATABASE_URL="postgresql://kino:kino_dev_password@localhost:5433/kino_xii?schema=public"
DIRECT_URL="postgresql://kino:kino_dev_password@localhost:5433/kino_xii?schema=public"
```

> **Note:** Local Docker Compose maps PostgreSQL to host port `5433` to avoid colliding with a default host Postgres on `5432`.

### 2. Start Infrastructure

```bash
docker compose up -d postgres redis mailpit
```

### 3. Install, Migrate & Seed

```bash
npm install
npm run db:deploy
npm run db:seed
```

### 4. Run the Server

```bash
npm run start:dev
```

- **API Base URL:** `http://localhost:3000/api`
- **Swagger UI:** `http://localhost:3000/api/docs`
- **Mailpit Web UI:** `http://localhost:8025` (captures outgoing dev emails)
- **Frontend Connection:** Set `VITE_API_BASE_URL=http://localhost:3000/api` in `../client/.env`.

---

## Scripts Reference

| Command | Description |
| :--- | :--- |
| `npm run start:dev` | Start NestJS development server in watch mode |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm run start:prod` | Run compiled production build (`node dist/main.js`) |
| `npm run db:generate` | Regenerate Prisma Client |
| `npm run db:migrate` | Create and apply a new Prisma migration in development |
| `npm run db:deploy` | Apply committed migrations |
| `npm run db:seed` | Populate repeatable demo movies, venues, halls, seats, and showtimes |
| `npm run db:studio` | Open Prisma Studio GUI |
| `npm test` | Run unit tests |
| `npm run test:e2e` | Run full E2E API integration suite against PostgreSQL & Redis |

---

## Operational Notes

- **Sandbox Payments (`PAYMENT_MODE=demo`):** Because the frontend posts card fields directly to `/api/orders`, local checkout uses an isolated sandbox adapter that accepts only test card `4242 4242 4242 4242` with any future expiry and 3-digit CVV. PAN and CVV are redacted from logs and never persisted (only `cardLastFour` is stored).
- **Money Precision:** All monetary values are stored in PostgreSQL as integer *tetri* (`priceCents`) and converted to decimal GEL in API responses.
- **Detailed Design Docs:** See [`docs/architecture.md`](./docs/architecture.md) for the full endpoint inventory, error contracts (`409` seat conflicts, `422` expired holds), and security decisions.
