// Prepares public/demo from sample/ (run scripts/make-sample.mjs first): the scan results the
// native side would return for sample/field and sample/card, and the WAVs to play. Paths are
// shown as if the session were in D:\Trip\2026-11-20.   node scripts/make-demo.mjs
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, copyFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const sample = join(root, 'sample');
const out = join(root, 'public', 'demo');
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'card'), { recursive: true });
const SHOWN = 'D:\\Trip\\2026-11-20';

// records: folders, and the zipped one as if unpacked
const records = [];
const fieldDir = join(sample, 'field');
for (const e of readdirSync(fieldDir)) {
  const p = join(fieldDir, e);
  let files = [];
  if (statSync(p).isDirectory()) files = readdirSync(p).map((f) => ({ name: f, text: () => readFileSync(join(p, f), 'utf8') }));
  else continue;
  for (const f of files.filter((x) => x.name.endsWith('.json'))) {
    const dir = SHOWN + '\\field\\' + e;
    records.push({ jsonPath: dir + '\\' + f.name, dir, text: f.text(), siblings: files.filter((x) => x !== f).map((x) => x.name) });
  }
}
// the zipped record (made by make-sample.mjs with PowerShell): read it back from the zip
const zipped = readdirSync(fieldDir).filter((f) => f.endsWith('.zip'));
for (const z of zipped) {
  const buf = readFileSync(join(fieldDir, z));
  // a minimal reader for the single JSON stored by Compress-Archive (deflate): use zlib
  const zlib = await import('node:zlib');
  let i = 0;
  while ((i = buf.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), i)) >= 0) {
    const method = buf.readUInt16LE(i + 8);
    const csize = buf.readUInt32LE(i + 18);
    const nlen = buf.readUInt16LE(i + 26);
    const xlen = buf.readUInt16LE(i + 28);
    const name = buf.toString('utf8', i + 30, i + 30 + nlen);
    const data = buf.subarray(i + 30 + nlen + xlen, i + 30 + nlen + xlen + csize);
    const text = (method === 8 ? zlib.inflateRawSync(data) : data).toString('utf8');
    const stem = z.replace(/\.zip$/i, '');
    const dir = SHOWN + '\\field\\' + stem;
    if (name.endsWith('.json')) records.push({ jsonPath: dir + '\\' + name, dir, text, siblings: [] });
    i += 30 + nlen + xlen + csize;
  }
}

// WAV headers (as wav.rs reads them)
function wavInfo(path, shownPath) {
  const b = readFileSync(path);
  const info = { path: shownPath, name: shownPath.split('\\').pop(), size: b.length, modifiedMs: null, format: 0, channels: 0, sampleRate: 0, bits: 0, durationS: 0, bext: null, ixml: null, error: null };
  let i = 12;
  let ba = 0;
  const ascii = (d, a, z) => d.toString('ascii', a, z).replace(/\0.*$/s, '').trim();
  while (i + 8 <= b.length) {
    const id = b.toString('ascii', i, i + 4);
    const sz = b.readUInt32LE(i + 4);
    const d = b.subarray(i + 8, i + 8 + sz);
    if (id === 'fmt ') {
      info.format = d.readUInt16LE(0);
      info.channels = d.readUInt16LE(2);
      info.sampleRate = d.readUInt32LE(4);
      ba = d.readUInt16LE(12);
      info.bits = d.readUInt16LE(14);
    } else if (id === 'bext') {
      info.bext = { description: ascii(d, 0, 256), originator: ascii(d, 256, 288), originatorReference: ascii(d, 288, 320), originationDate: ascii(d, 320, 330), originationTime: ascii(d, 330, 338), timeReference: d.readUInt32LE(338) };
    } else if (id === 'iXML') {
      const x = d.toString('utf8');
      const tag = (n) => (new RegExp('<' + n + '>([^<]*)</' + n + '>').exec(x) || [])[1] ?? null;
      info.ixml = { project: tag('PROJECT'), scene: tag('SCENE'), take: tag('TAKE'), tape: null, note: null, fileUid: null, trackNames: [...x.matchAll(/<NAME>([^<]*)<\/NAME>/g)].map((m) => m[1]) };
    } else if (id === 'data') info.durationS = sz / ba / info.sampleRate;
    i += 8 + sz + (sz & 1);
  }
  return info;
}
const cardDir = join(sample, 'card');
const wavs = readdirSync(cardDir).map((f) => {
  copyFileSync(join(cardDir, f), join(out, 'card', f));
  return wavInfo(join(cardDir, f), SHOWN + '\\card\\' + f);
});

writeFileSync(join(out, 'scan-field.json'), JSON.stringify({ root: SHOWN + '\\field', records, wavs: [], zips: [] }));
writeFileSync(join(out, 'scan-card.json'), JSON.stringify({ root: SHOWN + '\\card', records: [], wavs, zips: [] }));
console.log('demo:', records.length, 'records,', wavs.length, 'WAVs →', out, existsSync(out));
