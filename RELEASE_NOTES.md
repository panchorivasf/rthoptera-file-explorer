## Rthoptera File Explorer 0.3.0

**Bat detector files (Echo Meter, GUANO).** Bat detectors such as Wildlife Acoustics' Echo Meter
Touch write their metadata into each WAV file, in a block called GUANO: the date and time with the
UTC offset, the GPS position and elevation, the make, model and serial number, and the species
identification. Add their folder with **Add recorder audio**, as for any recorder:

- A file that no Field record claims becomes **a record of its own**, made from its GUANO metadata
  and marked "own metadata (GUANO)". It is on the map, **Complete missing data…** adds the
  country, locality and weather, and it is exported with the others, in Rthoptera Field's format.
- Field records made during the session (Route mode, notes) are **paired by time** with the
  detector's files.
- **Voice notes**, which Echo Meter keeps inside the WAV file itself, are played in the record
  panel and exported next to the recording as `name_note.wav`, like Field's own voice notes.
- A **temperature typed into the detector's note** — `temp 11.5°C`, `t11.5C`, `tmp 52F` — becomes
  the record's temperature, converted to °C (`temperature_source: "note"`). The note is kept.
- A hand-written species ID goes into the species, an automatic one into the notes; "No ID" is
  ignored. The whole GUANO text is kept in the exported JSON (`field_record.guano`).
- The `.kml` that Echo Meter exports is not needed: everything in it is already in the WAVs.

**Sound file format in the export.** Every exported JSON now carries the format the WAV header
states: `sound_bit_depth` (16, 24, 32…), `sound_sample_format` (`pcm`, or `float` for 32-bit float
files such as those of the ZOOM F3) and `sound_channels`. Rthoptera Desk shows them as the Bit
depth, Sample format and Channels columns.

**Also**

- WAV files whose odd-sized blocks are not padded — as Echo Meter writes them — are now read
  correctly to the end.
- Manual: new section 5.5 and updates to chapters 6, 10 and the appendix, in English, Spanish,
  Italian and Portuguese.

**Downloads**

Installers for Windows, macOS (Apple Silicon and Intel) and Linux are below, with the user
manual in the four languages.
