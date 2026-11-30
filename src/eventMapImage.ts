// A picture of a collection event over satellite imagery (Esri World Imagery), drawn here: the
// tiles, then the transect or the area, the points and the centroid, and a caption with the
// event's code, place, dates and size. Saved as a PNG next to the event's file.

import { fitZoom, project, shape, TILE, type Pt } from './eventGeo';
import { derived, eventDate, type EventFile } from './eventsStore';

const TILE_URL = (z: number, x: number, y: number) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
const ATTRIBUTION = 'Imagery © Esri, Maxar, Earthstar Geographics';
// Esri says where it has imagery: {"data":[1]} for a tile that exists, [0] where it would only send
// its grey "Map data not yet available" picture (often at the closest zooms outside cities)
const TILEMAP_URL = (z: number, x: number, y: number) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tilemap/${z}/${y}/${x}/1/1`;
const MAX_ZOOM = 18; // closer than this, even a tiny event shows almost nothing around it

/** The closest zoom (from `z` down) at which Esri has imagery at `q`; `z` if it cannot be asked. */
async function imageryZoom(q: Pt, z: number): Promise<number> {
  for (let zz = z; zz > Math.max(1, z - 6); zz--) {
    const p = project(q, zz);
    try {
      const r = await fetch(TILEMAP_URL(zz, Math.floor(p.x / TILE), Math.floor(p.y / TILE)), { mode: 'cors' });
      if (!r.ok) return zz;
      const j = await r.json();
      if (!Array.isArray(j?.data) || j.data[0] !== 0) return zz; // imagery there (or no clear answer)
    } catch {
      return zz; // offline or refused: keep the zoom planned
    }
  }
  return Math.max(1, z - 6);
}

async function tile(z: number, x: number, y: number): Promise<ImageBitmap | null> {
  const n = 2 ** z;
  const xx = ((x % n) + n) % n;
  if (y < 0 || y >= n) return null;
  try {
    const r = await fetch(TILE_URL(z, xx, y), { mode: 'cors' });
    if (!r.ok) return null;
    return await createImageBitmap(await r.blob());
  } catch {
    return null;
  }
}

const fmtM = (m: number) => (m >= 1000 ? (m / 1000).toFixed(2) + ' km' : Math.round(m) + ' m');
const fmtArea = (a: number) => (a >= 1e6 ? (a / 1e6).toFixed(2) + ' km²' : a >= 1e4 ? (a / 1e4).toFixed(2) + ' ha' : Math.round(a) + ' m²');

/** The event's map view as a PNG (base64, no data: prefix). `labels`: the caption's words. */
export async function renderEventImage(e: EventFile, labels: { length: string; area: string; points: string }, w = 1600, h = 1000): Promise<string> {
  if (!e.points.length) throw new Error('no points');
  const d = derived(e);
  // the closest zoom that holds the whole event, where Esri really has imagery at its centre
  const centre = d.centroid ?? e.points[0];
  const z = await imageryZoom(centre, fitZoom(e.points, w, h, MAX_ZOOM));
  // the view: centred on the points' bounding box
  const xy = e.points.map((q) => project(q, z));
  const cx = (Math.min(...xy.map((p) => p.x)) + Math.max(...xy.map((p) => p.x))) / 2;
  const cy = (Math.min(...xy.map((p) => p.y)) + Math.max(...xy.map((p) => p.y))) / 2;
  const x0 = cx - w / 2;
  const y0 = cy - h / 2;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0b1410';
  ctx.fillRect(0, 0, w, h);
  // the tiles under the view
  const jobs: Promise<void>[] = [];
  for (let tx = Math.floor(x0 / TILE); tx <= Math.floor((x0 + w) / TILE); tx++)
    for (let ty = Math.floor(y0 / TILE); ty <= Math.floor((y0 + h) / TILE); ty++)
      jobs.push(
        tile(z, tx, ty).then((img) => {
          if (img) ctx.drawImage(img, Math.round(tx * TILE - x0), Math.round(ty * TILE - y0));
        }),
      );
  await Promise.all(jobs);
  const px = (q: Pt) => {
    const p = project(q, z);
    return { x: p.x - x0, y: p.y - y0 };
  };
  // the shape
  const s = shape(e.points, e.kind).map(px);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (e.kind === 'area' && s.length >= 3) {
    ctx.beginPath();
    s.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.fillStyle = 'rgba(224,192,119,0.22)';
    ctx.fill();
    ctx.strokeStyle = '#0b1410';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.strokeStyle = '#e0c077';
    ctx.lineWidth = 3;
    ctx.stroke();
  } else if ((e.kind === 'transect' || e.kind === 'area') && s.length >= 2) { // (an area on one line is drawn as that line)
    ctx.beginPath();
    s.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.strokeStyle = '#0b1410';
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.strokeStyle = '#e0c077';
    ctx.lineWidth = 4;
    ctx.stroke();
  }
  // the points (numbered on a transect, which has an order)
  e.points.map(px).forEach((p, i) => {
    ctx.beginPath();
    ctx.arc(p.x, p.y, 7, 0, 2 * Math.PI);
    ctx.fillStyle = '#7aa882';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#0b1410';
    ctx.stroke();
    if (e.kind === 'transect') {
      ctx.font = 'bold 15px "Segoe UI", Arial, sans-serif';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#0b1410';
      ctx.strokeText(String(i + 1), p.x + 10, p.y - 8);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(String(i + 1), p.x + 10, p.y - 8);
    }
  });
  // the centroid: a ringed cross
  if (d.centroid && e.points.length > 1) {
    const c = px(d.centroid);
    ctx.strokeStyle = '#0b1410';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(c.x, c.y, 10, 0, 2 * Math.PI);
    ctx.moveTo(c.x - 16, c.y);
    ctx.lineTo(c.x + 16, c.y);
    ctx.moveTo(c.x, c.y - 16);
    ctx.lineTo(c.x, c.y + 16);
    ctx.stroke();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  // the caption
  const lines = [
    e.code + (e.locality ? ' — ' + e.locality + (e.country ? ', ' + e.country : '') : ''),
    [eventDate(e).replace('T', ' ').replace('/', ' – ').replace('T', ' '), e.collector].filter(Boolean).join(' · '),
    [
      d.lengthM !== null ? labels.length + ' ' + fmtM(d.lengthM) : '',
      d.areaM2 !== null ? labels.area + ' ' + fmtArea(d.areaM2) : '',
      e.points.length + ' ' + labels.points,
      d.centroid ? d.centroid.lat.toFixed(5) + ', ' + d.centroid.lon.toFixed(5) + (d.uncertaintyM ? ' ± ' + fmtM(d.uncertaintyM) : '') : '',
    ]
      .filter(Boolean)
      .join(' · '),
  ].filter(Boolean);
  ctx.font = '600 22px "Segoe UI", Arial, sans-serif';
  const bw = Math.max(...lines.map((l, i) => ((ctx.font = i ? '17px "Segoe UI", Arial, sans-serif' : '600 22px "Segoe UI", Arial, sans-serif'), ctx.measureText(l).width))) + 32;
  const bh = 22 + lines.length * 26;
  ctx.fillStyle = 'rgba(11,20,16,0.82)';
  ctx.fillRect(16, 16, bw, bh);
  lines.forEach((l, i) => {
    ctx.font = i ? '17px "Segoe UI", Arial, sans-serif' : '600 22px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = i ? '#d7e3da' : '#e0c077';
    ctx.fillText(l, 32, 46 + i * 26);
  });
  // a scale bar (metres per pixel at the centre's latitude)
  const mpp = (156543.03392 * Math.cos(((d.centroid ?? e.points[0]).lat * Math.PI) / 180)) / 2 ** z;
  const nice = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000].find((m) => m / mpp >= 80) ?? 50000;
  const bar = nice / mpp;
  ctx.fillStyle = 'rgba(11,20,16,0.82)';
  ctx.fillRect(16, h - 58, bar + 32, 42);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(32, h - 30, bar, 5);
  ctx.font = '15px "Segoe UI", Arial, sans-serif';
  ctx.fillText(fmtM(nice), 32, h - 38);
  ctx.font = '13px "Segoe UI", Arial, sans-serif';
  const aw = ctx.measureText(ATTRIBUTION).width;
  ctx.fillStyle = 'rgba(11,20,16,0.7)';
  ctx.fillRect(w - aw - 20, h - 26, aw + 12, 20);
  ctx.fillStyle = '#d7e3da';
  ctx.fillText(ATTRIBUTION, w - aw - 14, h - 11);
  return canvas.toDataURL('image/png').split(',')[1];
}
