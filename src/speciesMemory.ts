// The species already entered and confirmed with GBIF, offered as buttons under the Species field
// so a name used again and again is one click (with its taxonomy, without asking GBIF again).
// Kept on this computer between sessions (localStorage); the most recently used first.

import type { TaxonMatch } from './taxonomy';

export type KnownSpecies = { name: string; match: TaxonMatch; usedMs: number };

const KEY = 'rfe_known_species';
const MAX = 40; // remembered
export const SHOWN = 12; // offered as buttons

type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void };
const ls = (): Store | null => (typeof localStorage === 'undefined' ? null : localStorage);

export function knownSpecies(store: Store | null = ls()): KnownSpecies[] {
  try {
    const v = JSON.parse(store?.getItem(KEY) || '[]');
    return Array.isArray(v) ? v.filter((x) => x && typeof x.name === 'string' && x.match) : [];
  } catch {
    return [];
  }
}

function save(list: KnownSpecies[], store: Store | null) {
  store?.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Remembers a species confirmed with GBIF (or moves it to the front when used again). */
export function rememberSpecies(name: string, match: TaxonMatch, nowMs = Date.now(), store: Store | null = ls()) {
  const n = name.trim().replace(/\s+/g, ' ');
  if (!n) return;
  // the suggestion fields belong to one lookup, not to the species
  const m: TaxonMatch = { ...match, suggestion: null, reason: null };
  save([{ name: n, match: m, usedMs: nowMs }, ...knownSpecies(store).filter((k) => !same(k.name, n))], store);
}

export function forgetSpecies(name: string, store: Store | null = ls()) {
  save(knownSpecies(store).filter((k) => !same(k.name, name)), store);
}

/** The buttons for a record: the most recently used, without the species it already has. */
export function speciesChoices(current: string, store: Store | null = ls()): KnownSpecies[] {
  return knownSpecies(store)
    .filter((k) => !same(k.name, current))
    .slice(0, SHOWN);
}
