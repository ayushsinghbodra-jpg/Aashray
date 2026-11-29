const crypto = require('node:crypto');
const { TOTP, Secret } = require('otpauth');
const User = require('../models/user');
function cipherKey() {
  return crypto.hkdfSync(
    'sha256',
    process.env.SESSION_SECRET,
    'stays',
    'totp-secret-v1',
    32
  );
}
function seal(value) {
  const iv = crypto.randomBytes(12),
    cipher = crypto.createCipheriv('aes-256-gcm', cipherKey(), iv);
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}
function open(encoded) {
  const raw = Buffer.from(encoded, 'base64'),
    cipher = crypto.createDecipheriv(
      'aes-256-gcm',
      cipherKey(),
      raw.subarray(0, 12)
    );
  cipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([
    cipher.update(raw.subarray(28)),
    cipher.final(),
  ]).toString();
}
function counter(secret, token, now = Date.now()) {
  if (typeof token !== 'string' || !/^\d{6}$/.test(token)) return null;
  const delta = new TOTP({ secret }).validate({
    token,
    timestamp: now,
    window: 1,
  });
  return delta === null ? null : Math.floor(now / 30000) + delta;
}
const hash = (code) => crypto.createHash('sha256').update(code).digest('hex');
async function consume(user, code) {
  if (!user.hasTwoFactor) return true;
  if (typeof code !== 'string') return false;
  const query = { _id: user._id, version: user.version, hasTwoFactor: true };
  if (/^[a-f0-9]{20}$/.test(code)) {
    const digest = hash(code);
    return Boolean(
      (
        await User.updateOne(
          { ...query, recoveryCodes: digest },
          { $pull: { recoveryCodes: digest } }
        )
      ).modifiedCount
    );
  }
  const step = counter(open(user.otpSecret), code);
  return (
    step !== null &&
    Boolean(
      (
        await User.updateOne(
          { ...query, otpCounter: { $lt: step } },
          { $set: { otpCounter: step } }
        )
      ).modifiedCount
    )
  );
}
module.exports = {
  consume,
  seal,
  open,
  counter,
  hash,
  newSecret: () => new Secret({ size: 20 }).base32,
};
