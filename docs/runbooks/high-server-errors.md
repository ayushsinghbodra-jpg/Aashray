# HighServerErrors (page)
More than five HTTP 500 responses in five minutes.

1. Group the `request_error` log lines by `path` and `type`; one route or one error type usually dominates.
2. `MongoServerError` / `MongoNetworkError`: database problem, see `stays-unavailable.md` step 4.
3. After a deploy: roll back by redeploying the previous commit, then fix forward.
4. If Sentry is configured (`SENTRY_DSN`), open the issue for the stack trace; events carry `request_id`, route and release only, never request data.
5. Resolved when no 500s occur for 15 minutes.
