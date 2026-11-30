// The specimen catalogue: what is known about each specimen, entered once and given to every
// recording of it (matched by specimen ID). A captive animal is often recorded many times over
// days or weeks; its species and where it was collected should not be typed into each record.
//
// Kept on this computer between sessions (localStorage). Filled by importing a CSV (a collection
// book exported from a spreadsheet) or by saving a record's specimen. Applying it only fills
// what a record is missing: nothing typed or measured is ever replaced.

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
  return { id: r.specimenId.trim(), species: r.species, sex: typeof sp.sex === 'string' ? sp.sex : '', captive: isCaptive(r), collection: collectionOf(r) };
}

/**
 * Gives a record what the catalogue knows of its specimen, only where the record is empty.
 * Returns the fields filled ([] when nothing was missing or the specimen is not in the catalogue).
 */
export function applySpecimen(r: FieldRecord, s: Specimen | null): string[] {
  if (!s) return [];
  const filled: string[] = [];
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
  if (filled.length) (j.field_record = j.field_record || {}).specimen_catalogue = true; // noted: some values came from it
  return filled;
}

/** The catalogue given to every record with a matching specimen ID. */
export function applyCatalogue(records: FieldRecord[], list: Specimen[]): { id: string; filled: string[] }[] {
  const out: { id: string; filled: string[] }[] = [];
  for (const r of records) {
    const f = applySpecimen(r, findSpecimen(r.specimenId, list));
    if (f.length) out.push({ id: r.id, filled: f });
  }
  return out;
}
