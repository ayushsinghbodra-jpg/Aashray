const { test } = require('node:test');
const assert = require('node:assert/strict');
const { privateAddress, assertPublicUrl, fetchCalendar } = require('../lib/safe-fetch');
const sync = require('../lib/calendar-sync');
const Home = require('../models/home');

test('private, loopback, link-local and metadata addresses are rejected', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1'])
    assert.equal(privateAddress(ip), true, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '2606:4700::1111']) assert.equal(privateAddress(ip), false, ip);
});
test('calendar URLs must be public https host names', async () => {
  const pub = async () => [{ address: '93.184.216.34' }];
  const priv = async () => [{ address: '10.0.0.5' }];
  assert.ok(await assertPublicUrl('https://cal.example.com/a.ics', pub));
  for (const bad of ['http://cal.example.com/a.ics', 'ftp://x.test/a', 'https://user:pw@cal.example.com/a', 'https://cal.example.com:8443/a', 'https://127.0.0.1/a', 'https://[::1]/a', 'not a url'])
    await assert.rejects(() => assertPublicUrl(bad, pub), (e) => e.status === 422, bad);
  await assert.rejects(() => assertPublicUrl('https://rebind.example.com/a', priv), (e) => e.status === 422);
  await assert.rejects(() => assertPublicUrl('https://mixed.example.com/a', async () => [{ address: '8.8.8.8' }, { address: '10.0.0.1' }]), (e) => e.status === 422);
});
const body = (text) => new Response(text);
test('fetchCalendar enforces size and status limits and never follows redirects', async () => {
  const lookup = async () => [{ address: '93.184.216.34' }];
  assert.equal(await fetchCalendar('https://c.example.com/a', { lookup, fetchImpl: async () => body('BEGIN:VCALENDAR') }), 'BEGIN:VCALENDAR');
  await assert.rejects(() => fetchCalendar('https://c.example.com/a', { lookup, fetchImpl: async () => body('x'.repeat(30000)) }), (e) => e.status === 422);
  await assert.rejects(() => fetchCalendar('https://c.example.com/a', { lookup, fetchImpl: async () => new Response('no', { status: 500 }) }), (e) => e.status === 502);
  let init;
  await fetchCalendar('https://c.example.com/a', { lookup, fetchImpl: async (u, i) => ((init = i), body('ok')) });
  assert.equal(init.redirect, 'error');
});
test('sync outcome resets on success, backs off on failure and alerts exactly once at 3', () => {
  const now = new Date('2026-12-01T00:00:00Z');
  const ok = sync.outcome({ failures: 2 }, null, now);
  assert.equal(ok.failures, 0);
  assert.equal(ok.nextAt - now, 30 * 60000);
  const f1 = sync.outcome({ failures: 0 }, Error('boom'), now);
  const f2 = sync.outcome({ failures: 1 }, Error('boom'), now);
  const f3 = sync.outcome({ failures: 2 }, Error('boom'), now);
  const f4 = sync.outcome({ failures: 3 }, Error('boom'), now);
  assert.deepEqual([f1.alert, f2.alert, f3.alert, f4.alert], [false, false, true, false]);
  assert.ok(f2.nextAt > f1.nextAt && f4.nextAt - now <= 6 * 3600000);
});
test('syncOne applies parsed days, records failure and is idle when nothing is due', async (t) => {
  const home = { id: 'h1', _id: 'h1', hostId: 'u1', houseName: 'Cottage', timezone: 'Asia/Kolkata', icalUrl: 'https://c.example.com/a.ics', icalSync: { failures: 0 } };
  const updates = [];
  t.mock.method(Home, 'updateOne', async (f, u) => updates.push(u.$set.icalSync));
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const ics = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART;VALUE=DATE:' + day(30).replaceAll('-', '') + '\r\nDTEND;VALUE=DATE:' + day(32).replaceAll('-', '') + '\r\nEND:VEVENT\r\nEND:VCALENDAR';
  t.mock.method(Home, 'findOneAndUpdate', async () => home);
  let applied;
  assert.equal(await sync.syncOne({ fetchText: async () => ics, apply: async (h, days) => (applied = days) }), 'synced');
  assert.deepEqual(applied, [day(30), day(31)]);
  assert.equal(updates.at(-1).failures, 0);
  assert.equal(await sync.syncOne({ fetchText: async () => ics, apply: async () => { throw Object.assign(Error('Import overlaps'), { status: 409 }); } }), 'failed');
  assert.equal(updates.at(-1).failures, 1);
  assert.match(updates.at(-1).lastError, /overlaps/);
  assert.equal(await sync.syncOne({ fetchText: async () => 'garbage', apply: async () => {} }), 'failed');
  t.mock.method(Home, 'findOneAndUpdate', async () => null);
  assert.equal(await sync.syncOne(), 'idle');
});
