# What only you can do

Everything the code can do without an outside account or another person is built and tested in this
repository. This is the rest, in the order I would do it. Nothing here needs me to see a secret:
keys go only into Render's dashboard and your local `.env`.

## A. Do first (about half a day)
1. **Rotate the Cloudinary secret.** It was typed into a chat. Cloudinary dashboard > Settings > API Keys > generate a new pair, delete the old one, update `AirBnb/backend/.env` (and Render later).
2. **Check Atlas and Resend keys** were never pasted anywhere outside `.env` or Render. If they were, rotate them.
3. **Create MongoDB Atlas** (free M0): cluster, database user, Network Access `0.0.0.0/0`. Put the `mongodb+srv://...` string (with `/stays` as the database name) in `MONGODB_URI`.
4. **Create the Render service**: Render > New > Blueprint > pick the repo (`render.yaml`). Paste the values it asks for.
5. **Wire CI to deploy** (optional): Render service > Settings > Deploy Hook. In GitHub: Settings > Secrets and variables > Actions: secret `RENDER_DEPLOY_HOOK_URL`, variable `STAGING_URL`.
6. **Push the code** when you are ready (see "Git" below), then open the Actions tab and read the first CI run. Expect some red: the visual baselines changed (review the screenshots, then regenerate with `STAYS_UPDATE_VISUALS=1`), and gitleaks, ZAP and the Node 22 integration run have never executed. Paste a failing log (no keys) and I will fix it.

## B. Make real signups work
7. **Verify a sender domain in Resend** and set `MAIL_FROM` to an address on it. Until then emails only reach your own address, so nobody else can verify an account or reset a password.
8. **Run the smoke test against the public URL**: `node ops/post-deploy-smoke.js https://<your-site> --email <inbox you own>`, open the verification email, then re-run with `--verify-url <link>`. Until you do, the signed-in steps are reported SKIPPED.
9. **Test a real backup restore** from Atlas (Atlas > Backup > restore to a new cluster, then `node scripts/check-inventory.js` against it), and write down how long it took.

## C. Real money (needs accounts and professionals)
10. **Razorpay**: create a merchant account and complete KYC; the sandbox refund call returned HTTP 400 and was never debugged (you told me to leave Razorpay dormant). If you change your mind, give me sandbox test keys and I will fix it.
11. **Payouts**: RazorpayX activation, and a lawyer's view on escrow and TDS. Bank details are already stored encrypted; only a transfer is missing.
12. **Tax adviser**: confirm GST rates (`STAYS_GST_CONFIG`) and the invoice format. The PDF is labelled demo until then.
13. **Lawyer**: review terms, privacy notice and refund policy (DPDP) before public launch.
14. **Set `DATA_ENCRYPTION_KEY`** (`openssl rand -hex 32`) in production, otherwise bank details are encrypted with a key derived from `SESSION_SECRET` and rotating that secret would make them unreadable.

## D. People and decisions
15. **Someone must work the admin queues**: risk flags, reports, identity requests, disputes, damage claims and support tickets (target `STAYS_SUPPORT_SLA_HOURS`, default 48). Decide who and how quickly.
16. **Identity verification**: decide whether to onboard a provider (DigiLocker or similar). Then give me the provider's sandbox and documentation and I can write the adapter. Gates stay off until you set `STAYS_ID_HOSTS=true` / `STAYS_ID_BOOKING_ABOVE_MINOR`.
17. **Image moderation**: pick a hosted classifier (Sightengine, AWS Rekognition, etc.) and point `IMAGE_MODERATION=webhook` at it. Without one only the hash blocklist works.
18. **Device and country signals** are opt-in. To get the country, your proxy or CDN must send a header (Cloudflare: `cf-ipcountry`); Render alone does not.
19. **Damage claims**: choose the window and cap (`STAYS_DAMAGE_WINDOW_DAYS`, `STAYS_DAMAGE_CAP_MINOR`). No deposit is held and no money moves, so decide what you will actually honour.
20. **Alerting**: choose a channel (Slack webhook or SMTP mailbox), generate the Alertmanager config (`node ops/alertmanager-config.js`), and confirm a human actually receives a test alert.

## E. Outside parties and real traffic
21. **Hindi and Telugu**: have a fluent speaker review `AirBnb/backend/locales/{hi,te}.json` (machine-written). Most page copy is still English-only.
22. **Third-party penetration test** and a **screen-reader and phone accessibility audit** before launch.
23. **Test on real devices**: Web Push (iOS needs the site added to the home screen) and the PWA install prompt.
24. **Meilisearch** (optional): run a Meilisearch instance, set `SEARCH_PROVIDER=meilisearch`, `MEILI_URL`, `MEILI_KEY`, run `node scripts/reindex-search.js`, and compare results with the MongoDB path. The adapter has only been tested against a mock.
25. **Bigger load test** (500+ users) on paid hosting, with Redis killed mid-run. This machine and the free tier cannot do it.
26. **Supply and trust data**: listings, hosts and reviews come from real users, not code.

## Git
- Nothing from the last two sessions is committed. When you want it saved, commit it yourself (plain messages, no co-author line) or ask me to.
- The old commits I pushed earlier are gone from `main`, but GitHub may keep them reachable by ID because Dependabot pull requests were built on top of them. If that matters, ask GitHub Support to purge them and to delete the 11 closed Dependabot pull requests (nobody else can).
- The repository was renamed to `Aashray`; update the remote with `git remote set-url origin https://github.com/ayushsinghbodra-jpg/Aashray.git`.
