// End-to-end live path without hardware: simulated CSI is encoded EXACTLY like an
// ESP32 running esp-csi prints it (int8 imaginary/real pairs, comma-separated CSI_DATA
// line, tagged with link=<id>; by tools/serial_bridge.py) and sent over UDP to a real
// server started with --source=udp. Checks calibration completes and a person is seen.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import dgram from 'node:dgram';
import { fileURLToPath } from 'node:url';

const SITE = fileURLToPath(new URL('../sites/example-home.json', import.meta.url));
process.env.EAGLE_SITE = SITE;
const { SimulationSource } = await import('../core/sim/csi-synth.mjs');
const { RADIO } = await import('../core/config.mjs');

const HTTP = 19000 + Math.floor(Math.random() * 500), UDP = HTTP + 600;
const proc = spawn(process.execPath, [fileURLToPath(new URL('../server/server.mjs', import.meta.url)),
  `--port=${HTTP}`, `--site=${SITE}`, '--source=udp', `--udp-port=${UDP}`], { stdio: 'pipe' });
after(() => proc.kill());
await new Promise((resolve) => proc.stdout.on('data', (d) => String(d).includes('open') && resolve()));

// One ESP32-style line per link: values scaled to the int8 range the chip reports.
function esp32Line(link, seq) {
  const peak = Math.max(...link.re.map(Math.abs), ...link.im.map(Math.abs)) || 1, k = 100 / peak;
  const vals = [];
  for (let i = 0; i < link.re.length; i++) vals.push(Math.round(link.im[i] * k), Math.round(link.re[i] * k));
  return `link=${link.id};CSI_DATA,${seq},aa:bb:cc:dd:ee:ff,-45,11,1,7,0,1,0,0,0,0,0,-95,0,6,0,${seq * 20000},0,52,0,${vals.length},0,"[${vals.join(',')}]"`;
}

test('server in --source=udp mode calibrates and detects a person from ESP32-format datagrams', async () => {
  const src = new SimulationSource({ people: 1, seed: 7 });
  const sock = dgram.createSocket('udp4');
  const ws = new WebSocket(`ws://localhost:${HTTP}/ws`);
  let calibrated = false, sawPresence = false, last = null;
  ws.onmessage = (e) => {
    last = JSON.parse(e.data);
    if (last.status === 'running') calibrated = true;
    if (last.tracks?.length) sawPresence = true;
  };
  // Feed 18 s of packets in real time (calibration takes 10 s).
  for (let i = 0; i < RADIO.packetRate * 18; i++) {
    for (const l of src.nextPacket().links) sock.send(esp32Line(l, i), UDP, '127.0.0.1');
    await new Promise((r) => setTimeout(r, 1000 / RADIO.packetRate));
  }
  ws.close(); sock.close();
  assert.equal(last.simulated, false, 'live mode must not be labelled as simulation');
  assert.ok(calibrated, 'never left calibration');
  assert.ok(sawPresence, 'person never detected');
});
