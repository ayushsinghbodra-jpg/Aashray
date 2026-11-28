const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { Writable } = require('node:stream');
const path = require('node:path');
const { Job } = require('../../models/operations');
const Home = require('../../models/home');
const User = require('../../models/user');
const Booking = require('../../models/booking');
const cloud = require('../../config/cloudinary');
const { migrate } = require('../../scripts/migrate');
const { createApp } = require('../../app');
test(
  'browser exercises two hosts, a guest, actual account links and provider failures',
  { timeout: 150000 },
  async () => {
    assert.ok(
      process.env.TEST_MONGODB_URI,
      'Disposable MongoDB replica set required'
    );
    const name = 'stays_browser_' + randomUUID().replaceAll('-', '');
    await mongoose.connect(process.env.TEST_MONGODB_URI, {
      dbName: name,
      autoIndex: false,
    });
    let server;
    try {
      await migrate(mongoose.connection.db, {}, true);
      process.env.SESSION_SECRET = randomUUID();
      const app = createApp(new (require('express-session').MemoryStore)());
      // The test inbox exists only in this isolated test process.
      const harness = require('express')();
      harness.get('/inbox/:email', async (req, res) => {
        const job = await Job.findOne({
          kind: 'email',
          'payload.to': req.params.email,
        }).sort({ _id: -1 });
        res.json(job?.payload || {});
      });
      let uploads = 0;
      cloud.uploader.upload_stream = (options, callback) =>
        new Writable({
          write(chunk, encoding, done) {
            done();
          },
          final(done) {
            if (++uploads === 2) {
              callback(Error('Simulated provider outage'));
              done();
              return;
            }
            callback(null, {
              secure_url:
                'https://res.cloudinary.com/example/image/upload/test.jpg',
              public_id: options.public_id,
            });
            done();
          },
        });
      harness.use(app);
      server = await new Promise((resolve, reject) => {
        const s = harness.listen(0, '127.0.0.1', () => resolve(s));
        s.once('error', reject);
      });
      process.env.PUBLIC_ORIGIN = 'http://127.0.0.1:' + server.address().port;
      await new Promise((resolve, reject) => {
        const child = spawn(
          'python3',
          [path.join(__dirname, 'journey.py'), process.env.PUBLIC_ORIGIN],
          { stdio: 'inherit' }
        );
        child.on('error', reject);
        child.on('exit', (code) =>
          code === 0
            ? resolve()
            : reject(Error('Browser journey failed: ' + code))
        );
      });
      assert.equal(await User.countDocuments({ verifiedAt: { $ne: null } }), 3);
      assert.equal(await Booking.countDocuments({ status: 'cancelled' }), 1);
      assert.equal(await Home.countDocuments({ status: 'archived' }), 1);
    } finally {
      if (server) {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
      }
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
