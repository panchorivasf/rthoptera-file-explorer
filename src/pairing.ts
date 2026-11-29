// Pairing Field records with WAVs, and spotting a wrong time zone on the recorder.
//
// Times are compared as local wall-clock times: the record's start as Field wrote it
// (recording_start_local) and the WAV's recording time as the recorder wrote it (bext
// OriginationDate/Time). A difference of a whole number of hours (within a few minutes) is
// a time-zone mismatch between the recorder and the phone; what is left over is clock error.

import { naiveMs } from './records';
import type { FieldRecord, Pair, WavInfo } from './types';

export type PairOptions = {
  /** a time-only match must be this close, after removing whole hours (s) */
  toleranceS: number;
  /** a difference this close to whole hours counts as a time-zone mismatch (s) */
  tzSlackS: number;
};

export const DEFAULT_OPTIONS: PairOptions = { toleranceS: 300, tzSlackS: 180 };

/** The WAV's recording time as wall-clock ms (read as if UTC), from bext; null if absent. */
export function wavNaiveMs(w: WavInfo): number | null {
  const b = w.bext;
  if (!b || !b.originationDate || !b.originationTime) return null;
  return naiveMs(b.originationDate.trim() + 'T' + b.originationTime.trim());
}

/** Whole hours in `deltaS` if it is that close to them (|h| ≤ 14), else 0. */
export function tzHours(deltaS: number, slackS: number): number {
  const h = Math.round(deltaS / 3600);
  if (h === 0 || Math.abs(h) > 14) return 0;
  return Math.abs(deltaS - h * 3600) <= slackS ? h : 0;
}

// What can be wrong with a pair. Kept as a code + value: the interface translates it, while
// the export writes the English text (data stays the same in every language).
export type IssueCode = 'no-position' | 'no-audio' | 'audio-not-found' | 'wav-error' | 'no-bext' | 'time-zone' | 'clock' | 'name-other-time';
export type Issue = { code: IssueCode; value?: string | number };

/** The English text of an issue (what the export writes). */
export function issueEnglish(i: Issue): string {
  switch (i.code) {
    case 'no-position':
      return 'no position';
    case 'no-audio':
      return 'no audio';
    case 'audio-not-found':
      return 'audio ' + i.value + ' not found';
    case 'wav-error':
      return 'WAV: ' + i.value;
    case 'no-bext':
      return 'the WAV has no recording time (bext)';
    case 'time-zone':
      return 'recorder time zone off by ' + signed(i.value as number) + ' h';
    case 'clock':
      return 'clocks differ by ' + i.value + ' s';
    case 'name-other-time':
      return 'same file name, but recorded at another time';
  }
}
const signed = (n: number) => (n > 0 ? '+' : '') + n;

function describe(p: Pair, opt: PairOptions) {
  const issues: Issue[] = [];
  const r = p.record;
  if (r.lat === null || r.lon === null) issues.push({ code: 'no-position' });
  if (!p.wav) {
    issues.push(r.recorderFile ? { code: 'audio-not-found', value: r.recorderFile } : { code: 'no-audio' });
  } else {
    if (p.wav.error) issues.push({ code: 'wav-error', value: p.wav.error });
    // a phone recording is paired through its record folder: it needs no recording time inside
    if (p.how === 'phone') {
      /* nothing to compare */
    } else if (p.deltaS === null) issues.push({ code: 'no-bext' });
    else {
      if (p.tzShiftH) issues.push({ code: 'time-zone', value: p.tzShiftH });
      const res = p.residualS ?? 0;
      if (Math.abs(res) > 10) issues.push({ code: 'clock', value: Math.round(res) });
      if (p.how === 'name' && !p.tzShiftH && Math.abs(p.deltaS) > opt.toleranceS) issues.push({ code: 'name-other-time' });
    }
  }
  p.issues = issues;
}

function measure(record: FieldRecord, wav: WavInfo, how: Pair['how'], opt: PairOptions): Pair {
  const w = wavNaiveMs(wav);
  const deltaS = w !== null && record.startNaiveMs !== null ? (w - record.startNaiveMs) / 1000 : null;
  const tz = deltaS === null ? 0 : tzHours(deltaS, opt.tzSlackS);
  return { record, wav, how, deltaS, tzShiftH: tz, residualS: deltaS === null ? null : deltaS - tz * 3600, issues: [] };
}

const sameName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;
const lastPart = (p: string) => p.split(/[\\/]/).pop() ?? p;

export function pairAll(records: FieldRecord[], wavs: WavInfo[], opt: PairOptions = DEFAULT_OPTIONS): { pairs: Pair[]; orphans: WavInfo[]; tzGuessH: number } {
  const used = new Set<string>();
  const pairs = new Map<string, Pair>();

  // 1. a phone recording: the WAV in the record's own folder
  for (const r of records) {
    if (!r.soundFile) continue;
    const w = wavs.find((x) => sameName(x.name, r.soundFile!) && x.path.startsWith(r.dir));
    if (w) {
      used.add(w.path);
      pairs.set(r.id, measure(r, w, 'phone', opt));
    }
  }
  // WAVs inside record folders belong to those records, not to the recorder
  const recorderWavs = wavs.filter((w) => !records.some((r) => w.path.startsWith(r.dir + '\\') || w.path.startsWith(r.dir + '/')));

  // 2. by the recorder's file name; several files of that name (the counter repeats):
  //    the closest in time
  for (const r of records) {
    if (pairs.has(r.id) || !r.recorderFile) continue;
    const cands = recorderWavs.filter((w) => !used.has(w.path) && sameName(w.name, lastPart(r.recorderFile!)));
    if (!cands.length) continue;
    const ranked = cands
      .map((w) => measure(r, w, 'name', opt))
      .sort((a, b) => Math.abs(a.residualS ?? 1e12) - Math.abs(b.residualS ?? 1e12));
    used.add(ranked[0].wav!.path);
    pairs.set(r.id, ranked[0]);
  }

  // the recorder's time-zone error, as seen on the pairs so far (most common value)
  const counts = new Map<number, number>();
  for (const p of pairs.values()) if (p.how === 'name' && p.deltaS !== null) counts.set(p.tzShiftH, (counts.get(p.tzShiftH) ?? 0) + 1);
  const tzGuessH = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;

  // 3. by time, after taking off that time-zone error
  for (const r of records) {
    if (pairs.has(r.id) || r.startNaiveMs === null) continue;
    let best: Pair | null = null;
    for (const w of recorderWavs) {
      if (used.has(w.path)) continue;
      const p = measure(r, w, 'time', opt);
      if (p.deltaS === null) continue;
      const off = Math.abs(p.deltaS - tzGuessH * 3600);
      if (off > opt.toleranceS) continue;
      if (!best || off < Math.abs(best.deltaS! - tzGuessH * 3600)) best = p;
    }
    if (best) {
      used.add(best.wav!.path);
      // the zone error is the one seen on the named pairs, the rest is clock error
      best.tzShiftH = tzGuessH;
      best.residualS = best.deltaS! - tzGuessH * 3600;
      pairs.set(r.id, best);
    }
  }

  const out: Pair[] = records.map(
    (r) => pairs.get(r.id) ?? { record: r, wav: null, how: 'none', deltaS: null, tzShiftH: 0, residualS: null, issues: [] },
  );
  for (const p of out) describe(p, opt);
  const orphans = recorderWavs.filter((w) => !used.has(w.path));
  return { pairs: out, orphans, tzGuessH };
}
