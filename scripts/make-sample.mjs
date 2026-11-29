// Builds a small sample session to try the explorer:  sample/field  (Rthoptera Field records,
// one of them as a shared .zip)  and  sample/card  (WAVs as a MixPre writes them, with bext
// and iXML, recorded with the recorder's time zone 3 h off). Place: Contulmo, Chile.
//   node scripts/make-sample.mjs
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { execSync } from 'node:child_process';

const root = join(process.cwd(), 'sample');
rmSync(root, { recursive: true, force: true });
const field = join(root, 'field');
const card = join(root, 'card');
mkdirSync(field, { recursive: true });
mkdirSync(card, { recursive: true });

const pad = (n, w = 2) => String(n).padStart(w, '0');

// --- WAV with bext + iXML: a few chirps (insect-like) on channel 1, noise on channel 2
function wav(path, { date, time, take, secs = 8, sr = 48000 }) {
  const frames = secs * sr;
  const data = Buffer.alloc(frames * 2 * 3);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
  for (let i = 0; i < frames; i++) {
    const t = i / sr;
    const ph = t % 0.5; // a 30 ms chirp every 0.5 s, 7–9 kHz
    const chirp = ph < 0.03 ? Math.sin(2 * Math.PI * (7000 + 66000 * ph) * ph) * 0.6 * Math.sin((Math.PI * ph) / 0.03) : 0;
    const v1 = Math.round((chirp + rnd() * 0.01) * 8388607);
    const v2 = Math.round(rnd() * 0.02 * 8388607);
    data.writeIntLE(v1, i * 6, 3);
    data.writeIntLE(v2, i * 6 + 3, 3);
  }
  const bext = Buffer.alloc(602);
  bext.write(`sTAKE=${take}\r\nsTRK1=Mic 1\r\nsTRK2=Mic 2\r\n`, 0, 'ascii');
  bext.write('Sound Devices', 256, 'ascii');
  bext.write(date, 320, 'ascii');
  bext.write(time, 330, 'ascii');
  const [h, m, s] = time.split(':').map(Number);
  const tr = BigInt((h * 3600 + m * 60 + s) * sr);
  bext.writeUInt32LE(Number(tr & 0xffffffffn), 338);
  bext.writeUInt32LE(Number(tr >> 32n), 342);
  let ixml = Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?><BWFXML><PROJECT>Sample</PROJECT><SCENE>Contulmo</SCENE><TAKE>${take}</TAKE>` +
      `<BWF_ORIGINATION_DATE>${date}</BWF_ORIGINATION_DATE><BWF_ORIGINATION_TIME>${time}</BWF_ORIGINATION_TIME>` +
      `<TRACK_LIST><TRACK><NAME>Mic 1</NAME></TRACK><TRACK><NAME>Mic 2</NAME></TRACK></TRACK_LIST></BWFXML>`,
  );
  if (ixml.length % 2) ixml = Buffer.concat([ixml, Buffer.from(' ')]);
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0);
  fmt.writeUInt16LE(2, 2);
  fmt.writeUInt32LE(sr, 4);
  fmt.writeUInt32LE(sr * 6, 8);
  fmt.writeUInt16LE(6, 12);
  fmt.writeUInt16LE(24, 14);
  const chunk = (id, b) => {
    const h = Buffer.alloc(8);
    h.write(id, 0, 'ascii');
    h.writeUInt32LE(b.length, 4);
    return Buffer.concat([h, b]);
  };
  const body = Buffer.concat([Buffer.from('WAVE'), chunk('fmt ', fmt), chunk('bext', bext), chunk('iXML', ixml), chunk('data', data)]);
  const head = Buffer.alloc(8);
  head.write('RIFF', 0, 'ascii');
  head.writeUInt32LE(body.length, 4);
  writeFileSync(path, Buffer.concat([head, body]));
}

// --- Rthoptera Field records (Logger mode); phone in UTC-3, recorder clock set to UTC+0
const base = { lat: -38.0105, lon: -73.2287 };
const takes = [
  { take: '021', start: [2026, 11, 20, 21, 14, 5], species: 'Gryllus sp.', jitter: 0.0008 },
  { take: '022', start: [2026, 11, 20, 21, 31, 40], species: 'Conocephalus sp.', jitter: -0.0011 },
  { take: '023', start: [2026, 11, 20, 22, 2, 12], species: '', jitter: 0.0016, noRecorderFile: true },
  { take: '024', start: [2026, 11, 20, 22, 40, 0], species: 'Gryllus sp.', jitter: 0.002, noAudio: true },
];
for (const t of takes) {
  const [y, mo, d, h, mi, s] = t.start;
  const local = `${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:${pad(s)}.000-03:00`;
  const utc = new Date(Date.UTC(y, mo - 1, d, h + 3, mi, s)).toISOString();
  const end = new Date(Date.UTC(y, mo - 1, d, h + 3, mi, s + 8)).toISOString();
  const name = `CHL_Contulmo-Biobio_${y}${pad(mo)}${pad(d)}_${pad(h)}${pad(mi)}`;
  const file = `MixPre-${t.take}.WAV`;
  const rec = {
    format: 'rthoptera-recording-metadata',
    recording_session: { country: 'Chile', locality: 'Contulmo, Biobío', date: local.slice(0, 10), time: local.slice(11, 16), temp_c: 14.5, latitude: +(base.lat + t.jitter).toFixed(6), longitude: +(base.lon - t.jitter).toFixed(6), elevation_m: 320, recorder: 'Sound Devices MixPre-3', microphone: 'Sennheiser MKH 8020', accessories: '' },
    specimen: { specimen_id: t.species ? 'CON-' + t.take : '', species: t.species },
    field_record: {
      app: 'Rthoptera Field', app_version: '0.2.0', created_utc: end, timezone_offset_min: -180, country_iso3: 'CHL', mode: 'metadata_only',
      notes: `[file ${t.noRecorderFile ? 'unknown' : file}; Sound Devices MixPre-3; controlled over Bluetooth by Rthoptera Field]`,
      satellite_image: null, voice_note: null, mark_utc: utc, mark_local: local,
      recording_start_local: local, recording_end_local: null, recording_start_utc: utc, recording_end_utc: end,
      recorder_clock_offset_s: null, sound_file: null, recorder_file: t.noRecorderFile ? null : file,
    },
  };
  const dir = join(field, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name + '.json'), JSON.stringify(rec, null, 2));
  if (!t.noAudio) {
    // the recorder thinks it is 3 h later (time zone UTC+0 instead of UTC-3). Field's start is
    // the file's start (pre-roll included), so otherwise the two agree.
    const w = new Date(Date.UTC(y, mo - 1, d, h + 3, mi, s));
    wav(join(card, file), {
      date: `${w.getUTCFullYear()}-${pad(w.getUTCMonth() + 1)}-${pad(w.getUTCDate())}`,
      time: `${pad(w.getUTCHours())}:${pad(w.getUTCMinutes())}:${pad(w.getUTCSeconds())}`,
      take: t.take,
    });
  }
}
// a stray WAV with no record
wav(join(card, 'MixPre-020.WAV'), { date: '2026-11-21', time: '00:05:00', take: '020', secs: 3 });

// share the second record as Rthoptera Field does: a .zip of its folder's files
const second = join(field, 'CHL_Contulmo-Biobio_20261120_2131');
try {
  execSync(`powershell -NoProfile -Command "Compress-Archive -Path '${second}\\*' -DestinationPath '${second}.zip' -Force"`);
  rmSync(second, { recursive: true, force: true });
} catch {
  console.log('(zip not made: PowerShell Compress-Archive not available; the record stays a folder)');
}
console.log('sample written to', root);
