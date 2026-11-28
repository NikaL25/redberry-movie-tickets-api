# Backend architecture and frontend analysis

## Scope and compatibility target

The frontend is a React 19/Vite app organized by feature (`auth`, `movies`, `sessions`, `booking`, `profile`). Routes are `/`, `/sessions`, `/movies/:slug`, and protected `/profile`. Axios adds a stored bearer JWT to requests, while TanStack Query owns API state and Redux owns modal/booking state. `client/src/api/endpoints.ts` defines the API base and route names; `client/src/types/models.d.ts` and `client/src/types/api.d.ts` define the response contracts.

User journeys found in the source:

1. Browse featured, now-playing, and coming-soon titles; search by title; open movie details and available sessions.
2. Filter sessions by date, title search, venue, format, language, and time band; sort and paginate; share filter state in the URL.
3. Register with username/email/password and optional image, log in, restore the current user, log out, and replay a protected action after authentication.
4. Complete a profile (full name, Georgian mobile, birth date, optional preferred venue and avatar). Booking requires a complete profile and the account age must satisfy the movie rating.
5. Select up to the advertised seat limit, choose adult/child/student ticket type, acquire a timed hold, resume a live hold after refresh, checkout, and see a paid order/ticket.
6. Subscribe to a coming-soon title, list upcoming/past tickets, and request refunds before the two-hour cutoff.

The API root is `/api`, response bodies use `{ data: ... }` except the session-list response (`{ data, meta }`), and validation errors use `{ message, errors }`. Seat conflicts use HTTP 409 and `{ message, contested: [seatCode, ...] }`; expired/invalid holds use HTTP 422.

## Endpoint contract inventory

| Method | Path | Auth | Contract/use |
| --- | --- | --- | --- |
| POST | `/register` | Public | Multipart `username`, `email`, `password`, `password_confirmation`, optional `avatar`; returns `{ data: { user, token } }` |
| POST | `/login` | Public | JSON `{ email, password }`; returns the same auth envelope |
| POST | `/logout` | Bearer | Revokes the current JWT session; returns success envelope |
| GET | `/me` | Bearer | Current serialized user |
| PUT | `/profile` | Bearer | Multipart profile update; returns current user |
| GET | `/filter-options` | Public | Venues/formats/languages/time bands/sorts/ticket types/ratings and booking limits |
| GET | `/movies/featured` | Optional bearer | Featured movies |
| GET | `/movies/now-playing?limit=` | Optional bearer | Released movies |
| GET | `/movies/coming-soon?limit=` | Optional bearer | Upcoming titles and caller's `isNotified` flag |
| GET | `/movies/:slug` | Optional bearer | Movie detail and available dates |
| GET | `/movies/:slug/sessions?date=` | Public | Showtimes grouped by venue for one local date |
| GET | `/search?q=` | Optional bearer | Movie title typeahead results |
| POST | `/movies/:slug/notify` | Bearer | Idempotently subscribe current account to release reminder |
| GET | `/sessions` | Public | Filters accept `venues[]`/`formats[]`/`languages[]`/`bands[]`; also accept URL CSV keys `venue`, `format`, `language`, `band`; supports `date`, `search`, `sort`, `page` |
| GET | `/sessions/:id` | Public | Session detail |
| GET | `/sessions/:id/seats` | Public | Hall seat map and live sold/held/available state |
| POST | `/sessions/:id/holds` | Bearer | `{ seats: [{ seatId, ticketType }] }`; atomic temporary hold |
| GET | `/holds/:holdId` | Bearer | Fetch caller's hold, including `isLive`, `expiresAt`, and seconds remaining |
| DELETE | `/holds/:holdId` | Bearer | Release caller's active hold |
| POST | `/orders` | Bearer | `{ holdId, fullName, email, mobileNumber, cardNumber, expiry, cvv }`; creates order/tickets and returns confirmation contract |
| GET | `/tickets?filter=upcoming\|past` | Bearer | Caller-owned orders with nested session and ticket details |
| POST | `/orders/:reference/refund` | Bearer | Refund caller's eligible order; two-hour cutoff |

The inventory above covers every call made by the frontend API modules (`authApi`, `moviesApi`, `sessionsApi`, `bookingApi`, `profileApi`).

## Data model

