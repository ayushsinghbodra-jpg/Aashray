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
