# SlowRequests (ticket)
More than 20 requests took over one second in five minutes.

1. Free-tier cold start: the first request after idle takes 30-60 s. Expected; ignore a single spike after quiet hours.
2. Otherwise check Atlas (M0 is shared and throttled): slow queries, connection count.
3. Re-run `node scripts/explain.js` against a copy of the data. Any `COLLSCAN` on the catalogue means an index is missing: start once with `ENSURE_INDEXES=true`.
4. `sort=best` sorts in memory; if traffic uses it heavily on a large catalogue, consider limiting it.
5. Compare with `docs/load-results.md` for the expected p95.
