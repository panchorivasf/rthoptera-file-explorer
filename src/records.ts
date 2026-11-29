// Reading Rthoptera Field record JSONs ("rthoptera-recording-metadata") into FieldRecord.

import type { FieldRecord, RecordFile } from './types';

const str = (v: unknown) => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v));
const num = (v: unknown): number | null => (typeof v === 'number' && isFinite(v) ? v : null);
const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/**
 * "2026-11-28T22:13:56.017-05:00" -> the wall-clock part as ms, read as if UTC
 * (2026-11-28 22:13:56.017). Also accepts "2026-11-28 22:13:56" and date + "22:13".
 */
export function naiveMs(s: string | null | undefined): number | null {
  if (!s) return null;
  const m = /^(\d{4})[-:/](\d{2})[-:/](\d{2})[T ](\d{2})[:\-.](\d{2})(?:[:\-.](\d{2})(?:\.(\d{1,3}))?)?/.exec(s.trim());
  if (!m) return null;
  const ms = m[7] ? parseInt(m[7].padEnd(3, '0'), 10) : 0;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], m[6] ? +m[6] : 0, ms);
  return isFinite(t) ? t : null;
}

const utcMs = (s: unknown): number | null => {
  const t = typeof s === 'string' ? Date.parse(s) : NaN;
  return isFinite(t) ? t : null;
};

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const stem = (p: string) => baseName(p).replace(/\.[^.]+$/, '');

export function parseRecord(f: RecordFile): FieldRecord | null {
  let j: any;
  try {
    j = JSON.parse(f.text);
  } catch {
    return null;
  }
  if (!j || j.format !== 'rthoptera-recording-metadata') return null;
  const rs = j.recording_session || {};
  const sp = j.specimen || {};
  const fr = j.field_record || {};
  const startLocal = strOrNull(fr.recording_start_local) ?? strOrNull(fr.mark_local) ?? (rs.date && rs.time ? rs.date + 'T' + rs.time : null);
  const has = (n: string | null) => (n && f.siblings.some((s) => s.toLowerCase() === n.toLowerCase()) ? n : null);
  return {
    id: f.jsonPath,
    dir: f.dir,
    jsonPath: f.jsonPath,
    name: stem(f.jsonPath),
    raw: j,
    mode: strOrNull(fr.mode),
    country: str(rs.country),
    countryIso3: strOrNull(fr.country_iso3),
    locality: str(rs.locality),
    date: str(rs.date),
    time: str(rs.time),
    lat: num(rs.latitude),
    lon: num(rs.longitude),
    elevationM: num(rs.elevation_m),
    tempC: num(rs.temp_c),
    species: str(sp.species),
    order: str(sp.order),
    family: str(sp.family),
    specimenId: str(sp.specimen_id),
    recorder: str(rs.recorder),
    microphone: str(rs.microphone),
    notes: str(fr.notes),
    startLocal,
    startNaiveMs: naiveMs(startLocal),
    startUtcMs: utcMs(fr.recording_start_utc) ?? utcMs(fr.mark_utc),
    endUtcMs: utcMs(fr.recording_end_utc),
    tzOffsetMin: num(fr.timezone_offset_min),
    recorderFile: strOrNull(fr.recorder_file),
    soundFile: has(strOrNull(fr.sound_file)),
    satelliteImage: has(strOrNull(fr.satellite_image)),
    voiceNote: has(strOrNull(fr.voice_note)),
    siblings: f.siblings,
  };
}

/** The take number in a recorder file name ("MixPre-017.WAV" -> "017"), or null. */
export function takeNumber(fileName: string | null | undefined): string | null {
  if (!fileName) return null;
  const m = /(\d+)(?=\.[^.]+$|$)/.exec(stem(fileName));
  return m ? m[1] : null;
}

export { baseName, stem };
