// Link sensing (ESP32-style hardware) on sites/example-home.json: one router + three
// receivers. Scored against simulator ground truth, which the pipeline never sees.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lockedErrors, median, runLinkSite } from './links-helpers.mjs';

const SITE = '../sites/example-home.json';

test('empty room: no presence is ever reported', async () => {
  const s = await runLinkSite(SITE, { people: 0, seconds: 120 });
  assert.ok(s.length > 100);
  assert.equal(s.filter((x) => x.frame.tracks.length).length, 0);
});

const one = await runLinkSite(SITE, { people: 1, seconds: 300 });

test('one person: presence reported in ≥95% of frames, never a position or skeleton', () => {
  const present = one.filter((x) => x.frame.tracks.length);
  assert.ok(present.length / one.length >= 0.95, `${present.length}/${one.length}`);
  for (const x of present) {
    assert.equal(x.frame.tracks[0].pos, null);
    assert.equal(x.frame.tracks[0].keypoints, null);
    assert.equal(x.frame.tracks[0].vitals.hr, null);
  }
});

test('one person: walking is reported as MOVING most of the time', () => {
  const walking = one.filter((x) => x.truth?.mode === 'walk');
  const moving = walking.filter((x) => x.frame.tracks[0]?.state === 'MOVING');
  assert.ok(walking.length > 20 && moving.length / walking.length > 0.8, `${moving.length}/${walking.length}`);
});

test('one person: LOCKED breathing rate within ±1 RPM (median), ±1.5 RPM (p90)', () => {
  const e = lockedErrors(one).sort((a, b) => a - b);
  assert.ok(e.length > 50, `only ${e.length} locked samples`);
  assert.ok(median(e) < 1, `median ${median(e)}`);
  assert.ok(e[Math.floor(e.length * 0.9)] < 1.5, `p90 ${e[Math.floor(e.length * 0.9)]}`);
});
