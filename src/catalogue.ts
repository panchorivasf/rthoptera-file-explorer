// The specimen catalogue: what is known about each specimen, entered once and given to every
// recording of it (matched by specimen ID). A captive animal is often recorded many times over
// days or weeks; its species and where it was collected should not be typed into each record.
//
// Kept on this computer between sessions (localStorage). Filled by importing a CSV (a collection
// book exported from a spreadsheet) or by saving a record's specimen. Applying it only fills
// what a record is missing: nothing typed or measured is ever replaced.
//
// Collection events: when individuals are collected before they have specimen IDs, a code for the
// collecting event (one place and date, one point on the map) groups them: every recording (or
// specimen) with that code gets the event's site, date and collector. Stored in the record as
// specimen.collection_event.

import { collectionOf, isCaptive, setCaptive, setCollection, type Collection } from './captivity';
import { parseLatLon } from './position';
import { setSpecies } from './taxonomy';
import type { FieldRecord } from './types';

export type Specimen = {
  id: string; // the specimen ID, as written on the label / in Field
  species: string;
  sex: string;
  captive: boolean; // kept alive and recorded in captivity
  collection: Collection;
  event?: string; // the collection event it came from (its site, date and collector)
};

export type CollectionEvent = {
  code: string; // e.g. "NAH-2026-10-02"
  collection: Collection; // where (one point), when and by whom
};

const KEY = 'rfe_specimens';
type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void };
const ls = (): Store | null => (typeof localStorage === 'undefined' ? null : localStorage);

/** IDs match whatever the case and the spacing: "CON 021" is the same as "con  021". */
export const idKey = (id: string) => id.trim().replace(/\s+/g, ' ').toLowerCase();

export function loadCatalogue(store: Store | null = ls()): Specimen[] {
  try {
    const v = JSON.parse(store?.getItem(KEY) || '[]');
    return Array.isArray(v) ? v.filter((s) => s && typeof s.id === 'string' && s.id.trim()) : [];
  } catch {
    return [];
  }
}
export function saveCatalogue(list: Specimen[], store: Store | null = ls()) {
  store?.setItem(KEY, JSON.stringify(list));
}

/** Adds or replaces entries (by specimen ID); returns how many were new and how many replaced. */
export function upsert(entries: Specimen[], store: Store | null = ls()): { added: number; updated: number } {
  const list = loadCatalogue(store);
  const at = new Map(list.map((s, i) => [idKey(s.id), i]));
  let added = 0;
  let updated = 0;
  for (const e of entries) {
    const k = idKey(e.id);
    if (!k) continue;
    if (at.has(k)) {
      list[at.get(k)!] = e;
      updated++;
    } else {
      at.set(k, list.length);
      list.push(e);
      added++;
    }
  }
  saveCatalogue(list, store);
  return { added, updated };
}

export function removeSpecimen(id: string, store: Store | null = ls()) {
  saveCatalogue(loadCatalogue(store).filter((s) => idKey(s.id) !== idKey(id)), store);
}

export function findSpecimen(id: string, list: Specimen[]): Specimen | null {
  const k = idKey(id);
  return k ? list.find((s) => idKey(s.id) === k) ?? null : null;
}

// ---------------------------------------------------------------- CSV
/** Rows of a CSV (comma or semicolon, as spreadsheets in many languages save it; quotes allowed). */
export function parseCsvRows(text: string): string[][] {
  const t = text.replace(/^﻿/, '');
  const firstLine = t.split(/\r?\n/, 1)[0] || '';
  const sep = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : firstLine.includes('\t') && !firstLine.includes(',') ? '\t' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === '"' && t[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"' && cell === '') q = true; // a quote opens a field only at its start (38°00'35"S is text)
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}

