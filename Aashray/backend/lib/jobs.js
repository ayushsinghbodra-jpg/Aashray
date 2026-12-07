const { randomUUID } = require('node:crypto');
const { Job } = require('../models/operations');
const cloud = require('../config/cloudinary');
async function deliver(job) {
  const p = job.payload;
  if (job.kind === 'reveal-review')
    return require('./reviews').publish(p.bookingId);
  if (job.kind === 'expire-request')
    return require('./reservations').decideRequest(p.bookingId, null, 'expire');
  if (job.kind === 'expire-hold')
    return require('./payments').expireOne(p.bookingId);
  if (job.kind === 'reconcile-payment')
    return require('./payments').reconcile(p.bookingId);
  if (job.kind === 'refund')
    return require('./payments').processRefund(p.paymentId);
  if (job.kind === 'media') {
    const result = await cloud.uploader.destroy(p.public_id, {
      invalidate: true,
    });
    if (!['ok', 'not found'].includes(result.result))
      throw Error('Media cleanup incomplete');
    return;
  }
  if (p.expires && new Date(p.expires) <= new Date()) return;
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: 'Bearer ' + process.env.RESEND_API_KEY,
      'Content-Type': 'application/json',
      'Idempotency-Key': job.id,
    },
    body: JSON.stringify({
      from: process.env.MAIL_FROM,
      to: [p.to],
      subject: p.subject,
      text: p.text,
    }),
  });
  if (!response.ok) throw Error('Mail provider rejected delivery');
}
async function tick() {
  await require('./reminders').deliverOne();
  await require('./search-sync').tick().catch(() => console.error('search_sync_error'));
  await require('./push').deliverOne().catch(() => console.error('push_worker_error'));
  await require('./calendar-sync').syncOne().catch(() => console.error('ical_sync_error'));
  const lease = randomUUID();
  const job = await Job.findOneAndUpdate(
    { due: { $lte: new Date() }, deadAt: null },
    {
      $set: { lease, due: new Date(Date.now() + 300000) },
      $inc: { attempts: 1 },
    },
    { sort: { due: 1 }, returnDocument: 'after' }
  );
  if (!job) return;
  try {
    await deliver(job);
    await Job.deleteOne({ _id: job._id, lease });
  } catch (e) {
    console.error(
      JSON.stringify({
        event: 'delivery_failed',
        kind: job.kind,
        job: job.id,
        reason: String(e?.message || e).slice(0, 120),
        ...(e?.provider ? { provider: e.provider } : {}),
      })
    );
    await Job.updateOne(
      { _id: job._id, lease },
      {
        $set: {
          ...(job.attempts >= 16 ? { deadAt: new Date() } : {}),
          due: new Date(
            Date.now() +
              Math.min(3600000, 1000 * 2 ** Math.min(job.attempts, 12))
          ),
        },
      }
    );
  }
}
module.exports = { tick };
