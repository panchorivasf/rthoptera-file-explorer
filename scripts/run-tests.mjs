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
  `npx tsc --ignoreConfig src/records.ts src/pairing.ts src/naming.ts src/exportPlan.ts src/types.ts src/complete.ts src/iso.ts src/guano.ts src/taxonomy.ts src/transcripts.ts src/vadSegments.ts src/position.ts src/speciesMemory.ts src/captivity.ts src/catalogue.ts src/eventGeo.ts src/eventsStore.ts src/eventLinks.ts --outDir "${out}" --module commonjs --target es2020 --strict --skipLibCheck`,
  { stdio: 'inherit' },
);
writeFileSync(join(out, 'package.json'), '{"type":"commonjs"}');
const req = createRequire(join(out, 'x.js'));
const { parseRecord, naiveMs, takeNumber } = req('./records.js');
const { pairAll, tzHours, issueEnglish } = req('./pairing.js');
const texts = (p) => p.issues.map(issueEnglish);
const { nameFor, uniqueNames, DEFAULT_FORMAT } = req('./naming.js');
const { planExport, sampleFormat } = req('./exportPlan.js');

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
assert.equal(ja.field_record.sound_bit_depth, 24, 'bit depth from the WAV header');
assert.equal(ja.field_record.sound_sample_format, 'pcm');
assert.equal(ja.field_record.sound_channels, 2);
assert.equal(ja.field_record.ingest.recorder_time_zone_off_h, 3);
assert.equal(ja.field_record.ingest.wav_time_corrected_h, -3);
assert.deepEqual(ja.field_record.ingest.issues, ['recorder time zone off by +3 h'], 'issues exported in English');
assert.equal(ja.recording_session.locality, 'Lafayette, IN', 'the record itself is unchanged');
const iphone = items.find((i) => i.name === 'USA_Lafayette-IN_20261128_230000');
assert.equal(iphone.files[0].shiftSecs, null, 'a phone WAV is never shifted');
assert.equal(sampleFormat(3), 'float', '32-bit float (ZOOM F3)');
assert.equal(sampleFormat(0), null);
const none = planExport(pairs, names, { includeWithoutAudio: true, fixTimeZone: false }, 'x');
assert.equal(none.length, 4);
assert.equal(none.find((i) => i.name === 'USA_Lafayette-IN_20261128_221356').files[0].shiftSecs, null, 'no fix when switched off');

// --- complete missing data (offline: the network is a fake)
{
  const { gapsOf, placeFromNominatim, weatherAt, completeRecords } = req('./complete.js');
  const bare = (name, lat, lon, extra = {}) =>
    parseRecord({
      jsonPath: 'D:/in/' + name + '/' + name + '.json', dir: 'D:/in/' + name, siblings: [],
      text: JSON.stringify({
        format: 'rthoptera-recording-metadata',
        recording_session: { country: '', locality: '', date: '2026-11-20', time: '14:30', temp_c: 18, latitude: lat, longitude: lon, elevation_m: null },
        specimen: {},
        field_record: { mode: 'metadata_only', mark_utc: '2026-11-20T17:30:05Z', mark_local: '2026-11-20T14:30:05-03:00', timezone_offset_min: -180, ...extra },
      }),
    });
  const now = Date.parse('2026-11-29T12:00:00Z');
  const r1 = bare('A', -38.0123, -73.2201);
  assert.deepEqual(gapsOf(r1, now), { elevation: true, place: true, weather: true, temperature: false }, 'a typed temperature (18 °C) is not looked up');
  assert.equal(gapsOf(bare('B', null, null), now), null, 'no coordinates: nothing can be looked up');
  assert.equal(gapsOf(r1, Date.parse('2026-11-19T00:00:00Z')).weather, false, 'no weather for a moment still to come');
  const typedWx = bare('C', -38.0123, -73.2201, { weather: 'Rain' });
  assert.equal(gapsOf(typedWx, now).weather, false, 'weather typed in the field: not looked up');

  assert.deepEqual(placeFromNominatim({ address: { town: 'Contulmo', state: 'Biobío Region', country: 'Chile', country_code: 'cl' } }), { country: 'Chile', countryIso3: 'CHL', locality: 'Contulmo, Biobío Region' });
  assert.equal(placeFromNominatim({ address: { city: 'Lafayette', state: 'Indiana', country: 'United States', country_code: 'us' } }).locality, 'Lafayette, Indiana');
  assert.equal(placeFromNominatim({ error: 'Unable to geocode' }), null);

  const hourly = { hourly: { time: ['2026-11-20T16:00', '2026-11-20T17:00', '2026-11-20T18:00'], cloud_cover: [10, 64, 90], weather_code: [1, 3, 61] } };
  assert.deepEqual(weatherAt(hourly, Date.parse('2026-11-20T17:30:05Z')), { cloudPct: 90, weather: 'Rain', tempC: null }, 'nearest hour (17:30:05 -> 18:00)');
  assert.deepEqual(weatherAt(hourly, Date.parse('2026-11-20T17:20:00Z')), { cloudPct: 64, weather: 'Overcast', tempC: null });
  assert.equal(weatherAt({ hourly: { time: [], cloud_cover: [] } }, 0), null);

  // three records at one spot (one Nominatim request), one already with a typed elevation
  const recs = [bare('D', -38.0123, -73.2201), bare('E', -38.01231, -73.22012), parseRecord({ ...JSON.parse('{}'), jsonPath: 'D:/in/F/F.json', dir: 'D:/in/F', siblings: [], text: JSON.stringify({ format: 'rthoptera-recording-metadata', recording_session: { country: 'Chile', locality: 'Contulmo', latitude: -38.0123, longitude: -73.2201, elevation_m: 512 }, specimen: {}, field_record: { country_iso3: 'CHL', mark_utc: '2026-11-20T17:30:05Z', cloud_cover_pct: 5 } }) })];
  const calls = [];
  const fake = async (url) => {
    calls.push(url);
    if (url.includes('/v1/elevation')) return { elevation: [140.6, 141.2] };
    if (url.includes('nominatim')) return { address: { town: 'Contulmo', state: 'Biobío Region', country: 'Chile', country_code: 'cl' } };
    if (url.includes('historical-forecast')) return { hourly: { time: [], cloud_cover: [] } }; // nothing: the archive is asked next
    if (url.includes('archive-api')) return hourly;
    throw new Error('unexpected ' + url);
  };
  const out = await completeRecords(recs, { place: true, elevation: true, weather: true }, fake, { nowIso: '2026-11-29T12:00:00Z', placeGapMs: 0 });
  assert.equal(calls.filter((u) => u.includes('nominatim')).length, 1, 'one place lookup for records at the same spot');
  assert.equal(calls.filter((u) => u.includes('/v1/elevation')).length, 1, 'elevations in one request');
  assert.ok(calls.some((u) => u.includes('start_date=2026-11-20') && u.includes('timezone=GMT')), 'weather of the record\'s own UTC date');
  const [d, e, f] = recs;
  assert.deepEqual(out[0].filled.sort(), ['cloud_cover_pct', 'country', 'country_iso3', 'elevation_m', 'locality', 'weather']);
  assert.equal(d.locality, 'Contulmo, Biobío Region');
  assert.equal(d.countryIso3, 'CHL');
  assert.equal(d.elevationM, 141);
  assert.equal(e.elevationM, 141);
  assert.equal(d.raw.recording_session.elevation_m, 141, 'written into the record that is exported');
  assert.equal(d.raw.field_record.elevation_source, 'dem');
  assert.equal(d.raw.field_record.weather, 'Rain');
  assert.equal(d.raw.field_record.weather_source, 'open-meteo-history');
  assert.equal(d.raw.field_record.completed_online.sources.locality, 'OpenStreetMap Nominatim');
  assert.equal(f.elevationM, 512, 'a value from the field is never replaced');
  assert.equal(f.locality, 'Contulmo');
  assert.equal(f.raw.field_record.cloud_cover_pct, 5);
  assert.equal(f.raw.field_record.weather, undefined, 'record F had a cloud cover, so its weather was not asked');
  // the names use what was found
  assert.equal(nameFor(DEFAULT_FORMAT, { record: d, wav: null, how: 'none', deltaS: null, tzShiftH: 0, residualS: null, issues: [] }), 'CHL_Contulmo-Biobio-Region_20261120_143005');
  // and the exported JSON carries it
  const ex = planExport([{ record: d, wav: null, how: 'none', deltaS: null, tzShiftH: 0, residualS: null, issues: [] }], new Map([[d.id, 'X']]), { includeWithoutAudio: true, fixTimeZone: true }, 'now');
  assert.equal(JSON.parse(ex[0].jsonText).recording_session.locality, 'Contulmo, Biobío Region');
  // no network: nothing filled, every lookup reported
  const off = await completeRecords([bare('G', 1, 2)], { place: true, elevation: true, weather: true }, async () => { throw new Error('offline'); }, { nowIso: '2026-11-29T12:00:00Z', placeGapMs: 0 });
  assert.deepEqual(off[0], { id: 'D:/in/G/G.json', filled: [], failed: ['elevation', 'place', 'weather'] });

  // the air temperature at the record's hour, for records without one (an estimate)
  const hourlyT = { hourly: { time: ['2026-11-20T17:00', '2026-11-20T18:00'], temperature_2m: [13.44, 12.16], cloud_cover: [64, 90], weather_code: [3, 61] } };
  assert.deepEqual(weatherAt(hourlyT, Date.parse('2026-11-20T17:50:00Z')), { cloudPct: 90, weather: 'Rain', tempC: 12.2 });
  assert.deepEqual(weatherAt({ hourly: { time: ['2026-11-20T18:00'], temperature_2m: [9.04] } }, Date.parse('2026-11-20T18:00:00Z')), { cloudPct: null, weather: '', tempC: 9 }, 'a temperature alone is an answer');
  const noTemp = (r) => { r.tempC = null; r.raw.recording_session.temp_c = null; return r; };
  const noT = noTemp(bare('H', -38.0123, -73.2201));
  const typedT = bare('I', -38.0123, -73.2201);
  typedT.tempC = 14.5; typedT.raw.recording_session.temp_c = 14.5;
  assert.equal(gapsOf(typedT, now).temperature, false, 'a measured temperature is never looked up');
  const urls = [];
  const fakeT = async (url) => { urls.push(url); return hourlyT; };
  const outT = await completeRecords([noT, typedT], { place: false, elevation: false, weather: true, temperature: true }, fakeT, { nowIso: '2026-11-29T12:00:00Z', placeGapMs: 0 });
  assert.ok(urls.every((u) => u.includes('hourly=temperature_2m,cloud_cover,weather_code')), 'weather and temperature in one request');
  assert.equal(urls.length, 2, 'one request per record (the second record only needed its weather)');
  assert.ok(outT[0].filled.includes('temp_c'));
  assert.equal(noT.tempC, 12.2);
  assert.equal(noT.raw.recording_session.temp_c, 12.2, 'written into the record that is exported');
  assert.equal(noT.raw.field_record.temperature_source, 'open-meteo-history', 'marked as an estimate');
  assert.match(noT.raw.field_record.completed_online.sources.temp_c, /estimate/);
  assert.equal(typedT.tempC, 14.5, 'the measured temperature stays');
  assert.ok(!outT[1].filled.includes('temp_c'));
  // only the temperature asked: the weather is left alone
  const onlyT = noTemp(bare('J', -38.0123, -73.2201));
  await completeRecords([onlyT], { place: false, elevation: false, weather: false, temperature: true }, fakeT, { nowIso: '2026-11-29T12:00:00Z', placeGapMs: 0 });
  assert.deepEqual([onlyT.tempC, onlyT.raw.field_record.weather], [12.2, undefined]);
}

