# Rthoptera File Explorer

**From the field to the analysis.** Rthoptera File Explorer brings together the metadata
recorded with [Rthoptera Field](https://github.com/panchorivasf/rthoptera-field) on the phone
and the audio files of an external recorder (e.g. a Sound Devices MixPre), pairs them, checks
them on a map and as spectrograms, and exports them — named the way you choose — ready for
[Rthoptera Desk](https://github.com/panchorivasf/Rthoptera-Desk).

![The main window](docs/manual/shots/main_en.png)

| Step | Tool | Result |
|---|---|---|
| Record the sound | External recorder (e.g. MixPre) | WAV files on the card |
| Record each take's metadata | Rthoptera Field → External recorder (Logger / Control) | one record per take, with the recorder's file name |
| **Pair, check, name, correct** | **Rthoptera File Explorer** | **one folder per record: metadata + audio** |
| Analyse | Rthoptera Desk | measurements, figures, reports |

## Features

- **Opens** folders of Rthoptera Field records — record folders, or the `.zip` files Field
  shares (unpacked on request) — and folders of recorder audio (e.g. a copy of the card).
- **Pairs** every record with its WAV: the phone's own recording; the recorder's file name
  saved by Field, checked against the time (recorder counters repeat); or the time alone.
- **Map** of the records (map / satellite), coloured by state: paired, to be checked, no audio.
- **Spectrogram** at the recording's own sample rate (a 384 kHz bat recording up to 192 kHz), waveform and time axis of each recording; channel choice (multitrack files,
  with the recorder's track names), zoom, playback speed.
- **Checks**: a recorder set to the wrong **time zone** (the WAV and the record differ by whole
  hours), drifting clocks, missing audio, WAVs with no record.
- **Completes missing data**: records saved without signal get the place name (country, 3-letter
  code, locality), the elevation and the weather at their own date and hour, looked up from their
  coordinates (OpenStreetMap, Open-Meteo; needs internet). Only empty fields are filled, each value's
  source is noted in the exported JSON (`field_record.completed_online`), and the names follow.
- **Bat detectors** (Wildlife Acoustics Echo Meter): their WAVs carry their own metadata
  (GUANO) — time with UTC offset, position, elevation, recorder, species. A file with no Field
  record becomes a record of its own, ready to complete and export; Field records made during
  the session (Route mode, notes) pair with the files by time. Voice notes, which Echo Meter keeps
  inside the WAV, are played and exported as `name_note.wav`; a temperature typed into the note
  (`temp 11.5°C`, `t52F`) becomes the record's temperature.
- **Species and taxonomy**: type each record's species in the record panel and check it against
  GBIF, which adds the order and family and offers a corrected spelling or the accepted name of a
  synonym (never applied without asking). Complete missing data does it for every record at once.
- **Speech to text, on this computer**: Field's voice notes, Echo Meter's, and words spoken into the
  recorder during a take, found and transcribed (Silero VAD + Whisper, the same models as Rthoptera
  Desk; the model is downloaded once). The text is editable and goes into the notes on export.
- **Recordings in captivity**: the place where a captive animal was recorded and the place where it
  was collected are kept apart; no outdoor weather or temperature is looked up for it.
- **Specimen catalogue**: each specimen's species, sex, captivity and collection origin, entered once
  (or imported from a CSV collection book) and given to every recording with its specimen ID.
- **Collection events**: one collecting outing — a code (made automatically), start and end, and its
  points on a satellite map as a transect or an area, with centroid, footprint (Darwin Core
  footprintWKT) and a saved map image — kept as files in one folder and given to every recording
  that carries its code.
- **Exports** one folder per record — `name.json`, `name.wav`, `name.jpg`, `name_note.m4a` —
  with one name built from labels you choose (country code, locality, date, time, temperature,
  species, specimen ID, take number, recorder file name, own text). When the recorder's time
  zone was off, the copies' recording time (`bext` / `iXML`) is corrected. Each JSON also gets
  the sound file's format from its header: bit depth, `pcm` or `float`, channels.
- **Originals are never modified**: everything is written to copies; existing export folders are
  skipped, never overwritten.
- **Languages**: English, Spanish, Italian and Portuguese (🌐 at the top right). Files written
  by the application stay in English, so they read the same everywhere.

## Download

Installers for **Windows**, **macOS** (Apple Silicon and Intel) and **Linux** are on the
[Releases](https://github.com/panchorivasf/rthoptera-file-explorer/releases) page.

## Manual

The user manual, in four languages:
[English](docs/Rthoptera_File_Explorer_User_Manual_v0.5.1.pdf) ·
[Español](docs/Rthoptera_File_Explorer_Manual_de_Usuario_v0.5.1.pdf) ·
[Italiano](docs/Rthoptera_File_Explorer_Manuale_Utente_v0.5.1.pdf) ·
[Português](docs/Rthoptera_File_Explorer_Manual_do_Usuario_v0.5.1.pdf).
The recommended field-to-Desk workflow is summarised in [docs/WORKFLOW.md](docs/WORKFLOW.md).

## Build from source

Prerequisites: Node.js 20+, Rust stable and the
[Tauri 2 prerequisites](https://tauri.app/start/prerequisites/) for your system.

```bash
npm install
npm run tauri dev       # run the app
npm run tauri build     # installers in src-tauri/target/release/bundle/
```

**Sample session.** `node scripts/make-sample.mjs` writes `sample/field` (Rthoptera Field
records, one zipped) and `sample/card` (MixPre-like Broadcast WAVs recorded with the recorder's
time zone 3 h off). Open the first with *Open Field folder*, add the second with
*Add recorder audio*.

**Demo in a browser** (no desktop shell): `node scripts/make-demo.mjs`, `npm run dev`, then
`http://localhost:1420/?demo&lang=en` (`&dialog=names` or `&dialog=export` opens a dialog). The
manual's screenshots are taken this way. `spec-preview.html` shows the audio bar alone.

## Tests and checks

```bash
npm test                               # pairing, time-zone detection, names, export plan
cd src-tauri && cargo test --lib       # WAV reading, excerpts, time shift, export, scan
node scripts/check-i18n.mjs            # every interface text translated, placeholders intact
python docs/manual/build.py            # the four PDF manuals (needs Chrome and pdftotext)
```

## How it works

| Path | Role |
|---|---|
| `src-tauri/src/wav.rs` | WAV / Broadcast WAV / RF64: format, `bext`, `iXML`; mono 16-bit excerpts from any bit depth; time shift of a copy |
| `src-tauri/src/lib.rs` | native commands: pick folder, scan, unpack zips, audio excerpt, read file, export |
| `src/records.ts` | Rthoptera Field record JSON → record |
| `src/pairing.ts` | pairing and time-zone / clock checks |
| `src/naming.ts` | export names from the chosen labels |
| `src/complete.ts` | "Complete missing data": place, elevation and weather looked up from the coordinates |
| `src/exportPlan.ts` | what each exported folder contains; JSON changes (`sound_file`, `ingest`) |
| `src/i18n.ts`, `src/i18nDict.ts` | languages, as in Rthoptera Desk (English text is the key) |
| `src/main.ts`, `index.html`, `src/styles.css` | the interface |
| `src/spectrogram.ts`, `src/mapView.ts` | spectrogram and map (from SongMeter Visualizer, adapted) |
| `docs/manual/` | manual sources (`body_<lang>.html`), screenshots and `build.py` |

**Pairing.** Times are compared as clock times: the record's `recording_start_local` (Field,
pre-roll included) and the WAV's `bext` OriginationDate/Time (recorder). A difference of whole
hours (± 3 min) is a time-zone error on the recorder; the rest is clock error. Records with
`recorder_file` are paired by that name (the closest in time if it repeats); the others by time
(± 5 min, after removing the time-zone error seen on the named pairs).

**Export.** In the JSON, `sound_file` names the exported WAV, `recorder_file` keeps the
recorder's name, and `ingest` records the tool and version, the record's previous name, the
source WAV, the pairing method, the time difference, the time-zone correction and the issues
found (in English).

## Releases

Pushing a tag `v*` runs [.github/workflows/release.yml](.github/workflows/release.yml): one
draft release with the text of `RELEASE_NOTES.md`, the installers for Windows, macOS (arm64,
x64) and Linux built by `tauri-action`, and the PDF manuals from `docs/`. The draft is
published by hand.

## License

[PolyForm Noncommercial License 1.0.0](LICENSE.md) — as Rthoptera Desk.
