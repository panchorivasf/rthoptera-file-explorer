// Several recordings and one collection event: link them all at once, or make a new event from
// them (their positions as the points, their times as the start and end).

import { applyEvent, collectionEventOf, findEvent, setCollectionEvent, type CollectionEvent } from './catalogue';
import { collectionOf, isCaptive } from './captivity';
import { datesFromTimes, type EventFile, type EvPt } from './eventsStore';
import type { FieldRecord } from './types';

/** Gives every record the code (an empty code removes the link); each gets what the event says,
 * where it has nothing. Returns how many records changed. */
export function linkRecords(records: FieldRecord[], code: string, events: CollectionEvent[]): number {
  let n = 0;
  const ev = findEvent(code, events);
  for (const r of records) {
    const changed = setCollectionEvent(r, code);
    const filled = ev ? applyEvent(r, ev) : [];
    if (changed || filled.length) n++;
  }
  return n;
}

/** The codes the records carry now, the most used first ('' for the records with none). */
export function linkSummary(records: FieldRecord[]): { code: string; n: number }[] {
  const m = new Map<string, { code: string; n: number }>();
  for (const r of records) {
    const code = collectionEventOf(r).trim();
    const k = code.toLowerCase();
    const e = m.get(k) ?? { code, n: 0 };
    e.n++;
    m.set(k, e);
  }
  return [...m.values()].sort((a, b) => b.n - a.n || a.code.localeCompare(b.code));
}

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 16); // wall-clock, as Field wrote it

/**
 * A new event from records: their positions as the points, in time order (one point for records
 * made at the same spot, keeping the earliest and latest time), and the start and end from those
 * times. A captive record gives where its specimen was collected, without a time (it was recorded
 * later, elsewhere), and its collection date.
 */
export function eventSeed(records: FieldRecord[]): Partial<EventFile> {
  const rs = [...records].sort((a, b) => (a.startNaiveMs ?? Infinity) - (b.startNaiveMs ?? Infinity));
  const points: EvPt[] = [];
  let locality = '';
  let country = '';
  let countryIso3: string | null = null;
  let collector = '';
  let collDate = '';
  for (const r of rs) {
    const cap = isCaptive(r);
    const c = collectionOf(r);
    const lat = cap ? c.lat : r.lat;
    const lon = cap ? c.lon : r.lon;
    const place = cap ? c : r;
    if (!locality && place.locality) locality = place.locality;
    if (!country && place.country) {
      country = place.country;
      countryIso3 = place.countryIso3;
    }
    if (!collector && c.collector) collector = c.collector;
    if (cap && c.date && (!collDate || c.date < collDate)) collDate = c.date;
    if (lat === null || lon === null) continue;
    const tt = !cap && r.startNaiveMs !== null ? iso(r.startNaiveMs) : undefined;
    const last = points[points.length - 1];
    if (last && Math.abs(last.lat - lat) <= 1e-6 && Math.abs(last.lon - lon) <= 1e-6) {
      if (tt) {
        if (!last.t) last.t = tt;
        else last.t2 = tt; // in time order: the latest so far
      }
      continue;
    }
    points.push(tt ? { lat, lon, t: tt } : { lat, lon });
  }
  const d = datesFromTimes(points);
  return {
    locality,
    country,
    countryIso3,
    collector,
    points,
    start: d ? d.start : collDate,
    end: d ? d.end : '',
    datesFromPoints: true,
  };
}