- Catalog: `Movie`, `AgeRating`, `Genre`, `Format`, `Language`, plus movie/category and venue/format join tables.
- Cinema layout: `Venue` → `Hall` → `Seat`; `Session` connects a movie, hall, venue (through hall), format, and language.
- Identity: `User` with Argon2id password hash, profile completion data, preferred venue, optional local avatar URL, and revocable `AuthSession` rows tied to JWT IDs.
- Inventory: `TicketType`, `SeatHold`, `HeldSeat`, `Order`, `Ticket`. A hold stores per-seat ticket type and immutable tetri price. An order snapshots contact values and last four digits only.
- Notifications: unique `MovieNotification` per user/movie; BullMQ schedules the release email.

Prices are integer tetri in PostgreSQL and serialized as GEL numbers. Session `startsAt` is a timestamp with time zone; UI `date`/`time` fields are rendered in `Asia/Tbilisi`. Release dates are calendar dates.

## Booking correctness and transactions

PostgreSQL is the source of truth for inventory. Every hold/order/refund transaction locks its `Session` row, expires stale holds, and checks active tickets and held seats before writing. `HeldSeat` has a unique `(sessionId, seatId)` constraint and `Ticket` has a unique `(sessionId, seatId)` constraint. The lock serializes our application writers; unique constraints are the final guard if another writer bypasses the service. Holds are owned by the authenticated user, expire after the configured 10 minutes, are capped at 8 seats, and cannot be created once a showtime starts.

Checkout re-reads the hold and immutable price snapshots; it never trusts a client-supplied amount. Ticket-type age restrictions, account age, session start, and hold expiry are enforced server-side. Refund marks tickets refunded in the same transaction, making seats available again; an order can be refunded only while paid and more than two hours before the show.

## Security and error handling

- JWT bearer access tokens are signed with a required secret, short expiry, and a session ID checked against PostgreSQL on every protected request. Logout revokes that session. Passwords use Argon2id. Email is normalized and unique.
- DTO validation is enabled globally. Responses are allow-listed serializers, not raw Prisma rows.
- Authenticated endpoints enforce ownership. Password hashes, JWTs, PAN, CVV, and request bodies containing payment details are excluded from Pino logs.
- Avatar upload is size-limited and checks JPEG/PNG/WebP signatures. Local storage is for development; production should use a private object store.
- A global exception filter returns the frontend-compatible `{ message, errors? }` shape. Seat conflicts include `contested`; sensitive internal errors are not returned.
- Rate limiting applies to authentication and booking mutations.

## Background work and Redis

BullMQ/Redis handles delayed movie-release email reminders and periodic cleanup of expired hold rows. The API still checks hold expiry synchronously, so a delayed cleanup job cannot extend a reservation. Redis is not the authoritative lock for seats. Catalog caching is omitted initially because this single-venue demo dataset is small and availability is time-sensitive; add a cache only with an invalidation plan.

## Decisions and open integration boundary

1. **Payments:** no provider is configured, while the current frontend posts PAN/expiry/CVV to the API. Local development uses an explicitly named, deterministic sandbox adapter and a fixed test card. It does not charge money and never persists/logs card credentials. Production must use a PCI-compliant PSP and client-side tokenization; do not expose this sandbox in production.
2. **Email:** no SMTP provider exists in the frontend repository. The worker uses SMTP configuration; Compose includes Mailpit for locally verifiable delivery. If SMTP is not configured, jobs retry and subscriptions remain pending.
3. **Avatar storage:** local disk plus static serving keeps this app self-contained. Production storage must be replaced with object storage.
4. **Catalog seed:** a repeatable local seed is included to exercise frontend flows. Seed data is development fixture content; the API does not fabricate results when the database is empty.
5. **No live source API data:** the frontend's configured public API did not respond from this environment, so catalog seed values cannot be checked against its production database. The response shapes are based on the frontend's TypeScript models and API calls.
6. **Local PostgreSQL host port:** Compose publishes container PostgreSQL on `localhost:5433` because a separate PostgreSQL instance already occupies `5432` on the development machine.

## Verification plan

Build and unit tests validate compilation and business rules. E2E tests against local PostgreSQL/Redis cover all route families, authentication, profile completion, filters, hold conflicts/expiry, checkout, tickets, and refund policy. The frontend's request modules are not modified; the client can be smoke-tested by pointing `VITE_API_BASE_URL` at the local API.
