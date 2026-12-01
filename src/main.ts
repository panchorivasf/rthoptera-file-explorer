import 'leaflet/dist/leaflet.css';
import { openPath } from '@tauri-apps/plugin-opener';
import { ask, exportRecords, extractZips, isDemo, isTauri, pickFolder, readFileBase64, readRangeBase64, scanFolder, wavExcerpt } from './api';
import { completeRecords, gapsOf } from './complete';
import { planExport, exportable, hasPosition, hasSpecies } from './exportPlan';
import { LANGS, Lang, applyTranslations, getLang, onLanguageChange, setLanguage, t } from './i18n';
import { createMap, pinState } from './mapView';
import { DEFAULT_FORMAT, NameFormat, NameToken, TOKEN_LABEL, loadFormat, nameFor, saveFormat, uniqueNames } from './naming';
import { DEFAULT_OPTIONS, Issue, pairAll, wavNaiveMs } from './pairing';
import { recordFromGuano } from './guano';
import { downloadModel, forgetModel, storedModel, type ModelSize } from './speech';
import { clock, setSpokenNotes, setVoiceNoteText, spokenNotes, voiceNoteText } from './transcripts';
import { findSpokenNotes, transcribeVoiceNote } from './voice';
import { applyCatalogue, applyEvent, applySpecimen, collectionEventOf, findEvent, findSpecimen, loadCatalogue, removeSpecimen, saveCatalogue, setCollectionEvent, setSpecimenId, specimenFromRecord, specimensFromCsv, upsert, type CollectionEvent } from './catalogue';
import { createEventsManager } from './eventsManager';
import { asCollection, type EventFile } from './eventsStore';
import { eventSeed, linkRecords, linkSummary } from './eventLinks';
import { cleanDate, collectionOf, isCaptive, setCaptive, setCollection, setCollectionPosition, completeCollectionPlaces } from './captivity';
import { clearManualPosition, formatLatLon, isManualPosition, parseLatLon, setPosition } from './position';
import { forgetSpecies, rememberSpecies, speciesChoices } from './speciesMemory';
import { applyTaxonomy, completeTaxonomy, gbifUrl, needsTaxonomy, parseMatch, setSpecies, type TaxonMatch } from './taxonomy';
import { parseRecord } from './records';
import { createSpectrogram, decodeAudioBase64, mimeForExt } from './spectrogram';
import type { FieldRecord, Pair, WavInfo } from './types';

// ---------------------------------------------------------------- state
const state = {
  fieldRoots: [] as string[],
  audioRoots: [] as string[],
  records: new Map<string, FieldRecord>(),
  // records made from WAVs' own GUANO metadata, by WAV path (kept, so what "Complete missing
  // data" adds to them survives the next pairing); null: the WAV has none
  ownRecords: new Map<string, FieldRecord | null>(),
  wavs: new Map<string, WavInfo>(),
  pairs: [] as Pair[],
  orphans: [] as WavInfo[],
  tzGuessH: 0,
  names: new Map<string, string>(),
  selected: null as string | null,
  // several records chosen together (Ctrl/⌘-click, Shift-click); empty or one: just `selected`
  picked: new Set<string>(),
  filter: 'all' as 'all' | 'issues' | 'voice',
  format: loadFormat(),
};
// audio loaded per step, for the spectrogram: 60 s, or fewer seconds at high sample rates so a
// step stays near 12 million samples (31 s at 384 kHz: a whole Echo Meter file)
const WINDOW_S = 60;
const WINDOW_SAMPLES = 12_000_000;
const windowS = () => {
  const rate = state.wavs.get(audioWin.path)?.sampleRate || 48000;
  return Math.min(WINDOW_S, Math.max(5, Math.floor(WINDOW_SAMPLES / rate)));
};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
let lastStatus: { key: string; vars?: Record<string, string | number> } = { key: '' };
/** status line: an English key (translated, and again when the language changes) */
const status = (key: string, vars?: Record<string, string | number>) => {
  lastStatus = { key, vars };
  $('status').textContent = key ? t(key, vars) : '';
};
const num = (v: number, d = 1) => v.toLocaleString(getLang(), { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtS = (s: number) => (Math.abs(s) >= 3600 ? num(s / 3600, 2) + ' h' : Math.abs(s) >= 60 ? num(s / 60) + ' min' : num(s) + ' s');
const signed = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n);
const pad = (n: number) => (n < 10 ? '0' : '') + n;
const wallClock = (ms: number | null) => {
  if (ms === null) return '—';
  const d = new Date(ms);
  return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':' + pad(d.getUTCSeconds());
};
const dirOf = (p: string) => p.replace(/[\\/][^\\/]*$/, '');
const open = (p: string) => {
  if (isTauri()) void openPath(p);
};

/** an issue, in the interface language */
function issueText(i: Issue): string {
  switch (i.code) {
    case 'no-position':
      return t('no position');
    case 'no-audio':
      return t('no audio');
    case 'audio-not-found':
      return t('audio {file} not found', { file: String(i.value) });
    case 'wav-error':
      return t('WAV: {error}', { error: String(i.value) });
    case 'no-bext':
      return t('the WAV has no recording time (bext)');
    case 'time-zone':
      return t('recorder time zone off by {h} h', { h: signed(i.value as number) });
    case 'clock':
      return t('clocks differ by {s} s', { s: signed(i.value as number) });
    case 'name-other-time':
      return t('same file name, but recorded at another time');
  }
}
const howText = (p: Pair) => ({ phone: t('phone recording'), name: t('by file name'), time: t('by time'), own: t('own metadata (GUANO)'), none: '' })[p.how];

const map = createMap($('map'), (id) => select(id, false));
const spec = createSpectrogram($('spectrogram') as HTMLCanvasElement, $('spec-status'), $('waveform') as HTMLCanvasElement, $('timeaxis') as HTMLCanvasElement);

// ---------------------------------------------------------------- loading
async function addFolder(kind: 'field' | 'audio') {
  if (!isTauri() && !isDemo()) return status('Run inside the desktop app (npm run tauri dev).');
  const last = kind === 'field' ? state.fieldRoots.at(-1) : state.audioRoots.at(-1);
  const path = await pickFolder(kind === 'field' ? t('Folder with Rthoptera Field records') : t('Folder with the recorder’s audio (e.g. a copy of the MixPre card)'), last ?? null);
  if (!path) return;
  status('Reading {path}…', { path });
  let scan = await scanFolder(path);
  // Field shares each record as a .zip: offer to unpack those not unpacked yet
  const packed = scan.zips.filter((z) => !scan.records.some((r) => r.dir === z.replace(/\.zip$/i, '')));
  if (packed.length && (await ask(t('{n} .zip file(s) found (Rthoptera Field shares records as zips). Unpack them into folders next to them? The zips are kept.', { n: packed.length })))) {
    status('Unpacking {n} zip file(s)…', { n: packed.length });
    await extractZips(packed);
    scan = await scanFolder(path);
  }
  let nRec = 0;
  for (const f of scan.records) {
    const r = parseRecord(f);
    if (r && !state.records.has(r.id)) {
      state.records.set(r.id, r);
      nRec++;
    }
  }
  let nWav = 0;
  for (const w of scan.wavs) {
    if (!state.wavs.has(w.path)) {
      state.wavs.set(w.path, w);
      nWav++;
    }
  }
  const shown = scan.root || path;
  (kind === 'field' ? state.fieldRoots : state.audioRoots).push(shown);
  // recordings of specimens in the catalogue get what is known of them (only empty fields)
  if (nRec) applyCatalogue([...state.records.values()], (catalogue = loadCatalogue()), events);
  repair(true);
  const counts = { path: shown, r: nRec, w: nWav };
  if (kind === 'field' && !nRec) status('{path}: {r} record(s) and {w} WAV file(s) added. No Rthoptera Field records found there.', counts);
  else status('{path}: {r} record(s) and {w} WAV file(s) added.', counts);
}

function repair(fit: boolean) {
  const records = [...state.records.values()].sort((a, b) => (a.startNaiveMs ?? 0) - (b.startNaiveMs ?? 0));
  const own = (w: WavInfo) => {
    if (!state.ownRecords.has(w.path)) state.ownRecords.set(w.path, w.guano ? recordFromGuano(w) : null);
    return state.ownRecords.get(w.path) ?? null;
  };
  const res = pairAll(records, [...state.wavs.values()], DEFAULT_OPTIONS, own);
  state.pairs = res.pairs;
  state.orphans = res.orphans;
  state.tzGuessH = res.tzGuessH;
  state.names = uniqueNames(state.format, state.pairs);
  map.setPairs(state.pairs, fit);
  if (state.selected && !state.pairs.some((p) => p.record.id === state.selected)) state.selected = null;
  const ids = new Set(state.pairs.map((p) => p.record.id));
  for (const id of [...state.picked]) if (!ids.has(id)) state.picked.delete(id);
  renderAll();
  ($('btn-export') as HTMLButtonElement).disabled = !state.pairs.length;
  ($('btn-complete') as HTMLButtonElement).disabled = !state.pairs.length;
}

function renderAll() {
  renderSources();
  renderList();
  renderDock();
}

// ---------------------------------------------------------------- list
function renderSources() {
  const line = (label: string, roots: string[]) =>
    roots.length ? `<p><b>${esc(label)}</b> ${roots.map((r) => `<a href="#" data-open="${esc(r)}">${esc(r)}</a>`).join(', ')}</p>` : '';
  $('sources').innerHTML = line(t('Field:'), state.fieldRoots) + line(t('Audio:'), state.audioRoots);
  const nPaired = state.pairs.filter((p) => p.wav).length;
  const nIssues = state.pairs.filter((p) => p.issues.length).length;
  const nVoice = state.pairs.filter(hasVoiceNote).length;
  const nCaptive = state.pairs.filter((p) => isCaptive(p.record)).length;
  $('summary').textContent = state.pairs.length
    ? t('{n} records · {a} with audio · {i} needing attention', { n: state.pairs.length, a: nPaired, i: nIssues }) +
      (nVoice ? ' · ' + t('{n} with a voice note', { n: nVoice }) : '') +
      (nCaptive ? ' · ' + t('{n} in captivity', { n: nCaptive }) : '') +
      (state.tzGuessH ? ' · ' + t('recorder clock {h} h from the phone', { h: signed(state.tzGuessH) }) : '')
    : '';
}

// a voice note: Field's own (a file in the record's folder) or one an Echo Meter keeps in the WAV
const hasVoiceNote = (p: Pair) => !!p.record.voiceNote || !!p.wav?.embeddedNote;
// the mark in the list: 🎙, or 🎙✓ once the note is transcribed
function voiceMark(p: Pair): string {
  if (!hasVoiceNote(p)) return '';
  const done = !!voiceNoteText(p.record);
  return ` <span class="voice-mark${done ? ' done' : ''}" title="${esc(done ? t('Voice note, transcribed') : t('Voice note'))}">🎙${done ? '✓' : ''}</span>`;
}

function badge(p: Pair) {
  const s = pinState(p);
  const how = howText(p);
  return `<span class="badge ${s}">${esc(s === 'none' ? t('no audio') : s === 'issue' ? t('check') : t('paired'))}</span>${how ? `<span class="how">${esc(how)}</span>` : ''}`;
}

const shownPairs = () => state.pairs.filter((p) => state.filter === 'all' || (state.filter === 'issues' ? p.issues.length : hasVoiceNote(p)));
const isPicked = (id: string) => (state.picked.size > 1 ? state.picked.has(id) : id === state.selected);

function renderList() {
  const shown = shownPairs();
  $('list').innerHTML = shown
    .map((p) => {
      const r = p.record;
      return `<li data-id="${esc(r.id)}" class="${isPicked(r.id) ? 'sel' : ''}">
        <div class="li-top"><span class="li-time">${esc(wallClock(r.startNaiveMs))}</span>${badge(p)}</div>
        <div class="li-name">${esc(state.names.get(r.id))}</div>
        <div class="li-sub">${esc([r.locality, r.species].filter(Boolean).join(' · '))}</div>
        <div class="li-sub">${p.wav ? '♪ ' + esc(p.wav.name) : ''}${voiceMark(p)}${p.issues.length ? ' <span class="warn">' + esc(p.issues.map(issueText).join('; ')) + '</span>' : ''}</div>
      </li>`;
    })
    .join('');
  const ob = $('orphans-box') as HTMLDetailsElement;
  ob.hidden = !state.orphans.length;
  $('orphans-title').textContent = t('{n} WAV file(s) with no Field record', { n: state.orphans.length });
  $('orphans').innerHTML = state.orphans
    .map((w) => {
      const tm = wavNaiveMs(w);
      return `<li title="${esc(w.path)}">${esc(w.name)} <span class="muted">${tm === null ? esc(t('no time')) : esc(wallClock(tm))} · ${fmtS(w.durationS)}</span></li>`;
    })
    .join('');
}

// a click chooses one record; Ctrl/⌘-click adds or removes one; Shift-click takes the range from
// the last one chosen (to link several recordings to a collection event at once)
$('list').addEventListener('mousedown', (e) => {
  if (e.shiftKey) e.preventDefault(); // no text selection
});
$('list').addEventListener('click', (e) => {
  const li = (e.target as HTMLElement).closest('li[data-id]') as HTMLElement | null;
  if (!li) return;
  const id = li.dataset.id!;
  if (e.shiftKey && state.selected) {
    const ids = shownPairs().map((p) => p.record.id);
    const a = ids.indexOf(state.selected);
    const b = ids.indexOf(id);
    if (a >= 0 && b >= 0) {
      state.picked = new Set(ids.slice(Math.min(a, b), Math.max(a, b) + 1));
      return afterPick();
    }
  }
  if (e.ctrlKey || e.metaKey) {
    if (!state.picked.size && state.selected) state.picked.add(state.selected);
    if (state.picked.has(id)) state.picked.delete(id);
    else {
      state.picked.add(id);
      state.selected = id; // where a Shift-click range starts
    }
    return afterPick();
  }
  state.picked.clear();
  select(id, true);
});

function afterPick() {
  groupNote = '';
  if (state.picked.size === 1) {
    const only = [...state.picked][0];
    state.picked.clear();
    return select(only, true);
  }
  if (!state.picked.size) state.selected = null;
  else if (state.selected && !state.picked.has(state.selected)) state.selected = [...state.picked].pop()!;
  renderList();
  renderDock();
}

document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  const typing = (e.target as HTMLElement).closest('input, textarea, select');
  if (e.key === 'Escape' && state.picked.size > 1 && !pickingFor && !collectionPickFor) {
    const keep = state.selected;
    state.picked.clear();
    if (keep) select(keep, false);
    else afterPick();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && !typing && state.pairs.length) {
    e.preventDefault(); // all the records shown in the list
    state.picked = new Set(shownPairs().map((p) => p.record.id));
    afterPick();
  }
});
$('sources').addEventListener('click', (e) => {
  const a = (e.target as HTMLElement).closest('a[data-open]') as HTMLElement | null;
  if (a) {
    e.preventDefault();
    open(a.dataset.open!);
  }
});
document.querySelectorAll<HTMLInputElement>('input[name=filter]').forEach((el) =>
  el.addEventListener('change', () => {
    state.filter = el.value as 'all' | 'issues' | 'voice';
    renderList();
  }),
);