// header names understood (English, and the usual Spanish / Italian / Portuguese ones)
const COLS: Record<string, string[]> = {
  id: ['specimen_id', 'specimen id', 'specimen', 'id', 'catalog', 'catalogue', 'catalog number', 'catalognumber', 'voucher', 'código', 'codigo', 'ejemplar', 'espécimen', 'especimen', 'esemplare', 'espécime', 'especime'],
  species: ['species', 'scientific name', 'scientificname', 'taxon', 'especie', 'specie', 'espécie'],
  sex: ['sex', 'sexo', 'sesso'],
  captive: ['captive', 'in captivity', 'cautiverio', 'cattività', 'cativeiro'],
  locality: ['collection_locality', 'collection locality', 'locality', 'localidad', 'località', 'localita', 'localidade', 'site', 'sitio', 'sito', 'local'],
  country: ['collection_country', 'collection country', 'country', 'país', 'pais', 'paese'],
  lat: ['collection_latitude', 'collection latitude', 'latitude', 'lat', 'latitud', 'latitudine'],
  lon: ['collection_longitude', 'collection longitude', 'longitude', 'lon', 'long', 'lng', 'longitud', 'longitudine'],
  coords: ['coordinates', 'coords', 'position', 'coordenadas', 'coordinate'],
  date: ['collection_date', 'collection date', 'date', 'eventdate', 'event date', 'fecha', 'fecha de colecta', 'data', 'data di raccolta', 'data de coleta'],
  collector: ['collector', 'recordedby', 'recorded by', 'colector', 'raccoglitore', 'coletor'],
  event: ['collection_event', 'collection event', 'event', 'event code', 'eventid', 'event id', 'field number', 'fieldnumber', 'evento', 'evento de colecta', 'código de colecta', 'codigo de colecta', 'evento di raccolta', 'evento de coleta', 'código de coleta'],
};

const norm = (s: string) => s.trim().toLowerCase().replace(/[_\s]+/g, ' ');
const yes = (s: string) => /^(y|yes|true|1|s|sí|si|sim|x)$/i.test(s.trim());

/**
 * A CSV of specimens -> entries, and what was not understood. `captiveDefault`: whether specimens
 * without a captive column were kept in captivity (the dialog's tick box).
 */
export function specimensFromCsv(text: string, captiveDefault: boolean): { entries: Specimen[]; skipped: number; unknownColumns: string[]; error: string | null } {
  const rows = parseCsvRows(text);
  if (rows.length < 2) return { entries: [], skipped: 0, unknownColumns: [], error: 'no rows' };
  const head = rows[0].map(norm);
  const col: Partial<Record<keyof typeof COLS, number>> = {};
  const used = new Set<number>();
  for (const [k, names] of Object.entries(COLS) as [keyof typeof COLS, string[]][]) {
    const i = head.findIndex((h, j) => !used.has(j) && names.map(norm).includes(h));
    if (i >= 0) {
      col[k] = i;
      used.add(i);
    }
  }
  if (col.id === undefined) return { entries: [], skipped: rows.length - 1, unknownColumns: [], error: 'no specimen ID column' };
  const get = (r: string[], k: keyof typeof COLS) => (col[k] === undefined ? '' : (r[col[k]!] ?? '').trim());
  const entries: Specimen[] = [];
  let skipped = 0;
  for (const r of rows.slice(1)) {
    const id = get(r, 'id');
    if (!id) {
      skipped++;
      continue;
    }
    // coordinates: two columns, or one "lat, lon" column (decimal or DMS)
    let p = get(r, 'lat') && get(r, 'lon') ? parseLatLon(get(r, 'lat') + ' ' + get(r, 'lon')) : null;
    if (!p && get(r, 'lat') && get(r, 'lon')) p = parseLatLon(get(r, 'lat').replace(',', '.') + ' ' + get(r, 'lon').replace(',', '.'));
    if (!p && get(r, 'coords')) p = parseLatLon(get(r, 'coords'));
    const cap = col.captive === undefined ? captiveDefault : yes(get(r, 'captive'));
    entries.push({
      id,
      event: get(r, 'event'),
      species: get(r, 'species'),
      sex: get(r, 'sex'),
      captive: cap,
      collection: {
        country: get(r, 'country'),
        countryIso3: null,
        locality: get(r, 'locality'),
        lat: p ? p.lat : null,
        lon: p ? p.lon : null,
        date: get(r, 'date'),
        collector: get(r, 'collector'),
      },
    });
  }
  const unknownColumns = rows[0].filter((_, i) => !used.has(i)).map((h) => h.trim()).filter(Boolean);
  return { entries, skipped, unknownColumns, error: null };
}

// ---------------------------------------------------------------- records <-> catalogue
export function setSpecimenId(r: FieldRecord, id: string): boolean {
  const v = id.trim().replace(/\s+/g, ' ');
  if (v === r.specimenId) return false;
  r.specimenId = v;
  const j = r.raw || (r.raw = {});
  (j.specimen = j.specimen || {}).specimen_id = v;
  return true;
}

