// Keeps the Meilisearch index in step with MongoDB. Each tick pushes one batch of listings changed
// since the stored cursor: published ones are upserted, everything else is removed. The cursor only
// moves after Meilisearch accepted the batch, so a failure is simply retried (with backoff).
const BATCH = 200;
let failures = 0;
let retryAt = 0;
let prepared = false;
/** @param {any} [opts] */
async function syncBatch({ Home, Cursor, adapter, batch = BATCH } = {}) {
  const cur = await Cursor.findById('homes').lean();
  const filter = cur?.at ? { $or: [{ updatedAt: { $gt: cur.at } }, { updatedAt: cur.at, _id: { $gt: cur.lastId } }] } : {};
  const rows = await Home.find(filter).sort({ updatedAt: 1, _id: 1 }).limit(batch).lean();
  if (!rows.length) return { synced: 0, removed: 0 };
  const live = rows.filter((h) => h.status === 'published');
  const gone = rows.filter((h) => h.status !== 'published').map((h) => h._id);
  await adapter.upsert(live);
  await adapter.remove(gone);
  const last = rows.at(-1);
  await Cursor.updateOne({ _id: 'homes' }, { $set: { at: last.updatedAt, lastId: last._id } }, { upsert: true });
  return { synced: live.length, removed: gone.length };
}
/** @param {any} [opts] */
async function tick({ env = process.env, now = Date.now(), deps } = {}) {
  if (env.SEARCH_PROVIDER !== 'meilisearch') return 'off';
  if (now < retryAt) return 'waiting';
  const d = deps || { Home: require('../models/home'), Cursor: require('../models/search'), adapter: require('./search/meilisearch') };
  try {
    if (!prepared) {
      await d.adapter.ensureIndex();
      prepared = true;
    }
    const r = await syncBatch(d);
    failures = 0;
    return r.synced || r.removed ? 'synced' : 'idle';
  } catch (e) {
    failures += 1;
    retryAt = now + Math.min(300000, 5000 * 2 ** Math.min(failures - 1, 6));
    console.error(JSON.stringify({ event: 'search_sync_failed', failures, message: String(e.message).slice(0, 200) }));
    return 'failed';
  }
}
const reset = () => ((failures = 0), (retryAt = 0), (prepared = false));
module.exports = { syncBatch, tick, reset, BATCH };
