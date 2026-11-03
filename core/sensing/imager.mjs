// Localisation: range profiles → back-projection heat map → CLEAN multi-target detection.
//
// 1. Range profile per link: r(d) = Σ_k w_k · H_dyn,k · e^{+j2π(f_k − f_c)·d/c}
//    (Hann-windowed inverse transform over subcarriers). An echo with path length d₀
//    peaks at d = d₀. Steering with (f_k − f_c) rather than f_k keeps the carrier phase
//    of the echo — the part that carries breathing — constant across the peak.
// 2. Back-projection: a person at P lies on an ellipse with foci at tx/rx for every
//    link. Summing |r_l(|tx−P| + |P−rx|)| · |tx−P|·|P−rx| (range compensated) over
//    all links lights up the intersection of the ellipses.
// 3. CLEAN: take the strongest cell, refine it in 3-D, record a detection, subtract
//    its point-spread function from every link's profile, repeat. This peels people
//    off one at a time instead of letting their ellipse side-ridges merge.

import { C, LINKS, RADIO, SENSING, subcarrierFreqs } from '../config.mjs';
import { APARTMENT } from '../floorplan.mjs';
import { dist3, hann } from '../dsp.mjs';

export class RangeImager {
  constructor() {
    const freqs = subcarrierFreqs(), w = hann(RADIO.nSub);
    this.nSub = RADIO.nSub;
    this.nb = Math.round(SENSING.rangeMax / SENSING.rangeStep);
    this.tRe = new Float32Array(this.nb * this.nSub); this.tIm = new Float32Array(this.nb * this.nSub);
    for (let b = 0; b < this.nb; b++) for (let k = 0; k < this.nSub; k++) {
      const ph = (2 * Math.PI * (freqs[k] - RADIO.fc) * b * SENSING.rangeStep) / C;
      this.tRe[b * this.nSub + k] = w[k] * Math.cos(ph); this.tIm[b * this.nSub + k] = w[k] * Math.sin(ph);
    }
    // Point-spread function of a single echo, normalised to 1 at zero offset.
    this.M = Math.round(3 / SENSING.rangeStep);
    const sw = w.reduce((a, v) => a + v, 0);
    this.psfRe = new Float64Array(2 * this.M + 1); this.psfIm = new Float64Array(2 * this.M + 1);
    for (let o = -this.M; o <= this.M; o++) for (let k = 0; k < this.nSub; k++) {
      const ph = (2 * Math.PI * (freqs[k] - RADIO.fc) * o * SENSING.rangeStep) / C;
      this.psfRe[o + this.M] += (w[k] * Math.cos(ph)) / sw; this.psfIm[o + this.M] += (w[k] * Math.sin(ph)) / sw;
    }
    // Localisation grid: per cell and link, the range bin and range-compensation gain.
    const g = SENSING.gridStep;
    this.nx = Math.round(APARTMENT.width / g); this.ny = Math.round(APARTMENT.depth / g);
    const nCells = this.nx * this.ny;
    this.cellBin = LINKS.map(() => new Int32Array(nCells)); this.cellGain = LINKS.map(() => new Float32Array(nCells));
    for (let j = 0; j < this.ny; j++) for (let i = 0; i < this.nx; i++) {
      const c = j * this.nx + i, p = this.cellCenter(c);
      LINKS.forEach((l, li) => { const [bin, gain] = this.binGain(li, p); this.cellBin[li][c] = bin; this.cellGain[li][c] = gain; });
    }
    this.floor = new Float32Array(nCells).fill(1);
  }

  cellCenter(c) {
    const g = SENSING.gridStep;
    return [((c % this.nx) + 0.5) * g, (Math.floor(c / this.nx) + 0.5) * g, SENSING.mapHeight];
  }

  binGain(li, p) {
    const d1 = dist3(LINKS[li].tx, p), d2 = dist3(p, LINKS[li].rx);
    return [Math.min(this.nb - 1, Math.round((d1 + d2) / SENSING.rangeStep)), d1 * d2];
  }

  rangeProfile({ re, im }) {
    const oRe = new Float64Array(this.nb), oIm = new Float64Array(this.nb), n = this.nSub;
    for (let b = 0; b < this.nb; b++) {
      let sr = 0, si = 0;
      for (let k = 0, o = b * n; k < n; k++, o++) {
        const tr = this.tRe[o], ti = this.tIm[o];
        sr += re[k] * tr - im[k] * ti; si += re[k] * ti + im[k] * tr;
      }
      oRe[b] = sr; oIm[b] = si;
    }
    return { re: oRe, im: oIm };
  }

  // Fusion across links is a trimmed geometric mean: a real reflector must show up on
  // (almost) every link, whereas a "ghost" crossing of two people's ellipses only lights
  // up a few. The `trimLinks` weakest links per cell are ignored, so one link whose echo
  // was masked (another body on the same path length) cannot veto a real person.
  map(profiles) {
    const nC = this.nx * this.ny, nL = profiles.length, trim = SENSING.trimLinks;
    const sum = new Float32Array(nC), lows = Array.from({ length: trim }, () => new Float32Array(nC).fill(Infinity));
    for (let li = 0; li < nL; li++) {
      const { re, im } = profiles[li], bins = this.cellBin[li], gains = this.cellGain[li];
      for (let c = 0; c < nC; c++) {
        let v = Math.log(Math.hypot(re[bins[c]], im[bins[c]]) * gains[c] + 1e-9);
        sum[c] += v;
        for (let t = 0; t < trim; t++) if (v < lows[t][c]) { const tmp = lows[t][c]; lows[t][c] = v; v = tmp; }
      }
    }
    for (let c = 0; c < nC; c++) {
      let s = sum[c];
      for (let t = 0; t < trim; t++) s -= lows[t][c];
      sum[c] = Math.exp(s / (nL - trim)) / this.floor[c];
    }
    return sum;
  }

