// HUD: status pill, metrics, per-track vital-sign cards with live waveforms, and the
// raw-CSI waterfall (subcarrier amplitude over time).

import { drawWave, trackColor } from './gfx.js';

const $ = (id) => document.getElementById(id);
const fmt = (v, d = 0) => (v == null ? '--' : v.toFixed(d));

export class Hud {
  constructor() {
    this.cards = new Map();
    this.wf = $('waterfall'); this.wfg = this.wf.getContext('2d');
    this.frames = []; this.t0 = performance.now();
  }

  status(frame, transportMode) {
    const pill = $('statusPill'), txt = $('statusText');
    pill.className = 'pill';
    if (!frame) { txt.textContent = 'CONNECTING'; return; }
    if (!frame.running) { pill.classList.add('paused'); txt.textContent = 'PAUSED'; }
    else if (frame.status === 'calibrating') { pill.classList.add('calib'); txt.textContent = `CALIBRATING ${Math.round(frame.progress * 100)}%`; }
    else { pill.classList.add('live'); txt.textContent = 'LIVE SENSING'; }
    $('modeChip').textContent = `${frame.simulated ? 'SIMULATED CSI' : 'HARDWARE CSI'} · ${transportMode}`;
    const m = frame.meta;
    $('subtitle').textContent = `WiFi CSI human sensing · ${m.bandwidthMHz} MHz · ${m.subcarriers} subcarriers · ${m.links} links · ${m.rate} Hz`;
    $('mTracks').textContent = frame.tracks.length;
    $('mProc').textContent = fmt(frame.procMs, 1);
    const now = performance.now();
    this.frames.push(now); while (this.frames[0] < now - 2000) this.frames.shift();
    $('mFps').textContent = Math.round(this.frames.length / 2);
    const s = Math.floor(frame.t);
    $('mClock').textContent = `T+${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  vitals(frame) {
    const host = $('vitalCards'), tracks = frame?.tracks ?? [];
    const empty = host.querySelector('.empty');
    if (empty) empty.hidden = tracks.length > 0;
    if (empty && frame?.status === 'calibrating') empty.textContent = 'Calibrating empty-room background…';
    else if (empty) empty.textContent = 'Waiting for people to enter the room…';
    const live = new Set();
    for (const t of tracks) {
      live.add(t.id);
      let c = this.cards.get(t.id);
      if (!c) { c = this.makeCard(t.id); host.appendChild(c.el); this.cards.set(t.id, c); }
      this.fill(c, t);
    }
    for (const [id, c] of this.cards) if (!live.has(id)) { c.el.remove(); this.cards.delete(id); }
  }

  makeCard(id) {
    const el = document.createElement('div');
    el.className = 'card'; el.style.setProperty('--c', trackColor(id));
    el.innerHTML = `
      <div class="card-head"><span class="id">${id}</span><span class="meta"></span><span class="badge"></span></div>
      <div class="vrow"><div><div class="vlabel">HEART RATE</div><div class="vnum hr"><span></span><small>BPM</small></div></div><canvas class="wave"></canvas></div>
      <div class="vrow"><div><div class="vlabel">RESPIRATION</div><div class="vnum br"><span></span><small>RPM</small></div></div><canvas class="wave"></canvas></div>
      <div class="progress"><i></i></div>`;
    const q = (s) => el.querySelectorAll(s);
    return { el, meta: q('.meta')[0], badge: q('.badge')[0], hr: q('.vnum.hr')[0], br: q('.vnum.br')[0],
      waves: q('canvas.wave'), prog: q('.progress')[0] };
  }

  fill(c, t) {
    const v = t.vitals;
    c.meta.textContent = `${t.posture} · (${fmt(t.pos[0], 1)}, ${fmt(t.pos[1], 1)}) m · ${fmt(t.speed, 1)} m/s`;
    c.badge.className = `badge ${v.state}`; c.badge.textContent = v.state;
    const stale = v.state !== 'LOCKED';
    c.hr.firstElementChild.textContent = fmt(v.hr); c.br.firstElementChild.textContent = fmt(v.br);
    c.hr.classList.toggle('stale', stale); c.br.classList.toggle('stale', stale);
    drawWave(c.waves[0], v.state === 'MOTION' ? [] : t.waves.heart, '#ff3bd4');
    drawWave(c.waves[1], v.state === 'MOTION' ? [] : t.waves.breath, '#00e5ff');
    c.prog.hidden = v.state === 'LOCKED';
    c.prog.firstElementChild.style.width = `${Math.round((v.state === 'MOTION' ? 0 : v.progress) * 100)}%`;
  }

  // Waterfall: one new column per frame, subcarrier index on the vertical axis.
  waterfall(frame) {
    if (!frame?.csi || !this.wf.clientWidth) return; // panel hidden on small screens
    const dpr = Math.min(devicePixelRatio, 2), w = Math.round(this.wf.clientWidth * dpr), h = Math.round(this.wf.clientHeight * dpr);
    if (this.wf.width !== w || this.wf.height !== h) { this.wf.width = w; this.wf.height = h; this.wfg.fillStyle = '#020810'; this.wfg.fillRect(0, 0, w, h); }
    document.getElementById('csiLink').textContent = `link ${frame.csi.link} · |H| subcarrier × time`;
    const col = 3 * dpr, amp = frame.csi.amp, n = amp.length;
    this.wfg.drawImage(this.wf, col, 0, w - col, h, 0, 0, w - col, h);
    const max = amp.reduce((a, v) => Math.max(a, v), 1e-9), min = amp.reduce((a, v) => Math.min(a, v), max);
    for (let k = 0; k < n; k++) {
      const x = (amp[k] - min) / (max - min || 1);
      this.wfg.fillStyle = `hsl(${200 - x * 160}, 100%, ${12 + x * 50}%)`;
      const y0 = Math.floor((k / n) * h), y1 = Math.floor(((k + 1) / n) * h);
      this.wfg.fillRect(w - col, y0, col, Math.max(1, y1 - y0));
    }
  }
}
