# Aashray
A server-rendered vacation rental application. Hosts publish individual homes, set capacity and block nights. Guests can search by town, dates and party size, review an INR quote, reserve a home and cancel before local check-in. Reservation-only mode arranges payment with the host. Optional Razorpay test checkout adds timed holds and provider reconciliation. Each receipt retains the agreed listing details, total and cancellation policy.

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

From `AirBnb/backend`, run `node scripts/seed-demo.js` with the intended replica-set database configured in `MONGODB_URI`. This creates six fictional host accounts and six published demo homes with generated illustrations. Re-running the seed preserves existing edits. Guests can quote, confirm and cancel demo reservations. Demo homes never start a gateway payment. Place the supplied PNG at `AirBnb/frontend/public/design/payment-qr.png` to enable the display-only QR panel on confirmed, unpaid reservations.

The built-in image generator supplied the [six demo photos](AirBnb/frontend/public/design/demo). The prompts requested natural-light exterior photographs of a Goan yellow courtyard cottage with palms, a Jaipur sandstone courtyard house, a Munnar tea-garden cabin, a Kochi tiled-roof cottage, a Mysuru garden bungalow and a Puducherry townhouse with blue shutters.
