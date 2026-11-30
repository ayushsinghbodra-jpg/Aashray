# Aashray delivery roadmap

The reservation-only baseline is commit `90549ce`. Ownership, one occupied record per home/night, immutable receipts and retry-safe cancellation are release gates in every phase.

| Phase | Scope | Status |
|---|---|---|
| P1 | Ordered migration, galleries, real provider verification, Atlas, HTTPS, backups and alert delivery | In progress |
| P2 | Discovery, geo search, listing detail and itemized quotes | Implemented locally; review data and production acceptance pending |
| P3 | Payment holds, state transitions, refunds, amendments and payout ledger | Implemented and tested locally; provider acceptance pending |
| P4 | Requests, reviews, messaging and notifications | Tested locally for booking requests, blind reviews and member-only conversations. Real-time delivery uses short SSE responses. |
| P5 | Host calendar pricing, analytics, iCal and delegated capabilities | Tested for pricing precedence, calendar parsing, host workflow and read-only co-host delegation. Import is manual. |
| P6 | Identity, trust operations, web admin and privacy workflows | Operator console, TOTP, export and account closure implemented. Identity verification stubbed. |
| P7 | SLOs, queues, delivery automation, performance, accessibility and languages | Local restore, load, responsive journeys and axe checks run. Public deployment, delivered alerts and full localization pending. |

Each phase requires a migration preview, feature and failure tests, operational documentation, a verification summary and explicit approval for the next phase.

### P1 verification record

- **Implemented+tested** — ordered, rerunnable v1-to-v2 migration; gallery upload, append, cover replacement, captions, ordering, removal, lightbox and archive cleanup. Chromium exercised the guest viewer and rejected a cross-host multipart edit. A concurrent booking and editorial change both committed; stale gallery edits conflicted. The recorded full suite passed 35 tests.
- **Implemented+tested** — real Cloudinary uploads, CDN fetches, gallery replacement and deletion through the controller and worker in a disposable database.
- **Implemented+tested** — Node 22 release image, local container restart and restore, guest inventory integrity, and restored gallery order and cover. The restore drill recovered 206 fixture documents.
- **Implemented** — Resend accepted a synthetic delivery check through its real API. Resend rejected the designated inbox with HTTP 403 because the test sender is restricted to the Resend account owner. Resend accepted a delivery test to the account owner (HTTP 200). The send-only key could not read the delivery event (HTTP 401). The recipient confirmed receipt of the Aashray delivery test in Gmail. Opening a signup verification link remains unverified. Sending to other recipients still requires a verified sender domain and updated MAIL_FROM.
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

The default checkout still confirms a reservation without a payment provider. The optional Razorpay test path sets a 10-minute inventory hold, redirects the guest to a hosted payment link, verifies a raw-body webhook and reconciles the provider reference through scheduled jobs. The worker refunds a captured payment that arrives after expiry. Payouts are simulated ledger entries after a paid stay completes.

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


## Guest and host release acceptance

| Area | Status | What the demo exercises |
|---|---|---|
| Design system and discovery | Tested | White and crimson tokens, reduced-motion preferences, self-hosted typography, location and flexible dates, category rail, map pins, pricing histogram, gallery, compare up to three listings and real dated totals. The lowest-total badge compares results on the current page. |
| Guest checkout and trips | Tested with a merchant fixture | Host acceptance moves a request into checkout. The hosted link redirects, a signed capture confirms the reservation, a duplicate is harmless, cancellation queues the refund, and settlement updates the guest trip. Calendar and PDF downloads require booking ownership. |
| Host operations | Tested on Chromium and MongoDB | Publish, caption/reorder photos, guided editing, local draft, blocks, pricing and co-host access. Earnings are a simulated payout ledger. Calendar import accepts expanded all-day events supplied by the host. |
| Community and integrity | Tested locally | Member-only messages, saved reply, named and revocable shared wishlists, review eligibility and blind reveal, reminders and price watches. Published categories contribute to the listing rating once. |
| Accounts and operations | Implemented | Public profile, preferences, account export and closure, TOTP with recovery codes, report lookup, audited suspension/refund operations, and retry of failed jobs. Access requires a verified account on the operator allowlist. |
| Extras | Mixed | An experience or service is a host-published advertisement. Gifts and payouts use test ledgers. Hindi and Telugu cover navigation and core search labels. Season tips are host-authored. |
| Release | Local evidence | Chromium at 375, 768 and 1280 px. CI records screenshots, checks a coarse colour-layout baseline and runs axe on captured pages. Lighthouse measures the local public catalogue. |

### Demo

