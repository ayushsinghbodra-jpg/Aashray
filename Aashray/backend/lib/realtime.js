// WebSocket chat updates. Opt out with WS_ENABLED=false (clients fall back to SSE).
// Single-process hub: scale-out needs a shared pub/sub (Redis) and is not built.
const { WebSocketServer } = require('ws');
const { unsign } = require('cookie-signature');

function createHub() {
  const rooms = new Map();
  return {
    join(room, socket) {
      if (!rooms.has(room)) rooms.set(room, new Set());
      rooms.get(room).add(socket);
    },
    leave(socket) {
      for (const [room, set] of rooms) {
        set.delete(socket);
        if (!set.size) rooms.delete(room);
      }
    },
    publish(room, event, except) {
      const text = JSON.stringify(event);
      let n = 0;
      for (const s of rooms.get(room) || [])
        if (s !== except && s.readyState === 1) (s.send(text), n++);
      return n;
    },
    has: (room, socket) => Boolean(rooms.get(room)?.has(socket)),
    size: (room) => rooms.get(room)?.size || 0,
  };
}
const hub = createHub();

function sessionId(cookieHeader, secret, name = 'sessionId') {
  for (const part of String(cookieHeader || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k !== name) continue;
    const raw = decodeURIComponent(v.join('='));
    if (!raw.startsWith('s:')) return null;
    const sid = unsign(raw.slice(2), secret);
    return sid || null;
  }
  return null;
}
const originAllowed = (origin, expected) => Boolean(origin) && origin === expected;

// deps: { store, secret, origin, loadUser(session)->user|null, canJoin(user, threadId)->bool,
//         onTyping(user, threadId), onRead(user, threadId, messageId) }
function attach(server, deps) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 2048 });
  server.on('upgrade', (req, socket, head) => {
    const reject = (code, text) => {
      socket.write('HTTP/1.1 ' + code + ' ' + text + '\r\nConnection: close\r\n\r\n');
      socket.destroy();
    };
    if (new URL(req.url, 'http://x').pathname !== '/ws') return socket.destroy();
    if (!originAllowed(req.headers.origin, deps.origin)) return reject(403, 'Forbidden');
    const sid = sessionId(req.headers.cookie, deps.secret);
    if (!sid) return reject(401, 'Unauthorized');
    deps.store.get(sid, async (err, session) => {
      try {
        const user = !err && session ? await deps.loadUser(session) : null;
        if (!user) return reject(401, 'Unauthorized');
        wss.handleUpgrade(req, socket, head, (ws) => connection(ws, user, deps));
      } catch {
        reject(500, 'Error');
      }
    });
  });
  return wss;
}
function connection(ws, user, deps) {
  let alive = true;
  let tokens = 20;
  const refill = setInterval(() => (tokens = Math.min(20, tokens + 10)), 10000);
  const beat = setInterval(() => {
    if (!alive) return ws.terminate();
    alive = false;
    ws.ping();
  }, 30000);
  ws.on('pong', () => (alive = true));
  ws.on('message', async (data) => {
    if (tokens-- <= 0) return;
    let m;
    try {
      m = JSON.parse(String(data));
    } catch {
      return;
    }
    if (!m || typeof m.threadId !== 'string' || !/^[a-f0-9]{24}$/i.test(m.threadId)) return;
    try {
      if (m.type === 'join') {
        if (await deps.canJoin(user, m.threadId)) {
          hub.join(m.threadId, ws);
          ws.send(JSON.stringify({ type: 'joined', threadId: m.threadId }));
        } else ws.send(JSON.stringify({ type: 'denied', threadId: m.threadId }));
        return;
      }
      if (!hub.has?.(m.threadId, ws)) return; // must join first
      if (m.type === 'typing') await deps.onTyping(user, m.threadId, ws);
      if (m.type === 'read' && /^[a-f0-9]{24}$/i.test(m.messageId || ''))
        await deps.onRead(user, m.threadId, m.messageId, ws);
    } catch {
      /* ignore a bad frame */
    }
  });
  ws.on('close', () => {
    clearInterval(refill);
    clearInterval(beat);
    hub.leave(ws);
  });
}
module.exports = { createHub, hub, attach, sessionId, originAllowed };
