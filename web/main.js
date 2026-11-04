// Project Eagle Eye — UI entry point. Receives frames (from the server or the in-browser
// fallback) and hands them to the 3-D world, the minimap and the HUD.

import { World } from './world.js';
import { PeopleLayer } from './people.js';
import { Minimap } from './minimap.js';
import { Hud } from './hud.js';
import { connect } from './transport.js';
import { bindControls, syncControls } from './controls.js';

const view = { truth: false, heat: true };
let latest = null, dirty = false, mode = '…';

try {
  const world = new World(document.getElementById('stage'));
  const people = new PeopleLayer(world.scene);
  const truthLayer = new PeopleLayer(world.scene);
  const minimap = new Minimap(document.getElementById('minimap'));
  const hud = new Hud();

  const onFrame = (f) => { latest = f; dirty = true; };
  const transport = await connect(onFrame, (m) => { mode = m; });
  mode = transport.mode;
  bindControls({ send: (m) => transport.send(m), onView: (v) => world.setView(v), view });

  const label = (t) => {
    const v = t.vitals;
    if (v.state === 'MOTION') return `${t.id} · moving`;
    return `${t.id} · ♥ ${v.hr == null ? '--' : Math.round(v.hr)} · ≋ ${v.br == null ? '--' : Math.round(v.br)}`;
  };

  let last = performance.now();
  const loop = (now) => {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (dirty && latest) {
      dirty = false;
      const f = latest;
      people.update(f.tracks.filter((t) => t.keypoints).map((t) => ({ id: t.id, keypoints: t.keypoints, label: label(t) })));
      world.updateLinks(f.links);
      truthLayer.update(view.truth ? (f.truth ?? []).map((t) => ({ id: `gt-${t.id}`, keypoints: t.keypoints })) : [], { ghostTruth: true });
      world.showHeat = view.heat;
      world.updateHeat(view.heat ? f.heat : null);
      minimap.draw(f, { showHeat: view.heat, showTruth: view.truth });
      hud.status(f, mode); hud.vitals(f); hud.waterfall(f);
      syncControls(f);
    }
    people.animate(dt); truthLayer.animate(dt);
    world.render(dt);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
} catch (err) {
  const el = document.getElementById('fatal');
  el.hidden = false;
  el.textContent = `Failed to start: ${err.message}. WebGL and an internet connection (for three.js from the CDN) are required.`;
  console.error(err);
}