// --- GUANO (bat detectors: Wildlife Acoustics Echo Meter), from a real Echo Meter Touch 2 Pro file
{
  const { parseGuano, guanoTime, guanoPosition, recordFromGuano } = req('./guano.js');
  const text = [
    'GUANO|Version: 1.0', 'Firmware Version: App 2.8.5', 'Length: 30.00', 'Loc Position: -33.47643 -70.93716',
    'Loc Elevation: 757.83055', 'Make: Wildlife Acoustics', 'Model: Echo Meter Touch 2 Pro',
    'Original Filename: 20220107_222042.wav', 'Samplerate: 256000', 'Serial: E2A04580', 'Species Auto ID: ',
    'Species Manual ID: ', 'Timestamp: 2022-01-07 22:20:42-0300', 'Note: ', 'WA|Echo Meter|Auto ID: ',
    'WA|Song Meter|Audio settings: [{"prefix":"x","rate":"256000"}]',
  ].join('\n');
  const g = parseGuano(text);
  assert.equal(g.get('Model'), 'Echo Meter Touch 2 Pro');
  assert.equal(g.get('WA|Song Meter|Audio settings'), '[{"prefix":"x","rate":"256000"}]', 'a value with ":" inside is kept whole');
  assert.equal(parseGuano('not guano: x'), null);
  const tm = guanoTime(g);
  assert.equal(tm.local, '2022-01-07T22:20:42');
  assert.equal(tm.offsetMin, -180);
  assert.equal(new Date(tm.utcMs).toISOString(), '2022-01-08T01:20:42.000Z');
  assert.equal(guanoTime(parseGuano('GUANO|Version: 1.0\nTimestamp: 2022-01-07T22:20:42.5Z')).offsetMin, 0);
  assert.equal(guanoTime(parseGuano('GUANO|Version: 1.0\nTimestamp: 2022-01-07T22:20:42+05:30')).offsetMin, 330);
  assert.equal(guanoTime(parseGuano('GUANO|Version: 1.0\nTimestamp: 2022-01-07 22:20:42')).offsetMin, null, 'no offset: zone unknown');
  assert.deepEqual(guanoPosition(g), { lat: -33.47643, lon: -70.93716 });
  assert.equal(guanoPosition(parseGuano('GUANO|Version: 1.0\nLoc Position: 0 0')), null, 'no fix');

  const emt = (name, extra = {}) => ({ ...wav('E:/EMT/' + name, null, null), name, format: 1, channels: 1, sampleRate: 256000, bits: 16, durationS: 30, guano: text, ...extra });
  const w1 = emt('20220107_222042.wav');
  const r = recordFromGuano(w1);
  assert.equal(r.recorder, 'Wildlife Acoustics Echo Meter Touch 2 Pro');
  assert.equal(r.lat, -33.47643);
  assert.equal(r.elevationM, 758);
  assert.equal(r.startLocal, '2022-01-07T22:20:42-03:00');
  assert.equal(r.tzOffsetMin, -180);
  assert.equal(r.date, '2022-01-07');
  assert.equal(r.recorderFile, '20220107_222042.wav');
  assert.equal(r.raw.field_record.recording_start_utc, '2022-01-08T01:20:42.000Z');
  assert.equal(r.raw.field_record.guano.Serial, 'E2A04580', 'all the GUANO kept');
  assert.equal(recordFromGuano(emt('x.wav', { guano: null })), null);
  assert.ok(!recordFromGuano(emt('n.wav', { guano: text.replace('Species Auto ID: ', 'Species Auto ID: No ID') })).notes.includes('auto ID'), '"No ID" is no species');
  assert.ok(recordFromGuano(emt('m.wav', { guano: text.replace('Species Auto ID: ', 'Species Auto ID: EPTFUS') })).notes.includes('species auto ID EPTFUS'));

  // a GUANO WAV no Field record claims becomes a record of its own; the time comes from GUANO
  const own = (w) => (w.guano ? recordFromGuano(w) : null);
  const plain = { ...wav('E:/EMT/other.wav', null, null), name: 'other.wav' };
  const res = pairAll([], [w1, plain], undefined, own);
  assert.equal(res.pairs.length, 1);
  assert.equal(res.pairs[0].how, 'own');
  assert.deepEqual(texts(res.pairs[0]), [], 'nothing to check: the record is the WAV');
  assert.deepEqual(res.orphans.map((w) => w.name), ['other.wav'], 'a WAV with no metadata stays unpaired');
  // a Field record made at that moment (Route mode, notes) takes the WAV by time instead
  const fieldRec = parseRecord(rec('CHL_LoPrado_20220107_2220', '2022-01-07T22:20:40'));
  const res2 = pairAll([fieldRec], [w1], undefined, own);
  assert.equal(res2.pairs.length, 1);
  assert.equal(res2.pairs[0].how, 'time', 'GUANO time pairs with a Field record');
  // exported like any record: Field's layout, the WAV's format, how it was paired
  const ex = planExport(res.pairs, new Map([[res.pairs[0].record.id, 'EMT_1']]), { includeWithoutAudio: false, fixTimeZone: true }, 'now');
  const j = JSON.parse(ex[0].jsonText);
  assert.equal(j.format, 'rthoptera-recording-metadata');
  assert.equal(j.recording_session.latitude, -33.47643);
  assert.equal(j.field_record.ingest.pairing, 'own');
  assert.equal(j.field_record.sound_bit_depth, 16);
  assert.equal(j.field_record.sound_sample_rate_hz, 256000);
  assert.deepEqual(ex[0].files, [{ src: 'E:/EMT/20220107_222042.wav', dstName: 'EMT_1.wav', shiftSecs: null }]);
  assert.equal(j.field_record.voice_note, undefined, 'no voice note in that file');

  // an Echo Meter voice note inside the WAV: exported as the record's voice note
  const wn = emt('20240109_232353.wav', { embeddedNote: { offset: 3063706, len: 484096 } });
  const exn = planExport([{ record: recordFromGuano(wn), wav: wn, how: 'own', deltaS: null, tzShiftH: 0, residualS: null, issues: [] }], new Map([[wn.path + '#guano', 'EMT_2']]), { includeWithoutAudio: false, fixTimeZone: true }, 'now');
  assert.deepEqual(exn[0].files[1], { src: 'E:/EMT/20240109_232353.wav', dstName: 'EMT_2_note.wav', shiftSecs: null, range: { offset: 3063706, len: 484096 } });
  assert.equal(JSON.parse(exn[0].jsonText).field_record.voice_note, 'EMT_2_note.wav');

  // a temperature typed into the note (older sessions)
  const { tempFromNote } = req('./guano.js');
  const cases = {
    'temp 11.5°C': 11.5, 't11.5C': 11.5, 'T 11.5 c': 11.5, 'tmp: 12C': 12, 'Temp=-2,5c': -2.5, 'temperature 12C': 12,
    't52F': 11.1, 'TEMP 72 °F, windy': 22.2, 'cloudy, t 9C': 9, 'temp 20c, cloudy': 20,
    'at 5C': null, 'test 12C': null, '12C': null, 'temp 11.5': null, 'temp 20 calls': null, 't 200C': null, '': null,
  };
  for (const [s, v] of Object.entries(cases)) assert.equal(tempFromNote(s), v, JSON.stringify(s));
  const withTemp = recordFromGuano(emt('t.wav', { guano: text.replace('Note: ', 'Note: temp 11.5°C') }));
  assert.equal(withTemp.tempC, 11.5);
  assert.equal(withTemp.raw.recording_session.temp_c, 11.5);
  assert.equal(withTemp.raw.field_record.temperature_source, 'note');
  assert.ok(withTemp.notes.startsWith('temp 11.5°C'), 'the note itself is kept');
  assert.equal(r.tempC, null, 'no note, no temperature');
}

