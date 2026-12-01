// Consent-based device and country signals for fraud scoring. Nothing is recorded unless the user
// turned on "device recognition" in Settings. A random device id lives in an httpOnly cookie; only
// its hash is stored (max 10 per user). Country comes from a CDN/proxy header if the host sets one.
const { createHash, randomBytes } = require('node:crypto');
const COOKIE = 'deviceId';
const hash = (id) => createHash('sha256').update('device:' + id).digest('hex').slice(0, 32);
function cookieValue(header, name = COOKIE) {
  for (const part of String(header || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name && /^[a-f0-9]{32}$/.test(v.join('='))) return v.join('=');
  }
  return null;
}
function countryOf(req, env = process.env) {
  const v = String(req.get?.(env.GEO_COUNTRY_HEADER || 'cf-ipcountry') || '').toUpperCase();
  return /^[A-Z]{2}$/.test(v) && v !== 'XX' ? v : null;
}
// Express middleware: issue the cookie to consenting signed-in users only.
function issue(req, res, next) {
  if (req.user?.deviceConsent === true && !cookieValue(req.headers.cookie)) {
    res.cookie(COOKIE, randomBytes(16).toString('hex'), {
      httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 365 * 86400000,
    });
  }
  next();
}
// Pure: facts for the risk scorer. A user's first recorded device is not "new".
function signals(req, user, env = process.env) {
  if (user?.deviceConsent !== true) return { newDevice: false, country: null, tracked: false };
  const id = cookieValue(req.headers?.cookie);
  const known = user.knownDevices || [];
  return {
    tracked: true,
    country: countryOf(req, env),
    newDevice: Boolean(id) && known.length > 0 && !known.includes(hash(id)),
  };
}
async function remember(User, req, user) {
  const id = cookieValue(req.headers?.cookie);
  if (user?.deviceConsent !== true || !id) return false;
  await User.updateOne(
    { _id: user._id, knownDevices: { $ne: hash(id) } },
    { $push: { knownDevices: { $each: [hash(id)], $slice: -10 } } }
  );
  return true;
}
module.exports = { cookieValue, countryOf, issue, signals, remember, hash, COOKIE };
