# Project Eagle Eye

**Sense people through Wi-Fi.** Eagle Eye turns Wi-Fi Channel State Information (CSI)
into a live dashboard: is someone in the room, are they moving, and how fast are they
breathing. It works with a normal router plus cheap ESP32 boards.

It has two clearly separated modes:

| | **Demo** (`npm start`) | **Your home** (`npm run live`) |
|---|---|---|
| Data | **Synthetic.** Virtual people in a sample apartment. Nothing is sensed. | **Real** CSI from your router, measured by ESP32 boards on USB |
| Hardware | none | your router + 1–3 ESP32 boards + a computer (Mac, Linux, Windows) |
| Shows | 3-D skeletons, positions, heart and breathing rate of the virtual people | presence, moving or still, **breathing rate**, link activity on **your** floor plan |
| Not shown | n/a | position on the map, skeleton, heart rate (see [limits](#what-real-hardware-can-and-cannot-do)) |

The dashboard always says which mode it is in. A demo run carries a permanent
**SIMULATION** banner and never says "live".

![Demo mode (simulated)](docs/screenshot-demo.png)

## Quick start (demo, no hardware)

```bash
git clone https://github.com/goshtasb/project-eagle-eye.git
cd project-eagle-eye
npm start            # needs Node.js ≥ 20; nothing to install
# open http://localhost:8080
```

## Use it in your home

You need:

- your Wi-Fi router (it's the transmitter; nothing is changed on it);
- **1–3 ESP32 boards** (≈ $5–10 each), on USB cables to your computer;
- your computer, which runs Eagle Eye and the dashboard. **Mac, Linux and Windows
  all work**, because the ESP32 does the Wi-Fi capture and your computer's own Wi-Fi
  card is not used.

Steps (the full guide with every command is in **[docs/HARDWARE.md](docs/HARDWARE.md)**):

1. **Flash each ESP32** with Espressif's official `esp-csi` → `csi_recv_router`
   firmware, entering your Wi-Fi name and password. Each board then pings your router
   100×/s and reports CSI over USB.
2. **Describe your home:** `cp sites/example-home.json sites/my-home.json` and edit
   the rooms, the router position, each receiver's position and its USB port.
   Check it with `npm run check-site -- sites/my-home.json`.
3. **Preview** your layout in simulation: `npm run preview -- --site=sites/my-home.json`.
4. **Go live:** `pip3 install pyserial`, then `npm run live -- --site=sites/my-home.json`.
   Leave the room for the first 10 seconds (empty-room calibration), then come back.

![Preview of the example home (simulated) — the same view you get live](docs/screenshot-preview.png)
*Above: `npm run preview` of `sites/example-home.json`. Disturbed router→receiver links glow; the
card shows presence and breathing. Live mode looks the same, without the SIMULATION banner.*

**Placement matters more than anything else.** Put each receiver so that the spot you
care about (sofa, bed, desk) lies **between the router and that receiver**. In testing, a
well-placed single receiver detected walking and breathing accurately. A receiver
whose line ran ~1.4 m away from the person never registered walking, and mostly reported
breathing as `ACQUIRING`.

## What real hardware can and cannot do

| | With ESP32 receivers |
|---|---|
| Someone present / room empty | ✅ |
| Moving vs still | ✅ when the person is near a router→receiver line |
| Breathing rate | ✅ while still, near a line. Shown only when two consecutive estimates agree; otherwise `ACQUIRING`. |
| Heart rate | ❌ A heartbeat moves the chest ~0.3 mm, below what ESP32 data resolves |
| Position on the map | ❌ With one router every link starts at the router, so links never cross and a position can't be pinned down. The map instead lights up the links being disturbed. |
| Several people | ❌ Reported as one presence |
| Skeleton / pose | ❌ Research systems need multi-antenna hardware plus a neural network trained with cameras |

**Status:** the ESP32 path (firmware output format, serial bridge, UDP parser and link
pipeline) is built to Espressif's documented `esp-csi` output and tested end to end
with ESP32-formatted data. It **has not yet been run against physical boards** by this
project. If you try it, please open an issue with what you see.

## How it works

```
ESP32 (USB) ─► tools/serial_bridge.py ─UDP─► server ─► pipeline ─► WebSocket ─► dashboard
simulator  ───────────────────────────────►    │
                              site file ───────┘  (rooms, router, receivers, radio)
```

- **Link sensing** (`core/sensing/links.mjs`, used for real hardware). This is the
  ESP32 path. Each router→receiver link is scored separately against the empty room
  recorded at start-up:
  - a *motion* score, from how much the subcarrier amplitudes fluctuate over the last second;
  - a *presence* score, from how far the average amplitude profile has moved from the empty room.

  Breathing (`core/sensing/link-breathing.mjs`) comes from the shared oscillation of
  all usable subcarriers over 30 s. It's only computed on links that currently see the
  person, and it's rejected when slow drift dominates.
- **Imaging** (`core/sensing/imager.mjs`, demo only). This needs ≥160 MHz bandwidth
  and many crossing links, which consumer hardware does not provide. It uses range
  profiles, back-projection and CLEAN for multi-person localisation, a Kalman tracker,
  and phase-based breathing and heart rate. Skeletons in the demo come from a body
  model driven by the estimated motion, not from a trained network.
- **Simulator** (`core/sim/`). It models multipath (walls, floor, ceiling, furniture),
  echoes off seven body parts per person, line-of-sight blocking by bodies, chest
  motion from breathing (~4.5 mm) and heartbeat (~0.35 mm), noise, and radio clock
  offsets.

### Tested accuracy (simulation, against hidden ground truth)

| Setup | Result |
|---|---|
| Link mode, router + 3 receivers (`sites/example-home.json`) | Empty room: 0 false alarms. Presence: ≥99% of frames. Breathing: median error 0.1 RPM, worst 10% under 0.4 RPM |
| Link mode, 1 well-placed receiver | Breathing: median error 0.1 RPM |
| Link mode, 1 badly placed receiver | Never shows a breathing value more than 2 RPM off (mostly `ACQUIRING`) |
| Demo imaging, 1 person | Position median error < 0.4 m; breathing within ~0.3 RPM; heart rate within ~3–4 BPM |

These are simulation results; real rooms will be noisier. `npm test` re-checks each row
against a threshold with some margin (e.g. breathing median < 1 RPM), so a regression fails CI.

## Commands

| Command | What it does |
|---|---|
| `npm start` | Demo: simulated people in `sites/demo.json` |
| `npm run demo` | Demo plus a simulated false-positive "ghost" reflector |
| `npm run preview -- --site=FILE` | Simulate your own layout (fake people, labelled SIMULATION) |
| `npm run live -- --site=FILE` | Real ESP32 receivers over USB (starts the serial bridge) |
| `npm run live:udp -- --site=FILE` | Real CSI from any tool that sends UDP (see `server/sources/udp-csi-source.mjs`) |
| `npm run check-site -- FILE` | Validate a site file and print what you will get |
| `npm test` | All tests (Node + Python) |

## Project layout

```
sites/      demo.json (sample apartment), example-home.json (template for yours)
core/       site loader, config, floor plan, simulator, both sensing pipelines (browser + Node)
server/     zero-dependency HTTP + WebSocket server, UDP CSI source
tools/      serial_bridge.py (ESP32 USB → UDP), check-site.mjs
web/        Three.js dashboard
test/       node:test suites + fixtures;  tools/test_serial_bridge.py
docs/       HARDWARE.md (setup guide), screenshots
```

## Roadmap

- Validate on physical ESP32 boards (help wanted).
- Position on the map: needs **crossing links**, i.e. a second transmitter (for example
  an ESP32 running `csi_send`) plus validation on real data.
- Wireless receivers (ESP32 streaming CSI over Wi-Fi instead of USB).

## License

MIT. See [LICENSE](LICENSE).