// --- species typed here, and its taxonomy from GBIF (answers as GBIF gave them)
{
  const { parseMatch, setSpecies, applyTaxonomy, completeTaxonomy, needsTaxonomy, gbifUrl } = req('./taxonomy.js');
  const G = {
    exact: { matchType: 'EXACT', usageKey: 1713034, scientificName: 'Gryllus bimaculatus De Geer, 1773', canonicalName: 'Gryllus bimaculatus', rank: 'SPECIES', status: 'ACCEPTED', species: 'Gryllus bimaculatus', family: 'Gryllidae', order: 'Orthoptera', class: 'Insecta', kingdom: 'Animalia' },
    fuzzy: { matchType: 'FUZZY', usageKey: 1713034, scientificName: 'Gryllus bimaculatus De Geer, 1773', canonicalName: 'Gryllus bimaculatus', rank: 'SPECIES', status: 'ACCEPTED', species: 'Gryllus bimaculatus', family: 'Gryllidae', order: 'Orthoptera' },
    genus: { matchType: 'HIGHERRANK', usageKey: 1685898, scientificName: 'Polycleptis Karsch, 1891', canonicalName: 'Polycleptis', rank: 'GENUS', status: 'ACCEPTED', species: null, family: 'Tettigoniidae', order: 'Orthoptera' },
    synonym: { matchType: 'EXACT', usageKey: 1716828, acceptedUsageKey: 8455875, scientificName: 'Acheta assimilis Fabricius, 1775', canonicalName: 'Acheta assimilis', rank: 'SPECIES', status: 'SYNONYM', species: 'Gryllus assimilis', family: 'Gryllidae', order: 'Orthoptera' },
    none: { matchType: 'NONE', synonym: false },
  };
  assert.equal(gbifUrl(' Polycleptis sp. '), 'https://api.gbif.org/v1/species/match?name=Polycleptis%20sp.');
  const ex = parseMatch(G.exact, 'Gryllus bimaculatus');
  assert.deepEqual([ex.order, ex.family, ex.key, ex.suggestion], ['Orthoptera', 'Gryllidae', 1713034, null]);
  const fz = parseMatch(G.fuzzy, 'Grylus bimaculatus');
  assert.deepEqual([fz.suggestion, fz.reason], ['Gryllus bimaculatus', 'spelling'], 'a misspelling is offered its fix');
  assert.equal(parseMatch(G.exact, 'gryllus bimaculatus').suggestion, 'Gryllus bimaculatus', 'and a lower-case genus');
  const sy = parseMatch(G.synonym, 'Acheta assimilis');
  assert.deepEqual([sy.suggestion, sy.reason, sy.key], ['Gryllus assimilis', 'synonym', 8455875], 'a synonym: the accepted name and key');
  const ge = parseMatch(G.genus, 'Polycleptis sp.');
  assert.deepEqual([ge.family, ge.suggestion], ['Tettigoniidae', null], '"sp." is kept, the genus still gives the family');
  assert.equal(parseMatch(G.exact, 'Gryllus cf. bimaculatus').suggestion, null, '"cf." is kept');
  assert.equal(parseMatch(G.none, 'xyzzy'), null);

  const r = parseRecord(rec('CHL_X_20260101_2000', '2026-01-01T20:00:00'));
  r.species = ''; r.raw.specimen.species = '';
  assert.equal(needsTaxonomy(r), false, 'no species, nothing to look up');
  assert.equal(setSpecies(r, '  Gryllus   bimaculatus '), true);
  assert.equal(r.raw.specimen.species, 'Gryllus bimaculatus', 'spaces tidied, written into the exported record');
  assert.equal(needsTaxonomy(r), true);
  assert.deepEqual(applyTaxonomy(r, ex, 'now'), ['order', 'family']);
  assert.deepEqual([r.raw.specimen.order, r.raw.specimen.family, r.raw.specimen.gbif_key, r.raw.specimen.gbif_match], ['Orthoptera', 'Gryllidae', 1713034, 'EXACT']);
  assert.match(r.raw.field_record.completed_online.sources.family, /GBIF/);
  assert.equal(needsTaxonomy(r), false);
  assert.equal(setSpecies(r, 'Gryllus bimaculatus'), false, 'the same name changes nothing');
  setSpecies(r, 'Polycleptis sp.');
  assert.deepEqual([r.order, r.raw.specimen.family, r.raw.specimen.gbif_key], ['', undefined, undefined], 'a new species drops the old taxonomy');
  applyTaxonomy(r, sy, 'now');
  assert.equal(r.raw.specimen.gbif_match, 'EXACT SYNONYM');

  // the Complete dialog: one request per distinct name; failures reported
  const recs = ['Gryllus bimaculatus', 'gryllus bimaculatus', 'xyzzy', 'Offline name'].map((n, i) => {
    const x = parseRecord(rec('R' + i, '2026-01-01T2' + i + ':00:00'));
    x.id = 'R' + i; setSpecies(x, n); delete x.raw.specimen.order; x.order = ''; x.family = '';
    return x;
  });
  const asked = [];
  const fake = async (url) => { asked.push(url); if (url.includes('Offline')) throw new Error('offline'); return url.includes('xyzzy') ? G.none : G.exact; };
  const out = await completeTaxonomy(recs, fake, { nowIso: 'now' });
  assert.equal(asked.length, 3, 'the same name (any case) is asked once');
  assert.deepEqual(out.map((o) => [o.id, o.filled.join(','), o.failed.join(',')]), [['R0', 'order,family', ''], ['R1', 'order,family', ''], ['R2', '', 'taxonomy'], ['R3', '', 'taxonomy']]);
  assert.equal(recs[1].species, 'gryllus bimaculatus', 'the bulk lookup never changes the species');
  // exported: the specimen block carries the taxonomy
  const exp = planExport([{ record: recs[0], wav: null, how: 'none', deltaS: null, tzShiftH: 0, residualS: null, issues: [] }], new Map([['R0', 'X']]), { includeWithoutAudio: true, fixTimeZone: true }, 'now');
  const sj = JSON.parse(exp[0].jsonText).specimen;
  assert.deepEqual([sj.species, sj.order, sj.family, sj.gbif_key], ['Gryllus bimaculatus', 'Orthoptera', 'Gryllidae', 1713034]);
}

