## Rthoptera File Explorer 0.4.1

**Estimated temperature for records without one.** **Complete missing data…** has a new option:
the air temperature at the record's date and hour, from Open-Meteo's weather history (the same
request as the cloud cover and weather). It fills only records with no temperature: one typed,
measured with a sensor or read from a detector's note is never replaced.

It is an **estimate** — the air 2 m above the ground, for a grid cell several kilometres wide, which
can differ by a few degrees in valleys on clear nights, under canopy or near the ground. It is
marked `temperature_source: "open-meteo-history"`, so Rthoptera Desk's Temperature source column
tells it apart from a measured one.

**Fixed**

- **Check with GBIF** works on the first click right after typing a species (the first click used
  to save the name but not check it). The same for **Use it** beside a suggestion.

**Also**

- Manual: section 5.4 describes the estimated temperature, in English, Spanish, Italian and
  Portuguese.

**Downloads**

Installers for Windows, macOS (Apple Silicon and Intel) and Linux are below, with the user
manual in the four languages.
