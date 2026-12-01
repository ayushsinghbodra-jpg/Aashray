const r = require('express').Router(),
  bcrypt = require('bcryptjs'),
  crypto = require('node:crypto');
const User = require('../models/user'),
  Booking = require('../models/booking');
const { authenticated, verified, limit } = require('../lib/access');
const { field, requireThat } = require('../lib/domain');
const factor = require('../lib/two-factor');
r.get('/profiles/:id', async (req, res) => {
  const profile = await User.findOne({
    _id: req.params.id,
    disabledAt: null,
  }).select('firstName about languages verifiedAt userType');
  requireThat(profile, 'Profile unavailable.', 404);
  const recognition =
    profile.userType === 'host'
      ? await require('../lib/host-recognition').hostRecognition(profile._id)
      : null;
  res.render('profile', { profile, recognition });
});
r.get('/protection', (req, res) => {
  const damage = require('../lib/damage');
  res.render('protection', { damageWindow: damage.windowDays(), damageCap: damage.capMinor() / 100 });
});
r.use('/settings', authenticated);
r.post(
  '/settings/gift',
  verified,
  limit('redeem-gift', 10, 60000),
  async (req, res) => {
    await require('../lib/credits').claim(req.user._id, req.body.code);
    res.redirect(303, '/settings');
  }
);
r.get('/settings', async (req, res) =>
  res.render('settings', {
    setup: null,
    codes: null,
    wallet: await require('../lib/credits').Wallet.findById(req.user._id),
  })
);
r.post('/settings/profile', async (req, res) => {
  await User.updateOne(
    { _id: req.user._id },
    {
      $set: {
        firstName: field(req.body.firstName, 80),
        about: field(req.body.about || '', 600, false),
        languages: field(req.body.languages || '', 160, false),
        quickReply: field(req.body.quickReply || '', 500, false),
        reminders: req.body.reminders === 'on',
      },
    }
  );
  res.redirect(303, '/settings');
});
r.post('/settings/verification-demo', verified, async (req, res) => {
  await User.updateOne(
    { _id: req.user._id },
    { $set: { verificationDemoAt: new Date() } }
  );
  res.redirect(303, '/settings');
});
r.get('/settings/export', async (req, res) => {
  const account = await User.findById(req.user._id).select(
    'firstName lastName about languages email userType termsAcceptedAt favourites'
  );
  const { Message, Notice, PriceWatch } = require('../models/community');
  const collections = {
    reservations: Booking.find({
      $or: [{ userId: req.user._id }, { hostId: req.user._id }],
    }).select('snapshot status checkInDate checkOutDate numberOfGuests'),
    wishlists: require('./wishlists')
      .List.find({ owner: req.user._id })
      .select('name homes'),
    messages: Message.find({ author: req.user._id }).select(
      'text createdAt threadId'
    ),
    listings: require('../models/home')
      .find({ hostId: req.user._id })
      .select('houseName description location status nightlyMinor photos'),
    notifications: Notice.find({ userId: req.user._id }).select(
      'text path read createdAt'
    ),
    priceAlerts: PriceWatch.find({ userId: req.user._id }).select(
      'homeId threshold'
    ),
    reports: require('../models/operations')
      .Report.find({ userId: req.user._id })
      .select('message status createdAt'),
  };
  res.type('application/json').attachment('aashray-account.json');
  async function write(chunk) {
    if (res.destroyed) throw Error('Download closed');
    if (!res.write(chunk))
      await new Promise((resolve) => {
        const done = () => {
          res.off('close', done);
          res.off('drain', done);
          resolve();
        };
        res.once('close', done);
        res.once('drain', done);
      });
  }
  await write('{"account":' + JSON.stringify(account));
  for (const [key, query] of Object.entries(collections)) {
    await write(',"' + key + '":[');
    let first = true;
    for await (const row of query.lean().cursor()) {
      await write((first ? '' : ',') + JSON.stringify(row));
      first = false;
    }
    await write(']');
  }
  res.end('}');
});
r.post(
  '/settings/security',
  verified,
  limit('security-settings', 12, 900000),
  async (req, res) => {
    const u = await User.findById(req.user._id).select('+password +otpSecret');
    requireThat(
      typeof req.body.password === 'string' &&
        (await bcrypt.compare(req.body.password, u.password)),
      'Check your current password.',
      403
    );
    const action = req.body.action;
    if (action === 'setup') {
      requireThat(
        !u.hasTwoFactor,
        'Two-factor authentication is already active.',
        409
      );
      const secret = factor.newSecret();
      req.session.otpSetup = {
        secret: factor.seal(secret),
        until: Date.now() + 600000,
      };
      return res.render('settings', { setup: secret, codes: null });
    }
    let codes = null;
    if (action === 'enable') {
      const setup = req.session.otpSetup;
      requireThat(
        !u.hasTwoFactor && setup && setup.until > Date.now(),
        'Start setup again.',
        409
      );
      const step = factor.counter(factor.open(setup.secret), req.body.code);
      requireThat(step !== null, 'Check your authenticator code.');
      codes = Array.from({ length: 8 }, () =>
        crypto.randomBytes(10).toString('hex')
      );
      const result = await User.updateOne(
        { _id: u._id, version: u.version, hasTwoFactor: { $ne: true } },
        {
          $inc: { version: 1 },
          $set: {
            hasTwoFactor: true,
            otpSecret: setup.secret,
            otpCounter: step,
            recoveryCodes: codes.map(factor.hash),
          },
        }
      );
      requireThat(result.modifiedCount, 'Security settings changed.', 409);
      delete req.session.otpSetup;
    } else {
      requireThat(
        action === 'disable' &&
          u.hasTwoFactor &&
          (await factor.consume(u, req.body.code)),
        'A valid authenticator or recovery code is required.',
        403
      );
      const result = await User.updateOne(
        { _id: u._id, version: u.version },
        {
          $inc: { version: 1 },
          $set: { hasTwoFactor: false },
          $unset: { otpSecret: 1, otpCounter: 1, recoveryCodes: 1 },
        }
      );
      requireThat(result.modifiedCount, 'Security settings changed.', 409);
    }
    req.session.version = u.version + 1;
    req.user.hasTwoFactor = action === 'enable';
    res.render('settings', { setup: null, codes });
  }
);
r.post(
  '/settings/delete',
  verified,
  limit('account-closure', 5, 900000),
  async (req, res) => {
    const user = await User.findById(req.user._id).select(
      '+password +otpSecret'
    );
    requireThat(
      req.body.confirm === 'delete' &&
        typeof req.body.password === 'string' &&
        (await bcrypt.compare(req.body.password, user.password)) &&
        (await factor.consume(user, req.body.code)),
      'Verify your password and deletion confirmation.',
      403
    );
    await require('mongoose').connection.transaction(async (session) => {
      const id = user._id,
        Home = require('../models/home'),
        { Wallet, Gift } = require('../lib/credits');
      requireThat(
        !(await Booking.exists({
          $or: [{ userId: id }, { hostId: id }],
          status: {
            $in: [
              'requested',
              'pending',
              'confirmed',
              'checked-in',
              'disputed',
            ],
          },
        }).session(session)),
        'Contact support to resolve active trips before closing this account.',
        409
      );
      requireThat(
        !(await Home.exists({
          hostId: id,
          status: { $in: ['published', 'draft'] },
        }).session(session)),
        'Archive your listings before closing this account.',
        409
      );
      requireThat(
        !(await Wallet.exists({ _id: id, balance: { $gt: 0 } }).session(
          session
        )),
        'Contact support about your remaining gift balance.',
        409
      );
      const closed = await User.updateOne(
        { _id: id, version: user.version, disabledAt: null },
        {
          $inc: { version: 1 },
          $set: {
            disabledAt: new Date(),
            email: user.id + '@closed.invalid',
            password: crypto.randomBytes(64).toString('hex'),
            firstName: 'Former member',
            favourites: [],
            reminders: false,
            hasTwoFactor: false,
          },
          $unset: Object.fromEntries(
            [
              'lastName',
              'about',
              'languages',
              'quickReply',
              'verifiedAt',
              'verifyHash',
              'resetHash',
              'otpSecret',
              'otpCounter',
              'recoveryCodes',
              'verificationDemoAt',
            ].map((key) => [key, 1])
          ),
        },
        { session }
      );
      requireThat(
        closed.modifiedCount,
        'Account settings changed. Sign in again.',
        409
      );
      await require('./wishlists').List.deleteMany({ owner: id }, { session });
      await require('../models/community').PriceWatch.deleteMany(
        { userId: id },
        { session }
      );
      await require('../models/community').Notice.deleteMany(
        { userId: id },
        { session }
      );
      await require('./extras').Offering.deleteMany({ owner: id }, { session });
      await Home.updateMany(
        { cohosts: id },
        { $pull: { cohosts: id } },
        { session }
      );
      await Gift.deleteMany({ recipient: id, claimedAt: null }, { session });
      await require('../models/operations').Job.deleteMany(
        { kind: 'email', 'payload.to': user.email },
        { session }
      );
    });
    await new Promise((resolve, reject) =>
      req.session.destroy((err) => (err ? reject(err) : resolve()))
    );
    res.redirect(303, '/homes');
  }
);
module.exports = r;
