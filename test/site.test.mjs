// Site file validation and floor-plan geometry (demo site loaded by default).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateSite } from '../core/site.mjs';
import { wallSegments } from '../core/floorplan.mjs';

const example = JSON.parse(readFileSync(new URL('../sites/example-home.json', import.meta.url)));

test('the example home site is valid', () => {
  const s = validateSite(example);
  assert.equal(s.sensing, 'links');
  assert.equal(s.receivers.length, 3);
});

test('readable errors for common mistakes', () => {
  assert.throws(() => validateSite({ ...example, rooms: [] }), /at least one room/);
  assert.throws(() => validateSite({ ...example, transmitter: { id: 'ROUTER', pos: [1, 2] } }), /transmitter\.pos/);
  assert.throws(() => validateSite({ ...example, receivers: [{ id: 'R1' }] }), /"pos"/);
  assert.throws(() => validateSite({ ...example, sensing: 'imaging' }), /≥160 MHz/);
});

test('walls: shared room edges appear once and door gaps are cut', () => {
  const segs = wallSegments();
  const keys = segs.map((s) => s.join(','));
  assert.equal(new Set(keys).size, keys.length);
  // Demo: living↔kitchen door spans y 1.4–3.0 on x = 6, so no wall segment covers y = 2.
  assert.ok(!segs.some(([x0, y0, x1, y1]) => x0 === 6 && x1 === 6 && Math.min(y0, y1) < 2 && Math.max(y0, y1) > 2));
});
