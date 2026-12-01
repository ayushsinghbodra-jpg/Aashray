# Aashray
A server-rendered vacation rental application. Hosts publish individual homes, set capacity and block nights. Guests can search by town, dates and party size, review an INR quote, reserve a home and cancel before local check-in. Reservation-only mode arranges payment with the host. Optional Razorpay test checkout adds timed holds and provider reconciliation. Each receipt retains the agreed listing details, total and cancellation policy.

## Status

Honest summary of what exists. **Verified** means a test or command run proved it in this repository; **Stubbed** means the interface exists but no real provider is behind it; **Needs you** means only an account owner can do it. Test counts are for `npm test` (unit); integration tests need a replica set, Python Playwright and Chromium and run in CI.

| Area | State | Notes |
|---|---|---|
| Reservations, inventory, receipts, cancellation | Verified | Unique home/night index, transactions, idempotent retries |
| Search, filters, map, ranking (`sort=best`) | Verified | Indexes checked with `explain()`; ranking parity tested against MongoDB; the catalogue query lives in `lib/catalog-query.js` behind a golden test |
| Security basics (CSRF, CSP, rate limits, injection guard, IDOR scoping) | Verified | Unit tests plus a two-user end-to-end access test against the real routes and a real replica set. ZAP baseline workflow exists but has never run |
| Payments | Stubbed | `PAYMENT_MODE=reservation` (default) collects nothing; Razorpay test adapter is dormant and its refund path never completed in the sandbox |
| Payouts, refunds, wallet, gift cards | Stubbed | Internal ledger only. UI says "Demo mode: no real money moves" |
| GST invoice PDF, per-state/slab GST config | Verified (format) / Needs you (rates) | Invoice is labelled demo. Rates are your tax adviser's decision |
| Multi-currency | Verified (display only) | Approximate conversion shown; settlement and receipts stay INR |
| Identity verification | Stubbed | Manual operator approval. No DigiLocker/Digio adapter |
| Risk scoring, moderation, reports, disputes, damage claims | Verified (rules) | Opt-in device and country signals, cancellation, prior-rejection and amount-outlier rules. Needs a human to work the admin queues. Decisions are records only, no money moves |
| WebSocket chat, typing, read receipts, image attachments | Verified | End-to-end test with real sessions and sockets. Falls back to SSE. Chat images are re-encoded, moderated and member-only |
| Web Push | Verified (logic) / Needs you (keys) | Off until VAPID keys are set. Not tested on a physical phone |
| iCal export and scheduled import | Verified (logic) | Public https URLs only; DNS-rebinding window noted in HUMAN_TODO |
| Localization | Partial | Hindi/Telugu for navigation, footer and new trust/push labels; machine-written, needs native review. Most page copy is English-only |
| Cluster, optional Redis, caching, asset caching | Verified | Redis, fan-out and rate limits tested against a real Redis; load results in `docs/load-results.md` |
| Search backend | Mongo (default) / Meilisearch (mock-tested only) | The adapter, sync worker and fallbacks are unit-tested against a mocked HTTP service and have **never run against a live Meilisearch**. OpenSearch not built |
| Image moderation | Hook only | `IMAGE_MODERATION=none\|heuristic\|webhook`. Hash blocklist works; no hosted classifier is bundled |
| Host tools: bulk pricing, earnings CSV, payout destination | Verified | Bank details are AES-256-GCM encrypted (tested). Payouts remain simulated: nothing is transferred |
| Help center, support tickets with response tracking | Verified | Staff reply flow tested end to end. Needs a person to answer within the target (`STAYS_SUPPORT_SLA_HOURS`) |
| PWA install | Verified (manifest, icons, offline page) | Install prompt only appears where the browser offers one; not tested on a physical phone |
| Reliability tests | Verified locally | 30-user booking race (exactly one winner), database-pause chaos test, 50-user load test. 500+ users and Redis-kill not run |
| Lint and type checks | Verified | ESLint clean. TypeScript check is a ratchet: 42 existing errors are allowed, new ones fail CI |
| Structured logs, Sentry, alert channels, runbooks | Verified (config) | Alertmanager config validated with `amtool`; Sentry and alert delivery never exercised against real accounts |
| Post-deploy smoke test | Verified locally | Passed end to end (signup to booking and cancel) against a disposable local stack; never run against a public URL |
| Public deployment, HTTPS, domain, email sender domain | Needs you | See `docs/HUMAN_TODO.md` |
| Real payments, KYC, payouts, legal review | Needs you | Out of scope for this repository |

Not a competitor to a large marketplace: supply, trust data and ranking quality come from users. See `docs/HUMAN_TODO.md`, `docs/load-results.md` and `docs/runbooks/`.

## Local start

Use Node 22, npm, ImageMagick with the `convert` command, and a MongoDB replica set. Run these commands from the repository root.

