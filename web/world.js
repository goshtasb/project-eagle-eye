// 3-D scene: renderer + bloom, apartment geometry, radio nodes/links, heat-map floor.
// World coords (x east, y north, z up) map to three.js as (x − W/2, z, y − D/2).

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { APARTMENT, FURNITURE, ROOMS, wallSegments } from '../core/floorplan.mjs';
import { LINKS, NODES } from '../core/config.mjs';
import { heatColor, textSprite } from './gfx.js';

const { width: W, depth: D, wallHeight: WH } = APARTMENT;
export const v3 = (x, y, z = 0) => new THREE.Vector3(x - W / 2, z, y - D / 2);

// Camera presets, scaled to the size of the loaded floor plan (designed at 10 m).
const K = Math.max(0.8, Math.max(W, D) / 10);
const VIEWS = {
  persp: { pos: [W * 0.05, 7.6 * K, 8.1 * K], target: [0, 0.6 * K, 0.4 * K] },
  iso: { pos: [11 * K, 11 * K, 11 * K], target: [0, 0, 0] },
  top: { pos: [0, 15.5 * K, 0.01], target: [0, 0, 0] },
};

export class World {
  constructor(el) {
    this.el = el;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    el.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x04070d);
    this.scene.fog = new THREE.Fog(0x04070d, 18, 40);
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 200);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI / 2.05;
    this.setView('persp', true);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.55, 0.45, 0.32);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.buildFloor(); this.buildWalls(); this.buildFurniture(); this.buildRadios(); this.buildHeat();
    this.t = 0;
    addEventListener('resize', () => this.resize());
    this.resize();
  }

  buildFloor() {
    const grid = new THREE.GridHelper(40, 80, 0x0b3550, 0x081a2a);
    grid.position.y = -0.01;
    this.scene.add(grid);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshBasicMaterial({ color: 0x061220, transparent: true, opacity: 0.85 }));
    floor.rotation.x = -Math.PI / 2;
    this.scene.add(floor);
    for (const r of ROOMS) {
      const s = textSprite(r.label, { color: 'rgba(120,170,210,.55)', size: 30, weight: 600 });
      s.position.copy(v3(r.x0 + 0.25 + (s.userData.aspect * 0.32) / 2, r.y0 + 0.35, 0.02));
      s.scale.set(s.userData.aspect * 0.32, 0.32, 1);
      this.scene.add(s);
    }
  }

  buildWalls() {
    const fill = new THREE.MeshBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.045, side: THREE.DoubleSide, depthWrite: false });
    const edge = new THREE.LineBasicMaterial({ color: 0x29d8ff, transparent: true, opacity: 0.75 });
    for (const [x0, y0, x1, y1] of wallSegments()) {
      const len = Math.hypot(x1 - x0, y1 - y0), mid = v3((x0 + x1) / 2, (y0 + y1) / 2, WH / 2);
      const geo = new THREE.PlaneGeometry(len, WH), m = new THREE.Mesh(geo, fill);
      m.position.copy(mid);
      m.rotation.y = -Math.atan2(y1 - y0, x1 - x0);
      this.scene.add(m);
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo), edge);
      e.position.copy(mid); e.rotation.copy(m.rotation);
      this.scene.add(e);
    }
  }

  buildFurniture() {
    const edge = new THREE.LineBasicMaterial({ color: 0x3a6d96, transparent: true, opacity: 0.8 });
    const fill = new THREE.MeshBasicMaterial({ color: 0x0c2238, transparent: true, opacity: 0.55, depthWrite: false });
    for (const f of FURNITURE) {
      const geo = new THREE.BoxGeometry(f.s[0], f.s[2], f.s[1]);
      const m = new THREE.Mesh(geo, fill), e = new THREE.LineSegments(new THREE.EdgesGeometry(geo), edge);
      m.position.copy(v3(f.c[0], f.c[1], f.s[2] / 2)); e.position.copy(m.position);
      this.scene.add(m, e);
    }
  }

  buildRadios() {
    this.rings = [];
    for (const n of NODES) {
      const p = v3(...n.pos);
      const core = new THREE.Mesh(new THREE.SphereGeometry(0.08, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffb547 }));
      core.position.copy(p);
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.12, 0.15, 40), new THREE.MeshBasicMaterial({ color: 0xffb547, transparent: true, side: THREE.DoubleSide }));
      ring.position.copy(p); ring.lookAt(this.camera.position);
      const pole = new THREE.Line(new THREE.BufferGeometry().setFromPoints([p, v3(n.pos[0], n.pos[1], 0)]),
        new THREE.LineBasicMaterial({ color: 0xffb547, transparent: true, opacity: 0.25 }));
      const label = textSprite(n.id, { color: '#ffcf85', size: 34, weight: 700 });
      label.position.copy(p).add(new THREE.Vector3(0, 0.28, 0)); label.scale.set(label.userData.aspect * 0.22, 0.22, 1);
      this.scene.add(core, ring, pole, label);
      this.rings.push({ ring, phase: Math.random() * 6 });
    }
    this.linkMats = [];
    this.links = LINKS.map((l) => {
      const mat = new THREE.LineDashedMaterial({ color: 0x00e5ff, dashSize: 0.18, gapSize: 0.32, transparent: true, opacity: 0.22 });
      this.linkMats.push(mat);
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([v3(...l.tx), v3(...l.rx)]), mat);
      line.computeLineDistances();
      this.scene.add(line);
      return line;
    });
  }

  buildHeat() {
    this.heatTex = null;
    this.heatMesh = new THREE.Mesh(new THREE.PlaneGeometry(W, D),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.heatMesh.rotation.x = -Math.PI / 2; this.heatMesh.position.y = 0.012;
    this.scene.add(this.heatMesh);
  }

  updateHeat(heat) {
    if (!heat) { this.heatMesh.visible = false; return; }
    this.heatMesh.visible = this.showHeat !== false;
    if (!this.heatTex || this.heatTex.image.width !== heat.nx) {
      this.heatTex = new THREE.DataTexture(new Uint8Array(heat.nx * heat.ny * 4), heat.nx, heat.ny);
      this.heatTex.magFilter = this.heatTex.minFilter = THREE.LinearFilter;
      this.heatTex.flipY = false;
      this.heatMesh.material.map = this.heatTex; this.heatMesh.material.needsUpdate = true;
    }
    const buf = this.heatTex.image.data;
    // Plane UV v runs south→north after rotation; texture row j = world y index (flip).
    for (let j = 0; j < heat.ny; j++) for (let i = 0; i < heat.nx; i++) {
      const [r, g, b, a] = heatColor(heat.data[j * heat.nx + i] / 255);
      const o = ((heat.ny - 1 - j) * heat.nx + i) * 4;
      buf[o] = r; buf[o + 1] = g; buf[o + 2] = b; buf[o + 3] = a;
    }
    this.heatTex.needsUpdate = true;
  }

  // Link mode: each link glows by how disturbed it is (evidence 1 = detection threshold).
  updateLinks(links) {
    const cold = new THREE.Color(0x00e5ff), hot = new THREE.Color(0xff3bd4);
    this.linkMats.forEach((m, i) => {
      const e = Math.min(1, (links?.[i]?.evidence ?? 0) / 2);
      m.color.copy(cold).lerp(hot, e);
      m.opacity = 0.22 + 0.7 * e;
    });
  }

  setView(name, instant = false) {
    const v = VIEWS[name];
    this.viewAnim = { from: this.camera.position.clone(), to: new THREE.Vector3(...v.pos),
      fromT: this.controls.target.clone(), toT: new THREE.Vector3(...v.target), k: instant ? 1 : 0 };
    if (instant) { this.camera.position.copy(this.viewAnim.to); this.controls.target.copy(this.viewAnim.toT); }
  }

  resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    this.renderer.setSize(w, h); this.composer.setSize(w, h); this.bloom.setSize(w, h);
    this.camera.aspect = w / h;
    // Keep the whole apartment in frame on portrait screens.
    this.camera.fov = w / h < 1 ? 70 : 45;
    this.camera.updateProjectionMatrix();
  }

  render(dt) {
    this.t += dt;
    const a = this.viewAnim;
    if (a && a.k < 1) {
      a.k = Math.min(1, a.k + dt * 1.6);
      const e = 1 - (1 - a.k) ** 3;
      this.camera.position.lerpVectors(a.from, a.to, e); this.controls.target.lerpVectors(a.fromT, a.toT, e);
    }
    for (const m of this.linkMats) m.dashOffset = -this.t * 0.6;
    for (const r of this.rings) {
      const s = 1 + ((this.t * 0.8 + r.phase) % 1) * 2.5;
      r.ring.scale.setScalar(s); r.ring.material.opacity = 0.9 * (1 - (s - 1) / 2.5);
      r.ring.quaternion.copy(this.camera.quaternion);
    }
    this.controls.update();
    this.composer.render();
  }
}
