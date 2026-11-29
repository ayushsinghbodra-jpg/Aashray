# Engineering decisions

## Reservation and listing changes

Keep the unique home/night index and MongoDB transactions. Reservation and block writes still touch the home inside their transaction so they conflict with simultaneous publication changes. A separate inventory revision prevents booking activity from invalidating a host's open gallery form.

## Gallery representation

Store an ordered array on the home. Each image has a stable ID, URL, provider asset ID where known, and caption. The first image is the cover. Mirror its references into the v1 photo field for compatible readers. A pre-gallery writer must remain offline during cutover. Reverting to that writer requires disabling writes and reconciling changes.

Use a bounded gallery of twelve images, with one upload per form submission, preserving the existing memory, request size and proxy limits. Existing clients' single-photo submissions replace the cover. Hosts using the new form can append an image, replace the cover, edit captions, order images or remove selected ones. A published home must keep at least one photo.

Provider cleanup is durable. Stage new uploads for cleanup before the provider call, then remove the staging job and enqueue removed assets in the same transaction as the edit. Never infer a deletable cloud ID from a legacy URL.

### P1 Atlas cutover

Initialize the empty Atlas database using the release migrations. At cutover the local database held no accounts, listings or bookings. Leave its five session records local. Keep the Atlas logical restore drill separate from managed snapshot acceptance because only the latter exercises the provider backup policy.

### P2 discovery and receipt compatibility

Store only approximate GeoJSON neighbourhood coordinates in longitude/latitude order. Leave legacy locations unpinned until the host supplies a point. Use a 2dsphere index for distance queries. Flexible dates test contiguous candidate nights against the same occupancy records used by checkout. Search can become stale, so confirmation still writes under the unique home/night constraint.

Count infants toward occupancy and track pets separately. A weekly discount begins at seven nights, monthly at 28. The monthly setting replaces the weekly one when set. Fees apply once per stay. Round discounts and configured tax to paise and persist their values alongside the booking total. Display older receipts from their original snapshot without reconstructing missing lines.

### P3 payment collection and amendments

Use hosted Razorpay test links identified by the booking ID. A webhook or a reconciled captured payment must match the expected INR amount. Provider operations run outside MongoDB transactions. Refund work is stored transactionally with the reason for repayment and uses a stable provider request key. Late payments cannot reclaim released dates.

For a paid amendment, retain the original booking and reserve only additional nights while awaiting payment of the full replacement total. Transfer the overlap and queue the original refund together when capture succeeds. This can temporarily tie up the cost of both reservations; the quote page discloses this before confirmation. Simulate payouts in the booking ledger after checkout. Each of the three cancellation policies allows a full refund before its disclosed local-date cutoff.


### Guest and host redesign

Keep Express, EJS and progressive enhancement so a reservation still uses the same CSRF-protected server form and transactional entry point. Instrument Serif and DM Sans are self-hosted with their bundled licenses. The catalogue hero uses Pexels exterior photograph 106399. The interface uses shared semantic colour tokens. A native modal supplies focus containment. The offline worker provides recovery instructions and never caches an account document or replays a submission.

A ten-minute inventory hold starts on instant checkout or host acceptance. Razorpay's hosted link can outlive the hold. The capture transaction checks the Aashray deadline and frozen INR amount, and schedules repayment of a late charge. Every retry uses its original booking reference. Promo discounts apply to the nightly subtotal after length-of-stay discounts. Gift balance applies after fees and tax. Wallet debits, nightly inventory and booking creation commit together. Releasing a booking restores its gift balance once.

Keep financial and reservation work in the MongoDB outbox. A worker leases each job, retries with backoff and records terminal failure after sixteen unsuccessful deliveries. An operator can retry the same record with an audited reason. Grafana or Redis are optional infrastructure choices; no cache is authoritative for prices or availability. A useful availability SLO needs a time window, an eligible request population and a success threshold. Test-run timings are measurements of local fixtures.

An imported calendar replaces only previous import blocks within its supported horizon. A co-host can read a limited arrival schedule. Listing ownership is still required to edit, price, archive and publish. The current wizard stores unsent text in the browser tab. File inputs must be selected again after a reload.

Only participants in a completed stay can review. Reviews reveal together or at midnight in the listing's timezone after the review window. Use a transaction for visibility and rating aggregation. Public inquiry conversations are readable only by their two participants. Verification demos confer no identity badge. Browser gift cards and host payouts simulate value. A guest receives no promise of compensation beyond the cancellation and refund behaviour actually implemented.

Operators are configured by account ID in `STAYS_ADMIN_IDS`. Store secrets in the deployment secret store. TOTP enrollment uses authenticated encryption derived from the session secret; plan re-enrollment or recovery when rotating it. Device access is revoked by increasing the account version. Account closure removes login identifiers, private lists and public profile fields. Receipts, past messages and support history are retained as described in the UI.

Browser tests take full-page screenshots and compare downsampled colour grids at three widths. This detects large layout changes and tolerates dynamic references and differences in font rasterisation. Inspect individual screenshots for typography and pixel-level defects. Generate new grids only after reviewing an intentional UI change with `STAYS_UPDATE_VISUALS=1`. CI keeps the full-resolution PNGs as artifacts.

### Launch-readiness polish

The brand uses deep coral (#A33148) with a lighter dark-mode accent. Errors have a warning glyph, a dark text treatment and a thick leading border. Reservation badges include a symbol and text. Occupied nights share the booked/held treatment while host and imported blocks use the blocked treatment. A quote with dates shows the trip total and cancellation cutoff.

The filter drawer counts listings through the same MongoDB search pipeline as the results, before pagination. An aborted or failed preview leaves the search form usable. The checkout timer measures elapsed time from the server-rendered deadline. The transaction still decides whether a capture can claim the nights.

“Standout host” uses Aashray criteria. In the last 365 days the host needs at least ten completed stays and five published guest reviews averaging at least 4.8 across their category ratings. Hidden reviews and cancelled stays contribute nothing. An any-month flexible search spans the next 365 days. Weekly and monthly discounts retain their existing seven- and 28-night thresholds.

### Site-wide red theme and motion

White surfaces, blush secondary panels and crimson actions carry through the shared layouts, map controls and offline fallback across system colour preferences. House photography keeps its original colours. Six editorial trip ideas expand and link to city searches. They are labeled AI-generated and stay separate from listing inventory. Page transitions, card entrances, gallery navigation and control feedback respect the device’s reduced-motion setting.
