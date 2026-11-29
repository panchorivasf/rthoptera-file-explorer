// GUANO: the metadata bat detectors write into their WAV files (a `guan` chunk of
// "Key: value" lines; https://github.com/riggsd/guano-spec). Wildlife Acoustics' Echo Meter
// Touch writes it, for example:
//
//   GUANO|Version: 1.0
//   Timestamp: 2022-01-07 22:20:42-0300
//   Loc Position: -33.47643 -70.93716
//   Loc Elevation: 757.83055
//   Make: Wildlife Acoustics
//   Model: Echo Meter Touch 2 Pro
//   Species Auto ID: EPTFUS
//
// A WAV with GUANO and no Rthoptera Field record gets a record made from it
// (recordFromGuano), so it can be completed online and exported like any other.

import { naiveMs, stem } from './records';
import type { FieldRecord, WavInfo } from './types';

export type Guano = Map<string, string>;

/** "Key: value" lines -> map (keys as written; a value may itself contain ": "). */
export function parseGuano(text: string | null | undefined): Guano | null {
  if (!text || !/^\s*GUANO\|/.test(text)) return null;
  const g: Guano = new Map();
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const k = line.slice(0, i).trim();
    const v = line.slice(i + 1).trim();
    if (k) g.set(k, v);
  }
  return g;
}

export type GuanoTime = {
  local: string; // wall-clock time as written, "2022-01-07T22:20:42"
  naiveMs: number; // the same, read as if UTC (to compare with other wall-clock times)
  offsetMin: number | null; // UTC offset when the timestamp has one
  utcMs: number | null;
};

/**
 * The GUANO Timestamp: ISO 8601 with a space or a T, an optional fraction, and an optional
 * offset (-0300, -03:00, -03, Z). Without an offset the time is local and its zone unknown.
 */
export function guanoTime(g: Guano | null): GuanoTime | null {
  const s = g?.get('Timestamp');
  if (!s) return null;
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2}(?:\.\d+)?)\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/.exec(s.trim());
  if (!m) return null;
  const local = m[1] + 'T' + m[2].replace(/(\.\d{3})\d+$/, '$1');
  const n = naiveMs(local);
  if (n === null) return null;
  let offsetMin: number | null = null;
  if (m[3] === 'Z') offsetMin = 0;
  else if (m[3]) {
    const sign = m[3][0] === '-' ? -1 : 1;
    const d = m[3].slice(1).replace(':', '');
    offsetMin = sign * (parseInt(d.slice(0, 2), 10) * 60 + (d.length > 2 ? parseInt(d.slice(2, 4), 10) : 0));
  }
  return { local, naiveMs: n, offsetMin, utcMs: offsetMin === null ? null : n - offsetMin * 60000 };
}

const num = (s: string | undefined): number | null => {
  if (s === undefined || s.trim() === '') return null;
  const v = parseFloat(s);
  return isFinite(v) ? v : null;
};

/** "Loc Position: -33.47643 -70.93716" (latitude, longitude in decimal degrees) */
export function guanoPosition(g: Guano | null): { lat: number; lon: number } | null {
  const p = g?.get('Loc Position')?.trim().split(/[\s,]+/);
  if (!p || p.length < 2) return null;
  const lat = parseFloat(p[0]);
  const lon = parseFloat(p[1]);
  if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  if (lat === 0 && lon === 0) return null; // no fix
  return { lat, lon };
}

/**
 * An air temperature typed into a detector's text note, in °C (one decimal), or null:
 * "temp 11.5°C", "t11.5C", "tmp: 52 F", "Temp=-2,5c", "temperature 12C". The word (temp, tmp, t,
 * temperature), then a number (whole or decimal, "." or ","), then C or F; °F is converted.
 */
export function tempFromNote(note: string | null | undefined): number | null {
  if (!note) return null;
  const m = /(?:^|[^a-z])(?:temp(?:erature)?|tmp|t)\s*[:=]?\s*(-?\d+(?:[.,]\d+)?)\s*(?:°|º|deg)?\s*([cf])(?![a-z])/i.exec(note);
  if (!m) return null;
  const v = parseFloat(m[1].replace(',', '.'));
  if (!isFinite(v)) return null;
  const c = m[2].toLowerCase() === 'f' ? ((v - 32) * 5) / 9 : v;
  if (c < -60 || c > 60) return null; // not an air temperature: a misread
  return Math.round(c * 10) / 10;
}

