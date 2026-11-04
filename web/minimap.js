// Top-down 2-D floor map: rooms, heat map, radio nodes, tracked people with trails
// and heading, raw detections, and (optionally) simulator ground truth.

import { APARTMENT, FURNITURE, ROOMS, wallSegments } from '../core/floorplan.mjs';
import { LINKS, NODES } from '../core/config.mjs';
import { heatColor, trackColor } from './gfx.js';

const { width: W, depth: D } = APARTMENT;

export class Minimap {
  constructor(canvas) {
    this.c = canvas; this.g = canvas.getContext('2d');
    this.heat = document.createElement('canvas');
    this.trails = new Map();
    this.walls = wallSegments();
  }

  fit() {
    const dpr = Math.min(devicePixelRatio, 2), w = this.c.clientWidth, h = this.c.clientHeight;
    if (this.c.width !== Math.round(w * dpr)) { this.c.width = Math.round(w * dpr); this.c.height = Math.round(h * dpr); }
    this.s = Math.min((w - 16) / W, (h - 16) / D);
    this.ox = (w - W * this.s) / 2; this.oy = (h - D * this.s) / 2;
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }

  // Map is drawn with world +y pointing down (matches the 3-D top view).
  X(x) { return this.ox + x * this.s; }
  Y(y) { return this.oy + y * this.s; }

  draw(frame, { showHeat = true, showTruth = false } = {}) {
    const [w, h] = this.fit(), g = this.g;
    g.clearRect(0, 0, w, h);
    g.fillStyle = 'rgba(2,8,16,.6)'; g.fillRect(0, 0, w, h);

    if (showHeat && frame?.heat) {
      const { nx, ny, data } = frame.heat;
      this.heat.width = nx; this.heat.height = ny;
      const hg = this.heat.getContext('2d'), img = hg.createImageData(nx, ny);
      for (let i = 0; i < data.length; i++) img.data.set(heatColor(data[i] / 255), i * 4);
      hg.putImageData(img, 0, 0);
      g.imageSmoothingEnabled = true;
      g.drawImage(this.heat, this.X(0), this.Y(0), W * this.s, D * this.s);
    }

    g.strokeStyle = 'rgba(58,109,150,.7)'; g.lineWidth = 1;
    for (const f of FURNITURE) g.strokeRect(this.X(f.c[0] - f.s[0] / 2), this.Y(f.c[1] - f.s[1] / 2), f.s[0] * this.s, f.s[1] * this.s);
    g.strokeStyle = '#29d8ff'; g.lineWidth = 2; g.shadowColor = '#00e5ff'; g.shadowBlur = 6;
    g.beginPath();
    for (const [x0, y0, x1, y1] of this.walls) { g.moveTo(this.X(x0), this.Y(y0)); g.lineTo(this.X(x1), this.Y(y1)); }
    g.stroke(); g.shadowBlur = 0;
    g.font = '600 9px "JetBrains Mono", monospace'; g.fillStyle = 'rgba(120,170,210,.6)';
    for (const r of ROOMS) g.fillText(r.label, this.X(r.x0) + 6, this.Y(r.y0) + 13);

    // Link lines: brighter / pinker the more a link is disturbed (link mode only).
    LINKS.forEach((l, i) => {
      const e = Math.min(1, (frame?.links?.[i]?.evidence ?? 0) / 2);
      g.strokeStyle = e > 0.05 ? `rgba(255,59,212,${0.25 + 0.7 * e})` : 'rgba(0,229,255,.18)';
      g.lineWidth = 1 + 3 * e;
      g.beginPath(); g.moveTo(this.X(l.tx[0]), this.Y(l.tx[1])); g.lineTo(this.X(l.rx[0]), this.Y(l.rx[1])); g.stroke();
    });
    g.lineWidth = 1;
    for (const n of NODES) {
      g.fillStyle = '#ffb547'; g.shadowColor = '#ffb547'; g.shadowBlur = 8;
      g.beginPath(); g.arc(this.X(n.pos[0]), this.Y(n.pos[1]), 3.5, 0, Math.PI * 2); g.fill();
      g.shadowBlur = 0; g.fillStyle = '#ffcf85'; g.font = '600 9px "JetBrains Mono", monospace';
      g.fillText(n.id, this.X(n.pos[0]) + 5, this.Y(n.pos[1]) - 5);
    }
    g.shadowBlur = 0;

    for (const d of frame?.detections ?? []) {
      g.fillStyle = 'rgba(255,255,255,.55)'; g.fillRect(this.X(d[0]) - 1.5, this.Y(d[1]) - 1.5, 3, 3);
    }

    if (showTruth) for (const t of frame?.truth ?? []) {
      g.strokeStyle = t.ghost ? '#ff4d6d' : 'rgba(255,255,255,.75)'; g.lineWidth = 1.2;
      const x = this.X(t.pos[0]), y = this.Y(t.pos[1]);
      g.beginPath(); g.moveTo(x - 5, y - 5); g.lineTo(x + 5, y + 5); g.moveTo(x + 5, y - 5); g.lineTo(x - 5, y + 5); g.stroke();
      g.fillStyle = g.strokeStyle; g.fillText(t.ghost ? 'GHOST' : t.id, x + 7, y - 6);
    }

    const live = new Set();
    for (const t of frame?.tracks ?? []) {
      if (!t.pos) continue; // link mode: presence without a position
      live.add(t.id);
      const col = trackColor(t.id), x = this.X(t.pos[0]), y = this.Y(t.pos[1]);
      const tr = this.trails.get(t.id) ?? []; tr.push([x, y]); if (tr.length > 60) tr.shift(); this.trails.set(t.id, tr);
      g.strokeStyle = col; g.globalAlpha = 0.45; g.lineWidth = 1.5; g.beginPath();
      tr.forEach(([px, py], i) => (i ? g.lineTo(px, py) : g.moveTo(px, py))); g.stroke(); g.globalAlpha = 1;
      const grad = g.createRadialGradient(x, y, 0, x, y, 16);
      grad.addColorStop(0, col); grad.addColorStop(1, 'transparent');
      g.fillStyle = grad; g.beginPath(); g.arc(x, y, 16, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#fff'; g.beginPath(); g.arc(x, y, 3, 0, Math.PI * 2); g.fill();
      g.strokeStyle = col; g.lineWidth = 2; g.beginPath(); g.moveTo(x, y);
      g.lineTo(x + Math.cos(t.heading) * 13, y + Math.sin(t.heading) * 13); g.stroke();
      g.fillStyle = col; g.font = '700 10px "JetBrains Mono", monospace'; g.fillText(t.id, x + 9, y + 14);
    }
    for (const id of this.trails.keys()) if (!live.has(id)) this.trails.delete(id);
  }
}
