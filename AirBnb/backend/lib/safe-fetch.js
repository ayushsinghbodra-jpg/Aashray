// Fetch a user-supplied calendar URL without letting it reach internal services.
const dns = require('node:dns').promises;
const net = require('node:net');
const { Problem } = require('./domain');
function privateAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) || a >= 224
    );
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return privateAddress(v.slice(7));
  return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || /^fe[89ab]/.test(v) || v.startsWith('ff');
}
async function assertPublicUrl(raw, lookup = dns.lookup) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Problem(422, 'Enter a valid calendar URL.');
  }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443'))
    throw new Problem(422, 'Calendar URLs must be plain https addresses.');
  if (net.isIP(u.hostname.replace(/^\[|\]$/g, ''))) throw new Problem(422, 'Use a host name, not an IP address.');
  const found = await lookup(u.hostname, { all: true });
  if (!found.length || found.some((a) => privateAddress(a.address)))
    throw new Problem(422, 'That calendar address is not publicly reachable.');
  return u;
}
async function fetchCalendar(raw, { maxBytes = 28000, timeoutMs = 10000, lookup, fetchImpl = fetch } = {}) {
  const u = await assertPublicUrl(raw, lookup);
  const res = await fetchImpl(u, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs), headers: { Accept: 'text/calendar' } });
  if (!res.ok) throw new Problem(502, 'Calendar server returned ' + res.status + '.');
  const length = Number(res.headers.get('content-length'));
  if (length > maxBytes) throw new Problem(422, 'Calendar is larger than 28 KB.');
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Problem(422, 'Calendar is larger than 28 KB.');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}
module.exports = { privateAddress, assertPublicUrl, fetchCalendar };
