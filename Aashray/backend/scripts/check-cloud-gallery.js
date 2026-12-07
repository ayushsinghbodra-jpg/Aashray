// Explicit live-provider smoke test. Uses disposable media and an isolated test database.
require('dotenv').config();
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const Home = require('../models/home');
const { Job } = require('../models/operations');
const cloud = require('../config/cloudinary');
const host = require('../Controllers/hostController');
const { tick } = require('../lib/jobs');
const { migrate } = require('./migrate');
async function main() {
  assert.ok(
    process.env.TEST_MONGODB_URI,
    'Set TEST_MONGODB_URI to a disposable replica set.'
  );
  await mongoose.connect(process.env.TEST_MONGODB_URI, {
    dbName: 'stays_cloud_check_' + randomUUID().replaceAll('-', ''),
    autoIndex: false,
  });
  const ids = new Set();
  let stage = 'initialize';
  try {
    await migrate(mongoose.connection.db, {}, true);
    const user = await require('../models/user').create({
      firstName: 'Provider fixture',
      email: 'host@example.invalid',
      password: randomUUID(),
      userType: 'host',
      verifiedAt: new Date(),
    });
    const file = {
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACAQMAAABIeJ9nAAAAA1BMVEUAAP+KeNJXAAAADElEQVQI12NgYGAAAAAEAAEnNCcKAAAAAElFTkSuQmCC',
        'base64'
      ),
    };
    let home;
    for (const [mode, caption] of [
      ['append', 'First'],
      ['append', 'Second'],
      ['replace', 'New cover'],
    ]) {
      stage = 'save ' + caption;
      await host.save(
        {
          user,
          home,
          file,
          body: {
            houseName: 'Synthetic provider test',
            location: 'Test',
            timezone: 'Asia/Kolkata',
            price: '50',
            capacity: '1',
            status: 'published',
            revision: String(home?.revision || 0),
            uploadMode: mode,
            newCaption: caption,
          },
        },
        { redirect() {} }
      );
      home = await Home.findOne({ hostId: user._id });
      for (const p of home.photos) ids.add(p.public_id);
    }
    stage = 'verify gallery order';
    assert.deepEqual(
      home.photos.map((p) => p.caption),
      ['New cover', 'Second']
    );
    stage = 'verify replaced asset cleanup';
    assert.equal(await Job.countDocuments(), 1);
    await tick();
    assert.equal(await Job.countDocuments(), 0);
    for (const p of home.photos) {
      stage = 'verify CDN response';
      const res = await fetch(p.url);
      assert.equal(res.status, 200);
      assert.ok((await res.arrayBuffer()).byteLength);
    }
    stage = 'archive and process remaining cleanup jobs';
    await host.archive({ user, home }, { redirect() {} });
    await tick();
    await tick();
    assert.equal(await Job.countDocuments(), 0);
    stage = 'verify provider asset deletion';
    for (const id of ids) {
      let absent = false;
      for (let attempt = 0; attempt < 8 && !absent; attempt++) {
        try {
          await cloud.api.resource(id);
        } catch (e) {
          if (e.http_code === 404 || e.error?.http_code === 404) absent = true;
          else throw e;
        }
        if (!absent) await new Promise((r) => setTimeout(r, 1000));
      }
      assert.ok(absent, 'Asset remained at provider');
    }
    console.log(
      'PASS: real gallery create, append, replace, CDN read, archive and cleanup.'
    );
  } catch (e) {
    throw Error(
      stage +
        ' failed (' +
        (e.code || e.http_code || e.name || 'provider') +
        ')' +
        (e.code === 'ERR_ASSERTION'
          ? ' actual=' + String(e.actual) + ' expected=' + String(e.expected)
          : '')
    );
  } finally {
    try {
      for (const job of await Job.find({ kind: 'media' }))
        ids.add(job.payload.public_id);
      for (const id of ids) await cloud.uploader.destroy(id);
      await mongoose.connection.dropDatabase();
    } finally {
      await mongoose.disconnect();
    }
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
