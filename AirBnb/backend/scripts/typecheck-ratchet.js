// Fails when the TypeScript check (JS files, checkJs) reports MORE errors than the recorded
// baseline, so new code cannot add type errors while the existing ones are paid down.
// Update the baseline only when the count drops:  node scripts/typecheck-ratchet.js --update
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const file = path.join(__dirname, '../typecheck-baseline.json');
const out = spawnSync('npx', ['tsc', '-p', '.'], { encoding: 'utf8', cwd: path.join(__dirname, '..') });
const count = ((out.stdout || '') + (out.stderr || '')).split('\n').filter((l) => /error TS\d+/.test(l)).length;
if (process.argv.includes('--update')) {
  fs.writeFileSync(file, JSON.stringify({ errors: count }) + '\n');
  console.log('baseline set to', count);
} else {
  const base = JSON.parse(fs.readFileSync(file, 'utf8')).errors;
  console.log('type errors:', count, '(baseline ' + base + ')');
  if (count > base) {
    console.error('New type errors introduced. Run `npx tsc -p .` to see them.');
    process.exit(1);
  }
  if (count < base) console.log('Fewer errors than the baseline: run with --update to lock in the improvement.');
}
