const { test } = require('node:test');
const assert = require('node:assert/strict');
const { log, clean } = require('../lib/log');
const monitoring = require('../lib/monitoring');
const gst = require('../lib/gst');
const fx = require('../lib/fx');
const { quote } = require('../lib/domain');

test('log lines are JSON with timestamp, level, release and redacted secrets', () => {
  let line;
  process.env.RELEASE_ID = 'abc123';
  log.info('thing', { requestId: 'r1', password: 'hunter2', 'x-api-key': 'k', note: 'n', err: Error('boom') }, (l) => (line = l));
  const o = JSON.parse(line);
  assert.equal(o.event, 'thing');
  assert.equal(o.level, 'info');
  assert.equal(o.release, 'abc123');
  assert.equal(o.requestId, 'r1');
  assert.equal(o.password, '[redacted]');
  assert.equal(o['x-api-key'], '[redacted]');
  assert.deepEqual(o.err, { name: 'Error', message: 'boom' });
  assert.ok(Date.parse(o.ts));
  assert.equal(clean({ a: 'x'.repeat(900) }).a.length, 500);
  delete process.env.RELEASE_ID;
});
test('sentry reporting is off without a DSN and never calls the network', async () => {
  monitoring.reset();
  assert.equal(await monitoring.capture(Error('x'), {}, { env: {}, fetchImpl: () => assert.fail() }), false);
  assert.equal(await monitoring.capture(Error('x'), {}, { env: { SENTRY_DSN: 'not a dsn' }, fetchImpl: () => assert.fail() }), false);
});
test('sentry events carry the error and request id but no request data, with dedupe and flood limits', async () => {
  monitoring.reset();
  const env = { SENTRY_DSN: 'https://abc123@o1.ingest.sentry.io/4507', RELEASE_ID: 'r9', NODE_ENV: 'production' };
  const sent = [];
  const fetchImpl = async (url, init) => (sent.push({ url, init }), { ok: true });
  assert.equal(await monitoring.capture(Object.assign(Error('db exploded'), { name: 'MongoError' }), { requestId: 'req-1', route: '/book', status: 500 }, { env, fetchImpl, now: 1000 }), true);
  assert.equal(sent[0].url, 'https://o1.ingest.sentry.io/api/4507/envelope/');
  assert.match(sent[0].init.headers['X-Sentry-Auth'], /sentry_key=abc123/);
  const [, , eventLine] = sent[0].init.body.split('\n');
  const ev = JSON.parse(eventLine);
  assert.equal(ev.release, 'r9');
  assert.equal(ev.tags.request_id, 'req-1');
  assert.equal(ev.exception.values[0].type, 'MongoError');
  assert.doesNotMatch(sent[0].init.body, /cookie|password|authorization/i);
  const again = () => Object.assign(Error('db exploded'), { name: 'MongoError' });
  assert.equal(await monitoring.capture(again(), { route: '/book' }, { env, fetchImpl, now: 2000 }), false, 'duplicate within a minute');
  assert.equal(await monitoring.capture(again(), { route: '/book' }, { env, fetchImpl, now: 62000 }), true, 'allowed again later');
  let n = 0;
  for (let i = 0; i < 40; i++) if (await monitoring.capture(Error('e' + i), { route: '/x' }, { env, fetchImpl, now: 70000 })) n++;
  assert.ok(n <= 19, 'flood guard caps a minute at 20 events: ' + n);
  assert.equal(await monitoring.capture(Error('net'), { route: '/net' }, { env, fetchImpl: async () => { throw Error('offline'); }, now: 200000 }), false);
});
const cfg = JSON.stringify({ slabs: [{ maxNightlyMinor: 100000, bps: 0 }, { maxNightlyMinor: 750000, bps: 1200 }, { bps: 1800 }], states: { KA: { slabs: [{ bps: 500 }] } } });
test('GST slabs pick the rate from the declared nightly tariff, states override, no config means flat rate', () => {
  const env = { STAYS_GST_CONFIG: cfg };
  assert.equal(gst.bpsFor({ nightlyMinor: 100000 }, env), 0);
  assert.equal(gst.bpsFor({ nightlyMinor: 100001 }, env), 1200);
  assert.equal(gst.bpsFor({ nightlyMinor: 750000 }, env), 1200);
  assert.equal(gst.bpsFor({ nightlyMinor: 750001 }, env), 1800);
  assert.equal(gst.bpsFor({ nightlyMinor: 900000, state: 'KA' }, env), 500);
  assert.equal(gst.bpsFor({ nightlyMinor: 900000, state: 'GA' }, env), 1800);
  assert.equal(gst.bpsFor({ nightlyMinor: 900000 }, {}), null);
});
test('GST config is validated so a typo fails at startup', () => {
  const bad = (c) => assert.throws(() => gst.parse({ STAYS_GST_CONFIG: typeof c === 'string' ? c : JSON.stringify(c) }));
  bad('{nope');
  bad({ slabs: [] });
  bad({ slabs: [{ maxNightlyMinor: 100, bps: 12000 }, { bps: 0 }] });
  bad({ slabs: [{ maxNightlyMinor: 500, bps: 1 }, { maxNightlyMinor: 400, bps: 2 }, { bps: 3 }] });
  bad({ slabs: [{ bps: 1 }, { bps: 2 }] });
  bad({ slabs: [{ bps: 0 }], states: { ZZ: { slabs: [{ bps: 0 }] } } });
  assert.ok(gst.parse({ STAYS_GST_CONFIG: cfg }));
  assert.equal(gst.parse({}), null);
});
test('quote applies the state/slab rate and records the state; flat rate still works', () => {
  const home = { houseName: 'h', location: 'Goa', nightlyMinor: 500000, capacity: 4, currency: 'INR', timezone: 'Asia/Kolkata', gstState: 'KA' };
  const input = { checkInDate: '2099-03-10', checkOutDate: '2099-03-12', numberOfGuests: '2' };
  const keep = { c: process.env.STAYS_GST_CONFIG, b: process.env.STAYS_GST_BPS };
  try {
    process.env.STAYS_GST_CONFIG = cfg;
    const s = quote(home, input).snapshot;
    assert.equal(s.gstBps, 500);
    assert.equal(s.gstState, 'KA');
    assert.equal(s.gstMinor, Math.round((1000000 * 500) / 10000));
    delete process.env.STAYS_GST_CONFIG;
    process.env.STAYS_GST_BPS = '1200';
    assert.equal(quote({ ...home, gstState: undefined }, input).snapshot.gstBps, 1200);
  } finally {
    for (const [k, v] of [['STAYS_GST_CONFIG', keep.c], ['STAYS_GST_BPS', keep.b]]) v === undefined ? delete process.env[k] : (process.env[k] = v);
  }
});
test('fx converts for display only, labels amounts approximate, ignores bad rates', async () => {
  fx.resetCache();
  const table = await fx.rates({ env: { FX_RATES: '{"USD":0.012,"EUR":0,"XXX":5,"GBP":"x"}' } });
  assert.deepEqual(table, { USD: 0.012 });
  assert.equal(fx.convert(1000000, 'USD', table), 12000);
  assert.equal(fx.convert(1000000, 'EUR', table), null);
  assert.equal(fx.convert(555, 'INR', table), 555);
  assert.equal(fx.approx(1000000, 'USD', table), '≈ $120.00');
  assert.equal(fx.approx(1000000, 'INR', table), '');
  assert.equal(fx.approx(1000000, 'EUR', table), '');
  assert.equal(fx.choose('USD'), 'USD');
  assert.equal(fx.choose('<script>'), 'INR');
});
test('fx http provider caches, merges over static rates and falls back when the service fails', async () => {
  fx.resetCache();
  let calls = 0;
  const ok = async () => (calls++, { ok: true, json: async () => ({ rates: { USD: 0.013, EUR: 0.011 } }) });
  const env = { FX_RATES: '{"GBP":0.0095,"USD":0.5}', FX_RATES_URL: 'https://fx.example.test/latest' };
  assert.deepEqual(await fx.rates({ env, fetchImpl: ok, now: 1000 }), { GBP: 0.0095, USD: 0.013, EUR: 0.011 });
  await fx.rates({ env, fetchImpl: ok, now: 2000 });
  assert.equal(calls, 1, 'cached');
  const down = async () => { throw Error('down'); };
  assert.equal((await fx.rates({ env, fetchImpl: down, now: 1000 + 7 * 3600000 })).USD, 0.013, 'stale beats nothing');
  fx.resetCache();
  assert.deepEqual(await fx.rates({ env, fetchImpl: down }), { GBP: 0.0095, USD: 0.5 });
});