// ---------------------------------------------------------------- selection / dock
let audioWin = { start: 0, fileDur: 0, path: '', channel: 0, loadedS: 0 };
let loadSeq = 0;
let dockShown: string | null = null; // the record whose audio is loaded

function select(id: string, pan: boolean) {
  // another record chosen while picking a position: the pick is for the old one, so it stops
  if ((pickingFor && pickingFor !== id) || (collectionPickFor && collectionPickFor !== id)) {
    pickingFor = collectionPickFor = null;
    map.pick(null);
  }
  state.selected = id;
  map.select(id, pan);
  renderList();
  renderDock();
  document.querySelector('#list li.sel')?.scrollIntoView({ block: 'nearest' });
}

function fact(label: string, value: string) {
  return value ? `<dt>${esc(label)}</dt><dd>${value}</dd>` : '';
}

function renderDock() {
  const group = state.picked.size > 1;
  $('dock-group').hidden = !group;
  if (group) {
    $('dock-empty').hidden = true;
    $('dock-body').hidden = true;
    if (dockShown !== null) spec.stop();
    dockShown = null;
    showAudio(null);
    renderGroup();
    return;
  }
  const p = state.pairs.find((x) => x.record.id === state.selected);
  $('dock-empty').hidden = !!p;
  $('dock-body').hidden = !p;
  if (!p) {
    if (dockShown !== null) spec.stop();
    dockShown = null;
    showAudio(null);
    return;
  }
  const r = p.record;
  const w = p.wav;
  $('dock-kicker').textContent = r.name + (r.mode === 'phone' ? ' · ' + t('phone recording') : '');
  $('dock-title').textContent = state.names.get(r.id) ?? r.name;

  let issues = '';
  if (p.tzShiftH && w) {
    issues += `<div class="banner warn-banner"><b>${esc(t('Recorder time zone off by {h} h.', { h: signed(p.tzShiftH) }))}</b>
      ${esc(t('The WAV says it was recorded at {wav}, the phone says {phone}.', { wav: wallClock(wavNaiveMs(w)), phone: wallClock(r.startNaiveMs) }))}
      ${esc(t("On export, the copy's recording time (bext / iXML) is moved by {h} h to match; the original file is not changed.", { h: signed(-p.tzShiftH) }))}</div>`;
  }
  const other = p.issues.filter((i) => i.code !== 'time-zone');
  if (other.length) issues += `<div class="banner">${other.map((i) => esc(issueText(i))).join('<br>')}</div>`;
  $('dock-issues').innerHTML = issues;
  renderSpecies(r);
  renderPosition(r);
  renderCaptivity(r);

  const fr = (r.raw && r.raw.field_record) || {};
  // values filled in by "Complete missing data" are marked as looked up
  const src = (fr.completed_online && fr.completed_online.sources) || {};
  const lu = (...keys: string[]) => (keys.some((k) => src[k]) ? ` <span class="muted">(${esc(t('looked up'))})</span>` : '');
  const place = [r.locality, r.country].filter(Boolean).join(', ');
  const coords = r.lat !== null && r.lon !== null ? r.lat.toFixed(5) + ', ' + r.lon.toFixed(5) + (r.elevationM !== null ? ' · ' + r.elevationM + ' m' : '') : '';
  const cloud = typeof fr.cloud_cover_pct === 'number' ? t('{n} % cloud cover', { n: fr.cloud_cover_pct }) : '';
  const weather = [fr.weather, cloud].filter(Boolean).join(' · ');
  $('dock-facts').innerHTML =
    fact(p.how === 'own' ? t('Recorded') : t('Recorded (phone)'), esc(wallClock(r.startNaiveMs)) + (r.tzOffsetMin !== null ? ` <span class="muted">UTC${signed(r.tzOffsetMin / 60)}</span>` : '')) +
    fact(t('Place'), place ? esc(place) + lu('country', 'locality', 'country_iso3') : '') +
    fact(t('Position'), coords ? esc(coords) + lu('elevation_m') : '') +
    fact(t('Weather'), weather ? esc(weather) + lu('weather', 'cloud_cover_pct') : '') +
    fact(t('Temperature'), r.tempC !== null ? esc(num(r.tempC) + ' °C') + lu('temp_c') : '') +
    fact(t('Recorder'), esc([r.recorder, r.microphone].filter(Boolean).join(' · '))) +
    fact(t('Recorder file'), esc(r.recorderFile ?? '')) +
    (w
      ? fact(t('Audio'), `${esc(w.name)}<br><span class="muted">${num(w.sampleRate / 1000, w.sampleRate % 1000 ? 1 : 0)} kHz · ${w.bits}-bit${w.format === 3 ? ' float' : ''} · ${w.channels} ch · ${fmtS(w.durationS)}</span>`) +
        fact(t('WAV time'), esc(wallClock(wavNaiveMs(w))) + (p.deltaS !== null && p.how !== 'phone' && p.how !== 'own' ? ` <span class="muted">(${esc(t('{d} from the phone', { d: (p.deltaS >= 0 ? '+' : '') + fmtS(p.deltaS) }))})</span>` : '')) +
        fact(t('Paired'), esc({ phone: t('phone recording'), name: t('by the recorder file name'), time: t('by time'), own: t("no Field record: from the WAV's own metadata (GUANO)"), none: '' }[p.how])) +
        fact(t('Take'), esc([w.ixml?.project, w.ixml?.scene, w.ixml?.take].filter(Boolean).join(' / ')))
      : '') +
    fact(t('Notes'), esc(r.notes).replace(/\n/g, '<br>'));

  // audio (the bar under the map): reloaded only when another record is chosen
  showAudio(w);
  if (w && dockShown !== r.id) {
    spec.stop();
    syncPlay();
    audioWin = { start: 0, fileDur: w.durationS, path: w.path, channel: 0, loadedS: 0 };
    fillChannels(w);
    void loadWindow();
  } else if (w) fillChannels(w);
  if (dockShown !== r.id) void renderExtras(r, w);
  else renderExtrasText();
  dockShown = r.id;
}