// --- speech: stretches from the detector, transcripts kept and exported into the notes
{
  const { segments } = req('./vadSegments.js');
  const fr = (sec) => Math.round(sec / 0.032); // frames of 32 ms
  const probs = new Array(fr(10)).fill(0.02);
  const on = (a, b, p = 0.9) => { for (let i = fr(a); i < fr(b); i++) probs[i] = p; };
  on(1, 2.5); // a phrase
  on(2.7, 3.2); // a short pause (0.2 s) later: the same phrase
  on(5, 5.1); // a click: too short
  on(7, 8.5, 0.6); // a quieter phrase
  const st = segments(probs, 10);
  assert.equal(st.length, 2, JSON.stringify(st));
  assert.ok(Math.abs(st[0].t0 - 0.85) < 0.05 && Math.abs(st[0].t1 - 3.35) < 0.05, 'joined across the short pause, padded 0.15 s');
  assert.ok(st[1].conf < st[0].conf);
  assert.deepEqual(segments(new Array(300).fill(0.1), 9.6), [], 'no speech');

  const { setVoiceNoteText, setSpokenNotes, spokenNotes, voiceNoteText, transcriptLines, notesWithTranscripts, clock } = req('./transcripts.js');
  assert.deepEqual([clock(3.2), clock(760), clock(3725)], ['0:03', '12:40', '1:02:05']);
  const r = parseRecord(rec('CHL_V_20240109_2323', '2024-01-09T23:23:53'));
  setVoiceNoteText(r, '  Son las 11:24 PM ', 'Whisper base', 'now');
  setSpokenNotes(r, [{ start_s: 1.1, end_s: 4.9, text: 'Grillo en la pared', lang: 'es' }, { start_s: 70, end_s: 72, text: '  ', lang: null }], 'Whisper base', 'now');
  assert.equal(voiceNoteText(r), 'Son las 11:24 PM');
  assert.equal(spokenNotes(r).length, 1, 'an emptied transcript is dropped');
  assert.deepEqual(r.raw.field_record.transcription, { model: 'Whisper base', transcribed_utc: 'now' });
  assert.deepEqual(transcriptLines(r.raw.field_record), ['Voice note: Son las 11:24 PM', 'Spoken at 0:01: Grillo en la pared']);
  assert.equal(notesWithTranscripts('Voice note: Son las 11:24 PM', r.raw.field_record), 'Voice note: Son las 11:24 PM\nSpoken at 0:01: Grillo en la pared', 'a line already there is not added twice');
  setVoiceNoteText(r, '');
  assert.equal(r.raw.field_record.voice_note_text, undefined);
  // exported: the notes carry the transcripts, the record keeps them as data too
  const ex = planExport([{ record: r, wav: null, how: 'none', deltaS: null, tzShiftH: 0, residualS: null, issues: [] }], new Map([[r.id, 'X']]), { includeWithoutAudio: true, fixTimeZone: true }, 'now');
  const j = JSON.parse(ex[0].jsonText).field_record;
  assert.equal(j.notes.split('\n').pop(), 'Spoken at 0:01: Grillo en la pared', j.notes);
  assert.equal(j.spoken_notes[0].text, 'Grillo en la pared');
}

// --- a position typed or picked for a record without one
{
  const { parseLatLon, setPosition, clearManualPosition, isManualPosition } = req('./position.js');
  const near = (p, lat, lon) => p && Math.abs(p.lat - lat) < 1e-4 && Math.abs(p.lon - lon) < 1e-4;
  const ok = {
    '-33.47643, -70.93716': [-33.47643, -70.93716], // as Google Maps copies it
    '-33.47643 -70.93716': [-33.47643, -70.93716],
    '-33.47643;-70.93716': [-33.47643, -70.93716],
    '33.47643 S, 70.93716 W': [-33.47643, -70.93716],
    '70.93716W 33.47643S': [-33.47643, -70.93716], // letters: any order
    '33°28\'35.1"S 70°56\'13.8"W': [-33.476417, -70.937167],
    '33° 28′ 35.1″ S, 70° 56′ 13.8″ O': [-33.476417, -70.937167], // O = oeste
    '-33,47643 -70,93716': [-33.47643, -70.93716], // decimal commas
    '−33.5, −70.9': [-33.5, -70.9], // the minus sign some sites use
    '40.4031, -86.8988': [40.4031, -86.8988],
  };
  for (const [s, [lat, lon]] of Object.entries(ok)) assert.ok(near(parseLatLon(s), lat, lon), s + ' -> ' + JSON.stringify(parseLatLon(s)));
  for (const s of ['', 'Contulmo', '-33.4', '95, 10', '10, 200', '0, 0', '33°75\'0"S 70°0\'0"W', '1, 2, 3']) assert.equal(parseLatLon(s), null, JSON.stringify(s));

  const r = parseRecord(rec('CHL_P_20220107_2220', '2022-01-07T22:20:26'));
  r.lat = r.lon = null; r.raw.recording_session.latitude = r.raw.recording_session.longitude = null;
  assert.equal(clearManualPosition(r), false, 'nothing to remove');
  setPosition(r, { lat: -33.4764321, lon: -70.9371678 }, 'now');
  assert.deepEqual([r.lat, r.lon, r.raw.recording_session.latitude], [-33.476432, -70.937168, -33.476432], 'six decimals, in the exported record');
  assert.equal(r.raw.field_record.position_source, 'manual');
  assert.ok(isManualPosition(r));
  // now Complete missing data can look things up for it, and the "no position" message is gone
  const { gapsOf } = req('./complete.js');
  assert.ok(gapsOf(r, Date.parse('2026-11-29T00:00:00Z')));
  assert.deepEqual(texts(pairAll([r], []).pairs[0]).includes('no position'), false);
  assert.equal(clearManualPosition(r), true);
  assert.deepEqual([r.lat, r.raw.field_record.position_source], [null, undefined]);
  // a GPS position is never removed
  const g = parseRecord(rec('CHL_G_20220107_2220', '2022-01-07T22:20:26'));
  assert.equal(clearManualPosition(g), false);
  assert.ok(g.lat !== null);
}

