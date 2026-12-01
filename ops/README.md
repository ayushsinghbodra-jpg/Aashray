# Operating Aashray

## Deploy and promote

Build the root Dockerfile on the release host or in CI. Tag the resulting image with the commit, push it to your private registry, and record its immutable digest. Use a separate DNS name, database and provider credentials for staging. On each host, set `STAYS_IMAGE` to that digest, `STAYS_DOMAIN` to the public name and `STAYS_ENV_FILE` to a private environment file populated from your secret store. The file needs the keys in `AirBnb/.env.example`, a matching HTTPS origin and a separate random metrics token. Bind the database privately with TLS and narrowly scoped credentials. Allow only ports 80 and 443 into the service. The release compose file exposes only Caddy and configures the app for that single proxy hop. Adjust the trusted proxy configuration if the ingress topology changes.

```bash
docker compose -f ops/compose.release.yaml pull
docker compose -f ops/compose.release.yaml run --rm --no-deps app node scripts/migrate.js
docker compose -f ops/compose.release.yaml run --rm --no-deps app node scripts/migrate.js --apply
docker compose -f ops/compose.release.yaml up -d --wait
```

For existing data, mount the reviewed manifest read-only and use the migration procedure in the root README with old writers stopped. Verify DNS and TLS, readiness, a real verification email, a listing upload and replacement, a price quote, guest confirmation and cancellation. Verify that a host cannot manage the staging listing from a second account. Test keyboard-only navigation and a screen reader through account creation, quoting, confirmation and error recovery. Run `python3 ops/load.py https://your-staging-domain` with representative listings and a target based on expected traffic. The default smoke target is p95 below one second for five concurrent browsers. Record measured throughput, latency, error rate and provider results for the release. Promote the tested digest with production-specific secrets. Single-host Compose may briefly interrupt traffic on replacement. Use readiness-based traffic switching between two app instances when continuous service is required.

## Monitoring

Readiness pings MongoDB. Liveness checks the process. Scrape `/metrics` using the metrics bearer token over HTTPS or a private network. Load `ops/alerts.yml` into Prometheus, configure Alertmanager to reach the on-call operator and test the notification path. Graph HTTP and booking result counters, slow requests, queue depth and delivery retries. Treat 409 reservation conflicts as normal sold-out traffic. A spike with low successful confirmations deserves investigation. Use a synthetic staging booking and cancellation with a dedicated listing to check the business flow. Correlate a guest's request reference with structured logs. Limit log access and retention. Do not record cookies, query strings containing tokens, submitted passwords, database URIs or provider keys.

## Backups and recovery

Enable encrypted managed snapshots and point-in-time recovery on the production replica set. Protect backup credentials separately, monitor failed backup jobs and rehearse restores into an isolated network with email and media workers stopped. As initial operating targets, aim for at most 15 minutes of lost writes and service recovery within one hour. Measure these in a drill before accepting bookings. Verify the backup provider actually supports the chosen recovery point. Retain snapshots and logs for a documented period appropriate to the operator's jurisdiction. Include Cloudinary asset recovery in the drill.

For each restore, run `node scripts/check-inventory.js` against the restored database during a write-free interval. It checks that every confirmed booking owns all and only its nights, cancelled bookings hold none, and no booking-night references are orphaned. Inspect sample receipts against original guest confirmations. Record recovery timing and the latest recovered booking. The CI smoke script exercises a logical dump/restore on disposable data.

For application rollback, point `STAYS_IMAGE` to the previous compatible digest and redeploy. Keep booking writes off if the old release lacks per-night inventory enforcement. Roll back across the original schema transition only with a reviewed data reconciliation and guest communication plan. Restoring an old backup over newer accepted reservations requires an explicit incident decision.

## Support and incident response

Operators run the CLI from a restricted maintenance environment with database access and their own `OPERATOR_ID`. Public users have no operator route. Run `npm run ops -- reports` to inspect open requests and `npm run ops -- resolve REPORT_ID "guest-facing reply"` to reply and close one. Verify ownership before disclosing booking or account data. For listing suspension use `npm run ops -- suspend LISTING_ID "instructions for affected guests and host"`. New reservations stop, upcoming guests and the host receive email, and existing receipts remain available. Review active reservations individually. Account deletion and data-access requests enter the same support queue. Confirm identity, resolve active stays, apply the adopted retention policy and document completion before closing.

Email and media jobs are stored in the same database as application data. Limit access to that collection. Investigate sustained retry alerts, correct provider credentials or outages, and allow leased jobs to retry. Receipts remain visible in My bookings when delivery is delayed. Restore the provider before manually replaying deliveries. During an incident involving leaked database details or session IDs, restrict log access, rotate affected database or provider credentials and the session secret, invalidate sessions, audit access and verify staging before restoring service.

