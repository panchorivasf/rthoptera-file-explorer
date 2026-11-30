// The shape of a collection event: its points, and from them a transect (the line joining them in
// order) or an area (their convex hull); the centroid, the length or area, the uncertainty radius,
// and the footprint as WKT and GeoJSON (Darwin Core: footprintWKT, decimalLatitude/Longitude,
// coordinateUncertaintyInMeters). Collecting sites are small, so lengths and areas are measured on
// the sphere (haversine) or on a local flat projection, which is exact enough at that scale.

export type Pt = { lat: number; lon: number };
export type Kind = 'points' | 'transect' | 'area';

const R = 6371008.8; // mean Earth radius, m
const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in metres. */
export function distanceM(a: Pt, b: Pt): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function lengthM(pts: Pt[]): number {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += distanceM(pts[i - 1], pts[i]);
  return s;
}

/** The convex hull (counter-clockwise, no repeated point); fewer than 3 distinct points: as given. */
export function convexHull(pts: Pt[]): Pt[] {
  const p = [...new Map(pts.map((q) => [q.lon.toFixed(8) + ',' + q.lat.toFixed(8), q])).values()].sort((a, b) => a.lon - b.lon || a.lat - b.lat);
  if (p.length < 3) return p;
  const cross = (o: Pt, a: Pt, b: Pt) => (a.lon - o.lon) * (b.lat - o.lat) - (a.lat - o.lat) * (b.lon - o.lon);
  const lower: Pt[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: Pt[] = [];
  for (const q of [...p].reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

// a local flat projection (metres east and north of `o`)
function local(o: Pt) {
  const k = Math.cos(rad(o.lat));
  return {
    to: (q: Pt) => ({ x: rad(q.lon - o.lon) * R * k, y: rad(q.lat - o.lat) * R }),
    from: (x: number, y: number): Pt => ({ lat: o.lat + (y / R) * (180 / Math.PI), lon: o.lon + (x / (R * k)) * (180 / Math.PI) }),
  };
}

const mean = (pts: Pt[]): Pt => ({ lat: pts.reduce((s, q) => s + q.lat, 0) / pts.length, lon: pts.reduce((s, q) => s + q.lon, 0) / pts.length });

/** Area of a polygon (its ring, unclosed) in square metres. */
export function areaM2(ring: Pt[]): number {
  if (ring.length < 3) return 0;
  const L = local(mean(ring));
  const xy = ring.map(L.to);
  let s = 0;
  for (let i = 0; i < xy.length; i++) {
    const a = xy[i];
    const b = xy[(i + 1) % xy.length];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

/** Points that enclose no real surface (all on a line, or nearly): an "area" of them is a line. */
export function flatArea(pts: Pt[]): boolean {
  const ring = convexHull(pts);
  return ring.length < 3 || areaM2(ring) < 1;
}

/** The two points farthest apart (the line a flat area really is). */
export function farthestPair(pts: Pt[]): Pt[] {
  let best: Pt[] = pts.slice(0, 2);
  let d = -1;
  for (let i = 0; i < pts.length; i++)
    for (let j = i + 1; j < pts.length; j++) {
      const k = distanceM(pts[i], pts[j]);
      if (k > d) {
        d = k;
        best = [pts[i], pts[j]];
      }
    }
  return best;
}

/** The centroid: of the polygon's area, of the line's length, or the mean of the points. */
export function centroid(pts: Pt[], kind: Kind): Pt | null {
  if (!pts.length) return null;
  if (pts.length === 1) return { ...pts[0] };
  if (kind === 'area' && flatArea(pts)) return centroid(farthestPair(pts), 'transect');
  if (kind === 'area') {
    const ring = convexHull(pts);
    if (ring.length >= 3) {
      const L = local(mean(ring));
      const xy = ring.map(L.to);
      let a = 0;
      let cx = 0;
      let cy = 0;
      for (let i = 0; i < xy.length; i++) {
        const p = xy[i];
        const q = xy[(i + 1) % xy.length];
        const c = p.x * q.y - q.x * p.y;
        a += c;
        cx += (p.x + q.x) * c;
        cy += (p.y + q.y) * c;
      }
      if (Math.abs(a) > 1e-9) return L.from(cx / (3 * a), cy / (3 * a));
    }
  }
  if (kind === 'transect') {
    const L = local(mean(pts));
    let total = 0;
    let cx = 0;
    let cy = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = L.to(pts[i - 1]);
      const b = L.to(pts[i]);
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      total += d;
      cx += ((a.x + b.x) / 2) * d;
      cy += ((a.y + b.y) / 2) * d;
    }
    if (total > 0) return L.from(cx / total, cy / total);
  }
  return mean(pts);
}

/** The radius around the centroid that holds the whole event (coordinateUncertaintyInMeters). */
export function uncertaintyM(pts: Pt[], c: Pt | null): number | null {
  if (!c || !pts.length) return null;
  return Math.max(...pts.map((q) => distanceM(c, q)));
}

const f = (v: number) => +v.toFixed(6);

/** The shape drawn by the event: a point, the transect, or the area (closed ring). */
export function shape(pts: Pt[], kind: Kind): Pt[] {
  if (kind === 'area') return flatArea(pts) ? farthestPair(pts) : convexHull(pts);
  return pts;
}

/** Footprint as WKT (longitude first, as WKT and Darwin Core's footprintWKT want). */
export function footprintWkt(pts: Pt[], kind: Kind): string | null {
  if (!pts.length) return null;
  const xy = (q: Pt) => f(q.lon) + ' ' + f(q.lat);
  if (pts.length === 1) return `POINT (${xy(pts[0])})`;
  if (kind === 'transect') return `LINESTRING (${pts.map(xy).join(', ')})`;
  if (kind === 'area') {
    if (flatArea(pts)) return `LINESTRING (${farthestPair(pts).map(xy).join(', ')})`;
    const ring = convexHull(pts);
    return `POLYGON ((${[...ring, ring[0]].map(xy).join(', ')}))`;
  }
  return `MULTIPOINT (${pts.map((q) => '(' + xy(q) + ')').join(', ')})`;
}

/** The same footprint as a GeoJSON geometry. */
export function footprintGeoJson(pts: Pt[], kind: Kind): any {
  if (!pts.length) return null;
  const c = (q: Pt) => [f(q.lon), f(q.lat)];
  if (pts.length === 1) return { type: 'Point', coordinates: c(pts[0]) };
  if (kind === 'transect') return { type: 'LineString', coordinates: pts.map(c) };
  if (kind === 'area') {
    if (flatArea(pts)) return { type: 'LineString', coordinates: farthestPair(pts).map(c) };
    const ring = convexHull(pts);
    return { type: 'Polygon', coordinates: [[...ring, ring[0]].map(c)] };
  }
  return { type: 'MultiPoint', coordinates: pts.map(c) };
}

// ---------------------------------------------------------------- web mercator (map images)
export const TILE = 256;
/** World pixel coordinates at zoom z. */
export function project(q: Pt, z: number): { x: number; y: number } {
  const s = TILE * 2 ** z;
  const sin = Math.min(0.9999, Math.max(-0.9999, Math.sin(rad(q.lat))));
  return { x: ((q.lon + 180) / 360) * s, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * s };
}

/** The highest zoom (≤ maxZ) at which the points, with a margin, fit in w × h pixels. */
export function fitZoom(pts: Pt[], w: number, h: number, maxZ = 18, margin = 0.15): number {
  if (pts.length < 2) return Math.min(maxZ, 16);
  for (let z = maxZ; z >= 1; z--) {
    const xy = pts.map((q) => project(q, z));
    const dx = Math.max(...xy.map((p) => p.x)) - Math.min(...xy.map((p) => p.x));
    const dy = Math.max(...xy.map((p) => p.y)) - Math.min(...xy.map((p) => p.y));
    if (dx <= w * (1 - 2 * margin) && dy <= h * (1 - 2 * margin)) return z;
  }
  return 1;
}
