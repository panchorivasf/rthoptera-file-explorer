// Speech in recordings: finding it (Silero VAD) and turning it into text (OpenAI Whisper), all on
// this computer with onnxruntime-web. Ported from Rthoptera Desk's voice_notes.js, same models
// and settings, so both apps hear the same thing.
//
//   Detection      Silero VAD v5 (2 MB, bundled: src/assets/silero_vad.onnx, MIT).
//   Transcription  Whisper (ONNX export from huggingface.co/onnx-community). Not bundled: it is
//                  downloaded once when the user asks, and kept in this app's IndexedDB.
//                  Only stretches the detector found are transcribed, so Whisper never sees
//                  insect sound alone (where it tends to invent text).
//
// Everything here works on 16 kHz mono audio; the native side resamples the WAV files
// (speech_16k in wav.rs), the webview decodes the voice notes.

import * as ort from 'onnxruntime-web/wasm';
import ortWasmUrl from '../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url';
import ortMjsUrl from '../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url';
import sileroUrl from './assets/silero_vad.onnx?url';
import { CHUNK, SR } from './vadSegments';
export { DEFAULT_SEGMENTS, SR, segments, type SegmentOptions, type Stretch } from './vadSegments';

const CTX = 64; // Silero context carried between frames
const WIN = 30 * SR; // Whisper window
const NFFT = 400;
const HOP = 160;

let ortReady = false;
function ortInit() {
  if (ortReady) return;
  // both files given by their bundled URLs, as Rthoptera Desk does (vendor/ort)
  ort.env.wasm.wasmPaths = { mjs: ortMjsUrl, wasm: ortWasmUrl };
  ort.env.wasm.numThreads = 1;
  ortReady = true;
}

// ---------------------------------------------------------------- voice activity detection
let vadSession: ort.InferenceSession | null = null;
async function loadVad(): Promise<ort.InferenceSession> {
  if (vadSession) return vadSession;
  ortInit();
  const res = await fetch(sileroUrl);
  if (!res.ok) throw new Error('the voice-detection model is missing');
  vadSession = await ort.InferenceSession.create(new Uint8Array(await res.arrayBuffer()), { executionProviders: ['wasm'] });
  return vadSession;
}

/**
 * The detector, fed piece after piece of one recording: its state carries over between pieces,
 * so a long file can be read a few minutes at a time. push() returns the speech probability of
 * every 32 ms frame of the piece (a piece's tail shorter than a frame waits for the next one).
 */
export async function createVad() {
  const sess = await loadVad();
  let state = new Float32Array(2 * 1 * 128);
  let ctx = new Float32Array(CTX);
  let rest = new Float32Array(0);
  const srT = new ort.Tensor('int64', BigInt64Array.from([BigInt(SR)]), []);
  const buf = new Float32Array(CTX + CHUNK);
  return {
    async push(x: Float32Array, cancelled: () => boolean = () => false): Promise<Float32Array> {
      const all = new Float32Array(rest.length + x.length);
      all.set(rest, 0);
      all.set(x, rest.length);
      const n = Math.floor(all.length / CHUNK);
      const probs = new Float32Array(n);
      for (let f = 0; f < n; f++) {
        if (cancelled()) throw new Error('cancelled');
        buf.set(ctx, 0);
        buf.set(all.subarray(f * CHUNK, (f + 1) * CHUNK), CTX);
        ctx = buf.slice(CHUNK);
        const out = await sess.run({
          input: new ort.Tensor('float32', buf.slice(), [1, CTX + CHUNK]),
          state: new ort.Tensor('float32', state, [2, 1, 128]),
          sr: srT,
        });
        probs[f] = (out.output.data as Float32Array)[0];
        state = Float32Array.from(out.stateN.data as Float32Array);
        if (f % 64 === 63) await new Promise((r) => setTimeout(r, 0)); // let the window breathe
      }
      rest = all.slice(n * CHUNK);
      return probs;
    },
  };
}

