// Structured JSON logs: one object per line with a timestamp, release and request id.
// Never pass request bodies, cookies or credentials; callers choose the fields.
const release = () => process.env.RELEASE_ID || 'development';
const SECRET = /(password|secret|token|authorization|cookie|api[_-]?key|csrf|signature)/i;
function clean(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields || {})) {
    if (SECRET.test(k)) out[k] = '[redacted]';
    else if (v instanceof Error) out[k] = { name: v.name, message: String(v.message).slice(0, 300) };
    else out[k] = typeof v === 'string' ? v.slice(0, 500) : v;
  }
  return out;
}
function write(level, event, fields, sink) {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, event, release: release(), ...clean(fields) });
  (sink || (level === 'error' ? console.error : console.log))(line);
  return line;
}
const log = {
  info: (event, fields, sink) => write('info', event, fields, sink),
  warn: (event, fields, sink) => write('warn', event, fields, sink),
  error: (event, fields, sink) => write('error', event, fields, sink),
};
module.exports = { log, clean };
