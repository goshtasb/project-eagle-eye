// Apartment floor plan: rooms, doors, walls, furniture and seats. Single home for
// geometry — the simulator, the renderer and the minimap all read it from here.

export const APARTMENT = { width: 10, depth: 9, wallHeight: 2.6 };

export const ROOMS = [
  { id: 'living', label: 'LIVING ROOM', x0: 0, y0: 0, x1: 6, y1: 5 },
  { id: 'kitchen', label: 'KITCHEN', x0: 6, y0: 0, x1: 10, y1: 5 },
  { id: 'bedroom', label: 'BEDROOM', x0: 0, y0: 5, x1: 6, y1: 9 },
  { id: 'bath', label: 'BATH', x0: 6, y0: 5, x1: 10, y1: 9 },
];

// Doors: an opening in an interior wall connecting two rooms.
export const DOORS = [
  { a: 'living', b: 'kitchen', axis: 'x', at: 6, from: 1.4, to: 3.0 },
  { a: 'living', b: 'bedroom', axis: 'y', at: 5, from: 2.0, to: 3.0 },
  { a: 'kitchen', b: 'bath', axis: 'y', at: 5, from: 7.2, to: 8.1 },
];

export const doorCenter = (d) => (d.axis === 'x' ? [d.at, (d.from + d.to) / 2] : [(d.from + d.to) / 2, d.at]);

// Wall segments [x0,y0,x1,y1] with door gaps cut out (used by the 3-D view & minimap).
export function wallSegments() {
  const { width: W, depth: D } = APARTMENT;
  const raw = [
    [0, 0, W, 0], [W, 0, W, D], [W, D, 0, D], [0, D, 0, 0], // exterior
    [6, 0, 6, 9],  // interior north-south wall
    [0, 5, 10, 5], // interior east-west wall
  ];
  const out = [];
  for (const [x0, y0, x1, y1] of raw) {
    const vertical = x0 === x1;
    const lo = vertical ? Math.min(y0, y1) : Math.min(x0, x1);
    const hi = vertical ? Math.max(y0, y1) : Math.max(x0, x1);
    const gaps = DOORS.filter((d) => (vertical ? d.axis === 'x' && d.at === x0 : d.axis === 'y' && d.at === y0))
      .sort((p, q) => p.from - q.from);
    let cur = lo;
    for (const g of gaps) {
      if (g.from > cur) out.push(vertical ? [x0, cur, x0, g.from] : [cur, y0, g.from, y0]);
      cur = Math.max(cur, g.to);
    }
    if (cur < hi) out.push(vertical ? [x0, cur, x0, hi] : [cur, y0, hi, y0]);
  }
  return out;
}

// Furniture boxes: centre [x,y], size [sx,sy,sz]. `rcs` = static radar cross-section
// used by the CSI simulator (furniture is part of the static multipath).
export const FURNITURE = [
  { id: 'sofa', room: 'living', c: [1.6, 3.9], s: [2.4, 0.9, 0.8], rcs: 0.25 },
  { id: 'tv', room: 'living', c: [1.6, 0.25], s: [1.6, 0.3, 1.1], rcs: 0.35 },
  { id: 'coffee', room: 'living', c: [1.6, 2.4], s: [1.1, 0.6, 0.4], rcs: 0.1 },
  { id: 'counter', room: 'kitchen', c: [8.0, 0.35], s: [3.6, 0.6, 0.9], rcs: 0.4 },
  { id: 'table', room: 'kitchen', c: [8.1, 3.0], s: [1.4, 0.9, 0.75], rcs: 0.2 },
  { id: 'bed', room: 'bedroom', c: [1.4, 7.5], s: [2.0, 2.4, 0.55], rcs: 0.3 },
  { id: 'wardrobe', room: 'bedroom', c: [5.4, 8.6], s: [1.0, 0.6, 2.0], rcs: 0.35 },
  { id: 'tub', room: 'bath', c: [9.1, 7.8], s: [1.6, 1.8, 0.6], rcs: 0.3 },
];

// Seats: where simulated people sit. `face` = heading (radians) while seated.
export const SEATS = [
  { room: 'living', pos: [1.1, 3.75], face: -Math.PI / 2 },
  { room: 'living', pos: [2.2, 3.75], face: -Math.PI / 2 },
  { room: 'kitchen', pos: [8.1, 3.75], face: -Math.PI / 2 },
  { room: 'kitchen', pos: [7.1, 3.0], face: 0 },
  { room: 'bedroom', pos: [2.75, 7.2], face: 0 },
];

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
