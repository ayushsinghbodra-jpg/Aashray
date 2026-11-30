# StaysUnavailable (page)
Prometheus cannot scrape the app for 2 minutes.

1. Open `<origin>/health/live`. If it fails the process is down; if it works but `/health/ready` returns 503, MongoDB is unreachable.
2. Render: Dashboard, service, Events and Logs. On the free plan a sleeping service wakes on the first request: this alert can fire falsely overnight. Hit `/health/ready` once and re-check.
3. Process crashing? Look for `Startup failed` or `Missing configuration:` in the logs (the message names the missing variable). A bad `STAYS_GST_CONFIG` also stops startup.
4. MongoDB: check Atlas status and the IP allowlist (Render IPs change; M0 needs `0.0.0.0/0`). Confirm the cluster is a replica set (transactions are required).
5. Bad release? Redeploy the previous commit from the Render dashboard. Migrations are additive, so rollback is safe unless the release notes say otherwise.
6. Resolved when `/health/ready` returns 200 for 5 minutes. Note the cause in the incident log.
