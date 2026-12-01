// Per-state, per-tariff GST rates. Off unless STAYS_GST_CONFIG is set; otherwise the single
// STAYS_GST_BPS rate applies. Rates are an operator decision: confirm them with a tax adviser.
//   STAYS_GST_CONFIG='{"slabs":[{"maxNightlyMinor":100000,"bps":0},{"maxNightlyMinor":750000,"bps":1200},{"bps":1800}],
//                      "states":{"KA":{"slabs":[...]}}}'
// A slab applies when the listing's declared nightly rate is <= maxNightlyMinor; the last slab has no max.
const STATES = ['AN','AP','AR','AS','BR','CH','CG','DD','DL','GA','GJ','HR','HP','JK','JH','KA','KL','LA','LD','MP','MH','MN','ML','MZ','NL','OD','PY','PB','RJ','SK','TN','TS','TR','UP','UK','WB'];
function checkSlabs(slabs, where) {
  if (!Array.isArray(slabs) || !slabs.length) throw Error('STAYS_GST_CONFIG: ' + where + ' needs a non-empty slabs array');
  let previous = 0;
  slabs.forEach((s, i) => {
    if (!Number.isInteger(s.bps) || s.bps < 0 || s.bps > 10000) throw Error('STAYS_GST_CONFIG: ' + where + ' slab ' + i + ' bps must be an integer 0-10000');
    const last = i === slabs.length - 1;
    if (last ? s.maxNightlyMinor !== undefined : !(Number.isInteger(s.maxNightlyMinor) && s.maxNightlyMinor > previous))
      throw Error('STAYS_GST_CONFIG: ' + where + ' slab ' + i + (last ? ' (last) must not set maxNightlyMinor' : ' needs an increasing integer maxNightlyMinor'));
    previous = s.maxNightlyMinor ?? previous;
  });
}
function parse(env = process.env) {
  if (!env.STAYS_GST_CONFIG) return null;
  let c;
  try {
    c = JSON.parse(env.STAYS_GST_CONFIG);
  } catch {
    throw Error('STAYS_GST_CONFIG is not valid JSON');
  }
  checkSlabs(c.slabs, 'default');
  for (const [state, v] of Object.entries(c.states || {})) {
    if (!STATES.includes(state)) throw Error('STAYS_GST_CONFIG: unknown state code ' + state);
    checkSlabs(v.slabs, state);
  }
  return c;
}
function pick(slabs, nightlyMinor) {
  return (slabs.find((s) => s.maxNightlyMinor === undefined || nightlyMinor <= s.maxNightlyMinor) || slabs.at(-1)).bps;
}
// Rate in basis points for one listing; null means "no config, use the flat rate".
function bpsFor({ nightlyMinor, state }, env = process.env) {
  const c = parse(env);
  if (!c) return null;
  return pick(c.states?.[state]?.slabs || c.slabs, nightlyMinor);
}
module.exports = { STATES, parse, bpsFor, pick };