// ---------------------------------------------------------------- a position for a record without one
// Typed (as copied from a map or a GPS, decimal or degrees-minutes-seconds) or picked on the map.
// Marked as set by hand; it can then be changed or removed. Complete missing data uses it.
let pickingFor: string | null = null; // the record waiting for a click on the map
let positionNote: { id: string; html: string } | null = null;

function renderPosition(r: FieldRecord) {
  const box = $('dock-position');
  const manual = isManualPosition(r);
  if (r.lat !== null && r.lon !== null && !manual) {
    box.innerHTML = '';
    return;
  }
  const picking = pickingFor === r.id;
  const note = positionNote && positionNote.id === r.id ? positionNote.html : '';
  box.innerHTML = `<p class="label">${esc(manual ? t('Position (set by hand)') : t('No position: add one'))}</p>
    <div class="row"><input id="pos-input" type="text" spellcheck="false" placeholder="-33.47643, -70.93716" value="${esc(manual ? formatLatLon({ lat: r.lat!, lon: r.lon! }) : '')}" />
    <button type="button" class="btn small" id="pos-set">${esc(t('Set'))}</button>
    <button type="button" class="btn small${picking ? ' accent' : ''}" id="pos-pick">${esc(picking ? t('Cancel') : t('Pick on the map'))}</button></div>
    ${picking ? `<p class="taxon">${esc(t('Click the place on the map. Esc cancels.'))}</p>` : `<p class="taxon">${esc(t('Decimal degrees (as Google Maps copies them) or degrees, minutes and seconds.'))}${manual ? ` <a href="#" id="pos-remove">${esc(t('Remove the position'))}</a>` : ''}</p>`}
    ${note}`;
  const input = $('pos-input') as HTMLInputElement;
  const apply = () => {
    const p = parseLatLon(input.value);
    if (!p) {
      positionNote = { id: r.id, html: `<p class="taxon warn">${esc(t('Not a position: write latitude and longitude, e.g. -33.47643, -70.93716.'))}</p>` };
      renderPosition(r);
      return;
    }
    positionChanged(r, () => setPosition(r, p, new Date().toISOString()));
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') apply();
  });
  $('pos-set').addEventListener('mousedown', (e) => e.preventDefault()); // keep the typed text (see sp-gbif)
  $('pos-set').addEventListener('click', apply);
  $('pos-pick').addEventListener('click', () => {
    if (pickingFor === r.id) return stopPicking();
    pickingFor = r.id;
    positionNote = null;
    map.pick((lat, lon) => {
      pickingFor = null;
      positionChanged(r, () => setPosition(r, { lat, lon }, new Date().toISOString()));
    });
    renderPosition(r);
  });
  box.querySelector('#pos-remove')?.addEventListener('click', (e) => {
    e.preventDefault();
    positionChanged(r, () => clearManualPosition(r));
  });
}

function stopPicking() {
  pickingFor = collectionPickFor = null;
  map.pick(null);
  const r = state.selected ? state.pairs.find((p) => p.record.id === state.selected)?.record : null;
  if (r) {
    renderPosition(r);
    renderCaptivity(r);
  }
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && (pickingFor || collectionPickFor)) stopPicking();
});

// the map, the list (the "no position" message), the names and the panel follow
function positionChanged(r: FieldRecord, change: () => unknown) {
  change();
  positionNote = null;
  repair(false);
  if (r.lat !== null && r.lon !== null) map.select(r.id, true);
}

// ---------------------------------------------------------------- recorded in captivity
// A captive animal recorded indoors, far from where it was collected: the record keeps where the
// sound was recorded; the specimen gets its collection origin. No outdoor weather or temperature is
// looked up for it (captivity.ts); the room temperature is typed here.
let collectionPickFor: string | null = null;
let eventNote: { id: string; text: string } | null = null;

/** The temperature (room or outdoor), typed (null removes it). A typed value replaces an estimate
 *  looked up online, and "Complete missing data" never overwrites it. */
function setRoomTemp(r: FieldRecord, n: number | null) {
  const j = r.raw || (r.raw = {});
  const rs = (j.recording_session = j.recording_session || {});
  const fr = (j.field_record = j.field_record || {});
  r.tempC = rs.temp_c = n === null ? null : Math.round(n * 10) / 10;
  if (n === null) delete fr.temperature_source;
  else fr.temperature_source = 'manual';
  // no longer the Open-Meteo estimate: drop its "looked up" mark
  const src = fr.completed_online && fr.completed_online.sources;
  if (src) delete src.temp_c;
}

/** The temperature row: the room temperature for a captive record, the air temperature otherwise. */
function tempRow(id: string, captive: boolean, value: string, placeholder: string) {
  return `<div class="row"><span class="cap-label">${esc(captive ? t('Room temperature (°C)') : t('Air temperature (°C)'))}</span><input id="${id}" type="text" inputmode="decimal" value="${value}" placeholder="${placeholder}" /></div>`;
}

/** A typed temperature: a number (°C), null for an empty field, undefined when not one. */
function typedTemp(v: string): number | null | undefined {
  const x = v.trim().replace(',', '.');
  if (x === '') return null;
  const n = parseFloat(x);
  return isFinite(n) && n > -40 && n < 60 ? n : undefined;
}

function renderCaptivity(r: FieldRecord) {
  const box = $('dock-captivity');
  const on = isCaptive(r);
  const c = collectionOf(r);
  const picking = collectionPickFor === r.id;
  let html = `<div class="row"><span class="cap-label">${esc(t('Collection event'))}</span><input id="cap-event" type="text" spellcheck="false" list="dl-events" value="${esc(collectionEventOf(r))}" placeholder="NAH-01" />
        ${collectionEventOf(r).trim() ? `<button type="button" class="btn small" id="cap-event-save">${esc(findEvent(collectionEventOf(r), events) ? t('Open the event') : t('Make this collection event…'))}</button>` : `<button type="button" class="btn small" id="cap-event-new" title="${esc(t('A new collection event, with its code made automatically; this record is linked to it once it is saved'))}">${esc(t('New collection event…'))}</button>`}</div>
      ${eventsDatalist('dl-events')}
      ${eventNote && eventNote.id === r.id ? `<p class="taxon">${esc(eventNote.text)}</p>` : ''}
      <label class="check"><input type="checkbox" id="cap-on"${on ? ' checked' : ''} /> ${esc(t('Recorded in captivity (indoors, away from where it was collected)'))}</label>`;
  const estimated = !on && r.tempC !== null && (r.raw?.field_record?.temperature_source === 'open-meteo-history');
  if (on) html += `<p class="taxon">${esc(t('No outdoor weather or temperature is looked up for this record: type the room temperature.'))}</p>`;
  html += tempRow('cap-temp', on, r.tempC === null ? '' : esc(r.tempC), on ? '24.5' : '18.5');
  if (estimated) html += `<p class="taxon">${esc(t('An estimate looked up online; type the measured temperature to replace it.'))}</p>`;
  if (on) {
    const coords = c.lat !== null && c.lon !== null ? formatLatLon({ lat: c.lat, lon: c.lon }) : '';
    html += `<p class="label">${esc(t('Where the specimen was collected'))}</p>
      <div class="row"><input id="cap-pos" type="text" spellcheck="false" placeholder="-33.47643, -70.93716" value="${esc(coords)}" />
        <button type="button" class="btn small" id="cap-pos-set">${esc(t('Set'))}</button>
        <button type="button" class="btn small${picking ? ' accent' : ''}" id="cap-pos-pick">${esc(picking ? t('Cancel') : t('Pick on the map'))}</button></div>
      ${picking ? `<p class="taxon">${esc(t('Click the place on the map. Esc cancels.'))}</p>` : ''}
      <div class="cap-grid">
        <span class="cap-label">${esc(t('Locality'))}</span><input data-c="locality" type="text" value="${esc(c.locality)}" placeholder="${esc(t('looked up from the coordinates'))}" />
        <span class="cap-label">${esc(t('Country'))}</span><input data-c="country" type="text" value="${esc(c.country)}" />
        <span class="cap-label">${esc(t('Collection date'))}</span><input data-c="date" type="text" value="${esc(c.date)}" placeholder="2024-01-07" />
        <span class="cap-label">${esc(t('Collector'))}</span><input data-c="collector" type="text" value="${esc(c.collector)}" />
      </div>`;
  }
  box.innerHTML = html;
  const after = () => {
    renderSources(); // the summary counts captive records
    map.setPairs(state.pairs, false); // captive pins are drawn hollow
    map.select(r.id, false);
  };
  $('cap-on').addEventListener('change', (e) => {
    setCaptive(r, (e.target as HTMLInputElement).checked);
    renderDock();
    after();
  });
  wireEventRow(r);
  const tIn = $('cap-temp') as HTMLInputElement;
  tIn.addEventListener('change', () => {
    const n = typedTemp(tIn.value);
    if (n === undefined) return void tIn.classList.add('bad');
    tIn.classList.remove('bad');
    setRoomTemp(r, n);
    renderDock();
  });
  tIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') tIn.blur();
  });
  if (!on) return;
  const pos = $('cap-pos') as HTMLInputElement;
  const applyPos = () => {
    const v = pos.value.trim();
    const p = v ? parseLatLon(v) : null;
    if (v && !p) {
      pos.classList.add('bad');
      return;
    }
    setCollectionPosition(r, p);
    renderCaptivity(r);
  };
  pos.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') applyPos();
  });
  $('cap-pos-set').addEventListener('mousedown', (e) => e.preventDefault()); // keep the typed text
  $('cap-pos-set').addEventListener('click', applyPos);
  $('cap-pos-pick').addEventListener('click', () => {
    if (collectionPickFor === r.id) return stopPicking();
    pickingFor = null;
    collectionPickFor = r.id;
    map.pick((lat, lon) => {
      collectionPickFor = null;
      setCollectionPosition(r, { lat, lon });
      renderCaptivity(r);
    });
    renderCaptivity(r);
  });
  box.querySelectorAll<HTMLInputElement>('input[data-c]').forEach((el) =>
    el.addEventListener('change', () => {
      const k = el.dataset.c as 'locality' | 'country' | 'date' | 'collector';
      if (k === 'date') {
        const d = cleanDate(el.value);
        if (d === null) {
          el.classList.add('bad');
          return;
        }
        el.classList.remove('bad');
        setCollection(r, { date: d });
      } else setCollection(r, { [k]: el.value });
    }),
  );
}