// ---------------------------------------------------------------- Whisper: log-mel spectrogram
type MelTables = { nF: number; filt: Float32Array; lo: Int32Array; hi: Int32Array; cosT: Float64Array; sinT: Float64Array };
const melCache: Record<number, MelTables> = {};
function melTables(nMels: number): MelTables {
  if (melCache[nMels]) return melCache[nMels];
  const nF = NFFT / 2 + 1;
  const hz2mel = (f: number) => (f < 1000 ? (3 * f) / 200 : 15 + Math.log(f / 1000) / (Math.log(6.4) / 27));
  const mel2hz = (m: number) => (m < 15 ? (200 * m) / 3 : 1000 * Math.exp((Math.log(6.4) / 27) * (m - 15)));
  const m0 = hz2mel(0);
  const m1 = hz2mel(SR / 2);
  const fc: number[] = [];
  for (let i = 0; i < nMels + 2; i++) fc.push(mel2hz(m0 + ((m1 - m0) * i) / (nMels + 1)));
  const filt = new Float32Array(nMels * nF);
  const lo = new Int32Array(nMels);
  const hi = new Int32Array(nMels);
  for (let m = 0; m < nMels; m++) {
    let a = nF;
    let b = -1;
    for (let k = 0; k < nF; k++) {
      const f = (k * SR) / NFFT;
      const up = (f - fc[m]) / (fc[m + 1] - fc[m]);
      const dn = (fc[m + 2] - f) / (fc[m + 2] - fc[m + 1]);
      const w = Math.max(0, Math.min(up, dn)) * (2 / (fc[m + 2] - fc[m]));
      filt[m * nF + k] = w;
      if (w > 0) {
        if (k < a) a = k;
        if (k > b) b = k;
      }
    }
    lo[m] = a;
    hi[m] = b;
  }
  const cosT = new Float64Array(nF * NFFT);
  const sinT = new Float64Array(nF * NFFT);
  const win = new Float64Array(NFFT);
  for (let n = 0; n < NFFT; n++) win[n] = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / NFFT);
  for (let k = 0; k < nF; k++)
    for (let n = 0; n < NFFT; n++) {
      const a = (2 * Math.PI * k * n) / NFFT;
      cosT[k * NFFT + n] = Math.cos(a) * win[n];
      sinT[k * NFFT + n] = Math.sin(a) * win[n];
    }
  return (melCache[nMels] = { nF, filt, lo, hi, cosT, sinT });
}

/** Up to 30 s of 16 kHz audio -> Float32Array(nMels * 3000), mel-major, as Whisper expects. */
export function logMel(x: Float32Array, nMels: number): Float32Array {
  const T = melTables(nMels);
  const nFr = WIN / HOP; // 3000
  const L = Math.min(x.length, WIN);
  const half = NFFT / 2;
  const xp = new Float32Array(WIN + NFFT);
  xp.set(x.subarray(0, L), half);
  for (let i = 1; i <= half; i++) {
    xp[half - i] = i < L ? x[i] : 0;
    xp[half + WIN - 1 + i] = WIN - 1 - i < L ? x[WIN - 1 - i] : 0;
  }
  const active = Math.min(nFr, Math.ceil((L + half) / HOP) + 1);
  const logm = new Float32Array(nMels * nFr).fill(-10);
  const pw = new Float64Array(T.nF);
  let mx = active < nFr ? -10 : -Infinity;
  for (let t = 0; t < active; t++) {
    const o = t * HOP;
    for (let k = 0; k < T.nF; k++) {
      let re = 0;
      let im = 0;
      const b = k * NFFT;
      for (let n = 0; n < NFFT; n++) {
        const v = xp[o + n];
        re += v * T.cosT[b + n];
        im -= v * T.sinT[b + n];
      }
      pw[k] = re * re + im * im;
    }
    for (let m = 0; m < nMels; m++) {
      let s = 0;
      for (let k = T.lo[m]; k <= T.hi[m]; k++) s += T.filt[m * T.nF + k] * pw[k];
      const v = Math.log10(Math.max(s, 1e-10));
      logm[m * nFr + t] = v;
      if (v > mx) mx = v;
    }
  }
  const floor = mx - 8;
  for (let i = 0; i < logm.length; i++) logm[i] = (Math.max(logm[i], floor) + 4) / 4;
  return logm;
}

// ---------------------------------------------------------------- Whisper: tokenizer (decoding only)
export type Tokenizer = {
  size: number;
  eot: number;
  sot: number;
  transcribe: number;
  noTimestamps: number;
  langs: Record<string, number>;
  decode: (ids: number[]) => string;
};

