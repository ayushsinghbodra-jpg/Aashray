# ReservationErrors (page)
A `POST /book` returned HTTP 500: a guest tried to reserve and the server failed.

1. Find the request: search logs for `"event":"request_error"` with the same minute; each carries `requestId`. The same id is the `X-Request-Id` response header and the Sentry tag `request_id`.
2. Common causes: MongoDB primary election or transaction timeout (retry works), a deploy in progress, or a validation edge case in `lib/reservations.js`.
3. Check integrity before anything else: `node scripts/check-inventory.js` (against the production database, read-only). It must report zero errors: every confirmed booking owns exactly its nights.
4. If a guest got an error page but the booking exists, nothing is needed. If neither a booking nor nights exist, ask the guest to retry; the request key makes retries safe (no double booking).
5. Repeated errors for one listing: suspend it from `/admin` (action "Suspend listing") with a reason, then investigate.