// the collection event: a known code gives the site; a new one can be made from the record
// (where it was made, or where its specimen was collected, and when)
function eventsDatalist(id: string) {
  return `<datalist id="${id}">${events.map((e) => `<option value="${esc(e.code)}">${esc([e.collection.locality, e.collection.date].filter(Boolean).join(' · '))}</option>`).join('')}</datalist>`;
}

function wireEventRow(r: FieldRecord) {
  const evIn = $('cap-event') as HTMLInputElement;
  evIn.addEventListener('change', () => {
    if (!setCollectionEvent(r, evIn.value)) return;
    const filled = applyEvent(r, findEvent(collectionEventOf(r), events));
    eventNote = filled.length ? { id: r.id, text: t('Filled from the collection event: {what}', { what: filled.map(fieldLabel).join(', ') }) } : null;
    renderCaptivity(r);
  });
  evIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') evIn.blur();
  });
  const evSave = document.getElementById('cap-event-save');
  evSave?.addEventListener('mousedown', (e) => e.preventDefault()); // keep the typed code
  evSave?.addEventListener('click', () => {
    setCollectionEvent(r, evIn.value);
    const code = collectionEventOf(r).trim();
    if (!code) return;
    if (findEvent(code, events)) return void evManager.show(code);
    // a new event, started from what this record says about where it was collected
    void evManager.show(null, { ...eventSeed([r]), code });
  });
  document.getElementById('cap-event-new')?.addEventListener('click', () => {
    // a new event (automatic code) started from this record; once saved, the record carries its code
    void evManager.show(null, eventSeed([r]), (code) => {
      setCollectionEvent(r, code);
      const filled = applyEvent(r, findEvent(code, events));
      eventNote = { id: r.id, text: t('Linked to the new collection event {code}.', { code }) + (filled.length ? ' ' + t('Filled from the collection event: {what}', { what: filled.map(fieldLabel).join(', ') }) : '') };
      afterCatalogue();
    });
  });
}

// ---------------------------------------------------------------- several records at once
let groupNote = '';
const pickedRecords = () => state.pairs.filter((p) => state.picked.has(p.record.id)).map((p) => p.record);

function renderGroup() {
  const rs = pickedRecords();
  const sum = linkSummary(rs);
  const one = sum.length === 1 ? sum[0].code : '';
  const nCap = rs.filter(isCaptive).length;
  const temps = new Set(rs.map((r) => r.tempC));
  const box = $('dock-group');
  box.innerHTML = `<p class="dock-kicker">${esc(t('Several recordings'))}</p>
    <h2>${esc(t('{n} recordings selected', { n: rs.length }))}</h2>
    <p class="taxon">${esc(t('Ctrl-click (⌘-click on a Mac) adds or removes a recording, Shift-click takes a range, Ctrl+A all those in the list. Esc clears the selection.'))}</p>
    <div class="species-box">
      <p class="label">${esc(t('Collection event'))}</p>
      <p class="taxon">${sum.map((x) => (x.code ? `<b>${esc(x.code)}</b>: ${x.n}` : esc(t('no event: {n}', { n: x.n })))).join(' · ')}</p>
      <div class="row"><input id="grp-event" type="text" spellcheck="false" list="dl-grp-events" value="${esc(one)}" placeholder="CHL-20240103-01" />
        <button type="button" class="btn small" id="grp-link">${esc(t('Link them all'))}</button></div>
      ${eventsDatalist('dl-grp-events')}
      <div class="row"><button type="button" class="btn small" id="grp-new" title="${esc(t("Their positions become the event's points, and their times its start and end; once saved, they are all linked to it"))}">${esc(t('New collection event from these…'))}</button>
        ${sum.some((x) => x.code) ? `<button type="button" class="btn small ghost" id="grp-unlink">${esc(t('Remove their link'))}</button>` : ''}</div>
      ${groupNote ? `<p class="taxon">${esc(groupNote)}</p>` : ''}
    </div>
    <div class="species-box captive-box">
      <label class="check"><input type="checkbox" id="grp-captive"${nCap === rs.length ? ' checked' : ''} /> ${esc(t('Recorded in captivity (indoors, away from where it was collected)'))}</label>
      ${nCap && nCap < rs.length ? `<p class="taxon">${esc(t('{k} of the {n} in captivity; check the box for all of them.', { k: nCap, n: rs.length }))}</p>` : ''}
      ${
        nCap === rs.length
          ? `<p class="taxon">${esc(t('No outdoor weather or temperature is looked up for these recordings: type the room temperature.'))}</p>`
          : ''
      }
      ${tempRow('grp-temp', nCap === rs.length, temps.size === 1 && [...temps][0] !== null ? esc([...temps][0]) : '', temps.size > 1 ? esc(t('several')) : nCap === rs.length ? '24.5' : '18.5')}
      ${nCap === rs.length ? `<p class="taxon">${esc(t("Where each specimen was collected is set in its own record's panel, or by a collection event."))}</p>` : ''}
    </div>`;
  const cap = $('grp-captive') as HTMLInputElement;
  cap.indeterminate = nCap > 0 && nCap < rs.length;
  cap.addEventListener('change', () => {
    for (const r of rs) setCaptive(r, cap.checked);
    groupNote = '';
    afterCatalogue(); // the summary, the hollow pins on the map, this panel
  });
  const temp = document.getElementById('grp-temp') as HTMLInputElement | null;
  temp?.addEventListener('change', () => {
    const n = typedTemp(temp.value);
    if (n === undefined) return void temp.classList.add('bad');
    temp.classList.remove('bad');
    for (const r of rs) setRoomTemp(r, n);
    renderDock();
  });
  temp?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') temp.blur();
  });
  const input = $('grp-event') as HTMLInputElement;
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') link();
  });
  const link = () => {
    const code = input.value.trim().replace(/\s+/g, ' ');
    if (!code) return input.focus();
    const known = findEvent(code, events);
    const n = linkRecords(rs, known ? known.code : code, events);
    groupNote =
      t('{n} recording(s) linked to {code}.', { n, code: known ? known.code : code }) +
      (known ? '' : ' ' + t('There is no collection event {code} yet: make it to give them its site and dates.', { code }));
    afterCatalogue();
  };
  $('grp-link').addEventListener('mousedown', (e) => e.preventDefault()); // keep the typed code
  $('grp-link').addEventListener('click', link);
  document.getElementById('grp-unlink')?.addEventListener('click', () => {
    const n = linkRecords(rs, '', events);
    groupNote = t('The link to a collection event was removed from {n} recording(s); what it filled in stays.', { n });
    afterCatalogue();
  });
  $('grp-new').addEventListener('click', () => {
    void evManager.show(null, eventSeed(rs), (code) => {
      const n = linkRecords(rs, code, events);
      groupNote = t('{n} recording(s) linked to the new collection event {code}.', { n, code });
      afterCatalogue();
    });
  });
}

// ---------------------------------------------------------------- species and taxonomy (GBIF)
// The species is typed here (it goes into the exported copy; the original record is not
// changed). "Check with GBIF" fills the order and family, and offers a corrected spelling or
// the accepted name of a synonym, which is taken only when chosen.
let speciesNote: { id: string; html: string } | null = null; // the last GBIF answer, per record
let speciesMatch: { id: string; m: TaxonMatch } | null = null;

function taxonLine(r: FieldRecord): string {
  const sp = (r.raw && r.raw.specimen) || {};
  if (!r.order && !r.family) return '';
  return `<p class="taxon">${esc(t('Order'))} <b>${esc(r.order || '—')}</b> · ${esc(t('Family'))} <b>${esc(r.family || '—')}</b>${sp.gbif_key ? ` <span class="muted">(GBIF ${esc(sp.gbif_key)})</span>` : ''}</p>`;
}

// the species already confirmed with GBIF, as buttons (the most recently used first)
function speciesChips(r: FieldRecord): string {
  const ks = speciesChoices(r.species);
  if (!ks.length) return '';
  return `<div class="chips" aria-label="${esc(t('Species used before'))}">${ks
    .map(
      (k) =>
        `<button type="button" class="chip" data-known="${esc(k.name)}" title="${esc([k.match.scientificName, [k.match.order, k.match.family].filter(Boolean).join(' › ')].filter(Boolean).join(' · '))}"><i>${esc(k.name)}</i><span class="chip-x" data-forget title="${esc(t('Remove from the list'))}">×</span></button>`,
    )
    .join('')}</div>`;
}

// ---------------------------------------------------------------- specimen ID and the catalogue
let catalogue = loadCatalogue();
// the collection events, kept as files in their folder (eventsStore.ts), managed in their own window
let events: CollectionEvent[] = [];
const asCatalogueEvent = (f: EventFile): CollectionEvent => {
  const { extra, ...collection } = asCollection(f);
  return { code: f.code, collection, extra };
};
const evManager = createEventsManager({
  onChange: (files) => {
    events = files.map(asCatalogueEvent);
    // the recordings carrying an event's code get what it now says (only empty fields)
    if (state.pairs.length && applyCatalogue(state.pairs.map((p) => p.record), catalogue, events).length) afterCatalogue();
    else if (state.selected) renderDock();
  },
  linkedCount: (code) => state.pairs.filter((p) => collectionEventOf(p.record).trim().toLowerCase() === code.trim().toLowerCase()).length,
  fetchJson: (url) => fetchJson(url),
});
void evManager.reload(); // the events folder, read at start
$('btn-events').addEventListener('click', () => void evManager.show());
let specimenNote: { id: string; text: string } | null = null;

function specimenRow(r: FieldRecord): string {
  const inCat = !!findSpecimen(r.specimenId, catalogue);
  const note = specimenNote && specimenNote.id === r.id ? `<p class="taxon">${esc(specimenNote.text)}</p>` : '';
  return `<p class="label">${esc(t('Specimen ID'))}</p>
    <div class="spec-row"><input id="spec-id" type="text" spellcheck="false" value="${esc(r.specimenId)}" placeholder="CON-021" />
    ${r.specimenId.trim() ? `<button type="button" class="btn small" id="spec-save">${esc(inCat ? t('Update in the catalogue') : t('Save to the catalogue'))}</button>` : ''}</div>
    ${inCat ? `<p class="taxon">${esc(t('In the specimen catalogue.'))}</p>` : ''}${note}`;
}

