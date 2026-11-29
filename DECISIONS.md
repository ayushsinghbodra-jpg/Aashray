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