export function buildTokenizer(json: string | any): Tokenizer {
  const t = typeof json === 'string' ? JSON.parse(json) : json;
  const vocab: Record<string, number> = t.model.vocab;
  const added: Record<string, number> = {};
  let maxId = 0;
  for (const k in vocab) if (vocab[k] > maxId) maxId = vocab[k];
  for (const a of t.added_tokens) {
    added[a.content] = a.id;
    if (a.id > maxId) maxId = a.id;
  }
  const id2tok: string[] = new Array(maxId + 1).fill('');
  for (const k in vocab) id2tok[vocab[k]] = k;
  // GPT-2's byte <-> unicode table
  const bs: number[] = [];
  for (let i = 33; i <= 126; i++) bs.push(i);
  for (let i = 161; i <= 172; i++) bs.push(i);
  for (let i = 174; i <= 255; i++) bs.push(i);
  const cs = bs.slice();
  let n = 0;
  for (let b = 0; b < 256; b++)
    if (!bs.includes(b)) {
      bs.push(b);
      cs.push(256 + n++);
    }
  const u2b = new Map<string, number>();
  bs.forEach((b, i) => u2b.set(String.fromCharCode(cs[i]), b));
  const eot = added['<|endoftext|>'];
  const langs: Record<string, number> = {};
  for (const c in added) {
    const m = /^<\|([a-z]{2,3})\|>$/.exec(c);
    if (m) langs[m[1]] = added[c];
  }
  return {
    size: maxId + 1,
    eot,
    sot: added['<|startoftranscript|>'],
    transcribe: added['<|transcribe|>'],
    noTimestamps: added['<|notimestamps|>'],
    langs,
    decode(ids: number[]) {
      let s = '';
      for (const id of ids) if (id < eot) s += id2tok[id] || '';
      const bytes: number[] = [];
      for (const ch of s) bytes.push(u2b.has(ch) ? u2b.get(ch)! : ch.charCodeAt(0) & 255);
      return new TextDecoder('utf-8').decode(Uint8Array.from(bytes));
    },
  };
}

// ---------------------------------------------------------------- Whisper: model and decoding
export type ModelSize = 'tiny' | 'base' | 'small';
type StoredModel = { label: string; size: ModelSize; enc: ArrayBuffer; dec: ArrayBuffer; tok: string; gen: string | null };
type Whisper = {
  enc: ort.InferenceSession;
  dec: ort.InferenceSession;
  tok: Tokenizer;
  layers: number;
  heads: number;
  hd: number;
  nMels: number;
  suppress: number[] | null;
  label: string;
};

let stored: StoredModel | null | undefined;
let whisper: Whisper | null = null;

async function buildWhisper(model: StoredModel): Promise<Whisper> {
  ortInit();
  const opt: ort.InferenceSession.SessionOptions = { executionProviders: ['wasm'] };
  const enc = await ort.InferenceSession.create(new Uint8Array(model.enc), opt);
  const dec = await ort.InferenceSession.create(new Uint8Array(model.dec), opt);
  const tok = buildTokenizer(model.tok);
  const layers = dec.inputNames.filter((n) => /^past_key_values\.\d+\.decoder\.key$/.test(n)).length;
  // the decoder cache's shape: [batch, heads, seq, head_dim]
  const md: any = (dec as any).inputMetadata;
  const item = Array.isArray(md) ? md.find((m: any) => m.name === 'past_key_values.0.decoder.key') : md && md['past_key_values.0.decoder.key'];
  const heads = item && item.shape ? +item.shape[1] : 0;
  const hd = item && item.shape ? +item.shape[3] : 0;
  if (!(heads > 0 && hd > 0)) throw new Error("could not read the decoder's attention shape");
  let nMels = 80;
  const em: any = (enc as any).inputMetadata;
  const ei = Array.isArray(em) ? em[0] : em && em[enc.inputNames[0]];
  if (ei && ei.shape && +ei.shape[1] > 0) nMels = +ei.shape[1];
  let suppress: number[] | null = null;
  if (model.gen) {
    try {
      suppress = JSON.parse(model.gen).suppress_tokens || null;
    } catch {
      /* no suppression list */
    }
  }
  return { enc, dec, tok, layers, heads, hd, nMels, suppress, label: model.label };
}

