const { test } = require('node:test');
const assert = require('node:assert/strict');
const identity = require('../lib/identity');
const risk = require('../lib/risk');
const moderation = require('../lib/moderation');
const disputes = require('../lib/disputes');

test('identity state machine allows only defined transitions', () => {
  assert.equal(identity.next(undefined, 'pending'), 'pending');
  assert.equal(identity.next('pending', 'verified'), 'verified');
  assert.equal(identity.next('rejected', 'pending'), 'pending');
  for (const [from, to] of [['unverified', 'verified'], ['verified', 'pending'], ['pending', 'pending'], ['verified', 'rejected']])
    assert.throws(() => identity.next(from, to), (e) => e.status === 409);
});
test('identity gates are off by default and configurable', () => {
  const guest = { identity: { status: 'pending' } };
  assert.doesNotThrow(() => identity.assertCanBook(guest, 99999999, {}));
  assert.doesNotThrow(() => identity.assertCanHost(guest, {}));
  const env = { STAYS_ID_BOOKING_ABOVE_MINOR: '500000', STAYS_ID_HOSTS: 'true' };
  assert.doesNotThrow(() => identity.assertCanBook(guest, 500000, env));
  assert.throws(() => identity.assertCanBook(guest, 500001, env), (e) => e.status === 403);
  assert.doesNotThrow(() => identity.assertCanBook({ identity: { status: 'verified' } }, 900000, env));
  assert.throws(() => identity.assertCanHost(guest, env), (e) => e.status === 403);
  assert.doesNotThrow(() => identity.assertCanHost({ identity: { status: 'verified' } }, env));
  assert.equal(identity.bookingLimit({ STAYS_ID_BOOKING_ABOVE_MINOR: 'abc' }), null);
});
test('risk score adds rule weights and caps at 100', () => {
  const calm = { accountAgeDays: 90, totalMinor: 100000, bookingsLastDay: 0, failedPayments: 0, identity: 'verified' };
  assert.deepEqual(risk.score(calm), { score: 0, reasons: [] });
  const r = risk.score({ ...calm, accountAgeDays: 0.1, totalMinor: 6000000, bookingsLastDay: 4, failedPayments: 2, identity: 'unverified' });
  assert.deepEqual(r.reasons, ['new-account', 'high-value', 'rapid-bookings', 'failed-payments', 'unverified-id']);
  assert.equal(r.score, 100);
  assert.equal(risk.score({ ...calm, country: 'IN', homeCountry: 'ID' }).reasons[0], 'geo-mismatch');
});
test('risk review threshold is configurable', () => {
  assert.equal(risk.needsReview({ score: 50 }, {}), true);
  assert.equal(risk.needsReview({ score: 49 }, {}), false);
  assert.equal(risk.needsReview({ score: 49 }, { STAYS_RISK_THRESHOLD: '40' }), true);
});
test('moderation detects PII, off-platform payment and profanity', () => {
  const cases = {
    'mail me at jo@example.com': 'email',
    'jo [at] example.com': 'email',
    'call +91 98765 43210': 'phone',
    'see www.example.com/x': 'link',
    'pay me directly please': 'off-platform-payment',
    'send UPI to me': 'off-platform-payment',
    'text me on WhatsApp': 'off-platform-payment',
    'what the fuck': 'profanity',
  };
  for (const [text, kind] of Object.entries(cases)) assert.ok(moderation.scan(text).includes(kind), text);
  assert.deepEqual(moderation.scan('Lovely quiet cottage near the beach, 2 nights.'), []);
});
test('moderation enforce blocks unless the category is allowed', () => {
  assert.throws(() => moderation.enforce('write jo@example.com'), (e) => e.status === 422);
  assert.equal(moderation.enforce('write jo@example.com', { allow: ['email'] }), 'write jo@example.com');
  assert.throws(() => moderation.enforce('pay cash offline', { allow: ['email', 'phone', 'link'] }), (e) => e.status === 422);
});
test('dispute state machine: open -> evidence -> decided, never backwards', () => {
  assert.ok(disputes.canMove('open', 'evidence'));
  assert.ok(disputes.canMove('evidence', 'evidence'));
  assert.ok(disputes.canMove('evidence', 'decided'));
  assert.equal(disputes.canMove('decided', 'evidence'), false);
  assert.equal(disputes.canMove('evidence', 'open'), false);
  assert.throws(() => disputes.assertMove('decided', 'decided'), (e) => e.status === 409);
  assert.deepEqual(disputes.OUTCOMES, ['guest', 'host', 'split']);
});
test('dispute role is derived from the booking, never from input', () => {
  const b = { userId: 'g1', hostId: 'h1' };
  assert.equal(disputes.role(b, 'g1'), 'guest');
  assert.equal(disputes.role(b, 'h1'), 'host');
  assert.equal(disputes.role(b, 'x'), null);
});

// ---- views ----
const path = require('node:path');
const ejs = require('ejs');
const { money, today } = require('../lib/domain');
const base = {
  discovery: require('../lib/discovery'), pageTitle: 'Aashray', locale: 'en', t: (l) => l,
  currentPage: '', money, today, csrf: 'csrf-test', isLoggedIn: true, userType: 'guest',
  user: { email: 'a@example.test', userType: 'guest', identity: { status: 'pending' } },
  errors: [], oldInput: {}, error: null,
};
const render = (name, data = {}) =>
  ejs.renderFile(path.join(__dirname, '../../frontend/views', name + '.ejs'), { ...base, ...data });
test('dispute page shows evidence form until decided, then the decision', async () => {
  const d = { id: 'd1', status: 'evidence', bookingId: 'b1', reason: 'Door was locked', evidence: [{ role: 'guest', at: new Date(), text: 'photo note' }], decision: {} };
  const open = await render('store/dispute', { d });
  assert.match(open, /Door was locked/);
  assert.match(open, /action="\/disputes\/d1\/evidence"/);
  const done = await render('store/dispute', { d: { ...d, status: 'decided', decision: { outcome: 'split', note: 'Half refund' } } });
  assert.doesNotMatch(done, /\/evidence"/);
  assert.match(done, /split/);
});
test('account page shows identity status and request button only when allowed', async () => {
  assert.match(await render('account'), /Status: <strong>pending<\/strong>/);
  assert.doesNotMatch(await render('account'), /identity\/start/);
  const rej = await render('account', { user: { ...base.user, identity: { status: 'rejected' } } });
  assert.match(rej, /action="\/identity\/start"/);
});
test('admin page lists risk, identity and dispute queues', async () => {
  const html = await render('admin', {
    reports: [], log: [], failed: [], row: null, issueKey: 'x'.repeat(36), searched: false, page: 1, more: false,
    risks: [{ id: 'f1', bookingId: 'b1', score: 70, reasons: ['high-value', 'new-account'] }],
    pendingIds: [{ id: 'u1', firstName: 'Asha', email: 'asha@example.test' }],
    openDisputes: [{ id: 'd1', status: 'open', reason: 'Dirty', evidence: [] }],
  });
  assert.match(html, /score 70 · high-value, new-account/);
  assert.match(html, /action="\/admin\/identity"/);
  assert.match(html, /action="\/admin\/dispute"/);
});
