const { Schema, model } = require('mongoose');
const schema = new Schema({
  firstName: { type: String, required: true },
  lastName: String,
  email: { type: String, unique: true, required: true },
  password: { type: String, required: true, select: false },
  userType: { type: String, enum: ['guest', 'host'], default: 'guest' },
  verifiedAt: Date,
  disabledAt: Date,
  termsAcceptedAt: Date,
  version: { type: Number, default: 0 },
  verifyHash: { type: String, select: false },
  verifyExpires: Date,
  resetHash: { type: String, select: false },
  resetExpires: Date,
  favourites: [{ type: Schema.Types.ObjectId, ref: 'Home' }],
});
module.exports = model('User', schema);
