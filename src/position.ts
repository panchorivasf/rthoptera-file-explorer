// A position for a record that has none (a recording made before the GPS had a fix, a record from
// a phone without location): typed, or picked on the map. Marked position_source = "manual" in
// the record, so it can be told from a GPS one, and only such a position can be removed again.

import type { FieldRecord } from './types';

export type LatLon = { lat: number; lon: number };

// one coordinate: decimal degrees or degrees-minutes-seconds, with an optional hemisphere letter
const COORD =
  /([-+−]?)\s*(\d+(?:\.\d+)?)\s*(?:°|º|d(?![a-z]))?\s*(?:(\d+(?:\.\d+)?)\s*(?:'|′|’|m(?![a-z]))\s*)?(?:(\d+(?:\.\d+)?)\s*(?:"|″|”|''|s(?![a-z]))\s*)?([NSEWOnsewo])?(?![a-z])/g;

/**
 * "lat, lon" as people paste it -> degrees, or null. Accepts "-33.47643, -70.93716" (as Google Maps
 * copies it), "-33.47643 -70.93716", "33.476 S 70.937 W", "33°28'35.1"S 70°56'13.8"W" and decimal
 * commas ("-33,476 -70,937"). With hemisphere letters the order does not matter; without them it is
 * latitude first. O (oeste/ovest) is read as W.
 */
export function parseLatLon(text: string): LatLon | null {
  let s = text.trim();
  if (!s) return null;
  // decimal commas: no point anywhere, and two numbers written with a comma inside
  if (!s.includes('.') && /\d,\d+[^\d,]*[\s;]+[^\d]*\d+,\d/.test(s)) s = s.replace(/(\d),(\d)/g, '$1.$2');
  const found: { v: number; hemi: string }[] = [];
  for (const m of s.matchAll(COORD)) {
    if (!m[2]) continue;
    let v = parseFloat(m[2]) + (m[3] ? parseFloat(m[3]) / 60 : 0) + (m[4] ? parseFloat(m[4]) / 3600 : 0);
    if ((m[3] && parseFloat(m[3]) >= 60) || (m[4] && parseFloat(m[4]) >= 60)) return null;
    const hemi = (m[5] || '').toUpperCase().replace('O', 'W');
    if (m[1] === '-' || m[1] === '−' || hemi === 'S' || hemi === 'W') v = -Math.abs(v);
    found.push({ v, hemi });
  }
  if (found.length !== 2) return null;
  let [a, b] = found;
  // with letters, each one says which it is
  if ((a.hemi === 'E' || a.hemi === 'W') && (b.hemi === 'N' || b.hemi === 'S' || !b.hemi)) [a, b] = [b, a];
  const lat = a.v;
  const lon = b.v;
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return null;
  if (lat === 0 && lon === 0) return null;
  return { lat, lon };
}

const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

/** Writes a position set by hand into the record (and r.raw, which is what is exported). */
export function setPosition(r: FieldRecord, p: LatLon, nowIso: string) {
  const j = r.raw || (r.raw = {});
  const rs = (j.recording_session = j.recording_session || {});
  const fr = (j.field_record = j.field_record || {});
  r.lat = rs.latitude = round6(p.lat);
  r.lon = rs.longitude = round6(p.lon);
  fr.position_source = 'manual';
  fr.position_set_utc = nowIso;
}

/** A position set by hand here (not one from a GPS). */
export const isManualPosition = (r: FieldRecord) => !!(r.raw && r.raw.field_record && r.raw.field_record.position_source === 'manual');

/** Takes back a position set by hand; a GPS position is never removed. Returns whether it did. */
export function clearManualPosition(r: FieldRecord): boolean {
  if (!isManualPosition(r)) return false;
  const rs = r.raw.recording_session || {};
  const fr = r.raw.field_record;
  r.lat = r.lon = null;
  rs.latitude = rs.longitude = null;
  delete fr.position_source;
  delete fr.position_set_utc;
  return true;
}

export const formatLatLon = (p: LatLon) => p.lat.toFixed(5) + ', ' + p.lon.toFixed(5);
