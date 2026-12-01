const { Schema, model } = require('mongoose');
const oid = Schema.Types.ObjectId;
const RiskFlag = model('RiskFlag', new Schema({
  bookingId: { type: oid, required: true, unique: true },
  userId: { type: oid, required: true },
  score: Number,
  reasons: [String],
  status: { type: String, enum: ['queued', 'cleared', 'rejected'], default: 'queued', index: true },
  reviewedBy: oid,
  reviewedAt: Date,
}, { timestamps: true }));
const Dispute = model('Dispute', new Schema({
  bookingId: { type: oid, required: true, index: true },
  openedBy: { type: oid, required: true },
  guestId: oid,
  hostId: oid,
  kind: { type: String, enum: ['general', 'damage'], default: 'general' },
  claimMinor: Number,
  reason: { type: String, required: true },
  status: { type: String, enum: ['open', 'evidence', 'decided'], default: 'open', index: true },
  evidence: [{ by: oid, role: String, text: String, at: { type: Date, default: Date.now } }],
  decision: { outcome: String, note: String, by: oid, at: Date },
}, { timestamps: true }));
module.exports = { RiskFlag, Dispute };
