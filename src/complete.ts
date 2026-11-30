// "Complete missing data": what Rthoptera Field could not look up in the field (no signal), looked
// up here from the record's coordinates — at a computer with internet, before the names are chosen.
//
//  - elevation: Open-Meteo's elevation API (a terrain model), as Field itself uses;
//  - country, 3-letter country code and locality ("place, region", as Field writes it):
//    OpenStreetMap's Nominatim (at most one request a second, as its usage policy asks);
//  - weather (cloud cover and conditions) at the record's own date and hour: Open-Meteo's
//    historical weather, which Field cannot have offline;
//  - air temperature at that hour, from the same request, for records with none: an ESTIMATE
//    (2 m above ground, for a grid cell several km wide; nights in valleys and microhabitats can
//    differ by a few degrees), marked temperature_source = "open-meteo-history".
//
// Only empty fields are filled: what was typed or measured in the field is never replaced.
// The values go into the record kept in memory (r.raw), so they reach the exported copies; the
// original record files are never written. Each value's source is noted in
// field_record.completed_online, so a looked-up value can be told from a field one.
// The network calls are passed in (fetchJson), so the logic is tested without a network.

import { iso3FromIso2 } from './iso';
import type { FieldRecord } from './types';

export type FetchJson = (url: string) => Promise<any>;
export type What = { elevation: boolean; place: boolean; weather: boolean; temperature?: boolean };
/** what one record is missing (and could be looked up: it has coordinates) */
export type Gaps = What;
export type Found = {
  elevationM?: number;
  country?: string;
  countryIso3?: string | null;
  locality?: string;
  cloudPct?: number | null;
  weather?: string;
  tempC?: number;
};

const SRC = {
  elevation: 'Open-Meteo elevation API (terrain model)',
  place: 'OpenStreetMap Nominatim',
  weather: 'Open-Meteo historical weather',
  temperature: 'Open-Meteo historical weather (air temperature at 2 m, an estimate)',
};

const empty = (v: unknown) => v === null || v === undefined || v === '';

/** the record's UTC instant: from Field's UTC time, or its local time and offset */
export function recordUtcMs(r: FieldRecord): number | null {
  if (r.startUtcMs !== null) return r.startUtcMs;
  if (r.startNaiveMs !== null && r.tzOffsetMin !== null) return r.startNaiveMs - r.tzOffsetMin * 60000;
  return null;
}

/** What r is missing that can be looked up, or null when it has no coordinates. */
export function gapsOf(r: FieldRecord, nowMs = Date.now()): Gaps | null {
  if (r.lat === null || r.lon === null) return null;
  const fr = (r.raw && r.raw.field_record) || {};
  const utc = recordUtcMs(r);
  const captive = fr.captive === true;
  return {
    elevation: r.elevationM === null,
    place: !r.country || !r.locality || !r.countryIso3,
    // the weather of a moment: needs the record's time, and that moment must be past. Never for a
    // recording made in captivity: the outdoor weather says nothing about a room (captivity.ts)
    weather: !captive && empty(fr.cloud_cover_pct) && empty(fr.weather) && utc !== null && utc < nowMs,
    // a temperature typed or measured (or read from a detector's note) is never replaced; indoors
    // the room temperature must be measured, so none is estimated
    temperature: !captive && r.tempC === null && utc !== null && utc < nowMs,
  };
}

export const anyGap = (g: Gaps | null) => !!g && (g.elevation || g.place || g.weather || !!g.temperature);

// ---------------------------------------------------------------- weather words
// WMO weather codes (as Open-Meteo gives them) in plain words — the same words Field writes
export function weatherText(code: number): string {
  if (code === 0) return 'Clear sky';
  if (code === 1) return 'Mainly clear';
  if (code === 2) return 'Partly cloudy';
  if (code === 3) return 'Overcast';
  if (code === 45 || code === 48) return 'Fog';
  if (code >= 51 && code <= 57) return 'Drizzle';
  if (code >= 61 && code <= 67) return 'Rain';
  if (code >= 71 && code <= 77) return 'Snow';
  if (code >= 80 && code <= 82) return 'Rain showers';
  if (code === 85 || code === 86) return 'Snow showers';
  if (code >= 95) return 'Thunderstorm';
  return '';
}

// ---------------------------------------------------------------- answers -> values (pure)
/** Nominatim's reverse answer -> country, code and "place, region" (as Field writes it). */
export function placeFromNominatim(j: any): { country: string; countryIso3: string | null; locality: string } | null {
  const a = j && j.address;
  if (!a) return null;
  const place = a.city || a.town || a.village || a.hamlet || a.municipality || a.suburb || a.county || '';
  const region = a.state || a.region || a.province || a.state_district || '';
  const locality = [place, region].filter((x, i, arr) => x && arr.indexOf(x) === i).join(', ');
  return { country: a.country || '', countryIso3: iso3FromIso2(a.country_code), locality };
}

