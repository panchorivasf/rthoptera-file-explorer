// The species of a record, typed here, and its taxonomy (order, family) checked against GBIF's
// backbone (https://api.gbif.org/v1/species/match). The name typed is never replaced by itself:
// a corrected spelling or the accepted name of a synonym is offered, and taken only when chosen.
//
// Stored in the record's specimen block, next to the species, so Rthoptera Desk reads it with it:
//   specimen: { species, specimen_id, order, family, gbif_key, gbif_name, gbif_match }

import type { FetchJson, Outcome, Progress } from './complete';
import type { FieldRecord } from './types';

export type TaxonMatch = {
  matchType: 'EXACT' | 'FUZZY' | 'HIGHERRANK';
  status: string; // ACCEPTED, SYNONYM, DOUBTFUL…
  key: number; // the accepted taxon's key (a synonym's accepted one)
  scientificName: string; // the name matched, with its author ("Gryllus bimaculatus De Geer, 1773")
  rank: string; // SPECIES, GENUS…
  kingdom: string;
  className: string;
  order: string;
  family: string;
  /** a better name to offer for the species field, or null when the typed one is right */
  suggestion: string | null;
  /** why it is offered */
  reason: 'spelling' | 'synonym' | null;
};

export function gbifUrl(name: string): string {
  return 'https://api.gbif.org/v1/species/match?name=' + encodeURIComponent(name.trim());
}

// words that make a name deliberately uncertain or partial ("Polycleptis sp.", "Gryllus cf.
// bimaculatus"): GBIF drops them to match, so its name is not offered in their place
const QUALIFIER = /(^|\s)(sp|spp|cf|aff|nr|near|morphosp|indet|gr|grp|complex)\.?(\s|$)|\d/i;

/** GBIF's answer -> a match, or null when GBIF found nothing. */
export function parseMatch(j: any, typed: string): TaxonMatch | null {
  if (!j || !j.matchType || j.matchType === 'NONE' || !j.usageKey) return null;
  const name = typed.trim().replace(/\s+/g, ' ');
  let suggestion: string | null = null;
  let reason: TaxonMatch['reason'] = null;
  if (!QUALIFIER.test(name)) {
    if (j.status === 'SYNONYM' && j.species && j.species !== name) {
      suggestion = j.species; // the accepted species
      reason = 'synonym';
    } else if (j.canonicalName && j.canonicalName !== name && (j.matchType === 'FUZZY' || j.canonicalName.toLowerCase() === name.toLowerCase())) {
      suggestion = j.canonicalName; // a spelling (or capital letter) fixed
      reason = 'spelling';
    }
  }
  return {
    matchType: j.matchType,
    status: j.status || '',
    key: j.acceptedUsageKey || j.usageKey,
    scientificName: j.scientificName || j.canonicalName || '',
    rank: j.rank || '',
    kingdom: j.kingdom || '',
    className: j.class || '',
    order: j.order || '',
    family: j.family || '',
    suggestion,
    reason,
  };
}

const sp = (r: FieldRecord) => {
  const j = r.raw || (r.raw = {});
  return (j.specimen = j.specimen || {});
};

/**
 * The species typed for a record. A new name drops the taxonomy that GBIF gave the old one
 * (it may no longer fit); returns whether anything changed.
 */
export function setSpecies(r: FieldRecord, name: string): boolean {
  const v = name.trim().replace(/\s+/g, ' ');
  if (v === r.species) return false;
  r.species = v;
  const s = sp(r);
  s.species = v;
  if (s.gbif_key !== undefined) {
    for (const k of ['order', 'family', 'gbif_key', 'gbif_name', 'gbif_match']) delete s[k];
    r.order = '';
    r.family = '';
  }
  return true;
}

/** Writes GBIF's order and family into the record (and what was matched). Returns the fields filled. */
export function applyTaxonomy(r: FieldRecord, m: TaxonMatch, nowIso: string): string[] {
  const s = sp(r);
  const filled: string[] = [];
  if (m.order) {
    s.order = r.order = m.order;
    filled.push('order');
  }
  if (m.family) {
    s.family = r.family = m.family;
    filled.push('family');
  }
  s.gbif_key = m.key;
  s.gbif_name = m.scientificName;
  s.gbif_match = m.matchType + (m.status && m.status !== 'ACCEPTED' ? ' ' + m.status : '');
  // noted with the other values looked up online
  const fr = (r.raw.field_record = r.raw.field_record || {});
  const prev = fr.completed_online && typeof fr.completed_online === 'object' ? fr.completed_online : {};
  const sources = { ...(prev.sources || {}) };
  for (const f of filled) sources[f] = 'GBIF backbone (api.gbif.org/v1/species/match)';
  fr.completed_online = { completed_utc: nowIso, sources };
  return filled;
}

/** A record with a species but no order or family yet. */
export const needsTaxonomy = (r: FieldRecord) => !!r.species.trim() && (!r.order || !r.family);

/**
 * Order and family for every record that has a species and lacks them; one GBIF request per
 * distinct name. Never changes the species itself.
 */
export async function completeTaxonomy(
  records: FieldRecord[],
  fetchJson: FetchJson,
  opt: { nowIso?: string; onProgress?: Progress } = {},
): Promise<Outcome[]> {
  const nowIso = opt.nowIso ?? new Date().toISOString();
  const todo = records.filter(needsTaxonomy);
  const cache = new Map<string, TaxonMatch | null | 'error'>();
  const out: Outcome[] = [];
  let done = 0;
  opt.onProgress?.(0, todo.length);
  for (const r of todo) {
    const key = r.species.trim().toLowerCase();
    if (!cache.has(key)) {
      try {
        cache.set(key, parseMatch(await fetchJson(gbifUrl(r.species)), r.species));
      } catch {
        cache.set(key, 'error');
      }
    }
    const m = cache.get(key);
    out.push(m && m !== 'error' ? { id: r.id, filled: applyTaxonomy(r, m, nowIso), failed: [] } : { id: r.id, filled: [], failed: ['taxonomy'] });
    opt.onProgress?.(++done, todo.length);
  }
  return out;
}
