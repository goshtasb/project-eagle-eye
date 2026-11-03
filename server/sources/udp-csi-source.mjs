// Real-hardware CSI source: receives CSI over UDP and emits pipeline packets.
//
// This is a reference adapter and has NOT been run against physical hardware in this
// repo. It accepts two datagram formats, one CSI report per datagram:
//
//  1. JSON:  {"link":"AP-N1","csi":[re0,im0,re1,im1,...]}
//     (easy to produce from a Python bridge for Intel AX200/AX210 via FeitCSI or PicoScenes,
//      or from Nexmon on a Raspberry Pi)
//  2. ESP32-CSI-Tool style CSV line:  CSI_DATA,<mac>,<rssi>,...,"[imag real imag real ...]"
//     with the transmitter→receiver pair supplied as  link=<ID>;  prefix, e.g.
//        link=AP-N1;CSI_DATA,...,"[3 -4 5 2 ...]"
//     (ESP32 reports each subcarrier as int8 imaginary, real.)
//
// Link IDs must match config.LINKS (and NODES positions must match your installation).
// Reports are buffered per link; every 1/packetRate seconds the latest report of every
// link is emitted as one packet. If the hardware reports a different number of
// subcarriers than RADIO.nSub they are linearly resampled — but RADIO.fc / bandwidth
// must still be set to the real channel for ranging to be correct.

import dgram from 'node:dgram';
import { LINKS, RADIO } from '../../core/config.mjs';

function resample(arr, n) {
  if (arr.length === n) return Float32Array.from(arr);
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
  const m = s.match(/^link=([^;]+);.*\[([-\d\s]+)\]/);
  if (!m) return null;
  const v = m[2].trim().split(/\s+/).map(Number), re = [], im = [];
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