  // Un-compensated echo energy at a 3-D point: each link's term peaks exactly at the
  // true path length, so (unlike the range-compensated map) it has no positional bias.
  evalPoint(profiles, p) {
    let s = 0;
    profiles.forEach((pr, li) => { const [b] = this.binGain(li, p); s += pr.re[b] * pr.re[b] + pr.im[b] * pr.im[b]; });
    return s;
  }

  // Sub-grid refinement around a coarse peak at torso height. (With these link
  // geometries a 0.4 m height change moves path lengths by only ~5 cm against a ~0.94 m
  // range resolution, so height is NOT estimated from CSI here — see pose.mjs.)
  refine(profiles, [x0, y0]) {
    let best = { val: -1, pos: [x0, y0, SENSING.mapHeight] };
    const r = SENSING.refineRadius, st = SENSING.refineStep;
    for (let dx = -r; dx <= r + 1e-9; dx += st) for (let dy = -r; dy <= r + 1e-9; dy += st) {
      const p = [x0 + dx, y0 + dy, SENSING.mapHeight], val = this.evalPoint(profiles, p);
      if (val > best.val) best = { val, pos: p };
    }
    return best;
  }

  // Per-link CLEAN: a body is several scatterers, so on each link we search a window
  // around the predicted path length and peel off the strongest echo a few times
  // (loop gain < 1, as in radio-astronomy CLEAN).
  clean(profiles, p) {
    const win = Math.round(SENSING.cleanWindow / SENSING.rangeStep);
    profiles.forEach((pr, li) => {
      const [bc] = this.binGain(li, p);
      for (let rep = 0; rep < SENSING.cleanIterations; rep++) {
        let b0 = bc, bm = -1;
        for (let b = Math.max(0, bc - win); b <= Math.min(this.nb - 1, bc + win); b++) {
          const m = pr.re[b] * pr.re[b] + pr.im[b] * pr.im[b];
          if (m > bm) { bm = m; b0 = b; }
        }
        const vr = pr.re[b0] * SENSING.cleanGain, vi = pr.im[b0] * SENSING.cleanGain;
        for (let o = -this.M; o <= this.M; o++) {
          const b = b0 + o;
          if (b < 0 || b >= this.nb) continue;
          const pr0 = this.psfRe[o + this.M], pi0 = this.psfIm[o + this.M];
          pr.re[b] -= vr * pr0 - vi * pi0; pr.im[b] -= vr * pi0 + vi * pr0;
        }
      }
    });
  }

  /** Measure the per-cell noise floor from empty-room dynamic channels. */
  calibrateFloor(dynPackets) {
    this.floor.fill(1);
    const acc = new Float32Array(this.floor.length);
    for (const dyn of dynPackets) { const m = this.map(dyn.map((l) => this.rangeProfile(l))); m.forEach((v, c) => { acc[c] += v; }); }
    acc.forEach((v, c) => { this.floor[c] = Math.max(v / dynPackets.length, 1e-6); });
  }

  /** Detect targets in one packet's dynamic channels. */
  detect(dyn) {
    const profiles = dyn.map((l) => this.rangeProfile(l));
    const pristine = profiles.map((p) => ({ re: Float64Array.from(p.re), im: Float64Array.from(p.im) }));
    const detections = [];
    let heat = null, first = 0;
    for (let it = 0; it < SENSING.maxTargets; it++) {
      const m = this.map(profiles);
      if (!heat) heat = m;
      let bi = 0;
      for (let c = 1; c < m.length; c++) if (m[c] > m[bi]) bi = c;
      const snr = m[bi];
      if (snr < SENSING.detectSnr || (it > 0 && snr < SENSING.cleanRelFloor * first)) break;
      if (it === 0) first = snr;
      const { pos } = this.refine(profiles, this.cellCenter(bi));
      detections.push({ pos, snr });
      this.clean(profiles, pos);
    }
    return { detections, heat, profiles: pristine };
  }

  /**
   * Complex echo of ONE target at point p on every link — the vitals input. Every other
   * detection is CLEANed out of a copy of the profiles first, so neighbours (especially
   * people walking past) cannot leak their phase into this person's breathing signal.
   */
  sampleAt(profiles, p, detections = []) {
    const others = detections.filter((d) => Math.hypot(d.pos[0] - p[0], d.pos[1] - p[1]) > SENSING.isolateRadius);
    const work = others.length ? profiles.map((q) => ({ re: Float64Array.from(q.re), im: Float64Array.from(q.im) })) : profiles;
    for (const d of others) this.clean(work, d.pos);
    const re = new Float64Array(work.length), im = new Float64Array(work.length);
    work.forEach((pr, li) => { const [b] = this.binGain(li, p); re[li] = pr.re[b]; im[li] = pr.im[b]; });
    return { re, im };
  }
}
