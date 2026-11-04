// A single receiver placed so the sofa is between it and the router
// (fixtures/one-link-good.json) — the placement the README recommends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lockedErrors, median, runLinkSite } from './links-helpers.mjs';

test('well placed single receiver: accurate breathing rate', async () => {
  const e = lockedErrors(await runLinkSite('./fixtures/one-link-good.json', { seed: 7, seconds: 400 }));
  assert.ok(e.length > 50, `only ${e.length} locked samples`);
  assert.ok(median(e) < 1, `median ${median(e)}`);
});