// --- the species already confirmed, offered as buttons
{
  const { rememberSpecies, forgetSpecies, speciesChoices, knownSpecies } = req('./speciesMemory.js');
  const mem = new Map();
  const store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const m = (order, family, key) => ({ matchType: 'EXACT', status: 'ACCEPTED', key, scientificName: '', rank: 'SPECIES', kingdom: '', className: '', order, family, suggestion: 'x', reason: 'spelling' });
  rememberSpecies('Gryllus bimaculatus', m('Orthoptera', 'Gryllidae', 1), 1, store);
  rememberSpecies('Polycleptis sp.', m('Orthoptera', 'Tettigoniidae', 2), 2, store);
  rememberSpecies('  gryllus   bimaculatus ', m('Orthoptera', 'Gryllidae', 1), 3, store); // used again: to the front, once
  assert.deepEqual(knownSpecies(store).map((k) => k.name), ['gryllus bimaculatus', 'Polycleptis sp.']);
  assert.equal(knownSpecies(store)[0].match.suggestion, null, 'a lookup\'s suggestion is not remembered');
  assert.deepEqual(speciesChoices('Gryllus bimaculatus', store).map((k) => k.name), ['Polycleptis sp.'], 'the record\'s own species is not offered');
  for (let i = 0; i < 20; i++) rememberSpecies('Sp ' + i, m('O', 'F', 100 + i), 10 + i, store);
  assert.equal(speciesChoices('', store).length, 12, 'twelve buttons at most');
  assert.equal(speciesChoices('', store)[0].name, 'Sp 19', 'the most recently used first');
  forgetSpecies('SP 19', store);
  assert.equal(speciesChoices('', store)[0].name, 'Sp 18');
  assert.deepEqual(knownSpecies({ getItem: () => 'not json', setItem() {} }), [], 'a damaged list is no list');
}

// --- which records the export takes: without a species, without a position (both in by default)
{
  const { exportable, planExport: plan } = req('./exportPlan.js');
  const mk = (name, species, lat, wav = true) => {
    const r = parseRecord(rec(name, '2026-11-20T21:14:05'));
    r.id = name; r.species = species; r.raw.specimen.species = species;
    r.lat = lat; r.lon = lat === null ? null : -73;
    return { record: r, wav: wav ? { path: 'C:/' + name + '.wav', name: name + '.wav', format: 1, channels: 1, sampleRate: 48000, bits: 16, durationS: 1, bext: null, ixml: null, guano: null, error: null } : null, how: 'name', deltaS: 0, tzShiftH: 0, residualS: 0, issues: [] };
  };
  const ps = [mk('A', 'Gryllus sp.', -38), mk('B', '', -38), mk('C', 'Gryllus sp.', null), mk('D', '', null), mk('E', 'Gryllus sp.', -38, false)];
  const ids = (o) => exportable(ps, { includeWithoutAudio: false, fixTimeZone: true, ...o }).map((p) => p.record.id).join('');
  assert.equal(ids({}), 'ABCD', 'by default: everything with audio, as before');
  assert.equal(ids({ includeWithoutSpecies: true, includeWithoutPosition: true }), 'ABCD');
  assert.equal(ids({ includeWithoutSpecies: false }), 'AC', 'identified only');
  assert.equal(ids({ includeWithoutPosition: false }), 'AB', 'georeferenced only');
  assert.equal(ids({ includeWithoutSpecies: false, includeWithoutPosition: false }), 'A', 'both');
  assert.equal(ids({ includeWithoutAudio: true, includeWithoutSpecies: false, includeWithoutPosition: false }), 'AE');
  const names = new Map(ps.map((p) => [p.record.id, p.record.id]));
  assert.deepEqual(plan(ps, names, { includeWithoutAudio: false, fixTimeZone: true, includeWithoutPosition: false }, 'now').map((i) => i.name), ['A', 'B'], 'the plan makes the same choice');
}

// --- recorded in captivity: two places kept apart, no outdoor weather or temperature
{
  const { isCaptive, setCaptive, collectionOf, setCollection, setCollectionPosition, cleanDate, needsCollectionPlace, completeCollectionPlaces } = req('./captivity.js');
  const { gapsOf, completeRecords } = req('./complete.js');
  const now = Date.parse('2026-11-29T12:00:00Z');
  const r = parseRecord(rec('USA_Lab_20261128_2100', '2026-11-28T21:00:00'));
  r.tempC = null; r.raw.recording_session.temp_c = null;
  // looked up online before it was marked captive: outdoor weather and an estimated temperature
  Object.assign(r.raw.field_record, { weather: 'Clear', cloud_cover_pct: 5, weather_source: 'open-meteo-history', completed_online: { completed_utc: 'x', sources: { weather: 'm', cloud_cover_pct: 'm', temp_c: 'm', locality: 'n' } } });
  r.tempC = 3.2; r.raw.recording_session.temp_c = 3.2; r.raw.field_record.temperature_source = 'open-meteo-history';
  assert.equal(isCaptive(r), false);
  setCaptive(r, true);
  assert.equal(isCaptive(r), true);
  assert.equal(r.raw.specimen.degree_of_establishment, 'captive', 'Darwin Core: degreeOfEstablishment');
  assert.deepEqual([r.raw.field_record.weather, r.raw.field_record.cloud_cover_pct, r.tempC, r.raw.recording_session.temp_c], [undefined, undefined, null, null], 'the outdoor values looked up are taken away');
  assert.deepEqual(Object.keys(r.raw.field_record.completed_online.sources), ['locality'], 'and their sources; the place stays');
  const g = gapsOf(r, now);
  assert.deepEqual([g.weather, g.temperature], [false, false], 'never looked up for a captive record');
  // a measured temperature is kept when captivity is turned on
  const m = parseRecord(rec('USA_Lab2_20261128_2100', '2026-11-28T21:00:00'));
  m.tempC = 18.5; m.raw.recording_session.temp_c = 18.5; m.raw.field_record.temperature_source = 'ble:Govee';
  setCaptive(m, true);
  assert.deepEqual([m.tempC, m.raw.recording_session.temp_c, m.raw.field_record.temperature_source], [18.5, 18.5, 'ble:Govee'], 'a measured temperature stays');
  // the whole completion: no weather request at all for the captive record
  const urls = [];
  await completeRecords([r], { place: false, elevation: false, weather: true, temperature: true }, async (u) => { urls.push(u); return {}; }, { nowIso: '2026-11-29T12:00:00Z', placeGapMs: 0 });
  assert.equal(urls.length, 0);
  setCaptive(r, false);
  assert.deepEqual([isCaptive(r), r.raw.specimen.degree_of_establishment], [false, undefined]);
  setCaptive(r, true);

  // where the specimen was collected
  assert.equal(needsCollectionPlace(r), false, 'no site yet');
  setCollectionPosition(r, { lat: -38.0123456, lon: -73.2209999 });
  setCollection(r, { date: '2026-10-02', collector: ' F. Rivas ' });
  assert.deepEqual(collectionOf(r), { country: '', countryIso3: null, locality: '', lat: -38.012346, lon: -73.221, date: '2026-10-02', collector: 'F. Rivas' });
  assert.equal(r.lat, 40.403132, 'the recording site is not touched');
  assert.equal(needsCollectionPlace(r), true);
  const calls = [];
  const out = await completeCollectionPlaces([r], async (u) => { calls.push(u); return { address: { town: 'Contulmo', state: 'Biobío Region', country: 'Chile', country_code: 'cl' } }; }, { gapMs: 0 });
  assert.ok(calls[0].includes('lat=-38.01235'), 'looked up at the collection site');
  assert.deepEqual(out[0].filled, ['collection_country', 'collection_locality']);
  const c = collectionOf(r);
  assert.deepEqual([c.country, c.countryIso3, c.locality], ['Chile', 'CHL', 'Contulmo, Biobío Region']);
  assert.equal(r.locality, 'Lafayette, IN', 'the recording place is not touched');
  // moving the site drops the place name that described the old one
  setCollectionPosition(r, { lat: -33.4, lon: -70.6 });
  assert.deepEqual([collectionOf(r).locality, collectionOf(r).country], ['', '']);
  setCollectionPosition(r, null);
  assert.equal(r.raw.specimen.collection_latitude, undefined);
  assert.deepEqual(['2024-01-07', '2024-01', '2024', '', '2024-13', '07/01/2024', '2024-01-32'].map(cleanDate), ['2024-01-07', '2024-01', '2024', '', null, null, null]);
  // exported in the specimen block
  setCollection(r, { locality: 'Nahuelbuta', country: 'Chile' });
  const ex = planExport([{ record: r, wav: null, how: 'none', deltaS: null, tzShiftH: 0, residualS: null, issues: [] }], new Map([[r.id, 'X']]), { includeWithoutAudio: true, fixTimeZone: true }, 'now');
  const j = JSON.parse(ex[0].jsonText);
  assert.deepEqual([j.field_record.captive, j.specimen.degree_of_establishment, j.specimen.collection_locality, j.specimen.collector], [true, 'captive', 'Nahuelbuta', 'F. Rivas']);
}

