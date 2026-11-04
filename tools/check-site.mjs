// Validate a site file and print what Eagle Eye will do with it.
//   npm run check-site -- sites/my-home.json
import { resolve } from 'node:path';

const file = process.argv[2];
if (!file) { console.error('usage: npm run check-site -- sites/my-home.json'); process.exit(2); }
process.env.EAGLE_SITE = resolve(file);
try {
  const { SITE } = await import('../core/site.mjs');
  const { LINKS } = await import('../core/config.mjs');
  const { APARTMENT } = await import('../core/floorplan.mjs');
  console.log(`✔ ${SITE.name}`);
  console.log(`  floor plan  : ${APARTMENT.width} × ${APARTMENT.depth} m, ${SITE.rooms.length} room(s)`);
  console.log(`  sensing     : ${SITE.sensing}  (${SITE.radio.bandwidth / 1e6} MHz, ${SITE.radio.nSub} subcarriers, ${SITE.radio.packetRate} packets/s)`);
  console.log(`  links       : ${LINKS.map((l) => l.id).join(', ')}`);
  const out = [SITE.transmitter, ...SITE.receivers].filter((n) => n.pos[0] < 0 || n.pos[1] < 0 || n.pos[0] > APARTMENT.width || n.pos[1] > APARTMENT.depth);
  if (out.length) console.log(`  ⚠ outside the floor plan: ${out.map((n) => n.id).join(', ')}`);
  const noPort = SITE.sensing === 'links' ? SITE.receivers.filter((r) => !r.port) : [];
  if (noPort.length) console.log(`  ⚠ no "port" (needed for npm run live): ${noPort.map((r) => r.id).join(', ')}`);
  if (SITE.sensing === 'links') console.log('  you will get: presence, moving/still, breathing rate (when still and in a link\'s path). No position, skeleton or heart rate.');
} catch (e) {
  console.error(`✖ ${e.message}`);
  process.exit(1);
}