const pad = (n: number) => (n < 10 ? '0' : '') + n;
const offsetText = (min: number) => (min < 0 ? '-' : '+') + pad(Math.floor(Math.abs(min) / 60)) + ':' + pad(Math.abs(min) % 60);

/**
 * A Field record (the JSON Rthoptera Field writes) made from a WAV's GUANO, or null when the
 * GUANO has no timestamp. Nothing is invented: what GUANO lacks stays empty, for "Complete
 * missing data" to look up.
 */
export function recordFromGuano(w: WavInfo): FieldRecord | null {
  const g = parseGuano(w.guano);
  const time = guanoTime(g);
  if (!g || !time) return null;
  const pos = guanoPosition(g);
  const elev = num(g.get('Loc Elevation'));
  const recorder = [g.get('Make'), g.get('Model')].filter(Boolean).join(' ');
  // an Echo Meter writes "No ID" when it found nothing
  const species = (k: string) => {
    const v = (g.get(k) || '').trim();
    return /^no ?id$/i.test(v) ? '' : v;
  };
  const manual = species('Species Manual ID');
  const auto = species('Species Auto ID');
  const facts = [
    'metadata from the WAV file (GUANO)',
    recorder + (g.get('Serial') ? ' SN ' + g.get('Serial') : '') + (g.get('Firmware Version') ? ', ' + g.get('Firmware Version') : ''),
    ...(auto ? ['species auto ID ' + auto] : []),
  ].filter(Boolean);
  const note = g.get('Note') || '';
  // older sessions: the temperature was often typed into the note ("temp 11.5°C")
  const tempC = tempFromNote(note);
  const dir = w.path.replace(/[\\/][^\\/]*$/, '');
  const startLocal = time.local + (time.offsetMin === null ? '' : offsetText(time.offsetMin));
  const raw = {
    format: 'rthoptera-recording-metadata',
    recording_session: {
      country: '',
      locality: '',
      date: time.local.slice(0, 10),
      time: time.local.slice(11, 16),
      temp_c: tempC,
      latitude: pos ? +pos.lat.toFixed(6) : null,
      longitude: pos ? +pos.lon.toFixed(6) : null,
      elevation_m: elev === null ? null : Math.round(elev),
      recorder,
      microphone: '',
      accessories: '',
    },
    specimen: { specimen_id: '', species: manual },
    field_record: {
      mode: 'metadata_only',
      created_from: 'guano',
      timezone_offset_min: time.offsetMin,
      elevation_source: elev === null ? null : 'gps',
      temperature_source: tempC === null ? null : 'note', // read from the detector's text note
      notes: [note, '[' + facts.join('; ') + ']'].filter(Boolean).join('\n'),
      recording_start_local: startLocal,
      recording_start_utc: time.utcMs === null ? null : new Date(time.utcMs).toISOString(),
      recorder_file: w.name,
      guano: Object.fromEntries(g), // everything the file said, kept as written
    },
  };
  return {
    id: w.path + '#guano',
    dir,
    jsonPath: '',
    name: stem(w.name),
    raw,
    mode: 'metadata_only',
    country: '',
    countryIso3: null,
    locality: '',
    date: raw.recording_session.date,
    time: raw.recording_session.time,
    lat: raw.recording_session.latitude,
    lon: raw.recording_session.longitude,
    elevationM: raw.recording_session.elevation_m,
    tempC,
    species: manual,
    specimenId: '',
    order: '',
    family: '',
    recorder,
    microphone: '',
    notes: raw.field_record.notes,
    startLocal,
    startNaiveMs: time.naiveMs,
    startUtcMs: time.utcMs,
    endUtcMs: time.utcMs === null || !w.durationS ? null : time.utcMs + Math.round(w.durationS * 1000),
    tzOffsetMin: time.offsetMin,
    recorderFile: w.name,
    soundFile: null,
    satelliteImage: null,
    voiceNote: null,
    siblings: [],
  };
}
