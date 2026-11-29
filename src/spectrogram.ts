/**
 * Spectrogram + waveform overview + playback — style/interaction mirrored
 * from Rthoptera-Desk (local: Rthoptera Desktop `src/main.js`).
 *
 * Spectrogram: zoomed scrolling window (viewStart/viewDur) that follows the
 *   playhead — Rthoptera Spectral Analysis uses ~5 s; same here.
 * Waveform: full-file overview (minimap) for scrubbing; shows view window.
 * Seek: seekTo() — pause before set position, resume if was playing.
 * Playhead: rgba(88,166,255,.9); rate-scaled clock playOff+(now-playT0)*playRate.
 */

import { t as tr } from './i18n'; // ("t" is a time in this file)

export type SpectrogramController = {
  play: () => Promise<void>;
  pause: () => void;
  stop: () => void;
  seekTo: (t: number) => void;
  isPlaying: () => boolean;
  dispose: () => void;
  setBuffer: (buffer: AudioBuffer) => void;
  setPlaybackRate: (rate: number) => void;
  getPlaybackRate: () => number;
  getPosition: () => number;
  /** Visible spectrogram time window (seconds). */
  setViewDuration: (seconds: number) => void;
  getViewDuration: () => number;
  getViewStart: () => number;
  /** Repaint at the canvases' current size (call after a layout change). */
  redraw: () => void;
  /** Seconds from the start of the file to the start of the loaded buffer (for the time axis). */
  setTimeOffset: (seconds: number) => void;
};

/** Rthoptera spectral panel default FFT is 128; dock uses 512 for clearer bands. */
const FFT_N = 512;
const HOP = FFT_N >> 2; // Rthoptera: hop = fftN >> 2 (75% overlap)
/** Rthoptera `specContrast` / contSlider default. */
const SPEC_CONTRAST_DB = 60;
/**
 * Default spectrogram scroll window (seconds), matching Rthoptera Spectral
 * Analysis: `viewDur = Math.min(duration, 5)`. Full duration only when shorter.
 */
export const DEFAULT_VIEW_DUR_SEC = 5;
/** Cap painted columns inside the visible window. */
const MAX_PAINT_FRAMES = 900;

const PLAYHEAD = "rgba(88,166,255,0.9)";
// waveform: the peak envelope, its edge, the RMS core inside, and the guides
const WAVE_PEAK = "rgba(56,139,253,0.42)";
const WAVE_EDGE = "rgba(121,176,255,0.75)";
const WAVE_RMS = "rgba(140,196,255,0.85)";
const WAVE_CENTRE = "rgba(139,148,158,0.35)";
const WAVE_GUIDE = "rgba(139,148,158,0.12)";
const WAVE_BG = "#0a0e14";
const VIEW_WINDOW = "rgba(196,163,90,0.35)";
const VIEW_WINDOW_EDGE = "rgba(224,192,119,0.85)";

// Inferno keyframes from Rthoptera main.js `_INFERNO`
const INFERNO: [number, number, number][] = [
  [0, 0, 4],
  [40, 11, 84],
  [101, 21, 110],
  [159, 42, 99],
  [212, 72, 66],
  [245, 125, 21],
  [250, 193, 39],
  [252, 255, 164],
];

function lerpCmap(t: number, stops: [number, number, number][]): [number, number, number] {
  t = Math.max(0, Math.min(1, t));
  const n = stops.length - 1;
  const pos = t * n;
  const i = Math.min(n - 1, Math.floor(pos));
  const f = pos - i;
  const a = stops[i];
  const b = stops[i + 1];
  return [
    Math.round(a[0] + (b[0] - a[0]) * f),
    Math.round(a[1] + (b[1] - a[1]) * f),
    Math.round(a[2] + (b[2] - a[2]) * f),
  ];
}

function cmapInferno(t: number): [number, number, number] {
  return lerpCmap(t, INFERNO);
}

/** Rthoptera hannWin: 0.5 - 0.5*cos */
function hannWin(n: number): Float32Array {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
  return w;
}

