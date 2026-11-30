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
  guestReview: {
    type: new Schema(
      {
        text: String,
        cleanliness: Number,
        accuracy: Number,
        communication: Number,
        value: Number,
      },
      { _id: false }
    ),
  },
  hostReview: { type: new Schema({ text: String }, { _id: false }) },
  hostReply: String,
  reviewsVisible: Boolean,
  bookingDate: { type: Date, default: Date.now },
  status: {
    type: String,
    enum: [
      'requested',
      'declined',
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
  creditReturned: Boolean,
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
  requestExpires: Date,
  requiresPayment: Boolean,
  paymentId: String,
  snapshot: {
    isDemo: Boolean,
    bookingMode: String,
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
    nightlyRates: { type: [Number], default: undefined },
    promoCode: String,
    promoMinor: Number,
    creditMinor: Number,
    subtotalMinor: Number,
    discountMinor: Number,
    cleaningMinor: Number,
    serviceMinor: Number,
    gstBps: Number,
    gstMinor: Number,
    totalMinor: {
      type: Number,
      required: true,
      min: 0,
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
schema.index({ homeId: 1, status: 1, bookingDate: -1 });
schema.index({ hostId: 1, checkInDate: 1 });
module.exports = model('Booking', schema);
