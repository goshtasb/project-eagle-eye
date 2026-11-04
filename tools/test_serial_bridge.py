"""Tests for the serial bridge: line filtering, and an end-to-end run over a pseudo-
terminal (stands in for a USB ESP32) forwarding to a real UDP socket.

Run:  python3 -m unittest tools/test_serial_bridge.py   (needs pyserial; POSIX only)
"""
import os
import pty
import socket
import sys
import threading
import time
import unittest

sys.path.insert(0, os.path.dirname(__file__))
import serial_bridge  # noqa: E402

LINE = 'CSI_DATA,1,aa:bb:cc:dd:ee:ff,-40,11,1,7,0,1,0,0,0,0,0,-95,0,6,0,123456,0,52,0,8,0,"[3,-4,5,2,1,1,0,2]"'


class TagTests(unittest.TestCase):
    def test_tags_csi_lines(self):
        self.assertEqual(serial_bridge.tag("ROUTER-R1", LINE + "\r\n"), f"link=ROUTER-R1;{LINE}".encode())

    def test_drops_everything_else(self):
        for junk in ["I (512) wifi: connected", "type,id,mac,rssi,...,data", 'CSI_DATA,1,aa,"[3 -4 5', ""]:
            self.assertIsNone(serial_bridge.tag("ROUTER-R1", junk))


class EndToEnd(unittest.TestCase):
    def test_pty_to_udp(self):
        master, slave = pty.openpty()
        rx = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        rx.bind(("127.0.0.1", 0))
        rx.settimeout(5)
        port = rx.getsockname()[1]
        t = threading.Thread(target=serial_bridge.main, args=([
            "--link", f"ROUTER-R1={os.ttyname(slave)}", "--udp", f"127.0.0.1:{port}", "--seconds", "3"],), daemon=True)
        t.start()
        time.sleep(0.8)
        os.write(master, b"I (100) boot: hello\r\n" + (LINE + "\r\n").encode())
        data, _ = rx.recvfrom(65535)
        self.assertEqual(data.decode(), f"link=ROUTER-R1;{LINE}")
        t.join(5)


if __name__ == "__main__":
    unittest.main()