const { build } = require('../../../ops/alertmanager-config');
test('alertmanager config is built only from the configured channels', () => {
  assert.throws(() => build({}), /at least one alert channel/);
  assert.throws(() => build({ ALERT_EMAIL_TO: 'a@b.test' }), /SMTP_HOST/);
  const slack = build({ SLACK_WEBHOOK_URL: 'https://hooks.slack.test/x' });
  assert.match(slack, /receiver: slack/);
  assert.doesNotMatch(slack, /pagerduty|email_configs/);
  const all = build({ SLACK_WEBHOOK_URL: 'https://s.test/x', PAGERDUTY_ROUTING_KEY: 'k1', OPSGENIE_API_KEY: 'o1', ALERT_EMAIL_TO: 'a@b.test', SMTP_HOST: 'smtp.test:587', SMTP_FROM: 'f@b.test', ALERT_WEBHOOK_URL: 'https://w.test/x' });
  for (const r of ['pagerduty', 'opsgenie', 'slack', 'email', 'webhook']) assert.match(all, new RegExp('name: ' + r));
  // page alerts reach every paging channel; tickets never page
  const routes = all.split('receivers:')[0];
  const pageBlock = routes.split('severity=\\"ticket\\"')[0];
  assert.match(pageBlock, /receiver: pagerduty/);
  assert.match(pageBlock, /receiver: opsgenie/);
  const ticketBlock = routes.split('severity=\\"ticket\\"').slice(1).join('');
  assert.doesNotMatch(ticketBlock, /pagerduty|opsgenie/);
});
test('alertmanager secrets are quoted so odd characters cannot break the YAML', () => {
  const out = build({ SLACK_WEBHOOK_URL: 'https://s.test/x?a=1&b="q"\n# injected: true' });
  assert.ok(out.includes('api_url: "https://s.test/x?a=1&b=\\"q\\"\\n# injected: true"'));
});
test('every alert has a runbook file that exists', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const root = path.join(__dirname, '../../..');
  const alerts = fs.readFileSync(path.join(root, 'ops/alerts.yml'), 'utf8');
  const names = [...alerts.matchAll(/- alert: (\w+)/g)].map((m) => m[1]);
  const urls = [...alerts.matchAll(/runbook_url: "([^"]+)"/g)].map((m) => m[1]);
  assert.equal(urls.length, names.length, 'each alert needs a runbook_url');
  for (const u of urls) assert.ok(fs.existsSync(path.join(root, u)), 'missing ' + u);
});
