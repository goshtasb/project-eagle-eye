// End-to-end tests: simulated CSI → sensing pipeline, scored against simulator ground
// truth (which the pipeline never sees). Thresholds are the accuracy the README claims.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SimulationSource } from '../core/sim/csi-synth.mjs';
import { SensingPipeline } from '../core/pipeline.mjs';

function run({ people, ghost = false, seed = 7, seconds = 120 }) {
  const src = new SimulationSource({ people, ghost, seed }), pipe = new SensingPipeline();
  const frames = [];
  for (let i = 0; i < 20 * seconds; i++) {
    const f = pipe.process(src.nextPacket());
    if (i % 10 === 0) frames.push(f);
  }
  return frames;
}

const median = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];
const nearest = (truth, p) => truth.map((t) => [Math.hypot(t.pos[0] - p[0], t.pos[1] - p[1]), t]).sort((a, b) => a[0] - b[0])[0];

test('calibrates on the empty room, then reports running frames', () => {
  const frames = run({ people: 1, seconds: 4 });
  assert.equal(frames[0].status, 'calibrating');
  assert.equal(frames.at(-1).status, 'running');
});

const single = run({ people: 1, seconds: 120 });

test('single person: tracked in nearly every frame with sub-0.4 m median error', () => {
  const running = single.filter((f) => f.status === 'running' && f.t > 5);
  const errs = [];
  let tracked = 0;
  for (const f of running) {
    if (f.tracks.length) tracked++;
    for (const t of f.tracks) errs.push(nearest(f.truth, t.pos)[0]);
  }
  assert.ok(tracked / running.length > 0.95, `tracked ${tracked}/${running.length}`);
  assert.ok(median(errs) < 0.4, `median error ${median(errs)}`);
  assert.ok(single.at(-1).tracks.length === 1, 'no spurious tracks');
});

test('single person: LOCKED vitals match ground truth (breathing ±1 RPM, heart ±5 BPM median)', () => {
  const eb = [], eh = [];
  for (const f of single) for (const t of f.tracks) {
    if (t.vitals.state !== 'LOCKED') continue;
    const [, truth] = nearest(f.truth, t.pos);
    eb.push(Math.abs(t.vitals.br - truth.br)); eh.push(Math.abs(t.vitals.hr - truth.hr));
  }
  assert.ok(eb.length > 50, `only ${eb.length} locked samples`);
  assert.ok(median(eb) < 1, `breathing median error ${median(eb)}`);
  assert.ok(median(eh) < 5, `heart median error ${median(eh)}`);
});

test('extra-figure mode: the ghost reflector is detected as a still "person"', () => {
  const frames = run({ people: 1, ghost: true, seconds: 40 }).filter((f) => f.t > 20);
  const hits = frames.filter((f) => f.tracks.some((t) => Math.hypot(t.pos[0] - 4.3, t.pos[1] - 6.4) < 0.8));
  assert.ok(hits.length / frames.length > 0.8, `ghost tracked in ${hits.length}/${frames.length} frames`);
});
