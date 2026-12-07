// Locale files live in backend/locales/<code>.json: flat maps from the English label to its translation.
const supported = ['en', 'hi', 'te'];
const catalogs = Object.fromEntries(supported.map((code) => [code, require('../locales/' + code + '.json')]));
function translate(locale, label) {
  return catalogs[locale]?.[label] || label;
}
module.exports = { supported, translate, catalogs };
