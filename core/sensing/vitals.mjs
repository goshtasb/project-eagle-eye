// Vital signs from the carrier phase of each tracked person's echo.
//
// A chest moving by Δ changes the echo's path length by ≈2Δ, i.e. its carrier phase by
// 4πΔ/λ (λ ≈ 4.9 cm at 6.1 GHz): ~4.5 mm of breathing → ~1 rad, a ~0.35 mm heartbeat
// → ~0.09 rad. On the complex plane the echo therefore traces a short arc. Per link we
// buffer the complex echo and project it onto its principal axis (PCA). Unlike phase
// unwrapping this cannot "slip" by 2π at low SNR — slips integrate into a random walk
// that biases the breathing estimate towards the bottom of the band. Then:
//   • sum the per-link power spectra (links see the chest from different angles, so
//     their phase signals can have opposite sign — summing power is sign-agnostic);
//   • breathing = strongest peak in 0.1–0.6 Hz;
//   • heart = strongest peak in 0.8–2.2 Hz, skipping breathing harmonics.
// Vitals are only trusted while the person is still; walking resets the window.

import { RADIO, VITALS } from '../config.mjs';
import { bandPeak, bandpass, powerSpectrum } from '../dsp.mjs';

const FS = RADIO.packetRate, W = VITALS.windowSec * FS;

function downsample(x, n) {
  if (x.length <= n) return Array.from(x);
  return Array.from({ length: n }, (_, i) => x[Math.floor((i * (x.length - 1)) / (n - 1))]);
}

// Project complex samples onto their principal axis (largest-variance direction).
function principalProjection(re, im) {
  const n = re.length;
  let mr = 0, mi = 0;
  for (let i = 0; i < n; i++) { mr += re[i]; mi += im[i]; }
  mr /= n; mi /= n;
  let a = 0, b = 0, c = 0;
  for (let i = 0; i < n; i++) { const x = re[i] - mr, y = im[i] - mi; a += x * x; b += x * y; c += y * y; }
  const th = 0.5 * Math.atan2(2 * b, a - c), cx = Math.cos(th), cy = Math.sin(th);
  return Float64Array.from(re, (r, i) => (r - mr) * cx + (im[i] - mi) * cy);
}

function normalise(x) {
  const m = x.reduce((a, v) => Math.max(a, Math.abs(v)), 1e-12);
  return x.map((v) => Math.round((v / m) * 1000) / 1000);
}

export class VitalsEstimator {
  constructor() { this.state = new Map(); }

  reset() { this.state.clear(); }

  prune(activeIds) { for (const id of this.state.keys()) if (!activeIds.has(id)) this.state.delete(id); }

  fresh(prev) {
    return { re: null, im: null, moving: 0, n: 0, tick: 0, out: { state: 'ACQUIRING', progress: 0,
      br: prev?.out.br ?? null, hr: prev?.out.hr ?? null, brSnr: 0, hrSnr: 0, breathWave: [], heartWave: [] } };
  }

  /** Feed one packet's echo samples (per link complex) for a track; returns its vitals. */
  update(id, z, speed) {
    let s = this.state.get(id);
    if (!s) { s = this.fresh(null); this.state.set(id, s); }
    s.moving = speed > VITALS.motionSpeed ? s.moving + 1 : 0;
    if (s.moving > VITALS.motionHold) {
      const keep = this.fresh(s);
      keep.out.state = 'MOTION'; keep.moving = s.moving;
      this.state.set(id, keep);
      return keep.out;
    }
    const nL = z.re.length;
    if (!s.re) { s.re = Array.from({ length: nL }, () => []); s.im = Array.from({ length: nL }, () => []); }
    for (let l = 0; l < nL; l++) {
      s.re[l].push(z.re[l]); s.im[l].push(z.im[l]);
      if (s.re[l].length > W) { s.re[l].shift(); s.im[l].shift(); }
    }
    if (s.out.state === 'MOTION' && !s.moving) s.out.state = 'ACQUIRING';
    s.weights = Array.from(z.re, (r, l) => Math.hypot(r, z.im[l]));
    s.n = s.re[0].length;
    s.out.progress = Math.min(1, s.n / (VITALS.minSec * FS));
    if (++s.tick % VITALS.updateEvery === 0 && s.n >= VITALS.minSec * FS) this.estimate(s);
    return s.out;
  }

  estimate(s) {
    const N = VITALS.fftSize, nL = s.re.length;
    const signals = s.re.map((re, l) => principalProjection(re, s.im[l]));
    const spectra = signals.map((x) => powerSpectrum(x, N));
    const total = new Float64Array(N / 2);
    let wsum = 0;
    spectra.forEach((p, l) => {
      const w = s.weights[l] ** 2;
      wsum += w;
      for (let i = 0; i < p.length; i++) total[i] += w * p[i];
    });
    if (!wsum) return;
    const b = bandPeak(total, FS, N, ...VITALS.breathBand);
    const harmonic = (f) => [2, 3, 4, 5, 6, 7, 8].some((k) => Math.abs(f - k * b.freq) < 0.05);
    const h = bandPeak(total, FS, N, ...VITALS.heartBand, harmonic);

    // Display waveforms from the link with the strongest breathing line.
    let best = 0, bestP = -1;
    const bi = Math.round((b.freq * N) / FS);
    for (let l = 0; l < nL; l++) if (s.weights[l] ** 2 * spectra[l][bi] > bestP) { bestP = s.weights[l] ** 2 * spectra[l][bi]; best = l; }
    const sig = signals[best];

    const o = s.out, ok = (x) => x.snr >= VITALS.minPeakSnr;
    if (ok(b)) o.br = o.br == null ? b.freq * 60 : 0.6 * o.br + 0.4 * b.freq * 60;
    if (ok(h)) o.hr = o.hr == null ? h.freq * 60 : 0.6 * o.hr + 0.4 * h.freq * 60;
    o.brSnr = b.snr; o.hrSnr = h.snr;
    o.state = ok(b) && ok(h) ? 'LOCKED' : 'ACQUIRING';
    o.breathWave = normalise(downsample(bandpass(sig, FS, 0.08, 0.7, N).slice(-W), VITALS.waveformPoints));
    o.heartWave = normalise(downsample(bandpass(sig, FS, 0.8, 2.4, N).slice(-W), VITALS.waveformPoints));
  }
}