function wireSpecimenRow(r: FieldRecord) {
  const input = document.getElementById('spec-id') as HTMLInputElement | null;
  if (!input) return;
  input.addEventListener('change', () => {
    if (!setSpecimenId(r, input.value)) return;
    // a specimen in the catalogue: its recording gets what is known of it
    const filled = applySpecimen(r, findSpecimen(r.specimenId, catalogue), events);
    specimenNote = filled.length ? { id: r.id, text: t('Filled from the catalogue: {what}', { what: filled.map(fieldLabel).join(', ') }) } : null;
    afterCatalogue(); // names, list, summary (captive count), map, panel
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') input.blur();
  });
  const save = document.getElementById('spec-save');
  save?.addEventListener('mousedown', (e) => e.preventDefault()); // keep the typed ID (see sp-gbif)
  save?.addEventListener('click', () => {
    setSpecimenId(r, input.value);
    const s = specimenFromRecord(r);
    if (!s) return;
    upsert([s]);
    catalogue = loadCatalogue();
    // the other recordings of this specimen get it too
    const others = applyCatalogue(state.pairs.map((p) => p.record).filter((x) => x !== r), catalogue, events);
    specimenNote = { id: r.id, text: others.length ? t('Saved; {n} other recording(s) of this specimen completed.', { n: others.length }) : t('Saved to the catalogue.') };
    afterCatalogue();
  });
}

// after the catalogue changed records: names, list, summary, map, panel
function afterCatalogue() {
  state.names = uniqueNames(state.format, state.pairs);
  renderAll();
  map.setPairs(state.pairs, false);
  if (state.selected) map.select(state.selected, false);
}

function renderSpecimensDialog() {
  catalogue = loadCatalogue();
  const used = new Set(state.pairs.map((p) => p.record.specimenId.trim().toLowerCase()).filter(Boolean));
  const inUse = catalogue.filter((s) => used.has(s.id.trim().toLowerCase())).length;
  $('spec-summary').textContent = catalogue.length
    ? t('{n} specimen(s) in the catalogue; {k} of them recorded in the records opened.', { n: catalogue.length, k: inUse })
    : t('The catalogue is empty.');
  $('spec-table').innerHTML = catalogue.length
    ? `<tr><th>${esc(t('Specimen ID'))}</th><th>${esc(t('Species'))}</th><th>${esc(t('Sex'))}</th><th>${esc(t('Captive'))}</th><th>${esc(t('Collection event'))}</th><th>${esc(t('Collected at'))}</th><th>${esc(t('Collection date'))}</th><th>${esc(t('Collector'))}</th><th></th></tr>` +
      catalogue
        .map((s) => {
          const c = s.collection;
          const where = [c.locality, c.country].filter(Boolean).join(', ') || (c.lat !== null ? formatLatLon({ lat: c.lat, lon: c.lon! }) : '');
          return `<tr><td>${esc(s.id)}</td><td class="sp">${esc(s.species)}</td><td>${esc(s.sex)}</td><td>${s.captive ? '✓' : ''}</td><td>${esc(s.event || '')}</td><td>${esc(where)}</td><td>${esc(c.date)}</td><td>${esc(c.collector)}</td><td><button type="button" data-del="${esc(s.id)}" title="${esc(t('Remove'))}">×</button></td></tr>`;
        })
        .join('')
    : '';
}

$('btn-specimens').addEventListener('click', () => {
  renderSpecimensDialog();
  $('spec-results').innerHTML = '';
  ($('specimens-dialog') as HTMLDialogElement).showModal();
});
$('spec-import').addEventListener('click', () => ($('spec-file') as HTMLInputElement).click());
$('spec-file').addEventListener('change', async (e) => {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0];
  input.value = '';
  if (!f) return;
  const res = specimensFromCsv(await f.text(), ($('spec-captive-default') as HTMLInputElement).checked);
  const out = $('spec-results');
  if (res.error) {
    out.innerHTML = `<li class="warn">${esc(res.error === 'no specimen ID column' ? t('No specimen ID column was found in {file}.', { file: f.name }) : t('{file} has no rows.', { file: f.name }))}</li>`;
    return;
  }
  const { added, updated } = upsert(res.entries);
  catalogue = loadCatalogue();
  const applied = applyCatalogue(state.pairs.map((p) => p.record), catalogue, events);
  out.innerHTML =
    `<li><b>${esc(t('{f}: {a} specimen(s) added, {u} updated.', { f: f.name, a: added, u: updated }))}</b></li>` +
    `<li>${esc(t('{n} recording(s) completed from the catalogue.', { n: applied.length }))}</li>` +
    (res.skipped ? `<li class="warn">${esc(t('{n} row(s) without a specimen ID were left out.', { n: res.skipped }))}</li>` : '') +
    (res.unknownColumns.length ? `<li class="muted">${esc(t('Columns not used: {c}', { c: res.unknownColumns.join(', ') }))}</li>` : '');
  renderSpecimensDialog();
  afterCatalogue();
});
$('spec-table').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button[data-del]') as HTMLElement | null;
  if (!b) return;
  removeSpecimen(b.dataset.del!);
  renderSpecimensDialog();
  renderDock();
});
$('spec-clear').addEventListener('click', async () => {
  if (!catalogue.length || !(await ask(t('Remove all {n} specimen(s) from the catalogue? The records keep what they were given.', { n: catalogue.length })))) return;
  saveCatalogue([]);
  renderSpecimensDialog();
  renderDock();
});

function renderSpecies(r: FieldRecord) {
  const box = $('dock-species');
  const note = speciesNote && speciesNote.id === r.id ? speciesNote.html : '';
  box.innerHTML = `<p class="label">${esc(t('Species'))}</p>
    <div class="row"><input id="sp-input" type="text" spellcheck="false" placeholder="${esc(t('Genus species'))}" value="${esc(r.species)}" />
    <button type="button" class="btn small" id="sp-gbif">${esc(t('Check with GBIF'))}</button></div>
    ${speciesChips(r)}${taxonLine(r)}${note}
    ${specimenRow(r)}`;
  const input = $('sp-input') as HTMLInputElement;
  input.addEventListener('change', () => speciesChanged(r, input.value));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') input.blur();
  });
  // Pressing the button would take the focus from the field, whose change event redraws this box
  // and so removes the button before its click arrives (the first click was lost). The focus
  // stays in the field; checkSpecies takes the typed name itself.
  $('sp-gbif').addEventListener('mousedown', (e) => e.preventDefault());
  $('sp-gbif').addEventListener('click', () => void checkSpecies(r));
  wireSpecimenRow(r);
  // a species already confirmed: one click sets it, with its taxonomy (no new GBIF request)
  box.querySelectorAll<HTMLElement>('[data-known]').forEach((b) => {
    b.addEventListener('mousedown', (e) => e.preventDefault()); // as above
    b.addEventListener('click', (e) => {
      const name = b.dataset.known!;
      if ((e.target as HTMLElement).closest('[data-forget]')) {
        forgetSpecies(name);
        renderSpecies(r);
        return;
      }
      const k = speciesChoices('').find((x) => x.name === name);
      speciesChanged(r, name);
      if (k) {
        applyTaxonomy(r, k.match, new Date().toISOString());
        rememberSpecies(name, k.match); // to the front
      }
      speciesNote = null;
      renderDock();
    });
  });
  box.querySelector('[data-use]')?.addEventListener('mousedown', (e) => e.preventDefault()); // as above
  box.querySelector('[data-use]')?.addEventListener('click', (e) => {
    const name = (e.currentTarget as HTMLElement).dataset.use!;
    const m = speciesMatch && speciesMatch.id === r.id ? speciesMatch.m : null;
    speciesChanged(r, name);
    if (m) {
      applyTaxonomy(r, m, new Date().toISOString());
      rememberSpecies(name, m);
    }
    speciesNote = { id: r.id, html: `<p class="taxon">${esc(t('Species set to {name}.', { name }))}</p>` };
    renderDock();
  });
}

function speciesChanged(r: FieldRecord, name: string) {
  if (!setSpecies(r, name)) return;
  speciesNote = null;
  // names that use the species follow
  state.names = uniqueNames(state.format, state.pairs);
  renderList();
  renderDock();
}

async function checkSpecies(r: FieldRecord) {
  speciesChanged(r, ($('sp-input') as HTMLInputElement).value);
  if (!r.species) {
    speciesNote = { id: r.id, html: `<p class="taxon warn">${esc(t('Type a species first.'))}</p>` };
    renderDock();
    return;
  }
  const btn = $('sp-gbif') as HTMLButtonElement;
  btn.disabled = true;
  btn.textContent = t('Checking…');
  let html: string;
  try {
    const m = parseMatch(await fetchJson(gbifUrl(r.species)), r.species);
    if (!m) {
      html = `<p class="taxon warn">${esc(t('GBIF does not know “{name}”. Check the spelling.', { name: r.species }))}</p>`;
    } else {
      applyTaxonomy(r, m, new Date().toISOString());
      speciesMatch = { id: r.id, m };
      // confirmed: offered as a button from now on (a misspelling only once corrected with Use it)
      if (!m.suggestion) rememberSpecies(r.species, m);
      const how = { EXACT: t('exact match'), FUZZY: t('similar name'), HIGHERRANK: t('matched at {rank} level', { rank: t(m.rank.toLowerCase()) }) }[m.matchType];
      html =
        `<p class="taxon">✓ <i>${esc(m.scientificName)}</i> · ${esc([m.className, m.order, m.family].filter(Boolean).join(' › '))} <span class="muted">(${esc(how)}${m.status === 'SYNONYM' ? ', ' + esc(t('a synonym')) : ''})</span></p>` +
        (m.suggestion
          ? `<p class="taxon">${esc(m.reason === 'synonym' ? t('Accepted name: {name}.', { name: m.suggestion }) : t('Did you mean {name}?', { name: m.suggestion }))} <button type="button" class="btn small" data-use="${esc(m.suggestion)}">${esc(t('Use it'))}</button></p>`
          : '');
    }
  } catch (e) {
    html = `<p class="taxon warn">${esc(t('Could not reach GBIF: {e}', { e: String(e) }))}</p>`;
  }
  speciesNote = { id: r.id, html };
  if (state.selected === r.id) renderDock();
}

