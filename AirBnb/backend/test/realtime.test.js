const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const WebSocket = require('ws');
const { sign } = require('cookie-signature');
const { createHub, attach, sessionId, originAllowed, hub } = require('../lib/realtime');

test('sessionId verifies the signed cookie and rejects tampering', () => {
  const secret = 's'.repeat(32);
  const cookie = 'sessionId=' + encodeURIComponent('s:' + sign('abc123', secret));
  assert.equal(sessionId('a=1; ' + cookie, secret), 'abc123');
  assert.equal(sessionId(cookie, 'x'.repeat(32)), null);
  assert.equal(sessionId('sessionId=s%3Aabc.bad', secret), null);
  assert.equal(sessionId('sessionId=plain', secret), null);
  assert.equal(sessionId('', secret), null);
});
test('origin must match exactly', () => {
  assert.equal(originAllowed('https://a.test', 'https://a.test'), true);
  assert.equal(originAllowed('https://evil.test', 'https://a.test'), false);
  assert.equal(originAllowed(undefined, 'https://a.test'), false);
});
test('hub publishes to room members except the sender and cleans up', () => {
  const h = createHub();
  const got = [];
  const mk = (n) => ({ readyState: 1, send: (t) => got.push([n, t]) });
  const a = mk('a'), b = mk('b'), c = mk('c');
  h.join('r1', a); h.join('r1', b); h.join('r2', c);
  assert.equal(h.publish('r1', { x: 1 }, a), 1);
  assert.deepEqual(got, [['b', '{"x":1}']]);
  h.leave(b);
  assert.equal(h.size('r1'), 1);
  assert.equal(h.publish('nope', {}), 0);
});

async function boot(opts = {}) {
  const secret = 'k'.repeat(32);
  const server = http.createServer();
  const sessions = { good: { userId: 'u1' }, other: { userId: 'u2' } };
  const typed = [];
  attach(server, {
    store: { get: (sid, cb) => cb(null, sessions[sid]) },
    secret,
    origin: 'http://app.test',
    loadUser: async (s) => ({ id: s.userId }),
    canJoin: async (user, threadId) => user.id === 'u1' && threadId === 'a'.repeat(24),
    onTyping: async (user, t) => typed.push(['typing', user.id, t]),
    onRead: async (user, t, m) => typed.push(['read', user.id, t, m]),
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = 'ws://127.0.0.1:' + server.address().port + '/ws';
  const cookie = (sid) => 'sessionId=' + encodeURIComponent('s:' + sign(sid, secret));
  return { server, url, cookie, typed };
}
const open = (url, headers) =>
  new Promise((resolve) => {
    const ws = new WebSocket(url, { headers });
    ws.on('open', () => resolve({ ws }));
    ws.on('unexpected-response', (q, res) => resolve({ status: res.statusCode }));
    ws.on('error', () => {});
  });
const next = (ws) => new Promise((r) => ws.once('message', (d) => r(JSON.parse(String(d)))));

test('websocket upgrade requires origin and a valid session', async (t) => {
  const { server, url, cookie } = await boot();
  t.after(() => server.close());
  assert.equal((await open(url, { Cookie: cookie('good') })).status, 403);
  assert.equal((await open(url, { Origin: 'http://evil.test', Cookie: cookie('good') })).status, 403);
  assert.equal((await open(url, { Origin: 'http://app.test' })).status, 401);
  assert.equal((await open(url, { Origin: 'http://app.test', Cookie: cookie('missing') })).status, 401);
  const ok = await open(url, { Origin: 'http://app.test', Cookie: cookie('good') });
  assert.ok(ok.ws);
  ok.ws.close();
});
test('join is membership-checked; publish reaches only joined members; typing is relayed to handlers', async (t) => {
  const { server, url, cookie, typed } = await boot();
  t.after(() => server.close());
  const thread = 'a'.repeat(24);
  const member = (await open(url, { Origin: 'http://app.test', Cookie: cookie('good') })).ws;
  const outsider = (await open(url, { Origin: 'http://app.test', Cookie: cookie('other') })).ws;
  member.send(JSON.stringify({ type: 'join', threadId: thread }));
  assert.deepEqual(await next(member), { type: 'joined', threadId: thread });
  outsider.send(JSON.stringify({ type: 'join', threadId: thread }));
  assert.deepEqual(await next(outsider), { type: 'denied', threadId: thread });
  const heard = next(member);
  hub.publish(thread, { latest: 'm1' });
  assert.deepEqual(await heard, { latest: 'm1' });
  member.send(JSON.stringify({ type: 'typing', threadId: thread }));
  outsider.send(JSON.stringify({ type: 'typing', threadId: thread }));
  member.send(JSON.stringify({ type: 'read', threadId: thread, messageId: 'b'.repeat(24) }));
  member.send('not json');
  await new Promise((r) => setTimeout(r, 150));
  assert.deepEqual(typed, [['typing', 'u1', thread], ['read', 'u1', thread, 'b'.repeat(24)]]);
  member.close();
  outsider.close();
});
