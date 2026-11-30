// Cross-process WebSocket fan-out over Redis pub/sub. Without Redis only local sockets
// are reached, so a clustered deployment must either enable Redis or disable WebSockets.
const redis = require('./redis');
const { hub } = require('./realtime');
const CHANNEL = 'aashray:ws';
const id = process.pid + ':' + Math.random().toString(36).slice(2);
async function start() {
  const r = redis.get();
  if (!r) return false;
  const sub = r.duplicate();
  sub.on('error', () => {});
  await sub.connect();
  await sub.subscribe(CHANNEL, (raw) => {
    try {
      const m = JSON.parse(raw);
      if (m.from !== id) hub.publish(m.room, m.event);
    } catch {}
  });
  return sub;
}
function publish(room, event, except) {
  const delivered = hub.publish(room, event, except);
  const r = redis.get();
  if (r) r.publish(CHANNEL, JSON.stringify({ from: id, room, event })).catch(() => {});
  return delivered;
}
module.exports = { start, publish, CHANNEL };