function fft(re: Float32Array, im: Float32Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < len / 2; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + len / 2] * wRe - im[i + j + len / 2] * wIm;
        const vIm = re[i + j + len / 2] * wIm + im[i + j + len / 2] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + len / 2] = uRe - vRe;
        im[i + j + len / 2] = uIm - vIm;
        const nextWRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nextWRe;
      }
    }
  }
}

type SpecData = {
  frames: number;
  bins: number;
  hop: number;
  fftN: number;
  logData: Float32Array;
  logMax: number;
  sampleRate: number;
  duration: number;
};

/** Mirrors Rthoptera `computeSpectrogram()`. */
function computeSpectrogram(buf: AudioBuffer): SpecData {
  const ch = buf.getChannelData(0);
  const n = ch.length;
  const fftN = FFT_N;
  const hop = HOP;
  const nFrames = Math.max(1, Math.floor((n - fftN) / hop) + 1);
  const nBins = fftN >> 1;
  const logData = new Float32Array(nFrames * nBins);
  const win = hannWin(fftN);
  const re = new Float32Array(fftN);
  const im = new Float32Array(fftN);
  let maxPow = 1e-30;

  for (let fr = 0; fr < nFrames; fr++) {
    const off = fr * hop;
    for (let i = 0; i < fftN; i++) {
      re[i] = off + i < n ? ch[off + i] * win[i] : 0;
      im[i] = 0;
    }
    fft(re, im);
    const base = fr * nBins;
    for (let b = 0; b < nBins; b++) {
      const p = re[b] * re[b] + im[b] * im[b];
      if (p > maxPow) maxPow = p;
      logData[base + b] = p;
    }
  }

  const logMax = 10 * Math.log10(maxPow + 1e-30);
  for (let i = 0; i < nFrames * nBins; i++) {
    logData[i] = 10 * Math.log10(logData[i] + 1e-30);
  }

  return {
    frames: nFrames,
    bins: nBins,
    hop,
    fftN,
    logData,
    logMax,
    sampleRate: buf.sampleRate,
    duration: buf.duration,
  };
}

function fitCanvas(el: HTMLCanvasElement, fallbackH: number) {
  const cssW = el.clientWidth || 640;
  const cssH = el.clientHeight || fallbackH;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(cssW * dpr));
  const h = Math.max(1, Math.round(cssH * dpr));
  const resized = el.width !== w || el.height !== h;
  if (resized) {
    el.width = w;
    el.height = h;
  }
  return { w, h, dpr, cssW, cssH, resized };
}

// ----- time axis (below the waveform, on the waveform's scale: the whole loaded buffer) -----
const AXIS_STEPS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];

function fmtTick(t: number, step: number): string {
  const dec = step >= 1 ? 0 : step >= 0.1 ? 1 : 2;
  if (t >= 60) {
    const m = Math.floor(t / 60);
    const sec = t - m * 60;
    return `${m}:${sec.toFixed(dec).padStart(dec ? 3 + dec : 2, "0")}`;
  }
  return `${t.toFixed(dec)} s`;
}

function drawTimeAxis(el: HTMLCanvasElement, offset: number, duration: number) {
  const { w, h, dpr } = fitCanvas(el, 20);
  const ctx = el.getContext("2d")!;
  ctx.fillStyle = WAVE_BG;
  ctx.fillRect(0, 0, w, h);
  if (!(duration > 0)) return;
  const pxPerS = w / duration;
  // a major tick every `step` s, at least ~90 css px apart
  const step = AXIS_STEPS.find((st) => st * pxPerS >= 90 * dpr) ?? AXIS_STEPS[AXIS_STEPS.length - 1];
  const minor = step / (String(step).startsWith("2") ? 4 : 5);
  ctx.strokeStyle = "rgba(139,148,158,0.55)";
  ctx.fillStyle = "rgba(170,180,190,0.95)";
  ctx.lineWidth = Math.max(1, dpr);
  ctx.font = `${Math.round(10.5 * dpr)}px Consolas, ui-monospace, monospace`;
  ctx.textBaseline = "top";
  ctx.beginPath();
  ctx.moveTo(0, 0.5);
  ctx.lineTo(w, 0.5);
  const first = Math.ceil(offset / minor - 1e-9) * minor;
  for (let t = first; t <= offset + duration + 1e-9; t += minor) {
    const x = Math.round((t - offset) * pxPerS) + 0.5;
    const isMajor = Math.abs(t / step - Math.round(t / step)) < 1e-6;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, (isMajor ? 7 : 3.5) * dpr);
    if (isMajor) {
      const lbl = fmtTick(Math.round(t / step) * step, step);
      ctx.textAlign = x < 20 * dpr ? "left" : x > w - 30 * dpr ? "right" : "center";
      ctx.fillText(lbl, x, 8 * dpr);
    }
  }
  ctx.stroke();
}

