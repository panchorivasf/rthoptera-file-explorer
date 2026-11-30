## Rthoptera File Explorer 0.5.1

**Fixed: Cancel did not cancel.** In the desktop app, a question asking you to confirm did not
wait for the answer: what it guarded happened at once, even when you then chose **Cancel**.
Every confirmation now waits:

- Collection events: removing all of an event's points, deleting an event, and leaving an event
  with unsaved changes (switching to another, closing the window, or Esc);
- emptying the specimen catalogue;
- removing the speech model;
- unpacking the .zip files of Field records.

If you used 0.5.0, check your collection events folder and your specimen catalogue: anything
removed after a Cancel there is gone, and has to be made again.

**Downloads**

Installers for Windows, macOS (Apple Silicon and Intel) and Linux are below, with the user
manual in the four languages.
