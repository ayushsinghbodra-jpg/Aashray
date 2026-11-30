# DeliveryRetries (ticket)
Background jobs (email, refunds, media cleanup, reviews) have failed three or more times.

1. In `/admin`, "Failed delivery" lists jobs that exhausted retries. Retrying is offered per record with an audited reason.
2. Email jobs: check Resend status and that `MAIL_FROM` uses a verified sender domain (sandbox senders only deliver to the account owner). A 401/403 means the key or domain is wrong.
3. Media jobs: check Cloudinary credentials and quota.
4. Jobs back off automatically (up to one hour between attempts, 16 attempts). Fixing the cause is usually enough; they succeed on the next attempt.
5. Resolved when `stay_delivery_retrying` returns to 0.
