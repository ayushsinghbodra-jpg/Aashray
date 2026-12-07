const mongoose = require('mongoose');
const { createHmac, timingSafeEqual } = require('node:crypto');
const Booking = require('../models/booking');
const User = require('../models/user');
const { Night, Job, Capture } = require('../models/operations');
const { requireThat, Problem } = require('./domain');

function enabled() {
  return require('./payment-provider').mode() === 'razorpay_test';
}
async function api(path, body, headers = {}) {
  requireThat(
    /^rzp_test_/.test(process.env.RAZORPAY_KEY_ID || '') &&
      process.env.RAZORPAY_KEY_SECRET,
    'Test payments are unavailable.',
    503
  );
  const auth = Buffer.from(
    process.env.RAZORPAY_KEY_ID + ':' + process.env.RAZORPAY_KEY_SECRET
  ).toString('base64');
  const response = await fetch('https://api.razorpay.com/v1/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: 'Basic ' + auth,
      'Content-Type': 'application/json',
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) {
    // Razorpay explains a rejection in { error: { code, description, field } }. Keep that for operators.
    const detail = await providerError(response);
    console.error(
      JSON.stringify({ event: 'provider_error', path: path.split('?')[0].replace(/\/(pay|rfnd|plink)_\w+/g, '/$1_*'), ...detail })
    );
    throw Object.assign(
      new Problem(503, 'The payment provider is unavailable. Retry from My bookings.'),
      { provider: detail }
    );
  }
  return response.json();
}
// Pure: the loggable part of a failed provider response. Never includes request headers or keys.
async function providerError(response) {
  let error = {};
  try {
    error = (await response.json())?.error || {};
  } catch {
    // Non-JSON body (gateway error page): status alone is the evidence.
  }
  return {
    status: response.status,
    code: String(error.code || '').slice(0, 60) || undefined,
    description: String(error.description || '').slice(0, 200) || undefined,
    field: String(error.field || '').slice(0, 60) || undefined,
  };
}
async function checkout(booking) {
  requireThat(
    enabled() && booking.status === 'pending' && booking.holdUntil > new Date(),
    'Checkout is unavailable.',
    409
  );
  const reference = booking.id;
  const found = await api('payment_links?reference_id=' + reference);
  let link = found.payment_links?.find(
    (item) => item.reference_id === reference
  );
  if (!link)
    link = await api('payment_links', {
      amount: booking.snapshot.totalMinor,
      currency: 'INR',
      accept_partial: false,
      reference_id: reference,
      expire_by: Math.ceil(
        Math.max(booking.holdUntil.getTime(), Date.now() + 16 * 60000) / 1000
      ),
      notify: { sms: false, email: false },
      description: 'Aashray test reservation ' + reference,
    });
  requireThat(
    link.reference_id === reference &&
      link.amount === booking.snapshot.totalMinor &&
      link.currency === 'INR' &&
      link.status === 'created',
    'Payment link is unavailable.',
    409
  );
  requireThat(
    booking.holdUntil > new Date(),
    'The date hold has expired.',
    409
  );
  const url = new URL(link.short_url);
  requireThat(
    url.protocol === 'https:' && ['rzp.io', 'rzp.io.in'].includes(url.hostname),
    'Unexpected checkout address.',
    502
  );
  return url.href;
}
function verifiedBody(raw, signature) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  requireThat(enabled() && secret, 'Payment notifications are disabled.', 503);
  requireThat(
    Buffer.isBuffer(raw) &&
      typeof signature === 'string' &&
      /^[0-9a-f]{64}$/.test(signature),
    'Invalid payment signature.',
    400
  );
  const digest = createHmac('sha256', secret).update(raw).digest();
  requireThat(
    timingSafeEqual(digest, Buffer.from(signature, 'hex')),
    'Invalid payment signature.',
    400
  );
  try {
    return JSON.parse(raw.toString('utf8'));
  } catch {
    requireThat(false, 'Invalid payment event.', 400);
  }
}
async function releaseNights(booking, session) {
  await require('./credits').restore(booking, session);
  await Night.deleteMany({ bookingId: booking._id }, { session });
  if (booking.holdUntil && !booking.paymentId)
    await Job.create(
      [{ kind: 'reconcile-payment', payload: { bookingId: booking.id } }],
      { session }
    );
  if (booking.replaces)
    await Booking.updateOne(
      { _id: booking.replaces, amendmentId: booking._id },
      { $unset: { amendmentId: 1 } },
      { session }
    );
}
async function expireOne(id, now = new Date()) {
  return mongoose.connection.transaction(async (session) => {
    const b = await Booking.findOneAndUpdate(
      { _id: id, status: 'pending', holdUntil: { $lte: now } },
      { $set: { status: 'expired' } },
      { session, returnDocument: 'after' }
    );
    if (b) await releaseNights(b, session);
    return Boolean(b);
  });
}
async function refundJob(capture, session) {
  capture.state = 'refund-pending';
  await capture.save({ session });
  await Job.create([{ kind: 'refund', payload: { paymentId: capture.id } }], {
    session,
  });
}
async function capturePayment(link, payment, now = new Date()) {
  requireThat(
    link &&
      payment &&
      /^[a-f0-9]{24}$/.test(link.reference_id) &&
      /^pay_[a-zA-Z0-9]+$/.test(payment.id) &&
      payment.status === 'captured' &&
      payment.currency === 'INR' &&
      Number.isSafeInteger(payment.amount) &&
      payment.amount > 0,
    'Invalid captured payment.',
    400
  );
  // One persisted capture per provider payment, including late and duplicate charges.
  try {
    await mongoose.connection.transaction(async (session) => {
      const existing = await Capture.findById(payment.id).session(session);
      if (existing) return;
      const b = await Booking.findById(link.reference_id).session(session);
      requireThat(b?.holdUntil, 'Unknown payment reference.', 409);
      const [capture] = await Capture.create(
        [
          {
            _id: payment.id,
            bookingId: b._id,
            amount: payment.amount,
            state: 'received',
          },
        ],
        { session }
      );
      if (
        b.status !== 'pending' ||
        b.holdUntil <= now ||
        b.snapshot.totalMinor !== payment.amount ||
        link.amount !== payment.amount
      ) {
        if (b.status === 'pending' && b.holdUntil <= now) {
          b.status = 'expired';
          await b.save({ session });
          await releaseNights(b, session);
        }
        return refundJob(capture, session);
      }
      if (b.replaces) {
        const previous = await Booking.findOne({
          _id: b.replaces,
          amendmentId: b._id,
          status: 'confirmed',
        }).session(session);
        requireThat(
          previous,
          'Original reservation state needs reconciliation.',
          409
        );
        const days = require('./domain').nights(
          b.checkInDate.toISOString().slice(0, 10),
          b.checkOutDate.toISOString().slice(0, 10)
        );
        await Night.updateMany(
          { bookingId: previous._id, day: { $in: days } },
          { $set: { bookingId: b._id } },
          { session }
        );
        await Night.deleteMany({ bookingId: previous._id }, { session });
        await require('./credits').restore(previous, session);
        previous.status = 'replaced';
        previous.amendmentId = undefined;
        await previous.save({ session });
        if (previous.paymentId)
          await refundJob(
            await Capture.findById(previous.paymentId).session(session),
            session
          );
      }
      b.status = 'confirmed';
      b.paymentId = payment.id;
      await b.save({ session });
      const guest = await User.findById(b.userId).session(session);
      await require('./reservations').receipt(guest, b, 'confirmed', session);
    });
  } catch (error) {
    if (error.code !== 11000 || !(await Capture.exists({ _id: payment.id })))
      throw error;
  }
}
async function dispute(event) {
  const record = event.payload?.dispute?.entity;
  const state = event.event.slice('payment.dispute.'.length);
  const terminal = ['won', 'lost', 'closed'];
  requireThat(
    record &&
      /^disp_[a-zA-Z0-9]+$/.test(record.id) &&
      /^pay_[a-zA-Z0-9]+$/.test(record.payment_id) &&
      Number.isSafeInteger(event.created_at) &&
      [...terminal, 'created', 'under_review', 'action_required'].includes(
        state
      ),
    'Invalid dispute notification.',
    400
  );
  await mongoose.connection.transaction(async (session) => {
    const capture = await Capture.findById(record.payment_id).session(session);
    requireThat(capture, 'Payment capture has not arrived.', 409);
    const booking = await Booking.findById(capture.bookingId).session(session);
    if (booking.paymentId !== capture.id) return;
    const old = booking.dispute;
    if (
      old?.id === record.id &&
      (old.updatedAt > event.created_at || terminal.includes(old.state))
    )
      return;
    requireThat(
      !booking.amendmentId,
      'A pending amendment must be reconciled.',
      409
    );
    const previousStatus =
      booking.status === 'disputed' ? old.previousStatus : booking.status;
    booking.dispute = {
      id: record.id,
      state,
      previousStatus,
      updatedAt: event.created_at,
    };
    // Keeping the underlying stay state preserves nights during financial review.
    booking.status =
      state === 'won' || state === 'closed' ? previousStatus : 'disputed';
    if (booking.payout)
      booking.payout.status =
        booking.status === 'disputed' ? 'held' : 'simulated';
    await booking.save({ session });
  });
}
async function reconcile(id) {
  const booking = await Booking.findById(id);
  if (!booking?.holdUntil || booking.paymentId) return;
  const data = await api('payment_links?reference_id=' + booking.id);
  const link = data.payment_links?.find(
    (row) => row.reference_id === booking.id
  );
  if (
    link?.status === 'created' &&
    (['expired', 'cancelled'].includes(booking.status) ||
      booking.holdUntil <= new Date())
  ) {
    await api('payment_links/' + encodeURIComponent(link.id) + '/cancel', {});
    return;
  }
  if (!link || link.status !== 'paid') return;
  const details = await api('payment_links/' + encodeURIComponent(link.id));
  requireThat(
    details.reference_id === booking.id &&
      Array.isArray(details.payments) &&
      details.payments.length,
    'Payment details are pending.',
    503
  );
  for (const row of details.payments) {
    const id = row.payment_id;
    requireThat(
      typeof id === 'string' && /^pay_[a-zA-Z0-9]+$/.test(id),
      'Payment reference is pending.',
      503
    );
    const payment = await api('payments/' + id);
    await capturePayment(details, payment);
  }
}
async function processRefund(paymentId) {
  const capture = await Capture.findById(paymentId);
  if (!capture || capture.state === 'refunded') return;
  const response = await api(
    'payments/' + paymentId + '/refund',
    { amount: capture.amount, receipt: capture.id },
    { 'X-Refund-Idempotency': 'stays-' + capture.id }
  );
  requireThat(
    response.payment_id === paymentId && response.amount === capture.amount,
    'Refund needs reconciliation.',
    503
  );
  const refund =
    response.status === 'processed'
      ? response
      : await api('refunds/' + encodeURIComponent(response.id));
  requireThat(
    refund.status === 'processed' &&
      refund.payment_id === paymentId &&
      refund.amount === capture.amount,
    'Refund is awaiting settlement.',
    503
  );
  await mongoose.connection.transaction(async (session) => {
    await Capture.updateOne(
      { _id: paymentId },
      { $set: { state: 'refunded', refundId: refund.id } },
      { session }
    );
    await Booking.updateOne(
      { paymentId, status: 'cancelled' },
      { $set: { status: 'refunded' } },
      { session }
    );
  });
}
module.exports = {
  api,
  providerError,
  enabled,
  checkout,
  verifiedBody,
  expireOne,
  capturePayment,
  processRefund,
  refundJob,
  reconcile,
  releaseNights,
  dispute,
};