function fillChannels(w: WavInfo) {
  const sel = $('sel-channel') as HTMLSelectElement;
  const names = w.ixml?.trackNames ?? [];
  sel.innerHTML =
    (w.channels > 1 ? `<option value="-1">${esc(t('All channels (mix)'))}</option>` : '') +
    Array.from({ length: w.channels }, (_, i) => `<option value="${i}">${esc(names[i] || t('Channel {n}', { n: i + 1 }))}</option>`).join('');
  sel.value = String(audioWin.channel);
}

function showAudio(w: WavInfo | null) {
  $('audio-bar').classList.toggle('empty', !w);
  $('audio-title').textContent = w ? w.name : state.selected ? t('No audio for this record') : t('No record selected');
  $('audio-title').title = w?.path ?? '';
  $('audio-placeholder').textContent = w ? '' : state.selected ? t('This record has no audio.') : t('Select a record with audio to see its spectrogram.');
  if (!w) {
    loadSeq++; // drop any excerpt still loading
    $('window-label').textContent = '';
    $('spec-status').textContent = '';
    ($('sel-channel') as HTMLSelectElement).innerHTML = '';
    for (const id of ['btn-play', 'btn-stop', 'btn-prev', 'btn-next']) ($(id) as HTMLButtonElement).disabled = true;
  } else windowLabel();
}

let loaded: { startS: number; durS: number; fileDurS: number } | null = null;
function windowLabel() {
  if (!loaded) return;
  $('window-label').textContent = t('{a} – {b} of {c}', { a: fmtS(loaded.startS), b: fmtS(loaded.startS + loaded.durS), c: fmtS(loaded.fileDurS) });
}

async function loadWindow() {
  const seq = ++loadSeq;
  ($('btn-play') as HTMLButtonElement).disabled = true;
  ($('btn-stop') as HTMLButtonElement).disabled = true;
  $('spec-status').textContent = t('Loading…');
  try {
    const ex = await wavExcerpt(audioWin.path, audioWin.start, windowS(), audioWin.channel);
    if (seq !== loadSeq) return;
    audioWin.fileDur = ex.fileDurS;
    audioWin.loadedS = ex.durS;
    const buf = await decodeAudioBase64(ex.b64, 'audio/wav');
    if (seq !== loadSeq) return;
    spec.setTimeOffset(ex.startS);
    spec.setBuffer(buf);
    applyZoom(buf.duration);
    loaded = ex;
    windowLabel();
    ($('btn-prev') as HTMLButtonElement).disabled = ex.startS <= 0;
    ($('btn-next') as HTMLButtonElement).disabled = ex.startS + ex.durS >= ex.fileDurS - 0.01;
    ($('btn-play') as HTMLButtonElement).disabled = false;
    ($('btn-stop') as HTMLButtonElement).disabled = false;
  } catch (e) {
    if (seq === loadSeq) $('spec-status').textContent = t('Could not read the audio: {e}', { e: String(e) });
  }
}

// time shown in the spectrogram: the whole loaded section, or a zoomed window that follows playback
function applyZoom(loadedS: number) {
  const z = parseFloat(($('sel-zoom') as HTMLSelectElement).value);
  spec.setViewDuration(z > 0 ? Math.min(z, loadedS) : loadedS);
}
$('sel-zoom').addEventListener('change', () => applyZoom(audioWin.loadedS));

let extrasRecord: FieldRecord | null = null;
async function renderExtras(r: FieldRecord, w: WavInfo | null) {
  extrasRecord = r;
  const box = $('extras');
  box.innerHTML = '<div id="extras-note"></div><div id="extras-speech" class="speech"></div><p><a href="#" id="open-record-dir"></a></p>';
  void renderSpeech(r, w);
  renderExtrasText();
  $('open-record-dir').addEventListener('click', (e) => {
    e.preventDefault();
    open(r.dir);
  });
  // the record's voice note, or one an Echo Meter kept inside the WAV
  const inWav = !r.voiceNote && w?.embeddedNote ? w.embeddedNote : null;
  if (r.voiceNote || inWav) {
    try {
      const join = (n: string) => r.dir + (r.dir.includes('\\') ? '\\' : '/') + n;
      const b64 = inWav ? await readRangeBase64(w!.path, inWav.offset, inWav.len) : await readFileBase64(join(r.voiceNote!));
      if (extrasRecord !== r) return;
      const ext = inWav ? 'wav' : (r.voiceNote!.split('.').pop() ?? 'm4a');
      const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: mimeForExt(ext) }));
      $('extras-note').innerHTML = `<p class="label" data-i18n>Voice note</p><audio controls src="${url}"></audio>`;
      applyTranslations($('extras-note'));
    } catch {
      /* not readable */
    }
  }
}
// ---------------------------------------------------------------- speech (voice note, speech in the recording)
// Transcribed on this computer (speech.ts). One job at a time; the text stays editable and goes
// into the notes on export (transcripts.ts).
let speechJob: { id: string; cancel: boolean; status: string } | null = null;
const LANG_KEY = 'rfe_speech_lang';
const SIZE_KEY = 'rfe_speech_size';
const SPEECH_LANGS: [string, string][] = [['auto', 'detect'], ['en', 'English'], ['es', 'Español'], ['it', 'Italiano'], ['pt', 'Português'], ['fr', 'Français'], ['de', 'Deutsch']];

async function renderSpeech(r: FieldRecord, w: WavInfo | null) {
  const box = document.getElementById('extras-speech');
  if (!box || extrasRecord !== r) return;
  const hasNote = !!r.voiceNote || !!w?.embeddedNote;
  if (!hasNote && !w) {
    box.innerHTML = '';
    return;
  }
  const model = await storedModel();
  if (extrasRecord !== r) return;
  const busy = speechJob && speechJob.id === r.id ? speechJob : null;
  const other = !!speechJob && !busy;
  const lang = localStorage.getItem(LANG_KEY) || 'auto';
  const size = (localStorage.getItem(SIZE_KEY) as ModelSize) || 'base';
  const vtext = voiceNoteText(r);
  const spoken = spokenNotes(r);
  let html = `<p class="label">${esc(t('Speech'))}</p>`;
  if (!model) {
    html += `<p class="hint">${esc(t('Speech is turned into text on this computer, with a Whisper model downloaded once (tens of MB) and kept here. Nothing else is sent anywhere.'))}</p>
      <div class="row"><select id="sp-size">${(['tiny', 'base', 'small'] as ModelSize[]).map((s) => `<option value="${s}"${s === size ? ' selected' : ''}>Whisper ${s}${s === 'base' ? ' — ' + esc(t('recommended')) : ''}</option>`).join('')}</select>
      <button type="button" class="btn small" id="sp-download"${busy || other ? ' disabled' : ''}>${esc(t('Download the model'))}</button></div>`;
  } else {
    html += `<div class="row"><select id="sp-lang" title="${esc(t('Language spoken'))}">${SPEECH_LANGS.map(([c, n]) => `<option value="${c}"${c === lang ? ' selected' : ''}>${esc(c === 'auto' ? t('Language: detect') : n)}</option>`).join('')}</select>
      <span class="muted small">${esc(model.label)} · <a href="#" id="sp-forget">${esc(t('remove'))}</a></span></div>
      <div class="row wrap">
        ${hasNote ? `<button type="button" class="btn small" id="sp-note"${busy || other ? ' disabled' : ''}>${esc(t('Transcribe the voice note'))}</button>` : ''}
        ${w ? `<button type="button" class="btn small" id="sp-find"${other ? ' disabled' : ''}>${esc(busy ? t('Cancel') : t('Find speech in the recording'))}</button>` : ''}
      </div>`;
  }
  if (busy) html += `<p class="hint">${esc(busy.status)}</p>`;
  if (vtext || hasNote) {
    if (vtext) html += `<p class="label">${esc(t('Voice note, as text'))}</p><textarea id="sp-vtext" rows="2">${esc(vtext)}</textarea>`;
  }
  if (spoken.length) {
    html += `<p class="label">${esc(t('Speech in the recording'))}</p>`;
    html += spoken
      .map((n, i) => `<div class="spoken"><span class="muted">${esc(clock(n.start_s))}–${esc(clock(n.end_s))}</span><textarea data-i="${i}" rows="2">${esc(n.text)}</textarea><button type="button" class="btn small ghost" data-del="${i}" title="${esc(t('Remove'))}">×</button></div>`)
      .join('');
  }
  if (vtext || spoken.length) html += `<p class="hint">${esc(t('Added to the notes when exported. You can correct the text.'))}</p>`;
  box.innerHTML = html;

  const rerender = () => void renderSpeech(r, w);
  box.querySelector('#sp-size')?.addEventListener('change', (e) => localStorage.setItem(SIZE_KEY, (e.target as HTMLSelectElement).value));
  box.querySelector('#sp-lang')?.addEventListener('change', (e) => localStorage.setItem(LANG_KEY, (e.target as HTMLSelectElement).value));
  box.querySelector('#sp-download')?.addEventListener('click', () => void runSpeech(r, w, 'download'));
  box.querySelector('#sp-forget')?.addEventListener('click', async (e) => {
    e.preventDefault();
    if (!(await ask(t('Remove the speech model from this computer? It can be downloaded again.')))) return;
    await forgetModel();
    rerender();
  });
  box.querySelector('#sp-note')?.addEventListener('click', () => void runSpeech(r, w, 'note'));
  box.querySelector('#sp-find')?.addEventListener('click', () => {
    if (busy) busy.cancel = true;
    else void runSpeech(r, w, 'find');
  });
  box.querySelector('#sp-vtext')?.addEventListener('change', (e) => {
    setVoiceNoteText(r, (e.target as HTMLTextAreaElement).value);
    renderList();
  });
  box.querySelectorAll<HTMLTextAreaElement>('textarea[data-i]').forEach((ta) =>
    ta.addEventListener('change', () => {
      const list = spokenNotes(r).slice();
      list[+ta.dataset.i!] = { ...list[+ta.dataset.i!], text: ta.value };
      setSpokenNotes(r, list);
      if (!ta.value.trim()) rerender();
    }),
  );
  box.querySelectorAll<HTMLButtonElement>('button[data-del]').forEach((b) =>
    b.addEventListener('click', () => {
      const list = spokenNotes(r).slice();
      list.splice(+b.dataset.del!, 1);
      setSpokenNotes(r, list);
      rerender();
    }),
  );
}