async function decoderStep(w: Whisper, ids: number[], encOut: ort.Tensor, past: Record<string, ort.Tensor>, useCache: boolean) {
  const feeds: Record<string, ort.Tensor> = {
    input_ids: new ort.Tensor('int64', BigInt64Array.from(ids.map((v) => BigInt(v))), [1, ids.length]),
    encoder_hidden_states: encOut,
    use_cache_branch: new ort.Tensor('bool', Uint8Array.from([useCache ? 1 : 0]), [1]),
  };
  for (let i = 0; i < w.layers; i++)
    for (const kind of ['decoder', 'encoder'])
      for (const kv of ['key', 'value']) {
        const name = 'past_key_values.' + i + '.' + kind + '.' + kv;
        feeds[name] = past[name] || new ort.Tensor('float32', new Float32Array(0), [1, w.heads, 0, w.hd]);
      }
  const out = await w.dec.run(feeds);
  const next: Record<string, ort.Tensor> = {};
  for (const n of Object.keys(out)) {
    if (!n.startsWith('present.')) continue;
    const name = 'past_key_values.' + n.slice(8);
    // the encoder's cache is made once, on the first step
    if (useCache && name.includes('.encoder.') && past[name]) next[name] = past[name];
    else next[name] = out[n] as ort.Tensor;
  }
  const lg = out.logits;
  const V = lg.dims[2];
  const L = lg.dims[1];
  return { logits: (lg.data as Float32Array).subarray((L - 1) * V, L * V), past: next };
}

// at most 30 s of 16 kHz audio -> text
async function whisperChunk(w: Whisper, x: Float32Array, langCode: string, maxTokens: number): Promise<{ text: string; lang: string | null }> {
  const tok = w.tok;
  const mel = logMel(x, w.nMels);
  const eo = await w.enc.run({ [w.enc.inputNames[0]]: new ort.Tensor('float32', mel, [1, w.nMels, WIN / HOP]) });
  const encOut = eo[w.enc.outputNames[0]] as ort.Tensor;
  const multi = Object.keys(tok.langs).length > 0;
  let lang: string | null = null;
  const prompt = [tok.sot];
  if (multi) {
    if (langCode && langCode !== 'auto' && tok.langs[langCode] !== undefined) lang = langCode;
    else {
      const r = await decoderStep(w, [tok.sot], encOut, {}, false);
      let best = -Infinity;
      for (const c in tok.langs) {
        const v = r.logits[tok.langs[c]];
        if (v > best) {
          best = v;
          lang = c;
        }
      }
    }
    prompt.push(tok.langs[lang!], tok.transcribe);
  }
  prompt.push(tok.noTimestamps);
  const toks: number[] = [];
  let r = await decoderStep(w, prompt, encOut, {}, false);
  const sup = new Uint8Array(r.logits.length);
  for (let i = tok.eot + 1; i < sup.length; i++) sup[i] = 1; // the other special tokens
  if (w.suppress) for (const i of w.suppress) if (i < sup.length) sup[i] = 1;
  for (let n = 0; n < maxTokens; n++) {
    const lg = r.logits;
    let best = -1;
    let bv = -Infinity;
    for (let i = 0; i < lg.length; i++) {
      if (sup[i]) continue;
      if (n === 0 && (i === tok.eot || i === 220)) continue; // never start empty
      if (lg[i] > bv) {
        bv = lg[i];
        best = i;
      }
    }
    if (best === tok.eot || best < 0) break;
    toks.push(best);
    // a short phrase repeating over and over is a decoding loop: stop
    let looped = false;
    for (let p = 1; p <= 4 && !looped; p++) {
      if (toks.length < p * 5) continue;
      looped = true;
      for (let k = 1; k < p * 5 && looped; k++) if (toks[toks.length - k] !== toks[toks.length - k - p]) looped = false;
    }
    if (looped) break;
    r = await decoderStep(w, [best], encOut, r.past, true);
  }
  return { text: tok.decode(toks).replace(/\s+/g, ' ').trim(), lang };
}

