// Authenticated encryption for sensitive fields at rest (bank details). AES-256-GCM with a random
// nonce per value. Key: DATA_ENCRYPTION_KEY (64 hex chars). Without it a key is derived from
// SESSION_SECRET, which means rotating the session secret would make stored values unreadable;
// set DATA_ENCRYPTION_KEY explicitly in production.
const { createCipheriv, createDecipheriv, randomBytes, hkdfSync } = require('node:crypto');
function key(env = process.env) {
  if (env.DATA_ENCRYPTION_KEY) {
    if (!/^[a-f0-9]{64}$/i.test(env.DATA_ENCRYPTION_KEY)) throw Error('DATA_ENCRYPTION_KEY must be 64 hex characters (openssl rand -hex 32)');
    return Buffer.from(env.DATA_ENCRYPTION_KEY, 'hex');
  }
  if (!env.SESSION_SECRET) throw Error('No encryption key available');
  return Buffer.from(hkdfSync('sha256', env.SESSION_SECRET, 'aashray-data-v1', 'bank-details', 32));
}
function encrypt(plain, aad = '', env = process.env) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(env), iv);
  c.setAAD(Buffer.from(aad));
  const body = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return 'v1.' + [iv, c.getAuthTag(), body].map((b) => b.toString('base64url')).join('.');
}
function decrypt(token, aad = '', env = process.env) {
  const [v, iv, tag, body] = String(token).split('.');
  if (v !== 'v1' || !iv || !tag || !body) throw Error('Unreadable encrypted value');
  const d = createDecipheriv('aes-256-gcm', key(env), Buffer.from(iv, 'base64url'));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(body, 'base64url')), d.final()]).toString('utf8');
}
module.exports = { encrypt, decrypt };
