const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { supported, catalogs, translate } = require('../lib/locale');

test('every locale file has exactly the same keys as English', () => {
  const keys = (c) => Object.keys(c).sort();
  for (const code of supported) assert.deepEqual(keys(catalogs[code]), keys(catalogs.en), code + ' is out of sync');
});
test('translations are present, non-empty and different from English for hi and te', () => {
  for (const code of ['hi', 'te'])
    for (const [key, value] of Object.entries(catalogs[code])) {
      assert.ok(value && value.trim(), code + ': empty ' + key);
      assert.notEqual(value, key, code + ': untranslated ' + key);
    }
  for (const [key, value] of Object.entries(catalogs.en)) assert.equal(value, key);
});
test('every label passed to t() in a view exists in the locale files', () => {
  const root = path.join(__dirname, '../../frontend/views');
  const used = new Set();
  const walk = (dir) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      if (f.isDirectory()) walk(path.join(dir, f.name));
      else if (f.name.endsWith('.ejs'))
        for (const m of fs.readFileSync(path.join(dir, f.name), 'utf8').matchAll(/\b(?:t|tr)\('((?:[^'\\]|\\.)*)'\)/g)) used.add(m[1].replaceAll("\\'", "'"));
    }
  };
  walk(root);
  assert.ok(used.size >= 30, 'expected at least 30 translated labels, found ' + used.size);
  const missing = [...used].filter((k) => !(k in catalogs.en));
  assert.deepEqual(missing, [], 'labels missing from locale files');
});
test('translate falls back to the English label for unknown locales and keys', () => {
  assert.equal(translate('hi', 'Inbox'), 'संदेश');
  assert.equal(translate('te', 'Inbox'), 'సందేశాలు');
  assert.equal(translate('fr', 'Inbox'), 'Inbox');
  assert.equal(translate('hi', 'Something new'), 'Something new');
});
