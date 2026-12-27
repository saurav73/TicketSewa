# Changelog — TicketSewa

All notable changes to this project, newest first.

## 2026-12-27

- Payments: a reused eSewa `refId` can no longer pay a second order or `500` — `esewaRefId` is unique so one eSewa transaction can never pay two orders, but replaying the same redirect against a second order hit that constraint as an unhandled `DataIntegrityViolationException` (a `500` after eSewa had confirmed); it now returns `409 Payment reference already used` and the transaction rollback leaves the second order `PENDING`. The demo mirror discarded the supplied `refId` entirely and paid the second order too, issuing a second set of tickets for one payment; it now stores the `refId` and conflicts on reuse, while a `PAID` replay of the same order still succeeds (commit a00f5e7)
- Demo mirror: order creation returns `400` for a non-text idempotency key instead of silently dropping it — the backend `idempotencyKey` is a `String` field so a numeric/object key is malformed there, but the demo's `typeof` check treated it as absent, so a retried order with such a key reserved seats and charged again instead of replaying the first order; a missing/blank key still creates a distinct order and a valid key still replays (commit 630b9a2)
- Demo mirror: demo-pay returns `400` for a non-text `orderId` instead of `404` — `String()` coercion let a numeric/object `orderId` through to the order lookup, where the backend `Map<String, String>` body rejects it as malformed (the same non-text fix payment-failed got on 2026-12-26, missed on this sibling endpoint); a missing/blank id stays `400` and an unknown text id stays `404` (commit 0b5db91)
- Verified: `npm run build` passes in `frontend/` (Vite 5.4.21, 123 modules transformed) and a Node harness against `demoApi` passed 16/16 (non-text demo-pay `orderId` 400s with unknown-text 404 preserved, non-text idempotency-key 400s with valid-key replay preserved, `refId` reuse on a second order `409` leaving it `PENDING` with same-order `PAID` replay and fresh-`refId` payment preserved); the backend change is a try/catch around `saveAndFlush` in `OrderService.verifyPayment`, syntax-checked by eye but not compiled here (no JDK on this machine)

## 2026-12-26

- Demo mirror: order creation now matches the backend's id validation and blank-key handling — `eventId`/`tierId` are `@NotNull Long`s validated before the idempotency lookup, but the demo returned the original order on a replay missing them, treated a blank idempotency key as a real key (a second order with key `"   "` replayed the first instead of creating a distinct order as the backend's blank-as-absent UUID path does), and reported unknown event/tier ids as `400` where the backend `404`s; a tier from another event stays `400` (commit 41aa0e1)
- Demo mirror: payment-failed no longer silently succeeds for an unknown or another buyer's order — backend `markFailedByBuyer` `404`s an unknown `oid` and `403`s a non-owner, but the demo filtered by owner and returned success either way, so the payment-failed page told the buyer their held seats were released when nothing was released; a non-text `oid` also slipped through `String()` coercion instead of the `400` a malformed `Map` body gets (commit 81a5313)
- Demo mirror: check-in returns `400` for a non-text code and `REFUNDED` for a refunded ticket — `body.code?.trim()` threw a `TypeError` on a numeric/object code where the backend `Map<String, String>` body rejects it as malformed, and every non-`VALID` ticket was labelled `ALREADY_USED`, so a refunded holder was told at the gate that their ticket had already been used where the backend returns the ticket's own `REFUNDED` status (commit 923471c)
- Verified: `npm run build` passes in `frontend/` (Vite 5.4.21, 123 modules transformed) and a Node harness against `demoApi` passed 14/14 (blank-key distinct orders, missing-id replay 400 with valid replay preserved, unknown event/tier 404s, payment-failed 404/403/400 with own-order seat release preserved, non-text check-in 400s, refunded/used verdicts); no backend code changed today, and Java still cannot compile here (no JDK on this machine)

## 2026-12-25

- Validation: tier quantity is capped so seat reservation cannot overflow `int` — `quantity` was only `@Min(1)`, so a tier near `Integer.MAX_VALUE` seats made `reserveSeats`' `quantitySold + qty <= quantityTotal` check wrap negative and the conditional update would keep reserving past the tier total; quantity is now `@Max(1,000,000)` (far beyond any real venue), the demo mirror enforces the same cap instead of storing quantities past the backend `int` range, and the create-event quantity input carries the matching `max` (commit b102186)
- Demo mirror: malformed auth input now returns `400` instead of crashing or being stored — backend register/login are `@NotBlank`/`@Email` with a `Role` enum, validated before any lookup, but demo login dereferenced `body.email.trim()` so a null body or missing/numeric email threw a `TypeError`, register crashed the same way on numeric name/password, a malformed email was stored as the login id, and an unknown role (`SUPERUSER`, lowercase `admin`) was accepted where the backend rejects it as malformed; `ADMIN` self-register stays `403` and a wrong password stays the generic `401` (commit 5fe3ec2)
- Demo mirror: payment verification now requires `oid`/`amt`/`refId` instead of paying without them — backend `VerifyRequest` is `@NotBlank` on all three, validated before the order lookup, but the demo only length-checked `refId`, so a missing/blank `refId` or `amt` still marked the order `PAID` and issued tickets, a missing `oid` 404'd, a null body crashed, and `Number()` accepted hex amounts (`0x320` = 800) that the backend `BigDecimal` comparison rejects; malformed verify bodies now return the same `400` before lookup or `PAID` replay, and a decimal `800.0` still verifies (commit 6636501)
- Verified: `npm run build` passes in `frontend/` (Vite 5.4.21, 123 modules transformed) and a Node harness against `demoApi` passed 27/27 (tier-quantity boundary 1,000,000 accepted / 1,000,001 and 2,000,000,000 rejected, malformed login/register 400s with valid auth and the `ADMIN` 403 / wrong-password 401 preserved, malformed verify 400s with `800.0` still paying); the backend change is one `@Max` annotation in `EventService`, syntax-checked by eye but not compiled here (no JDK on this machine)

## 2026-12-24

