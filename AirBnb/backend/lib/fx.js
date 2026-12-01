// Display-only currency conversion. Listings, quotes, receipts and payments stay in INR (the
// settlement currency); converted amounts are labelled approximate and never stored.
//   provider: static (FX_RATES='{"USD":0.012,"EUR":0.011}', units per 1 INR) or
//             http   (FX_RATES_URL returns {"rates":{"USD":0.012,...}} for base INR; cached, static as fallback)
const SUPPORTED = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD'];
const DECIMALS = { INR: 2, USD: 2, EUR: 2, GBP: 2, AED: 2, SGD: 2, AUD: 2 };
let cached = { at: 0, rates: null };
function staticRates(env = process.env) {
  try {
    const r = JSON.parse(env.FX_RATES || '{}');
    return Object.fromEntries(Object.entries(r).filter(([c, v]) => SUPPORTED.includes(c) && Number.isFinite(v) && v > 0));
  } catch {
    return {};
  }
}
async function rates({ env = process.env, fetchImpl = fetch, now = Date.now() } = {}) {
  const base = staticRates(env);
  if (!env.FX_RATES_URL) return base;
  if (cached.rates && now - cached.at < 6 * 3600000) return { ...base, ...cached.rates };
  try {
    const res = await fetchImpl(env.FX_RATES_URL, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw Error('status ' + res.status);
    const body = await res.json();
    const live = Object.fromEntries(Object.entries(body.rates || {}).filter(([c, v]) => SUPPORTED.includes(c) && Number.isFinite(v) && v > 0));
    cached = { at: now, rates: live };
    return { ...base, ...live };
  } catch {
    return cached.rates ? { ...base, ...cached.rates } : base; // stale or static: never fail a page
  }
}
// Minor units of INR -> minor units of `to`; null when no rate is known.
function convert(minorInr, to, table) {
  if (to === 'INR') return minorInr;
  const rate = table[to];
  return rate ? Math.round((minorInr / 100) * rate * 100) : null;
}
function format(minor, currency, locale = 'en-IN') {
  return new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: DECIMALS[currency] ?? 2, maximumFractionDigits: DECIMALS[currency] ?? 2 }).format(minor / 100);
}
const approx = (minorInr, to, table) => {
  const v = to && to !== 'INR' ? convert(minorInr, to, table) : null;
  return v == null ? '' : '≈ ' + format(v, to, 'en');
};
const choose = (code) => (SUPPORTED.includes(code) ? code : 'INR');
const resetCache = () => (cached = { at: 0, rates: null });
module.exports = { SUPPORTED, rates, convert, format, approx, choose, resetCache };
