// Names for the exported records: labels chosen and ordered by the user.

import { takeNumber, stem } from './records';
import type { Pair } from './types';

export type NameToken = 'country' | 'locality' | 'date' | 'time' | 'temp' | 'species' | 'specimen' | 'take' | 'original' | 'text';

export const TOKEN_LABEL: Record<NameToken, string> = {
  country: 'Country code',
  locality: 'Locality',
  date: 'Date',
  time: 'Time',
  temp: 'Temperature',
  species: 'Species',
  specimen: 'Specimen ID',
  take: 'Take number',
  original: 'Recorder file name',
  text: 'Own text',
};

export type NameFormat = {
  tokens: NameToken[];
  separator: '_' | '-';
  text: string;
  timeSeconds: boolean;
};

// like Rthoptera Field's own record names (CHL_Contulmo-Biobio_20261120_1430), with seconds
export const DEFAULT_FORMAT: NameFormat = { tokens: ['country', 'locality', 'date', 'time'], separator: '_', text: '', timeSeconds: true };

const KEY = 'rfe.nameFormat';
export const MAX_NAME = 80;

export function loadFormat(): NameFormat {
  try {
    const s = localStorage.getItem(KEY);
    if (s) {
      const f = { ...DEFAULT_FORMAT, ...JSON.parse(s) };
      f.tokens = (Array.isArray(f.tokens) ? f.tokens : DEFAULT_FORMAT.tokens).filter((t: string) => t in TOKEN_LABEL);
      return f;
    }
  } catch {
    /* defaults */
  }
  return { ...DEFAULT_FORMAT };
}

export function saveFormat(f: NameFormat) {
  localStorage.setItem(KEY, JSON.stringify(f));
}

/** letters, digits and '-' only (accents removed): safe on every file system */
export function cleanPart(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const pad = (n: number) => (n < 10 ? '0' : '') + n;

/** The export name of a pair (without extension); '' if no label has a value. */
export function nameFor(f: NameFormat, p: Pair): string {
  const r = p.record;
  const d = r.startNaiveMs !== null ? new Date(r.startNaiveMs) : null; // wall-clock as UTC fields
  const original = p.wav ? stem(p.wav.name) : r.recorderFile ? stem(r.recorderFile) : '';
  const parts = f.tokens.map((t) => {
    switch (t) {
      case 'country':
        return r.countryIso3 || cleanPart(r.country);
      case 'locality':
        return cleanPart(r.locality);
      case 'date':
        return d ? d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) : '';
      case 'time':
        return d ? pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + (f.timeSeconds ? pad(d.getUTCSeconds()) : '') : '';
      case 'temp':
        // one decimal and the unit, 'm' for minus: 14.5C, m3.0C (a name never starts with '-');
        // the only label that keeps a '.'
        if (r.tempC === null) return '';
        {
          const v = Math.round(r.tempC * 10) / 10; // sign after rounding: -0.04 is 0.0C, not m0.0C
          return (v < 0 ? 'm' : '') + Math.abs(v).toFixed(1) + 'C';
        }
      case 'species':
        return cleanPart(r.species);
      case 'specimen':
        return cleanPart(r.specimenId);
      case 'take':
        return cleanPart(p.wav?.ixml?.take || takeNumber(p.wav?.name ?? r.recorderFile) || '');
      case 'original':
        return cleanPart(original);
      case 'text':
        return cleanPart(f.text);
    }
  });
  return parts.filter(Boolean).join(f.separator).slice(0, MAX_NAME).replace(/[-_]+$/, '');
}

/** Export names for all pairs, made unique (-2, -3…); a pair with no usable label keeps its record name. */
export function uniqueNames(f: NameFormat, pairs: Pair[]): Map<string, string> {
  const out = new Map<string, string>();
  const seen = new Map<string, number>();
  for (const p of pairs) {
    const base = nameFor(f, p) || cleanPart(p.record.name) || 'record';
    const key = base.toLowerCase();
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    out.set(p.record.id, n === 1 ? base : base + '-' + n);
  }
  return out;
}