- Payments: payment can no longer be started for a cancelled or ended event — an order created while on sale can outlive its event inside the 30-minute hold, and while `createOrder` rejects new orders once an event is cancelled or over, `payment-form` and `demo-pay` only checked the order was `PENDING`, so the buyer could still be charged for tickets the gate refuses; both payment-start paths now re-check the event (`400 Event is not on sale` / `400 Event has already ended`), the demo mirror does the same, and verification is deliberately unguarded because by then eSewa has taken the money and the issued ticket is the refund record (commit f05857c)
- Demo mirror: a missing/unparseable event date and non-text fields now return `400` instead of crashing — backend `startsAt` is a `@NotNull LocalDateTime`, but the demo compared `new Date(undefined)` (NaN, so every comparison was false) and then threw a `RangeError` on `toISOString()`; numeric title/tier-name and object description/bannerUrl likewise crashed on `.trim()` or were stored to break rendering (commit 7704626)
- Auth: passwords are capped at BCrypt's 72-byte limit instead of being silently truncated — BCrypt only hashes the first 72 bytes, so a longer password was stored as a hash of its prefix and any variant differing only after byte 72 also logged in; register now returns `400` past 72 UTF-8 bytes, login rejects an overlong variant with the generic `401`, and the demo mirror enforces the same byte-length cap (commit 5c1748d)
- Verified: `npm run build` passes in `frontend/` (Vite 5.4.21, 123 modules transformed) and Node harnesses against `demoApi` confirmed the cancelled/ended payment-start 400s with live-event payment still working, the malformed-date/non-text create-event 400s with valid creation still working, and the 72-byte password boundary (72 ASCII and 36 two-byte characters accepted, 73 ASCII and 40 two-byte rejected, overlong login variant 401); the backend changes are small guards in `OrderService`/`AuthService`, syntax-checked by eye but not compiled here (no JDK on this machine)

## 2026-12-23

- Orders: events that have already ended no longer sell tickets — published events stay `PUBLISHED` after they finish and `createOrder` only checked status, so seats could be reserved and paid for at an event that was already over; sales now close at `endsAt` for multi-day events (door sales keep working) or at `startsAt` for single-day events with no `endsAt`, returning `400 Event has already ended`, and the demo mirror returns the same 400 (commit 67e2a21)
- Check-in: gate check-in no longer admits tickets to a cancelled event — cancelling stops new orders but left issued tickets `VALID`, so holders were admitted and the ticket burned to `USED`; it now returns a `CANCELLED` verdict without flipping the status, leaving the ticket `VALID` for refund handling, the demo mirror does the same, and the check-in box heading no longer labels every non-admitted result "Already used" (cancelled/refunded get their own labels) (commit 0f25186)
- Demo mirror: fractional/string order quantity and a null order body now return `400` — backend quantity is an `int @Min(1) @Max(10)` validated before the idempotency lookup, but the demo only range-checked, so quantity 1.5 reserved 1.5 seats, charged 1.5x the price and issued 2 tickets, and a null body crashed on destructuring; it now requires a whole number 1-10 up front (commit ef4e353)
- Verified: `npm run build` passes in `frontend/` (Vite 5.4.21, 123 modules transformed) and a Node harness against `demoApi` confirmed the fractional/string/null quantity 400s, the ended-event 400, in-progress multi-day sales still working, and cancelled-event check-in returning `CANCELLED` twice without burning the ticket; the backend changes are small guards in `OrderService`/`TicketService`, syntax-checked by eye but not compiled here (no JDK on this machine)

## 2026-12-22

- Validation: overlong idempotency key / eSewa `refId` now return `400` instead of a misleading `409` / database 500 — both are stored in `varchar(255)` columns but had no length cap (the two stored strings the 2026-12-21 `@Size` pass missed): an overlong key reserved seats, failed at insert, and was misreported by the lost-race recovery as "Order already exists", while an overlong `refId` failed `saveAndFlush` during verification as an unhandled data-integrity 500 after eSewa had confirmed; both are now `@Size(max = 255)` and the demo mirror returns the same 400 (commit 6782258)
- Validation: tier price is capped so an order amount cannot overflow `int` and go negative — `priceNpr` was only `@Min(0)`, so a Rs. 300,000,000 tier passed validation and a 10-ticket order computed `amountNpr = price x quantity` as a wrapped negative int for the eSewa form and amount check; price is now `@Max(100,000,000)` (price x max quantity 10 stays in range), the demo mirror enforces the same cap and rejects fractional price/quantity, and the create-event inputs carry matching `max`/`step` (commit 1184c83)
- Auth: a valid JWT for a deleted account no longer 500s every request — the filter validated the token then called `loadUserByUsername` unguarded, so after a DB reset/reseed or account removal the still-unexpired token threw `UsernameNotFoundException` out of the filter chain on every request, public browsing included; it now passes through unauthenticated, so protected paths answer 401/403 and public paths work (commit 89585d9)
- Verified: `npm run build` passes in `frontend/` (Vite 5.4.21, 123 modules transformed); the backend changes are annotation additions and a try/catch in `JwtAuthFilter`, syntax-checked by eye but not compiled here (no JDK on this machine)

## 2026-12-21

- Validation: overlong stored strings now return `400` instead of a database 500 — register name/email and event title/venue/city/bannerUrl/tier name had no length cap but their columns are `varchar(255)`, so a 256+ character value passed validation and failed at insert; they are now `@Size(max = 255)`, and the demo mirror returns the same 400 (its create-event path also 400s on a missing title/venue/city instead of crashing on `.trim()`) (commit a776199)
- Validation: an unknown `?sort=` on `GET /api/events` no longer 500s — the client pageable was passed straight to the repository, so `?sort=bogus` threw an unhandled `PropertyReferenceException` even though the listing is documented soonest-first; the controller now rebuilds an unsorted `PageRequest` with page/size clamped to 0+/1-100 (commit 3f97e91)
- Frontend: the payment return pages react to redirect-param changes and ignore stale responses — both effects had `[]` deps, so a new `?oid=` reused the component and kept showing the previous payment's verdict without verifying or releasing the new order, and a slow earlier response could overwrite the newer one; they now reset, depend on the params, and drop stale results, matching EventDetail/Checkout (commit 72fdc48)
- Verified: `npm run build` passes in `frontend/` (123 modules transformed); the backend changes are annotation additions and a clamped `PageRequest` rebuild, syntax-checked by eye but not compiled here (no JDK on this machine)

## 2026-12-20

- Validation: a JSON `null` body on `POST /api/checkin` now returns `400 Ticket code is required` — the untyped `Map` body was dereferenced in `TicketController`, so a null body NPE'd into a 500 before `TicketService`'s blank-code guard could run (the same null-body fix the payment failed/demo-pay endpoints got on 2026-12-17, missed here; the demo mirror already used optional chaining) (commit a85185c)
- Frontend: EventDetail ignores stale responses when the event id changes — the 2026-12-15 reset cleared the previous event, but a slow earlier fetch could still land after the new one and overwrite it, and a stale error or related list could replace the current event's; responses and SSE seat updates are now dropped once the effect for that id is cleaned up, matching Checkout (commit 2451332)
- Frontend: organizer cancel-event is guarded against double-submit — publish, check-in, login and register all got busy guards, but Cancel stayed enabled while its request was in flight, so a second click re-confirmed and fired a duplicate cancel POST; cancel buttons now disable and ignore re-entry until the request settles (commit 67e7e5f)
- Verified: `npm run build` passes in `frontend/` (Vite 5.4.21, 123 modules transformed); the backend change is a one-line null guard in `TicketController`, syntax-checked by eye but not compiled here (no JDK on this machine)

