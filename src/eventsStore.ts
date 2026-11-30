// Collection events, kept as files in one folder the user chooses (remembered between sessions):
// <code>.json for each event ("rthoptera-collection-event") and <code>.png for its map image.
// Any session — or another computer that opens the same folder — sees the same events.
//
// What is written: what the user entered (code, place, collector, notes, start and end, the
// points and whether they make a transect or an area) and what follows from it, in Darwin Core
// terms where there is one: the centroid (decimalLatitude/Longitude), the footprint
// (footprintWKT, and as GeoJSON), coordinateUncertaintyInMeters, eventDate as "start/end", and
// the transect's length or the area's surface.

import { areaM2, centroid, convexHull, flatArea, footprintGeoJson, footprintWkt, lengthM, uncertaintyM, type Kind, type Pt } from './eventGeo';
import type { Collection } from './captivity';

export const FORMAT = 'rthoptera-collection-event';

/** A point of an event; one taken from records keeps their times (local, "2024-01-03T21:35"):
 * t the earliest, t2 the latest when several records were made at that spot. */
export type EvPt = Pt & { t?: string; t2?: string };

export type EventFile = {
  code: string;
  locality: string;
  country: string;
  countryIso3: string | null;
  collector: string;
  notes: string;
  start: string; // local date and time, "2026-10-02T21:00" (or just a date)
  end: string;
  kind: Kind;
  points: EvPt[];
  // the start and end follow the points' times (until a date is typed by hand)
  datesFromPoints: boolean;
  mapImage: string | null; // file name of the saved map view, next to the event
  createdUtc: string;
  updatedUtc: string;
};

export function emptyEvent(nowIso: string): EventFile {
  return { code: '', locality: '', country: '', countryIso3: null, collector: '', notes: '', start: '', end: '', kind: 'points', points: [], datesFromPoints: true, mapImage: null, createdUtc: nowIso, updatedUtc: nowIso };
}

/** The earliest and latest time among the points that have one; null when none has. */
export function datesFromTimes(points: EvPt[]): { start: string; end: string } | null {
  const ts = points.flatMap((q) => [q.t, q.t2]).filter((v): v is string => !!v).sort();
  return ts.length ? { start: ts[0], end: ts[ts.length - 1] } : null;
}

/** What follows from the points: centroid, footprint, size, uncertainty. */
export function derived(e: EventFile) {
  const c = centroid(e.points, e.kind);
  const ring = e.kind === 'area' ? convexHull(e.points) : [];
  return {
    centroid: c,
    footprintWkt: footprintWkt(e.points, e.kind),
    footprintGeoJson: footprintGeoJson(e.points, e.kind),
    lengthM: e.kind === 'transect' && e.points.length > 1 ? Math.round(lengthM(e.points) * 10) / 10 : null,
    areaM2: e.kind === 'area' && ring.length >= 3 && !flatArea(e.points) ? Math.round(areaM2(ring)) : null,
    flat: e.kind === 'area' && e.points.length >= 2 && flatArea(e.points), // all on a line: no area
    uncertaintyM: (() => {
      const u = uncertaintyM(e.points, c);
      return u === null ? null : Math.ceil(u);
    })(),
  };
}

/** "2026-10-02T21:00/2026-10-02T23:30" (Darwin Core eventDate), or one of them, or ''. */
export function eventDate(e: EventFile): string {
  if (e.start && e.end && e.end !== e.start) return e.start + '/' + e.end;
  return e.start || e.end || '';
}

/** "2026-10-02", "2026-10-02T21:00" or "" — anything else is not a date (and time). */
export function cleanDateTime(s: string): string | null {
  const v = s.trim().replace(' ', 'T');
  if (!v) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(v);
  if (!m || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > 31 || (m[4] && (+m[4] > 23 || +m[5] > 59))) return null;
  return v;
}

const r6 = (v: number) => Math.round(v * 1e6) / 1e6;

