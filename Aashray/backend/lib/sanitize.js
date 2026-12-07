const { Problem } = require('./domain');
// Reject operator-style keys ($where, a.b) and nested objects in user input, so
// form fields can never become MongoDB query operators. Arrays of scalars pass.
const badKey = (k) => k.startsWith('$') || k.includes('.') || /\[\s*\$/.test(k);
function unsafe(value) {
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value))
    return value.some((v) => v !== null && typeof v === 'object');
  return true;
}
function noOperators(req, res, next) {
  for (const part of [req.query, req.body])
    for (const [key, value] of Object.entries(part || {}))
      if (badKey(key) || unsafe(value)) throw new Problem(400, 'Invalid request.');
  next();
}
module.exports = { noOperators, unsafe };