/** Any length of 16 kHz audio -> text, in pieces of at most 28 s. */
export async function transcribe(x: Float32Array, langCode = 'auto'): Promise<{ text: string; lang: string | null }> {
  const w = await ensureWhisper();
  // Whisper wants a decent level: very quiet speech is brought up to a peak of 0.5
  let pk = 0;
  for (let i = 0; i < x.length; i++) pk = Math.max(pk, Math.abs(x[i]));
  if (pk > 1e-6 && pk < 0.1) {
    x = Float32Array.from(x);
    const g = 0.5 / pk;
    for (let i = 0; i < x.length; i++) x[i] *= g;
  }
  const step = 28 * SR;
  const parts: string[] = [];
  let lang = langCode;
  for (let o = 0; o < x.length; o += step) {
    const r = await whisperChunk(w, x.subarray(o, Math.min(x.length, o + step)), lang, 224);
    if (r.text) parts.push(r.text);
    if (lang === 'auto' || !lang) lang = r.lang || lang; // the first piece's language for the rest
  }
  return { text: parts.join(' '), lang: lang === 'auto' ? null : lang };
}

// ---------------------------------------------------------------- the model on this computer
function db(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const q = indexedDB.open('rthoptera_voice', 1);
    q.onupgradeneeded = () => q.result.createObjectStore('models');
    q.onsuccess = () => res(q.result);
    q.onerror = () => rej(q.error);
  });
}
async function dbGet(): Promise<StoredModel | null> {
  try {
    const d = await db();
    return await new Promise((res) => {
      const r = d.transaction('models').objectStore('models').get('whisper');
      r.onsuccess = () => res((r.result as StoredModel) || null);
      r.onerror = () => res(null);
    });
  } catch {
    return null;
  }
}
async function dbPut(m: StoredModel) {
  const d = await db();
  await new Promise<void>((res, rej) => {
    const tx = d.transaction('models', 'readwrite');
    tx.objectStore('models').put(m, 'whisper');
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}
async function dbDelete() {
  try {
    const d = await db();
    await new Promise<void>((res) => {
      const tx = d.transaction('models', 'readwrite');
      tx.objectStore('models').delete('whisper');
      tx.oncomplete = () => res();
      tx.onerror = () => res();
    });
  } catch {
    /* nothing stored */
  }
}

/** The model stored on this computer ("Whisper base"), or null. */
export async function storedModel(): Promise<{ label: string; size: ModelSize } | null> {
  if (stored === undefined) stored = await dbGet();
  return stored ? { label: stored.label, size: stored.size } : null;
}

async function ensureWhisper(): Promise<Whisper> {
  if (whisper) return whisper;
  if (stored === undefined) stored = await dbGet();
  if (!stored) throw new Error('no transcription model on this computer yet');
  whisper = await buildWhisper(stored);
  return whisper;
}

/** Downloads a Whisper model (the same files as Rthoptera Desk) and keeps it. */
export async function downloadModel(size: ModelSize, onStatus: (file: string, k: number, n: number, pct: number | null) => void): Promise<void> {
  const base = 'https://huggingface.co/onnx-community/whisper-' + size + '/resolve/main/';
  const items: [keyof StoredModel, string, 'buf' | 'text'][] = [
    ['enc', 'onnx/encoder_model_q4.onnx', 'buf'],
    ['dec', 'onnx/decoder_model_merged_int8.onnx', 'buf'],
    ['tok', 'tokenizer.json', 'text'],
    ['gen', 'generation_config.json', 'text'],
  ];
  const model: any = { label: 'Whisper ' + size, size };
  for (let k = 0; k < items.length; k++) {
    const [key, path, kind] = items[k];
    const file = path.split('/').pop()!;
    onStatus(file, k + 1, items.length, null);
    const res = await fetch(base + path);
    if (!res.ok || !res.body) throw new Error(path + ': HTTP ' + res.status);
    const total = +(res.headers.get('content-length') || 0);
    const rd = res.body.getReader();
    const parts: Uint8Array[] = [];
    let got = 0;
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      parts.push(value);
      got += value.length;
      if (total) onStatus(file, k + 1, items.length, Math.round((got / total) * 100));
    }
    const blob = new Blob(parts as BlobPart[]);
    model[key] = kind === 'buf' ? await blob.arrayBuffer() : await blob.text();
  }
  const w = await buildWhisper(model); // fail now rather than at the first transcription
  await dbPut(model);
  stored = model;
  whisper = w;
}

export async function forgetModel(): Promise<void> {
  await dbDelete();
  stored = null;
  whisper = null;
}
