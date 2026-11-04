// Breathing rate from link amplitudes (narrowband hardware).
//
// A chest moving a few millimetres slightly changes the multipath, so some subcarrier
// amplitudes oscillate at the breathing rate. Only while the person is still: the
// normalised amplitudes are decimated to 10 Hz and buffered for 30 s. EVERY usable
// subcarrier's spectrum is normalised to unit band power and averaged (the oscillation
// can have either sign per subcarrier, so spectra are averaged, not waveforms); the
// strongest peak is the breathing rate. Subcarriers are deliberately NOT cherry-picked:
// the best of ~50 pure-noise spectra always shows a convincing "peak", so selecting
// before testing would make noise look like breathing.
//
// Two gates keep a wrong number from ever looking confident:
//   • only links that currently SEE the person (evidence ≥ 1) contribute; a link the
//     person is not affecting carries only noise;
//   • if the strongest component sits BELOW the breathing band, slow drift dominates and
//     any in-band "peak" is just its tail — no estimate;
//   • LOCKED requires two consecutive estimates within agreeRpm of each other.
//
// Heart rate is NOT estimated here: a heartbeat moves the chest ~0.3 mm, below what
// ESP32 amplitude data resolves in practice.

import { LINKSENSE, RADIO, VITALS } from '../config.mjs';
import { bandPeak, bandpass, powerSpectrum } from '../dsp.mjs';

const FS = LINKSENSE.breathRate, N = 1024;
const DECIM = Math.max(1, Math.round(RADIO.packetRate / FS));
const MAXLEN = LINKSENSE.breathWindowSec * FS, MINLEN = LINKSENSE.breathMinSec * FS;

export class LinkBreathing {
  constructor() { this.reset(); }

  reset() {
    this.buf = null; this.acc = null; this.n = 0; this.tick = 0; this.prev = null;
    this.out = { state: 'ACQUIRING', progress: 0, br: this.out?.br ?? null, brSnr: 0, wave: [] };
  }

  /**
   * @param amps  per-link normalised amplitude vectors   @param valid  per-link subcarrier masks
   * @param sees  per-link booleans: does this link currently see the person?
   */
  update(amps, valid, still, sees) {
    this.sees = sees;
    if (!still) { const br = this.out.br; this.reset(); this.out.state = 'MOTION'; this.out.br = br; return this.out; }
    if (!this.buf) { this.buf = amps.map((a) => Array.from(a, () => [])); this.acc = amps.map((a) => new Float64Array(a.length)); }
    amps.forEach((a, l) => a.forEach((v, k) => { this.acc[l][k] += v / DECIM; }));
    if (++this.n % DECIM) return this.out;
    this.buf.forEach((sc, l) => sc.forEach((series, k) => {
      series.push(this.acc[l][k]); if (series.length > MAXLEN) series.shift();
      this.acc[l][k] = 0;
    }));
    const len = this.buf[0][0].length;
    this.out.progress = Math.min(1, len / MINLEN);
    if (this.out.state === 'MOTION') this.out.state = 'ACQUIRING';
    if (len >= MINLEN && ++this.tick % FS === 0) this.estimate(valid);
    return this.out;
  }

  estimate(valid) {
    const [lo, hi] = VITALS.breathBand, total = new Float64Array(N / 2);
    let best = null;
    this.buf.forEach((sc, l) => {
      if (!this.sees?.[l]) return;
      const ranked = [];
      sc.forEach((series, k) => {
        if (!valid[l][k]) return;
        const p = powerSpectrum(series, N), pk = bandPeak(p, FS, N, lo, hi);
        ranked.push({ p, pk, series });
      });
      for (const r of ranked) {
        let band = 0;
        for (let i = Math.floor((lo * N) / FS); i <= Math.ceil((hi * N) / FS); i++) band += r.p[i];
        for (let i = 0; i < total.length; i++) total[i] += r.p[i] / (band || 1);
      }
      ranked.sort((a, b) => b.pk.snr - a.pk.snr); // strongest subcarrier → display waveform only
      if (ranked[0] && (!best || ranked[0].pk.snr > best.pk.snr)) best = ranked[0];
    });
    const o = this.out;
    if (!best) { o.state = 'ACQUIRING'; o.brSnr = 0; return; }
    const pk = bandPeak(total, FS, N, lo, hi), rpm = pk.freq * 60;
    const wide = bandPeak(total, FS, N, LINKSENSE.driftFloorHz, hi);
    o.brSnr = pk.snr;
    const ok = pk.snr >= VITALS.minPeakSnr && wide.freq >= lo;
    const agrees = ok && this.prev != null && Math.abs(rpm - this.prev) <= LINKSENSE.agreeRpm;
    this.prev = ok ? rpm : null;
    if (agrees) { o.br = o.state === 'LOCKED' && o.br != null ? 0.6 * o.br + 0.4 * rpm : rpm; o.state = 'LOCKED'; }
    else o.state = 'ACQUIRING';
    if (best) {
      const w = bandpass(Float64Array.from(best.series), FS, 0.08, 0.7, N);
      const m = w.reduce((a, v) => Math.max(a, Math.abs(v)), 1e-12);
      const step = Math.max(1, Math.floor(w.length / VITALS.waveformPoints));
      o.wave = Array.from({ length: Math.floor(w.length / step) }, (_, i) => Math.round((w[i * step] / m) * 1000) / 1000);
    }
  }
}
