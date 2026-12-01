const { Schema, model } = require('mongoose');
const oid = Schema.Types.ObjectId;
const night = new Schema({
  homeId: { type: oid, required: true },
  day: { type: String, required: true },
  bookingId: oid,
  source: String,
});
night.index({ homeId: 1, day: 1 }, { unique: true });
night.index({ day: 1, homeId: 1 });
const job = new Schema(
  {
    kind: String,
    payload: Schema.Types.Mixed,
    due: { type: Date, default: Date.now },
    attempts: { type: Number, default: 0 },
    lease: String,
    deadAt: Date,
  },
  { timestamps: true }
);
job.index({ due: 1 });
const rate = new Schema({ _id: String, count: Number, expires: Date });
rate.index({ expires: 1 }, { expireAfterSeconds: 0 });
module.exports = {
  Capture: model(
    'PaymentCapture',
    new Schema(
      {
        _id: String,
        bookingId: { type: oid, required: true, index: true },
        amount: { type: Number, required: true },
        state: {
          type: String,
          enum: ['received', 'refund-pending', 'refunded'],
          required: true,
        },
        refundId: String,
      },
      { timestamps: true }
    )
  ),
  Night: model('Night', night),
  Job: model('Job', job),
  Rate: model('Rate', rate),
  Report: model(
    'Report',
    new Schema(
      {
        userId: oid,
        homeId: oid,
        message: String,
        targetKind: { type: String, enum: ['message', 'review', 'listing'] },
        targetId: oid,
        status: { type: String, enum: ['open', 'answered', 'resolved'], default: 'open' },
        firstResponseAt: Date,
        replies: [{ by: { type: String, enum: ['user', 'staff'] }, text: String, at: Date, _id: false }],
      },
      { timestamps: true }
    )
  ),
  Audit: model(
    'Audit',
    new Schema(
      { actor: oid, action: String, subject: oid, reason: String },
      { timestamps: true }
    )
  ),
};