export function toJson(e: EventFile): string {
  const d = derived(e);
  return JSON.stringify(
    {
      format: FORMAT,
      version: 1,
      code: e.code,
      locality: e.locality,
      country: e.country,
      country_iso3: e.countryIso3,
      collector: e.collector,
      notes: e.notes,
      start_local: e.start || null,
      end_local: e.end || null,
      event_date: eventDate(e) || null, // Darwin Core eventDate
      geometry_kind: e.kind, // points | transect | area
      // [latitude, longitude], in order; a point taken from records adds their time(s)
      points: e.points.map((q) => (q.t ? (q.t2 && q.t2 !== q.t ? [r6(q.lat), r6(q.lon), q.t, q.t2] : [r6(q.lat), r6(q.lon), q.t]) : [r6(q.lat), r6(q.lon)])),
      dates_from_points: e.datesFromPoints,
      centroid: d.centroid ? { latitude: r6(d.centroid.lat), longitude: r6(d.centroid.lon) } : null,
      footprint_wkt: d.footprintWkt, // Darwin Core footprintWKT (longitude first)
      footprint_geojson: d.footprintGeoJson,
      transect_length_m: d.lengthM,
      area_m2: d.areaM2,
      coordinate_uncertainty_m: d.uncertaintyM, // Darwin Core coordinateUncertaintyInMeters
      map_image: e.mapImage,
      created_utc: e.createdUtc,
      updated_utc: e.updatedUtc,
    },
    null,
    2,
  );
}

const s = (v: unknown) => (typeof v === 'string' ? v : '');

export function fromJson(text: string): EventFile | null {
  let j: any;
  try {
    j = JSON.parse(text);
  } catch {
    return null;
  }
  if (!j || j.format !== FORMAT || typeof j.code !== 'string' || !j.code.trim()) return null;
  const time = (v: unknown) => (typeof v === 'string' && cleanDateTime(v) ? (cleanDateTime(v) as string) : undefined);
  const pts: EvPt[] = Array.isArray(j.points)
    ? j.points
        .filter((p: any) => Array.isArray(p) && isFinite(p[0]) && isFinite(p[1]))
        .map((p: any[]) => {
          const q: EvPt = { lat: +p[0], lon: +p[1] };
          const t = time(p[2]);
          const t2 = time(p[3]);
          if (t) q.t = t;
          if (t2) q.t2 = t2;
          return q;
        })
    : [];
  return {
    code: j.code.trim(),
    locality: s(j.locality),
    country: s(j.country),
    countryIso3: s(j.country_iso3) || null,
    collector: s(j.collector),
    notes: s(j.notes),
    start: s(j.start_local),
    end: s(j.end_local),
    kind: j.geometry_kind === 'transect' || j.geometry_kind === 'area' ? j.geometry_kind : 'points',
    points: pts,
    datesFromPoints: j.dates_from_points === true,
    mapImage: s(j.map_image) || null,
    createdUtc: s(j.created_utc),
    updatedUtc: s(j.updated_utc),
  };
}

/**
 * A code made from the event itself: the country's 3-letter code (or "CE", collection event, when
 * not known yet), the start date, and the next number for that country and date:
 * "CHL-20261002-01", "CHL-20261002-02"… `others`: the codes already used (the event's own excluded).
 */
export function autoCode(e: Pick<EventFile, 'countryIso3' | 'start' | 'end'>, others: string[], today: string): string {
  const prefix = (e.countryIso3 || 'CE').toUpperCase() + '-' + (e.start || e.end || today).slice(0, 10).replace(/-/g, '') + '-';
  let n = 0;
  for (const c of others) {
    if (!c.toUpperCase().startsWith(prefix)) continue;
    const k = parseInt(c.slice(prefix.length), 10);
    if (isFinite(k) && k > n) n = k;
  }
  return prefix + String(n + 1).padStart(2, '0');
}

/** The file name for a code: letters, digits and . _ - ( ) kept, anything else as "_". */
export function fileBase(code: string): string {
  return code.trim().replace(/[^\p{L}\p{N}._() -]/gu, '_').replace(/^\.+/, '_').slice(0, 100) || 'event';
}

/** What a record linked to the event receives (catalogue.ts applyEvent). */
export function asCollection(e: EventFile): Collection & { extra: Record<string, unknown> } {
  const d = derived(e);
  return {
    country: e.country,
    countryIso3: e.countryIso3,
    locality: e.locality,
    lat: d.centroid ? r6(d.centroid.lat) : null,
    lon: d.centroid ? r6(d.centroid.lon) : null,
    date: (e.start || e.end).slice(0, 10),
    collector: e.collector,
    extra: {
      collection_event_date: eventDate(e) || undefined,
      collection_footprint_wkt: d.footprintWkt || undefined,
      collection_coordinate_uncertainty_m: d.uncertaintyM ?? undefined,
    },
  };
}
