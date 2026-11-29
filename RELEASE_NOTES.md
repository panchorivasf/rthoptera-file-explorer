## Rthoptera File Explorer 0.1.0 — first release

The step between the field and the analysis: Rthoptera Field records and the audio of an
external recorder (e.g. a Sound Devices MixPre), paired, checked and ready for Rthoptera Desk.

**What it does**

- Opens folders of Rthoptera Field records (record folders or the `.zip` files Field shares,
  unpacked on request) and folders of recorder audio.
- Pairs every record with its WAV: the phone's own recording, the recorder's file name saved
  by Field (checked against the time), or the time alone.
- Map of the records (map / satellite), coloured by state; spectrogram, waveform and time
  axis of each recording, with channel choice, zoom and playback speed.
- Detects a recorder set to the wrong **time zone** (a difference of whole hours between the
  WAV and the record) and drifting clocks; lists missing audio and WAVs with no record.
- Exports one folder per record — JSON, WAV, map image and voice note, all with one name built
  from labels you choose (country code, locality, date, time, temperature, species, specimen,
  take, recorder file name, own text) — with the WAV copies' time stamp (`bext` / `iXML`)
  corrected when the recorder's time zone was off. Originals are never modified.
- Interface in **English, Spanish, Italian and Portuguese**.

**Downloads**

Installers for Windows, macOS (Apple Silicon and Intel) and Linux are below, with the user
manual in the four languages.
