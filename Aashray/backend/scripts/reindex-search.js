// Rebuilds the Meilisearch index from MongoDB: node scripts/reindex-search.js
// Safe to rerun. Resets the sync cursor so the worker re-checks everything afterwards.
require('dotenv').config();
const mongoose = require('mongoose');
(async () => {
  const adapter = require('../lib/search/meilisearch');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const Home = require('../models/home');
  await adapter.ensureIndex();
  let n = 0;
  for await (const batch of (async function* () {
    let after = null;
    for (;;) {
      const rows = await Home.find({ status: 'published', ...(after ? { _id: { $gt: after } } : {}) }).sort({ _id: 1 }).limit(500).lean();
      if (!rows.length) return;
      after = rows.at(-1)._id;
      yield rows;
    }
  })()) {
    await adapter.upsert(batch);
    n += batch.length;
  }
  await require('../models/search').deleteOne({ _id: 'homes' });
  console.log('indexed', n, 'published listings');
  await mongoose.disconnect();
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
