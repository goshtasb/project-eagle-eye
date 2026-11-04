// Project Eagle Eye — server.
// Serves the web UI, the active site description (/api/site) and streams sensing
// frames over WebSocket (/ws).
//
//   npm start                                   demo: simulated people, sample apartment
//   npm run preview -- --site=sites/my-home.json   simulate YOUR layout (still fake people)
//   npm run live    -- --site=sites/my-home.json   real ESP32 receivers over USB
//
// Options: --site=<file>  --source=sim|serial|udp  --port=8080  --udp-port=5566
//          --people=0..3 --ghost=true (simulation only)

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { extname, join, normalize, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachWebSocket } from './ws.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const PORT = +(args.port ?? process.env.PORT ?? 8080);
const SOURCE = args.source ?? 'sim';
const UDP_PORT = +(args['udp-port'] ?? 5566);
// The site must be chosen before any core module loads (they read it at import time).
if (args.site) process.env.EAGLE_SITE = resolve(args.site);

let SITE, Runtime, SimulationSource, UdpCsiSource;
try {
  ({ SITE } = await import('../core/site.mjs'));
  ({ Runtime } = await import('../core/runtime.mjs'));
  ({ SimulationSource } = await import('../core/sim/csi-synth.mjs'));
  ({ UdpCsiSource } = await import('./sources/udp-csi-source.mjs'));
} catch (e) {
  console.error(`\n  ✖ ${e.message}\n`);
  process.exit(1);
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const PUBLIC = ['web', 'core', 'sites']; // never server/, tools/ or test/

const server = createServer(async (req, res) => {
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/' || path === '/web') { res.writeHead(302, { location: '/web/' }).end(); return; }
  if (path === '/api/site') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(SITE)); return; }
  if (path.endsWith('/')) path += 'index.html';
  const rel = normalize(path).replace(/^([/\\])+/, '');
  if (!PUBLIC.some((p) => rel.startsWith(p + '/')) || rel.includes('..')) { res.writeHead(404).end('not found'); return; }
  try {
    const body = await readFile(join(ROOT, rel));
    res.writeHead(200, { 'content-type': MIME[extname(rel)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(body);
  } catch { res.writeHead(404).end('not found'); }
});

function makeSource() {
  if (SOURCE === 'sim') {
    const people = +(args.people ?? (SITE.sensing === 'links' ? 1 : 2));
    return new SimulationSource({ people, ghost: args.ghost === 'true' });
  }
  if (SOURCE === 'udp') return new UdpCsiSource({ port: UDP_PORT });
  if (SOURCE === 'serial') {
    const missing = SITE.receivers.filter((r) => !r.port);
    if (missing.length) throw new Error(`every receiver needs a "port" in the site file for --source=serial (missing: ${missing.map((r) => r.id).join(', ')})`);
    const bridgeArgs = [join(ROOT, 'tools', 'serial_bridge.py'), '--udp', `127.0.0.1:${UDP_PORT}`,
      ...SITE.receivers.flatMap((r) => ['--link', `${SITE.transmitter.id}-${r.id}=${r.port}`])];
    const bridge = spawn(process.env.PYTHON ?? 'python3', bridgeArgs, { stdio: 'inherit' });
    bridge.on('exit', (code) => { if (code) console.error(`  ✖ serial bridge exited (code ${code}) — see messages above`); });
    process.on('exit', () => bridge.kill());
    return new UdpCsiSource({ port: UDP_PORT });
  }
  throw new Error(`unknown --source=${SOURCE} (use sim, serial or udp)`);
}

let source;
try { source = makeSource(); } catch (e) { console.error(`\n  ✖ ${e.message}\n`); process.exit(1); }

const ws = attachWebSocket(server, '/ws', {
  onConnect: (conn) => { if (runtime.lastFrame) conn.send(JSON.stringify(runtime.lastFrame)); },
  onMessage: (_conn, text) => { try { runtime.command(JSON.parse(text)); } catch { /* ignore malformed */ } },
});
const runtime = new Runtime(source, (frame) => ws.broadcast(JSON.stringify(frame)));
runtime.start();
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0));

server.listen(PORT, () => {
  const kind = SOURCE === 'sim' ? 'SIMULATION (synthetic people — nothing is being sensed)'
    : SOURCE === 'serial' ? 'LIVE — ESP32 receivers over USB' : `LIVE — CSI over UDP :${UDP_PORT}`;
  console.log(`\n  ◉ Project Eagle Eye`);
  console.log(`    site   : ${SITE.name} (${SITE.sensing} sensing, ${SITE.receivers.length} receiver${SITE.receivers.length > 1 ? 's' : ''})`);
  console.log(`    mode   : ${kind}`);
  if (SOURCE !== 'sim') console.log(`    note   : keep the room EMPTY for the first ${SITE.sensing === 'links' ? 10 : 2} s (calibration)`);
  console.log(`    open   : http://localhost:${PORT}\n`);
});
