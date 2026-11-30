# Load and query-plan results (Phase 6)

All numbers come from one development machine (12 cores, 15 GB), Node 20.18, a single-node MongoDB 8
replica set and Redis 7 in Docker, with k6 running on the same host. They show relative behaviour
and regressions, not production capacity. Dated 2026-11-30.

## Query plans (`node scripts/explain.js`, 20,000 homes, ~19,000 published)

| Query | Before | After |
|---|---|---|
| default catalogue | `status_1__id_-1`, 21 docs | unchanged |
| location (collated, English strength 2) | **COLLSCAN, 20,000 docs, in-memory sort** | `ci_status_location_id`, 21 docs |
| location + price range, price sort | **COLLSCAN, 20,000 docs** | `ci_status_location_price_id`, 21 docs |
| location + guests + rating sort | **COLLSCAN, 20,000 docs** | `ci_status_location_rating_id`, 26 docs |
| rating sort | status index, **19,019 docs, in-memory sort, 43 ms** | `status_1_reviewAverage_-1__id_-1`, 21 docs, 0 ms |
| price sort | `status_1_nightlyMinor_1__id_-1`, 21 docs | unchanged |
| map bounds | status index, 337 docs | unchanged (legacy `$box` does not use the 2dsphere index) |
| Trending bookings lookup | `status_1_holdUntil_1`, no `homeId` index | `homeId_1_status_1_bookingDate_-1` |

The catalogue matches `location` with an English case-insensitive collation, so only indexes that
carry the same collation can serve it. Existing deployments must create the new indexes: run the
migration, or start once with `ENSURE_INDEXES=true`.

`sort=best` (Recommended) computes a score in the aggregation and cannot use an index, so it sorts all
matching documents in memory. About 34 ms on 19,000 listings here; re-measure before offering it
on a much larger catalogue.

## k6 (`ops/k6-load.js`): ramp to 50 VUs, 85 s, mixed search/filter/detail/autocomplete/count

| Setup | Requests | Errors | p95 all | p95 search | p95 detail | Thresholds |
|---|---|---|---|---|---|---|
| 1 process, no Redis | 5,185 | 0.00% | 52.9 ms | 52.4 ms | 64.2 ms | passed |
| `WEB_CONCURRENCY=2` + Redis | 5,242 | 0.00% | 39.9 ms | 41.6 ms | 30.3 ms | passed |

Thresholds: p95 under 500 ms, failures under 1%. Throughput (about 61 req/s) is capped by the
scripts' think time, not by the server. This is a latency check at moderate load, not a capacity test.

## What was not run
- **Booking contention under load.** Booking needs a verified, authenticated session. Double-booking
  races are covered by the replica-set integration tests, not by k6.
- **500-VU and chaos tests** (skipped on purpose for the free-tier target). Behaviour when Redis is
  down is covered by design (callers fall back to MongoDB counters and the in-process cache) and by
  unit tests, but not by killing Redis mid-run.
- **Read replicas.** `SEARCH_READ_PREFERENCE=secondaryPreferred` is wired for catalogue reads, but the
  Compose database is a single-node replica set, so it was never exercised against a real secondary.

## Reproduce
```bash
docker run -d --name p6-mongo -p 127.0.0.1:27018:27017 mongo:8 --replSet rs0 --bind_ip_all
docker exec p6-mongo mongosh --eval 'rs.initiate({_id:"rs0",members:[{_id:0,host:"127.0.0.1:27017"}]})'
export MONGODB_URI='mongodb://127.0.0.1:27018/stays-load?replicaSet=rs0&directConnection=true'
cd AirBnb/backend && node scripts/seed-load.js 20000 && node scripts/migrate.js --apply && node scripts/explain.js
# start the app against it (see .env.example), then run ops/k6-load.js
```
