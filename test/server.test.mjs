// Smoke test: the server serves the UI, refuses private paths, and streams frames
// over WebSocket that respond to control commands.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PORT = 18000 + Math.floor(Math.random() * 1000);
const proc = spawn(process.execPath, [fileURLToPath(new URL('../server/server.mjs', import.meta.url)), `--port=${PORT}`], { stdio: 'pipe' });
after(() => proc.kill());
await new Promise((resolve) => proc.stdout.on('data', (d) => String(d).includes('open') && resolve()));
const base = `http://localhost:${PORT}`;

test('serves the UI and the shared core modules', async () => {
  const r = await fetch(`${base}/`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.equal((await fetch(`${base}/web/`)).status, 200);
  assert.equal((await fetch(`${base}/core/config.mjs`)).status, 200);
});

test('does not serve server code or escape the public folders', async () => {
  assert.equal((await fetch(`${base}/server/server.mjs`)).status, 404);
  assert.equal((await fetch(`${base}/web/..%2Fserver%2Fws.mjs`)).status, 404);
  assert.equal((await fetch(`${base}/package.json`)).status, 404);
});

test('streams frames over WebSocket and applies commands', async () => {
  const ws = new WebSocket(`ws://localhost:${PORT}/ws`);
  const frames = [];
  await new Promise((resolve, reject) => {
    ws.onerror = reject;
    ws.onmessage = (e) => {
      const f = JSON.parse(e.data);
      frames.push(f);
      if (frames.length === 3) ws.send(JSON.stringify({ cmd: 'people', value: 3 }));
      if (f.settings?.people === 3) resolve();
    };
    setTimeout(() => reject(new Error('no frame with people=3')), 8000);
  });
  ws.close();
  assert.equal(frames[0].type, 'frame');
  assert.ok(frames.some((f) => f.status === 'calibrating' || f.status === 'running'));
});