/** What a record says about its specimen, as a catalogue entry (null without a specimen ID). */
export function specimenFromRecord(r: FieldRecord): Specimen | null {
  if (!r.specimenId.trim()) return null;
  const sp = (r.raw && r.raw.specimen) || {};
  return { id: r.specimenId.trim(), species: r.species, sex: typeof sp.sex === 'string' ? sp.sex : '', captive: isCaptive(r), collection: collectionOf(r), event: collectionEventOf(r) };
}

/**
 * Gives a record what the catalogue knows of its specimen, only where the record is empty.
 * Returns the fields filled ([] when nothing was missing or the specimen is not in the catalogue).
 */
export function applySpecimen(r: FieldRecord, s: Specimen | null, events: CollectionEvent[] = []): string[] {
  if (!s) return applyEvent(r, findEvent(collectionEventOf(r), events));
  const filled: string[] = [];
  if (s.event && !collectionEventOf(r)) {
    setCollectionEvent(r, s.event);
    filled.push('collection_event');
  }
  if (!r.species.trim() && s.species.trim()) {
    setSpecies(r, s.species);
    filled.push('species');
  }
  const j = r.raw || (r.raw = {});
  const sp = (j.specimen = j.specimen || {});
  if (!sp.sex && s.sex) {
    sp.sex = s.sex;
    filled.push('sex');
  }
  if (s.captive && !isCaptive(r)) {
    setCaptive(r, true);
    filled.push('captive');
  }
  const c = collectionOf(r);
  const patch: Partial<Collection> = {};
  if (c.lat === null && s.collection.lat !== null && s.collection.lon !== null) {
    patch.lat = s.collection.lat;
    patch.lon = s.collection.lon;
    filled.push('collection_position');
  }
  for (const k of ['locality', 'country', 'countryIso3', 'date', 'collector'] as const) {
    if (!c[k] && s.collection[k]) {
      (patch as any)[k] = s.collection[k];
      if (k !== 'countryIso3') filled.push('collection_' + k);
    }
  }
  if (Object.keys(patch).length) setCollection(r, patch);
  // what the specimen itself does not say about its collection, its event may
  for (const f of applyEvent(r, findEvent(collectionEventOf(r), events))) if (!filled.includes(f)) filled.push(f);
  if (filled.length) (j.field_record = j.field_record || {}).specimen_catalogue = true; // noted: some values came from it
  return filled;
}

/** The catalogue given to every record with a matching specimen ID. */
export function applyCatalogue(records: FieldRecord[], list: Specimen[], events: CollectionEvent[] = []): { id: string; filled: string[] }[] {
  const out: { id: string; filled: string[] }[] = [];
  for (const r of records) {
    const f = applySpecimen(r, findSpecimen(r.specimenId, list), events);
    if (f.length) out.push({ id: r.id, filled: f });
  }
  return out;
}

// ---------------------------------------------------------------- collection events
const EVENTS_KEY = 'rfe_collection_events';

export function loadEvents(store: Store | null = ls()): CollectionEvent[] {
  try {
    const v = JSON.parse(store?.getItem(EVENTS_KEY) || '[]');
    return Array.isArray(v) ? v.filter((e) => e && typeof e.code === 'string' && e.code.trim() && e.collection) : [];
  } catch {
    return [];
  }
}
export function saveEvents(list: CollectionEvent[], store: Store | null = ls()) {
  store?.setItem(EVENTS_KEY, JSON.stringify(list));
}

/** Adds or replaces events (by code). */
export function upsertEvents(entries: CollectionEvent[], store: Store | null = ls()): { added: number; updated: number } {
  const list = loadEvents(store);
  const at = new Map(list.map((e, i) => [idKey(e.code), i]));
  let added = 0;
  let updated = 0;
  for (const e of entries) {
    const k = idKey(e.code);
    if (!k) continue;
    if (at.has(k)) {
      list[at.get(k)!] = e;
      updated++;
    } else {
      at.set(k, list.length);
      list.push(e);
      added++;
    }
  }
  saveEvents(list, store);
  return { added, updated };
}

export function removeEvent(code: string, store: Store | null = ls()) {
  saveEvents(loadEvents(store).filter((e) => idKey(e.code) !== idKey(code)), store);
}

