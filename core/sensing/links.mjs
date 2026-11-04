// Link sensing for real, narrowband hardware (ESP32: 20/40 MHz, 52–114 subcarriers).
//
// At 20 MHz one range bin is ~15 m, so the wideband "imaging" approach cannot work.
// Each router→receiver link is scored on its own:
//
//   • amplitude only — ESP32 phase is too corrupted by clock offsets to rely on, and
//     amplitudes are normalised per packet to cancel automatic gain control;
//   • motion score   — how much the subcarrier amplitudes fluctuate over the last
//     second, in standard deviations above what the EMPTY room produced at calibration;
//   • presence score — how far the average amplitude profile has moved away from the
//     empty-room profile (a person standing still still changes the multipath).
//
// What this deliberately does NOT do: estimate a position. With one router every link
// starts at the router, so the links never cross, and in testing the per-link scores
// did not reliably indicate which link the person was nearest. Showing a dot or a zone
// would be guessing. (A position map needs crossing links — several transmitters — and
// validation on real hardware; see README "Roadmap".)

import { LINKS, LINKSENSE, RADIO } from '../config.mjs';

const W = Math.max(5, Math.round(LINKSENSE.motionWindowSec * RADIO.packetRate));

const rawAmplitudes = (link) => Float64Array.from(link.re, (r, k) => Math.hypot(r, link.im[k]));

/** Normalise an amplitude vector so the mean over valid subcarriers is 1 (cancels AGC). */
export function normalise(a, valid) {
  let sum = 0, cnt = 0;
  for (let k = 0; k < a.length; k++) if (!valid || valid[k]) { sum += a[k]; cnt++; }
  const m = sum / (cnt || 1) || 1;
  return a.map((v) => v / m);
}

function stats(win, mu, valid) {
  const n = mu.length, T = win.length;
  let motion = 0, dev = 0, cnt = 0;
  for (let k = 0; k < n; k++) {
    if (!valid[k]) continue;
    let s = 0, s2 = 0;
    for (let t = 0; t < T; t++) { s += win[t][k]; s2 += win[t][k] ** 2; }
    const mean = s / T, sd = Math.sqrt(Math.max(0, s2 / T - mean * mean));
    motion += sd / mu[k]; dev += ((mean - mu[k]) / mu[k]) ** 2; cnt++;
  }
  return { motion: motion / cnt, dev: Math.sqrt(dev / cnt) };
}

const meanSd = (xs) => {
  const m = xs.reduce((a, v) => a + v, 0) / xs.length;
  return [m, Math.sqrt(xs.reduce((a, v) => a + (v - m) ** 2, 0) / xs.length)];
};

export class LinkSensor {
  constructor() { this.reset(); }

  reset() { this.calib = LINKS.map(() => []); this.base = null; this.wins = LINKS.map(() => []); }

  get calibrated() { return !!this.base; }

  /** Feed an empty-room packet. Returns calibration progress 0..1. */
  addCalibration(packet) {
    packet.links.forEach((l, i) => this.calib[i].push(rawAmplitudes(l)));
    const need = Math.round(LINKSENSE.calibrationSec * RADIO.packetRate);
    if (this.calib[0].length >= need) this.finishCalibration();
    return Math.min(1, this.calib[0].length / need);
  }

  finishCalibration() {
    this.base = this.calib.map((raw) => {
      // Pass 1: find the usable subcarriers (drop null / guard bins); pass 2: normalise
      // over exactly those, the same way live packets are normalised.
      const n = raw[0].length, rough = new Float64Array(n);
      for (const a of raw) normalise(a).forEach((v, k) => { rough[k] += v / raw.length; });
      const med = [...rough].sort((a, b) => a - b)[n >> 1];
      const valid = Uint8Array.from(rough, (v) => (v > 0.1 * med ? 1 : 0));
      const amps = raw.map((a) => normalise(a, valid)), mu = new Float64Array(n);
      for (const a of amps) for (let k = 0; k < n; k++) mu[k] += a[k] / amps.length;
      const ms = [], ds = [];
      for (let t = W; t <= amps.length; t += Math.max(1, W >> 2)) {
        const s = stats(amps.slice(t - W, t), mu, valid); ms.push(s.motion); ds.push(s.dev);
      }
      const [m0, sm] = meanSd(ms), [d0, sd] = meanSd(ds);
      // Floors keep a very quiet calibration from turning tiny drifts into huge scores.
      return { mu, valid, m0, sm: Math.max(sm, 0.15 * m0, 1e-4), d0, sd: Math.max(sd, 0.15 * d0, 1e-4) };
    });
    this.calib = LINKS.map(() => []);
  }

  /** Score one packet → per-link motion / presence scores and evidence. */
  process(packet) {
    const scores = packet.links.map((l, i) => {
      const b = this.base[i], a = normalise(rawAmplitudes(l), b.valid), win = this.wins[i];
      win.push(a); if (win.length > W) win.shift();
      const s = stats(win, b.mu, b.valid);
      return { id: LINKS[i].id, amp: a, motion: (s.motion - b.m0) / b.sm, presence: (s.dev - b.d0) / b.sd };
    });
    // Evidence per link: 1 = at the detection threshold.
    const evidence = scores.map((s) => Math.max(0, s.motion / LINKSENSE.motionThreshold, s.presence / LINKSENSE.presenceThreshold));
    return { scores, evidence };
  }
}
