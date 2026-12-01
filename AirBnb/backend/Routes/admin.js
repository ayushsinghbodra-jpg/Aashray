const r = require('express').Router(),
  { authenticated, verified, limit } = require('../lib/access');
const { requireThat, integer, field } = require('../lib/domain'),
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
  const { RiskFlag, Dispute } = require('../models/trust');
  const risks = await RiskFlag.find({ status: 'queued' }).sort({ score: -1 }).limit(20);
  const pendingIds = await require('../models/user').find({ 'identity.status': 'pending' }).select('firstName email').limit(20);
  const openDisputes = await Dispute.find({ status: { $ne: 'decided' } }).sort({ _id: -1 }).limit(20);
  const slaOverdue = (id) => reports.some((x) => String(x._id) === String(id) && require('../lib/support').overdue(x));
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
    slaOverdue,
    risks,
    pendingIds,
    openDisputes,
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
r.post('/support/reply', limit('admin-support', 40, 60000), async (req, res) => {
  const text = field(req.body.text, 2000);
  const report = await Report.findOneAndUpdate(
    { _id: req.body.id, status: { $ne: 'resolved' } },
    { $set: { status: 'answered' }, $push: { replies: { by: 'staff', text, at: new Date() } } },
    { returnDocument: 'before' }
  );
  requireThat(report, 'Request not found or already resolved.', 404);
  if (!report.firstResponseAt) await Report.updateOne({ _id: report._id, firstResponseAt: null }, { $set: { firstResponseAt: new Date() } });
  if (report.userId)
    await require('../models/community').Notice.create([{ userId: report.userId, text: 'Support replied to your request', path: '/support/' + report.id }]);
  await Audit.create({ actor: req.user._id, action: 'support-reply', subject: report._id, reason: text.slice(0, 200) });
  res.redirect(303, '/admin');
});
r.post('/risk', limit('admin-risk', 25, 60000), async (req, res) => {
  const { RiskFlag } = require('../models/trust');
  requireThat(['cleared', 'rejected'].includes(req.body.decision), 'Choose cleared or rejected.');
  const reason = field(req.body.reason, 2000);
  const done = await RiskFlag.updateOne(
    { _id: req.body.id, status: 'queued' },
    { $set: { status: req.body.decision, reviewedBy: req.user._id, reviewedAt: new Date() } }
  );
  requireThat(done.matchedCount, 'Flag already reviewed.', 409);
  await Audit.create({ actor: req.user._id, action: 'risk-' + req.body.decision, subject: req.body.id, reason });
  res.redirect(303, '/admin');
});
r.post('/identity', limit('admin-identity', 25, 60000), async (req, res) => {
  const reason = field(req.body.reason, 2000);
  await require('../lib/identity').decide(require('../models/user'), req.body.id, req.body.decision);
  await Audit.create({ actor: req.user._id, action: 'identity-' + req.body.decision, subject: req.body.id, reason });
  res.redirect(303, '/admin');
});
r.post('/dispute', limit('admin-dispute', 25, 60000), async (req, res) => {
  const { Dispute } = require('../models/trust');
  const disputes = require('../lib/disputes');
  requireThat(disputes.OUTCOMES.includes(req.body.outcome), 'Choose guest, host or split.');
  const note = field(req.body.note, 2000);
  const done = await Dispute.updateOne(
    { _id: req.body.id, status: { $in: ['open', 'evidence'] } },
    { $set: { status: 'decided', decision: { outcome: req.body.outcome, note, by: req.user._id, at: new Date() } } }
  );
  requireThat(done.matchedCount, 'Dispute already decided.', 409);
  await Audit.create({ actor: req.user._id, action: 'dispute-' + req.body.outcome, subject: req.body.id, reason: note });
  res.redirect(303, '/admin');
});
module.exports = r;
