const mongoose = require('mongoose'),
  crypto = require('node:crypto');
const { Schema, model } = mongoose;
const { integer, requireThat } = require('./domain');
const Wallet = model(
  'StayWallet',
  new Schema({
    _id: Schema.Types.ObjectId,
    balance: { type: Number, default: 0, min: 0 },
  })
);
const Gift = model(
  'StayGift',
  new Schema({
    _id: String,
    amount: Number,
    recipient: Schema.Types.ObjectId,
    claimedAt: Date,
  })
);
function digest(code) {
  return crypto.createHash('sha256').update(code).digest('hex');
}
async function claim(userId, code) {
  requireThat(
    typeof code === 'string' && /^[a-f0-9]{40}$/.test(code),
    'Invalid gift code.'
  );
  await mongoose.connection.transaction(async (session) => {
    const gift = await Gift.findOneAndUpdate(
      { _id: digest(code), recipient: userId, claimedAt: null },
      { $set: { claimedAt: new Date() } },
      { session }
    );
    requireThat(gift, 'Code unavailable or already claimed.', 409);
    await Wallet.updateOne(
      { _id: userId },
      { $inc: { balance: gift.amount } },
      { upsert: true, session }
    );
  });
}
async function tripQuote(home, input, user, session) {
  const result = require('./domain').quote(home, input);
  if (!home.isDemo && input.useCredit === '1') {
    const wallet = await Wallet.findById(user._id).session(session || null);
    const amount = Math.min(result.snapshot.totalMinor, wallet?.balance || 0);
    if (amount) {
      result.snapshot.creditMinor = amount;
      result.snapshot.totalMinor -= amount;
    }
  }
  return result;
}
async function debit(userId, amount, session) {
  if (!amount) return;
  const result = await Wallet.updateOne(
    { _id: userId, balance: { $gte: amount } },
    { $inc: { balance: -amount } },
    { session }
  );
  requireThat(
    result.modifiedCount,
    'Gift balance changed. Request a fresh quote.',
    409
  );
}
async function restore(booking, session) {
  if (!booking.snapshot.creditMinor) return;
  const once = await require('../models/booking').updateOne(
    { _id: booking._id, creditReturned: { $ne: true } },
    { $set: { creditReturned: true } },
    { session }
  );
  if (once.modifiedCount)
    await Wallet.updateOne(
      { _id: booking.userId },
      { $inc: { balance: booking.snapshot.creditMinor } },
      { session, upsert: true }
    );
}
module.exports = { Wallet, Gift, claim, digest, tripQuote, debit, restore };