async function runSpeech(r: FieldRecord, w: WavInfo | null, job: 'download' | 'note' | 'find') {
  if (speechJob) return;
  const me = (speechJob = { id: r.id, cancel: false, status: '' });
  const say = (s: string) => {
    me.status = s;
    if (extrasRecord === r) void renderSpeech(r, w);
  };
  const lang = localStorage.getItem(LANG_KEY) || 'auto';
  const nowIso = () => new Date().toISOString();
  try {
    if (job === 'download') {
      const size = (localStorage.getItem(SIZE_KEY) as ModelSize) || 'base';
      await downloadModel(size, (file, k, n, pct) => say(t('Downloading {file} ({k} of {n}){pct}', { file, k, n, pct: pct === null ? '' : ' ' + pct + ' %' })));
      say(t('The model is ready.'));
    } else if (job === 'note') {
      say(t('Transcribing the voice note…'));
      const res = await transcribeVoiceNote(r, w, lang);
      setVoiceNoteText(r, res.text, (await storedModel())?.label ?? 'Whisper', nowIso());
      renderList(); // the 🎙 mark becomes 🎙✓
      say(res.text ? t('Done.') : t('No words were recognised in the voice note.'));
    } else if (w) {
      say(t('Listening for speech…'));
      const notes = await findSpokenNotes(
        w,
        lang,
        (stage, d, n) =>
          say(stage === 'listening' ? t('Listening for speech… {p} %', { p: Math.round((d / Math.max(1e-9, n)) * 100) }) : t('Transcribing {k} of {n}…', { k: d + 1, n })),
        () => me.cancel,
      );
      setSpokenNotes(r, notes, (await storedModel())?.label ?? 'Whisper', nowIso());
      say(notes.length ? t('{n} stretch(es) of speech transcribed.', { n: notes.length }) : t('No speech found in the recording.'));
    }
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    me.status = m === 'cancelled' ? t('Cancelled.') : t('Could not finish: {e}', { e: m });
  }
  speechJob = null;
  if (extrasRecord === r) {
    await renderSpeech(r, w);
    const box = document.getElementById('extras-speech');
    if (box && me.status) box.insertAdjacentHTML('beforeend', `<p class="hint">${esc(me.status)}</p>`);
  }
}

function renderExtrasText() {
  const a = document.getElementById('open-record-dir');
  if (a) a.textContent = t("Open the record's folder");
  const note = document.getElementById('extras-note');
  if (note) applyTranslations(note);
}

function syncPlay() {
  $('btn-play').textContent = spec.isPlaying() ? '⏸' : '▶';
  if (spec.isPlaying()) requestAnimationFrame(syncPlay);
}
$('btn-play').addEventListener('click', async () => {
  if (spec.isPlaying()) spec.pause();
  else await spec.play();
  syncPlay();
});
$('btn-stop').addEventListener('click', () => {
  spec.stop();
  syncPlay();
});
$('sel-rate').addEventListener('change', (e) => spec.setPlaybackRate(parseFloat((e.target as HTMLSelectElement).value)));
$('sel-channel').addEventListener('change', (e) => {
  audioWin.channel = parseInt((e.target as HTMLSelectElement).value, 10);
  void loadWindow();
});
$('btn-prev').addEventListener('click', () => {
  audioWin.start = Math.max(0, audioWin.start - windowS());
  void loadWindow();
});
$('btn-next').addEventListener('click', () => {
  audioWin.start = Math.min(Math.max(0, audioWin.fileDur - 1), audioWin.start + windowS());
  void loadWindow();
});

// ---------------------------------------------------------------- names dialog
function renderNames() {
  const f = state.format;
  $('tokens').innerHTML = f.tokens
    .map(
      (tok, i) => `<li><span>${esc(t(TOKEN_LABEL[tok]))}</span>
      <button type="button" data-mv="${i}:-1" ${i === 0 ? 'disabled' : ''} title="${esc(t('Move up'))}">▲</button>
      <button type="button" data-mv="${i}:1" ${i === f.tokens.length - 1 ? 'disabled' : ''} title="${esc(t('Move down'))}">▼</button>
      <button type="button" data-rm="${i}" class="rm" title="${esc(t('Remove'))}">✕</button></li>`,
    )
    .join('');
  const unused = (Object.keys(TOKEN_LABEL) as NameToken[]).filter((tok) => !f.tokens.includes(tok));
  $('token-add').innerHTML = unused.map((tok) => `<button type="button" class="chip" data-add="${tok}">+ ${esc(t(TOKEN_LABEL[tok]))}</button>`).join('');
  const text = $('token-text') as HTMLInputElement;
  text.hidden = !f.tokens.includes('text');
  text.value = f.text;
  document.querySelectorAll<HTMLInputElement>('input[name=sep]').forEach((el) => (el.checked = el.value === f.separator));
  ($('time-seconds') as HTMLInputElement).checked = f.timeSeconds;
  const ex = state.pairs.slice(0, 4).map((p) => nameFor(f, p) || t('(empty: the record keeps its name)'));
  $('name-examples').innerHTML = (ex.length ? ex : [t('(open a Field folder to see examples)')]).map((n) => `<li><code>${esc(n)}</code></li>`).join('');
}

function setFormat(f: NameFormat) {
  state.format = f;
  saveFormat(f);
  state.names = uniqueNames(f, state.pairs);
  renderNames();
  renderList();
  if (state.selected) $('dock-title').textContent = state.names.get(state.selected) ?? '';
}

$('btn-names').addEventListener('click', () => {
  renderNames();
  ($('names-dialog') as HTMLDialogElement).showModal();
});
$('names-dialog').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
  if (!b) return;
  const f = { ...state.format, tokens: [...state.format.tokens] };
  if (b.dataset.mv) {
    const [i, d] = b.dataset.mv.split(':').map(Number);
    [f.tokens[i], f.tokens[i + d]] = [f.tokens[i + d], f.tokens[i]];
  } else if (b.dataset.rm) f.tokens.splice(Number(b.dataset.rm), 1);
  else if (b.dataset.add) f.tokens.push(b.dataset.add as NameToken);
  else if (b.id === 'names-reset') Object.assign(f, DEFAULT_FORMAT, { tokens: [...DEFAULT_FORMAT.tokens] });
  else return;
  setFormat(f);
});
$('token-text').addEventListener('input', (e) => setFormat({ ...state.format, text: (e.target as HTMLInputElement).value }));
$('time-seconds').addEventListener('change', (e) => setFormat({ ...state.format, timeSeconds: (e.target as HTMLInputElement).checked }));
document.querySelectorAll<HTMLInputElement>('input[name=sep]').forEach((el) =>
  el.addEventListener('change', () => setFormat({ ...state.format, separator: el.value as '_' | '-' })),
);

// ---------------------------------------------------------------- complete missing data
function completeSummary() {
  const recs = state.pairs.map((p) => p.record);
  const gaps = recs.map((r) => gapsOf(r));
  const noPos = gaps.filter((g) => !g).length;
  const n = (k: 'place' | 'elevation' | 'weather' | 'temperature') => gaps.filter((g) => g && g[k]).length;
  const noTaxon = recs.filter(needsTaxonomy).length;
  $('complete-summary').textContent =
    t('Missing: place in {p}, elevation in {e}, weather in {w} of {n} record(s).', { p: n('place'), e: n('elevation'), w: n('weather'), n: recs.length }) +
    (n('temperature') ? ' ' + t('{n} record(s) have no temperature.', { n: n('temperature') }) : '') +
    (noPos ? ' ' + t('{n} record(s) have no coordinates and cannot be completed.', { n: noPos }) : '') +
    (noTaxon ? ' ' + t('{n} record(s) have a species without its order and family.', { n: noTaxon }) : '');
}
$('btn-complete').addEventListener('click', () => {
  completeSummary();
  $('complete-results').innerHTML = '';
  ($('complete-dialog') as HTMLDialogElement).showModal();
});
async function fetchJson(url: string) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally {
    clearTimeout(timer);
  }
}
// the field names in the results, in the interface language
const fieldLabel = (f: string) =>
  ({
    elevation_m: t('elevation'),
    elevation: t('elevation'),
    country: t('country'),
    country_iso3: t('country code'),
    locality: t('locality'),
    place: t('place'),
    cloud_cover_pct: t('cloud cover'),
    weather: t('weather'),
    order: t('order'),
    family: t('family'),
    taxonomy: t('taxonomy (GBIF)'),
    temp_c: t('temperature (estimate)'),
    temperature: t('temperature'),
    collection_country: t('collection country'),
    collection_locality: t('collection locality'),
    collection_place: t('collection site'),
    species: t('species'),
    sex: t('sex'),
    captive: t('captivity'),
    collection_position: t('collection coordinates'),
    collection_event: t('collection event'),
    collection_footprint: t('collection footprint'),
    collection_date: t('collection date'),
    collection_collector: t('collector'),
  })[f] ?? f;
