// Optional Redis. Everything works without it (in-process fallbacks); set REDIS_URL to enable
// shared rate limits, shared cache invalidation and cross-process WebSocket fan-out.
let client = null;
let failed = false;
const enabled = (env = process.env) => Boolean(env.REDIS_URL) && !failed;
async function connect(env = process.env) {
  if (!enabled(env)) return null;
  if (client) return client;
  const { createClient } = require('redis');
  const c = createClient({ url: env.REDIS_URL, socket: { reconnectStrategy: (n) => Math.min(n * 200, 5000), connectTimeout: 3000 } });
  c.on('error', () => {}); // outages degrade to the fallbacks; never crash the process
  try {
    await c.connect();
    client = c;
  } catch {
    failed = true;
    console.error(JSON.stringify({ event: 'redis_unavailable', fallback: 'in-process' }));
  }
  return client;
}
// A usable client or null (also null while the connection is down, so callers fall back).
const get = () => (client && client.isReady ? client : null);
async function close() {
  const c = client;
  client = null;
  if (c) await c.quit().catch(() => {});
}
module.exports = { enabled, connect, get, close };
