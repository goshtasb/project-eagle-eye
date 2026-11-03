// Single home for every tunable in the prototype: radio, node layout, DSP and tracker
// parameters. Both the Node server and the browser import this file, so there is never
// a second copy of a number to drift.

export const C = 299_792_458; // speed of light, m/s

// ── Radio front-end ──────────────────────────────────────────────────────────────
// Modelled on a Wi-Fi 7 (802.11be) 320 MHz channel in the 6 GHz band. Wide bandwidth
// gives ~0.94 m range resolution (c / B), which is what makes multi-person
// localisation possible. We keep 128 evenly spaced subcarriers (2.5 MHz spacing →
// 120 m unambiguous range), similar to what CSI tools export after decimation.
export const RADIO = {
  fc: 6.1e9,          // centre frequency, Hz
  bandwidth: 320e6,   // Hz
  nSub: 128,          // subcarriers reported per packet
  packetRate: 20,     // CSI packets per second per link
  noiseStd: 0.0012,   // complex AWGN std per subcarrier (linear amplitude units)
};

export const subcarrierFreqs = () =>
  Float64Array.from({ length: RADIO.nSub }, (_, k) =>
    RADIO.fc - RADIO.bandwidth / 2 + (k + 0.5) * (RADIO.bandwidth / RADIO.nSub));

// ── Radio nodes (one AP + six ESP32-class receivers; every pair is a link) ──
// Positions in metres: x east, y north, z up. Mixed heights give vertical diversity,
// which is what lets us estimate reflection height (standing vs sitting).
export const NODES = [
  { id: 'AP', pos: [0.3, 0.3, 2.2] },
  { id: 'N1', pos: [9.7, 0.3, 0.6] },
  { id: 'N2', pos: [9.7, 8.7, 2.2] },
  { id: 'N3', pos: [0.3, 8.7, 0.6] },
  { id: 'N4', pos: [6.0, 4.6, 1.4] },
  { id: 'N5', pos: [3.0, 5.1, 1.0] },
  { id: 'N6', pos: [5.0, 0.2, 1.8] },
];

// Every unordered node pair is a link (mesh of ESP32s all sniffing each other).
export const LINKS = NODES.flatMap((a, i) =>
  NODES.slice(i + 1).map((b) => ({ id: `${a.id}-${b.id}`, tx: a.pos, rx: b.pos })));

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
