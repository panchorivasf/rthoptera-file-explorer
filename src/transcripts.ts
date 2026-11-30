// Transcripts of a record's speech, kept in its field_record block:
//   voice_note_text   the record's voice note, as text
//   spoken_notes      speech found in the recording itself: [{ start_s, end_s, text, lang }]
//   transcription     { model, transcribed_utc }
// They stay editable here; on export they are added to the notes (one line each), so Rthoptera
// Desk shows them in its Field notes column.

import type { FieldRecord } from './types';

export type SpokenNote = { start_s: number; end_s: number; text: string; lang: string | null };

const fr = (r: FieldRecord) => {
  const j = r.raw || (r.raw = {});
  return (j.field_record = j.field_record || {});
};

const stamp = (r: FieldRecord, model: string, nowIso: string) => {
  fr(r).transcription = { model, transcribed_utc: nowIso };
};

export function voiceNoteText(r: FieldRecord): string {
  const v = fr(r).voice_note_text;
  return typeof v === 'string' ? v : '';
}

export function spokenNotes(r: FieldRecord): SpokenNote[] {
  const v = fr(r).spoken_notes;
  return Array.isArray(v) ? v : [];
}

export function setVoiceNoteText(r: FieldRecord, text: string, model?: string, nowIso?: string) {
  const t = text.trim();
  if (t) fr(r).voice_note_text = t;
  else delete fr(r).voice_note_text;
  if (model && nowIso) stamp(r, model, nowIso);
}

export function setSpokenNotes(r: FieldRecord, notes: SpokenNote[], model?: string, nowIso?: string) {
  const keep = notes.filter((n) => n.text.trim()).map((n) => ({ ...n, text: n.text.trim() }));
  if (keep.length) fr(r).spoken_notes = keep;
  else delete fr(r).spoken_notes;
  if (model && nowIso) stamp(r, model, nowIso);
}

/** "0:03", "12:40", "1:02:05" */
export function clock(s: number): string {
  const t = Math.max(0, Math.round(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const ss = t % 60;
  const p = (n: number) => (n < 10 ? '0' : '') + n;
  return h ? h + ':' + p(m) + ':' + p(ss) : m + ':' + p(ss);
}

/** The notes lines the transcripts add on export (English: data reads the same in every language). */
export function transcriptLines(fieldRecord: any): string[] {
  const out: string[] = [];
  const v = fieldRecord && fieldRecord.voice_note_text;
  if (typeof v === 'string' && v.trim()) out.push('Voice note: ' + v.trim());
  const sp = fieldRecord && Array.isArray(fieldRecord.spoken_notes) ? fieldRecord.spoken_notes : [];
  for (const n of sp) if (n && typeof n.text === 'string' && n.text.trim()) out.push('Spoken at ' + clock(n.start_s) + ': ' + n.text.trim());
  return out;
}

/** The notes with the transcripts added (a line already there is not added twice). */
export function notesWithTranscripts(notes: string, fieldRecord: any): string {
  const have = notes || '';
  const add = transcriptLines(fieldRecord).filter((l) => !have.includes(l));
  return [have, ...add].filter(Boolean).join('\n');
}