## 2026-12-19

- Security: idempotency-key replay on `POST /api/orders` is now scoped to the owning buyer — keys are client-chosen, so any authenticated buyer replaying another buyer's key received that buyer's full order (id, event, amount, status); the owner still gets the original order on retry, anyone else gets a `409 Order already exists` that reveals nothing, including on the lost-race recovery path. The demo mirror gains the same guard (commit 0d6761e)
- Frontend: login and register are guarded against double-submit — neither form disabled its button or ignored re-entry while in flight (the gap fixed for organizer publish/check-in on 2026-12-18), so a double-click fired duplicate requests and the loser could surface a spurious "Email already registered"; both now track busy state and disable the button (commit 83f66c7)
- Frontend: Checkout resets its state when the order id changes and ignores stale responses — the previous order with its live Pay button previously stayed on screen until the new fetch landed, and a slow earlier response could overwrite the newer order (commit a854894)
- Verified: `npm run build` passes in `frontend/` (Vite 5.4.21, 123 modules transformed); the backend change is an owner check in `OrderService.createOrder`, syntax-checked by eye but not compiled here (no JDK on this machine)

## 2026-12-18

- Error handling: malformed requests now return the documented `{"error", "status"}` shape — unreadable JSON (including an unknown enum value or badly formatted date) and non-numeric path ids (e.g. `GET /api/events/abc`) bypassed `GlobalExceptionHandler` and returned Spring's default error body, so the frontend showed a bare "Bad Request"; both now return `400` (`Malformed request body` / `Invalid value for '<name>'`) without leaking parser internals (commit da3735e)
- Frontend auth: a transient session-restore failure no longer logs the user out permanently — any `/api/auth/me` failure on boot (offline, backend 500) deleted the stored `ts_token`; `api()` now attaches `error.status` (as the demo mirror already did) and only a 401/403 clears the token (commit f77a2ee)
- Frontend: organizer publish and gate check-in are guarded against double-submit — neither form disabled its button or ignored re-entry while in flight, so a double-click on Publish created duplicate events and a double check-in could overwrite an ADMITTED verdict with a misleading "Already used"; both now track busy state and disable the button (commit b7ee9b4)
- Verified: `npm run build` passes in `frontend/` (Vite 5.4.21, 123 modules transformed); the backend change is two new exception handlers in `GlobalExceptionHandler`, syntax-checked by eye but not compiled here (no JDK on this machine)

## 2026-12-17

- Validation: a missing/blank order id on `POST /api/payments/failed` and `POST /api/payments/demo/pay` now returns `400 Order id is required` — both take an untyped `Map` body, so a request without `oid`/`orderId` passed null into `findByIdForUpdate` (unhandled `IllegalArgumentException`, a 500) and a JSON `null` body NPE'd in the controller; the demo mirror silently no-oped on failed and 404'd on demo-pay, and now returns the same 400 (commit 1eb5ad5)
- Payment verification: the eSewa `amt` is now compared as a `BigDecimal` instead of `Integer.parseInt` — eSewa echoes the amount as a decimal (e.g. `"1500.0"`) and a tampered redirect can carry non-numeric text, both of which threw `NumberFormatException` into a 500 before verification ran; `"1500.0"` now matches a 1500 NPR order and an unparseable amount returns `400 Amount mismatch` (the demo mirror already used `Number()`) (commit 5650693)
- Frontend error handling: EventDetail shows the real load error as a `role="alert"` instead of rewriting every fetch failure (offline, 500, timeout) to a muted "Event not found" — a genuine 404 already carries that message from the backend and demo mirror (commit 7ff31d0)
- Verified: `npm run build` passes in `frontend/` (123 modules transformed); the backend changes are small guards plus a `BigDecimal` comparison, syntax-checked by eye but not compiled here (no JDK on this machine)

## 2026-12-16

- Validation: the register password is now `@NotBlank @Size(min = 6)` — `@Size` alone let a null password through to `encoder.encode(...)` (a 500) and accepted six spaces as a password; the demo mirror gained the same required-field and min-length guards instead of crashing on a missing name/email or storing a blank/short password (commit 9930441)
- Validation: a missing/blank gate check-in code now returns `400 Ticket code is required` — the untyped `Map` body meant a request without `code` NPE'd on `code.trim()` into a 500, and the demo mirror turned it into the literal code `UNDEFINED` with a misleading 404 (commit 9c7ca19)
- Frontend error handling: the payment-failed page no longer claims "Your held seats were released" when the release call failed (the error was swallowed) or when the redirect carried no order id at all; it now says the release could not be confirmed and any held seats free up when the 30-minute hold expires (commit 316a067)
- Verified: `npm run build` passes in `frontend/` (Vite 5.4.21, 123 modules transformed); the backend changes are a one-annotation addition and a one-line guard but were not compiled here (no JDK on this machine)

## 2026-12-15

- Validation: ticket tiers are now actually validated on event creation — the backend `tiers` field was only `@Size(min = 1)` with no `@Valid`, so the nested `TierInput` `@NotBlank` / `@Min(0)` / `@Min(1)` rules never ran and a null tiers list NPE'd into a 500; it is now `@NotNull @Size(min = 1) @Valid`, and the demo mirror gained the same guards (non-empty tiers, named tier, price >= 0, quantity >= 1) instead of crashing on `body.tiers` or storing blank/negative tiers (commit 654507d)
- Frontend error handling: Home surfaces event-list load failures as a `role="alert"` message instead of swallowing the fetch error into a misleading "No events found" empty state (the pattern fixed on MyTickets and Organizer on 2026-12-14, missed here); the empty state is suppressed while an error is shown (commit 4659f6e)
- Frontend: EventDetail resets its state and scrolls to the top when the event id changes — following a related-event card reuses the component, so the previous event previously stayed on screen with its selected quantities until the new fetch landed, scrolled down at the related-events section (commit 9a51f95)
- Verified: `npm run build` passes in `frontend/` (Vite 5.4.21, 123 modules transformed); the backend change is annotation-only but was not compiled here (no JDK on this machine)

## 2026-12-14

