## Rthoptera File Explorer 0.4.0

**Speech to text, on this computer.** The record panel's new **Speech** box turns spoken words into
text without sending anything anywhere (the model is downloaded once, when you ask):

- **Transcribe the voice note**: the voice note recorded with Rthoptera Field, or the one an Echo
  Meter keeps inside its WAV.
- **Find speech in the recording**: listens to the whole recording for words said into the
  recorder during the take (a species name, a comment) and transcribes only those stretches, so
  the model never invents text from insect sound. Long recordings are read a few minutes at a time.
- Each transcript is editable, with its time in the recording, and is added to the notes on export
  ("Voice note: …", "Spoken at 0:03: …"), so it reaches Rthoptera Desk's Field notes column.
- The same models as Rthoptera Desk: Silero VAD (bundled) and Whisper (tiny, base or small).

**Species and taxonomy (GBIF).** Type or correct each record's species in the record panel, and
**Check with GBIF**: the record gets the order and family, with GBIF's key for the taxon. A
misspelling or the accepted name of a synonym is offered, never applied without asking; names left
open on purpose (*Polycleptis sp.*, *cf.*) are kept. **Complete missing data…** can do it for every
record at once. Rthoptera Desk shows them as the Order, Family and GBIF taxon key columns.

**Also**

- The spectrogram shows a recording at its own sample rate: a 384 kHz bat recording now reaches
  192 kHz instead of stopping at 24 kHz.
- The waveform is drawn as audio editors draw it (peak envelope with an RMS core), taller.
- Map pins stand upright with their tip on the place, and pins close together are grouped into a
  numbered circle coloured by the most urgent state inside.
- Manual: new sections 5.6 and 5.7 and updates to chapters 4, 8 and 10, in English, Spanish,
  Italian and Portuguese.

**Downloads**

Installers for Windows, macOS (Apple Silicon and Intel) and Linux are below, with the user
manual in the four languages.