Before commercial operation, publish the operator identity, support response process, retention schedule and jurisdiction-specific booking terms. The application ships reservation-only terms. Taking payment online requires a separately designed payment, refund, reconciliation and host payout flow.

## P1 monitoring and backup acceptance

Build with `docker build --build-arg RELEASE_ID="$(git rev-parse HEAD)" -t stays:release .`. CI sets this automatically. Check `/health/version` over the public URL against the approved commit and record the promoted image digest. Keep previous writers stopped through the gallery migration.

To use the supplied Prometheus and Alertmanager configuration, set `STAYS_METRICS_TOKEN_FILE` to a secret file containing the same token as the application. Set `STAYS_ALERT_WEBHOOK_FILE` to a secret file containing an HTTPS receiver that accepts Alertmanager webhook payloads. Ensure those mounted files can be read by the container users. Keep receivers and tokens out of source control. Run:

```bash
docker compose -f ops/compose.release.yaml -f ops/compose.monitoring.yaml up -d --wait
```

The monitoring containers are private to the Compose network. Verify the target is up, then stop only the staging app long enough to trigger the two-minute unavailability rule. Confirm the operator receives the firing alert, restart the app and confirm resolution. Record both notifications. For production, monitor from a separate failure domain as well; a single-host outage takes down a monitoring stack colocated with the application.

Enable the chosen Atlas tier's managed backup policy, specify RPO, RTO and retention, and restore into an isolated cluster with workers stopped. Run the inventory verifier, compare original and restored gallery asset IDs/order/captions, verify a sample image from provider storage, and record elapsed recovery time. The local release smoke test verifies database restoration and gallery order; database backups store references, so provider-side asset recovery must also be verified.

For an opt-in real Cloudinary regression, run `TEST_MONGODB_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0' node scripts/check-cloud-gallery.js` from the backend with staging provider credentials. It creates disposable assets and a uniquely named MongoDB database, exercises the actual listing controller and cleanup worker, checks provider deletion, and removes its fixtures. Regular CI uses a simulated provider.

## Test checkout

On an isolated staging deployment, set STAYS_PAYMENTS to razorpay-test and supply RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET from the secret store. Preview and apply the migration before starting workers. Configure the merchant test dashboard to send payment_link.paid events to /webhooks/razorpay on this deployment's HTTPS origin. Verify an actual test checkout, a redelivered event, an expired checkout, and one processed test refund. Check the guest receipt, host ledger and inventory after each exercise. The reservation-only deployment needs no payment secrets.

## Operator console, dashboards and load checks

Set `STAYS_ADMIN_IDS` to the comma-separated MongoDB IDs of designated verified operators. At `/admin` an operator can search for a record, handle a report or retry a dead delivery after addressing the failure. Retrying preserves the outbox record ID and its external idempotency key. Review the audit log after a financial override.

The monitoring Compose file includes an optional `dashboard` profile. Set `STAYS_DASHBOARD_PASSWORD_FILE` to a private file containing an administrator password when enabling it. Grafana binds to loopback port 3300 and provisions the Aashray dashboard against the existing Prometheus service. It shows scrape availability, reservation requests, conflicts, server errors and delivery backlog. The operator must supply a reachable Alertmanager receiver for delivery verification.

Run the read-only catalogue load scenario with five concurrent clients using `docker run --rm --network host -i grafana/k6:0.57.0 run - < ops/k6.js`. The default targets the local service on port 3000. The scenario checks both the HTML and response status and has a one-second p95 threshold. Payment and account flows have separate disposable tests.

## Render staging

Connect this repository to a Render Blueprint using the root `render.yaml`. Supply a staging-specific replica-set database URI with the rotated Atlas credential and a database name. Enter Resend and Cloudinary values in the Render environment. Allow the Render service outbound IPs in Atlas. The container uses Render's HTTPS origin, applies migrations, then serves traffic when the readiness check passes. Checkout defaults to reservation-only. Free staging can sleep, so its in-process jobs resume when it wakes.

For acceptance, open the public hostname on an independent device, verify a disposable account by email, follow a password reset, publish a gallery, load its CDN photos, and archive the fixture. Use an actual Alertmanager firing event to test the operator receiver. Record the staging hostname and delivery evidence separately from local provider checks.

Run the ramping 50-VU catalogue load with `docker run --rm --network host -e STAYS_ORIGIN=http://127.0.0.1:3000 -i grafana/k6:0.57.0 run - < ops/k6-load.js` (p95 under 500 ms, errors under 1%). Results and method are in [docs/load-results.md](../docs/load-results.md). `scripts/seed-load.js` fills a database whose name ends in `-load`, and `node scripts/explain.js` prints the query plans.