/** Open-Meteo hourly answer -> the hour nearest utcMs: cloud cover and words. */
export function weatherAt(j: any, utcMs: number): { cloudPct: number | null; weather: string; tempC: number | null } | null {
  const h = j && j.hourly;
  if (!h || !Array.isArray(h.time) || !h.time.length) return null;
  let best = -1;
  let bestD = Infinity;
  h.time.forEach((s: string, i: number) => {
    // times are GMT ("2026-11-29T15:00"), as asked with timezone=GMT
    const ms = Date.parse(s + (s.length === 16 ? ':00Z' : 'Z'));
    const d = Math.abs(ms - utcMs);
    if (isFinite(d) && d < bestD) {
      bestD = d;
      best = i;
    }
  });
  if (best < 0 || bestD > 90 * 60000) return null;
  const c = h.cloud_cover?.[best];
  const w = h.weather_code?.[best];
  const tc = h.temperature_2m?.[best];
  const cloudPct = typeof c === 'number' && isFinite(c) ? Math.round(c) : null;
  const weather = typeof w === 'number' ? weatherText(w) : '';
  const tempC = typeof tc === 'number' && isFinite(tc) ? Math.round(tc * 10) / 10 : null;
  return cloudPct === null && !weather && tempC === null ? null : { cloudPct, weather, tempC };
}

// ---------------------------------------------------------------- lookups
const fx = (v: number) => v.toFixed(5);
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function elevationUrl(points: { lat: number; lon: number }[]): string {
  return `https://api.open-meteo.com/v1/elevation?latitude=${points.map((p) => fx(p.lat)).join(',')}&longitude=${points.map((p) => fx(p.lon)).join(',')}`;
}
export function placeUrl(lat: number, lon: number): string {
  return `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=14&accept-language=en&lat=${fx(lat)}&lon=${fx(lon)}`;
}
/** recent dates: the historical forecast (updated daily); older ones also in the reanalysis archive */
export function weatherUrls(lat: number, lon: number, utcMs: number): string[] {
  const q = `latitude=${fx(lat)}&longitude=${fx(lon)}&start_date=${day(utcMs)}&end_date=${day(utcMs)}&hourly=temperature_2m,cloud_cover,weather_code&timezone=GMT`;
  return [`https://historical-forecast-api.open-meteo.com/v1/forecast?${q}`, `https://archive-api.open-meteo.com/v1/archive?${q}`];
}

export type Progress = (done: number, total: number) => void;
export type Outcome = { id: string; filled: string[]; failed: string[] };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Looks up what the records are missing (only the kinds in `what`) and writes it into them.
 * placeGapMs: the wait between Nominatim requests (its policy: at most one a second).
 */
