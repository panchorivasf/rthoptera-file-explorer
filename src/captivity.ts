// Recordings of captive animals: recorded indoors (a lab, a house), often far from where the
// specimen was collected. Two places, kept apart:
//   - where the sound was recorded: the record's own position (recording_session), as always;
//   - where the specimen came from: its collection origin, in the specimen block.
// For a captive record the outdoor weather and the estimated outdoor temperature are never looked
// up (they say nothing about a room); the room temperature should be measured or typed.
//
// Stored as (Darwin Core: degreeOfEstablishment = "captive"):
//   field_record.captive = true
//   specimen.degree_of_establishment = "captive"
//   specimen.collection_country, collection_country_iso3, collection_locality,
//            collection_latitude, collection_longitude, collection_date, collector

import { placeFromNominatim, placeUrl, type FetchJson, type Outcome, type Progress } from './complete';
import type { LatLon } from './position';
import type { FieldRecord } from './types';

export type Collection = {
  country: string;
  countryIso3: string | null;
  locality: string;
  lat: number | null;
  lon: number | null;
  date: string; // YYYY-MM-DD, or a part of it ("2024-01"); may be empty
  collector: string;
};

const blocks = (r: FieldRecord) => {
  const j = r.raw || (r.raw = {});
  return { sp: (j.specimen = j.specimen || {}), fr: (j.field_record = j.field_record || {}) };
};
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const num = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : null);

export const isCaptive = (r: FieldRecord) => !!(r.raw && r.raw.field_record && r.raw.field_record.captive === true);

/**
 * Marks the record as recorded in captivity (or not). Turning it on also takes away the outdoor
 * weather and the estimated outdoor temperature that were looked up online for it (they describe
 * the outside of the building); values typed or measured are kept.
 */
export function setCaptive(r: FieldRecord, on: boolean) {
  const { sp, fr } = blocks(r);
  if (on) {
    fr.captive = true;
    sp.degree_of_establishment = 'captive';
    const src = fr.completed_online && fr.completed_online.sources ? fr.completed_online.sources : null;
    if (fr.weather_source === 'open-meteo-history') {
      delete fr.weather;
      delete fr.cloud_cover_pct;
      delete fr.weather_source;
      if (src) delete src.weather, delete src.cloud_cover_pct;
    }
    if (fr.temperature_source === 'open-meteo-history') {
      const rs = (r.raw.recording_session = r.raw.recording_session || {});
      r.tempC = rs.temp_c = null;
      delete fr.temperature_source;
      if (src) delete src.temp_c;
    }
  } else {
    delete fr.captive;
    if (sp.degree_of_establishment === 'captive') delete sp.degree_of_establishment;
  }
}

export function collectionOf(r: FieldRecord): Collection {
  const sp = (r.raw && r.raw.specimen) || {};
  return {
    country: str(sp.collection_country),
    countryIso3: str(sp.collection_country_iso3) || null,
    locality: str(sp.collection_locality),
    lat: num(sp.collection_latitude),
    lon: num(sp.collection_longitude),
    date: str(sp.collection_date),
    collector: str(sp.collector),
  };
}

const KEYS: Record<keyof Collection, string> = {
  country: 'collection_country',
  countryIso3: 'collection_country_iso3',
  locality: 'collection_locality',
  lat: 'collection_latitude',
  lon: 'collection_longitude',
  date: 'collection_date',
  collector: 'collector',
};

/** Changes part of the collection origin; an empty value removes that field. */
export function setCollection(r: FieldRecord, patch: Partial<Collection>) {
  const { sp } = blocks(r);
  for (const [k, v] of Object.entries(patch) as [keyof Collection, unknown][]) {
    const key = KEYS[k];
    const val = typeof v === 'string' ? v.trim() : v;
    if (val === '' || val === null || val === undefined) delete sp[key];
    else sp[key] = typeof val === 'number' ? Math.round(val * 1e6) / 1e6 : val;
  }
}

/** The collection site's coordinates; its place name is looked up again for the new spot. */
export function setCollectionPosition(r: FieldRecord, p: LatLon | null) {
  const c = collectionOf(r);
  const moved = !p || c.lat === null || Math.abs(p.lat - c.lat) > 1e-6 || Math.abs(p.lon - (c.lon ?? 0)) > 1e-6;
  setCollection(r, { lat: p ? p.lat : null, lon: p ? p.lon : null });
  if (moved) setCollection(r, { country: '', countryIso3: null, locality: '' }); // they described the old spot
}

/** "2024-01-07", "2024-01", "2024", or empty; anything else is not a date. */
export function cleanDate(s: string): string | null {
  const v = s.trim();
  if (!v) return '';
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(v);
  if (!m) return null;
  if (m[2] && (+m[2] < 1 || +m[2] > 12)) return null;
  if (m[3] && (+m[3] < 1 || +m[3] > 31)) return null;
  return v;
}

/** A captive record whose collection site has coordinates but no place name yet. */
export const needsCollectionPlace = (r: FieldRecord) => {
  if (!isCaptive(r)) return false;
  const c = collectionOf(r);
  return c.lat !== null && c.lon !== null && (!c.locality || !c.country);
};

/**
 * The place name (country, code, locality) of each captive record's collection site, from its
 * coordinates (OpenStreetMap Nominatim, at most one request a second; one per spot).
 */
export async function completeCollectionPlaces(
  records: FieldRecord[],
  fetchJson: FetchJson,
  opt: { gapMs?: number; onProgress?: Progress } = {},
): Promise<Outcome[]> {
  const gapMs = opt.gapMs ?? 1100;
  const todo = records.filter(needsCollectionPlace);
  const cache = new Map<string, ReturnType<typeof placeFromNominatim> | 'error'>();
  const out: Outcome[] = [];
  let last = 0;
  let done = 0;
  opt.onProgress?.(0, todo.length);
  for (const r of todo) {
    const c = collectionOf(r);
    const key = c.lat!.toFixed(4) + ',' + c.lon!.toFixed(4);
    if (!cache.has(key)) {
      const wait = last + gapMs - Date.now();
      if (wait > 0) await new Promise((res) => setTimeout(res, wait));
      last = Date.now();
      try {
        cache.set(key, placeFromNominatim(await fetchJson(placeUrl(c.lat!, c.lon!))));
      } catch {
        cache.set(key, 'error');
      }
    }
    const p = cache.get(key);
    if (p && p !== 'error' && (p.country || p.locality)) {
      const filled: string[] = [];
      if (!c.country && p.country) filled.push('collection_country');
      if (!c.locality && p.locality) filled.push('collection_locality');
      setCollection(r, { country: c.country || p.country, countryIso3: c.countryIso3 || p.countryIso3, locality: c.locality || p.locality });
      out.push({ id: r.id, filled, failed: [] });
    } else out.push({ id: r.id, filled: [], failed: ['collection_place'] });
    opt.onProgress?.(++done, todo.length);
  }
  return out;
}