// --- the specimen catalogue: entered once, given to every recording of the specimen
{
  const C = req('./catalogue.js');
  const { isCaptive, collectionOf } = req('./captivity.js');
  const mem = new Map();
  const store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  // a collection book saved by a Spanish spreadsheet: semicolons, decimal commas, quotes, a DMS cell
  const csv = '\uFEFFCódigo;Especie;Sexo;Localidad;País;Latitud;Longitud;Fecha;Colector;Notas\r\n' +
    'CON-021;Gryllus sp.;M;"Nahuelbuta; camino a Cabrera";Chile;-37,8123;-73,0456;2026-10-02;F. Rivas;vivo\r\n' +
    'CON-022;Conocephalus sp.;F;Contulmo;Chile;38°00\'35"S;73°13\'46"W;2026-10-03;F. Rivas;\r\n' +
    ';sin código;;;;;;;;\r\n';
  const r1 = C.specimensFromCsv(csv, true);
  assert.equal(r1.error, null);
  assert.equal(r1.entries.length, 2);
  assert.equal(r1.skipped, 1, 'a row without an ID');
  assert.deepEqual(r1.unknownColumns, ['Notas']);
  const [a, b] = r1.entries;
  assert.deepEqual([a.id, a.species, a.sex, a.captive, a.collection.locality, a.collection.lat, a.collection.lon, a.collection.date, a.collection.collector], ['CON-021', 'Gryllus sp.', 'M', true, 'Nahuelbuta; camino a Cabrera', -37.8123, -73.0456, '2026-10-02', 'F. Rivas']);
  assert.ok(Math.abs(b.collection.lat + 38.00972) < 1e-4 && Math.abs(b.collection.lon + 73.22944) < 1e-4, 'DMS cells');
  assert.equal(C.specimensFromCsv('species,locality\nGryllus,X\n', true).error, 'no specimen ID column');
  const en = C.specimensFromCsv('specimen_id,species,captive,coordinates\nA1,Gryllus,no,"-33.4, -70.6"\nA2,Acheta,yes,\n', true);
  assert.deepEqual(en.entries.map((e) => [e.id, e.captive, e.collection.lat]), [['A1', false, -33.4], ['A2', true, null]], 'a captive column wins over the default');

  assert.deepEqual(C.upsert(r1.entries, store), { added: 2, updated: 0 });
  assert.deepEqual(C.upsert([{ ...a, sex: 'F' }], store), { added: 0, updated: 1 }, 'same ID: replaced');
  const list = C.loadCatalogue(store);
  assert.equal(list.length, 2);
  assert.equal(C.findSpecimen('  con-021 ', list).sex, 'F', 'IDs match whatever the case and spaces');

  // given to the recordings of that specimen, only where they are empty
  const mk = (name, spec, species = '') => { const r = parseRecord(rec(name, '2026-11-28T21:00:00')); r.id = name; C.setSpecimenId(r, spec); r.species = ''; r.raw.specimen.species = ''; if (species) { r.species = species; r.raw.specimen.species = species; } return r; };
  const x1 = mk('X1', 'CON-021'), x2 = mk('X2', 'con-021', 'Gryllus bimaculatus'), x3 = mk('X3', 'OTHER');
  const res = C.applyCatalogue([x1, x2, x3], list);
  assert.deepEqual(res.map((o) => o.id), ['X1', 'X2'], 'only the specimen\'s recordings');
  assert.equal(x1.species, 'Gryllus sp.');
  assert.equal(x2.species, 'Gryllus bimaculatus', 'a species already there is kept');
  assert.ok(isCaptive(x1) && isCaptive(x2));
  assert.deepEqual([collectionOf(x1).locality, collectionOf(x1).lat, x1.raw.specimen.sex], ['Nahuelbuta; camino a Cabrera', -37.8123, 'F']);
  assert.equal(x1.lat, 40.403132, 'the recording site is never changed');
  assert.deepEqual(C.applyCatalogue([x1], list), [], 'applying again changes nothing');
  assert.equal(C.applyCatalogue([x3], list).length, 0);
  // a record's specimen saved to the catalogue
  const s3 = C.specimenFromRecord(x1);
  assert.deepEqual([s3.id, s3.species, s3.captive, s3.collection.locality], ['CON-021', 'Gryllus sp.', true, 'Nahuelbuta; camino a Cabrera']);
  assert.equal(C.specimenFromRecord(mk('X4', '')), null);
  C.removeSpecimen('CON-022', store);
  assert.deepEqual(C.loadCatalogue(store).map((s) => s.id), ['CON-021']);
}

