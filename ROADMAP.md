# Stays delivery roadmap

The reservation-only baseline is commit `90549ce`. Ownership, one occupied record per home/night, immutable receipts and retry-safe cancellation are release gates in every phase.

| Phase | Scope | Status |
|---|---|---|
| P1 | Ordered migration, galleries, real provider verification, Atlas, HTTPS, backups and alert delivery | In progress |
| P2 | Discovery, geo search, listing detail and itemized quotes | Implemented locally; review data and production acceptance pending |
| P3 | Payment holds, state transitions, refunds, amendments and payout ledger | Implemented and tested locally; provider acceptance pending |
| P4 | Requests, reviews, messaging and notifications | Not done |
| P5 | Host calendar pricing, analytics, iCal and delegated capabilities | Not done |
| P6 | Identity, trust operations, web admin and privacy workflows | Not done |
| P7 | SLOs, queues, delivery automation, performance, accessibility and languages | Not done |

Each phase requires a migration preview, feature and failure tests, operational documentation, a verification summary and explicit approval for the next phase.

### P1 verification record

- **Implemented+tested** — ordered, rerunnable v1-to-v2 migration; gallery upload, append, cover replacement, captions, ordering, removal, lightbox and archive cleanup. Chromium exercised the guest viewer and rejected a cross-host multipart edit. A concurrent booking and editorial change both committed; stale gallery edits conflicted. The recorded full suite passed 35 tests.
- **Implemented+tested** — real Cloudinary uploads, CDN fetches, gallery replacement and deletion through the controller and worker in a disposable database.
- **Implemented+tested** — Node 22 release image, local container restart and restore, guest inventory integrity, and restored gallery order and cover. The restore drill recovered 206 fixture documents.
- **Implemented** — Resend accepted a synthetic delivery check through its real API. Resend rejected the designated inbox with HTTP 403 because the test sender is restricted to the Resend account owner. Resend accepted a delivery test to the account owner (HTTP 200). The send-only key could not read the delivery event (HTTP 401). The recipient confirmed receipt of the Stays delivery test in Gmail. Opening a signup verification link remains unverified. Sending to other recipients still requires a verified sender domain and updated MAIL_FROM.
- **Implemented** — release Compose, Caddy TLS, Prometheus scrape and alert rules, Alertmanager webhook configuration. Public HTTPS, external operator notification and an Atlas-managed snapshot restore still need target-specific evidence.
- **Implemented+tested** — migrated the empty Atlas `stays` database after a clean preview. The local port-3100 service connected to Atlas, passed readiness, and served the catalogue with HTTP 200. A logical dump from Atlas restored ten collections and both migration markers into an isolated local database. The inventory verifier passed with zero bookings.
- **Not done** — public promotion, verification of the production backup schedule and recovery objectives. The operator authorized continuing development while public launch evidence remains open.

Release `b36b4d0` was deployed locally on port 3100 after a pre-migration backup and clean preview. The prior port-3000 writer was retired. A separate release-stack drill verified HTTPS against Caddy's local CA, authenticated Prometheus scraping, all four alert rules, and delivery of both firing and resolved notifications to an isolated webhook receiver. The final image restart/load smoke returned p95 15.8 ms across 100 local catalogue requests with five clients. These measurements describe the test environment. Human alert receipt, public certificate/DNS and provider-side production backup remain open.

### P2 discovery and pricing

- Implemented and tested in Chromium and a Mongo replica set: searchable published towns, URL-backed filters, approximate price pins on a Leaflet map, bounds queries, distance sorting, flexible weekends, linked stay dates, booking and cancellation. Existing listings can stay published without coordinates. The map shows the current results page.
- Implemented: capacity by guest composition, pet limits, property type, room counts, language, amenities, categories, recent views, monthly availability, share link, neighbourhood, safety and house rules. Trending counts recent confirmed bookings. Rating filters depend on real review data in P4. No ratings are seeded.
- Implemented and tested: integer-paise quotes, one-time fees, weekly/monthly discounts, configurable GST, persisted receipt lines, stale-quote rejection and concurrent retry. A single configured tax rate is suitable for testing; commercial GST treatment remains an operator decision.
- Migration: preview then apply the existing migration command. Version `listing-discovery-v3` creates the 2dsphere and price indexes. It leaves historical receipts and legacy listings intact.
- Open checks: external map tile availability at deployment scale, screen-reader traversal on real devices and commercial tax configuration.

Interview questions for P2:

1. How does a 2dsphere index distinguish nearby stays from ones merely sharing a city name?
2. Why can a home appear available during search and still lose a booking race?
3. Why round coordinates before storing the public map point?
4. How does an idempotent retry retain the original total after a host changes a fee?
5. How does a flexible weekend search exclude two nights separated by an occupied night?

### P3 payments and the reservation lifecycle

The default checkout still confirms a reservation without a payment provider. The optional Razorpay test path sets a 30-minute hold, redirects the guest to a hosted payment link, verifies a raw-body webhook and reconciles the provider reference through scheduled jobs. The worker refunds a captured payment that arrives after expiry. Payouts are simulated ledger entries after a paid stay completes.

- **Implemented+tested locally** — overlapping holds, unique winner, concurrent checkout replay, duplicate captures, expiry against capture, retries after lost refund responses, refund deduplication, paid and reservation-only amendments, owner-only host transitions, immutable original receipts, authenticated PDF receipt and simulated payout.
- **Implemented** — configurable full-refund deadlines (flexible, moderate, strict), signed provider notification route and hosted test link creation. Provider acceptance requires an isolated public HTTPS endpoint, a test merchant key and webhook secret. Commercial tax invoice issuance, real bank transfers and live charges are outside this test rollout.
- **Not done** — a completed round trip through the actual Razorpay sandbox. Signed dispute handling is implemented with local event fixtures; dispute arrival, resolution, payout holds and inventory preservation require provider acceptance. Public launch and on-call checks from P1 remain open.

Interview questions for P3:

1. Which unique keys prevent duplicate occupancy, payments and refunds?
2. What happens when the provider captures a payment after the hold expires?
3. Why does a lost refund response require retrying with the same provider key?
4. Which nights does an unpaid amendment hold while the original reservation remains confirmed?
5. How does the restore drill distinguish a refundable late payment from a confirmed reservation?

P2 was migrated and served on the local Atlas-backed deployment. The P2 suite passed 41 tests. Its Docker smoke run restored 207 documents and measured p95 20.6 ms over 100 local catalogue requests. The real test inbox recipient confirmed delivery; the corresponding Atlas account verification timestamp was absent on inspection.

The P3 suite passed 46 tests, including the Chromium journey, provider-response loss, duplicate notifications, hold expiry, disputed payouts, and paid amendments. The Docker recovery fixture includes a late payment with its durable pending refund job. No real Razorpay test merchant credentials were available.
