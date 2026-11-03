# Project Eagle Eye

**Real-time WiFi CSI human sensing — people as 3-D skeletons on a floor plan, with
breathing and heart rate — that runs out of the box with no hardware.**

![Project Eagle Eye dashboard](docs/screenshot.png)

Eagle Eye simulates Wi-Fi Channel State Information (CSI) for an apartment with 1–3
virtual occupants. It then runs a real signal-processing pipeline on that CSI to find,
track and "see" them: position, a 17-keypoint COCO skeleton, respiration and heart
rate. The packet source is a single swappable module, so the simulator can later be
replaced by real CSI from ESP32 boards or an Intel/Atheros NIC.

> **Prototype, not a medical or security device.** All numbers below come from the
> simulator. Nothing here has been validated on real radios or real people.

## Quick start

```bash
npm start          # or: node server/server.mjs
# open http://localhost:8080
```

You need Node ≥ 20. There's nothing to install: the server has no dependencies, and
three.js loads from a CDN. Options: `--people=1..3`, `--ghost=true`, `--port=8080`.

**No server?** Serve the folder statically (e.g. GitHub Pages, `python3 -m http.server`)
and open `/web/`. The page sees there's no WebSocket and runs the *same* pipeline
in the browser.

Run the tests with `npm test`.

## What you're looking at

| Panel | Content |
|---|---|
| 3-D view | Apartment (living room, kitchen, bedroom, bath), 7 radio nodes, 21 CSI links, the back-projected reflection-energy heat map, and each tracked person as a glowing skeleton in a translucent body hull with a trail and a ♥/≋ label. Orbit with the mouse; **3D / ISO / TOP** presets. |
| Floor map | Top-down view: heat map, tracks with heading and trail, raw detections, optional ground truth. |
| Raw CSI | Waterfall of subcarrier amplitude over time for one link. |
| Vital signs | Per track: heart rate and respiration with live band-passed waveforms. `LOCKED` = clear spectral peaks; `ACQUIRING` = filling the window or peak too weak; `MOTION` = walking, so vitals are suspended. |
| Controls | Start/stop, reset (recalibrates the empty room), people 1–3, movement speed, **Extra figure**, ground-truth overlay, heat toggle. |

**Extra figure (ghost mode)** adds a non-human reflector that appears *after*
calibration, like a curtain stirred by a fan. Its slow periodic flutter makes the
pipeline report a still "person" with plausible vitals. Turn on **Truth** to see it
marked as `GHOST`. This is a classic false positive in real CSI sensing.

## How it works

```
CSI source ──► sanitise ──► background subtract ──► range profiles ──► back-projection + CLEAN
 (sim / UDP)    (CFO/STO)     (empty-room model)      (per link)          (multi-target detection)
                                                                               │
          frame ◄── pose (17 keypoints) ◄── vitals (phase → FFT) ◄── Kalman tracker
```

1. **Synthetic CSI** (`core/sim/csi-synth.mjs`). For each link and subcarrier,
   `H_k = Σ_paths a·exp(−j2πf_k·d/c) + noise`. Static paths come from line of sight,
   wall/floor/ceiling images and furniture. Dynamic paths are single-bounce echoes off
   seven body scatterers per person (chest, hips, head, wrists, knees). The chest
   moves about 4.5 mm with breathing and about 0.35 mm with each heartbeat. A random
   common phase (CFO) and phase slope (STO) are applied to every packet, as on
   real chips. Radio: 6.1 GHz, 320 MHz (Wi-Fi 7), 128 subcarriers, 20 packets/s.
2. **Sanitisation** (`core/sensing/sanitize.mjs`) aligns each packet to the
   background, removing CFO/STO without phase unwrapping. It then subtracts the
   empty-room channel averaged during the first 2 s.
3. **Localisation** (`core/sensing/imager.mjs`) turns each link into a range profile
   (Hann-windowed transform over subcarriers). It back-projects onto a 0.2 m grid,
   because a reflector lies on an ellipse with the two nodes as foci, and fuses the
   links with a geometric mean, so a real target must appear on every link. It then
   peels off targets one at a time with **CLEAN**.
