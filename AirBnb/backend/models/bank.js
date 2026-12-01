const { Schema, model } = require('mongoose');
// Host payout destination. The account number is encrypted (lib/secrets.js); only the last four
// digits are stored in clear for display.
module.exports = model('HostBank', new Schema({
  hostId: { type: Schema.Types.ObjectId, required: true, unique: true },
  holder: { type: String, required: true },
  ifsc: { type: String, required: true },
  last4: { type: String, required: true },
  accountEnc: { type: String, required: true, select: false },
}, { timestamps: true }));
