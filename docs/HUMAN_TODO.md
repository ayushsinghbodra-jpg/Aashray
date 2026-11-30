# Actions only you can take

Grouped by who has to act. Nothing here can be done by code in this repository. Updated at the end of Phase 7.

## 1. Accounts and keys
1. **MongoDB Atlas** (free M0): create a project and cluster, a database user with a strong password, and Network Access `0.0.0.0/0` (Render's outbound IPs change). Copy the `mongodb+srv://` string as `MONGODB_URI` and add `/stays` as the database name. M0 is a replica set, so transactions work (512 MB limit).
2. **Render**: sign in with GitHub, authorise this repository, New > Blueprint > select it (`render.yaml`). Paste the `sync: false` values when asked: `MONGODB_URI`, `CLOUDINARY_*`, `MAIL_FROM`, `RESEND_API_KEY`. Optional: `SENTRY_DSN`, `REDIS_URL`, `VAPID_*`, `STAYS_GSTIN`, `FX_RATES`.
3. **Deploy hook** so CI deploys after tests pass: Render service > Settings > Deploy Hook, copy the URL, then in GitHub: Settings > Secrets > Actions > `RENDER_DEPLOY_HOOK_URL`, and Settings > Variables > `STAGING_URL` (the `https://...onrender.com` address). `autoDeploy` is off on purpose.
4. **Cloudinary** and **Resend**: existing accounts.
5. **Optional**: Sentry project (DSN), a Slack webhook or SMTP mailbox for alerts (`node ops/alertmanager-config.js`, see `ops/compose.alerts.yaml`), a free Redis (Upstash or Render Key Value) for `REDIS_URL`.
6. **Web Push keys** (optional): `npx web-push generate-vapid-keys`, then set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT=mailto:you@yourdomain`. Test on a real phone; iOS needs the site installed to the home screen.

## 2. Rotate secrets
- A history scan (regex over every commit; gitleaks was not installed locally) found **no real credentials**. CI now runs gitleaks on full history; treat any failure as "rotate that service".
- If any Atlas, Cloudinary or Resend value was ever pasted into chat, a log or a screenshot (the roadmap mentions a rotated staging Atlas URI), rotate it in that dashboard and update Render.
- `AirBnb/backend/.env` is git-ignored and untracked. Keep it that way.
- Optional repository slimming: early commits contain about 3,900 `node_modules` files. `git filter-repo --path-glob '**/node_modules' --invert-paths` on a fresh clone, then force-push, shrinks it. Destructive; your call.

## 3. Domain, DNS and email sender
- Render gives a free `https://<name>.onrender.com` address with TLS. A custom domain means buying one and adding the DNS records Render shows.
- **Resend delivers to arbitrary users only from a verified sender domain.** Until then mail reaches only your own address, so real signups cannot verify. Verify a domain in Resend, add its DNS records, then set `MAIL_FROM` to an address on it.
- Free Render web services sleep after about 15 minutes idle (30-60 s cold start) and cannot run a separate worker, so the job loop runs inside the web process (`WORKER_INLINE=true`). Paid is about $7/month.

## 4. Decisions
- **Identity verification** stays a manual stub unless you onboard a provider (DigiLocker/Digio) and complete a privacy review. Gates are off; enable with `STAYS_ID_HOSTS=true` / `STAYS_ID_BOOKING_ABOVE_MINOR=<paise>`.
- **Someone must work the admin queues**: risk flags, reports, identity requests, disputes. Disputes record a decision only; refunds remain an operator action.
- **GST**: `STAYS_GST_BPS` (flat) or `STAYS_GST_CONFIG` (slabs per nightly tariff and per state). The invoice PDF is a labelled demo, not a filed tax invoice. Get rates and invoice format confirmed by a tax adviser before charging anyone.
- Whether to pay for Render, Atlas or Redis tiers.

## 5. Legal, KYC and real money (not started, out of scope here)
- Live payments need a Razorpay merchant account with KYC. The sandbox refund API returned HTTP 400 in the last check and was never debugged (the payments adapter is dormant by instruction).
- Host payouts need RazorpayX activation and a legal review of escrow and TDS.
- Terms, privacy notice and refund policy should be reviewed by a lawyer before public launch.

## 6. Checks that need a real device or account
- Run `node ops/post-deploy-smoke.js <url> --email <inbox you own>`, open the verification email, re-run with `--verify-url <link>`. Until then the signed-in steps are SKIPPED.
- Review Hindi and Telugu in `AirBnb/backend/locales/` with a native speaker.
- Walk the site with a screen reader and on a physical phone.
- After the first CI run, review the visual-baseline screenshots (the footer and admin changes shift them) and regenerate with `STAYS_UPDATE_VISUALS=1` if the changes are intended.

## 7. Technical follow-ups (no account needed, just time)
- WebSockets are single-process unless Redis is set; with `WEB_CONCURRENCY>1` and no Redis they are disabled.
- iCal sync resolves DNS and then fetches; a fast DNS-rebinding attack could still slip between the two.
- Existing databases need the new indexes: run the migration or start once with `ENSURE_INDEXES=true` (Render blueprint already sets it).
- Chat image attachments, a native-reviewed full translation, OpenSearch, per-state tax invoices (IGST), and an end-to-end IDOR test with two real users are not built.