4. **Tracking** (`core/sensing/tracker.mjs`) uses a constant-velocity Kalman filter
   per person, greedy association, a tentative → confirmed lifecycle and duplicate
   merging.
5. **Vital signs** (`core/sensing/vitals.mjs`). For a still person, it reads the
   complex echo at their position on every link, after CLEAN-removing everyone
   else. It projects that onto its principal axis and sums the per-link power
   spectra over 16 s. Breathing is the peak in 0.1–0.6 Hz. Heart rate is the peak
   in 0.8–2.2 Hz, skipping breathing harmonics.
6. **Pose** (`core/sensing/pose.mjs`). *This part is a stand-in.* Research systems
   regress keypoints with a neural network trained on CSI plus camera labels. Here a
   parametric body model (`core/body.mjs`) is driven by what the pipeline did
   estimate: position, heading, gait phase from speed, and chest motion from the
   breathing waveform. Posture (sitting) uses a floor-plan seat prior, because this
   node geometry cannot resolve height: 0.4 m of height changes path lengths by
   about 5 cm against about 0.94 m of range resolution.

## Measured accuracy (simulator, against hidden ground truth)

| Scenario | Localisation (median) | Breathing error (median / p90) | Heart-rate error (median / p90) |
|---|---|---|---|
| 1 person | 0.18 m | 0.2–0.3 / 0.3–0.6 RPM | 1.3–3.0 / 2.6–3.6 BPM |
| 2 people | ~0.4 m | 0.2–0.3 / 0.5–1.5 RPM | 1.5 / 6.5–13.5 BPM |
| 3 people | ~0.4 m | 0.3 / 5.6 RPM | 2.8 / 15.4 BPM |

Vitals are scored only while `LOCKED`. Known limits: people standing within about 1 m
of each other merge into one detection, and multi-person heart rate has heavy tails.
The single-person rows are enforced by `test/pipeline.test.mjs`.

## Switching to real hardware

Everything downstream of the packet source is unchanged. A source only has to emit:

```js
{ t: seconds, links: [{ id: 'AP-N1', re: Float32Array(nSub), im: Float32Array(nSub) }, ...] }
```

with links in the order of `LINKS` in `core/config.mjs`.

1. **Describe your installation** in `core/config.mjs`: `NODES` (ids and positions in
   metres) and `RADIO` (`fc`, `bandwidth`, `nSub`, `packetRate`). These must match the
   real channel, or ranging will be wrong. Update `core/floorplan.mjs` for your rooms.
2. **Stream CSI over UDP** to `npm run start:udp` (port 5566). The reference adapter
   `server/sources/udp-csi-source.mjs` accepts JSON
   (`{"link":"AP-N1","csi":[re0,im0,...]}`) or ESP32-CSI-Tool lines prefixed with
   `link=AP-N1;`. It resamples to `nSub` and emits one packet per tick once every link
   has reported.
3. **Keep the room empty for the first 2 s.** That's the background calibration.
   **Reset** recalibrates.

Realistic expectations: ESP32 boards give 20/40 MHz (about 7.5 / 3.75 m range
resolution), so expect room-level presence and breathing rather than sub-metre
multi-person tracking. Wider bandwidth (Intel AX210 at 160 MHz, Wi-Fi 7 at 320 MHz)
and more links improve this. Heart rate from commodity Wi-Fi needs a still subject
and a strong line of sight. The UDP adapter has **not** been tested against physical
hardware.

## Project layout

```
core/               shared by server and browser (pure ES modules, no deps)
  config.mjs        every tunable: radio, nodes, DSP, tracker, vitals
  floorplan.mjs     rooms, doors, walls, furniture, seats, navigation
  body.mjs          kinematic body model → COCO-17 keypoints
  sim/              virtual people + synthetic CSI generator
  sensing/          sanitise, imager, tracker, vitals, pose
  pipeline.mjs      packet → frame;  runtime.mjs  source + pipeline + controls
server/             zero-dependency HTTP + WebSocket server, UDP hardware source
web/                Three.js UI (world, people, minimap, HUD, controls)
test/               node:test suites (DSP, sanitiser, parser, end-to-end, server)
```

## License

MIT. See [LICENSE](LICENSE).
