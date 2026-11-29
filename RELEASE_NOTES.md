## Rthoptera File Explorer 0.2.0

**Complete missing data.** Rthoptera Field needs a connection to look up the place name, the
elevation and the weather; a record saved without signal keeps its position and time, but those
fields stay empty. The new **Complete missing data…** button looks them up from each record's
coordinates, at a computer with internet, before the names are chosen:

- **Country, 3-letter country code and locality** ("place, region", as Field writes it), from
  OpenStreetMap (Nominatim).
- **Elevation**, from Open-Meteo's terrain model — the same source Field uses.
- **Cloud cover and weather at the record's own date and hour**, from Open-Meteo's weather
  history — something Field cannot have offline.

Only empty fields are filled: what was typed or measured in the field is never replaced. The
original records are not changed; the values go into the exported copies, and each one's source is
noted in the JSON (`field_record.completed_online`). Export names that use the country or the
locality follow at once. Rthoptera Desk 0.9.7 reads the elevation, weather and cloud cover into its
export tables.

**Also**

- The record panel shows the weather and cloud cover, and marks values that were looked up.
- Manual: new section 5.4, in English, Spanish, Italian and Portuguese, with new screenshots.

**Downloads**

Installers for Windows, macOS (Apple Silicon and Intel) and Linux are below, with the user
manual in the four languages.
