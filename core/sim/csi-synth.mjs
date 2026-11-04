// Synthetic CSI source.
//
// HOW THE CSI IS GENERATED
// For every link (tx→rx) and subcarrier k at frequency f_k, the channel is a sum of
// propagation paths, each with complex gain a_p and length d_p:
//
//     H_k = Σ_p a_p · exp(−j·2π·f_k·d_p / c)  +  noise
//
//  • static paths: the line-of-sight path, first-order reflections off the exterior
//    walls, floor and ceiling (image method), and furniture scatterers;
//  • shadowing: a body standing in the direct path's first Fresnel zone attenuates the
//    line-of-sight component (up to ~8 dB) — the dominant effect for narrowband
//    link sensing in real rooms;
//  • dynamic paths: single-bounce echoes off each body part of each virtual person
//    (bistatic radar equation, amplitude ∝ σ / (d_tx · d_rx)). The chest scatterer moves
//    with breathing (~4.5 mm) and heartbeat (~0.35 mm), which shows up as a tiny phase
//    modulation of that path — the signal the vitals stage later recovers.
// Real-radio impairments are then applied per packet: a random common phase (carrier
// frequency offset) and a random linear phase slope across subcarriers (sampling time
// offset). The sensing pipeline must remove those, exactly as it would on real CSI.
//
// A real-hardware source only has to emit the same packet shape — see
// server/sources/udp-csi-source.mjs.

import { C, CALIBRATION_PACKETS, LINKS, RADIO, subcarrierFreqs } from '../config.mjs';
import { APARTMENT, FURNITURE, ROOMS } from '../floorplan.mjs';
import { SITE } from '../site.mjs';
import { dist3, gauss, mulberry32 } from '../dsp.mjs';
import { GhostReflector, VirtualPerson } from './people.mjs';

const K_STATIC = 0.35;  // bistatic scattering scale for furniture
const K_BODY = 0.5;     // bistatic scattering scale for body parts
const SHADOW_DEPTH = 0.6;  // max fractional LOS amplitude loss when a torso blocks it
const BODY_RADIUS = 0.25;  // m, torso half-width used for blockage

// Line-of-sight attenuation from bodies near the tx→rx segment (knife-edge-like
// Gaussian in the lateral distance, widened by the first Fresnel-zone radius).
function losShadow(link, chests, lambda) {
  const [ax, ay] = link.tx, [bx, by] = link.rx, dx = bx - ax, dy = by - ay, d0 = Math.hypot(dx, dy);
  let gain = 1;
  for (const c of chests) {
    const t = ((c[0] - ax) * dx + (c[1] - ay) * dy) / (d0 * d0);
    if (t <= 0 || t >= 1) continue;
    const r = Math.abs((c[0] - ax) * dy - (c[1] - ay) * dx) / d0;
    const fresnel = Math.sqrt((lambda * t * (1 - t) * d0 * d0) / d0);
    gain *= 1 - SHADOW_DEPTH * Math.exp(-((r / (BODY_RADIUS + fresnel)) ** 2));
  }
  return gain;
}

// Where the simulated false-positive reflector sits: from the site, else the centre of
// the largest room.
function ghostPos() {
  if (SITE.ghost?.pos) return SITE.ghost.pos;
  const r = [...ROOMS].sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0))[0];
  return [(r.x0 + r.x1) / 2 + 0.4, (r.y0 + r.y1) / 2 + 0.3];
}

// Add one path (amplitude a, length d) into H using a phase-rotation recurrence.
function addPath(re, im, freqs, a, d) {
  const df = freqs[1] - freqs[0];
  const th0 = (-2 * Math.PI * freqs[0] * d) / C, dth = (-2 * Math.PI * df * d) / C;
  let cr = Math.cos(th0), ci = Math.sin(th0);
  const sr = Math.cos(dth), si = Math.sin(dth);
  for (let k = 0; k < re.length; k++) {
    re[k] += a * cr; im[k] += a * ci;
    const nr = cr * sr - ci * si; ci = cr * si + ci * sr; cr = nr;
  }
}

function addScatterer(re, im, freqs, link, p, sigma, k) {
  const d1 = dist3(link.tx, p), d2 = dist3(p, link.rx);
  addPath(re, im, freqs, (k * sigma) / (d1 * d2), d1 + d2);
}