1. Visit `/homes` while signed out. Press slash to focus location, choose a town and dates, open filters, and inspect the map. Open a listing to see its trip total.
2. With a verified guest account, create a named wishlist, add a home, open its sharing link in a private window, then revoke access. Ask the host a question and read the reply in Inbox.
3. With a verified host, open the listing wizard, reorder two photos, publish and block dates. Open Pricing calendar to set a weekend rate. A co-host can see arrivals at `/team`.
4. Book in reservation-only mode, open the receipt and calendar download, and cancel. The automated merchant journey also requests host approval, pays, receives duplicate signed events and settles a refund.
5. In Settings, export the account data, set up an authenticator and keep its recovery codes privately. Use a disposable fixture account to demonstrate closure. At `/admin`, a verified operator can inspect reports and audit history.

### Outstanding acceptance

Public HTTPS deployment and an external alert acknowledgement need a deployment target and receiver. Actual Razorpay test settlement needs a configured merchant and merchant webhook. Verify device keyboards and assistive technologies on real devices. Full-application translation, provider-backed identity verification, recurring remote iCal synchronization, and review of commercial GST invoices are open. The application currently issues reservation receipts. See the decisions log for scope and evidence limits.

### Interview questions for P4

1. What can the guest see after submitting a review before the host responds?
2. What makes two attempts to reveal a review count its rating only once?
3. Which database records give a requested stay exclusivity during host approval?
4. How does a reconnecting inbox establish that the viewer still belongs to the conversation?
5. When is the check-in reminder removed if the stay was cancelled?

### Interview questions for P5

1. Which price wins when a seasonal rule overlaps a weekend?
2. How does a stale host edit leave a newer price intact?
3. Why is an iCalendar checkout date exclusive?
4. What does the occupancy denominator include?
5. Which actions can a co-host perform after the owner grants schedule access?

### Interview questions for P6

1. How does a one-time recovery code resist concurrent reuse?
2. What prevents access to a revoked shared wishlist?
3. Which financial records survive an account closure and why?
4. How does the web operator prove permission to override a refund?
5. What changes after the session version increments?

### Interview questions for P7

1. What happens if the worker crashes after sending an email but before deleting the outbox job?
2. How does a failed job keep its original idempotency key when an operator retries it?
3. What does a Lighthouse CLS score measure and what user journey did we measure?
4. What might escape the screenshot colour-grid check or an automated accessibility audit?
5. Which measurements would demonstrate the recovery time and recovery point objectives during a real outage?

### Local verification, 29 November 2026

The public catalogue returned HTTP 200 on the local replica-set service at port 3000 and the Atlas-backed service at port 3100. A local mobile Lighthouse navigation of the public catalogue scored 92 performance, 100 accessibility, 100 best practices and 100 SEO. Its largest contentful paint was 3.31 seconds and cumulative layout shift was 0.0026. These are single-run lab results for this page.

The local k6 catalogue scenario sent 100 requests with five virtual users. All HTML checks passed with zero HTTP failures and p95 request duration of 30.41 ms. The separate container smoke drill restored 212 documents and reported zero inventory errors. Production recovery and public payment delivery still require deployment-specific evidence.

A keyboard-only walkthrough at 375 px in Chromium reached the skip link, focused location with slash, opened the filter dialog with Enter, and returned focus to its trigger with Escape. The browser journey also closes the photo viewer with Escape and confirms a reservation with Enter. Physical mobile devices and screen readers still need a walkthrough.

The combined suite passed 55 tests with zero failures and zero skips. The responsive suite checked 29 screens or states at each of three widths, producing 87 full-page screenshots. The comparison checks run against stored baselines without regenerating them in CI. The journeys cover a 500 response, a 404 response, offline navigation, host approval, a repeated signed test webhook, a refund, recovery code use, and closure of a disposable account. The hosted merchant page and external map tiles are fixtures in the browser suite.

### Launch-readiness verification

The six previously local commits were pushed to GitHub and their GitHub Actions run passed. The Render staging Blueprint passes the published Render schema. Provisioning awaits a linked Render workspace and the rotated staging Atlas URI. Public email verification, password reset and gallery acceptance are pending.

A local real-provider check passed Cloudinary gallery create, append, replace, CDN read and cleanup. Alertmanager sent one local delivery drill to the designated operator via Resend SMTP with zero delivery errors. The available provider key is send-only; mailbox receipt and public staging alerts remain unverified.

The coral redesign includes filter counts, booking status labels and countdowns, distinct calendar states, a host Today panel, and profile recognition based on completed stays. Screenshot fixtures use simulated payments. The ordinary deployment uses reservation-only checkout.

The site-wide white and crimson theme includes natural-colour photography, six expandable trip ideas and reduced-motion support. Browser coverage includes search, guest, host, operator and offline screens at 375, 768 and 1280 pixels.

### Reservation and QR demonstration

The six fictional homes support signed quotes, confirmed reservations and cancellation. A demo reservation skips the gateway even on a test-payment server. Its confirmation panel can display an operator-supplied PNG. Scanning the image has no effect on payment status.

A separate Razorpay sandbox run authenticated, opened hosted checkout, captured INR 100 and confirmed the booking through the signed webhook. Cancellation released the night. The refund API returned HTTP 400 and the last provider check showed zero refunded. End-to-end provider refund acceptance remains open.
