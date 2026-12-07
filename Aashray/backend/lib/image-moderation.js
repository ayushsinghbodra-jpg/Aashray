// Image moderation hook, called with the re-encoded JPEG bytes before anything is uploaded.
//   IMAGE_MODERATION=none       (default) no check
//   IMAGE_MODERATION=heuristic  reject known-bad files by SHA-256 (STAYS_IMAGE_BLOCKLIST, comma separated)
//   IMAGE_MODERATION=webhook    POST {image: <base64>} to IMAGE_MODERATION_URL (Bearer IMAGE_MODERATION_KEY);
//                               expects {allowed: boolean, reason?: string}. This is the integration point for
//                               a hosted classifier; no provider is bundled. IMAGE_MODERATION_FAIL=open lets
//                               uploads through if the service is down (default: closed, uploads are refused).
const { createHash } = require('node:crypto');
const { Problem } = require('./domain');
async function check(bytes, { env = process.env, fetchImpl = fetch } = {}) {
  const mode = env.IMAGE_MODERATION || 'none';
  if (mode === 'none') return { allowed: true };
  if (mode === 'heuristic') {
    const block = new Set(String(env.STAYS_IMAGE_BLOCKLIST || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean));
    const digest = createHash('sha256').update(bytes).digest('hex');
    return block.has(digest) ? { allowed: false, reason: 'This image is not allowed.' } : { allowed: true };
  }
  if (mode === 'webhook') {
    try {
      const res = await fetchImpl(env.IMAGE_MODERATION_URL, {
        method: 'POST',
        signal: AbortSignal.timeout(5000),
        headers: { 'Content-Type': 'application/json', ...(env.IMAGE_MODERATION_KEY ? { Authorization: 'Bearer ' + env.IMAGE_MODERATION_KEY } : {}) },
        body: JSON.stringify({ image: Buffer.from(bytes).toString('base64') }),
      });
      if (!res.ok) throw Error('status ' + res.status);
      const body = await res.json();
      if (typeof body.allowed !== 'boolean') throw Error('bad response');
      return { allowed: body.allowed, reason: body.allowed ? undefined : String(body.reason || 'This image is not allowed.').slice(0, 200) };
    } catch {
      if (env.IMAGE_MODERATION_FAIL === 'open') return { allowed: true, degraded: true };
      throw new Problem(503, 'Photo checks are temporarily unavailable. Try again shortly.');
    }
  }
  throw Error('Unsupported IMAGE_MODERATION: ' + mode);
}
async function assertAllowed(bytes, opts) {
  const r = await check(bytes, opts);
  if (!r.allowed) throw new Problem(422, r.reason || 'This image is not allowed.');
  return r;
}
module.exports = { check, assertAllowed };
