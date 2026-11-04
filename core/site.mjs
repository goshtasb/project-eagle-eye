// The site: a description of ONE physical (or demo) place — rooms, the transmitter
// (your router), the CSI receivers and the radio settings. Everything else in the code
// is site-independent; to sense your own home you edit a JSON file, not the code.
//
// Which site is loaded:
//   • Node (server, tests): the file in $EAGLE_SITE, else sites/demo.json
//   • Browser: GET /api/site from the Eagle Eye server, else sites/demo.json
//     (static hosting such as GitHub Pages)

const DEMO = new URL('../sites/demo.json', import.meta.url);
const isNode = typeof window === 'undefined' && typeof process !== 'undefined' && !!process.versions?.node;

async function load() {
  if (isNode) {
    const { readFile } = await import('node:fs/promises');
    const path = process.env.EAGLE_SITE || DEMO;
    return JSON.parse(await readFile(path, 'utf8'));
  }
  for (const url of ['/api/site', DEMO]) {
    try { const r = await fetch(url); if (r.ok) return await r.json(); } catch { /* try next */ }
  }
  throw new Error('could not load a site description');
}

const fail = (msg) => { throw new Error(`Invalid site file: ${msg}. See README → "Describe your home".`); };
const isPos = (p, n = 3) => Array.isArray(p) && p.length === n && p.every(Number.isFinite);

/** Checks a site description and fills in defaults. Throws a readable error on mistakes. */
export function validateSite(s) {
  if (!s || typeof s !== 'object') fail('not a JSON object');
  if (!['imaging', 'links'].includes(s.sensing)) fail('"sensing" must be "links" (ESP32 / any 20–40 MHz hardware) or "imaging" (simulated wideband demo)');
  if (!Array.isArray(s.rooms) || !s.rooms.length) fail('"rooms" must list at least one room');
  for (const r of s.rooms) {
    if (![r.x0, r.y0, r.x1, r.y1].every(Number.isFinite) || r.x1 <= r.x0 || r.y1 <= r.y0) fail(`room "${r.id}" needs x0 < x1 and y0 < y1 (metres)`);
  }
  if (!s.transmitter || !isPos(s.transmitter.pos)) fail('"transmitter.pos" must be [x, y, z] in metres');
  if (!Array.isArray(s.receivers) || !s.receivers.length) fail('"receivers" must list at least one receiver');
  for (const r of s.receivers) if (!r.id || !isPos(r.pos)) fail(`every receiver needs an "id" and "pos": [x, y, z] (problem: ${JSON.stringify(r)})`);
  const r = s.radio ?? fail('"radio" is missing');
  for (const k of ['fc', 'bandwidth', 'nSub', 'packetRate']) if (!(r[k] > 0)) fail(`"radio.${k}" must be a positive number`);
  const links = s.links ?? 'star';
  if (!['star', 'mesh'].includes(links)) fail('"links" must be "star" (router → each receiver) or "mesh" (every pair)');
  const nLinks = links === 'mesh' ? ((s.receivers.length + 1) * s.receivers.length) / 2 : s.receivers.length;
  if (s.sensing === 'imaging' && (r.bandwidth < 160e6 || nLinks < 6)) {
    fail('"imaging" needs ≥160 MHz bandwidth and ≥6 links; real ESP32 / 20–40 MHz setups must use "sensing": "links"');
  }
  return {
    name: s.name ?? 'Unnamed site', description: s.description ?? '', sensing: s.sensing, links,
    radio: { simNoiseStd: 0.003, ...r }, wallHeight: s.wallHeight ?? 2.5,
    rooms: s.rooms.map((q) => ({ label: String(q.id ?? '').toUpperCase(), ...q })),
    doors: s.doors ?? [], furniture: s.furniture ?? [],
    seats: (s.seats ?? []).map((q) => ({ pos: q.pos, face: ((q.faceDeg ?? 0) * Math.PI) / 180 })),
    transmitter: s.transmitter, receivers: s.receivers,
    ghost: s.ghost ?? null, // optional { pos: [x, y] } for the simulator's false-positive reflector
  };
}

export const SITE = validateSite(await load());
