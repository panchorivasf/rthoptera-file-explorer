// The two jobs of the record panel's Speech box: the voice note as text, and the speech found in
// the recording itself (a spoken announcement at the start of a take, a name said into the
// recorder). The models are in speech.ts; the results are stored by transcripts.ts.

import { readFileBase64, readRangeBase64, speechExcerpt } from './api';
import { SR, createVad, segments, transcribe } from './speech';
import type { SpokenNote } from './transcripts';
import type { FieldRecord, WavInfo } from './types';

export type Progress = (stage: 'reading' | 'listening' | 'transcribing', done: number, total: number) => void;

const b64ToBytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

function pcm16ToFloat(b64: string): Float32Array {
  const b = b64ToBytes(b64);
  const dv = new DataView(b.buffer);
  const out = new Float32Array(b.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = dv.getInt16(i * 2, true) / 32768;
  return out;
}

// any audio file the webview can decode (Field's .m4a, a WAV) -> mono at 16 kHz
async function decodeTo16k(bytes: Uint8Array): Promise<Float32Array> {
  const ctx = new OfflineAudioContext(1, 1, SR); // decodeAudioData resamples to the context's rate
  const buf = await ctx.decodeAudioData(bytes.slice().buffer);
  const n = buf.length;
  const out = new Float32Array(n);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) out[i] += d[i] / buf.numberOfChannels;
  }
  return out;
}

/** The record's voice note (Field's own, or one an Echo Meter kept inside the WAV) as text. */
export async function transcribeVoiceNote(r: FieldRecord, w: WavInfo | null, lang: string): Promise<{ text: string; lang: string | null }> {
  let bytes: Uint8Array;
  if (r.voiceNote) {
    const join = r.dir + (r.dir.includes('\\') ? '\\' : '/') + r.voiceNote;
    bytes = b64ToBytes(await readFileBase64(join));
  } else if (w?.embeddedNote) {
    bytes = b64ToBytes(await readRangeBase64(w.path, w.embeddedNote.offset, w.embeddedNote.len));
  } else throw new Error('no voice note');
  return transcribe(await decodeTo16k(bytes), lang);
}

const PIECE_S = 300; // the recording is listened to five minutes at a time

/**
 * Speech in the recording: the detector over the whole file (read at 16 kHz, a piece at a time),
 * then each stretch it found is transcribed. cancelled() is checked all along.
 */
export async function findSpokenNotes(w: WavInfo, lang: string, onProgress: Progress, cancelled: () => boolean): Promise<SpokenNote[]> {
  const dur = w.durationS;
  const vad = await createVad();
  const probs: number[] = [];
  for (let t = 0; t < dur; t += PIECE_S) {
    if (cancelled()) throw new Error('cancelled');
    onProgress('listening', t, dur);
    const ex = await speechExcerpt(w.path, t, Math.min(PIECE_S, dur - t), -1);
    const p = await vad.push(pcm16ToFloat(ex.b64), cancelled);
    for (let i = 0; i < p.length; i++) probs.push(p[i]);
  }
  const stretches = segments(probs, dur);
  const out: SpokenNote[] = [];
  for (let k = 0; k < stretches.length; k++) {
    if (cancelled()) throw new Error('cancelled');
    onProgress('transcribing', k, stretches.length);
    const s = stretches[k];
    const pad = 0.2;
    const a = Math.max(0, s.t0 - pad);
    const ex = await speechExcerpt(w.path, a, Math.min(dur, s.t1 + pad) - a, -1);
    const res = await transcribe(pcm16ToFloat(ex.b64), lang);
    if (res.text) out.push({ start_s: Math.round(s.t0 * 100) / 100, end_s: Math.round(s.t1 * 100) / 100, text: res.text, lang: res.lang });
  }
  return out;
}
