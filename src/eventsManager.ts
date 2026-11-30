// The Collection events window: the events kept in one folder (eventsStore.ts) — add, edit, delete.
// Each event has a code, a start and an end, a place and a collector, and points on a satellite
// map (clicked on the map, or taken from the records in a folder) that make a transect (the line
// joining them, in order) or an area (their convex hull). Its centroid is the site given to the
// recordings linked to it. Its map view can be saved as a picture next to it.

import L from './leafletGlobal';
import { ask, deleteEventFile, listEventFiles, pickFolder, readFileBase64, scanFolder, textToB64, writeEventFile } from './api';
import { eventsFromCsv } from './catalogue';
import { placeFromNominatim, placeUrl } from './complete';
import { shape, type Kind, type Pt } from './eventGeo';
import { renderEventImage } from './eventMapImage';
import { autoCode, cleanDateTime, datesFromTimes, derived, emptyEvent, fileBase, fromJson, toJson, type EventFile, type EvPt } from './eventsStore';
import { recordFromGuano } from './guano';
import { t } from './i18n';
import { iso3FromName } from './iso';
import { formatLatLon, parseLatLon } from './position';
import { parseRecord } from './records';

const FOLDER_KEY = 'rfe_events_folder';
export const eventsFolder = () => localStorage.getItem(FOLDER_KEY) || '';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const fmtM = (m: number) => (m >= 1000 ? (m / 1000).toFixed(2) + ' km' : Math.round(m) + ' m');
const fmtArea = (a: number) => (a >= 1e6 ? (a / 1e6).toFixed(2) + ' km²' : a >= 1e4 ? (a / 1e4).toFixed(2) + ' ha' : Math.round(a) + ' m²');
const join = (dir: string, name: string) => dir.replace(/[\\/]+$/, '') + (dir.includes('\\') ? '\\' : '/') + name;

/** Reads every event in the folder (files that are not events are passed over). */
export async function loadEventFiles(folder = eventsFolder()): Promise<EventFile[]> {
  if (!folder) return [];
  const files = await listEventFiles(folder);
  return files.map((f) => fromJson(f.text)).filter((e): e is EventFile => !!e).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
}

/** Writes an event (and, when its code changed, takes away the files under the old name). */
export async function saveEventFile(e: EventFile, oldCode?: string): Promise<void> {
  const folder = eventsFolder();
  if (!folder) throw new Error(t('Choose the folder for the collection events first.'));
  await writeEventFile(folder, fileBase(e.code) + '.json', textToB64(toJson(e)));
  if (oldCode && fileBase(oldCode) !== fileBase(e.code)) {
    await deleteEventFile(folder, fileBase(oldCode) + '.json');
    if (e.mapImage === fileBase(oldCode) + '.png') {
      await deleteEventFile(folder, fileBase(oldCode) + '.png');
      e.mapImage = null;
      await writeEventFile(folder, fileBase(e.code) + '.json', textToB64(toJson(e)));
    }
  }
}

export type ManagerHooks = {
  onChange: (events: EventFile[]) => void; // after any change: the app updates its list and records
  linkedCount: (code: string) => number; // how many records opened carry this code
  fetchJson: (url: string) => Promise<any>;
};