// --- collection events: individuals collected before they have IDs, grouped by one event (one place)
{
  const C = req('./catalogue.js');
  const { collectionOf } = req('./captivity.js');
  const mem = new Map();
  const store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const ev = C.eventsFromCsv('Evento;Localidad;País;Coordenadas;Fecha;Colector\nNAH-01;Nahuelbuta;Chile;"-37.8123, -73.0456";2026-10-02;F. Rivas\nCON-03;Contulmo;Chile;38°00\'35"S 73°13\'46"W;2026-10-03;F. Rivas\n;x;;;;\n');
  assert.equal(ev.error, null);
  assert.deepEqual(ev.entries.map((e) => [e.code, e.collection.locality, e.collection.lat]), [['NAH-01', 'Nahuelbuta', -37.8123], ['CON-03', 'Contulmo', ev.entries[1].collection.lat]]);
  assert.ok(Math.abs(ev.entries[1].collection.lat + 38.00972) < 1e-4);
  assert.equal(ev.skipped, 1);
  assert.equal(C.eventsFromCsv('locality\nX\n').error, 'no event code column');
  assert.equal(C.eventsFromCsv('code,locality\nE1,X\n').entries[0].code, 'E1', 'a plain "code" column in an events file');
  const events = ev.entries; // (kept as files in the events folder; see eventsStore)

  // a recording with only the event code (no specimen ID yet): it gets the event's site
  const mk = (name) => { const r = parseRecord(rec(name, '2026-11-28T21:00:00')); r.id = name; C.setSpecimenId(r, ''); return r; };
  const a = mk('A');
  C.setCollectionEvent(a, ' nah-01 ');
  assert.equal(C.collectionEventOf(a), 'nah-01');
  assert.deepEqual(C.applyCatalogue([a], [], events)[0].filled, ['collection_position', 'collection_locality', 'collection_country', 'collection_date', 'collection_collector']);
  assert.deepEqual([collectionOf(a).locality, collectionOf(a).lat, collectionOf(a).collector], ['Nahuelbuta', -37.8123, 'F. Rivas']);
  assert.deepEqual(C.applyCatalogue([a], [], events), [], 'again: nothing');
  // a specimen that names its event: its recordings get the event code and, through it, the site
  const sp = C.specimensFromCsv('specimen_id,species,collection_event\nS1,Gryllus sp.,CON-03\n', true).entries;
  assert.equal(sp[0].event, 'CON-03');
  const b = mk('B');
  C.setSpecimenId(b, 'S1');
  const fb = C.applyCatalogue([b], sp, events)[0].filled;
  assert.ok(fb.includes('collection_event') && fb.includes('collection_locality'), fb.join());
  assert.deepEqual([C.collectionEventOf(b), collectionOf(b).locality], ['CON-03', 'Contulmo']);
  // a site the specimen already has wins over its event's
  const own = { ...sp[0], id: 'S2', collection: { ...sp[0].collection, locality: 'Own site', lat: -30, lon: -70 } };
  const c = mk('C');
  C.setSpecimenId(c, 'S2');
  C.applyCatalogue([c], [own], events);
  assert.deepEqual([collectionOf(c).locality, collectionOf(c).lat, collectionOf(c).date], ['Own site', -30, '2026-10-03'], 'the event fills only what the specimen lacks');
  // a record's site saved as an event
  const d = mk('D');
  C.setCollectionEvent(d, 'NEW-1');
  const { setCollection } = req('./captivity.js');
  setCollection(d, { locality: 'Cañete', lat: -37.8, lon: -73.4 });
  assert.deepEqual(C.eventFromRecord(d), { code: 'NEW-1', collection: { ...collectionOf(d) } });
  assert.equal(C.eventFromRecord(mk('E')), null);
  // exported with the record
  const ex = planExport([{ record: b, wav: null, how: 'none', deltaS: null, tzShiftH: 0, residualS: null, issues: [] }], new Map([['B', 'B']]), { includeWithoutAudio: true, fixTimeZone: true }, 'now');
  assert.equal(JSON.parse(ex[0].jsonText).specimen.collection_event, 'CON-03');
}

