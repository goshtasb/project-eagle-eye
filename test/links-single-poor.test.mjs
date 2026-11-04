// A single receiver placed so the person is mostly OFF its line (fixtures/one-link-poor.json).
// Safety property: when a link cannot see the breathing well, the pipeline must say
// ACQUIRING — never LOCK a wrong rate. Regression for: this layout used to LOCK ~6 RPM
// below the true rate, first from cherry-picking noisy subcarriers, then from slow drift
// below the breathing band.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lockedErrors, runLinkSite } from './links-helpers.mjs';

test('badly placed single receiver: no confidently wrong breathing rate (two seeds)', async () => {
  for (const seed of [7, 19]) {
    const e = lockedErrors(await runLinkSite('./fixtures/one-link-poor.json', { seed, seconds: 400 }));
    for (const err of e) assert.ok(err < 2, `seed ${seed}: LOCKED value off by ${err.toFixed(2)} RPM`);
  }
});
