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
for (const width of [375, 768, 1280])
  test(
    'browser exercises two hosts, a guest, actual account links and provider failures at ' +
      width +
      'px',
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
      const originalFetch = global.fetch;
      const originalFind = Home.findOne;
      delete process.env.STAYS_PAYMENTS;
      try {
        await migrate(mongoose.connection.db, {}, true);
        process.env.SESSION_SECRET = randomUUID();
        const app = createApp(new (require('express-session').MemoryStore)());
        // The test inbox exists only in this isolated test process.
        Home.findOne = function (query, ...args) {
          if (query?._id === 'ffffffffffffffffffffffff')
            throw Error('Fixture storage unavailable');
          return originalFind.call(this, query, ...args);
        };
        const harness = require('express')();
        harness.get('/fixture-mail/:email', async (req, res) => {
          const job = await Job.findOne({
            kind: 'email',
            'payload.to': req.params.email,
          }).sort({ _id: -1 });
          res.json(job?.payload || {});
        });
        // Only the disposable browser harness can enable the fake merchant.
        harness.post('/fixture-reviewed-host', async (req, res) => {
          const host = await User.findOne({ email: 'host@example.test' });
          const reviewed = {
            hostId: host._id,
            status: 'completed',
            checkOutDate: new Date(Date.now() - 86400000),
            reviewsVisible: true,
            guestReview: {
              accuracy: 5,
              cleanliness: 5,
              value: 5,
              communication: 5,
            },
          };
          await Booking.collection.insertMany(
            Array.from({ length: 10 }, () => ({ ...reviewed }))
          );
          res.json({ path: '/profiles/' + host.id });
        });
        harness.post('/fixture-merchant', (req, res) => {
          process.env.STAYS_PAYMENTS = 'razorpay-test';
          process.env.RAZORPAY_KEY_ID = 'rzp_test_fixture';
          process.env.RAZORPAY_KEY_SECRET = 'fixture';
          process.env.RAZORPAY_WEBHOOK_SECRET = 'fixture-hook';
          global.fetch = async (url, options) => {
            assert.ok(url.startsWith('https://api.razorpay.com/v1/'));
            const body = JSON.parse(options.body || '{}');
            if (url.includes('?reference_id='))
              return Response.json({ payment_links: [] });
            if (url.endsWith('/payment_links'))
              return Response.json({
                ...body,
                status: 'created',
                short_url: 'https://rzp.io/fixture/' + body.reference_id,
              });
            if (url.endsWith('/refund'))
              return Response.json({
                id: 'rfnd_fixture',
                payment_id: 'pay_browser',
                amount: body.amount,
                status: 'processed',
              });
            throw Error('Unexpected fixture request');
          };
          res.sendStatus(204);
        });
        harness.post('/fixture-refund', async (req, res) => {
          await require('../../lib/payments').processRefund('pay_browser');
          res.sendStatus(204);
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
        harness.use(async (req, res, next) => {
          if (req.path === '/admin') {
            const operator = await User.findOne({
              email: 'other@example.test',
              verifiedAt: { $ne: null },
            });
            process.env.STAYS_ADMIN_IDS = operator?.id || '';
          }
          next();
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
            [
              path.join(__dirname, 'journey.py'),
              process.env.PUBLIC_ORIGIN,
              String(width),
            ],
            { stdio: 'inherit' }
          );
          child.on('error', reject);
          child.on('exit', (code) =>
            code === 0
              ? resolve()
              : reject(Error('Browser journey failed: ' + code))
          );
        });
        assert.equal(
          await User.countDocuments({ verifiedAt: { $ne: null } }),
          2
        );
        assert.equal(await Booking.countDocuments({ status: 'cancelled' }), 1);
        assert.equal(await Home.countDocuments({ status: 'archived' }), 1);
      } finally {
        Home.findOne = originalFind;
        global.fetch = originalFetch;
        delete process.env.STAYS_PAYMENTS;
        if (server) {
          server.closeAllConnections();
          await new Promise((resolve) => server.close(resolve));
        }
        await mongoose.connection.dropDatabase();
        await mongoose.disconnect();
      }
    }
  );
