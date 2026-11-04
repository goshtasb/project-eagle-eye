// Real-hardware CSI source: receives CSI over UDP and emits pipeline packets.
//
// Normally fed by tools/serial_bridge.py (started for you by `npm run live`), which
// reads ESP32 boards running Espressif's esp-csi `csi_recv_router` firmware. Accepts one
// CSI report per datagram, in either format:
//
//  1. ESP32 line, tagged with its link id by the bridge:
//        link=ROUTER-R1;CSI_DATA,<seq>,<mac>,<rssi>,...,"[imag,real,imag,real,...]"
//     (esp-csi separates values with commas; older ESP32-CSI-Tool builds use spaces —
//      both are accepted. ESP32 stores each subcarrier as imaginary, then real.)
//  2. JSON from any other tool:  {"link":"ROUTER-R1","csi":[re0,im0,re1,im1,...]}
//
// Link ids must match the site file (transmitter id + "-" + receiver id). Every
// 1/packetRate s the latest report of every link is emitted as one packet, once all
// links have reported. A board reporting MORE values than radio.nSub (esp-csi appends
// HT-LTF after the 64-subcarrier LLTF block) is truncated to the first nSub; fewer are
// linearly resampled.

import dgram from 'node:dgram';
import { LINKS, RADIO } from '../../core/config.mjs';

function resample(arr, n) {
  if (arr.length >= n) return Float32Array.from(arr.slice(0, n));
  return Float32Array.from({ length: n }, (_, i) => {
    const x = (i * (arr.length - 1)) / (n - 1), i0 = Math.floor(x), f = x - i0;
    return arr[i0] * (1 - f) + (arr[Math.min(i0 + 1, arr.length - 1)] ?? 0) * f;
  });
}

export function parseDatagram(text) {
  const s = text.trim();
  if (s.startsWith('{')) {
    const j = JSON.parse(s), re = [], im = [];
    for (let i = 0; i + 1 < j.csi.length; i += 2) { re.push(j.csi[i]); im.push(j.csi[i + 1]); }
    return { link: j.link, re, im };
  }
  const m = s.match(/^link=([^;]+);.*\[([-\d\s,]+)\]/);
  if (!m) return null;
  const v = m[2].trim().split(/[\s,]+/).filter(Boolean).map(Number), re = [], im = [];
  for (let i = 0; i + 1 < v.length; i += 2) { im.push(v[i]); re.push(v[i + 1]); }
  return { link: m[1], re, im };
}

export class UdpCsiSource {
  constructor({ port = 5566 } = {}) { this.port = port; this.latest = new Map(); this.t0 = Date.now(); }

  start(onPacket) {
    this.stop();
    this.sock = dgram.createSocket('udp4');
    this.sock.on('message', (msg) => {
      try {
        const r = parseDatagram(msg.toString('utf8'));
        if (r && LINKS.some((l) => l.id === r.link)) this.latest.set(r.link, r);
      } catch { /* drop malformed datagrams */ }
    });
    this.sock.bind(this.port);
    this.timer = setInterval(() => {
      if (this.latest.size < LINKS.length) return; // wait until every link has reported
      const links = LINKS.map((l) => {
        const r = this.latest.get(l.id);
        return { id: l.id, re: resample(r.re, RADIO.nSub), im: resample(r.im, RADIO.nSub) };
      });
      onPacket({ t: (Date.now() - this.t0) / 1000, links });
    }, 1000 / RADIO.packetRate);
  }

  stop() { clearInterval(this.timer); this.timer = null; this.sock?.close(); this.sock = null; }

  get running() { return !!this.timer; }

  reset() { this.latest.clear(); }
}
