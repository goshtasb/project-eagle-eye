// Small shared graphics helpers: text sprites, colour ramps, per-track palette.

import * as THREE from 'three';

// Track colours (cycled by numeric track id).
export const PALETTE = ['#00e5ff', '#ff3bd4', '#7dff9b', '#ffb547', '#9d7bff', '#ff6b6b'];
export const trackColor = (id) => PALETTE[(parseInt(String(id).replace(/\D/g, ''), 10) - 1 + PALETTE.length * 99) % PALETTE.length];

// Heat ramp: transparent → deep blue → cyan → white. Input 0..1, output RGBA bytes.
export function heatColor(v) {
  const x = Math.max(0, Math.min(1, (v - 0.62) / 0.38));
  if (x <= 0) return [0, 0, 0, 0];
  const stops = [[0, [8, 30, 90]], [0.45, [0, 150, 255]], [0.8, [0, 229, 255]], [1, [235, 255, 255]]];
  let i = 0;
  while (i < stops.length - 2 && x > stops[i + 1][0]) i++;
  const [x0, c0] = stops[i], [x1, c1] = stops[i + 1], f = (x - x0) / (x1 - x0);
  return [...c0.map((c, k) => Math.round(c + (c1[k] - c) * f)), Math.round(255 * Math.min(1, x * 1.4))];
}

/** A camera-facing text sprite. userData.aspect = width / height for scaling. */
export function textSprite(text, { color = '#fff', size = 32, weight = 600, bg = null } = {}) {
  const c = document.createElement('canvas'), g = c.getContext('2d');
  const font = `${weight} ${size}px "JetBrains Mono", monospace`;
  g.font = font;
  const w = Math.ceil(g.measureText(text).width) + size, h = Math.ceil(size * 1.6);
  c.width = w; c.height = h;
  g.font = font; g.textBaseline = 'middle';
  if (bg) { g.fillStyle = bg; g.beginPath(); g.roundRect(0, 0, w, h, h / 4); g.fill(); }
  g.fillStyle = color; g.shadowColor = color; g.shadowBlur = size / 4;
  g.fillText(text, size / 2, h / 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  s.userData.aspect = w / h;
  return s;
}

/** Draw a glowing polyline waveform into a canvas (values −1..1). */
export function drawWave(canvas, values, color) {
  const dpr = Math.min(devicePixelRatio, 2), w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== w * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  g.strokeStyle = 'rgba(0,229,255,.08)'; g.lineWidth = 1;
  for (let y = 0; y <= 2; y++) { g.beginPath(); g.moveTo(0, (h * y) / 2); g.lineTo(w, (h * y) / 2); g.stroke(); }
  if (!values?.length) return;
  g.strokeStyle = color; g.lineWidth = 1.6; g.shadowColor = color; g.shadowBlur = 8;
  g.beginPath();
  values.forEach((v, i) => {
    const x = (i / (values.length - 1)) * w, y = h / 2 - v * (h / 2 - 3);
    if (i) g.lineTo(x, y); else g.moveTo(x, y);
  });
  g.stroke();
  g.shadowBlur = 0;
  const last = values[values.length - 1];
  g.fillStyle = color; g.beginPath(); g.arc(w - 2, h / 2 - last * (h / 2 - 3), 2.5, 0, Math.PI * 2); g.fill();
}
