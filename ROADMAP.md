# Stays delivery roadmap

The reservation-only baseline is commit `90549ce`. Ownership, one occupied record per home/night, immutable receipts and retry-safe cancellation are release gates in every phase.

| Phase | Scope | Status |
|---|---|---|
| P1 | Ordered migration, galleries, real provider verification, Atlas, HTTPS, backups and alert delivery | In progress |
| P2 | Discovery, geo search, listing detail and itemized quotes | Not done |
| P3 | Payment holds, state transitions, refunds, amendments and payout ledger | Not done |
| P4 | Requests, reviews, messaging and notifications | Not done |
| P5 | Host calendar pricing, analytics, iCal and delegated capabilities | Not done |
| P6 | Identity, trust operations, web admin and privacy workflows | Not done |
| P7 | SLOs, queues, delivery automation, performance, accessibility and languages | Not done |

Each phase requires a migration preview, feature and failure tests, operational documentation, a verification summary and explicit approval for the next phase.

### P1 verification record

- **Implemented+tested** — ordered, rerunnable v1-to-v2 migration; gallery upload, append, cover replacement, captions, ordering, removal, lightbox and archive cleanup. Chromium exercised the guest viewer and rejected a cross-host multipart edit. A concurrent booking and editorial change both committed; stale gallery edits conflicted. The recorded full suite passed 35 tests.
- **Implemented+tested** — real Cloudinary uploads, CDN fetches, gallery replacement and deletion through the controller and worker in a disposable database.
- **Implemented+tested** — Node 22 release image, local container restart and restore, guest inventory integrity, and restored gallery order and cover. The restore drill recovered 206 fixture documents.
- **Implemented** — Resend accepted a synthetic delivery check through its real API. Real inbox receipt and a verification link opened from that inbox remain unverified.
- **Implemented** — release Compose, Caddy TLS, Prometheus scrape and alert rules, Alertmanager webhook configuration. Public HTTPS, external operator notification and live Atlas restore need target-specific evidence.
- **Not done** — migration of the specified Atlas account, public promotion, verification of production backup schedule and recovery objectives. P2 awaits P1 acceptance and approval.

Release `b36b4d0` was deployed locally on port 3100 after a pre-migration backup and clean preview. The prior port-3000 writer was retired. A separate release-stack drill verified HTTPS against Caddy's local CA, authenticated Prometheus scraping, all four alert rules, and delivery of both firing and resolved notifications to an isolated webhook receiver. The final image restart/load smoke returned p95 15.8 ms across 100 local catalogue requests with five clients. These measurements describe the test environment. Human alert receipt, public certificate/DNS and provider-side production backup remain open.