function staticChannel(link, freqs) {
  const re = new Float64Array(freqs.length), im = new Float64Array(freqs.length);
  const losRe = new Float64Array(freqs.length), losIm = new Float64Array(freqs.length);
  const { width: W, depth: D, wallHeight: Hc } = APARTMENT;
  addPath(losRe, losIm, freqs, 1 / dist3(link.tx, link.rx), dist3(link.tx, link.rx)); // kept apart: shadowable
  const [x, y, z] = link.tx;
  const images = [[[-x, y, z], 0.35], [[2 * W - x, y, z], 0.35], [[x, -y, z], 0.35],
    [[x, 2 * D - y, z], 0.35], [[x, y, -z], 0.3], [[x, y, 2 * Hc - z], 0.2]];
  for (const [img, gamma] of images) { const d = dist3(img, link.rx); addPath(re, im, freqs, gamma / d, d); }
  for (const f of FURNITURE) addScatterer(re, im, freqs, link, [f.c[0], f.c[1], f.s[2] * 0.7], f.rcs, K_STATIC);
  return { re, im, losRe, losIm };
}

export class SimulationSource {
  constructor({ seed = 7, people = 2, speed = 1, ghost = false, calibrationPackets = CALIBRATION_PACKETS } = {}) {
    this.freqs = subcarrierFreqs();
    this.static = LINKS.map((l) => staticChannel(l, this.freqs));
    this.opts = { seed, people, speed, ghost, calibrationPackets };
    this.reset();
  }

  // Restart the scene: room is empty for `calibrationPackets`, then people walk in.
  reset() {
    this.rand = mulberry32(this.opts.seed++);
    this.t = 0; this.packet = 0; this.nextId = 1;
    this.persons = []; this.takenSeats = new Set();
    this.ghost = this.opts.ghost ? new GhostReflector(ghostPos()) : null;
  }

  setPeople(n) { this.opts.people = Math.max(0, Math.min(3, n | 0)); }
  setSpeed(s) { this.opts.speed = Math.max(0.1, Math.min(3, +s || 1)); }
  setGhost(on) { this.opts.ghost = !!on; this.ghost = on ? (this.ghost ?? new GhostReflector(ghostPos())) : null; }
  get calibrating() { return this.packet < this.opts.calibrationPackets; }

  syncPopulation() {
    if (this.calibrating) return;
    while (this.persons.length < this.opts.people)
      this.persons.push(new VirtualPerson(`P${this.nextId++}`, this.rand, this.takenSeats));
    while (this.persons.length > this.opts.people) {
      const p = this.persons.pop();
      for (const s of [p.seat, p.pendingSeat]) if (s) this.takenSeats.delete(s);
    }
  }

  /** Produce one CSI packet for every link: { t, links:[{id,re,im}], truth }. */
  nextPacket() {
    const dt = 1 / RADIO.packetRate;
    this.syncPopulation();
    for (const p of this.persons) p.step(dt, this.opts.speed);
    this.ghost?.step(dt);
    // The ghost only exists after calibration — otherwise it would be part of the background.
    const ghost = this.calibrating ? null : this.ghost;
    const movers = [...this.persons.map((p) => p.scatterers()), ...(ghost ? [ghost.scatterers()] : [])];

    const chests = this.persons.map((p) => p.scatterers()[0][0]);
    const lambda = C / RADIO.fc;
    const links = LINKS.map((link, li) => {
      const st = this.static[li], g = losShadow(link, chests, lambda);
      const re = st.re.map((v, k) => v + g * st.losRe[k]), im = st.im.map((v, k) => v + g * st.losIm[k]);
      for (const parts of movers) for (const [pt, sigma] of parts) addScatterer(re, im, this.freqs, link, pt, sigma, K_BODY);
      // Impairments: common phase (CFO) + linear phase slope (STO) + AWGN.
      const phi0 = this.rand() * 2 * Math.PI, slope = (this.rand() - 0.5) * 0.1;
      const outRe = new Float32Array(re.length), outIm = new Float32Array(re.length);
      for (let k = 0; k < re.length; k++) {
        const ph = phi0 + slope * k, c = Math.cos(ph), s = Math.sin(ph);
        outRe[k] = re[k] * c - im[k] * s + gauss(this.rand) * RADIO.noiseStd;
        outIm[k] = re[k] * s + im[k] * c + gauss(this.rand) * RADIO.noiseStd;
      }
      return { id: link.id, re: outRe, im: outIm };
    });

    const truth = [...this.persons.map((p) => p.truth()), ...(ghost ? [ghost.truth()] : [])];
    this.t += dt; this.packet++;
    return { t: this.t, links, truth };
  }

  // Push-mode interface shared with real hardware sources.
  start(onPacket) { this.stop(); this.timer = setInterval(() => onPacket(this.nextPacket()), 1000 / RADIO.packetRate); }
  stop() { clearInterval(this.timer); this.timer = null; }
  get running() { return !!this.timer; }
}
