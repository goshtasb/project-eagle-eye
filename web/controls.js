// Control dock wiring. Sensing commands go to the runtime via the transport;
// display-only toggles (truth, heat, view) stay in the browser.

const $ = (id) => document.getElementById(id);

export function bindControls({ send, onView, view }) {
  const run = $('btnRun');
  run.onclick = () => send({ cmd: run.dataset.running === '1' ? 'stop' : 'start' });
  $('btnReset').onclick = () => send({ cmd: 'reset' });
  $('segPeople').onclick = (e) => { const v = e.target.dataset?.v; if (v) send({ cmd: 'people', value: +v }); };
  const speed = $('speed');
  speed.oninput = () => { $('speedVal').textContent = `${(+speed.value).toFixed(2).replace(/0$/, '')}×`; };
  speed.onchange = () => send({ cmd: 'speed', value: +speed.value });
  $('btnGhost').onclick = () => send({ cmd: 'ghost', value: !$('btnGhost').classList.contains('on') });
  for (const id of ['btnTruth', 'btnHeat']) {
    $(id).onclick = () => { $(id).classList.toggle('on'); view[id === 'btnTruth' ? 'truth' : 'heat'] = $(id).classList.contains('on'); };
  }
  $('segView').onclick = (e) => {
    const v = e.target.dataset?.v;
    if (!v) return;
    for (const b of $('segView').children) b.classList.toggle('on', b === e.target);
    onView(v);
  };
}

/** Reflect authoritative runtime state (from frames) back into the controls. */
export function syncControls(frame) {
  const run = $('btnRun');
  run.dataset.running = frame.running ? '1' : '0';
  run.textContent = frame.running ? '■ Stop' : '▶ Start';
  run.classList.toggle('primary', !frame.running);
  document.querySelector('.dock').classList.toggle('no-sim', !frame.simulated);
  const s = frame.settings ?? {};
  for (const b of $('segPeople').children) b.classList.toggle('on', +b.dataset.v === s.people);
  $('btnGhost').classList.toggle('on', !!s.ghost);
  const speed = $('speed');
  if (document.activeElement !== speed && s.speed != null) {
    speed.value = s.speed; $('speedVal').textContent = `${(+s.speed).toFixed(2).replace(/0$/, '')}×`;
  }
}
