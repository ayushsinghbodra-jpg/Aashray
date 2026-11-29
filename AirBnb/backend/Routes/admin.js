const r = require('express').Router(),
  { authenticated, verified, limit } = require('../lib/access');
const { requireThat, integer } = require('../lib/domain'),
  { Audit, Report } = require('../models/operations');
r.use(authenticated, verified, (req, res, next) => {
  requireThat(
    (process.env.STAYS_ADMIN_IDS || '').split(',').includes(req.user.id),
    'Page unavailable.',
    404
  );
  next();
});
r.get('/', async (req, res) => {
  const page = integer(req.query.page || 1, 1, 10000);
  const reports = await Report.find({ status: 'open' })
    .sort({ _id: -1 })
    .skip((page - 1) * 20)
    .limit(20);
  const log = await Audit.find()
    .sort({ _id: -1 })
    .skip((page - 1) * 20)
    .limit(20);
  const failed = await require('../models/operations')
    .Job.find({ deadAt: { $type: 'date' } })
    .select('kind deadAt')
    .sort({ _id: -1 })
    .skip((page - 1) * 20)
    .limit(20);
  let row;
  if (req.query.id) {
    const allowed = {
      user: [require('../models/user'), 'firstName email disabledAt'],
      listing: [require('../models/home'), 'houseName status hostId'],
      booking: [
        require('../models/booking'),
        'status homeId userId snapshot.totalMinor',
      ],
    };
    requireThat(
      Object.hasOwn(allowed, req.query.kind),
      'Choose a lookup type.'
    );
    const [model, fields] = allowed[req.query.kind];
    row = await model.findById(req.query.id).select(fields).lean();
    await Audit.create({
      actor: req.user._id,
      action: 'lookup-' + req.query.kind,
      subject: req.query.id,
    });
  }
  res.render('admin', {
    reports,
    log,
    failed,
    row,
    issueKey: require('crypto').randomUUID(),
    searched: Boolean(req.query.id),
    page,
    more: Math.max(reports.length, log.length, failed.length) === 20,
  });
});
r.post('/gift', limit('issue-test-gift', 10, 60000), async (req, res) => {
  const { Gift, digest } = require('../lib/credits');
  requireThat(
    typeof req.body.issueKey === 'string' &&
      /^[a-f0-9-]{36}$/.test(req.body.issueKey),
    'Reload the issue form.'
  );
  const amount = integer(req.body.rupees, 1, 100000) * 100,
    recipient = req.body.recipient;
  const code = require('crypto')
    .createHmac('sha256', process.env.SESSION_SECRET)
    .update('gift:' + req.user.id + ':' + req.body.issueKey)
    .digest('hex')
    .slice(0, 40);
  await require('mongoose').connection.transaction(async (session) => {
    requireThat(
      await require('../models/user')
        .exists({ _id: recipient, disabledAt: null })
        .session(session),
      'Recipient unavailable.',
      404
    );
    const issued = await Gift.findOneAndUpdate(
      { _id: digest(code) },
      { $setOnInsert: { amount, recipient } },
      { upsert: true, session, returnDocument: 'before' }
    );
    if (issued) {
      requireThat(
        issued.amount === amount && String(issued.recipient) === recipient,
        'This issue request belongs to another gift.',
        409
      );
      return;
    }
    await Audit.create(
      [
        {
          actor: req.user._id,
          action: 'issue-test-gift',
          subject: recipient,
          reason: 'INR ' + amount / 100,
        },
      ],
      { session }
    );
  });
  res.render('message', {
    title: 'Test gift issued',
    message:
      'Give this one-time code privately to the selected recipient: ' + code,
  });
});
r.post('/action', limit('admin-action', 25, 60000), async (req, res) => {
  await require('../scripts/operator').operate(
    req.user._id,
    req.body.action,
    req.body.id,
    req.body.reason
  );
  res.redirect(303, '/admin');
});
module.exports = r;
