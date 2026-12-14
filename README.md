# TicketSewa — Event ticketing for Nepal

A full-stack event ticketing platform: organizers publish events with ticket tiers,
fans pay with **eSewa** (Nepal's wallet), and gates check people in with **QR codes**.
Built with **Spring Boot 3 + React + MySQL**.

## Why this project exists

Tutorial projects prove you can follow instructions. This one proves you can handle
the things that break in production:

| Feature | Hiring signal it demonstrates |
|---|---|
| Atomic seat reservation (conditional `UPDATE … WHERE sold + qty <= total`) | Concurrency safety — overselling is impossible even when 20 buyers race |
| Real eSewa integration (form flow + server-to-server `transrec` verification) | Real-money payments, not a simulated checkout |
| Idempotent payment verification (pessimistic order lock + unique `esewaRefId`) | Duplicate callbacks / double-clicks can't create duplicate tickets |
| Idempotency keys on order creation | Safe retries |
| QR tickets + atomic `VALID → USED` check-in | Exactly-once semantics at the gate |
| JWT auth with `ATTENDEE / ORGANIZER / ADMIN` roles + ownership checks | RBAC done properly |
| Live seat availability over Server-Sent Events | Real-time UI |
| Stale-reservation expiry (scheduled job runs every minute, releasing seats on orders unpaid after the 30-minute hold) | Operational thinking |
| Concurrent integration tests (H2) for the race, the double callback, the double scan | Testing the scary paths, not the happy path |

## Architecture

```mermaid
flowchart LR
    subgraph Client [React SPA]
        UI[Pages: Home, EventDetail, Checkout<br/>Login, Register, MyTickets<br/>Organizer, PaymentSuccess, PaymentFailed]
        SSE[EventSource: live seats]
    end
    subgraph API [Spring Boot 3]
        SEC[JWT filter + RBAC]
        ORD[OrderService\nidempotency keys\n30-min reservations]
        INV[TicketTierRepository\natomic reserve/release]
        PAY[EsewaService\nform build + transrec verify]
        TIX[TicketService\nQR via ZXing\natomic check-in]
        SCHED["@Scheduled expiry"]
    end
    DB[(MySQL 8)]
    ES[eSewa UAT / live]

    UI --> SEC --> ORD
    ORD --> INV --> DB
    ORD --> PAY <--> ES
    PAY --> TIX --> DB
    SCHED --> INV
    SSE --> UI
    UI -.->|QR PNG| TIX
```

## Quickstart (under 5 minutes)

**Option A — Docker (recommended)**
```bash
docker compose up --build
# frontend → http://localhost:3000 · API → http://localhost:8080
```

Compose brings up three services: MySQL 8.0 on `3306` (with a healthcheck — the
backend waits until the database is healthy), the API on `8080`, and the
frontend served on `3000` (container port 80).

**Deploying the API to Hugging Face Spaces**

The root `Dockerfile` is built for HF Spaces (Docker SDK): it packages
`backend/` into a jar and runs it on the Space's `PORT` (7860), which the
app already reads from the `PORT` env var. Push the repo to a new Space,
set the secrets from the [Configuration](#configuration) section
(`DB_URL`, `DB_USER`, `DB_PASS`, `JWT_SECRET`, eSewa keys), and the API
goes live on the Space URL. Pair it with the frontend by pointing
`VITE_API_URL` at the Space.

**Deploying the frontend**

The frontend ships with a `vercel.json` (Vite preset: `npm run build` →
`dist`), so it can also be deployed as a static site on Vercel or any static
host. Point `VITE_API_URL` at the API (e.g. the Hugging Face Space URL above);
the compose setup already builds the same frontend from its `Dockerfile`.

**Option B — local**
```bash
# 1. MySQL 8 running locally with a `ticketsewa` database
#    (or set DB_URL/DB_USER/DB_PASS env vars)
# 2. Backend
cd backend && mvn spring-boot:run
# 3. Frontend (new terminal)
cd frontend && npm install && npm run dev   # → http://localhost:5173
```

**Demo accounts** (seeded on first boot): `organizer@demo.np / organizer123`,
`fan@demo.np / fan12345`, `admin@demo.np / admin12345`.

The backend seeds two events (`Himalayan Beats` and `Kathmandu Tech Summit
2026`); the full six-event catalogue lives in the frontend's in-browser demo
mirror (`frontend/src/demoApi.js`), used when `VITE_API_URL` is unset. The
mirror covers 19 of the 21 endpoints: `GET /api/health` is a cloud liveness
probe the SPA never calls, and `GET /api/tickets/{id}/qr` is generated
client-side (`demoQrDataUrl`) in demo mode, so neither needs mirroring. In
demo mode the live-seat stream is simulated too: `sseSubscribe` delivers a
single empty update after 500 ms instead of opening an `EventSource`.

**Try the full flow:** login as fan → open *Himalayan Beats* → buy 2 General tickets →
*Demo pay* → *My Tickets* shows QR codes → login as organizer → *Check-in* tab →
type a ticket code → `ADMITTED`. Scan it again → `ALREADY_USED`.

## eSewa: demo mode vs real payments

- **Demo mode** (`esewa.demo-mode=true`, default) simulates the entire eSewa
  round-trip in one click — no wallet or merchant account needed. The code path
  (order → verify → issue tickets) is identical; only the external call is stubbed.
- **Real payments:** set `esewa.demo-mode=false`, put your merchant code in
  `ESEWA_MERCHANT`, and point `payment-url`/`verification-url` at eSewa's live
  endpoints. The buyer is redirected to eSewa, pays with their wallet, and eSewa
  redirects back to `/payment/success?oid=&amt=&refId=` — the backend verifies
  server-to-server via `transrec` **before** issuing tickets. The redirect alone
  is never trusted.

## API overview

The table below covers all 21 handler mappings (11 `@GetMapping` + 10 `@PostMapping`) across the 6 controllers, counted from `backend/src/` and re-verified 2026-12-11 — including the 3 ticket endpoints (`GET /api/tickets/mine`, `GET /api/tickets/{id}/qr`, `POST /api/checkin`) at the foot of the table.

| Method & path | Auth | What it does |
|---|---|---|
| `POST /api/auth/register` · `POST /api/auth/login` | – | JWT auth |
| `GET /api/auth/me` | user | Current user profile (name, email, role) |
| `GET /api/events` · `GET /api/events/{id}` | – | Published events, soonest first; the list is a Spring `Page` (default `size=12`, override with `?page=` / `?size=`, e.g. the SPA asks for `size=24`) |
| `GET /api/events/{id}/seats/stream` | – | SSE live seat counts |
| `POST /api/organizer/events` | ORGANIZER+ | Create event + tiers |
| `GET /api/organizer/events` | ORGANIZER+ | Own events + sales |
| `POST /api/organizer/events/{id}/cancel` | ORGANIZER+ | Cancel an event |
| `POST /api/orders` | user | Create order, reserve seats — `idempotencyKey` is a JSON body field (optional: the server generates a UUID when omitted); a retried request with the same key returns the original order instead of reserving twice |
| `GET /api/orders/mine` | user | Own orders |
| `GET /api/orders/{id}` | owner | Single order detail |
| `GET /api/health` | – | Liveness probe for cloud health checks |
| `POST /api/orders/{id}/payment-form` | owner | eSewa form fields |
| `POST /api/payments/verify` | owner | Verify eSewa callback, issue tickets |
| `POST /api/payments/failed` | owner | Buyer bailed at eSewa: release the held seats |
| `GET /api/payments/demo/enabled` | – | Whether demo-mode one-click payment is on |
| `POST /api/payments/demo/pay` | owner | Demo-mode payment |
| `GET /api/tickets/mine` · `GET /api/tickets/{id}/qr` | owner | Tickets + QR PNG |
| `POST /api/checkin` | organizer of event | Atomic gate check-in |

**Request bodies** (JSON): register takes `name`, `email`, `password`
(min. 6 characters) and an optional `role` (`ATTENDEE` by default, or
`ORGANIZER`; self-registering as `ADMIN` is rejected with 403, a duplicate
email with 409); login takes `email` + `password` and both return
`{token, name, email, role}`. Creating an event takes `title`, `venue`,
`city`, `startsAt` (must be in the future) and at least one tier
(`name`, `priceNpr` >= 0, `quantity` >= 1), with optional `description`,
`endsAt` and `bannerUrl`. Creating an order takes `eventId`, `tierId` and
`quantity` (1-10 per order) plus the optional `idempotencyKey` above.
Payment calls take `oid`/`amt`/`refId` (verify), `oid` (failed) or
`orderId` (demo pay); check-in takes the ticket `code`.

**Errors:** domain and validation failures return JSON
`{"error": "...", "status": <code>}` (`GlobalExceptionHandler`). Codes in
use: 400 malformed/invalid request (validation reports only the first
field error, as `field: message`), 401 bad login, 403 logged in but not
allowed (wrong owner/role, demo pay while demo mode is off), 404 missing
or unpublished resource, 409 conflict (duplicate email, not enough seats
left in the tier).

## Code map

- **Backend controllers (6):** `AuthController`, `EventController`, `CheckoutController`, `PaymentController`, `TicketController`, `HealthController` — counted from `backend/src/main/java/com/ticketsewa/`.
- **Frontend pages (9):** Home, EventDetail, Checkout, Login, Register, MyTickets, Organizer, PaymentSuccess, PaymentFailed — counted from `frontend/src/pages/`.
- **Backend packages (8):** `common`, `config`, `event`, `order`, `payment`, `security`, `ticket`, `user` — counted from `backend/src/main/java/com/ticketsewa/`.
- **Backend files per package (36 main sources):** `event` 8, `ticket` 6, `user` 5, `order` 5, `common` 3, `payment` 3, `security` 3, `config` 2, plus the application class — counted from `backend/src/main/java/com/ticketsewa/`.
- **Frontend support modules:** `api.js`, `auth.jsx`, `demoApi.js`, `art.js`, plus the single shared component `components/EventCard.jsx` — counted from `frontend/src/`.
- **Frontend sources total (17 files):** the 9 pages plus `App.jsx`, `main.jsx`, `index.css`, the 4 support modules above, and `components/EventCard.jsx` — counted from `frontend/src/`.
- **Backend Java files (39):** 36 main sources + 3 integration tests (`DoubleCheckinTest`, `IdempotentVerificationTest`, `InventoryRaceTest`) — counted from `backend/`.
- **Backend endpoints (21 handler mappings):** 11 `@GetMapping` + 10 `@PostMapping` across the 6 controllers — counted from `backend/src/`.
- **Frontend routes (10):** `/`, `/events/:id`, `/login`, `/register`, `/checkout/:orderId`, `/payment/success`, `/payment/failed`, `/tickets`, `/organizer`, plus a `*` catch-all 404 page — counted from `frontend/src/App.jsx`.

## Tests

```bash
cd backend && mvn test
```

- `InventoryRaceTest` — 20 threads × 5 seats on a 50-seat tier → exactly 10 succeed, `quantitySold` never exceeds capacity.
- `IdempotentVerificationTest` — the same eSewa callback delivered twice → one `PAID` transition, one set of tickets; same idempotency key → one order.
- `DoubleCheckinTest` — two gates scanning one QR simultaneously → exactly one `ADMITTED`.

## Configuration

All via environment variables (see `backend/src/main/resources/application.yml`):
`PORT` (default `8080`), `DB_URL`, `DB_USER`, `DB_PASS`, `DB_DRIVER` (JDBC
driver class, default `com.mysql.cj.jdbc.Driver` — set to
`org.postgresql.Driver` for Postgres), `JWT_SECRET`, `FRONTEND_URL` (default `http://localhost:5173` for local dev; Docker Compose sets `http://localhost:3000`), `ESEWA_MERCHANT`,
`ESEWA_PAYMENT_URL`, `ESEWA_VERIFICATION_URL`, `ESEWA_SUCCESS_URL`,
`ESEWA_FAILURE_URL`, `ESEWA_DEMO_MODE`, `SEED_DEMO`.

JWT tokens expire after 24 hours (`app.jwt.expiry-hours` in
`application.yml`, hard-coded — not env-configurable). `JWT_SECRET` ships
with a dev-only default in `application.yml` — set a long random value in
every deployed environment, or anyone with the default can forge tokens.

**Frontend** (Vite, via `.env` — see `frontend/.env.example`): `VITE_API_URL` (backend base URL — when unset,
the app runs fully in-browser in demo mode), `VITE_DEMO_MODE` (`true` forces
demo mode even when `VITE_API_URL` is set).

## Changelog

See [CHANGELOG.md](CHANGELOG.md) for dated project changes.

## Tech

Java 17 · Spring Boot 3.2.5 (Web, Data JPA, Security, Validation) · MySQL 8
(Postgres supported) · jjwt 0.12.6 · ZXing 3.5.3 · H2 (tests) · React 18.3 + Vite 5 +
React Router 6 · Docker Compose