// --- collection events as files: geometry (transect, area), Darwin Core metadata, linked records
{
  const G = req('./eventGeo.js');
  const S = req('./eventsStore.js');
  const C = req('./catalogue.js');
  const { collectionOf } = req('./captivity.js');
  const near = (a, b, tol) => Math.abs(a - b) <= tol;
  // distances and sizes against known values
  assert.ok(near(G.distanceM({ lat: 0, lon: 0 }, { lat: 1, lon: 0 }), 111195, 5), '1° of latitude');
  // a square of about 100 m × 100 m at 38°S (0.0009° lat ≈ 100 m; lon scaled by cos 38°)
  const dLat = 100 / 111195, dLon = 100 / (111195 * Math.cos((38 * Math.PI) / 180));
  const sq = [{ lat: -38, lon: -73 }, { lat: -38, lon: -73 + dLon }, { lat: -38 + dLat, lon: -73 + dLon }, { lat: -38 + dLat, lon: -73 }];
  const inner = { lat: -38 + dLat / 2, lon: -73 + dLon / 2 };
  const hull = G.convexHull([...sq, inner, sq[0]]);
  assert.equal(hull.length, 4, 'the inner point and the repeat are not on the hull');
  assert.ok(near(G.areaM2(hull), 10000, 15), 'area ' + G.areaM2(hull));
  const ca = G.centroid([...sq, inner], 'area');
  assert.ok(near(ca.lat, inner.lat, 1e-7) && near(ca.lon, inner.lon, 1e-7), 'the area centroid is the middle');
  assert.ok(near(G.lengthM([sq[0], sq[1], sq[2]]), 200, 0.5), 'transect length');
  // a transect's centroid is weighted by length: an L with a long and a short leg
  const ct = G.centroid([{ lat: 0, lon: 0 }, { lat: 0, lon: 0.003 }, { lat: 0.001, lon: 0.003 }], 'transect');
  assert.ok(ct.lon > 0.0015 && ct.lat < 0.0005, 'pulled towards the long leg');
  assert.ok(near(G.uncertaintyM([...sq], ca), Math.hypot(50, 50), 1), 'radius to the farthest point');
  // footprints, longitude first
  assert.equal(G.footprintWkt([{ lat: -37.5, lon: -73.25 }], 'points'), 'POINT (-73.25 -37.5)');
  assert.equal(G.footprintWkt([{ lat: 1, lon: 2 }, { lat: 3, lon: 4 }], 'transect'), 'LINESTRING (2 1, 4 3)');
  assert.ok(/^POLYGON \(\(.*\)\)$/.test(G.footprintWkt(sq, 'area')));
  const ring = G.footprintGeoJson(sq, 'area').coordinates[0];
  assert.deepEqual(ring[0], ring[ring.length - 1], 'a closed ring');
  assert.equal(G.footprintWkt([{ lat: 1, lon: 2 }, { lat: 3, lon: 4 }], 'points'), 'MULTIPOINT ((2 1), (4 3))');
  assert.equal(G.footprintWkt([], 'area'), null);
  assert.ok(G.fitZoom(sq, 1600, 1000) >= 15, 'a 100 m square is shown close up');
  // points all on a line (the demo's records, along a road): an "area" of them is that line
  const line = [{ lat: -38.0097, lon: -73.2295 }, { lat: -38.0089, lon: -73.2303 }, { lat: -38.0085, lon: -73.2307 }, { lat: -38.0116, lon: -73.2276 }];
  assert.ok(G.flatArea(line));
  assert.ok(/^LINESTRING \(-73\.2307 -38\.0085, -73\.2276 -38\.0116\)$/.test(G.footprintWkt(line, 'area')) || /^LINESTRING \(-73\.2276 -38\.0116, -73\.2307 -38\.0085\)$/.test(G.footprintWkt(line, 'area')), G.footprintWkt(line, 'area'));
  const cl = G.centroid(line, 'area');
  assert.ok(near(cl.lat, (-38.0085 - 38.0116) / 2, 1e-6) && near(cl.lon, (-73.2307 - 73.2276) / 2, 1e-6), "the line's middle");
  const dl = S.derived({ ...S.emptyEvent('x'), kind: 'area', points: line });
  assert.deepEqual([dl.areaM2, dl.flat], [null, true]);
  assert.equal(G.footprintGeoJson(line, 'area').type, 'LineString');

  // the file: written and read back the same; derived values in Darwin Core terms
  const e = { ...S.emptyEvent('2026-11-29T00:00:00Z'), code: 'NAH-01', locality: 'Nahuelbuta', country: 'Chile', collector: 'F. Rivas', start: '2026-10-02T21:00', end: '2026-10-02T23:30', kind: 'area', points: [...sq, inner] };
  const j = JSON.parse(S.toJson(e));
  assert.equal(j.format, 'rthoptera-collection-event');
  assert.equal(j.event_date, '2026-10-02T21:00/2026-10-02T23:30', 'eventDate, start/end');
  assert.ok(/^POLYGON/.test(j.footprint_wkt));
  assert.ok(near(j.area_m2, 10000, 15) && j.transect_length_m === null);
  assert.ok(j.coordinate_uncertainty_m >= 70 && j.coordinate_uncertainty_m <= 72);
  assert.deepEqual(S.fromJson(S.toJson(e)), { ...e, points: e.points.map((q) => ({ lat: +q.lat.toFixed(6), lon: +q.lon.toFixed(6) })) }, 'round trip');
  assert.equal(S.fromJson('{"format":"something else","code":"x"}'), null);
  assert.equal(S.fromJson('not json'), null);
  assert.deepEqual(['2026-10-02', '2026-10-02 21:00', '2026-10-02T21:00', '', '02/10/2026', '2026-10-02 25:00'].map(S.cleanDateTime), ['2026-10-02', '2026-10-02T21:00', '2026-10-02T21:00', '', null, null]);
  assert.equal(S.fileBase('NAH 01/2026:a'), 'NAH 01_2026_a');
  // points that keep their records' times: the start and end follow them
  const timed = [{ lat: -30.6, lon: -71.3, t: '2024-01-03T21:35' }, { lat: -30.61, lon: -71.31, t: '2024-01-03T21:50', t2: '2024-01-03T22:14' }, { lat: -30.62, lon: -71.32 }];
  assert.deepEqual(S.datesFromTimes(timed), { start: '2024-01-03T21:35', end: '2024-01-03T22:14' }, 'earliest t, latest t2');
  assert.deepEqual(S.datesFromTimes([timed[0], timed[2]]), { start: '2024-01-03T21:35', end: '2024-01-03T21:35' }, 'the later point removed: the end follows');
  assert.equal(S.datesFromTimes([timed[2]]), null, 'no timed point: no dates');
  const et = { ...S.emptyEvent('x'), code: 'T1', points: timed, start: '2024-01-03T21:35', end: '2024-01-03T22:14' };
  const jt = JSON.parse(S.toJson(et));
  assert.deepEqual(jt.points, [[-30.6, -71.3, '2024-01-03T21:35'], [-30.61, -71.31, '2024-01-03T21:50', '2024-01-03T22:14'], [-30.62, -71.32]]);
  assert.equal(jt.dates_from_points, true);
  assert.deepEqual(S.fromJson(S.toJson(et)).points, timed, 'times read back');
  // an event saved before points had times: read as before, its dates not taken over
  const old = S.fromJson(JSON.stringify({ format: 'rthoptera-collection-event', code: 'OLD', points: [[-30.6, -71.3]], start_local: '2024-01-03T20:00' }));
  assert.deepEqual([old.points, old.datesFromPoints, old.start], [[{ lat: -30.6, lon: -71.3 }], false, '2024-01-03T20:00']);
  assert.equal(S.fromJson(JSON.stringify({ format: 'rthoptera-collection-event', code: 'B', points: [[1, 2, 'not a date']] })).points[0].t, undefined, 'a bad time is dropped');
  // automatic codes: country, start date, the next number for them
  assert.equal(S.autoCode({ countryIso3: 'CHL', start: '2026-10-02T21:00', end: '' }, [], '2026-11-29'), 'CHL-20261002-01');
  assert.equal(S.autoCode({ countryIso3: 'CHL', start: '2026-10-02T21:00', end: '' }, ['CHL-20261002-01', 'chl-20261002-03', 'CHL-20261003-07', 'NAH-01'], '2026-11-29'), 'CHL-20261002-04', 'after the highest of that country and date');
  assert.equal(S.autoCode({ countryIso3: null, start: '', end: '' }, ['CE-20261129-01'], '2026-11-29'), 'CE-20261129-02', 'no country or date yet: CE and today');
  assert.equal(S.autoCode({ countryIso3: 'arg', start: '', end: '2026-12-01' }, [], '2026-11-29'), 'ARG-20261201-01', 'the end date when there is no start');
  assert.equal(S.fileBase('..x'), '_x');

  // a record linked to the event: its centroid, start date, collector, footprint and interval
  const ev = (() => { const { extra, ...collection } = S.asCollection(e); return { code: e.code, collection, extra }; })();
  const r = parseRecord(rec('R1', '2026-10-02T21:30:00'));
  C.setSpecimenId(r, '');
  C.setCollectionEvent(r, 'nah-01');
  const filled = C.applyCatalogue([r], [], [ev])[0].filled;
  assert.ok(filled.includes('collection_footprint') && filled.includes('collection_position'), filled.join());
  const c = collectionOf(r);
  assert.ok(near(c.lat, inner.lat, 1e-6) && c.date === '2026-10-02' && c.collector === 'F. Rivas');
  assert.ok(/^POLYGON/.test(r.raw.specimen.collection_footprint_wkt));
  assert.equal(r.raw.specimen.collection_event_date, '2026-10-02T21:00/2026-10-02T23:30');
  assert.ok(r.raw.specimen.collection_coordinate_uncertainty_m > 0);

  // several recordings at once
  const LK = req('./eventLinks.js');
  const rA = parseRecord(rec('A', '2024-01-03T21:35:00'));
  const rB = parseRecord(rec('B', '2024-01-03T21:50:00'));
  const rC = parseRecord(rec('C', '2024-01-03T22:14:00'));
  rC.lat = -30.6; rC.lon = -71.3;
  C.setCollectionEvent(rC, 'OTHER-1');
  assert.deepEqual(LK.linkSummary([rA, rB, rC]), [{ code: '', n: 2 }, { code: 'OTHER-1', n: 1 }]);
  assert.equal(LK.linkRecords([rA, rB, rC], 'NAH-01', [ev]), 3, 'all three linked');
  assert.deepEqual([rA, rB, rC].map(C.collectionEventOf), ['NAH-01', 'NAH-01', 'NAH-01']);
  assert.equal(collectionOf(rB).collector, 'F. Rivas', 'each gets what the event says');
  assert.equal(LK.linkRecords([rA, rB], 'NAH-01', [ev]), 0, 'already linked: nothing changes');
  assert.equal(LK.linkRecords([rA, rB], 'NEW-9', []), 2, 'an unknown code is still given');
  assert.equal(LK.linkRecords([rA, rB], '', []), 2, 'removed');
  assert.deepEqual(LK.linkSummary([rA, rB]), [{ code: '', n: 2 }]);
  // a new event from them: positions in time order (same spot: one point, earliest and latest time)
  const seed = LK.eventSeed([rC, rB, rA]);
  assert.deepEqual(seed.points, [
    { lat: 40.403132, lon: -86.89881, t: '2024-01-03T21:35', t2: '2024-01-03T21:50' },
    { lat: -30.6, lon: -71.3, t: '2024-01-03T22:14' },
  ]);
  assert.deepEqual([seed.start, seed.end, seed.datesFromPoints, seed.country, seed.countryIso3, seed.locality], ['2024-01-03T21:35', '2024-01-03T22:14', true, 'United States', 'USA', 'Lafayette, IN']);
  // a captive record gives where its specimen was collected, with no time, and its collection date
  const rK = parseRecord(rec('K', '2024-02-10T10:00:00'));
  const Cap = req('./captivity.js');
  Cap.setCaptive(rK, true);
  Cap.setCollection(rK, { lat: -33.4, lon: -70.9, date: '2024-01-07', locality: 'Lo Prado', country: 'Chile', countryIso3: 'CHL' });
  const sk = LK.eventSeed([rK]);
  assert.deepEqual([sk.points, sk.start, sk.end, sk.locality, sk.countryIso3], [[{ lat: -33.4, lon: -70.9 }], '2024-01-07', '', 'Lo Prado', 'CHL']);
}

console.log('all explorer logic tests passed');
