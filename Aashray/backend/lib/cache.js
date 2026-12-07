// Small read cache for public, slow-changing data (histograms, autocomplete). Never used for
// prices or availability: those always come from the database. Falls back to a per-process
// TTL map without Redis; invalidate(ns) bumps a namespace version (shared when Redis is on).
const redis = require('./redis');
const memory = new Map();
const versions = new Map();
const MAX = 500;
const ver = (ns) => versions.get(ns) || 0;
async function wrap(ns, key, ttlSeconds, fn) {
  const r = redis.get();
  try {
    if (r) {
      const v = (await r.get('cache:' + ns + ':ver')) || '0';
      const k = 'cache:' + ns + ':' + v + ':' + key;
      const hit = await r.get(k);
      if (hit) return JSON.parse(hit);
      const value = await fn();
      await r.set(k, JSON.stringify(value), { EX: ttlSeconds });
      return value;
    }
  } catch {
    /* fall through to memory */
  }
  const k = ns + ':' + ver(ns) + ':' + key;
  const hit = memory.get(k);
  if (hit && hit.until > Date.now()) return hit.value;
  const value = await fn();
  if (memory.size >= MAX) memory.delete(memory.keys().next().value);
  memory.set(k, { value, until: Date.now() + ttlSeconds * 1000 });
  return value;
}
async function invalidate(ns) {
  versions.set(ns, ver(ns) + 1);
  const r = redis.get();
  if (r) await r.incr('cache:' + ns + ':ver').catch(() => {});
}
const clear = () => (memory.clear(), versions.clear());
module.exports = { wrap, invalidate, clear };
