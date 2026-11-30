# Human-only actions

Updated after Phase 1 (secrets and hygiene). Nothing below can be done by code.

## Rotate secrets
- Phase 1 history scan (regex over all commits; gitleaks was not installed locally) found **no real credentials**. Matches were placeholders (`username:password@`, `your_secret_key_here`) and library code.
- The roadmap mentions a "rotated staging Atlas URI" and a local `AirBnb/backend/.env` holds live Cloudinary/Resend keys. Both are untracked and git-ignored. If those values were ever pasted in chat, a log or a screenshot, rotate them in the Atlas, Cloudinary and Resend dashboards.
- CI now runs gitleaks on full history (`.github/workflows/ci.yml`). Treat any failure there as "ROTATE: <service>".

## Repository size
- Git history contains ~3,900 `node_modules` files from early commits (not tracked now). History was not rewritten. If clone size matters, run `git filter-repo --path-glob '**/node_modules' --invert-paths` on a fresh clone and force-push (destructive; your call).

## Accounts and keys (needed for later phases)
- MongoDB Atlas M0 cluster, DB user, IP allowlist 0.0.0.0/0.
- Render account, GitHub authorised, Blueprint approved.
- Cloudinary and Resend (existing). Resend: verify a sender domain to email anyone but yourself.
- Optional: Sentry DSN, Slack webhook for alerts.

## Trust and safety (Phase 4)
- Identity verification is a **manual stub**: users request it, an operator approves in /admin. A real DigiLocker/Digio adapter needs provider onboarding, keys and a legal/privacy review before storing any ID data. Recommended: leave as stub for now.
- Decide whether to turn the gates on: `STAYS_ID_HOSTS=true` and `STAYS_ID_BOOKING_ABOVE_MINOR=<paise>`.
- Someone must review the admin risk queue, reports and disputes. Disputes record a decision only; refunds are still applied by an operator action.

## Realtime, push, iCal, localization (Phase 5)
- **Push keys:** run `npx web-push generate-vapid-keys` and set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (a `mailto:` you own) in Render. Without them push stays off and the settings panel stays hidden. Test on a real phone: iOS needs the site installed to the home screen.
- **WebSockets:** on by default, single process only. Render free tier supports them but sleeps after ~15 min idle, which drops sockets (clients reconnect or fall back to SSE). Running more than one instance needs a shared pub/sub (Redis), planned for Phase 6.
- **Translations:** Hindi and Telugu strings were written by the assistant, not a native speaker. Have someone fluent review `AirBnb/backend/locales/{hi,te}.json` before launch.
- **iCal sync:** the host URL must be public https. Platform calendars that require login will fail and, after 3 failures, notify the host.

## Scale (Phase 6)
- **Existing databases:** new indexes only appear after `node scripts/migrate.js --apply` or one start with `ENSURE_INDEXES=true`. On a large collection, build them off-peak.
- **Redis is optional.** Free hosted options exist (Upstash, Render Key Value free). Set `REDIS_URL` to share rate limits, cache invalidation and WebSocket fan-out across workers.
- **More than one worker (`WEB_CONCURRENCY>1`) without Redis** disables WebSockets (clients fall back to SSE). Free Render instances have a single small CPU, so keep the default of 1 there.
- **Read replicas:** only meaningful on a multi-member Atlas cluster (not M0). Leave `SEARCH_READ_PREFERENCE=primary` until you have one.
- **OpenSearch/Meilisearch** adapter was intentionally not built.
