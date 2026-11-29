# From the field to Rthoptera Desk: recording with an external recorder

A proposed workflow for the manuals of **Rthoptera Field**, **Rthoptera File Explorer** and
**Rthoptera Desk**, for recordists who record with an external recorder (e.g. a Sound
Devices MixPre) and use the phone for the metadata.

```
 MixPre (WAV on SD card)      Rthoptera Field (one record per take)
            \                         /
             \                       /
          Rthoptera File Explorer: pair · check · name · fix time stamps
                          |
            record folders  name/name.json + name.wav (+ .jpg, _note.m4a)
                          |
                    Rthoptera Desk
```

## 1. Before going out (once per trip)

1. **Recorder clock and time zone.** Set the recorder's **time zone** in its menu to the local
   one (it cannot be set over Bluetooth). Then, in Rthoptera Field → **External recorder**,
   connect and tap **Set the recorder clock to the phone time**.
   *Why:* the WAV files carry the recorder's date and time; Rthoptera File Explorer pairs
   and checks files with them.
2. **Recorder settings.** Arm the track(s) you want (e.g. Track 1 for one microphone; Track 2
   for a safety copy at lower gain). Leave the limiters on. Note the **pre-roll** if you use
   one (Rthoptera Field measures it from the recorder; the setting is only a fallback).
3. **File names on the recorder:** leave the recorder's own numbering (e.g. `MixPre-017.WAV`).
   Meaningful names are given later, in Rthoptera File Explorer.

## 2. In the field

- Open Rthoptera Field → **External recorder**, connect to the recorder, and choose:
  - **Logger** — record with the recorder's own buttons; the phone can be locked. Each take
    gets a record with the time (pre-roll included), the place, the take details, and the
    recorder's file name (`recorder_file`).
  - **Control from the phone** — REC / STOP and input levels on the phone.
- Fill in **Take details** (microphone, species, specimen ID, notes) before a series of
  takes; they are copied into every take until changed.
- Records made without the recorder connected (a Mark, a phone recording) are fine too:
  they are paired by time later.

## 3. Back at base (every day)

1. **Copy the recorder's card** to the computer, e.g. `D:\Trip\2026-11-20\card\`. Keep it as
   a copy: nothing is changed in it later.
2. **Send the Field records to the computer**, e.g. into `D:\Trip\2026-11-20\field\`:
   in Rthoptera Field → Saved Places, share each record (**Share all (zip)**) by AirDrop,
   Files, cable or e-mail. Rthoptera File Explorer unpacks the zips itself.

## 4. Rthoptera File Explorer

1. **Open Field folder** → the folder with the records (or their zips; it offers to unpack
   them). **Add recorder audio** → the copy of the card.
2. Every record is paired with its WAV:
   - by the **recorder's file name** saved by Rthoptera Field, checked against the time (the
     recorder's counter can repeat);
   - else **by time** (records made without the recorder connected);
   - a phone recording keeps its own WAV.
3. Check the list (**Needing attention**) and the map. Click a record to see its metadata,
   its spectrogram, its voice note and map image. Typical findings:
   - **Recorder time zone off by N h** — the recorder's clock was in another time zone; the
     export corrects the time written inside the WAV copies (`bext` / `iXML`).
   - **Clocks differ by N s** — the recorder clock drifted; set it again from Rthoptera Field.
   - **Audio not found** — the take's WAV is not in the audio folders opened.
   - WAVs with no record are listed at the bottom.
4. **Names…** — choose the labels and their order for the exported names: country code,
   locality, date, time, species, specimen ID, take number, recorder file name, own text.
5. **Export for Rthoptera Desk…** — choose a destination (e.g. `D:\Trip\for_desk\`). Each
   record becomes a folder, with everything named the same:

   ```
   CHL_Contulmo-Biobio_20261120_211405/
       CHL_Contulmo-Biobio_20261120_211405.json   metadata (Rthoptera Field format)
       CHL_Contulmo-Biobio_20261120_211405.wav    the recorder's take (time stamp corrected)
       CHL_Contulmo-Biobio_20261120_211405.jpg    map image (if any)
       CHL_Contulmo-Biobio_20261120_211405_note.m4a   voice note (if any)
   ```

   The JSON keeps the record as written by Rthoptera Field, with `sound_file` pointing to the
   WAV, `recorder_file` keeping the original file name, and an `ingest` block recording how
   it was paired and corrected. Originals (card copy, Field folders) are never modified;
   exporting again skips folders that already exist.

## 5. Rthoptera Desk

Open the export folder. Each record folder has the same layout as a record recorded with the
phone in Rthoptera Field, so both are read the same way: metadata from the JSON, audio from
`sound_file`.

*(Rthoptera Desk support for these folders is the next step.)*

## Data model summary

| Field (JSON `field_record`) | Written by | Meaning |
|---|---|---|
| `recording_start_local` / `_utc` | Rthoptera Field | start of the take's file, pre-roll included |
| `recorder_file` | Rthoptera Field (Logger / Control) | the recorder's own file name, e.g. `MixPre-017.WAV` |
| `sound_file` | Field (phone recordings) / File Explorer (export) | the WAV in the record folder |
| `ingest` | Rthoptera File Explorer | pairing method, time differences, time-zone correction |
