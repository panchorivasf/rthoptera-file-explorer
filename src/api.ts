// Calls into the native side (src-tauri/src/lib.rs). In a browser with ?demo, the same calls are
// answered from the sample session prepared in public/demo (scripts/make-demo.mjs) — used for the
// manual's screenshots and to try the interface without the desktop app. Nothing is written.
import { invoke } from '@tauri-apps/api/core';
import type { ExportItem } from './exportPlan';
import type { ScanResult } from './types';

export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export const isDemo = (): boolean => !isTauri() && new URLSearchParams(location.search).has('demo');

const bytesToB64 = (b: ArrayBuffer) => {
  const u = new Uint8Array(b);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
};
const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p;

export const pickFolder = async (title: string, defaultPath?: string | null) => {
  if (isDemo()) return /recorder|audio|grabadora|registratore|gravador/i.test(title) ? 'demo:card' : /destination|destino|destinazione/i.test(title) ? 'D:\\Trip\\for_desk' : 'demo:field';
  return invoke<string | null>('pick_folder', { title, defaultPath: defaultPath ?? null });
};

export const scanFolder = async (path: string) => {
  if (isDemo()) return (await fetch('/demo/scan-' + path.slice(5) + '.json')).json() as Promise<ScanResult>;
  return invoke<ScanResult>('scan_folder', { path });
};

export const extractZips = (zips: string[]) => (isDemo() ? Promise.resolve([] as string[]) : invoke<string[]>('extract_zips', { zips }));

export type Excerpt = { b64: string; startS: number; durS: number; fileDurS: number };
export const wavExcerpt = async (path: string, startS: number, durS: number, channel: number) => {
  if (isDemo()) {
    // the sample files are short: the whole file, decoded by the browser (channel 1)
    const buf = await (await fetch('/demo/card/' + fileName(path))).arrayBuffer();
    const ctx = new OfflineAudioContext(1, 1, 48000);
    const d = (await ctx.decodeAudioData(buf.slice(0))).duration;
    void startS;
    void durS;
    void channel;
    return { b64: bytesToB64(buf), startS: 0, durS: d, fileDurS: d } as Excerpt;
  }
  return invoke<Excerpt>('wav_excerpt', { path, startS, durS, channel });
};

export const readFileBase64 = (path: string) => (isDemo() ? Promise.reject(new Error('demo')) : invoke<string>('read_file_base64', { path }));
// 16 kHz mono 16-bit PCM (base64, no header) of part of a WAV, for finding and transcribing speech
export const speechExcerpt = (path: string, startS: number, durS: number, channel: number) =>
  isDemo() ? Promise.reject(new Error('demo')) : invoke<Excerpt>('speech_excerpt', { path, startS, durS, channel });
// part of a file: an Echo Meter voice note inside its WAV
export const readRangeBase64 = (path: string, offset: number, len: number) =>
  isDemo() ? Promise.reject(new Error('demo')) : invoke<string>('read_range_base64', { path, offset, len });

export type ExportResult = { name: string; ok: boolean; message: string };
export const exportRecords = (outDir: string, items: ExportItem[]) =>
  isDemo()
    ? Promise.resolve(items.map((i) => ({ name: i.name, ok: true, message: i.files.some((f) => f.shiftSecs) ? 'exported; WAV time corrected' : 'exported' })))
    : invoke<ExportResult[]>('export_records', { outDir, items });
