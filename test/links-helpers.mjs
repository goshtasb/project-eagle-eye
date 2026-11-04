// Shared harness for link-sensing tests. The site is chosen per test FILE (node:test
// runs each file in its own process), via $EAGLE_SITE set before the dynamic imports.

export async function runLinkSite(site, { people = 1, seconds = 300, seed = 7 } = {}) {
  process.env.EAGLE_SITE = new URL(site, import.meta.url).pathname;
  const { SimulationSource } = await import('../core/sim/csi-synth.mjs');
  const { LinkPipeline } = await import('../core/link-pipeline.mjs');
  const { RADIO } = await import('../core/config.mjs');
  const src = new SimulationSource({ people, seed }), pipe = new LinkPipeline();
  const samples = [];
  for (let i = 0; i < RADIO.packetRate * seconds; i++) {
    const f = pipe.process(src.nextPacket());
    if (f.status !== 'running' || i % 25) continue;
    const p = src.persons[0];
    samples.push({ frame: f, truth: p ? { mode: p.mode, br: p.br } : null });
  }
  return samples;
}

export const median = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];
export const lockedErrors = (samples) => samples
  .filter((s) => s.truth && s.frame.tracks[0]?.vitals.state === 'LOCKED')
  .map((s) => Math.abs(s.frame.tracks[0].vitals.br - s.truth.br));