$('complete-go').addEventListener('click', async () => {
  const what = {
    place: ($('opt-c-place') as HTMLInputElement).checked,
    elevation: ($('opt-c-elev') as HTMLInputElement).checked,
    weather: ($('opt-c-weather') as HTMLInputElement).checked,
    temperature: ($('opt-c-temp') as HTMLInputElement).checked,
  };
  const taxon = ($('opt-c-taxon') as HTMLInputElement).checked;
  const go = $('complete-go') as HTMLButtonElement;
  go.disabled = true;
  const res = $('complete-results');
  res.innerHTML = `<li>${esc(t('Looking up…'))}</li>`;
  try {
    const out = await completeRecords(
      state.pairs.map((p) => p.record),
      what,
      fetchJson,
      { onProgress: (d, n) => (res.innerHTML = `<li>${esc(t('Looking up… {d} of {n} record(s)', { d, n }))}</li>`) },
    );
    // the place name of where captive specimens were collected, from that spot's coordinates
    if (what.place) {
      const cp = await completeCollectionPlaces(
        state.pairs.map((p) => p.record),
        fetchJson,
        { onProgress: (d, n) => (res.innerHTML = `<li>${esc(t('Looking up collection sites… {d} of {n}', { d, n }))}</li>`) },
      );
      for (const o of cp) {
        const prev = out.find((x) => x.id === o.id);
        if (prev) {
          prev.filled.push(...o.filled);
          prev.failed.push(...o.failed);
        } else out.push(o);
      }
    }
    // order and family from the species (GBIF), merged into the same list of results
    if (taxon) {
      const tx = await completeTaxonomy(
        state.pairs.map((p) => p.record),
        fetchJson,
        { onProgress: (d, n) => (res.innerHTML = `<li>${esc(t('Looking up the species… {d} of {n} record(s)', { d, n }))}</li>`) },
      );
      for (const o of tx) {
        // confirmed names join the buttons under the Species field (not a misspelling or a synonym)
        const rec = o.filled.length ? state.pairs.find((p) => p.record.id === o.id)?.record : null;
        const sp = rec && rec.raw && rec.raw.specimen;
        if (rec && sp && sp.gbif_key && /^(EXACT|HIGHERRANK)$/.test(String(sp.gbif_match))) {
          rememberSpecies(rec.species, {
            matchType: sp.gbif_match,
            status: 'ACCEPTED',
            key: sp.gbif_key,
            scientificName: sp.gbif_name || '',
            rank: '',
            kingdom: '',
            className: '',
            order: sp.order || '',
            family: sp.family || '',
            suggestion: null,
            reason: null,
          });
        }
        const prev = out.find((x) => x.id === o.id);
        if (prev) {
          prev.filled.push(...o.filled);
          prev.failed.push(...o.failed);
        } else out.push(o);
      }
    }
    // the names may use the country and locality just found
    state.names = uniqueNames(state.format, state.pairs);
    const name = (id: string) => state.names.get(id) ?? state.records.get(id)?.name ?? id;
    const filled = out.filter((o) => o.filled.length);
    const failed = out.filter((o) => o.failed.length);
    res.innerHTML =
      `<li><b>${esc(out.length ? t('{a} of {n} record(s) completed.', { a: filled.length, n: out.length }) : t('Nothing is missing that can be looked up.'))}</b></li>` +
      filled.map((o) => `<li>${esc(name(o.id))}: ${esc(o.filled.map(fieldLabel).join(', '))}</li>`).join('') +
      failed.map((o) => `<li class="warn">${esc(name(o.id))}: ${esc(t('not found: {what}', { what: o.failed.map(fieldLabel).join(', ') }))}</li>`).join('') +
      (failed.length && !filled.length ? `<li class="warn">${esc(t('Nothing could be looked up. Is there an internet connection?'))}</li>` : '');
    status('Completed {a} record(s) from their coordinates.', { a: filled.length });
    renderAll();
    completeSummary();
  } catch (e) {
    res.innerHTML = `<li class="warn">${esc(String(e))}</li>`;
  }
  go.disabled = false;
});

// ---------------------------------------------------------------- export dialog
// the export options as chosen in the dialog
function exportOptions() {
  return {
    includeWithoutAudio: ($('opt-no-audio') as HTMLInputElement).checked,
    includeWithoutSpecies: ($('opt-no-species') as HTMLInputElement).checked,
    includeWithoutPosition: ($('opt-no-position') as HTMLInputElement).checked,
    fixTimeZone: ($('opt-fix-tz') as HTMLInputElement).checked,
  };
}
// how many records each option concerns, and how many the choice lets through
function exportCount() {
  const ps = state.pairs;
  const n = (k: number) => (k ? '(' + k + ')' : '(0)');
  $('cnt-no-species').textContent = n(ps.filter((p) => !hasSpecies(p)).length);
  $('cnt-no-position').textContent = n(ps.filter((p) => !hasPosition(p)).length);
  $('cnt-no-audio').textContent = n(ps.filter((p) => !p.wav).length);
  const k = exportable(ps, exportOptions()).length;
  $('export-count').innerHTML = `<b>${esc(t('{k} of {n} record(s) will be exported.', { k, n: ps.length }))}</b>`;
  ($('export-go') as HTMLButtonElement).disabled = !k;
}
['opt-no-species', 'opt-no-position', 'opt-no-audio'].forEach((id) => $(id).addEventListener('change', exportCount));

// a message at the bottom of the window that goes away by itself
let toastTimer: ReturnType<typeof setTimeout> | null = null;
function toast(html: string, ms = 5000) {
  const el = $('toast');
  el.innerHTML = html;
  el.hidden = false;
  el.classList.remove('out');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.add('out'); // fades (styles.css), then hides
    toastTimer = setTimeout(() => (el.hidden = true), 600);
  }, ms);
}
$('toast').addEventListener('click', (e) => {
  const a = (e.target as HTMLElement).closest('a[data-open]') as HTMLElement | null;
  if (a) {
    e.preventDefault();
    open(a.dataset.open!);
  }
});

function exportSummary() {
  const withAudio = state.pairs.filter((p) => p.wav).length;
  const tz = state.pairs.filter((p) => p.wav && p.tzShiftH).length;
  $('export-summary').textContent =
    t('{a} record(s) with audio, {b} without.', { a: withAudio, b: state.pairs.length - withAudio }) +
    (tz ? ' ' + t('{n} WAV(s) carry a wrong recorder time zone.', { n: tz }) : '') +
    ' ' + t('Each record becomes a folder named like {name}.', { name: state.names.values().next().value ?? '…' });
}
// the native side answers in English: the known messages are translated here
const exportMessage = (m: string) =>
  m === 'exported' ? t('exported') : m === 'already exported (folder exists): skipped' ? t('already exported (folder exists): skipped') : m === 'exported; WAV time corrected' ? t('exported; WAV time corrected') : m;

$('btn-export').addEventListener('click', () => {
  exportSummary();
  exportCount();
  $('export-results').innerHTML = '';
  ($('export-dialog') as HTMLDialogElement).showModal();
});
$('export-go').addEventListener('click', async () => {
  const out = await pickFolder(t('Destination folder (for Rthoptera Desk)'), state.fieldRoots.at(-1) ? dirOf(state.fieldRoots.at(-1)!) : null);
  if (!out) return;
  const items = planExport(state.pairs, state.names, exportOptions(), new Date().toISOString());
  if (!items.length) {
    $('export-results').innerHTML = `<li>${esc(t('Nothing to export with these options.'))}</li>`;
    return;
  }
  const go = $('export-go') as HTMLButtonElement;
  go.disabled = true;
  $('export-results').innerHTML = `<li>${esc(t('Copying {n} record(s) to {out}…', { n: items.length, out }))}</li>`;
  try {
    const res = await exportRecords(out, items);
    const ok = res.filter((r) => r.ok).length;
    status('Exported {n} record(s) to {out}.', { n: ok, out });
    if (ok === res.length) {
      // all went well: the dialog closes, a message says so and goes away by itself
      ($('export-dialog') as HTMLDialogElement).close();
      go.disabled = false;
      toast(`✓ ${esc(t('{n} record(s) exported to', { n: ok }))} <a href="#" data-open="${esc(out)}">${esc(out)}</a>`);
      return;
    }
    // something could not be exported (or was there already): the dialog stays, with each one
    $('export-results').innerHTML =
      `<li><b>${esc(t('{ok} of {n} exported to', { ok, n: res.length }))}</b> <a href="#" data-open="${esc(out)}">${esc(out)}</a></li>` +
      res.map((r) => `<li class="${r.ok ? '' : 'warn'}">${esc(r.name)}: ${esc(exportMessage(r.message))}</li>`).join('');
  } catch (e) {
    $('export-results').innerHTML = `<li class="warn">${esc(String(e))}</li>`;
  }
  go.disabled = false;
});
$('export-results').addEventListener('click', (e) => {
  const a = (e.target as HTMLElement).closest('a[data-open]') as HTMLElement | null;
  if (a) {
    e.preventDefault();
    open(a.dataset.open!);
  }
});

// ---------------------------------------------------------------- top bar
$('btn-field').addEventListener('click', () => void addFolder('field').catch((e) => status('Error: {e}', { e: String(e) })));
$('btn-audio').addEventListener('click', () => void addFolder('audio').catch((e) => status('Error: {e}', { e: String(e) })));
$('btn-clear').addEventListener('click', () => {
  Object.assign(state, { fieldRoots: [], audioRoots: [], pairs: [], orphans: [], tzGuessH: 0, selected: null });
  state.records.clear();
  state.ownRecords.clear();
  state.wavs.clear();
  repair(false);
  status('Cleared. Open a folder of Rthoptera Field records.');
});

// language: the selector, and everything made in code rebuilt on a change
const langSel = $('sel-lang') as HTMLSelectElement;
langSel.innerHTML = LANGS.map((l) => `<option value="${l.code}">${esc(l.name)}</option>`).join('');
langSel.value = getLang();
langSel.addEventListener('change', () => setLanguage(langSel.value as Lang));
onLanguageChange(() => {
  langSel.value = getLang();
  status(lastStatus.key, lastStatus.vars);
  renderAll();
  if (($('names-dialog') as HTMLDialogElement).open) renderNames();
  if (($('export-dialog') as HTMLDialogElement).open) exportSummary();
  if (($('complete-dialog') as HTMLDialogElement).open) completeSummary();
});

// repaint the spectrogram and the map when the window (or the bar) changes size
let resizeRaf = 0;
new ResizeObserver(() => {
  cancelAnimationFrame(resizeRaf);
  resizeRaf = requestAnimationFrame(() => {
    spec.redraw();
    map.invalidate();
  });
}).observe($('audio-bar'));
window.addEventListener('resize', () => map.invalidate());

applyTranslations();
showAudio(null);
if (isDemo()) void startDemo();
else if (!isTauri()) status('Preview in a browser: folders can only be opened in the desktop app (npm run tauri dev).');
else status('Open a folder of Rthoptera Field records (record folders or their shared .zip files).');

// ?demo: the sample session loaded by itself (screenshots, trying the interface in a browser);
// &dialog=names|export|complete opens that dialog (&run also looks up)
async function startDemo() {
  await addFolder('field');
  await addFolder('audio');
  const first = state.pairs.find((p) => p.tzShiftH) ?? state.pairs[0];
  if (first) select(first.record.id, true);
  const d = new URLSearchParams(location.search).get('dialog');
  if (d === 'names') $('btn-names').click();
  if (d === 'export') $('btn-export').click();
  if (d === 'complete') {
    $('btn-complete').click();
    // &run: press Look up too (the manual's screenshot shows real results)
    if (new URLSearchParams(location.search).has('run')) $('complete-go').click();
  }
  (window as unknown as { __ready: boolean }).__ready = true;
}
