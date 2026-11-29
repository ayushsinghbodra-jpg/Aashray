const { Schema, model } = require('mongoose');
const oid = Schema.Types.ObjectId;
const schema = new Schema({
  userId: { type: oid, required: true, ref: 'User' },
  homeId: { type: oid, required: true, ref: 'Home' },
  hostId: { type: oid, required: true },
  checkInDate: { type: Date, required: true },
  checkOutDate: { type: Date, required: true },
  numberOfGuests: {
    type: Number,
    min: 1,
    max: 50,
    validate: Number.isSafeInteger,
    required: true,
  },
  bookingDate: { type: Date, default: Date.now },
  status: {
    type: String,
    enum: [
      'pending',
      'expired',
      'replaced',
      'confirmed',
      'checked-in',
      'completed',
      'cancelled',
      'refunded',
      'disputed',
    ],
    required: true,
  },
  dispute: {
    type: new Schema(
      { id: String, state: String, previousStatus: String, updatedAt: Number },
      { _id: false }
    ),
  },
  payout: {
    type: new Schema(
      { status: String, amount: Number, recordedAt: Date },
      { _id: false }
    ),
  },
  replaces: oid,
  amendmentId: oid,
  requestKey: String,
  holdUntil: Date,
  paymentId: String,
  snapshot: {
    houseName: { type: String, required: true },
    location: { type: String, required: true },
    nightlyMinor: {
      type: Number,
      required: true,
      min: 1,
      validate: Number.isSafeInteger,
    },
    party: {
      type: new Schema(
        { adults: Number, children: Number, infants: Number, pets: Number },
        { _id: false }
      ),
    },
    subtotalMinor: Number,
    discountMinor: Number,
    cleaningMinor: Number,
    serviceMinor: Number,
    gstBps: Number,
    gstMinor: Number,
    totalMinor: {
      type: Number,
      required: true,
      min: 1,
      validate: Number.isSafeInteger,
    },
    currency: { type: String, enum: ['INR'], required: true },
    timezone: { type: String, required: true },
    cancelBeforeDay: { type: String, required: true },
    policy: { type: String, required: true },
  },
});
schema.index(
  { userId: 1, requestKey: 1 },
  { unique: true, partialFilterExpression: { requestKey: { $type: 'string' } } }
);
schema.index({ status: 1, holdUntil: 1 });
schema.index({ userId: 1, _id: -1 });
schema.index({ hostId: 1, checkInDate: 1 });
module.exports = model('Booking', schema);
