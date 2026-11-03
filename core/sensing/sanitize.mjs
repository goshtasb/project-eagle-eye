// CSI sanitisation and empty-room background model.
//
// Commodity Wi-Fi chips (ESP32, Intel 5300/AX210, Atheros) report CSI with a random
// common phase per packet (CFO / PLL) and a random linear phase slope across
// subcarriers (sampling-time offset). Both are removed by aligning each packet to a
// reference channel S:   q_k = H_k · conj(S_k) ≈ |S_k|² · e^{j(a + b·k)}
//   slope  b = arg Σ_k q_{k+1} · conj(q_k)      (no phase unwrapping needed)
//   offset a = arg Σ_k q_k · e^{−j·b·k}
// then H_k ← H_k · e^{−j(a + b·k)}. Subtracting S afterwards leaves only what changed
// since calibration — i.e. the echoes from people.

export function alignTo(re, im, sRe, sIm) {
  const n = re.length, qr = new Float64Array(n), qi = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    qr[k] = re[k] * sRe[k] + im[k] * sIm[k];
    qi[k] = im[k] * sRe[k] - re[k] * sIm[k];
  }
  let ar = 0, ai = 0;
  for (let k = 0; k + 1 < n; k++) {
    ar += qr[k + 1] * qr[k] + qi[k + 1] * qi[k];
    ai += qi[k + 1] * qr[k] - qr[k + 1] * qi[k];
  }
  const b = Math.atan2(ai, ar);
  let cr = 0, ci = 0;
  for (let k = 0; k < n; k++) {
    const c = Math.cos(-b * k), s = Math.sin(-b * k);
    cr += qr[k] * c - qi[k] * s; ci += qr[k] * s + qi[k] * c;
  }
  const a = Math.atan2(ci, cr);
  const oRe = new Float64Array(n), oIm = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const ph = -(a + b * k), c = Math.cos(ph), s = Math.sin(ph);
    oRe[k] = re[k] * c - im[k] * s; oIm[k] = re[k] * s + im[k] * c;
  }
  return { re: oRe, im: oIm };
}

/** Averages aligned empty-room packets into a per-link static channel S. */
export class StaticModel {
  constructor(nLinks) { this.nLinks = nLinks; this.reset(); }

  reset() { this.ref = null; this.sum = null; this.count = 0; this.S = null; this.packets = []; }

  add(packet) {
    if (!this.ref) {
      this.ref = packet.links.map((l) => ({ re: Float64Array.from(l.re), im: Float64Array.from(l.im) }));
      this.sum = this.ref.map((l) => ({ re: new Float64Array(l.re.length), im: new Float64Array(l.im.length) }));
    }
    packet.links.forEach((l, i) => {
      const a = alignTo(l.re, l.im, this.ref[i].re, this.ref[i].im);
      for (let k = 0; k < a.re.length; k++) { this.sum[i].re[k] += a.re[k]; this.sum[i].im[k] += a.im[k]; }
    });
    this.packets.push(packet);
    this.count++;
  }

  finalize() {
    this.S = this.sum.map((l) => ({ re: l.re.map((v) => v / this.count), im: l.im.map((v) => v / this.count) }));
    const kept = this.packets;
    this.packets = [];
    return kept; // calibration packets, reused to measure the noise floor
  }

  /** Aligned packet minus background → dynamic (human-induced) channel per link. */
  dynamic(packet) {
    return packet.links.map((l, i) => {
      const s = this.S[i], a = alignTo(l.re, l.im, s.re, s.im);
      for (let k = 0; k < a.re.length; k++) { a.re[k] -= s.re[k]; a.im[k] -= s.im[k]; }
      return a;
    });
  }
}
