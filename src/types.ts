// Shapes shared with the native side (src-tauri/src/lib.rs, wav.rs) and between modules.

export type Bext = {
  description: string;
  originator: string;
  originatorReference: string;
  originationDate: string;
  originationTime: string;
  timeReference: number;
};

export type ByteSpan = { offset: number; len: number };

export type Ixml = {
  project: string | null;
  scene: string | null;
  take: string | null;
  tape: string | null;
  note: string | null;
  fileUid: string | null;
  trackNames: string[];
};

export type WavInfo = {
  path: string;
  name: string;
  size: number;
  modifiedMs: number | null;
  format: number;
  channels: number;
  sampleRate: number;
  bits: number;
  durationS: number;
  bext: Bext | null;
  ixml: Ixml | null;
  guano: string | null; // GUANO text (bat detectors), parsed in guano.ts
  embeddedNote?: ByteSpan | null; // an Echo Meter voice note: a WAV inside this file (wamd chunk)
  error: string | null;
};

export type RecordFile = { jsonPath: string; dir: string; text: string; siblings: string[] };

export type ScanResult = { root: string; records: RecordFile[]; wavs: WavInfo[]; zips: string[] };

/** One Rthoptera Field record, as read from its JSON. */
export type FieldRecord = {
  id: string; // the JSON's path
  dir: string;
  jsonPath: string;
  name: string; // the record's name (JSON file name without .json)
  raw: any; // the parsed JSON, kept whole for the export
  mode: string | null; // 'phone' | 'metadata_only'
  country: string;
  countryIso3: string | null;
  locality: string;
  date: string;
  time: string;
  lat: number | null;
  lon: number | null;
  elevationM: number | null;
  tempC: number | null; // air temperature at the site (typed, or from a Bluetooth sensor)
  species: string;
  specimenId: string;
  order: string; // taxonomy (specimen.order / .family), from GBIF (taxonomy.ts)
  family: string;
  recorder: string;
  microphone: string;
  notes: string;
  /** start of the recording, local wall-clock time as written by Field (no offset applied) */
  startLocal: string | null;
  /** the same wall-clock time as a number (ms, read as if it were UTC) to compare with a WAV's */
  startNaiveMs: number | null;
  startUtcMs: number | null;
  endUtcMs: number | null;
  tzOffsetMin: number | null;
  recorderFile: string | null; // the external recorder's file name (Logger / Control mode)
  soundFile: string | null; // a WAV recorded by the phone itself, in the record's folder
  satelliteImage: string | null;
  voiceNote: string | null;
  siblings: string[];
};

// own: a WAV with no Field record, its record made from its own GUANO metadata
export type PairHow = 'phone' | 'name' | 'time' | 'own' | 'none';

export type Pair = {
  record: FieldRecord;
  wav: WavInfo | null;
  how: PairHow;
  /** WAV recording time minus the record's start, both local wall-clock (s); null if unknown */
  deltaS: number | null;
  /** whole hours between the two clocks: a time-zone mismatch on the recorder (0 = none) */
  tzShiftH: number;
  /** what is left after the whole hours (s), e.g. a clock a few seconds off */
  residualS: number | null;
  issues: import('./pairing').Issue[];
};