export function createSpectrogram(
  canvas: HTMLCanvasElement,
  statusEl?: HTMLElement | null,
  waveCanvas?: HTMLCanvasElement | null,
  axisCanvas?: HTMLCanvasElement | null,
): SpectrogramController {
  let timeOffset = 0;
  let axisKey = "";
  function paintAxis() {
    if (!axisCanvas) return;
    const dur = buffer?.duration ?? 0;
    const key = `${timeOffset}:${dur}:${axisCanvas.clientWidth}x${axisCanvas.clientHeight}`;
    if (key === axisKey) return;
    axisKey = key;
    drawTimeAxis(axisCanvas, timeOffset, dur);
  }
  const ctx2d = canvas.getContext("2d")!;
  const waveCtx = waveCanvas?.getContext("2d") ?? null;
  let audioCtx: AudioContext | null = null;
  let source: AudioBufferSourceNode | null = null;
  let gain: GainNode | null = null;
  let buffer: AudioBuffer | null = null;
  let spec: SpecData | null = null;
  let playing = false;
  let playOff = 0;
  let playT0 = 0;
  let playRate = 1;
  let raf = 0;
  let scrubbing = false;
  /** Resume after scrub if playback was active at pointerdown (Rthoptera seek). */
  let scrubResume = false;
  /** Cached raster of the visible spectrogram window (no playhead). */
  let raster: HTMLCanvasElement | null = null;
  /** Cached waveform overview (no playhead / view window). */
  let waveRaster: HTMLCanvasElement | null = null;
  /** Preferred window length; clamped to duration on each buffer. */
  let preferredViewDur = DEFAULT_VIEW_DUR_SEC;
  let viewStart = 0;
  let viewDur = DEFAULT_VIEW_DUR_SEC;
  /** Invalidate raster when the scrolled window changes. */
  let rasterViewKey = "";

  function setStatus(msg: string) {
    if (statusEl) statusEl.textContent = msg;
  }

  function ensureGraph() {
    if (audioCtx) return;
    audioCtx = new AudioContext();
    gain = audioCtx.createGain();
    gain.gain.value = 1;
    gain.connect(audioCtx.destination);
  }

  function currentPos(): number {
    if (!buffer) return 0;
    if (!playing || !audioCtx) return playOff;
    return Math.min(
      buffer.duration,
      playOff + (audioCtx.currentTime - playT0) * playRate,
    );
  }

  function clampView() {
    const dur = buffer?.duration ?? 0;
    if (dur <= 0) {
      viewStart = 0;
      viewDur = preferredViewDur;
      return;
    }
    viewDur = Math.min(preferredViewDur, dur);
    viewStart = Math.max(0, Math.min(viewStart, Math.max(0, dur - viewDur)));
  }

  /** Recentre window on playhead when seek lands outside (Rthoptera seekTo). */
  function ensurePlayheadVisible(pos: number, forceCenter = false) {
    if (!buffer) return;
    clampView();
    const dur = buffer.duration;
    if (viewDur >= dur - 1e-6) {
      viewStart = 0;
      return;
    }
    const outside = pos < viewStart || pos > viewStart + viewDur;
    if (forceCenter || outside) {
      viewStart = Math.max(0, Math.min(pos - viewDur / 2, dur - viewDur));
    }
  }

  /**
   * Follow playhead during playback — Rthoptera animPH:
   * when past 88% of the window, scroll so playhead sits at 12%.
   */
  function followPlayhead(pos: number) {
    if (!buffer) return;
    clampView();
    const dur = buffer.duration;
    if (viewDur >= dur - 1e-6) {
      viewStart = 0;
      return;
    }
    if (pos > viewStart + viewDur * 0.88) {
      viewStart = Math.max(0, Math.min(pos - viewDur * 0.12, dur - viewDur));
    } else if (pos < viewStart) {
      viewStart = Math.max(0, Math.min(pos - viewDur * 0.12, dur - viewDur));
    }
  }

  function sizeSpec() {
    const s = fitCanvas(canvas, 180);
    if (s.resized) raster = null;
    return s;
  }

  function sizeWave() {
    if (!waveCanvas) return null;
    const s = fitCanvas(waveCanvas, 48);
    if (s.resized) waveRaster = null;
    return s;
  }

  /**
   * Paint only frames inside [viewStart, viewStart+viewDur] — Rthoptera renderSpec.
   */
  function buildRaster() {
    if (!spec) return;
    const { w, h } = sizeSpec();
    const off = document.createElement("canvas");
    off.width = w;
    off.height = h;
    const ctx = off.getContext("2d")!;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, w, h);

    const { frames, bins, hop, logData, logMax, sampleRate } = spec;
    const dBfloor = logMax - SPEC_CONTRAST_DB;
    const contrast = SPEC_CONTRAST_DB;
    const bLo = 0;
    const bHi = bins - 1;
    const bRange = bHi - bLo;

    const sf = Math.max(0, Math.floor((viewStart * sampleRate) / hop));
    const ef = Math.min(
      frames - 1,
      Math.ceil(((viewStart + viewDur) * sampleRate) / hop),
    );
    const framesVis = Math.max(1, ef - sf + 1);
    const step = Math.max(1, Math.ceil(framesVis / MAX_PAINT_FRAMES));
    const img = ctx.createImageData(w, h);

    for (let x = 0; x < w; x++) {
      const fr = Math.min(frames - 1, sf + Math.round((x / w) * (framesVis - 1)));
      const frStepped = sf + Math.round((fr - sf) / step) * step;
      const useFr = Math.min(frames - 1, Math.max(0, frStepped));
      const base = useFr * bins;
      for (let y = 0; y < h; y++) {
        const b = Math.round(bLo + (1 - y / h) * bRange);
        if (b < 0 || b >= bins) continue;
        const dB = logData[base + b];
        const t = Math.max(0, Math.min(1, (dB - dBfloor) / contrast));
        const [r, g, bl] = cmapInferno(t);
        const ii = (y * w + x) * 4;
        img.data[ii] = r;
        img.data[ii + 1] = g;
        img.data[ii + 2] = bl;
        img.data[ii + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    const nyq = sampleRate / 2;
    // fixed size (not scaled with the width: the canvas can be the whole window wide)
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    ctx.font = `${Math.round(10.5 * dpr)}px Consolas, ui-monospace, monospace`;
    ctx.fillStyle = "rgba(139,148,158,0.95)";
    ctx.textAlign = "right";
    for (const frac of [0, 0.25, 0.5, 0.75, 1]) {
      const f = frac * nyq;
      const y = h * (1 - frac);
      ctx.strokeStyle = "rgba(139,148,158,0.35)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(w - 28, y);
      ctx.lineTo(w, y);
      ctx.stroke();
      const lbl =
        f >= 1000
          ? `${(f / 1000).toFixed(f % 1000 === 0 ? 0 : 1)}k`
          : `${Math.round(f)}`;
      // top and bottom labels kept inside the canvas
      ctx.fillText(lbl, w - 4, Math.max(11 * dpr, Math.min(h - 3 * dpr, y + 4 * dpr)));
    }

    raster = off;
    rasterViewKey = `${viewStart.toFixed(3)}:${viewDur.toFixed(3)}:${w}x${h}`;
  }

  /**
   * The waveform overview, drawn as audio editors draw it: per pixel column the min/max of the
   * samples (the peak envelope, one filled shape, so no strokes pile up) and, inside it, the RMS
   * (where the energy is). Scaled to the true peak of the loaded audio, with a small margin.
   */
  function buildWaveRaster() {
    if (!buffer || !waveCanvas || !waveCtx) return;
    const sized = sizeWave();
    if (!sized) return;
    const { w, h, dpr } = sized;
    const off = document.createElement("canvas");
    off.width = w;
    off.height = h;
    const ctx = off.getContext("2d")!;
    ctx.fillStyle = WAVE_BG;
    ctx.fillRect(0, 0, w, h);

    // one pass: min, max and RMS of every column, and the true peak
    const ch = buffer.getChannelData(0);
    const n = ch.length;
    const mins = new Float32Array(w);
    const maxs = new Float32Array(w);
    const rms = new Float32Array(w);
    let peak = 1e-9;
    for (let x = 0; x < w; x++) {
      const s = Math.floor((x * n) / w);
      const e = Math.max(s + 1, Math.min(n, Math.floor(((x + 1) * n) / w)));
      let mn = Infinity;
      let mx = -Infinity;
      let sq = 0;
      for (let i = s; i < e; i++) {
        const v = ch[i];
        if (v < mn) mn = v;
        if (v > mx) mx = v;
        sq += v * v;
      }
      if (mn === Infinity) mn = mx = 0;
      mins[x] = mn;
      maxs[x] = mx;
      rms[x] = Math.sqrt(sq / (e - s));
      peak = Math.max(peak, -mn, mx);
    }

    const mid = Math.round(h / 2) + 0.5;
    const amp = h / 2 - Math.max(2, Math.round(h * 0.06)); // headroom above and below
    const y = (v: number) => mid - (v / peak) * amp;
    const line = Math.max(1, Math.round(dpr));

    // guides: the centre line and ±50 % of the peak
    ctx.fillStyle = WAVE_GUIDE;
    for (const g of [-0.5, 0.5]) ctx.fillRect(0, Math.round(y(g * peak)), w, line);
    ctx.fillStyle = WAVE_CENTRE;
    ctx.fillRect(0, Math.floor(mid), w, line);

    // a shape between two traces: `top` left to right, then `bottom` back
    const band = (top: (x: number) => number, bottom: (x: number) => number) => {
      ctx.beginPath();
      ctx.moveTo(0, top(0));
      for (let x = 1; x < w; x++) ctx.lineTo(x + 0.5, top(x));
      for (let x = w - 1; x >= 0; x--) ctx.lineTo(x + 0.5, bottom(x));
      ctx.closePath();
    };
    band((x) => y(maxs[x]), (x) => y(mins[x]));
    ctx.fillStyle = WAVE_PEAK;
    ctx.fill();
    ctx.lineWidth = line;
    ctx.lineJoin = "round";
    ctx.strokeStyle = WAVE_EDGE;
    ctx.stroke();
    band((x) => Math.max(y(Math.min(rms[x], maxs[x])), y(maxs[x])), (x) => Math.min(y(-Math.min(rms[x], -mins[x])), y(mins[x])));
    ctx.fillStyle = WAVE_RMS;
    ctx.fill();

    waveRaster = off;
  }

  function drawPlayheadSpec(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    pos: number,
  ) {
    if (viewDur <= 0) return;
    const px = ((pos - viewStart) / viewDur) * w;
    if (px < -2 || px > w + 2) return;
    ctx.strokeStyle = PLAYHEAD;
    ctx.lineWidth = Math.max(2, w / 320);
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();
  }

  function drawPlayheadWave(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    pos: number,
    duration: number,
  ) {
    const px = (pos / duration) * w;
    ctx.strokeStyle = PLAYHEAD;
    ctx.lineWidth = Math.max(2, w / 320);
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();
  }

  function drawViewWindow(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    duration: number,
  ) {
    if (duration <= 0 || viewDur >= duration - 1e-6) return;
    const x0 = (viewStart / duration) * w;
    const xw = Math.max(2, (viewDur / duration) * w);
    ctx.fillStyle = VIEW_WINDOW;
    ctx.fillRect(x0, 0, xw, h);
    ctx.strokeStyle = VIEW_WINDOW_EDGE;
    ctx.lineWidth = Math.max(1, w / 400);
    ctx.strokeRect(x0 + 0.5, 0.5, xw - 1, h - 1);
  }

  function paint(withPlayhead: boolean) {
    paintAxis();
    clampView();
    const { w, h } = sizeSpec();
    const key = `${viewStart.toFixed(3)}:${viewDur.toFixed(3)}:${w}x${h}`;
    if (!raster || rasterViewKey !== key) buildRaster();
    ctx2d.fillStyle = "#000";
    ctx2d.fillRect(0, 0, w, h);
    if (raster) ctx2d.drawImage(raster, 0, 0);

    const dur = buffer?.duration ?? 0;
    const pos = withPlayhead && dur > 0 ? currentPos() : 0;
    if (withPlayhead && dur > 0) drawPlayheadSpec(ctx2d, w, h, pos);

    if (waveCanvas && waveCtx) {
      const ws = sizeWave();
      if (ws) {
        if (!waveRaster && buffer) buildWaveRaster();
        waveCtx.fillStyle = WAVE_BG;
        waveCtx.fillRect(0, 0, ws.w, ws.h);
        if (waveRaster) waveCtx.drawImage(waveRaster, 0, 0);
        if (dur > 0) drawViewWindow(waveCtx, ws.w, ws.h, dur);
        if (withPlayhead && dur > 0) drawPlayheadWave(waveCtx, ws.w, ws.h, pos, dur);
      }
    }
  }

  function anim() {
    if (playing && !scrubbing) {
      followPlayhead(currentPos());
    }
    paint(true);
    if (playing && !scrubbing) raf = requestAnimationFrame(anim);
  }

  function stopSource() {
    if (source) {
      try {
        source.stop();
      } catch {
        /* already stopped */
      }
      source.disconnect();
      source = null;
    }
    playing = false;
    cancelAnimationFrame(raf);
  }

  function restartFromCurrent() {
    if (!playing) return;
    const pos = currentPos();
    stopSource();
    playOff = pos;
    void startFromOffset();
  }

  async function startFromOffset() {
    if (!buffer) return;
    ensureGraph();
    if (!audioCtx || !gain) return;
    if (audioCtx.state === "suspended") await audioCtx.resume();

    stopSource();
    source = audioCtx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = playRate;
    source.connect(gain);
    const offset = Math.min(playOff, Math.max(0, buffer.duration - 0.02));
    playOff = offset;
    playT0 = audioCtx.currentTime;
    ensurePlayheadVisible(playOff);
    const node = source;
    node.onended = () => {
      if (source !== node || !playing) return;
      const pos = playOff + (audioCtx!.currentTime - playT0) * playRate;
      const nearEnd = pos >= buffer!.duration - 0.05 * Math.max(1, playRate);
      if (nearEnd) {
        playing = false;
        playOff = 0;
        viewStart = 0;
        setStatus(tr("Ended"));
        cancelAnimationFrame(raf);
        paint(true);
      } else {
        playOff = Math.max(0, Math.min(buffer!.duration, pos));
        void startFromOffset();
      }
    };
    node.start(0, offset);
    playing = true;
    setStatus(
      `${tr("Playing")} · ${playRate}× · ${playOff.toFixed(2)}s · ${tr("view")} ${viewDur.toFixed(1)}s`,
    );
    raf = requestAnimationFrame(anim);
  }

  /**
   * Mirrors Rthoptera `seekTo(t)`: pause first, set position, resume.
   * Spectrogram seek maps within the visible window; waveform uses absolute time.
   */
  function seekTo(t: number, opts?: { scrubbing?: boolean }) {
    if (!buffer) return;
    const inScrub = opts?.scrubbing === true;
    if (!inScrub) {
      const wasPlaying = playing;
      if (wasPlaying) {
        playOff = currentPos();
        stopSource();
      }
      playOff = Math.max(0, Math.min(buffer.duration, t));
      ensurePlayheadVisible(playOff);
      paint(true);
      setStatus(
        wasPlaying
          ? `${tr("Playing")} · ${playRate}× · ${playOff.toFixed(2)}s · ${tr("view")} ${viewDur.toFixed(1)}s`
          : `${playOff.toFixed(2)}s / ${buffer.duration.toFixed(1)}s · ${tr("view")} ${viewDur.toFixed(1)}s`,
      );
      if (wasPlaying) void startFromOffset();
      return;
    }
    playOff = Math.max(0, Math.min(buffer.duration, t));
    ensurePlayheadVisible(playOff);
    paint(true);
    setStatus(
      `${playOff.toFixed(2)}s / ${buffer.duration.toFixed(1)}s · ${tr("view")} ${viewDur.toFixed(1)}s`,
    );
  }

  /** Absolute time from full-file waveform click. */
  function timeFromWave(el: HTMLCanvasElement, clientX: number): number {
    if (!buffer) return 0;
    const rect = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    return x * buffer.duration;
  }

  /** Absolute time from zoomed spectrogram click (maps through view window). */
  function timeFromSpec(el: HTMLCanvasElement, clientX: number): number {
    if (!buffer) return 0;
    const rect = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    return viewStart + x * viewDur;
  }

  function bindSeek(
    el: HTMLCanvasElement,
    timeFromPointer: (el: HTMLCanvasElement, clientX: number) => number,
  ) {
    el.style.cursor = "crosshair";
    const onDown = (e: PointerEvent) => {
      if (!buffer) return;
      e.preventDefault();
      scrubResume = playing;
      if (playing) {
        playOff = currentPos();
        stopSource();
      }
      scrubbing = true;
      el.setPointerCapture(e.pointerId);
      seekTo(timeFromPointer(el, e.clientX), { scrubbing: true });
    };
    const onMove = (e: PointerEvent) => {
      if (!scrubbing || !buffer) return;
      seekTo(timeFromPointer(el, e.clientX), { scrubbing: true });
    };
    const onUp = (e: PointerEvent) => {
      if (!scrubbing) return;
      scrubbing = false;
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      if (scrubResume) {
        scrubResume = false;
        void startFromOffset();
      } else {
        paint(true);
      }
    };
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
  }

  bindSeek(canvas, timeFromSpec);
  if (waveCanvas) bindSeek(waveCanvas, timeFromWave);

  return {
    setBuffer(buf: AudioBuffer) {
      stopSource();
      buffer = buf;
      playOff = 0;
      viewStart = 0;
      preferredViewDur = Math.max(0.5, preferredViewDur);
      clampView();
      raster = null;
      waveRaster = null;
      spec = computeSpectrogram(buf);
      setStatus(
        `${buf.duration.toFixed(1)}s · ${buf.sampleRate} Hz · FFT ${spec.fftN} · hop ${spec.hop} · Inferno ${SPEC_CONTRAST_DB} dB · ${tr("view")} ${viewDur.toFixed(1)}s`,
      );
      paint(true);
    },

    async play() {
      if (!buffer) {
        setStatus(tr("No audio"));
        return;
      }
      if (playOff >= buffer.duration - 0.02) {
        playOff = 0;
        viewStart = 0;
      }
      await startFromOffset();
    },

    pause() {
      if (!playing || !audioCtx) return;
      playOff = currentPos();
      stopSource();
      paint(true);
      setStatus(`${tr("Paused")} · ${playRate}× · ${playOff.toFixed(2)}s · ${tr("view")} ${viewDur.toFixed(1)}s`);
    },

    stop() {
      playOff = 0;
      viewStart = 0;
      stopSource();
      paint(true);
      setStatus(buffer ? tr("Stopped") : tr("No audio"));
    },

    seekTo,

    isPlaying: () => playing,

    setPlaybackRate(rate: number) {
      const r = Math.min(4, Math.max(0.05, rate));
      if (Math.abs(r - playRate) < 1e-6) return;
      playRate = r;
      if (playing) restartFromCurrent();
      else {
        paint(true);
        setStatus(
          buffer
            ? `${playOff.toFixed(2)}s / ${buffer.duration.toFixed(1)}s · ${playRate}× · ${tr("view")} ${viewDur.toFixed(1)}s`
            : tr("No audio"),
        );
      }
    },

    getPlaybackRate: () => playRate,

    getPosition: () => currentPos(),

    setViewDuration(seconds: number) {
      preferredViewDur = Math.max(0.5, Math.min(120, seconds));
      clampView();
      ensurePlayheadVisible(currentPos());
      raster = null;
      paint(true);
      if (buffer) {
        setStatus(
          `${playOff.toFixed(2)}s / ${buffer.duration.toFixed(1)}s · ${tr("view")} ${viewDur.toFixed(1)}s`,
        );
      }
    },

    getViewDuration: () => viewDur,
    getViewStart: () => viewStart,

    redraw() {
      raster = null;
      waveRaster = null;
      axisKey = "";
      paint(playing);
    },

    setTimeOffset(seconds: number) {
      timeOffset = Math.max(0, seconds);
      axisKey = "";
      paintAxis();
    },

    dispose() {
      stopSource();
      void audioCtx?.close();
      audioCtx = null;
      gain = null;
      raster = null;
      waveRaster = null;
      spec = null;
    },
  };
}

export async function decodeAudioBase64(
  b64: string,
  mimeHint = "audio/wav",
): Promise<AudioBuffer> {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  // A plain PCM WAV (the excerpts the native side writes) is read here at its own sample rate:
  // decodeAudioData resamples to the audio device's rate (often 48 kHz), which would cut a
  // 384 kHz bat recording off at 24 kHz.
  const own = mimeHint === "audio/wav" ? pcmWavToBuffer(bytes) : null;
  if (own) return own;
  const blob = new Blob([bytes], { type: mimeHint });
  const arr = await blob.arrayBuffer();
  // otherwise decode at the file's own rate when it can be read from the header
  const rate = mimeHint === "audio/wav" ? wavRate(bytes) : 0;
  if (rate) {
    try {
      const ctx = new AudioContext({ sampleRate: rate });
      try {
        return await ctx.decodeAudioData(arr.slice(0));
      } finally {
        void ctx.close();
      }
    } catch {
      /* this engine cannot run at that rate: the default below */
    }
  }
  const ctx = new AudioContext();
  try {
    return await ctx.decodeAudioData(arr.slice(0));
  } finally {
    void ctx.close();
  }
}

// the chunks of a RIFF/WAVE file: fmt (format code, channels, rate, bits) and the data span
function wavChunks(b: Uint8Array) {
  if (b.length < 12) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const id = (o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  if (id(0) !== "RIFF" || id(8) !== "WAVE") return null;
  let fmt: { format: number; channels: number; rate: number; bits: number } | null = null;
  let pos = 12;
  while (pos + 8 <= b.length) {
    const size = dv.getUint32(pos + 4, true);
    if (id(pos) === "fmt " && size >= 16) {
      fmt = { format: dv.getUint16(pos + 8, true), channels: dv.getUint16(pos + 10, true), rate: dv.getUint32(pos + 12, true), bits: dv.getUint16(pos + 22, true) };
    } else if (id(pos) === "data" && fmt) {
      return { fmt, dv, start: pos + 8, len: Math.min(size, b.length - pos - 8) };
    }
    pos += 8 + size + (size & 1);
  }
  return null;
}

function wavRate(b: Uint8Array): number {
  return wavChunks(b)?.fmt.rate ?? 0;
}

/** 16-bit PCM WAV -> AudioBuffer at the file's own rate; null when it is another format or the
 * engine refuses the rate (the AudioBuffer range is 3–768 kHz in Chromium, less in some). */
export function pcmWavToBuffer(b: Uint8Array): AudioBuffer | null {
  const c = wavChunks(b);
  if (!c || c.fmt.format !== 1 || c.fmt.bits !== 16 || !c.fmt.channels || !c.fmt.rate) return null;
  const nch = c.fmt.channels;
  const frames = Math.floor(c.len / (2 * nch));
  if (!frames) return null;
  let buf: AudioBuffer;
  try {
    buf = new AudioBuffer({ length: frames, numberOfChannels: nch, sampleRate: c.fmt.rate });
  } catch {
    return null;
  }
  for (let ch = 0; ch < nch; ch++) {
    const out = buf.getChannelData(ch);
    for (let i = 0, o = c.start + ch * 2; i < frames; i++, o += 2 * nch) out[i] = c.dv.getInt16(o, true) / 32768;
  }
  return buf;
}

export function mimeForExt(ext: string): string {
  const e = ext.toLowerCase();
  if (e === "mp3") return "audio/mpeg";
  if (e === "flac") return "audio/flac";
  if (e === "m4a") return "audio/mp4";
  return "audio/wav";
}
