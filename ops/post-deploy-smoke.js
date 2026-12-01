#!/usr/bin/env node
// Post-deploy smoke test against a running deployment (staging). Needs Node 18+, no dependencies.
//   node ops/post-deploy-smoke.js https://stays.onrender.com [--expect-release <sha>]
//        [--email you@example.com] [--verify-url <link from the email>] [--mongo <uri>]
// What runs without help: health, headers, search, autocomplete, listing + gallery, static caching,
// signup, wrong-password rejection, password-reset request.
// Email verification cannot be read from an inbox by a script, so the signed-in steps (login, book,
// cancel) need one of:
//   --verify-url  the verification link from the real email (use --email with an inbox you own;
//                 re-run with the link: the same --email derives the same password)
//   --mongo       a DISPOSABLE environment only: marks the smoke account verified directly in the DB
// Without either, those steps are reported SKIPPED (never silently passed). The exit code is 1 if
// anything fails.
const { createHash } = require('node:crypto');
const args = process.argv.slice(2);
const base = (args.find((a) => /^https?:\/\//.test(a)) || '').replace(/\/$/, '');
const opt = (n) => (args.includes('--' + n) ? args[args.indexOf('--' + n) + 1] : undefined);
if (!base) {
  console.error('Usage: node ops/post-deploy-smoke.js <base-url> [options] (see file header)');
  process.exit(2);
}
const email = opt('email') || 'smoke+' + Date.now() + '@example.com';
const password = 'Smoke-' + createHash('sha256').update(email).digest('hex').slice(0, 24);
const results = [];
const record = (name, status, detail = '') => {
  results.push({ name, status, detail });
  console.log((status === 'PASS' ? 'PASS   ' : status === 'SKIP' ? 'SKIPPED' : 'FAIL   ') + ' ' + name + (detail ? ' - ' + detail : ''));
};
async function step(name, fn) {
  try {
    const detail = await fn();
    if (detail === 'SKIP') return;
    record(name, 'PASS', typeof detail === 'string' ? detail : '');
  } catch (e) {
    record(name, 'FAIL', e.message);
  }
}
const assert = (c, m) => {
  if (!c) throw Error(m);
};
const jar = new Map();
async function http(path, { method = 'GET', form, headers = {} } = {}) {
  const res = await fetch(base + path, {
    method,
    redirect: 'manual',
    headers: { cookie: [...jar].map(([k, v]) => k + '=' + v).join('; '), ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}), ...headers },
    body: form ? new URLSearchParams(form).toString() : undefined,
    signal: AbortSignal.timeout(90000), // free-tier cold starts take up to a minute
  });
  for (const c of res.headers.getSetCookie?.() || []) {
    const [kv] = c.split(';');
    const i = kv.indexOf('=');
    jar.set(kv.slice(0, i), kv.slice(i + 1));
  }
  return { status: res.status, headers: res.headers, text: await res.text() };
}
const csrfOf = (html) => (/name="_csrf" value="([a-f0-9]{64})"/.exec(html) || [])[1];
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
async function verifyAccount() {
  if (opt('mongo')) {
    const { createRequire } = require('node:module');
    const { MongoClient } = createRequire(require('node:path').join(__dirname, '../AirBnb/backend/'))('mongodb');
    const client = new MongoClient(opt('mongo'));
    await client.connect();
    try {
      const db = client.db();
      const r = await db.collection('users').updateOne({ email: email.toLowerCase() }, { $set: { verifiedAt: new Date() } });
      assert(r.matchedCount === 1, 'smoke account not found in the database');
    } finally {
      await client.close();
    }
    return 'marked verified in the database (disposable environment)';
  }
  if (opt('verify-url')) {
    const u = new URL(opt('verify-url'));
    assert(u.origin === new URL(base).origin, 'verify link points at a different origin');
    const page = await http(u.pathname);
    assert(page.status === 200, 'verify page returned ' + page.status);
    const r = await http(u.pathname, { method: 'POST', form: { _csrf: csrfOf(page.text) } });
    assert([200, 303].includes(r.status), 'verification returned ' + r.status);
    return 'verified through the emailed link';
  }
  return null;
}
(async () => {
  console.log('Smoke test: ' + base + '  account: ' + email + '\n');
  await step('health: live, ready and version', async () => {
    assert((await http('/health/live')).status === 200, '/health/live failed');
    assert((await http('/health/ready')).status === 200, '/health/ready failed (database?)');
    const v = JSON.parse((await http('/health/version')).text).release;
    if (opt('expect-release')) assert(v === opt('expect-release'), 'running release ' + v + ', expected ' + opt('expect-release'));
    return 'release ' + v;
  });
  await step('security headers on the catalogue', async () => {
    const r = await http('/homes');
    for (const h of ['content-security-policy', 'x-content-type-options', 'x-frame-options']) assert(r.headers.get(h), 'missing ' + h);
    assert(/no-store/.test(r.headers.get('cache-control') || ''), 'HTML must be no-store');
  });
  let listingId = null;
  await step('search: catalogue renders and filters work', async () => {
    const r = await http('/homes');
    assert(r.status === 200 && r.text.includes('Find a home'), 'catalogue did not render');
    const ids = [...new Set([...r.text.matchAll(/href="\/homes\/([a-f0-9]{24})/g)].map((m) => m[1]))];
    assert(ids.length > 0, 'no listings found: seed demo homes (node scripts/seed-demo.js)');
    listingId = ids[0];
    assert((await http('/homes?sort=best&maxPrice=9000')).status === 200, 'sort=best failed');
    assert((await http('/homes?sort=rating&minRating=4')).status === 200, 'rating filter failed');
    return ids.length + ' listings on page 1';
  });
  await step('search: location autocomplete', async () => {
    const r = await http('/locations?q=Go');
    assert(r.status === 200 && Array.isArray(JSON.parse(r.text)), 'autocomplete did not return a list');
  });
  await step('listing detail and gallery', async () => {
    assert(listingId, 'no listing');
    const r = await http('/homes/' + listingId);
    assert(r.status === 200, 'detail returned ' + r.status);
    assert(/class="listing-photo"/.test(r.text), 'no gallery image on the listing page');
  });
  await step('static assets are versioned and cacheable', async () => {
    const head = await http('/');
    const m = /href="(\/output\.css\?v=[^"]+)"/.exec(head.text);
    assert(m, 'stylesheet is not version-tagged');
    const css = await http(m[1].replace(/&amp;/g, '&'));
    assert(css.status === 200 && /max-age/.test(css.headers.get('cache-control') || ''), 'stylesheet has no cache policy');
  });
  let signedUp = false;
  await step('signup creates an account', async () => {
    const page = await http('/auth/signup');
    const r = await http('/auth/signup', { method: 'POST', form: { _csrf: csrfOf(page.text), firstName: 'Smoke', email, password, confirmPassword: password, userType: 'guest', terms: 'on' } });
    assert([200, 303].includes(r.status) && !/role="alert"/.test(r.status === 200 ? r.text : ''), 'signup rejected (' + r.status + ')');
    signedUp = true;
    return 'signup accepted; a verification email was queued for ' + email;
  });
  await step('password-reset request gives a generic answer', async () => {
    const page = await http('/auth/forgot');
    const r = await http('/auth/forgot', { method: 'POST', form: { _csrf: csrfOf(page.text), email } });
    assert([200, 303].includes(r.status), 'forgot returned ' + r.status);
  });
  await step('login rejects a wrong password', async () => {
    const page = await http('/auth/login');
    const r = await http('/auth/login', { method: 'POST', form: { _csrf: csrfOf(page.text), email, password: 'definitely-wrong-password' } });
    assert(!(r.status === 303 && r.headers.get('location') === '/'), 'wrong password was accepted');
  });
  let verified = null;
  await step('email verification', async () => {
    if (!signedUp) throw Error('signup did not succeed');
    verified = await verifyAccount();
    if (!verified) {
      record('email verification', 'SKIP', 'check the inbox of ' + email + ' and re-run with --email ' + email + ' --verify-url <link> (or --mongo on a disposable environment)');
      return 'SKIP';
    }
    return verified;
  });
  if (!verified) {
    for (const s of ['login with the verified account', 'booking: quote, confirm and cancel']) record(s, 'SKIP', 'needs a verified account');
  } else {
    let signedIn = false;
    await step('login with the verified account', async () => {
      const page = await http('/auth/login');
      const r = await http('/auth/login', { method: 'POST', form: { _csrf: csrfOf(page.text), email, password } });
      assert(r.status === 303, 'login returned ' + r.status);
      assert((await http('/account')).status === 200, 'session did not persist');
      signedIn = true;
    });
    await step('booking: quote, confirm and cancel', async () => {
      assert(signedIn, 'not signed in');
      const q = '?checkInDate=' + day(45) + '&checkOutDate=' + day(47) + '&numberOfGuests=1';
      const page = await http('/book/' + listingId + q);
      assert(page.status === 200, 'quote page returned ' + page.status);
      const form = { _csrf: csrfOf(page.text) };
      for (const m of page.text.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)) form[m[1]] = m[2].replace(/&#34;/g, '"').replace(/&amp;/g, '&');
      assert(form.signature && form.requestKey, 'quote form is missing its signature');
      const r = await http('/book', { method: 'POST', form });
      assert(r.status === 303, 'confirm returned ' + r.status + (r.status === 409 ? ' (dates taken? re-run)' : ''));
      const path = r.headers.get('location');
      const trip = await http(path);
      assert(/confirmed|requested|held/i.test(trip.text), 'booking page does not show a live reservation');
      const cancel = await http(path + '/cancel', { method: 'POST', form: { _csrf: csrfOf(trip.text) } });
      assert([200, 303].includes(cancel.status), 'cancel returned ' + cancel.status);
      const after = await http(path);
      assert(/cancel/i.test(after.text), 'booking was not cancelled');
      return 'booked and cancelled ' + path;
    });
  }
  const failed = results.filter((r) => r.status === 'FAIL').length;
  const skipped = results.filter((r) => r.status === 'SKIP').length;
  console.log('\n' + results.filter((r) => r.status === 'PASS').length + ' passed, ' + failed + ' failed, ' + skipped + ' skipped');
  process.exit(failed ? 1 : 0);
})();
