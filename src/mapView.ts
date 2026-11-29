// The map of records (adapted from SongMeter Visualizer's mapView): one pin per record,
// coloured by its state; the selected one is ringed.
import L from 'leaflet';
import type { Pair } from './types';

export type PinState = 'ok' | 'issue' | 'none';

export function pinState(p: Pair): PinState {
  if (!p.wav) return 'none';
  return p.issues.length ? 'issue' : 'ok';
}

const COLOR: Record<PinState, string> = { ok: '#7aa882', issue: '#e0a458', none: '#c45c4a' };

function icon(state: PinState, active: boolean): L.DivIcon {
  const size: [number, number] = active ? [28, 34] : [22, 28];
  return L.divIcon({
    className: active ? 'rf-marker is-active' : 'rf-marker',
    html: `<span class="rf-pin" style="--pin:${COLOR[state]}"></span>`,
    iconSize: size,
    iconAnchor: active ? [14, 30] : [11, 26],
  });
}

export type MapController = {
  setPairs: (pairs: Pair[], fit: boolean) => void;
  select: (id: string | null, pan: boolean) => void;
  invalidate: () => void;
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
  const layer = L.layerGroup().addTo(map);
  const ring = L.layerGroup().addTo(map);
  const markers = new Map<string, { m: L.Marker; p: Pair }>();
  let active: string | null = null;

  function drawRing() {
    ring.clearLayers();
    const it = active ? markers.get(active) : null;
    if (!it) return;
    const ll = it.m.getLatLng();
    L.circleMarker(ll, { radius: 18, color: '#f0e0a8', weight: 3, fillOpacity: 0.08, interactive: false }).addTo(ring);
  }

  return {
    setPairs(pairs, fit) {
      layer.clearLayers();
      markers.clear();
      const bounds: L.LatLngExpression[] = [];
      for (const p of pairs) {
        const r = p.record;
        if (r.lat === null || r.lon === null) continue;
        const m = L.marker([r.lat, r.lon], { icon: icon(pinState(p), p.record.id === active), title: r.name });
        m.on('click', () => onSelect(r.id));
        m.addTo(layer);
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
          it.m.setIcon(icon(pinState(it.p), key === active));
          it.m.setZIndexOffset(key === active ? 1000 : 0);
        }
      }
      drawRing();
      const it = id ? markers.get(id) : null;
      if (it && pan) map.panTo(it.m.getLatLng());
    },
    invalidate() {
      map.invalidateSize();
    },
  };
}
