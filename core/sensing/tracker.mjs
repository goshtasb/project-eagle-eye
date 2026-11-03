// Multi-target tracker: constant-velocity Kalman filter per track (x and y axes are
// independent), greedy nearest-neighbour association, tentative → confirmed lifecycle,
// and merging of tracks that collapse onto the same person.

import { RADIO, TRACKER } from '../config.mjs';

const DT = 1 / RADIO.packetRate;

// One axis of a CV Kalman filter. State [p, v], covariance [[a, b], [b, c]].
function predictAxis(s) {
  const q = TRACKER.accelNoise ** 2;
  s.p += s.v * DT;
  const a = s.a + 2 * DT * s.b + DT * DT * s.c + (q * DT ** 4) / 4;
  const b = s.b + DT * s.c + (q * DT ** 3) / 2;
  const c = s.c + q * DT * DT;
  s.a = a; s.b = b; s.c = c;
}

function updateAxis(s, z) {
  const r = TRACKER.measNoise ** 2, S = s.a + r, k1 = s.a / S, k2 = s.b / S, y = z - s.p;
  s.p += k1 * y; s.v += k2 * y;
  const a = (1 - k1) * s.a, b = (1 - k1) * s.b, c = s.c - k2 * s.b;
  s.a = a; s.b = b; s.c = c;
}

const axis = (p) => ({ p, v: 0, a: TRACKER.measNoise ** 2, b: 0, c: 1 });

export class Tracker {
  constructor() { this.reset(); }

  reset() { this.tracks = []; this.nextId = 1; }

  /** @param {{pos:number[], snr:number}[]} detections  @returns confirmed tracks */
  update(detections) {
    for (const t of this.tracks) { predictAxis(t.x); predictAxis(t.y); }

    // Greedy association: closest (track, detection) pairs first, within the gate.
    // Confirmed tracks get first pick so a tentative duplicate cannot steal a person.
    const pairs = [];
    this.tracks.forEach((t, ti) => detections.forEach((d, di) => {
      const e = Math.hypot(d.pos[0] - t.x.p, d.pos[1] - t.y.p);
      if (e < TRACKER.gate) pairs.push([e + (t.id ? 0 : TRACKER.gate), ti, di]);
    }));
    pairs.sort((a, b) => a[0] - b[0]);
    const usedT = new Set(), usedD = new Set();
    for (const [, ti, di] of pairs) {
      if (usedT.has(ti) || usedD.has(di)) continue;
      usedT.add(ti); usedD.add(di);
      const t = this.tracks[ti], d = detections[di];
      updateAxis(t.x, d.pos[0]); updateAxis(t.y, d.pos[1]);
      t.snr = 0.9 * t.snr + 0.1 * d.snr; t.hits++; t.misses = 0;
    }
    this.tracks.forEach((t, ti) => { if (!usedT.has(ti)) { t.misses++; t.x.v *= 0.9; t.y.v *= 0.9; } });
    detections.forEach((d, di) => {
      if (!usedD.has(di)) this.tracks.push({ id: null, x: axis(d.pos[0]), y: axis(d.pos[1]), hits: 1, misses: 0, snr: d.snr, speed: 0 });
    });

    this.tracks = this.tracks.filter((t) => t.misses <= (t.id ? TRACKER.maxMisses : TRACKER.tentativeMisses));
    this.mergeDuplicates();
    for (const t of this.tracks) {
      if (t.id === null && t.hits >= TRACKER.confirmHits) t.id = `T${this.nextId++}`;
      t.pos = [t.x.p, t.y.p]; t.vel = [t.x.v, t.y.v];
      t.speed = 0.85 * t.speed + 0.15 * Math.hypot(t.x.v, t.y.v);
    }
    return this.tracks.filter((t) => t.id !== null);
  }

  // Two tracks sitting on top of each other are one person: keep the older one.
  mergeDuplicates() {
    const dead = new Set();
    for (let i = 0; i < this.tracks.length; i++) for (let j = i + 1; j < this.tracks.length; j++) {
      const a = this.tracks[i], b = this.tracks[j];
      if (dead.has(a) || dead.has(b)) continue;
      if (Math.hypot(a.x.p - b.x.p, a.y.p - b.y.p) < TRACKER.mergeDist) dead.add(a.hits >= b.hits ? b : a);
    }
    this.tracks = this.tracks.filter((t) => !dead.has(t));
  }
}