```bash
docker compose up -d --wait mongo
npm ci --prefix AirBnb/backend
npm ci --prefix AirBnb/frontend
npm run build --prefix AirBnb/frontend
cd AirBnb/backend
cp ../.env.example .env
```

Set a random session secret of at least 32 characters, a Cloudinary account, a Resend API key and verified sender in the local environment file. Set the public origin to the exact browser origin. The example connects to the development replica set on loopback. Keep the development database private. Use separate accounts, an authenticated managed replica set and HTTPS for production.

```bash
npm run migrate
npm run migrate -- --apply
npm start
```

Open `http://localhost:3000`. Sign up, follow the email verification link and create a listing or search for dates. A host can also reserve another host's listing. Signup, login, recovery and verification are under `/auth`. Account support is at `/account`. The host dashboard is at `/host/host-home-list`. Both days and rates are interpreted in the listing's time zone and currency.

## Existing installations

Stop old writers and back up the database before applying the migration. Run the dry run first. Legacy homes without reviewed ownership are archived. Existing bookings require an explicit receipt review. Resolve every overlapping confirmed stay with the affected people before rollout. No migration can reconstruct a past quote from today's price. The migration performs no writes if the preflight reports a conflict. It can resume completed booking transactions after interruption. Start a single migration process with writes offline.

For an existing installation, pass `--manifest=/private/review.json` to the dry run and apply commands. The manifest maps original MongoDB IDs to decisions. Keep the reviewed file outside source control.

```json
{
  "homes": {
    "<listing-id>": {"hostId":"<verified-host-id>","currency":"INR","nightlyMinor":300000,"capacity":2,"timezone":"Asia/Kolkata"}
  },
  "bookings": {
    "<booking-id>": {"houseName":"Original listing name","location":"Original location","currency":"INR","nightlyMinor":300000,"totalMinor":600000,"cancelBeforeDay":"2090-01-01","policy":"Original agreed cancellation terms"}
  }
}
```

Reviewed homes become drafts. Verify photos and publish from each owner's dashboard. Existing accounts can request verification under Account. Existing sessions are replaced at the next login. The migration creates the inventory uniqueness constraint and records the schema version. Run `node scripts/check-inventory.js` against the isolated restored database and again during the offline cutover.

## Verification

Run `npm test` from the backend for quote/date, view, image and permission checks. The integration suite requires a disposable replica set, Python Playwright and Chromium. It generates unique test database names and removes only those databases.

```bash
python3 -m pip install playwright==1.55.0
python3 -m playwright install chromium
TEST_MONGODB_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0' npm run test:integration
```

CI builds the CSS, runs unit and replica-set tests, drives a mobile-size Chromium guest/host journey, builds the container and performs a restart and restore smoke test. Browser tests use an isolated test inbox and a Cloudinary adapter. Verify actual email delivery and upload against staging provider accounts before promoting a release. Dependency scanning requires registry access.

## Release and operations

See [the operations guide](ops/README.md) for staging, promotion, alerts, support, backups and rollback. The repository does not contain production credentials or an assigned deployment target.


## P1 gallery and release checks

The listing editor supports up to twelve photos. Add one at a time, set captions, assign distinct positions, and save. Position one is the public cover. The guest viewer supports Previous, Next, arrow keys and Escape. Hosts can replace an image or remove it while editing. Published listings keep at least one image.

Run the migration preview before release. With writers stopped and a verified backup, apply it even when the database already has the v1 booking marker. The ordered `listing-gallery-v2` migration copies the existing cover without moving or re-uploading its asset. It resumes any remaining listings after interruption. The new release requires the v2 marker. See [delivery status](ROADMAP.md), [decisions](DECISIONS.md) and [operations](ops/README.md).


The guest catalogue is at `/homes`. Host pricing is available from the dashboard, and authenticated guests can open `/wishlists`, `/inbox`, `/notifications`, and `/settings`. The component reference is at `/design-system`. See [ROADMAP.md](ROADMAP.md) for the demo and phase acceptance, and [DECISIONS.md](DECISIONS.md) for state, privacy and payment decisions.

### Demo catalogue

From `AirBnb/backend`, run `node scripts/seed-demo.js` with the intended replica-set database configured in `MONGODB_URI`. This creates six fictional host accounts and six published demo homes with generated illustrations. Re-running the seed preserves existing edits. Guests can quote, confirm and cancel demo reservations. Demo homes never start a gateway payment. The demo checkout and confirmation show Honey the Chihuahua with a testing-only notice.

The built-in image generator supplied the [six demo photos](AirBnb/frontend/public/design/demo). The prompts requested natural-light exterior photographs of a Goan yellow courtyard cottage with palms, a Jaipur sandstone courtyard house, a Munnar tea-garden cabin, a Kochi tiled-roof cottage, a Mysuru garden bungalow and a Puducherry townhouse with blue shutters.
