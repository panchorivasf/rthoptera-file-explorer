// From the voice detector's speech probabilities (one per 32 ms frame) to stretches of speech.
// Kept apart from speech.ts (which loads the models) so it can be tested on its own.

export const SR = 16000; // both models work at 16 kHz
export const CHUNK = 512; // Silero frame: 32 ms

export type Stretch = { t0: number; t1: number; conf: number };
export type SegmentOptions = { thr: number; minSpeech: number; minSilence: number; pad: number };
// Desk's defaults ("normal" sensitivity, 0.25 s minimum)
export const DEFAULT_SEGMENTS: SegmentOptions = { thr: 0.5, minSpeech: 0.25, minSilence: 0.4, pad: 0.15 };

/**
 * Speech probabilities (one per 32 ms) -> time ranges. Hysteresis (a stretch starts at `thr` and
 * ends once the probability stays below thr-0.15 for `minSilence`), stretches closer than
 * `minSilence` joined, short ones dropped, each padded so a word's first and last sounds are in.
 */
export function segments(probs: ArrayLike<number>, dur: number, o: SegmentOptions = DEFAULT_SEGMENTS): Stretch[] {
  const thr = o.thr;
  const neg = Math.max(0.01, thr - 0.15);
  const fd = CHUNK / SR;
  const raw: [number, number][] = [];
  let start = -1;
  let lastHi = -1;
  for (let i = 0; i < probs.length; i++) {
    const p = probs[i];
    if (start < 0) {
      if (p >= thr) {
        start = i;
        lastHi = i;
      }
    } else if (p >= neg) {
      lastHi = i;
    } else if ((i - lastHi) * fd >= o.minSilence) {
      raw.push([start, lastHi + 1]);
      start = -1;
    }
  }
  if (start >= 0) raw.push([start, lastHi + 1]);
  const joined: [number, number][] = [];
  for (const r of raw) {
    const p = joined[joined.length - 1];
    if (p && (r[0] - p[1]) * fd < o.minSilence) p[1] = r[1];
    else joined.push([r[0], r[1]]);
  }
  const out: Stretch[] = [];
  for (const [a, b] of joined) {
    if ((b - a) * fd < o.minSpeech) continue;
    let s = 0;
    for (let i = a; i < b; i++) s += probs[i];
    out.push({ t0: Math.max(0, a * fd - o.pad), t1: Math.min(dur, b * fd + o.pad), conf: s / Math.max(1, b - a) });
  }
  const merged: Stretch[] = [];
  for (const r of out) {
    const p = merged[merged.length - 1];
    if (p && r.t0 <= p.t1) {
      p.conf = (p.conf * (p.t1 - p.t0) + r.conf * (r.t1 - r.t0)) / (r.t1 - p.t0);
      p.t1 = r.t1;
    } else merged.push(r);
  }
  return merged;
}

