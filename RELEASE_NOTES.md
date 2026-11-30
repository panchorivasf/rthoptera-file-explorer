## Rthoptera File Explorer 0.5.0

**Recordings in captivity.** Specimens kept alive are often recorded indoors, far from where they
were collected. Tick **Recorded in captivity** in the record panel: the record keeps where the sound
was recorded and, apart from it, where the specimen was collected (coordinates typed or picked on the
map, locality, country, date, collector). No outdoor weather or estimated outdoor temperature is
looked up for it — the room temperature is typed instead — and the place name of the collection site
can be looked up. Captive records have hollow pins and are counted in the summary. Exported as
`field_record.captive` and `specimen.degree_of_establishment = "captive"` (Darwin Core).

**Specimen catalogue** (Specimens… in the top bar). What is known about each specimen — species, sex,
captivity, where, when and by whom it was collected — entered once and given to every recording with
its specimen ID. Import it from a CSV collection book (comma or semicolon, column names in English,
Spanish, Italian or Portuguese), or save a record's specimen to it; records opened later are
completed as they load. Only empty fields are filled.

**Collection events** (Collection events… in the top bar), for individuals collected before they
have specimen IDs. Each event — one collecting outing — has a code made automatically (country,
start date, number: `CHL-20261002-01`), a start and an end, a place and a collector, and its points
on a satellite map: clicked, typed, or taken from the records in a folder. The points make a
**transect** (with its length) or an **area** (the convex hull, with its surface); its centroid and
uncertainty radius are worked out, and its map view over the satellite imagery can be saved as a
picture. Events are kept as files in one folder you choose, so every session — and another computer
opening the same folder — sees them. A recording that carries an event's code gets its centroid,
dates, collector, place and footprint (Darwin Core: eventDate, footprintWKT,
coordinateUncertaintyInMeters).

**Also**

- The specimen ID can be typed in the record panel.
- Rthoptera Desk's next version shows the new fields as columns (Captive, Collection event, its
  date, footprint and uncertainty, and the collection locality, country, coordinates, date and
  collector).
- Manual: new sections 5.9, 5.10 and 5.11, in English, Spanish, Italian and Portuguese.

**Downloads**

Installers for Windows, macOS (Apple Silicon and Intel) and Linux are below, with the user
manual in the four languages.
