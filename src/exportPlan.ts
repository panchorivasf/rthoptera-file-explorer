// What "Export for Rthoptera Desk" writes: one folder per record, in the layout Rthoptera
// Field itself uses —  <name>/<name>.json, <name>.wav, <name>.jpg, <name>_note.<ext>  —
// so Rthoptera Desk reads phone recordings and external-recorder takes the same way.
// The JSON is the record's own, with the new file names and an "ingest" note of where
// everything came from. Originals are never changed; the time-zone fix goes into the copy.

import { issueEnglish } from './pairing';
import { notesWithTranscripts } from './transcripts';
import type { ByteSpan, Pair } from './types';

export const TOOL = 'Rthoptera File Explorer';
export const VERSION = '0.5.2';

// range: only those bytes of src (an Echo Meter voice note inside the WAV)
export type ExportFile = { src: string; dstName: string; shiftSecs: number | null; range?: ByteSpan };
export type ExportItem = { name: string; jsonText: string; files: ExportFile[] };

export type ExportOptions = {
  includeWithoutAudio: boolean; // records with no WAV (metadata only)
  fixTimeZone: boolean; // correct the WAV copies' recording time when the recorder's zone was off
  includeWithoutSpecies?: boolean; // records with no species ID (default: yes)
  includeWithoutPosition?: boolean; // records with no coordinates (default: yes)
};

export const hasSpecies = (p: Pair) => !!p.record.species.trim();
export const hasPosition = (p: Pair) => p.record.lat !== null && p.record.lon !== null;

/** The records the options let through (the same choice planExport makes). */
export function exportable(pairs: Pair[], opt: ExportOptions): Pair[] {
  return pairs.filter(
    (p) =>
      (p.wav || opt.includeWithoutAudio) &&
      (opt.includeWithoutSpecies !== false || hasSpecies(p)) &&
      (opt.includeWithoutPosition !== false || hasPosition(p)),
  );
}

const join = (dir: string, name: string) => dir.replace(/[\\/]+$/, '') + (dir.includes('\\') ? '\\' : '/') + name;
const ext = (n: string) => (/\.[^.]+$/.exec(n)?.[0] ?? '').toLowerCase();

// WAV format code (WAVE_FORMAT_EXTENSIBLE already resolved by the reader) → a plain name
export function sampleFormat(code: number): string | null {
  if (code === 1) return 'pcm';
  if (code === 3) return 'float';
  return code ? 'format ' + code : null;
}

export function planExport(pairs: Pair[], names: Map<string, string>, opt: ExportOptions, nowIso: string): ExportItem[] {
  const items: ExportItem[] = [];
  for (const p of exportable(pairs, opt)) {
    const r = p.record;
    const name = names.get(r.id)!;
    const files: ExportFile[] = [];
    const j = JSON.parse(JSON.stringify(r.raw));
    const fr = (j.field_record = j.field_record || {});

    const shift = opt.fixTimeZone && p.wav && p.tzShiftH ? -p.tzShiftH * 3600 : null;
    if (p.wav) {
      files.push({ src: p.wav.path, dstName: name + '.wav', shiftSecs: shift });
      fr.sound_file = name + '.wav';
      if (p.how !== 'phone' && !fr.recorder_file) fr.recorder_file = p.wav.name;
    } else {
      fr.sound_file = null;
    }
    if (r.satelliteImage) {
      files.push({ src: join(r.dir, r.satelliteImage), dstName: name + ext(r.satelliteImage), shiftSecs: null });
      fr.satellite_image = name + ext(r.satelliteImage);
    }
    if (r.voiceNote) {
      files.push({ src: join(r.dir, r.voiceNote), dstName: name + '_note' + ext(r.voiceNote), shiftSecs: null });
      fr.voice_note = name + '_note' + ext(r.voiceNote);
    } else if (p.wav?.embeddedNote) {
      // an Echo Meter voice note, kept inside its WAV: written out as the record's voice note
      files.push({ src: p.wav.path, dstName: name + '_note.wav', shiftSecs: null, range: p.wav.embeddedNote });
      fr.voice_note = name + '_note.wav';
    }
    if (p.wav) {
      fr.sound_sample_rate_hz = fr.sound_sample_rate_hz ?? p.wav.sampleRate;
      fr.sound_duration_s = fr.sound_duration_s ?? Math.round(p.wav.durationS * 100) / 100;
      // the format as the WAV header states it (the file is the truth, not the record)
      fr.sound_bit_depth = p.wav.bits || null;
      fr.sound_sample_format = sampleFormat(p.wav.format);
      fr.sound_channels = p.wav.channels || null;
    }
    // transcribed speech (voice note, speech in the recording) goes into the notes, one line each
    const notes = notesWithTranscripts(typeof fr.notes === 'string' ? fr.notes : '', fr);
    if (notes) fr.notes = notes;
    fr.ingest = {
      tool: TOOL,
      version: VERSION,
      exported_utc: nowIso,
      record_name_before: r.name,
      source_wav: p.wav?.path ?? null,
      pairing: p.how, // phone | name | time | own (GUANO) | none
      wav_minus_record_s: p.deltaS === null ? null : Math.round(p.deltaS * 10) / 10,
      recorder_time_zone_off_h: p.tzShiftH || 0,
      wav_time_corrected_h: shift ? shift / 3600 : 0, // how far the copy's recording time was moved
      issues: p.issues.map(issueEnglish), // always English: data reads the same in every language
    };
    items.push({ name, jsonText: JSON.stringify(j, null, 2), files });
  }
  return items;
}
