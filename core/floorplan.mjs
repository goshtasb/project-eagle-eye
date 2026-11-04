// Floor plan of the loaded site: rooms, doors, walls, furniture and seats. The
// simulator, the renderer and the minimap all read geometry from here; the numbers
// themselves live in the site file (sites/*.json).

import { SITE } from './site.mjs';

export const ROOMS = SITE.rooms;
export const DOORS = SITE.doors;
export const FURNITURE = SITE.furniture.map((f) => ({ rcs: 0.3, ...f }));
export const SEATS = SITE.seats;

// Bounding box of all rooms (the floor plan's extent; origin assumed at 0,0).
export const APARTMENT = {
  width: Math.max(...ROOMS.map((r) => r.x1)),
  depth: Math.max(...ROOMS.map((r) => r.y1)),
  wallHeight: SITE.wallHeight,
};

export const doorCenter = (d) => (d.axis === 'x' ? [d.at, (d.from + d.to) / 2] : [(d.from + d.to) / 2, d.at]);

// Wall segments [x0,y0,x1,y1]: every room edge, de-duplicated (shared walls appear
// once), with door openings cut out. Used by the 3-D view and the minimap.
export function wallSegments() {
  const seen = new Set(), raw = [];
  for (const r of ROOMS) {
    for (const e of [[r.x0, r.y0, r.x1, r.y0], [r.x1, r.y0, r.x1, r.y1], [r.x0, r.y1, r.x1, r.y1], [r.x0, r.y0, r.x0, r.y1]]) {
      const key = e.join(',');
      if (!seen.has(key)) { seen.add(key); raw.push(e); }
    }
  }
  const out = [];
  for (const [x0, y0, x1, y1] of raw) {
    const vertical = x0 === x1;
    const lo = vertical ? y0 : x0, hi = vertical ? y1 : x1;
    const gaps = DOORS.filter((d) => (vertical ? d.axis === 'x' && d.at === x0 : d.axis === 'y' && d.at === y0))
      .sort((p, q) => p.from - q.from);
    let cur = lo;
    for (const g of gaps) {
      if (g.to <= lo || g.from >= hi) continue;
      if (g.from > cur) out.push(vertical ? [x0, cur, x0, g.from] : [cur, y0, g.from, y0]);
      cur = Math.max(cur, g.to);
    }
    if (cur < hi) out.push(vertical ? [x0, cur, x0, hi] : [cur, y0, hi, y0]);
  }
  return out;
}

export const roomAt = (x, y) => ROOMS.find((r) => x >= r.x0 && x < r.x1 && y >= r.y0 && y < r.y1);

// Random free standing spot inside a room (keeps 0.6 m from walls, avoids furniture).
export function randomSpot(roomId, rand = Math.random) {
  const r = ROOMS.find((q) => q.id === roomId);
  for (let i = 0; i < 50; i++) {
    const x = r.x0 + 0.6 + rand() * (r.x1 - r.x0 - 1.2);
    const y = r.y0 + 0.6 + rand() * (r.y1 - r.y0 - 1.2);
    const hit = FURNITURE.some((f) => Math.abs(x - f.c[0]) < f.s[0] / 2 + 0.35 && Math.abs(y - f.c[1]) < f.s[1] / 2 + 0.35);
    if (!hit) return [x, y];
  }
  return [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2];
}

// Waypoint route between two points: breadth-first search over the room/door graph,
// stepping through door centres (with a short approach point on each side).
export function route(from, to) {
  const a = roomAt(...from)?.id, b = roomAt(...to)?.id;
  if (!a || !b || a === b) return [to];
  const prev = { [a]: null }, queue = [a];
  while (queue.length) {
    const cur = queue.shift();
    if (cur === b) break;
    for (const d of DOORS) {
      const nxt = d.a === cur ? d.b : d.b === cur ? d.a : null;
      if (nxt && !(nxt in prev)) { prev[nxt] = { room: cur, door: d }; queue.push(nxt); }
    }
  }
  const pts = [];
  for (let r = b; prev[r]; r = prev[r].room) {
    const d = prev[r].door, [cx, cy] = doorCenter(d);
    const off = d.axis === 'x' ? [0.5, 0] : [0, 0.5];
    const sideIn = roomAt(cx + off[0], cy + off[1])?.id === r ? 1 : -1;
    pts.unshift([cx - off[0] * sideIn, cy - off[1] * sideIn], [cx + off[0] * sideIn, cy + off[1] * sideIn]);
  }
  return [...pts, to];
}
