const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');
const Home = require('../../models/home');
const ranking = require('../../lib/ranking');
const { provider } = require('../../lib/search-provider');

test('database ranking expression matches the reference scorer', { skip: !process.env.TEST_MONGODB_URI }, async () => {
  const conn = await mongoose.createConnection(process.env.TEST_MONGODB_URI, { dbName: 'stays_rank_' + randomUUID().replaceAll('-', ''), autoIndex: false }).asPromise();
  try {
    const H = conn.model('Home', Home.schema);
    const now = Date.now();
    const host = new mongoose.Types.ObjectId();
    const mk = (i, extra) => ({
      _id: mongoose.Types.ObjectId.createFromTime(Math.floor((now - i * 15 * 86400000) / 1000)),
      hostId: host, houseName: 'h' + i, location: 'Goa', capacity: 2, currency: 'INR', timezone: 'Asia/Kolkata', status: 'published', nightlyMinor: 100000 + i * 70000, ...extra,
    });
    await H.collection.insertMany([
      mk(0, { reviewCount: 0 }), mk(1, { reviewCount: 1, reviewAverage: 5 }), mk(2, { reviewCount: 120, reviewAverage: 4.8 }),
      mk(3, { reviewCount: 10, reviewAverage: 3.1 }), mk(24, { reviewCount: 3, reviewAverage: 4.0 }),
    ]);
    for (const maxPrice of [undefined, '1500']) {
      const ctx = { targetMinor: maxPrice ? Number(maxPrice) * 100 : 0 };
      const rows = await H.aggregate(provider().rankStage({ maxPrice }, now));
      assert.equal(rows.length, 5);
      for (const r of rows) {
        const expected = ranking.score({ ...r, createdMs: r._id.getTimestamp().getTime() }, ctx, now);
        assert.ok(Math.abs(r.rankScore - expected) < 1e-9, r.houseName + ': db ' + r.rankScore + ' vs js ' + expected);
      }
    }
  } finally {
    await conn.dropDatabase();
    await conn.close();
  }
});