export async function completeRecords(
  records: FieldRecord[],
  what: What,
  fetchJson: FetchJson,
  opt: { nowIso?: string; placeGapMs?: number; onProgress?: Progress } = {},
): Promise<Outcome[]> {
  const nowIso = opt.nowIso ?? new Date().toISOString();
  const gapMs = opt.placeGapMs ?? 1100;
  const todo = records
    .map((r) => ({ r, g: gapsOf(r, Date.parse(nowIso)) }))
    .filter((x): x is { r: FieldRecord; g: Gaps } => !!x.g && ((what.elevation && x.g.elevation) || (what.place && x.g.place) || (what.weather && x.g.weather) || !!(what.temperature && x.g.temperature)));
  const found = new Map<string, Found>(todo.map((x) => [x.r.id, {}]));
  const failed = new Map<string, Set<string>>(todo.map((x) => [x.r.id, new Set()]));
  const total = todo.length;
  let done = 0;
  opt.onProgress?.(0, total);

  // elevation: up to 100 points per request
  const elev = todo.filter((x) => what.elevation && x.g.elevation);
  for (let i = 0; i < elev.length; i += 100) {
    const part = elev.slice(i, i + 100);
    try {
      const j = await fetchJson(elevationUrl(part.map((x) => ({ lat: x.r.lat!, lon: x.r.lon! }))));
      part.forEach((x, k) => {
        const v = j?.elevation?.[k];
        if (typeof v === 'number' && isFinite(v)) found.get(x.r.id)!.elevationM = Math.round(v);
        else failed.get(x.r.id)!.add('elevation');
      });
    } catch {
      part.forEach((x) => failed.get(x.r.id)!.add('elevation'));
    }
  }

  // place and weather: one record at a time (records at the same spot share one place lookup)
  const placeCache = new Map<string, ReturnType<typeof placeFromNominatim>>();
  let lastPlaceAt = 0;
  for (const { r, g } of todo) {
    if (what.place && g.place) {
      const key = r.lat!.toFixed(4) + ',' + r.lon!.toFixed(4); // about 10 m
      try {
        if (!placeCache.has(key)) {
          const wait = lastPlaceAt + gapMs - Date.now();
          if (wait > 0) await sleep(wait);
          lastPlaceAt = Date.now();
          placeCache.set(key, placeFromNominatim(await fetchJson(placeUrl(r.lat!, r.lon!))));
        }
        const p = placeCache.get(key);
        if (p && (p.country || p.locality)) Object.assign(found.get(r.id)!, p);
        else failed.get(r.id)!.add('place');
      } catch {
        failed.get(r.id)!.add('place');
      }
    }
    const wantWeather = what.weather && g.weather;
    const wantTemp = !!what.temperature && g.temperature;
    if (wantWeather || wantTemp) {
      // one request gives both: the weather and the air temperature at the record's hour
      const utc = recordUtcMs(r)!;
      let w: ReturnType<typeof weatherAt> = null;
      for (const url of weatherUrls(r.lat!, r.lon!, utc)) {
        try {
          w = weatherAt(await fetchJson(url), utc);
        } catch {
          w = null;
        }
        if (w) break;
      }
      if (wantWeather) {
        if (w && (w.cloudPct !== null || w.weather)) Object.assign(found.get(r.id)!, { cloudPct: w.cloudPct, weather: w.weather });
        else failed.get(r.id)!.add('weather');
      }
      if (wantTemp) {
        if (w && w.tempC !== null) found.get(r.id)!.tempC = w.tempC;
        else failed.get(r.id)!.add('temperature');
      }
    }
    done++;
    opt.onProgress?.(done, total);
  }

  return todo.map(({ r }) => ({ id: r.id, filled: applyFound(r, found.get(r.id)!, nowIso), failed: [...failed.get(r.id)!] }));
}

/**
 * Writes the values found into the record (its fields and r.raw, which is what gets exported),
 * only where the record is empty. Returns the names of the fields filled.
 */
export function applyFound(r: FieldRecord, f: Found, nowIso: string): string[] {
  const j = r.raw || (r.raw = {});
  const rs = (j.recording_session = j.recording_session || {});
  const fr = (j.field_record = j.field_record || {});
  const filled: string[] = [];
  const sources: Record<string, string> = {};
  if (f.elevationM !== undefined && r.elevationM === null) {
    r.elevationM = rs.elevation_m = f.elevationM;
    fr.elevation_source = 'dem'; // as Field marks a terrain-model elevation
    filled.push('elevation_m');
    sources.elevation_m = SRC.elevation;
  }
  if (f.country && !r.country) {
    r.country = rs.country = f.country;
    filled.push('country');
    sources.country = SRC.place;
  }
  if (f.countryIso3 && !r.countryIso3) {
    r.countryIso3 = fr.country_iso3 = f.countryIso3;
    filled.push('country_iso3');
    sources.country_iso3 = SRC.place;
  }
  if (f.locality && !r.locality) {
    r.locality = rs.locality = f.locality;
    filled.push('locality');
    sources.locality = SRC.place;
  }
  if (f.cloudPct !== undefined && f.cloudPct !== null && empty(fr.cloud_cover_pct)) {
    fr.cloud_cover_pct = f.cloudPct;
    filled.push('cloud_cover_pct');
    sources.cloud_cover_pct = SRC.weather;
  }
  if (f.weather && empty(fr.weather)) {
    fr.weather = f.weather;
    filled.push('weather');
    sources.weather = SRC.weather;
  }
  if (f.tempC !== undefined && r.tempC === null) {
    const rs2 = (j.recording_session = j.recording_session || {});
    r.tempC = rs2.temp_c = f.tempC;
    fr.temperature_source = 'open-meteo-history'; // an estimate, told apart from a measured one
    filled.push('temp_c');
    sources.temp_c = SRC.temperature;
  }
  if (sources.cloud_cover_pct || sources.weather) fr.weather_source = 'open-meteo-history';
  if (filled.length) {
    const prev = fr.completed_online && typeof fr.completed_online === 'object' ? fr.completed_online : {};
    fr.completed_online = { completed_utc: nowIso, sources: { ...(prev.sources || {}), ...sources } };
  }
  return filled;
}
