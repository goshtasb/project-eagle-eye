// Project Eagle Eye — server.
// Serves the web UI and streams sensing frames over WebSocket (/ws).
//
//   node server/server.mjs                       # simulated CSI (default)
//   node server/server.mjs --source=udp --port=8080 --udp-port=5566   # real CSI over UDP
//
// The packet source is the only thing that changes between simulation and hardware.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachWebSocket } from './ws.mjs';
import { Runtime } from '../core/runtime.mjs';
import { SimulationSource } from '../core/sim/csi-synth.mjs';
import { UdpCsiSource } from './sources/udp-csi-source.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const PORT = +(args.port ?? process.env.PORT ?? 8080);
const SOURCE = args.source ?? 'sim';

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
// Only these folders are served (never server/ or test/).
const PUBLIC = ['web', 'core'];

const server = createServer(async (req, res) => {
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/' || path === '/web') { res.writeHead(302, { location: '/web/' }).end(); return; }
  if (path.endsWith('/')) path += 'index.html';
  const rel = normalize(path).replace(/^([/\\])+/, '');
  if (!PUBLIC.some((p) => rel.startsWith(p + '/')) || rel.includes('..')) { res.writeHead(404).end('not found'); return; }
  try {
    const body = await readFile(join(ROOT, rel));
    res.writeHead(200, { 'content-type': MIME[extname(rel)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(body);
  } catch { res.writeHead(404).end('not found'); }
});

const source = SOURCE === 'udp'
  ? new UdpCsiSource({ port: +(args['udp-port'] ?? 5566) })
  : new SimulationSource({ people: +(args.people ?? 2), ghost: args.ghost === 'true' });

const ws = attachWebSocket(server, '/ws', {
  onConnect: (conn) => { if (runtime.lastFrame) conn.send(JSON.stringify(runtime.lastFrame)); },
  onMessage: (_conn, text) => { try { runtime.command(JSON.parse(text)); } catch { /* ignore malformed */ } },
});

const runtime = new Runtime(source, (frame) => ws.broadcast(JSON.stringify(frame)));
runtime.start();

server.listen(PORT, () => {
  console.log(`\n  ◉ Project Eagle Eye — WiFi CSI sensing`);
  console.log(`    source : ${SOURCE === 'udp' ? `UDP CSI on :${args['udp-port'] ?? 5566}` : 'simulated CSI'}`);
  console.log(`    open   : http://localhost:${PORT}\n`);
});
