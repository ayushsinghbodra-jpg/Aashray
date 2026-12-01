const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const session = require('express-session');
const secrets = require('../lib/secrets');
const payout = require('../lib/payout-provider');
const bulk = require('../lib/bulk-pricing');
const support = require('../lib/support');
const help = require('../lib/help');

const env = { DATA_ENCRYPTION_KEY: 'ab'.repeat(32) };
test('secrets: round trip, random nonce, tamper and context mismatch are detected', () => {
  const a = secrets.encrypt('123456789012', 'host1', env), b = secrets.encrypt('123456789012', 'host1', env);
  assert.notEqual(a, b, 'fresh nonce each time');
  assert.doesNotMatch(a, /123456789012/);
  assert.equal(secrets.decrypt(a, 'host1', env), '123456789012');
  assert.throws(() => secrets.decrypt(a, 'host2', env), 'bound to the owner it was written for');
  const parts = a.split('.');
  parts[3] = Buffer.from('tampered').toString('base64url');
  assert.throws(() => secrets.decrypt(parts.join('.'), 'host1', env));
  assert.throws(() => secrets.decrypt('garbage', '', env), /Unreadable/);
  assert.throws(() => secrets.decrypt(a, 'host1', { DATA_ENCRYPTION_KEY: 'cd'.repeat(32) }), 'wrong key');
});
test('secrets: key must be 64 hex chars; falls back to a session-derived key', () => {
  assert.throws(() => secrets.encrypt('x', '', { DATA_ENCRYPTION_KEY: 'short' }), /64 hex/);
  const derived = { SESSION_SECRET: 's'.repeat(40) };
  assert.equal(secrets.decrypt(secrets.encrypt('x', 'a', derived), 'a', derived), 'x');
  assert.throws(() => secrets.encrypt('x', '', {}), /No encryption key/);
});
test('payout: due 24 hours after check-in; bank details are validated; accounts are masked', () => {
  assert.equal(payout.dueAt({ checkInDate: new Date('2026-12-10T00:00:00Z') }).toISOString(), '2026-12-11T00:00:00.000Z');
  assert.deepEqual(payout.validateBank({ holder: ' Asha Rao ', account: '1234 5678 9012', ifsc: 'hdfc0001234' }), { holder: 'Asha Rao', account: '123456789012', ifsc: 'HDFC0001234' });
  for (const bad of [{ holder: 'A', account: '123456789012', ifsc: 'HDFC0001234' }, { holder: 'Asha', account: '12345', ifsc: 'HDFC0001234' }, { holder: 'Asha', account: '12345678901234567890', ifsc: 'HDFC0001234' }, { holder: 'Asha', account: '123456789012', ifsc: 'HDFC1001234' }, { holder: 'Asha<script>', account: '123456789012', ifsc: 'HDFC0001234' }, { holder: 'Asha', account: 'abcdefghi', ifsc: 'HDFC0001234' }])
    assert.throws(() => payout.validateBank(bad), (e) => e.status === 422, JSON.stringify(bad));
  assert.equal(payout.mask('123456789012'), '••••9012');
});
test('payout providers: ledger is simulated, fake records calls, unknown is refused', async () => {
  assert.equal((await payout.provider().payout({ last4: '1' }, { _id: 'b1' })).status, 'simulated');
  await payout.provider('fake').payout({ last4: '9012' }, { _id: 'b2' });
  assert.deepEqual(payout.fake.calls[0], ['9012', 'b2']);
  assert.throws(() => payout.provider('razorpayx'), /Unsupported/);
});
test('bulk pricing input is validated before touching the database', () => {
  const ok = { homeIds: ['a'.repeat(24), 'b'.repeat(24), 'a'.repeat(24)], start: '2026-12-20', end: '2027-01-05', rupees: '4500' };
  assert.deepEqual(bulk.parse(ok), { ids: ['a'.repeat(24), 'b'.repeat(24)], start: '2026-12-20', end: '2027-01-05', nightlyMinor: 450000 });
  assert.deepEqual(bulk.parse({ ...ok, homeIds: 'c'.repeat(24) }).ids, ['c'.repeat(24)], 'a single checkbox arrives as a string');
  for (const bad of [{ homeIds: [] }, { homeIds: ['nope'] }, { homeIds: Array(51).fill('a'.repeat(24)) }, { start: '2026-12-20', end: '2026-12-20' }, { start: '2026-12-20', end: '2028-12-20' }, { start: 'x', end: 'y' }, { rupees: '0' }, { rupees: '-5' }, { rupees: '1e9' }])
    assert.throws(() => bulk.parse({ ...ok, ...bad }), (e) => e.status === 422, JSON.stringify(bad).slice(0, 60));
});
test('bulk apply updates only owned listings with atomic overlap protection', async () => {
  const calls = [];
  const model = {
    find: () => ({ select: () => ({ lean: async () => [{ _id: 'a'.repeat(24), houseName: 'Mine' }, { _id: 'b'.repeat(24), houseName: 'Also mine' }] }) }),
    updateOne: async (filter, update) => (calls.push([filter, update]), { modifiedCount: filter._id === 'b'.repeat(24) ? 0 : 1 }),
  };
  const r = await bulk.apply('host1', { ids: ['a'.repeat(24), 'b'.repeat(24), 'c'.repeat(24)], start: '2026-12-20', end: '2027-01-05', nightlyMinor: 450000 }, model);
  assert.deepEqual(r.applied.map((x) => x.name), ['Mine']);
  assert.deepEqual(r.skipped.map((x) => x.reason.slice(0, 12)), ['Overlaps an ', 'Not one of y']);
  assert.equal(calls.length, 2, 'a foreign listing is never written');
  assert.equal(calls[0][0].hostId, 'host1');
  assert.ok(calls[0][0].rateRules.$not.$elemMatch, 'overlap is checked inside the update filter');
  assert.deepEqual(calls[0][0]['rateRules.99'], { $exists: false });
});
test('support: overdue means open, unanswered and past the target', () => {
  const created = new Date('2026-12-01T00:00:00Z');
  const t = (o) => ({ status: 'open', createdAt: created, ...o });
  assert.equal(support.overdue(t(), new Date('2026-12-02T23:00:00Z'), {}), false);
  assert.equal(support.overdue(t(), new Date('2026-12-03T01:00:00Z'), {}), true);
  assert.equal(support.overdue(t({ firstResponseAt: new Date() }), new Date('2027-01-01'), {}), false);
  assert.equal(support.overdue(t({ status: 'resolved' }), new Date('2027-01-01'), {}), false);
  assert.equal(support.overdue(t(), new Date('2026-12-01T05:00:00Z'), { STAYS_SUPPORT_SLA_HOURS: '4' }), true);
  assert.equal(support.respondedIn(t({ firstResponseAt: new Date('2026-12-01T06:20:00Z') })), 6);
  assert.equal(support.respondedIn(t()), null);
});
test('help center search matches questions and answers, and shows everything for short queries', () => {
  assert.equal(help.find('').length, help.topics.length);
  assert.equal(help.find('a').length, help.topics.length);
  const hit = help.find('cancellation deadline');
  assert.equal(hit.length, 1);
  assert.equal(hit[0].items.length, 1);
  assert.deepEqual(help.find('zzzzqqq'), []);
  assert.ok(help.find('seasons')[0].items[0].a.includes('Bulk pricing'));
});

test('PWA manifest, icons and help page are served', async (t) => {
  Object.assign(process.env, { SESSION_SECRET: 'x'.repeat(40), PUBLIC_ORIGIN: 'http://127.0.0.1', RELEASE_ID: 'r1' });
  const server = http.createServer(require('../app').createApp(new session.MemoryStore()));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const get = (p) => fetch('http://127.0.0.1:' + server.address().port + p);
  const m = await get('/manifest.webmanifest');
  assert.match(m.headers.get('content-type'), /manifest\+json/);
  const man = await m.json();
  assert.equal(man.display, 'standalone');
  assert.equal(man.start_url, '/homes');
  assert.ok(man.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable'));
  for (const icon of man.icons) assert.equal((await get(icon.src)).status, 200, icon.src);
  const page = await (await get('/auth/login')).text();
  assert.match(page, /rel="manifest"/);
  assert.match(page, /data-install/);
  const h = await get('/help?q=deposit');
  assert.equal(h.status, 200);
  assert.match(await h.text(), /No answers matched|Help center/);
  assert.match(await (await get('/help')).text(), /Booking and payment/);
});