export function findEvent(code: string, list: CollectionEvent[]): CollectionEvent | null {
  const k = idKey(code);
  return k ? list.find((e) => idKey(e.code) === k) ?? null : null;
}

/** A CSV of collection events (code, locality, country, coordinates, date, collector). */
export function eventsFromCsv(text: string): { entries: CollectionEvent[]; skipped: number; unknownColumns: string[]; error: string | null } {
  const rows = parseCsvRows(text);
  if (rows.length < 2) return { entries: [], skipped: 0, unknownColumns: [], error: 'no rows' };
  const head = rows[0].map(norm);
  const col: Partial<Record<keyof typeof COLS, number>> = {};
  const used = new Set<number>();
  // the event code first: in an events file, a "code" column is the event's
  const order: (keyof typeof COLS)[] = ['event', 'locality', 'country', 'lat', 'lon', 'coords', 'date', 'collector'];
  for (const k of order) {
    const names = k === 'event' ? [...COLS.event, 'code', 'código', 'codigo', 'codice', 'id'] : COLS[k];
    const i = head.findIndex((h, j) => !used.has(j) && names.map(norm).includes(h));
    if (i >= 0) {
      col[k] = i;
      used.add(i);
    }
  }
  if (col.event === undefined) return { entries: [], skipped: rows.length - 1, unknownColumns: [], error: 'no event code column' };
  const get = (r: string[], k: keyof typeof COLS) => (col[k] === undefined ? '' : (r[col[k]!] ?? '').trim());
  const entries: CollectionEvent[] = [];
  let skipped = 0;
  for (const r of rows.slice(1)) {
    const code = get(r, 'event');
    if (!code) {
      skipped++;
      continue;
    }
    let p = get(r, 'lat') && get(r, 'lon') ? parseLatLon(get(r, 'lat') + ' ' + get(r, 'lon')) : null;
    if (!p && get(r, 'lat') && get(r, 'lon')) p = parseLatLon(get(r, 'lat').replace(',', '.') + ' ' + get(r, 'lon').replace(',', '.'));
    if (!p && get(r, 'coords')) p = parseLatLon(get(r, 'coords'));
    entries.push({
      code,
      collection: { country: get(r, 'country'), countryIso3: null, locality: get(r, 'locality'), lat: p ? p.lat : null, lon: p ? p.lon : null, date: get(r, 'date'), collector: get(r, 'collector') },
    });
  }
  const unknownColumns = rows[0].filter((_, i) => !used.has(i)).map((h) => h.trim()).filter(Boolean);
  return { entries, skipped, unknownColumns, error: null };
}

export function collectionEventOf(r: FieldRecord): string {
  const v = r.raw && r.raw.specimen && r.raw.specimen.collection_event;
  return typeof v === 'string' ? v : '';
}

export function setCollectionEvent(r: FieldRecord, code: string): boolean {
  const v = code.trim().replace(/\s+/g, ' ');
  if (v === collectionEventOf(r)) return false;
  const j = r.raw || (r.raw = {});
  const sp = (j.specimen = j.specimen || {});
  if (v) sp.collection_event = v;
  else delete sp.collection_event;
  return true;
}

/** A record's collection site as an event with that code (null without a code). */
export function eventFromRecord(r: FieldRecord): CollectionEvent | null {
  const code = collectionEventOf(r).trim();
  return code ? { code, collection: collectionOf(r) } : null;
}

/** The event's site, date and collector given to a record, only where it has none. */
export function applyEvent(r: FieldRecord, e: CollectionEvent | null): string[] {
  if (!e) return [];
  const c = collectionOf(r);
  const filled: string[] = [];
  const patch: Partial<Collection> = {};
  if (c.lat === null && e.collection.lat !== null && e.collection.lon !== null) {
    patch.lat = e.collection.lat;
    patch.lon = e.collection.lon;
    filled.push('collection_position');
  }
  for (const k of ['locality', 'country', 'countryIso3', 'date', 'collector'] as const) {
    if (!c[k] && e.collection[k]) {
      (patch as any)[k] = e.collection[k];
      if (k !== 'countryIso3') filled.push('collection_' + k);
    }
  }
  if (Object.keys(patch).length) setCollection(r, patch);
  return filled;
}
