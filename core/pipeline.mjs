// Sensing pipeline: raw CSI packet → sanitise → localise → track → vitals → pose → frame.
//
// It knows nothing about where packets come from. Any source that produces
//   { t: seconds, links: [{ id, re: Float32Array(nSub), im: Float32Array(nSub) }, ...] }
// in the order of config.LINKS works — the simulator or real hardware alike. A
// packet's optional `truth` field (simulator only) is passed through untouched for the
// debug overlay; it is never read by any sensing stage.

import { LINKS, RADIO, SENSING, VITALS } from './config.mjs';
import { APARTMENT } from './floorplan.mjs';
import { StaticModel } from './sensing/sanitize.mjs';
import { RangeImager } from './sensing/imager.mjs';
import { Tracker } from './sensing/tracker.mjs';
import { VitalsEstimator } from './sensing/vitals.mjs';
import { PoseEstimator } from './sensing/pose.mjs';

export class SensingPipeline {
  constructor() {
    this.background = new StaticModel(LINKS.length);
    this.imager = new RangeImager();
    this.tracker = new Tracker();
    this.vitals = new VitalsEstimator();
    this.pose = new PoseEstimator();
    this.recalibrate();
  }

  /** Forget the background; the next calibrationPackets packets must be an empty room. */
  recalibrate() {
    this.background.reset(); this.tracker.reset(); this.vitals.reset(); this.pose.reset();
    this.calibrated = false;
    this.anchors = new Map();
  }

  // Vitals sampling point. While a person is still, the echo is always read at the same
  // (frozen) point, so tracker jitter cannot leak into the carrier phase as slow drift.
  anchor(tr) {
    const a = this.anchors.get(tr.id);
    const still = tr.speed <= VITALS.motionSpeed;
    if (still && a && Math.hypot(a[0] - tr.pos[0], a[1] - tr.pos[1]) < VITALS.anchorRadius) return a;
    const p = [tr.pos[0], tr.pos[1], SENSING.mapHeight];
    if (still) this.anchors.set(tr.id, p); else this.anchors.delete(tr.id);
    return p;
  }

  /** Process one packet and return a render-ready frame (plain JSON-able object). */
  process(packet) {
    const t0 = performance.now();
    const csi = { link: packet.links[0].id, amp: Array.from(packet.links[0].re, (r, k) =>
      Math.round(Math.hypot(r, packet.links[0].im[k]) * 1e4) / 1e4) };
    const base = { t: packet.t, csi, truth: packet.truth ?? null,
      meta: { mode: 'imaging', links: LINKS.length, subcarriers: RADIO.nSub, rate: RADIO.packetRate, bandwidthMHz: RADIO.bandwidth / 1e6 } };

    if (!this.calibrated) {
      this.background.add(packet);
      if (this.background.count >= SENSING.calibrationPackets) {
        const empty = this.background.finalize();
        this.imager.calibrateFloor(empty.map((p) => this.background.dynamic(p)));
        this.calibrated = true;
      }
      return { ...base, status: 'calibrating', progress: this.background.count / SENSING.calibrationPackets,
        tracks: [], heat: null, procMs: performance.now() - t0 };
    }

    const { detections, heat, profiles } = this.imager.detect(this.background.dynamic(packet));
    const tracks = this.tracker.update(detections);
    const ids = new Set(tracks.map((t) => t.id));
    this.vitals.prune(ids); this.pose.prune(ids);
    for (const id of this.anchors.keys()) if (!ids.has(id)) this.anchors.delete(id);

    const out = tracks.map((tr) => {
      const z = this.imager.sampleAt(profiles, this.anchor(tr), detections);
      const v = this.vitals.update(tr.id, z, tr.speed);
      const wave = v.breathWave;
      const p = this.pose.update(tr, wave.length ? wave[wave.length - 1] : 0);
      return {
        id: tr.id, pos: [tr.pos[0], tr.pos[1], p.z], vel: [...tr.vel], speed: tr.speed, snr: tr.snr,
        posture: p.posture, heading: p.heading, keypoints: p.keypoints,
        vitals: { state: v.state, progress: v.progress, br: v.br, hr: v.hr, brSnr: v.brSnr, hrSnr: v.hrSnr },
        waves: { breath: v.breathWave, heart: v.heartWave },
      };
    });

    return { ...base, status: 'running', tracks: out, detections: detections.map((d) => d.pos.slice(0, 2)),
      heat: quantiseHeat(heat, this.imager), procMs: performance.now() - t0 };
  }
}

// Heat map → 0..255 bytes (log SNR, relative to the frame's peak) for cheap transport.
function quantiseHeat(heat, im) {
  const data = new Array(heat.length);
  let max = SENSING.detectSnr * 3;
  for (let i = 0; i < heat.length; i++) max = Math.max(max, heat[i]);
  const scale = 255 / Math.log10(1 + max);
  for (let i = 0; i < heat.length; i++) data[i] = Math.max(0, Math.min(255, Math.round(Math.log10(1 + heat[i]) * scale)));
  return { nx: im.nx, ny: im.ny, w: APARTMENT.width, d: APARTMENT.depth, data };
}