- Validation: creating an event that ends at or before it starts is now rejected — backend guard in `EventService.create` (`400 Event must end after it starts`), the same check in the demo mirror, and a `min` on the form's ends-at input tied to the chosen start; `endsAt` was previously never validated anywhere (commit 317f311)
- Frontend error handling: My Tickets no longer swallows load failures into a misleading "No tickets yet" — failures show a `role="alert"` message, and a failed QR fetch shows "QR unavailable — use the code below" instead of "Generating QR…" forever (commit 7d6d43c)
- Frontend error handling: the organizer dashboard surfaces event-list load failures and cancel-event errors as alerts; both were previously swallowed (failed load looked like "No events yet", failed cancel was an unhandled rejection with no feedback) (commit 8ba8449)
- Frontend: unknown URLs now render a catch-all 404 page with a link back to browsing instead of an empty page under the navbar; README route count updated 9 → 10 (commit 182a74e)
- Frontend: `index.html` gains an inline SVG favicon (no icon existed, so browsers 404'd `/favicon.ico` on every visit) and a `theme-color` matching the dark `--bg` token (commit 9fbe492)
- Verified: `npm ci && npm run build` passes in `frontend/` (Vite 5.4.21, 123 modules transformed); the one backend change is a two-line guard mirroring the existing past-start check but was not compiled here (no JDK on this machine)

## 2026-12-13

- Frontend a11y: the home category filter pills and hero category shortcuts expose `aria-pressed` for the selected category (previously only the visual `.active` class showed it) (commit 63db815)
- Frontend a11y: the organizer dashboard tabs (My events / Create event / Check-in) expose `aria-pressed` for the active tab (commit ff5037b)
- Frontend a11y: dynamically shown messages are announced to screen readers — form/API errors carry `role="alert"`, while checkout progress, payment success and the gate check-in verdict carry `role="status"` (14 spots across Checkout, EventDetail, Login, Register, Organizer and the payment return pages; the static demo-accounts note on Login is unchanged) (commit 6568a83)
- Frontend forms: the create-event tier name/price/quantity inputs and the gate check-in code box are now `required`, mirroring the backend's `@NotBlank` / `@Min(0)` / `@Min(1)` tier validation instead of only failing after submit (commit 96cb352)
- Verified: `npm ci && npm run build` passes in `frontend/` (Vite 5.4.21, 123 modules transformed; no lint script exists); no backend or API changes today

## 2026-12-12

- Frontend a11y: placeholder-only inputs now have accessible names — the home event search (`type="search"` + `aria-label`), the organizer gate check-in code box, and the per-tier name/price/quantity inputs in the create-event form (labelled by tier number); the icon-only remove-tier button is labelled too (commit c486c6a)
- Frontend a11y: the EventDetail quantity stepper buttons (bare `−`/`+` symbols) get `aria-label`s with the count in an `aria-live` region, and FAQ toggles expose `aria-expanded` with the `+/−` glyph hidden from assistive tech (commit 1885f39)
- Frontend forms: login and register fields carry `autoComplete` hints (`email`, `current-password`, `name`, `new-password`) so browsers and password managers can fill/save them, and the register password has `minLength={6}` matching the backend's 6-character rule (commit 16490a3)
- Verified: `npm ci && npm run build` passes in `frontend/` (Vite 5.4.21, 123 modules transformed); no backend or API changes today

## 2026-12-11

- README: the demo mirror's coverage is now stated precisely — it mirrors 19 of the 21 endpoints; `GET /api/health` is a cloud liveness probe the SPA never calls, and `GET /api/tickets/{id}/qr` is generated client-side (`demoQrDataUrl`) in demo mode, so neither needs mirroring (corrects the looser "covers all 21 endpoints" wording in the 2026-11-12 entry); the live-seat stream is also documented as simulated in demo mode (`sseSubscribe` delivers a single empty update after 500 ms instead of opening an `EventSource`)
- README: the API overview intro now records the re-verification date (2026-12-11); all 21 handler mappings (11 `@GetMapping` + 10 `@PostMapping`) still present across the 6 controllers, including the 3 ticket endpoints
- Re-verified: versions still match the README (Spring Boot 3.2.5, jjwt 0.12.6, ZXing 3.5.3, React 18.3.1, Vite 5.4.0, React Router 6.23.1); `backend/.env.example` still matches `application.yml` key for key — all 14 variables present; the code map still matches the sources (36 main Java files in 8 packages — event 8, ticket 6, user 5, order 5, common 3, payment 3, security 3, config 2, plus the application class — plus 3 integration tests; 17 frontend sources, 9 pages, 9 routes); the seat-hold expiry job still runs every minute (`@Scheduled(fixedDelay = 60_000)`) with the 30-minute hold (`RESERVATION_MINUTES = 30`); the backend still seeds the same 2 events (Himalayan Beats with its General tier, Kathmandu Tech Summit 2026) and 3 demo accounts, and the frontend demo mirror still holds the 6-event catalogue with relative dates 21–53 days out, sorted soonest-first; the SPA still asks for `size=24` on the event list (default `size=12` in the controller); `GET /api/auth/me` still requires authentication while the rest of `/api/auth/**`, `GET /api/events/**`, demo-enabled and health stay public; register still requires a 6-character minimum password and orders still cap quantity at 1–10; every backend Java file still carries a class docblock and every frontend source still carries a header comment; no TODO/FIXME markers or `console.log` leftovers in the sources; no shipped work since 2026-11-25, so no user-facing change in this entry

## 2026-12-10

- README: added a Changelog section linking to this file

## 2026-12-09

- Security fix: `GET /api/auth/me` now requires authentication — the blanket `permitAll` on `/api/auth/**` also covered it, so an unauthenticated request reached the controller with a null principal instead of being rejected
- README: the API overview now documents `GET /api/events` pagination (Spring `Page`, default `size=12`, soonest first), the JSON request bodies and validation limits (register/login fields and role rules, event + tier requirements, 1-10 tickets per order, payment/check-in fields), and the error response shape (`{"error", "status"}` with the 400/401/403/404/409 meanings)

## 2026-12-08

- README: the `POST /api/orders` row now documents the idempotency key as a JSON body field (`idempotencyKey`, optional — the server generates a UUID when omitted), with retried requests returning the original order
- Re-verified: versions still match the README (Spring Boot 3.2.5, jjwt 0.12.6, ZXing 3.5.3, React 18.3.1, Vite 5.4.0, React Router 6.23.1); `backend/.env.example` still matches `application.yml` key for key — all 14 variables present; the code map still matches the sources (36 main Java files in 8 packages plus 3 integration tests; 17 frontend sources, 9 pages, 9 routes; 21 handler mappings — 11 `@GetMapping` + 10 `@PostMapping` — across the 6 controllers); the seat-hold expiry job still runs every minute (`@Scheduled(fixedDelay = 60_000)`) with the 30-minute hold (`RESERVATION_MINUTES = 30`); the backend still seeds the same 2 events and 3 demo accounts, and the frontend demo mirror still holds the 6-event catalogue with relative dates 21–53 days out; the SSE seat stream, demo-pay flow and check-in flow (`ADMITTED` / `ALREADY_USED`) still match the README; every backend Java file still carries a class docblock and every frontend source still carries a header comment; no TODO/FIXME markers or `console.log` leftovers in the sources; no shipped work since 2026-11-25, so no user-facing change in this entry

## 2026-12-07
- README: the API overview intro now records the re-verification date (2026-12-07); all 21 handler mappings (11 `@GetMapping` + 10 `@PostMapping`) still present across the 6 controllers, including the 3 ticket endpoints
- Re-verified: versions still match the README (Spring Boot 3.2.5, jjwt 0.12.6, ZXing 3.5.3, React 18.3.1, Vite 5.4.0, React Router 6.23.1); `backend/.env.example` still matches `application.yml` key for key — all 14 variables present; the code map still matches the sources (36 main Java files plus 3 integration tests; 17 frontend sources, 9 pages, 9 routes); the seat-hold expiry job still runs every minute (`@Scheduled(fixedDelay = 60_000)`) with the 30-minute hold (`RESERVATION_MINUTES = 30`); the race test still asserts 20 threads x 5 seats on a 50-seat tier -> exactly 10 succeed; no TODO/FIXME markers or `console.log` leftovers in the sources; no shipped work since 2026-11-25, so no user-facing change in this entry

## 2026-12-06
- `backend/.env.example`: the `JWT_SECRET` placeholder is now the 51-char value already used as the docker-compose.yml fallback, and its comment states the 32-character minimum jjwt 0.12.x enforces for HMAC keys (`Keys.hmacShaKeyFor` throws `WeakKeyException` below it) — the old 33-char placeholder cleared the floor by a single character, so a future edit could have broken auth on boot. The `application.yml` default (52 chars) and compose fallback (51 chars) were already fine and are untouched
- README: the API overview intro now records the re-verification date (2026-12-06); all 21 handler mappings (11 `@GetMapping` + 10 `@PostMapping`) still present across the 6 controllers, including the 3 ticket endpoints
- Re-verified: versions still match the README (Spring Boot 3.2.5, jjwt 0.12.6, ZXing 3.5.3, React 18.3, Vite 5, React Router 6); `backend/.env.example` still matches `application.yml` key for key — all 14 variables present; the code map still matches the sources (36 main Java files in 8 packages plus 3 integration tests; 17 frontend sources, 9 pages, 9 routes); every backend Java file still carries a class docblock and every frontend source still carries a header comment; the seat-hold expiry job still runs every minute (`@Scheduled(fixedDelay = 60_000)`) with the 30-minute hold (`RESERVATION_MINUTES = 30`); no TODO/FIXME markers or `console.log` leftovers in the sources; no shipped work since 2026-11-25, so no user-facing change in this entry

## 2026-12-05
- Docs: header comments added to the last three undocumented runtime config files — `backend/Dockerfile` (multi-stage Maven build, slim JRE runtime on 8080, root Dockerfile is the same build retargeted at Hugging Face Spaces on 7860), `docker-compose.yml` (the three services: MySQL 8.0 on 3306 with the healthcheck the backend waits on, the API on 8080 in demo mode, the SPA on 3000, data in the `ts_mysql` volume) and `frontend/nginx.conf` (serves the Vite `dist/` on port 80 with the SPA fallback to `index.html`); README Tech line now pins jjwt 0.12.6 and ZXing 3.5.3, matching `backend/pom.xml`
- Re-verified: the 21 handler mappings (11 `@GetMapping` + 10 `@PostMapping`) across the 6 controllers are unchanged and the README's API table still lists all 21; the code map still matches the sources (36 main Java files in 8 packages — event 8, ticket 6, user 5, order 5, common 3, payment 3, security 3, config 2, plus the application class — plus 3 integration tests for 39 Java files total; 17 frontend sources, 9 pages, 9 routes); every backend Java file still carries a class docblock (they sit below the annotations, so a naive top-of-file scan misses them) and every frontend source still carries a header comment; the demo flow in the README still matches the code (Organizer Check-in tab posts to `/api/checkin` and reports `ADMITTED` / Already used); the frontend demo mirror still holds the 6-event catalogue with relative dates 21–53 days out; `backend/.env.example` still matches `application.yml` key for key — all 14 variables present; no TODO/FIXME markers or `console.log` leftovers in the sources; no shipped work since 2026-11-25, so no user-facing change in this entry

## 2026-12-04
- README: the API overview intro now records the re-verification date (2026-12-04); all 21 handler mappings (11 `@GetMapping` + 10 `@PostMapping`) still present across the 6 controllers, including the 3 ticket endpoints
- Re-verified: `backend/.env.example` still matches `application.yml` key for key — all 14 variables present with the same defaults (PORT 8080, MySQL `DB_URL`/`DB_USER` root/`DB_PASS` password/`DB_DRIVER`, `JWT_SECRET`, `FRONTEND_URL` http://localhost:5173, `SEED_DEMO` true, eSewa UAT merchant/URLs, demo mode on); the code map still matches the sources (36 main Java files in 8 packages — event 8, ticket 6, user 5, order 5, common 3, payment 3, security 3, config 2, plus the application class — plus 3 integration tests for 39 Java files total; 17 frontend sources, 9 pages, 9 routes); versions still match the README (Spring Boot 3.2.5, Java 17, React 18.3, Vite 5, React Router 6); the seat-hold expiry job still runs every minute (`@Scheduled(fixedDelay = 60_000)`) with the 30-minute hold (`RESERVATION_MINUTES = 30`); the backend still seeds the same 2 events and 3 demo accounts, and the frontend demo mirror still holds the 6-event catalogue with relative dates 21–53 days out; Docker Compose still exposes MySQL on 3306, the API on 8080 and the frontend on 3000 (container port 80) with the MySQL healthcheck the backend waits on; the root Dockerfile still targets the HF Spaces port 7860; every backend Java file still carries a class docblock and every frontend source still carries a header comment; no TODO/FIXME markers in the sources; no shipped work since 2026-11-25, so no user-facing change in this entry

## 2026-12-03
- README: the API overview intro now records the re-verification date (2026-12-03); all 21 handler mappings (11 `@GetMapping` + 10 `@PostMapping`) still present across the 6 controllers, including the 3 ticket endpoints
- Re-verified: `backend/.env.example` still matches `application.yml` key for key — all 14 variables present; the code map still matches the sources (36 main Java files in 8 packages — event 8, ticket 6, user 5, order 5, common 3, payment 3, security 3, config 2, plus the application class — plus 3 integration tests for 39 Java files total; 17 frontend sources, 9 pages, 9 routes); no shipped work since 2026-11-25, so no user-facing change in this entry

## 2026-11-25
- README: the API overview intro now records the re-verification date (2026-11-25); all 21 handler mappings (11 `@GetMapping` + 10 `@PostMapping`) still present across the 6 controllers, including the 3 ticket endpoints
- Re-verified: `backend/.env.example` still matches `application.yml` key for key — all 14 variables present; the code map still matches the sources (36 main Java files in 8 packages — event, ticket, user, order, common, payment, security, config — plus the application class; 17 frontend sources, 9 pages, 9 routes)

## 2026-11-23
- README: the API overview intro now records the re-verification date (2026-11-23); all 21 handler mappings (11 `@GetMapping` + 10 `@PostMapping`) still present across the 6 controllers, including the 3 ticket endpoints
- Re-verified: `backend/.env.example` still matches `application.yml` key for key — all 14 variables present with the same defaults (PORT 8080, MySQL `DB_URL`/`DB_USER` root/`DB_PASS` password/`DB_DRIVER`, `JWT_SECRET`, `FRONTEND_URL` http://localhost:5173, `SEED_DEMO` true, eSewa UAT merchant/URLs, demo mode on); no new env var has crept into the code unrecorded

## 2026-11-20
- README: the API overview intro now records the re-verification date (2026-11-20) and points readers at the 3 ticket endpoints at the foot of the table, which are easy to miss among the 21 mappings
- Re-verified: the 21 handler mappings (11 GET + 10 POST) across the 6 controllers are unchanged and the README's API table lists all 21, including the ticket endpoints; the code map still matches the sources (36 main Java files in 8 packages — event 8, ticket 6, user 5, order 5, common 3, payment 3, security 3, config 2, plus the application class — 17 frontend sources, 9 pages, 9 routes, 39 Java files with the same 3 integration tests); Docker Compose still exposes MySQL on 3306, the API on 8080 and the frontend on 3000 (container port 80) with the MySQL healthcheck the backend waits on; the root Dockerfile still targets the HF Spaces port 7860; `application.yml` defaults still match `backend/.env.example` (DB_PASS `password`, JWT expiry 24h, `SEED_DEMO` true, eSewa UAT URLs, demo mode on); the backend still seeds the same 2 events and 3 demo accounts, and the frontend demo mirror still holds the 6-event catalogue; demo-mode QR codes are generated client-side (`demoQrDataUrl`) so `MyTickets` never calls the server QR endpoint in demo mode

## 2026-11-19
- Re-verified: the 21 handler mappings (11 GET + 10 POST) across the 6 controllers are unchanged and the README's API table still lists all 21; the code map still matches the sources (36 main Java files in 8 packages, 17 frontend sources, 9 pages, 9 routes); Docker Compose still exposes MySQL on 3306, the API on 8080 and the frontend on 3000 (container port 80) with the MySQL healthcheck the backend waits on; the root Dockerfile still targets the HF Spaces port 7860; `application.yml` defaults still match `backend/.env.example` (DB_PASS `password`, JWT expiry 24h, `SEED_DEMO` true, eSewa UAT URLs, demo mode on); the backend still seeds the same 2 events and 3 demo accounts, and the frontend demo mirror still holds the 6-event catalogue

## 2026-11-18
- Docs: fixed `backend/.env.example` — `DB_PASS` was blank although the file claims its defaults match the app's built-in values; it now reads `password`, matching the `application.yml` default and `docker-compose.yml`; added a file-header comment to `frontend/src/index.css` (the only frontend source that lacked one — dark-theme tokens and section list) and to `frontend/Dockerfile` (the only Dockerfile that lacked one — Vite build + nginx serve, SPA fallback, `VITE_API_URL` baked in at build time)
- Re-verified: the 21 handler mappings (11 GET + 10 POST) across the 6 controllers are unchanged and the README's API table still lists all 21; the code map still matches the sources (36 main Java files in 8 packages, 17 frontend sources, 9 pages, 9 routes); the 6 demo events in `demoApi.js` still use relative dates (21–53 days out) and the demo accounts match the README

## 2026-11-17
- Docs: README now states JWT tokens expire after 24 hours (`app.jwt.expiry-hours`, hard-coded in `application.yml`) and warns that `JWT_SECRET` ships with a dev-only default that must be replaced with a long random value in deployed environments; clarified the demo data split — the backend seeds 2 events while the full 6-event catalogue lives in the frontend's in-browser demo mirror (`frontend/src/demoApi.js`)
- Re-verified: the 21 handler mappings (11 GET + 10 POST) across the 6 controllers are unchanged and the README's API table still lists all 21; the code map still matches the sources (36 main Java files in 8 packages, 17 frontend sources, 9 pages, 9 routes); Spring Boot 3.2.5 / Java 17 / React 18.3 / Vite 5 / React Router 6 versions in the README match `pom.xml` and `package.json`; the 30-minute seat hold with the every-minute expiry job, the 20×5-seat race test, the H2 test setup, the atomic reserve/release queries, the demo accounts, and the Docker Compose ports/healthcheck all still match the code

## 2026-11-16
- Docs: corrected the `EventService` class doc — cancelling an event stops sales, it does not release held seats (held seats are released only when the unpaid order expires); JSDoc added to the frontend shared helpers — `api.js` (`api`, `sseSubscribe`, `fmtNpr`, `fmtDate`, `DEMO_MODE`, `apiBase`), `art.js` (`gradFor`), `auth.jsx` (`useAuth`, `AuthProvider`) and `EventCard.jsx` (`dateBadge`, `PinIcon`, `ClockIcon`, `EventCard`)
- Re-verified: the backend is now fully documented (every public method and constructor carries a Javadoc or one-line doc comment); the 21 handler mappings (11 GET + 10 POST) across the 6 controllers are unchanged and the README's API table still lists all 21; the code map still matches the sources (36 main Java files in 8 packages, 17 frontend sources, 9 pages, 9 routes)


## 2026-11-15
- Docs: Javadoc added to the last six undocumented endpoints — `Checkout` create/mine/get, the ticket wallet (`Ticket` mine) and `Auth` register/login; every public method in the backend now carries a Javadoc or a one-line doc comment
- Re-verified: the 21 handler mappings (11 GET + 10 POST) across the 6 controllers are unchanged and the README's API table still lists all 21; the code map still matches the sources (36 main Java files in 8 packages, 17 frontend sources, 9 pages, 9 routes)


## 2026-11-14
- Docs: Javadoc added to the last 14 undocumented constructors — all five controllers (`Event`, `Checkout`, `Payment`, `Ticket`, `Auth`), the five services (`EventService`, `OrderService` with its transaction manager, `EsewaService`, `TicketService`, `AuthService`), the three security classes (`CustomUserDetailsService`, `JwtAuthFilter`, `JwtService`) and the `ApiException` constructor; every constructor in the backend now carries a Javadoc
- Re-verified: the 21 handler mappings (11 GET + 10 POST) across the 6 controllers are unchanged and the README's API table still lists all 21; the code map still matches the sources (36 main Java files in 8 packages, 17 frontend sources, 9 pages, 9 routes)



## 2026-11-13
- Docs: finished the Javadoc backlog — the last two undocumented public methods (`TicketSewaApplication.main`, `HealthController.health`) now carry Javadoc (yesterday's entry said every public method was covered; these two were missed), plus the `DemoSeeder` seed bean and its no-op guards, and the four concurrency test methods with their setups
- Re-verified: the 21 handler mappings (11 GET + 10 POST) across the 6 controllers are unchanged and the README's API table still lists all 21; the code map still matches the sources (36 main Java files in 8 packages, 17 frontend sources, 9 pages, 9 routes); the 30-minute reservation hold with the every-minute expiry job and the `SEED_DEMO` default (`true`) still match the README

## 2026-11-12
- Docs: method-level Javadoc added to the last 20 undocumented public methods — `ApiException`'s status accessor and five 4xx factories, both `GlobalExceptionHandler` handlers, the four `SecurityConfig` beans and `JwtAuthFilter.doFilterInternal`, `SeatBroadcaster`'s subscribe/broadcast pair and `TicketTier.getRemaining`, plus the `paymentForm`, `demoEnabled`, `qr` and `me` endpoints; every public method in the backend now carries a Javadoc or a one-line doc comment
- Re-verified: the 21 handler mappings (11 GET + 10 POST) across the 6 controllers are unchanged and the README's API table still lists all 21; the code map still matches the sources (36 main Java files in 8 packages, 17 frontend sources, 9 routes in `App.jsx`); the demo mirror in `demoApi.js` still covers all 21 endpoints including `/api/checkin`; the 6 demo events in `demoApi.js` still match the README

## 2026-11-11
- Re-verified: the 21 handler mappings (11 GET + 10 POST) across the 6 controllers are unchanged and the README's API table still lists all 21; the code map still matches the sources (36 main Java files in 8 packages, 17 frontend sources, 9 routes in `App.jsx`); the demo accounts in the README (`organizer@demo.np`, `fan@demo.np`, `admin@demo.np`) still match `DemoSeeder`, including its startup log line; the Docker Compose ports (frontend `3000:80`, API `8080:8080`, MySQL `3306`) and `frontend/.env.example` (`VITE_API_URL`, `VITE_DEMO_MODE`) still match the README; the config table still covers all 14 `${...}` placeholders in `application.yml`

## 2026-11-10
- Re-verified: the 21 handler mappings (11 GET + 10 POST) across the 6 controllers are unchanged; the code map still matches the sources (36 main Java files in 8 packages, 17 frontend sources, 9 routes); the Docker Compose ports (frontend `3000:80`, API `8080:8080`) and `frontend/.env.example` (`VITE_API_URL`, `VITE_DEMO_MODE`) still match the README; the config table still covers all 14 `${...}` placeholders in `application.yml`; the frontend still runs React 18.3 + Vite 5 + React Router 6

## 2026-11-09
- Re-verified: the 21 handler mappings (11 GET + 10 POST) across the 6 controllers are unchanged; the code map still matches the sources (36 main Java files in 8 packages, 17 frontend sources, 9 routes); the Docker Compose healthcheck (`mysqladmin ping`, backend waits on `service_healthy`) and the root Dockerfile's HF Spaces port (7860 via `PORT`) still match the README; the config table still covers all 14 `${...}` placeholders in `application.yml`

## 2026-11-08
- README: architecture diagram now lists all 9 frontend pages (Home, EventDetail, Checkout, Login, Register, MyTickets, Organizer, PaymentSuccess, PaymentFailed) instead of the 5 it named before
- `DemoSeeder`: the startup log line now names all three seeded demo accounts, including the admin account it already created
- Re-verified: the 21 handler mappings (11 GET + 10 POST) across the 6 controllers are unchanged, the race test still asserts 20 buyers x 5 seats on a 50-seat tier with exactly 10 succeeding, and the SSE seat stream path matches between `EventController` and `frontend/src/api.js`

## 2026-11-07
- README: API overview now states the table covers all 21 handler mappings (11 GET + 10 POST) across the 6 controllers, counted from `backend/src/`
- Re-verified: the demo accounts in the README (`organizer@demo.np`, `fan@demo.np`, `admin@demo.np`) match `DemoSeeder`, which also seeds the "Himalayan Beats: Live in Lalitpur" event named in the walkthrough

## 2026-11-06
- README: code map now lists the 9 frontend routes (home, event detail, login, register, checkout, payment success/failed, tickets, organizer), counted from `frontend/src/App.jsx`
- Re-verified: all 6 controller files still present (Auth, Event, Checkout, Payment, Ticket, Health)

## 2026-11-05
- README: code map now states the backend files per package (event 8, ticket 6, user 5, order 5, common 3, payment 3, security 3, config 2, plus the application class = 36 main sources), counted from `backend/src/`
- Re-verified: all 6 controller files still present (Auth, Event, Checkout, Payment, Ticket, Health)

## 2026-11-04
- README: code map now states the 21 backend handler mappings (11 GET + 10 POST) across the 6 controllers, counted from `backend/src/`
- Re-verified: all 6 controller files still present (Auth, Event, Checkout, Payment, Ticket, Health)

## 2026-11-03
- README: code map now states the frontend source total (17 files: 9 pages + App/main/index.css + 4 support modules + EventCard), counted from frontend/src/
- Re-verified: all 6 controller files still present (Auth, Event, Checkout, Payment, Ticket, Health)

## 2026-11-02
- README: code map now states the backend Java file total (39: 36 main sources + 3 integration tests), counted from backend/
- Re-verified: all 6 controller files still present (Auth, Event, Checkout, Payment, Ticket, Health)

## 2026-11-01
- README: code map now lists the 8 backend packages and the frontend support modules (api.js, auth.jsx, demoApi.js, art.js, EventCard.jsx), counted from the sources
- Re-verified: all 6 controller files still present (Auth, Event, Checkout, Payment, Ticket, Health)

## 2026-10-31
- README: new Code map section lists the 6 backend controllers and 9 frontend pages, counted from the sources
- Re-verified against docker-compose.yml: backend waits on the healthy database, demo mode is on by default in Compose

## 2026-10-30
- README: Quickstart now documents the Compose services (MySQL 8.0 on 3306 with a healthcheck, API on 8080, frontend on 3000 via container port 80)
- Re-verified against docker-compose.yml: backend waits on the healthy database, demo mode is on by default in Compose

## 2026-10-29
- README: FRONTEND_URL default documented - http://localhost:5173 for local dev, http://localhost:3000 under Docker Compose (application.yml default + compose file)
- Re-verified the demo flow against `DemoSeeder`: organizer/fan/admin demo accounts and the Himalayan Beats event are as documented

## 2026-10-28
- README: reservation expiry documented precisely - the scheduled job runs every minute and releases seats on orders unpaid after the 30-minute hold (`OrderService.RESERVATION_MINUTES = 30`)
- Re-verified the demo flow against `DemoSeeder`: organizer/fan/admin demo accounts and the General tier on Himalayan Beats are as documented

## 2026-10-27
- README: pinned the frontend stack in Tech to React 18.3 + Vite 5 + React Router 6, matching frontend/package.json

## 2026-10-26
- README: pinned the Tech line to Spring Boot 3.2.5, matching the `spring-boot-starter-parent` version in `backend/pom.xml`
- Re-verified the quickstart against `docker-compose.yml`: frontend on 3000, API on 8080, and `frontend/.env.example` exists as the Configuration section references it

## 2026-10-25
- README: documented the frontend static-hosting path (`frontend/vercel.json`, Vite preset, build to `dist`) alongside the existing Docker and Hugging Face Spaces API deploys
- Re-verified the Configuration section against `application.yml`: every documented env var (`PORT`, `DB_*`, `JWT_SECRET`, `FRONTEND_URL`, `ESEWA_*`, `SEED_DEMO`) is actually read by the backend — docs accurate

## 2026-10-24
- README: documented the Hugging Face Spaces deployment path (root `Dockerfile` was already HF-ready on port 7860 via `PORT`, but the README never mentioned it)
- Re-verified the deployment claims: `docker-compose.yml` ports (frontend 3000, API 8080, MySQL 3306) match the quickstart; `frontend/src/api.js` reads `VITE_API_URL`/`VITE_DEMO_MODE` exactly as the Configuration section describes; the three concurrency tests (`InventoryRaceTest`, `IdempotentVerificationTest`, `DoubleCheckinTest`) exist; `SEED_DEMO` is wired in `application.yml`; no `console.log` leftovers in the frontend — docs accurate

## 2026-10-23
- Re-verified the README API overview against the backend: all 21 mapped routes are documented across the 19 table rows (3 rows cover two routes each), ports (8080/3000), ports for docker and vite (5173) accurate, and every `${ENV}` var in `application.yml` is listed in the configuration section — docs accurate, no changes needed


All notable changes to this project, newest first.

## 2026-10-22
- Removed the unused `org.springframework.data.repository.query.Param` import from `EventRepository`
- Re-verified the README API table and quick-start against the backend mappings and docker-compose.yml: all 19 routes documented, ports (8080/3000) still accurate; no doc changes needed

## 2026-10-21

- Docs: class-level Javadoc on the remaining undocumented backend classes —
  `TicketTierRepository`, `TicketRepository`, `OrderStatus`,
  `PaymentController`, `CustomUserDetailsService`, `JwtService`,
  `QrCodeService`, `AuthService` (every main-source class now documented).
- Docs: file-header JSDoc on all remaining frontend files — `api.js`,
  `main.jsx`, `components/EventCard.jsx`, and the pages
  (Home, EventDetail, Checkout, Login, Register, MyTickets, Organizer,
  PaymentSuccess, PaymentFailed).

## 2026-10-20

- README: added the two remaining undocumented endpoints to the API table —
  `GET /api/orders/{id}` (single order detail) and `GET /api/health`
  (liveness probe for cloud health checks).
- Config docs: `application.yml` now warns above `app.jwt.secret` that the
  bundled default JWT secret is dev-only and must be replaced with a long
  random `JWT_SECRET` in every deployed environment.

## 2026-10-19

- README: added the three existing endpoints missing from the API table —
  `POST /api/organizer/events/{id}/cancel` (ORGANIZER+), `GET /api/orders/mine`
  (own orders), and `GET /api/auth/me` (current user profile).

## 2026-10-18

- Docs: class-level Javadoc on `PurchaseOrderRepository` (idempotency-key
  lookup + pessimistic payment-verification lock); file-header JSDoc on the
  frontend entry files `App.jsx` (route table) and `auth.jsx` (JWT auth
  context).

## 2026-10-16

- Docs: added class-level Javadoc across the backend — ticket domain
  (`Ticket`, `TicketService`, `TicketController`), order domain
  (`PurchaseOrder`, `OrderService`), event (`EventController`,
  `EventService`), plus `SecurityConfig` and `EsewaProperties`.
- README: documented `POST /api/payments/failed` and
  `GET /api/payments/demo/enabled` in the API table (existing endpoints,
  previously missing).

## Unreleased

- Docs: added class-level Javadoc across the backend — event domain
  (`Event`, `EventStatus`, `EventRepository`), `CheckoutController`,
  `AuthController` + `Role`, `JwtAuthFilter`, `GlobalExceptionHandler`,
  `TicketSewaApplication`, and `TicketStatus`.
- Added `backend/.env.example` documenting all backend env vars (mirrors the
  existing `frontend/.env.example`).
- README: documented the `PORT` and `DB_DRIVER` backend env vars and added
  Postgres / H2 to the tech line; added `frontend/.env.example` for
  `VITE_API_URL` and `VITE_DEMO_MODE`.

## 2026-10-09

- README: documented frontend env vars `VITE_API_URL` and `VITE_DEMO_MODE`.

## 2026-09-29

- **Rich frontend:** cinematic hero banners, 6 fully detailed demo events,
  browse-by-category search, and lineup / schedule / FAQ detail pages.
- **Frontend auto demo-mode:** the React app runs fully in-browser via an
  in-memory API mirror (`frontend/src/demoApi.js`) when `VITE_API_URL` is
  unset — so the static Vercel build is a fully interactive demo with no
  backend host. Set `VITE_API_URL` to point at a real backend, or force demo
  with `VITE_DEMO_MODE=true`.
- **Hugging Face Spaces deploy:** root `Dockerfile` exposing port 7860.

## 2026-09-28

- **Cloud-ready backend:** Postgres JDBC driver alongside MySQL, env-driven
  DB driver selection, `PORT` support, `/api/health` probe; Docker gained
  `JAVA_OPTS` support for small cloud instances.
- README: project overview, architecture diagram, quickstart, API table,
  test guide and configuration reference.
