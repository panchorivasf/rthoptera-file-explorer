// Tests for the pure logic (records, pairing, naming, export plan): compiles those modules
// with tsc into a temporary folder and runs assertions. `npm test`
import { execSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const out = mkdtempSync(join(tmpdir(), 'rfe-test-'));
execSync(
  `npx tsc --ignoreConfig src/records.ts src/pairing.ts src/naming.ts src/exportPlan.ts src/types.ts --outDir "${out}" --module commonjs --target es2020 --strict --skipLibCheck`,
  { stdio: 'inherit' },
);
writeFileSync(join(out, 'package.json'), '{"type":"commonjs"}');
const req = createRequire(join(out, 'x.js'));
const { parseRecord, naiveMs, takeNumber } = req('./records.js');
const { pairAll, tzHours, issueEnglish } = req('./pairing.js');
const texts = (p) => p.issues.map(issueEnglish);
const { nameFor, uniqueNames, DEFAULT_FORMAT } = req('./naming.js');
const { planExport } = req('./exportPlan.js');

// --- a record as Rthoptera Field writes it (from a real one, Logger mode)
const rec = (name, startLocal, extra = {}, dir = 'D:\\in\\' + name, siblings = []) => ({
  jsonPath: dir + '\\' + name + '.json',
  dir,
  siblings,
  text: JSON.stringify({
    format: 'rthoptera-recording-metadata',
    recording_session: { country: 'United States', locality: 'Lafayette, IN', date: startLocal.slice(0, 10), time: startLocal.slice(11, 16), temp_c: null, latitude: 40.403132, longitude: -86.89881, elevation_m: 198, recorder: 'Sound Devices MixPre-3', microphone: 'SMKH8020', accessories: '' },
    specimen: { specimen_id: 'HOMSAP001', species: 'Homo sapiens' },
    field_record: { app: 'Rthoptera Field', country_iso3: 'USA', mode: 'metadata_only', recording_start_local: startLocal, recording_start_utc: null, timezone_offset_min: -300, satellite_image: null, voice_note: null, sound_file: null, ...extra },
  }),
});
const wav = (path, date, time, extra = {}) => ({
  path, name: path.split('\\').pop(), size: 1000, modifiedMs: null, format: 1, channels: 2, sampleRate: 48000, bits: 24, durationS: 12.08,
  bext: date ? { description: '', originator: 'Sound Devices', originatorReference: '', originationDate: date, originationTime: time, timeReference: 0 } : null,
  ixml: null, error: null, ...extra,
});

assert.equal(naiveMs('2026-11-28T22:13:56.017-05:00'), Date.UTC(2026, 10, 28, 22, 13, 56, 17));
assert.equal(naiveMs('2026:11:28 22-13-56'), Date.UTC(2026, 10, 28, 22, 13, 56));
assert.equal(takeNumber('MixPre-017.WAV'), '017');
assert.equal(tzHours(3 * 3600 + 40, 180), 3);
assert.equal(tzHours(3 * 3600 + 400, 180), 0);
assert.equal(tzHours(2.0, 180), 0);

const records = [
  // Logger take, recorder clock 3 h ahead (time zone set to GMT-2 instead of GMT-5)
  rec('USA_Lafayette-IN_20261128_2213', '2026-11-28T22:13:56.017-05:00', { recorder_file: 'MixPre-017.WAV' }),
  // the counter repeated: another MixPre-017 exists from another day
  // phone recording with its own WAV
  rec('USA_Lafayette-IN_20261128_2300', '2026-11-28T23:00:00.000-05:00', { mode: 'phone', sound_file: 'USA_Lafayette-IN_20261128_2300.wav' }, 'D:\\in\\phone', ['USA_Lafayette-IN_20261128_2300.wav']),
  // old mark without recorder_file: matched by time (with the same 3 h zone error)
  rec('USA_Lafayette-IN_20261128_2330', '2026-11-28T23:30:10.000-05:00', {}),
  // no audio at all
  rec('USA_Lafayette-IN_20261128_2345', '2026-11-28T23:45:00.000-05:00', { recorder_file: 'MixPre-099.WAV' }),
].map(parseRecord);
assert.ok(records.every(Boolean));

const wavs = [
  wav('D:\\card\\MixPre-017.WAV', '2026-11-29', '01:13:54'), // 3 h ahead, 2 s pre-roll earlier
  wav('D:\\card\\old\\MixPre-017.WAV', '2026-11-20', '10:00:00'), // same name, other day
  wav('D:\\in\\phone\\USA_Lafayette-IN_20261128_2300.wav', null, null),
  wav('D:\\card\\MixPre-018.WAV', '2026-11-29', '02:30:12'),
  wav('D:\\card\\MixPre-020.WAV', '2026-11-29', '05:00:00'), // nobody's
];
const { pairs, orphans, tzGuessH } = pairAll(records, wavs);
const by = (n) => pairs.find((p) => p.record.name === n);
assert.equal(tzGuessH, 3);
const a = by('USA_Lafayette-IN_20261128_2213');
assert.equal(a.how, 'name');
assert.equal(a.wav.path, 'D:\\card\\MixPre-017.WAV', 'the closer of the two MixPre-017');
assert.equal(a.tzShiftH, 3);
assert.ok(Math.abs(a.residualS + 2.017) < 0.01, 'residual = -2 s (pre-roll / rounding)');
assert.deepEqual(texts(a), ['recorder time zone off by +3 h']);
assert.equal(by('USA_Lafayette-IN_20261128_2300').how, 'phone');
assert.deepEqual(texts(by('USA_Lafayette-IN_20261128_2300')), [], 'a phone WAV needs no bext');
const c = by('USA_Lafayette-IN_20261128_2330');
assert.equal(c.how, 'time');
assert.equal(c.wav.name, 'MixPre-018.WAV');
assert.equal(c.tzShiftH, 3);
const d = by('USA_Lafayette-IN_20261128_2345');
assert.equal(d.how, 'none');
assert.deepEqual(texts(d), ['audio MixPre-099.WAV not found']);
assert.deepEqual(orphans.map((w) => w.path).sort(), ['D:\\card\\MixPre-020.WAV', 'D:\\card\\old\\MixPre-017.WAV']);

// --- names
assert.equal(nameFor(DEFAULT_FORMAT, a), 'USA_Lafayette-IN_20261128_221356');
assert.equal(nameFor({ ...DEFAULT_FORMAT, tokens: ['species', 'specimen', 'take'], separator: '-' }, a), 'Homo-sapiens-HOMSAP001-017');
assert.equal(nameFor({ ...DEFAULT_FORMAT, tokens: ['original', 'date'] }, a), 'MixPre-017_20261128');
assert.equal(nameFor({ ...DEFAULT_FORMAT, tokens: ['date', 'temp'] }, a), '20261128', 'no temperature: the label is left out');
const warm = { ...a, record: { ...a.record, tempC: 14.46 } };
assert.equal(nameFor({ ...DEFAULT_FORMAT, tokens: ['locality', 'temp'] }, warm), 'Lafayette-IN_14.5C');
assert.equal(nameFor({ ...DEFAULT_FORMAT, tokens: ['temp', 'take'], separator: '-' }, { ...a, record: { ...a.record, tempC: -3 } }), 'm3.0C-017');
assert.equal(nameFor({ ...DEFAULT_FORMAT, tokens: ['temp'] }, { ...a, record: { ...a.record, tempC: -0.04 } }), '0.0C', 'rounds to zero: no m');
const dup = uniqueNames({ ...DEFAULT_FORMAT, tokens: ['country'] }, pairs);
assert.deepEqual([...dup.values()], ['USA', 'USA-2', 'USA-3', 'USA-4']);

// --- export plan
const names = uniqueNames(DEFAULT_FORMAT, pairs);
const items = planExport(pairs, names, { includeWithoutAudio: false, fixTimeZone: true }, '2026-11-29T06:00:00Z');
assert.equal(items.length, 3, 'the record without audio is left out');
const ia = items.find((i) => i.name === 'USA_Lafayette-IN_20261128_221356');
assert.deepEqual(ia.files, [{ src: 'D:\\card\\MixPre-017.WAV', dstName: 'USA_Lafayette-IN_20261128_221356.wav', shiftSecs: -10800 }]);
const ja = JSON.parse(ia.jsonText);
assert.equal(ja.field_record.sound_file, 'USA_Lafayette-IN_20261128_221356.wav');
assert.equal(ja.field_record.recorder_file, 'MixPre-017.WAV');
assert.equal(ja.field_record.ingest.recorder_time_zone_off_h, 3);
assert.equal(ja.field_record.ingest.wav_time_corrected_h, -3);
assert.deepEqual(ja.field_record.ingest.issues, ['recorder time zone off by +3 h'], 'issues exported in English');
assert.equal(ja.recording_session.locality, 'Lafayette, IN', 'the record itself is unchanged');
const iphone = items.find((i) => i.name === 'USA_Lafayette-IN_20261128_230000');
assert.equal(iphone.files[0].shiftSecs, null, 'a phone WAV is never shifted');
const none = planExport(pairs, names, { includeWithoutAudio: true, fixTimeZone: false }, 'x');
assert.equal(none.length, 4);
assert.equal(none.find((i) => i.name === 'USA_Lafayette-IN_20261128_221356').files[0].shiftSecs, null, 'no fix when switched off');

console.log('all explorer logic tests passed');
