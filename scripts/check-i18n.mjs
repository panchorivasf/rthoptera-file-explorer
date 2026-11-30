// Checks that every English key used by the interface has a translation in every language,
// with the same {placeholders}, and lists keys no longer used.   node scripts/check-i18n.mjs
// (--list prints the keys)
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const norm = (s) => s.replace(/\s+/g, ' ').trim();
const keys = new Set();

// index.html: own text of data-i18n elements, and the translated attributes
const html = readFileSync('index.html', 'utf8');
// (a bare data-i18n, not data-i18n-title etc.)
for (const m of html.matchAll(/<(\w+)([^>]*\bdata-i18n(?=[\s>])[^>]*)>([\s\S]*?)<\/\1>/g)) {
  const own = m[3].replace(/<[^>]+>/g, ' ');
  if (norm(own)) keys.add(norm(own.replace(/<input[^>]*>/g, '')));
}
for (const [attr, flag] of [['title', 'data-i18n-title'], ['placeholder', 'data-i18n-placeholder'], ['aria-label', 'data-i18n-aria']]) {
  for (const m of html.matchAll(new RegExp('<[^>]*' + flag + '[^>]*>', 'g'))) {
    const v = new RegExp(attr + '="([^"]*)"').exec(m[0]);
    if (v) keys.add(norm(v[1]));
  }
}
// t('…') / t("…") in code
for (const f of ['src/main.ts', 'src/spectrogram.ts', 'src/eventsManager.ts']) {
  const src = readFileSync(f, 'utf8');
  // t('…') in main.ts, tr('…') in spectrogram.ts (where t is a time)
  for (const m of src.matchAll(/\b(?:t|tr)\(\s*(['"`])((?:\\.|(?!\1).)*)\1/g)) keys.add(norm(m[2].replace(/\\'/g, "'")));
}
// status keys passed to status('…')
for (const m of readFileSync('src/main.ts', 'utf8').matchAll(/\bstatus\(\s*(['"])((?:\\.|(?!\1).)*)\1/g)) keys.add(norm(m[2].replace(/\\'/g, "'")));
// name labels
for (const m of readFileSync('src/naming.ts', 'utf8').matchAll(/^\s+\w+: '([^']+)',$/gm)) keys.add(norm(m[1]));
keys.delete('');

if (process.argv.includes('--list')) {
  for (const k of [...keys].sort()) console.log(k);
  process.exit(0);
}

const out = mkdtempSync(join(tmpdir(), 'rfe-i18n-'));
execSync(`npx tsc --ignoreConfig src/i18nDict.ts --outDir "${out}" --module commonjs --target es2020 --skipLibCheck`, { stdio: 'inherit' });
writeFileSync(join(out, 'package.json'), '{"type":"commonjs"}');
const { DICT } = createRequire(join(out, 'x.js'))('./i18nDict.js');
const ph = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
let bad = 0;
for (const [lang, d] of Object.entries(DICT)) {
  const missing = [...keys].filter((k) => !(k in d));
  const unused = Object.keys(d).filter((k) => !keys.has(k));
  const phBad = [...keys].filter((k) => k in d && ph(k) !== ph(d[k]));
  if (missing.length) console.log(`${lang}: ${missing.length} missing:\n  ` + missing.join('\n  '));
  if (phBad.length) console.log(`${lang}: placeholders differ:\n  ` + phBad.join('\n  '));
  if (unused.length) console.log(`${lang}: ${unused.length} unused (fine, but can go):\n  ` + unused.join('\n  '));
  bad += missing.length + phBad.length;
}
console.log(bad ? `i18n: ${bad} problem(s)` : `i18n: ${keys.size} keys, complete in ${Object.keys(DICT).join(', ')}`);
process.exit(bad ? 1 : 0);
