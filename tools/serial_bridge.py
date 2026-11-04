#!/usr/bin/env python3
"""Serial → UDP bridge for ESP32 CSI receivers.

Each ESP32 runs Espressif's esp-csi `csi_recv_router` firmware, which pings your router
~100 times a second and prints one `CSI_DATA,...,"[...]"` line per reply on its USB
serial port (921600 baud). This script reads those lines from every board, tags each
with its link id, and forwards it as one UDP datagram to the Eagle Eye server:

    link=ROUTER-R1;CSI_DATA,....,"[imag real imag real ...]"

Normally you do not run this by hand: `npm run live -- --site=sites/my-home.json`
starts it for you with the ports listed in your site file. To run it manually:

    python3 tools/serial_bridge.py --link ROUTER-R1=/dev/cu.usbserial-0001 \
                                   --link ROUTER-R2=/dev/cu.usbserial-0002

Requires: pip3 install pyserial
"""
import argparse
import socket
import sys
import threading
import time

try:
    import serial  # pyserial
except ImportError:  # pragma: no cover - message for humans
    sys.exit("pyserial is not installed. Run:  pip3 install pyserial")


def tag(link_id, line):
    """Return the datagram for one serial line, or None if it is not CSI data."""
    line = line.strip()
    if not line.startswith("CSI_DATA") or "[" not in line or not line.endswith(("]", ']"')):
        return None  # boot logs, Wi-Fi messages, the CSV header, half-received lines
    return f"link={link_id};{line}".encode()


def pump(link_id, port, baud, sock, dest, counts, stop):
    """Read one serial port forever, forwarding CSI lines; reconnect if unplugged."""
    while not stop.is_set():
        try:
            with serial.Serial(port, baud, timeout=1) as ser:
                print(f"[bridge] {link_id}: reading {port} @ {baud}", flush=True)
                while not stop.is_set():
                    raw = ser.readline()
                    if not raw:
                        continue
                    msg = tag(link_id, raw.decode("utf-8", errors="replace"))
                    if msg:
                        sock.sendto(msg, dest)
                        counts[link_id] += 1
        except serial.SerialException as e:
            print(f"[bridge] {link_id}: cannot read {port} ({e}); retrying in 3 s", flush=True)
            time.sleep(3)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--link", action="append", required=True, metavar="LINK_ID=PORT",
                    help="link id (as in the site file, e.g. ROUTER-R1) and its serial port")
    ap.add_argument("--baud", type=int, default=921600)
    ap.add_argument("--udp", default="127.0.0.1:5566", help="Eagle Eye server UDP address")
    ap.add_argument("--seconds", type=float, default=0, help="stop after N seconds (0 = forever)")
    args = ap.parse_args(argv)

    host, port = args.udp.rsplit(":", 1)
    dest, sock = (host, int(port)), socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    pairs = [l.split("=", 1) for l in args.link]
    counts, stop = {lid: 0 for lid, _ in pairs}, threading.Event()
    for lid, dev in pairs:
        threading.Thread(target=pump, args=(lid, dev, args.baud, sock, dest, counts, stop), daemon=True).start()

    start = last = time.time()
    try:
        while not args.seconds or time.time() - start < args.seconds:
            time.sleep(0.2)
            if time.time() - last >= 5:
                rates = ", ".join(f"{k}: {v / (time.time() - last):.0f}/s" for k, v in counts.items())
                print(f"[bridge] CSI packets forwarded — {rates}", flush=True)
                for k in counts:
                    counts[k] = 0
                last = time.time()
    except KeyboardInterrupt:
        pass
    stop.set()


if __name__ == "__main__":
    main()
