# DeadJobs (ticket)
At least one background job exhausted all 16 attempts and is parked.

1. `/admin` lists them under "Failed delivery" with the job kind. Refund jobs matter most: a parked refund means a guest is owed money.
2. Fix the cause (see `delivery-retries.md`), then use "Retry failed delivery" with a reason. The retry keeps the original idempotency key, so a provider cannot double-send.
3. If a job can never succeed (for example an email to a deleted address), record the reason in the audit note and leave it parked.