export function createEventsManager(h: ManagerHooks) {
  let events: EventFile[] = [];
  let cur: EventFile | null = null; // being edited (a copy)
  let curOld = ''; // its code when opened ('' for a new one)
  let dirty = false;
  let map: L.Map | null = null;
  let layer: L.LayerGroup | null = null;
  let adding = false;
  let imageUrl: string | null = null;
  let msg = '';
  // the code is made by the app (country, start date, number) until the user types one
  let codeAuto = false;
  // called with the code once the event being made is saved (a record waiting to be linked to it)
  let afterSave: ((code: string) => void) | null = null;
  const today = () => {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  const otherCodes = () => events.filter((x) => x.code !== curOld).map((x) => x.code);
  /** A new automatic code from what the event now says (country, start). */
  function refreshAuto() {
    if (!codeAuto || !cur) return;
    const c = autoCode(cur, otherCodes(), today());
    if (c === cur.code) return;
    cur.code = c;
    const el = document.getElementById('ev-code') as HTMLInputElement | null;
    if (el) el.value = c;
    markDirty();
  }

  const dlg = $('events-dialog') as HTMLDialogElement;

  function setMsg(s: string, warn = false) {
    msg = s ? `<span class="${warn ? 'warn' : ''}">${esc(s)}</span>` : '';
    const el = document.getElementById('ev-msg');
    if (el) el.innerHTML = msg;
  }

  async function reload() {
    try {
      events = await loadEventFiles();
    } catch (e) {
      events = [];
      setMsg(t('Could not read the folder: {e}', { e: String(e) }), true);
    }
    h.onChange(events);
  }

  // ------------------------------------------------------------ the list and the folder
  function renderSide() {
    const folder = eventsFolder();
    $('ev-folder').innerHTML = folder
      ? `${esc(t('Folder:'))} <b title="${esc(folder)}">${esc(folder)}</b> <button type="button" class="btn small ghost" id="ev-folder-pick">${esc(t('Change…'))}</button>`
      : `<span class="warn">${esc(t('Choose a folder for the collection events: they are kept there, one file each, for every session.'))}</span> <button type="button" class="btn small accent" id="ev-folder-pick">${esc(t('Choose the folder…'))}</button>`;
    $('ev-folder-pick').addEventListener('click', async () => {
      const p = await pickFolder(t('Folder for the collection events'), folder || null);
      if (!p) return;
      localStorage.setItem(FOLDER_KEY, p);
      cur = null;
      await reload();
      render();
    });
    ($('ev-new') as HTMLButtonElement).disabled = !folder;
    ($('ev-import') as HTMLButtonElement).disabled = !folder;
    $('ev-list').innerHTML = events.length
      ? events
          .map((e) => {
            const n = h.linkedCount(e.code);
            const kind = e.kind === 'transect' ? t('transect') : e.kind === 'area' ? t('area') : t('points');
            return `<li data-code="${esc(e.code)}" class="${cur && curOld === e.code ? 'sel' : ''}"><b>${esc(e.code)}</b><span class="muted">${esc([e.locality, (e.start || '').slice(0, 10)].filter(Boolean).join(' · '))}</span><span class="muted small">${esc(kind)} · ${e.points.length} ${esc(t('point(s)'))}${n ? ' · ' + esc(t('{n} recording(s)', { n })) : ''}</span></li>`;
          })
          .join('')
      : `<li class="muted empty">${esc(folder ? t('No collection events yet.') : '')}</li>`;
  }

  // ------------------------------------------------------------ the editor
  function renderEditor() {
    const box = $('ev-editor');
    if (!cur) {
      box.innerHTML = `<p class="muted">${esc(eventsFolder() ? t('Choose an event in the list, or make a new one.') : '')}</p>`;
      map?.remove();
      map = null;
      return;
    }
    const e = cur;
    const d = derived(e);
    const size =
      d.lengthM !== null ? t('Transect length: {v}', { v: fmtM(d.lengthM) }) : d.areaM2 !== null ? t('Area: {v}', { v: fmtArea(d.areaM2) }) : d.flat ? t('the points are on a line: no area') : '';
    const linked = curOld ? h.linkedCount(curOld) : 0;
    const timed = !!datesFromTimes(e.points);
    const datesNote = e.datesFromPoints && timed ? `<span class="ev-auto">${esc(t("from the points' times — type to set your own"))}</span>` : '';
    box.innerHTML = `
      <div class="ev-form">
        <label>${esc(t('Code'))}<span class="ev-code"><input id="ev-code" type="text" spellcheck="false" value="${esc(e.code)}" placeholder="CHL-20261002-01" /><button type="button" class="btn small ghost" id="ev-code-auto" title="${esc(t('Make the code automatically: country, start date, number'))}">↻</button></span>${codeAuto ? `<span class="ev-auto">${esc(t('automatic — type to choose your own'))}</span>` : ''}</label>
        <label>${esc(t('Start (date and time)'))}<span class="ev-code"><input id="ev-start" type="text" value="${esc(e.start.replace('T', ' '))}" placeholder="2026-10-02 21:00" />${timed ? `<button type="button" class="btn small ghost ev-dates-auto" title="${esc(t("Take the start and end from the points' times"))}">↻</button>` : ''}</span>${datesNote}</label>
        <label>${esc(t('End (date and time)'))}<input id="ev-end" type="text" value="${esc(e.end.replace('T', ' '))}" placeholder="2026-10-02 23:30" /></label>
        <label>${esc(t('Locality'))}<input id="ev-locality" type="text" value="${esc(e.locality)}" /></label>
        <label>${esc(t('Country'))}<input id="ev-country" type="text" value="${esc(e.country)}" /></label>
        <label>${esc(t('Collector'))}<input id="ev-collector" type="text" value="${esc(e.collector)}" /></label>
        <label class="wide">${esc(t('Notes'))}<input id="ev-notes" type="text" value="${esc(e.notes)}" /></label>
      </div>
      <div class="ev-geom">
        <span class="ev-kinds">${(['points', 'transect', 'area'] as Kind[])
          .map((k) => `<label class="check"><input type="radio" name="ev-kind" value="${k}"${e.kind === k ? ' checked' : ''} /> ${esc(k === 'points' ? t('Points') : k === 'transect' ? t('Transect (line joining the points)') : t('Area (convex hull)'))}</label>`)
          .join('')}</span>
      </div>
      <div class="ev-tools">
        <button type="button" class="btn small${adding ? ' accent' : ''}" id="ev-add">${esc(adding ? t('Stop adding points') : t('Add points on the map'))}</button>
        <button type="button" class="btn small" id="ev-from-folder">${esc(t('Points from a folder…'))}</button>
        <span class="ev-typed"><input id="ev-pt" type="text" spellcheck="false" placeholder="-37.81230, -73.04560" /><button type="button" class="btn small" id="ev-pt-add">${esc(t('Add'))}</button></span>
        <button type="button" class="btn small ghost" id="ev-undo"${e.points.length ? '' : ' disabled'}>${esc(t('Remove the last point'))}</button>
        <button type="button" class="btn small ghost" id="ev-clear"${e.points.length ? '' : ' disabled'}>${esc(t('Clear the points'))}</button>
      </div>
      <div id="ev-map" class="ev-map${adding ? ' picking' : ''}"></div>
      <p class="hint" id="ev-stats">${esc(
        [
          t('{n} point(s)', { n: e.points.length }),
          size,
          d.centroid ? t('centroid {c}', { c: formatLatLon(d.centroid) }) + (d.uncertaintyM ? ' ± ' + fmtM(d.uncertaintyM) : '') : '',
          linked ? t('{n} recording(s) linked', { n: linked }) : '',
        ]
          .filter(Boolean)
          .join(' · '),
      )}${adding ? ' — ' + esc(t('click on the map to add a point; drag a point to move it, right-click it to remove it.')) : ''}</p>
      ${imageUrl ? `<p class="label">${esc(t('Map view'))}</p><img class="ev-image" src="${imageUrl}" alt="" />` : ''}
      <div class="ev-actions">
        <button type="button" class="btn ghost" id="ev-delete"${curOld ? '' : ' disabled'}>${esc(t('Delete the event'))}</button>
        <button type="button" class="btn" id="ev-place"${d.centroid ? '' : ' disabled'}>${esc(t('Look up the place name'))}</button>
        <button type="button" class="btn" id="ev-image"${e.points.length ? '' : ' disabled'}>${esc(t('Save the map view'))}</button>
        <button type="button" class="btn accent" id="ev-save">${esc(dirty || !curOld ? t('Save') : t('Saved'))}</button>
      </div>`;
    wireEditor();
    drawMap(true);
  }

  function markDirty() {
    dirty = true;
    const b = document.getElementById('ev-save');
    if (b) b.textContent = t('Save');
  }

  function stats() {
    // the numbers under the map, after a change of points or kind
    if (!cur) return;
    const d = derived(cur);
    const size = d.lengthM !== null ? t('Transect length: {v}', { v: fmtM(d.lengthM) }) : d.areaM2 !== null ? t('Area: {v}', { v: fmtArea(d.areaM2) }) : d.flat ? t('the points are on a line: no area') : '';
    const el = document.getElementById('ev-stats');
    if (el)
      el.textContent = [t('{n} point(s)', { n: cur.points.length }), size, d.centroid ? t('centroid {c}', { c: formatLatLon(d.centroid) }) + (d.uncertaintyM ? ' ± ' + fmtM(d.uncertaintyM) : '') : '']
        .filter(Boolean)
        .join(' · ');
    (document.getElementById('ev-undo') as HTMLButtonElement | null)?.toggleAttribute('disabled', !cur.points.length);
    (document.getElementById('ev-clear') as HTMLButtonElement | null)?.toggleAttribute('disabled', !cur.points.length);
    (document.getElementById('ev-image') as HTMLButtonElement | null)?.toggleAttribute('disabled', !cur.points.length);
    (document.getElementById('ev-place') as HTMLButtonElement | null)?.toggleAttribute('disabled', !d.centroid);
  }

  function wireEditor() {
    const e = cur!;
    const text = (id: string, k: 'code' | 'locality' | 'country' | 'collector' | 'notes') =>
      $(id).addEventListener('input', (ev) => {
        e[k] = (ev.target as HTMLInputElement).value;
        markDirty();
      });
    text('ev-code', 'code');
    $('ev-code').addEventListener('input', () => {
      if (!codeAuto) return;
      codeAuto = false; // a code typed by the user stays as typed
      document.querySelector('.ev-auto')?.remove();
    });
    $('ev-code-auto').addEventListener('click', () => {
      codeAuto = true;
      refreshAuto();
      renderEditor();
    });
    text('ev-locality', 'locality');
    text('ev-country', 'country');
    $('ev-country').addEventListener('input', () => {
      // typed by hand: its 3-letter code from the name, when it is a country the app knows
      e.countryIso3 = iso3FromName(e.country);
      refreshAuto();
    });
    text('ev-collector', 'collector');
    text('ev-notes', 'notes');
    for (const [id, k] of [['ev-start', 'start'], ['ev-end', 'end']] as const)
      $(id).addEventListener('change', (ev) => {
        const el = ev.target as HTMLInputElement;
        const v = cleanDateTime(el.value);
        el.classList.toggle('bad', v === null);
        if (v === null) return;
        e[k] = v;
        e.datesFromPoints = false; // a date typed by hand stays as typed
        document.getElementById('ev-start')?.closest('label')?.querySelector('.ev-auto')?.remove();
        markDirty();
        refreshAuto(); // the date in an automatic code follows the start
      });
    document.querySelector('.ev-dates-auto')?.addEventListener('click', () => {
      e.datesFromPoints = true;
      refreshDates();
      renderEditor();
    });
    document.querySelectorAll<HTMLInputElement>('input[name=ev-kind]').forEach((r) =>
      r.addEventListener('change', () => {
        e.kind = r.value as Kind;
        markDirty();
        drawMap(false);
        stats();
      }),
    );
    $('ev-add').addEventListener('click', () => {
      adding = !adding;
      renderEditor();
    });
    $('ev-undo').addEventListener('click', () => {
      e.points.pop();
      changedPoints();
    });
    $('ev-clear').addEventListener('click', async () => {
      if (e.points.length > 2 && !(await ask(t('Remove all {n} points?', { n: e.points.length })))) return;
      e.points = [];
      changedPoints();
    });
    const addTyped = () => {
      const el = $('ev-pt') as HTMLInputElement;
      const p = parseLatLon(el.value);
      el.classList.toggle('bad', !p && !!el.value.trim());
      if (!p) return;
      e.points.push(p);
      el.value = '';
      changedPoints(true);
    };
    $('ev-pt-add').addEventListener('click', addTyped);
    $('ev-pt').addEventListener('keydown', (ev) => {
      if ((ev as KeyboardEvent).key === 'Enter') {
        ev.preventDefault();
        addTyped();
      }
    });
    $('ev-from-folder').addEventListener('click', () => void pointsFromFolder());
    $('ev-place').addEventListener('click', () => void lookUpPlace());
    $('ev-image').addEventListener('click', () => void saveImage());
    $('ev-save').addEventListener('click', () => void save());
    $('ev-delete').addEventListener('click', () => void remove());
  }

  function changedPoints(fit = false) {
    markDirty();
    refreshDates();
    drawMap(fit);
    stats();
  }

  /** While the dates follow the points: the earliest and latest time among them. */
  function refreshDates() {
    if (!cur || !cur.datesFromPoints) return;
    const d = datesFromTimes(cur.points);
    if (!d || (d.start === cur.start && d.end === cur.end)) return; // no timed point left: dates kept
    cur.start = d.start;
    cur.end = d.end;
    const s = document.getElementById('ev-start') as HTMLInputElement | null;
    const en = document.getElementById('ev-end') as HTMLInputElement | null;
    if (s) s.value = d.start.replace('T', ' ');
    if (en) en.value = d.end.replace('T', ' ');
    markDirty();
    refreshAuto(); // an automatic code follows the start
  }

  // ------------------------------------------------------------ the map
  function drawMap(fit: boolean) {
    const el = document.getElementById('ev-map');
    if (!el || !cur) return;
    if (!map || map.getContainer() !== el) {
      map?.remove();
      map = L.map(el, { zoomControl: true }).setView([-33.45, -70.66], 4);
      const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { attribution: 'Imagery &copy; Esri', maxZoom: 19 });
      const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap contributors', maxZoom: 19 });
      sat.addTo(map);
      L.control.layers({ [t('Satellite')]: sat, Map: osm }, undefined, { position: 'topright' }).addTo(map);
      layer = L.layerGroup().addTo(map);
      map.on('click', (ev: L.LeafletMouseEvent) => {
        if (!adding || !cur) return;
        cur.points.push({ lat: ev.latlng.lat, lon: L.Util.wrapNum(ev.latlng.lng, [-180, 180], true) });
        changedPoints();
      });
      setTimeout(() => map?.invalidateSize(), 50);
      fit = true;
    }
    layer!.clearLayers();
    const e = cur;
    const s = shape(e.points, e.kind).map((q) => [q.lat, q.lon] as [number, number]);
    if (e.kind === 'area' && s.length >= 3) L.polygon(s, { color: '#e0c077', weight: 3, fillOpacity: 0.2, interactive: false }).addTo(layer!);
    else if ((e.kind === 'transect' || e.kind === 'area') && s.length >= 2) L.polyline(s, { color: '#e0c077', weight: 4, interactive: false, dashArray: e.kind === 'area' ? '6 6' : undefined }).addTo(layer!);
    e.points.forEach((q, i) => {
      const m = L.marker([q.lat, q.lon], {
        draggable: true,
        icon: L.divIcon({ className: 'ev-pt', html: `<span>${e.kind === 'transect' ? i + 1 : ''}</span>`, iconSize: [18, 18] }),
        title: formatLatLon(q),
      }).addTo(layer!);
      m.on('dragend', () => {
        const ll = m.getLatLng();
        e.points[i] = { ...e.points[i], lat: ll.lat, lon: L.Util.wrapNum(ll.lng, [-180, 180], true) }; // moved: same times
        changedPoints();
      });
      m.on('contextmenu', () => {
        e.points.splice(i, 1);
        changedPoints();
      });
    });
    const c = derived(e).centroid;
    if (c && e.points.length > 1)
      L.marker([c.lat, c.lon], { interactive: false, icon: L.divIcon({ className: 'ev-centroid', html: '<span>+</span>', iconSize: [22, 22] }) }).addTo(layer!);
    if (fit && e.points.length) {
      const b = L.latLngBounds(e.points.map((q) => [q.lat, q.lon] as [number, number]));
      if (e.points.length === 1) map!.setView(b.getCenter(), 16);
      else map!.fitBounds(b, { padding: [40, 40], maxZoom: 18 });
    }
  }

  // ------------------------------------------------------------ actions
  async function pointsFromFolder() {
    if (!cur) return;
    const p = await pickFolder(t('Folder with the records or recordings of this event'), null);
    if (!p) return;
    setMsg(t('Reading {path}…', { path: p }));
    try {
      const scan = await scanFolder(p);
      const found: { pt: Pt; ms: number | null }[] = [];
      const iso = (ms: number) => new Date(ms).toISOString().slice(0, 16); // wall-clock, as read
      for (const f of scan.records) {
        const r = parseRecord(f);
        if (r && r.lat !== null && r.lon !== null) found.push({ pt: { lat: r.lat, lon: r.lon }, ms: r.startNaiveMs });
      }
      for (const w of scan.wavs) {
        const r = w.guano ? recordFromGuano(w) : null;
        if (r && r.lat !== null && r.lon !== null) found.push({ pt: { lat: r.lat, lon: r.lon }, ms: r.startNaiveMs });
      }
      if (!found.length) {
        setMsg(t('No positions were found in {path}.', { path: p }), true);
        return;
      }
      // in time order (a transect is walked); the same spot twice in a row counts once
      found.sort((a, b) => (a.ms ?? 0) - (b.ms ?? 0));
      // each point keeps the times of the records it stands for (the earliest, and the latest)
      const pts: EvPt[] = [];
      for (const f of found) {
        const last = pts[pts.length - 1];
        const tt = f.ms !== null ? iso(f.ms) : undefined;
        if (last && Math.abs(last.lat - f.pt.lat) <= 1e-6 && Math.abs(last.lon - f.pt.lon) <= 1e-6) {
          if (tt) last.t2 = tt; // in time order: the latest so far
          continue;
        }
        pts.push(tt ? { ...f.pt, t: tt } : { ...f.pt });
      }
      cur.points.push(...pts);
      // no dates yet: they follow the points from now on
      if (!cur.start && !cur.end) cur.datesFromPoints = true;
      dirty = true;
      refreshDates();
      refreshAuto();
      setMsg(t('{n} point(s) taken from {k} position(s) in {path}.', { n: pts.length, k: found.length, path: p }));
      renderEditor();
    } catch (e) {
      setMsg(t('Could not read the folder: {e}', { e: String(e) }), true);
    }
  }

  async function lookUpPlace() {
    if (!cur) return;
    const c = derived(cur).centroid;
    if (!c) return;
    setMsg(t('Looking up…'));
    try {
      const p = placeFromNominatim(await h.fetchJson(placeUrl(c.lat, c.lon)));
      if (!p) throw new Error(t('not found'));
      if (!cur.locality) cur.locality = p.locality;
      if (!cur.country) cur.country = p.country;
      if (!cur.countryIso3) cur.countryIso3 = p.countryIso3;
      dirty = true;
      refreshAuto();
      setMsg(t('Place: {p}', { p: [p.locality, p.country].filter(Boolean).join(', ') }));
      renderEditor();
    } catch (e) {
      setMsg(t('Could not look up the place: {e}', { e: e instanceof Error ? e.message : String(e) }), true);
    }
  }

  function validate(): string | null {
    const e = cur!;
    e.code = e.code.trim();
    if (!e.code) return t('Give the event a code.');
    const other = events.find((x) => x.code.toLowerCase() === e.code.toLowerCase() || fileBase(x.code) === fileBase(e.code));
    if (other && other.code !== curOld) return t('There is already an event {code}.', { code: other.code });
    if (e.start && e.end && e.end < e.start) return t('The end is before the start.');
    return null;
  }

  async function save(): Promise<boolean> {
    if (!cur) return false;
    const err = validate();
    if (err) {
      setMsg(err, true);
      return false;
    }
    cur.updatedUtc = new Date().toISOString();
    try {
      await saveEventFile(cur, curOld || undefined);
      curOld = cur.code;
      dirty = false;
      codeAuto = false; // saved: the code is the event's now
      await reload();
      setMsg(t('Saved in the folder.'));
      render();
      const cb = afterSave;
      afterSave = null;
      cb?.(cur.code);
      return true;
    } catch (e) {
      setMsg(t('Could not save: {e}', { e: String(e) }), true);
      return false;
    }
  }

  async function remove() {
    if (!cur || !curOld) return;
    const n = h.linkedCount(curOld);
    if (!(await ask(t('Delete the collection event {code}?', { code: curOld }) + (n ? ' ' + t('{n} recording(s) opened carry its code; they keep what they were given.', { n }) : '')))) return;
    const folder = eventsFolder();
    await deleteEventFile(folder, fileBase(curOld) + '.json');
    if (cur.mapImage) await deleteEventFile(folder, cur.mapImage);
    cur = null;
    curOld = '';
    imageUrl = null;
    await reload();
    setMsg(t('Deleted.'));
    render();
  }

  async function saveImage() {
    if (!cur || !cur.points.length) return;
    if (dirty || !curOld) {
      if (!(await save())) return;
    }
    setMsg(t('Drawing the map view…'));
    try {
      const b64 = await renderEventImage(cur, { length: t('length'), area: t('area'), points: t('point(s)') });
      const name = fileBase(cur.code) + '.png';
      await writeEventFile(eventsFolder(), name, b64);
      cur.mapImage = name;
      await saveEventFile(cur);
      imageUrl = 'data:image/png;base64,' + b64;
      await reload();
      setMsg(t('Map view saved as {name} in the folder.', { name }));
      render();
    } catch (e) {
      setMsg(t('Could not draw the map view: {e}', { e: String(e) }), true);
    }
  }

  async function open(code: string | null, fresh?: Partial<EventFile>) {
    if (cur && dirty && !(await ask(t('The changes to {code} are not saved. Leave them?', { code: cur.code || t('the new event') })))) return;
    adding = false;
    imageUrl = null;
    dirty = false;
    if (code) {
      const e = events.find((x) => x.code === code);
      if (!e) return;
      cur = JSON.parse(JSON.stringify(e));
      curOld = e.code;
      if (e.mapImage) {
        // the saved picture, from the folder
        try {
          const folder = eventsFolder();
          const b64 = await readFileBase64(join(folder, e.mapImage)).catch(() => {
            const demo = JSON.parse(localStorage.getItem('rfe_demo_event_files') || '{}');
            if (demo[e.mapImage!]) return demo[e.mapImage!] as string;
            throw new Error('no image');
          });
          imageUrl = 'data:image/png;base64,' + b64;
        } catch {
          imageUrl = null;
        }
      }
    } else {
      cur = { ...emptyEvent(new Date().toISOString()), ...fresh };
      curOld = '';
      dirty = true;
      codeAuto = !cur.code.trim();
      if (codeAuto) cur.code = autoCode(cur, otherCodes(), today());
    }
    if (code) codeAuto = false;
    setMsg('');
    render();
  }

  function render() {
    renderSide();
    renderEditor();
    const m = document.getElementById('ev-msg');
    if (m) m.innerHTML = msg;
  }

  // ------------------------------------------------------------ the window's own buttons
  $('ev-list').addEventListener('click', (e) => {
    const li = (e.target as HTMLElement).closest('li[data-code]') as HTMLElement | null;
    if (li) void open(li.dataset.code!);
  });
  $('ev-new').addEventListener('click', () => void open(null));
  $('ev-import').addEventListener('click', () => ($('ev-csv') as HTMLInputElement).click());
  $('ev-csv').addEventListener('change', async (ev) => {
    const input = ev.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    const res = eventsFromCsv(await f.text());
    if (res.error) {
      setMsg(res.error === 'no event code column' ? t('No collection event column was found in {file}.', { file: f.name }) : t('{file} has no rows.', { file: f.name }), true);
      return;
    }
    let added = 0;
    let updated = 0;
    for (const r of res.entries) {
      const old = events.find((x) => x.code.toLowerCase() === r.code.toLowerCase());
      const e: EventFile = old ? JSON.parse(JSON.stringify(old)) : emptyEvent(new Date().toISOString());
      e.code = old ? old.code : r.code;
      e.locality = r.collection.locality || e.locality;
      e.country = r.collection.country || e.country;
      e.collector = r.collection.collector || e.collector;
      const d = cleanDateTime(r.collection.date);
      if (d && !e.start) e.start = d;
      if (r.collection.lat !== null && r.collection.lon !== null && !e.points.length) e.points = [{ lat: r.collection.lat, lon: r.collection.lon }];
      e.updatedUtc = new Date().toISOString();
      await saveEventFile(e);
      if (old) updated++;
      else added++;
    }
    await reload();
    setMsg(t('{f}: {a} collection event(s) added, {u} updated.', { f: f.name, a: added, u: updated }));
    render();
  });
  // closing (the button, or Esc): unsaved changes are asked about first, and the answer awaited
  async function close() {
    if (cur && dirty && !(await ask(t('The changes to {code} are not saved. Leave them?', { code: cur.code || t('the new event') })))) return;
    adding = false;
    dlg.close();
  }
  $('ev-close').addEventListener('click', () => void close());
  dlg.addEventListener('cancel', (e) => {
    e.preventDefault(); // Esc: decided by close(), after the answer
    void close();
  });

  return {
    /** Reads the folder (at start, and when the app needs the events again). */
    reload,
    events: () => events,
    /** Opens the window, on an event (by code), or on a new one filled with `fresh`. */
    async show(code?: string | null, fresh?: Partial<EventFile>, onSaved?: (code: string) => void) {
      afterSave = onSaved ?? null;
      dlg.showModal();
      await reload();
      if (code && events.some((e) => e.code.toLowerCase() === code.toLowerCase())) await open(events.find((e) => e.code.toLowerCase() === code.toLowerCase())!.code);
      else if (fresh) await open(null, fresh);
      else render();
      setTimeout(() => map?.invalidateSize(), 80);
    },
  };
}

// a point list from a record (for a new event made from a record's collection site)
export function pointFrom(lat: number | null, lon: number | null): Pt[] {
  return lat !== null && lon !== null ? [{ lat, lon }] : [];
}
