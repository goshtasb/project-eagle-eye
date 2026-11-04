// Pipeline for "sensing": "links" sites (real ESP32 hardware, or its simulation).
// Same input packets and same frame shape as the imaging pipeline, so the server, the
// runtime and the UI do not care which one is running. It reports at most ONE presence
// (this hardware cannot separate people), no position, no skeleton and no heart rate.

import { LINKS, LINKSENSE, RADIO } from './config.mjs';
import { LinkSensor } from './sensing/links.mjs';
import { LinkBreathing } from './sensing/link-breathing.mjs';

export class LinkPipeline {
  constructor() { this.sensor = new LinkSensor(); this.breath = new LinkBreathing(); this.recalibrate(); }

  recalibrate() { this.sensor.reset(); this.breath.reset(); this.lastEvidence = -Infinity; this.streak = 0; }

  process(packet) {
    const t0 = performance.now();
    const csi = { link: packet.links[0].id, amp: Array.from(packet.links[0].re, (r, k) =>
      Math.round(Math.hypot(r, packet.links[0].im[k]) * 1e4) / 1e4) };
    const base = { t: packet.t, csi, truth: packet.truth ?? null, detections: [],
      meta: { mode: 'links', links: LINKS.length, subcarriers: RADIO.nSub, rate: RADIO.packetRate, bandwidthMHz: RADIO.bandwidth / 1e6 } };

    if (!this.sensor.calibrated) {
      const progress = this.sensor.addCalibration(packet);
      return { ...base, status: 'calibrating', progress, calibrationSec: LINKSENSE.calibrationSec, tracks: [], links: [], heat: null, procMs: performance.now() - t0 };
    }

    const r = this.sensor.process(packet);
    const moving = r.scores.some((s) => s.motion > LINKSENSE.motionThreshold);
    const evidence = moving || r.scores.some((s) => s.presence > LINKSENSE.presenceThreshold);
    // Debounce: evidence must persist for confirmSec before a presence is declared, so a
    // single noisy window cannot flash a person onto the map.
    this.streak = evidence ? (this.streak ?? 0) + 1 : 0;
    if (this.streak >= LINKSENSE.confirmSec * RADIO.packetRate) this.lastEvidence = packet.t;
    const present = packet.t - this.lastEvidence <= LINKSENSE.holdSec;

    const v = this.breath.update(r.scores.map((s) => s.amp), this.sensor.base.map((b) => b.valid), present && !moving, r.evidence.map((e) => e >= 1));
    const tracks = present ? [{
      id: 'P1', kind: 'presence', pos: null, state: moving ? 'MOVING' : 'STILL',
      posture: null, heading: 0, speed: null, keypoints: null,
      vitals: { state: v.state, progress: v.progress, br: v.br, hr: null, brSnr: v.brSnr, hrSnr: 0 },
      waves: { breath: v.wave, heart: [] },
    }] : [];

    return {
      ...base, status: 'running', tracks,
      links: r.scores.map((s, i) => ({ id: s.id, motion: s.motion, presence: s.presence, evidence: r.evidence[i] })),
      heat: null, procMs: performance.now() - t0,
    };
  }
}
