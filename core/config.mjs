// Single home for every tunable: radio, node layout, DSP, tracker and vitals parameters.
// Radio settings and node positions come from the loaded site file (core/site.mjs);
// the algorithm parameters below are site-independent.

import { SITE } from './site.mjs';

export const C = 299_792_458; // speed of light, m/s

// ── Radio front-end (from the site file) ─────────────────────────────────────────
// fc / bandwidth / nSub describe the channel the CSI was measured on; packetRate is
// how many CSI reports per second per link the pipeline consumes. simNoiseStd is only
// used by the simulator.
export const RADIO = {
  fc: SITE.radio.fc, bandwidth: SITE.radio.bandwidth, nSub: SITE.radio.nSub,
  packetRate: SITE.radio.packetRate, noiseStd: SITE.radio.simNoiseStd,
};

export const subcarrierFreqs = () =>
  Float64Array.from({ length: RADIO.nSub }, (_, k) =>
    RADIO.fc - RADIO.bandwidth / 2 + (k + 0.5) * (RADIO.bandwidth / RADIO.nSub));

// ── Radio nodes and links (from the site file) ───────────────────────────────────
// Positions in metres: x east, y north, z up, from the floor plan's origin corner.
// "star": the router transmits and every receiver measures its own link (ESP32 setup).
// "mesh": every pair of radios is a link (the simulated demo).
export const NODES = [SITE.transmitter, ...SITE.receivers].map((n) => ({ id: n.id, pos: n.pos }));

export const LINKS = SITE.links === 'mesh'
  ? NODES.flatMap((a, i) => NODES.slice(i + 1).map((b) => ({ id: `${a.id}-${b.id}`, tx: a.pos, rx: b.pos })))
  : SITE.receivers.map((r) => ({ id: `${SITE.transmitter.id}-${r.id}`, tx: SITE.transmitter.pos, rx: r.pos }));

// ── Sensing / DSP ────────────────────────────────────────────────────────────────
export const SENSING = {
  calibrationPackets: 40,     // empty-room packets averaged into the static model
  rangeStep: 0.04,            // m, range-profile bin size (path length domain)
  rangeMax: 30,               // m, longest bistatic path we evaluate
  gridStep: 0.2,              // m, localisation grid resolution
  mapHeight: 1.1,             // m, z of the 2-D localisation slice (≈ torso height)
  refineRadius: 0.3,          // m, sub-grid peak refinement search radius
  refineStep: 0.05,           // m
  cleanWindow: 0.5,           // m, per-link search window around predicted path length
  cleanIterations: 3,         // echoes peeled per link per target
  cleanGain: 0.8,             // CLEAN loop gain
  trimLinks: 0,               // weakest links ignored per cell in the fused map
  isolateRadius: 0.8,         // m, detections farther than this are removed before vitals sampling
  maxTargets: 5,              // CLEAN iterations per packet
  detectSnr: 7,               // detection threshold, × empty-room map noise floor
  cleanRelFloor: 0.18,        // later targets must exceed this × strongest target
};

export const TRACKER = {
  gate: 1.3,              // m, max detection↔track association distance
  confirmHits: 16,        // hits before a tentative track is shown (~0.8 s)
  tentativeMisses: 3,     // tentative tracks die after this many consecutive misses
  maxMisses: 30,          // confirmed tracks survive this many packets undetected (1.5 s)
  mergeDist: 0.6,         // m, tracks closer than this are merged
  accelNoise: 1.2,        // m/s², Kalman process noise (how hard people can turn/stop)
  measNoise: 0.4,         // m, Kalman measurement noise (localisation error)
};

export const VITALS = {
  windowSec: 16,          // FFT analysis window
  minSec: 7,              // data needed before first estimate
  updateEvery: 10,        // packets between spectral updates
  fftSize: 2048,
  breathBand: [0.1, 0.6], // Hz  (6–36 breaths/min)
  heartBand: [0.8, 2.2],  // Hz  (48–132 beats/min)
  motionSpeed: 0.45,      // m/s, above this the vitals buffer is reset
  motionHold: 10,         // packets above motionSpeed before the window is reset
  anchorRadius: 0.6,      // m, a still track re-anchors its sampling point beyond this
  minPeakSnr: 4,          // spectral peak / median-of-band to call it LOCKED
  waveformPoints: 160,
};

// ── Link sensing (ESP32 / narrowband hardware, "sensing": "links") ───────────────
export const LINKSENSE = {
  calibrationSec: 10,     // empty-room recording at start-up / after Reset
  motionWindowSec: 1,     // sliding window for the motion statistic
  motionThreshold: 6,     // motion score (σ above empty-room) that counts as movement
  presenceThreshold: 6,   // static-change score (σ above empty-room) that counts as presence
  confirmSec: 0.5,        // evidence must last this long before presence is declared
  holdSec: 3,             // presence is held this long after the last evidence
  breathWindowSec: 30,    // breathing analysis window
  breathMinSec: 15,
  breathRate: 10,         // Hz, breathing buffer is decimated to this rate
  driftFloorHz: 0.03,     // spectrum checked down to here: a stronger peak below the band = drift
  agreeRpm: 1.5,          // consecutive breathing estimates must agree within this to LOCK
};

// How many packets the empty-room calibration takes for the loaded site's pipeline.
// The simulator keeps its virtual room empty for exactly this long.
export const CALIBRATION_PACKETS = SITE.sensing === 'links'
  ? Math.round(LINKSENSE.calibrationSec * RADIO.packetRate)
  : SENSING.calibrationPackets;
