// The map of records (adapted from SongMeter Visualizer's mapView): one pin per record,
// coloured by its state; the selected one is ringed. Pins close together are grouped into a
// numbered cluster (leaflet.markercluster) that opens as the map is zoomed in; pins at the very
// same spot (a detector left in place) spread out when their cluster is clicked.
import L from './leafletGlobal';
import 'leaflet.markercluster';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import { isCaptive } from './captivity';
import type { Pair } from './types';

export type PinState = 'ok' | 'issue' | 'none';

export function pinState(p: Pair): PinState {
  if (!p.wav) return 'none';
  return p.issues.length ? 'issue' : 'ok';
}

const COLOR: Record<PinState, string> = { ok: '#7aa882', issue: '#e0a458', none: '#c45c4a' };

// an upright teardrop, its tip exactly on the place (the anchor is the bottom centre); hollow for
// a recording made in captivity (the place is where it was recorded, not where the animal lived)
function icon(state: PinState, active: boolean, hollow = false): L.DivIcon {
  const [w, h] = active ? [30, 40] : [22, 30];
  return L.divIcon({
    className: active ? 'rf-marker is-active' : 'rf-marker',
    html:
      `<svg viewBox="0 0 24 32" width="${w}" height="${h}" aria-hidden="true">` +
      (hollow
        ? `<path class="rf-pin hollow" d="M12 31C12 31 2.5 19.5 2.5 11.5a9.5 9.5 0 0 1 19 0C21.5 19.5 12 31 12 31Z" fill="#0b1410" fill-opacity="0.55" style="--c:${COLOR[state]}"/>` +
          `<circle cx="12" cy="11.5" r="3.6" fill="${COLOR[state]}"/></svg>`
        : `<path class="rf-pin" d="M12 31C12 31 2.5 19.5 2.5 11.5a9.5 9.5 0 0 1 19 0C21.5 19.5 12 31 12 31Z" fill="${COLOR[state]}"/>` +
          `<circle cx="12" cy="11.5" r="3.6" fill="#0b1410" fill-opacity="0.55"/></svg>`),
    iconSize: [w, h],
    iconAnchor: [w / 2, h],
  });
}

// a cluster: how many pins, coloured by the most urgent state inside (issue, no audio, paired)
const RANK: PinState[] = ['issue', 'none', 'ok'];
function clusterIcon(c: L.MarkerCluster): L.DivIcon {
  const states = new Set(c.getAllChildMarkers().map((m) => (m.options as { state?: PinState }).state ?? 'ok'));
  const worst = RANK.find((s) => states.has(s)) ?? 'ok';
  const n = c.getChildCount();
  const size = n < 10 ? 30 : n < 100 ? 36 : 42;
  return L.divIcon({
    className: 'rf-cluster',
    html: `<span style="--pin:${COLOR[worst]}">${n}</span>`,
    iconSize: [size, size],
  });
}

export type MapController = {
  setPairs: (pairs: Pair[], fit: boolean) => void;
  select: (id: string | null, pan: boolean) => void;
  invalidate: () => void;
  /** Pick mode: the next click on the map (not on a pin) gives a place; null leaves the mode. */
  pick: (onPick: ((lat: number, lon: number) => void) | null) => void;
};

export function createMap(el: HTMLElement, onSelect: (id: string) => void): MapController {
  const map = L.map(el, { zoomControl: false }).setView([0, -60], 3);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19,
  });
  const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Imagery &copy; Esri',
    maxZoom: 19,
  });
  osm.addTo(map);
  L.control.layers({ Map: osm, Satellite: sat }, undefined, { position: 'topright' }).addTo(map);
  const layer = L.markerClusterGroup({
    maxClusterRadius: 36, // px: only pins that would overlap are grouped
    spiderfyOnMaxZoom: true, // pins at the same spot fan out at the last zoom
    showCoverageOnHover: false,
    iconCreateFunction: clusterIcon,
  }).addTo(map);
  // the ring follows the map as clusters open and close
  layer.on('animationend', () => drawRing());
  const ring = L.layerGroup().addTo(map);
  const markers = new Map<string, { m: L.Marker; p: Pair }>();
  let active: string | null = null;

  // pick mode (a position for a record without one)
  let pickCb: ((lat: number, lon: number) => void) | null = null;
  function picking(e: L.LeafletMouseEvent) {
    const cb = pickCb;
    map.off('click', picking);
    pickCb = null;
    el.classList.remove('picking');
    cb?.(e.latlng.lat, L.Util.wrapNum(e.latlng.lng, [-180, 180], true));
  }

  function drawRing() {
    ring.clearLayers();
    const it = active ? markers.get(active) : null;
    // only around a pin that is shown (not one inside a cluster)
    if (!it || !layer.getVisibleParent(it.m) || layer.getVisibleParent(it.m) !== it.m) return;
    const ll = it.m.getLatLng();
    L.circleMarker(ll, { radius: 20, color: '#f0e0a8', weight: 3, fillOpacity: 0.08, interactive: false }).addTo(ring);
  }

  return {
    setPairs(pairs, fit) {
      layer.clearLayers();
      markers.clear();
      const bounds: L.LatLngExpression[] = [];
      for (const p of pairs) {
        const r = p.record;
        if (r.lat === null || r.lon === null) continue;
        const m = L.marker([r.lat, r.lon], { icon: icon(pinState(p), p.record.id === active, isCaptive(p.record)), title: r.name, state: pinState(p) } as L.MarkerOptions);
        m.on('click', () => onSelect(r.id));
        layer.addLayer(m);
        markers.set(r.id, { m, p });
        bounds.push([r.lat, r.lon]);
      }
      drawRing();
      if (fit && bounds.length === 1) map.setView(bounds[0], 15);
      else if (fit && bounds.length > 1) map.fitBounds(L.latLngBounds(bounds), { padding: [40, 40], maxZoom: 17 });
    },
    select(id, pan) {
      const prev = active;
      active = id;
      for (const key of [prev, id]) {
        const it = key ? markers.get(key) : null;
        if (it) {
          it.m.setIcon(icon(pinState(it.p), key === active, isCaptive(it.p.record)));
          it.m.setZIndexOffset(key === active ? 1000 : 0);
        }
      }
      drawRing();
      const it = id ? markers.get(id) : null;
      // chosen in the list: zoom in just enough to bring the pin out of its cluster
      if (it && pan) layer.zoomToShowLayer(it.m, () => drawRing());
    },
    invalidate() {
      map.invalidateSize();
    },
    pick(onPick) {
      map.off('click', picking);
      pickCb = onPick;
      el.classList.toggle('picking', !!onPick);
      if (onPick) map.on('click', picking);
    },
  };
}
