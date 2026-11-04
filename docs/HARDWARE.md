# Hardware setup guide

This guide takes you from a box of ESP32 boards to Eagle Eye showing presence and
breathing in your own room. Allow about an hour the first time, most of it installing
Espressif's toolchain.

> Status: these steps follow Espressif's documentation for `esp-csi`, and Eagle Eye's
> side of the pipeline is tested with ESP32-formatted data. This project has not yet
> been run on physical boards. If a step differs for you, please open an issue.

## 1. What to buy

| Item | Notes |
|---|---|
| 1–3 ESP32 development boards | Any board with a USB port and one of the chips `esp-csi` supports: ESP32, ESP32-S2, ESP32-C3, ESP32-S3, ESP32-C5, ESP32-C6, ESP32-C61. Eagle Eye's parser is tested against the ESP32 / S2 / C3 / S3 output format. Espressif notes that an **external (IPEX) antenna works better than a PCB antenna**. |
| USB data cables (not charge-only) | Long enough to reach where each board will sit, or use USB extension cables / a powered hub. |
| Your Wi-Fi router | It is only the transmitter, and nothing on it is changed. Most ESP32 chips are **2.4 GHz only**, so the router's 2.4 GHz network must be on (a combined 2.4/5 GHz network name is fine). |

Start with **one** board. One well-placed receiver already gives presence, motion and
breathing. More receivers cover more of the room.

## 2. Install the ESP32 toolchain (ESP-IDF)

Follow Espressif's official **Get Started** guide for your OS:
<https://docs.espressif.com/projects/esp-idf/en/stable/esp32/get-started/index.html>

On a Mac it comes down to installing the prerequisites with Homebrew, cloning ESP-IDF,
running its `install.sh`, and running `. ./export.sh` in every new terminal you use
for building. When `idf.py --version` prints a version, you're ready.

## 3. Build and flash the CSI firmware (once per board)

```bash
git clone https://github.com/espressif/esp-csi.git
cd esp-csi/examples/get-started/csi_recv_router
idf.py set-target esp32s3        # your chip: esp32, esp32s2, esp32c3, esp32s3, ...
idf.py menuconfig
```

In `menuconfig`, open **Example Connection Configuration** and enter your Wi-Fi
**SSID** and **password**. Save and exit.

Plug in the board and find its port:

```bash
ls /dev/cu.*          # macOS: e.g. /dev/cu.usbserial-0001 or /dev/cu.usbmodem1101
ls /dev/ttyUSB* /dev/ttyACM*   # Linux
# Windows: Device Manager → Ports (COM & LPT), e.g. COM5
```

If no new port appears, your board needs a USB-serial driver (CP210x or CH34x, depending
on the board). Install the driver named on the board's product page.

```bash
idf.py -p /dev/cu.usbserial-0001 flash monitor
```

In the monitor you should see the board connect to your Wi-Fi, get an IP address and
then print many `CSI_DATA,...` lines per second. Exit the monitor with **Ctrl-]**.
Repeat for every board. Write down which port belongs to which board (label them R1,
R2, …).

> The firmware pings the router about 100 times a second and the console runs at
> 921600 baud. Both are the `esp-csi` example defaults, so you don't need to change them.

## 4. Place the boards

The router is the transmitter; each board is a receiver; each router→board pair is a
**link**. A link reacts to people in and near the straight line between its two ends.

- Put the spot you care about (sofa, bed, desk) **between the router and a receiver**.
- Keep boards about 1 m above the floor and away from large metal objects.
- Don't move the router or the boards after calibration. Moving them changes the
  "empty room" and you'll need to press **Reset**.

## 5. Describe your home

```bash
cp sites/example-home.json sites/my-home.json
```

Measure in metres from one corner of your floor plan (x to the east/right, y to the
north/up, z up from the floor). Edit:

| Field | What to enter |
|---|---|
| `name` | anything, e.g. `"My apartment"` |
| `rooms` | one rectangle per room: `x0, y0` (one corner), `x1, y1` (opposite corner) |
| `doors` | optional; only used to draw gaps in walls and to route simulated people |
| `furniture` | optional; drawn on the map (`c` = centre [x, y], `s` = size [x, y, height]) |
| `transmitter` | your router: `"id": "ROUTER"`, `"pos": [x, y, z]` |
| `receivers` | each board: `"id"`, `"pos": [x, y, z]`, `"port"` from step 3 |
| `radio` | keep `"sensing": "links"`. `packetRate: 50` is how often the dashboard samples; the other radio values only affect `preview` mode. |

Check it:

```bash
npm run check-site -- sites/my-home.json
npm run preview -- --site=sites/my-home.json   # simulated people in YOUR layout
```

## 6. Go live

```bash
pip3 install pyserial
npm run live -- --site=sites/my-home.json
```

On Windows, if `python3` isn't a command, run `set PYTHON=python` first (the server
starts the serial bridge with `$PYTHON`, defaulting to `python3`).

Open <http://localhost:8080>. The dashboard says **CALIBRATING EMPTY ROOM**: leave the
area for 10 seconds. After that it says **LIVE SENSING**. Walk in: the links you
disturb light up and the presence card appears. Sit still for about 20 seconds for a
breathing rate.

The terminal prints `CSI packets forwarded — ROUTER-R1: 95/s …` every 5 seconds. If a
link shows `0/s`, that board isn't reporting. Check its port and Wi-Fi settings.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `cannot read /dev/...` in the terminal | Wrong port in `sites/my-home.json`, or the port is open in another program (close `idf.py monitor`). |
| Dashboard stays on CONNECTING | At least one board isn't sending. Every link must report before calibration starts (see the packets/s line). |
| Presence shown in an empty room | Something changed since calibration (door moved, a fan, a pet). Press **Reset** with the room empty. |
| Breathing never locks | Sit still, closer to a router→receiver line. Readings are only shown when they are consistent. |
| `pyserial is not installed` | `pip3 install pyserial` |
