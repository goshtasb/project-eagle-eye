// Renders tracked people as glowing skeletons wrapped in a translucent body hull,
// with a floor ring, a motion trail and a floating label. Keypoints arrive at 10 fps
// and are exponentially interpolated every animation frame for smooth motion.

import * as THREE from 'three';
import { BONES } from '../core/body.mjs';
import { v3 } from './world.js';
import { textSprite, trackColor } from './gfx.js';

const UP = new THREE.Vector3(0, 1, 0);
const TRAIL = 80;
// Hull radius per bone (index into BONES); torso & head are added separately.
const HULL = { 1: 0.055, 2: 0.045, 3: 0.055, 4: 0.045, 8: 0.085, 9: 0.065, 10: 0.085, 11: 0.065 };

function placeBetween(mesh, a, b) {
  const d = new THREE.Vector3().subVectors(b, a), len = d.length() || 1e-3;
  mesh.position.copy(a).addScaledVector(d, 0.5);
  mesh.quaternion.setFromUnitVectors(UP, d.divideScalar(len));
  mesh.scale.set(1, len, 1);
}

class Figure {
  constructor(scene, id, ghostTruth = false) {
    this.id = id; this.scene = scene;
    const col = new THREE.Color(ghostTruth ? '#8aa0b8' : trackColor(id));
    this.group = new THREE.Group();
    const boneMat = new THREE.MeshBasicMaterial({ color: col });
    const hullMat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: ghostTruth ? 0.06 : 0.12, depthWrite: false });
    const jointMat = new THREE.MeshBasicMaterial({ color: col.clone().lerp(new THREE.Color('#fff'), 0.3) });
    const boneGeo = new THREE.CylinderGeometry(0.02, 0.02, 1, 8);
    this.bones = BONES.map(() => this.add(new THREE.Mesh(boneGeo, boneMat)));
    this.hulls = Object.entries(HULL).map(([i, r]) => [+i, this.add(new THREE.Mesh(new THREE.CapsuleGeometry(r, 1, 4, 10), hullMat))]);
    this.torso = this.add(new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 1, 4, 14), hullMat));
    this.head = this.add(new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 12), hullMat));
    this.joints = Array.from({ length: 17 }, () => this.add(new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 10), jointMat)));
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.36, 48), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
    this.ring.rotation.x = -Math.PI / 2;
    this.trailPts = [];
    this.trail = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.45 }));
    scene.add(this.group, this.ring, this.trail);
    this.kp = null; this.target = null; this.labelText = ''; this.alpha = 0; this.dead = false;
    this.ghostTruth = ghostTruth;
  }

  add(m) { this.group.add(m); return m; }

  setTarget(keypoints, label) {
    this.target = keypoints.map((p) => v3(...p));
    if (!this.kp) this.kp = this.target.map((p) => p.clone());
    if (label !== undefined && label !== this.labelText) {
      if (this.label) { this.group.remove(this.label); this.label.material.map.dispose(); }
      this.label = textSprite(label, { color: '#e9f6ff', size: 30, bg: 'rgba(4,10,20,.72)' });
      this.label.scale.set(this.label.userData.aspect * 0.2, 0.2, 1);
      this.group.add(this.label);
      this.labelText = label;
    }
  }

  animate(dt) {
    this.alpha += ((this.dead ? 0 : 1) - this.alpha) * Math.min(1, dt * 4);
    if (!this.kp) return;
    const k = 1 - Math.exp(-dt * 9);
    this.kp.forEach((p, i) => p.lerp(this.target[i], k));
    const P = this.kp;
    BONES.forEach(([a, b], i) => placeBetween(this.bones[i], P[a], P[b]));
    for (const [i, m] of this.hulls) placeBetween(m, P[BONES[i][0]], P[BONES[i][1]]);
    const sh = P[5].clone().lerp(P[6], 0.5), hip = P[11].clone().lerp(P[12], 0.5);
    placeBetween(this.torso, hip, sh); this.torso.scale.y = Math.max(0.05, sh.distanceTo(hip) - 0.2);
    this.head.position.copy(P[3]).lerp(P[4], 0.5);
    P.forEach((p, i) => this.joints[i].position.copy(p));
    if (this.label) this.label.position.copy(this.head.position).add(new THREE.Vector3(0, 0.38, 0));

    const floor = hip.clone(); floor.y = 0.02;
    this.ring.position.copy(floor);
    this.ring.scale.setScalar(1 + 0.08 * Math.sin(performance.now() / 300));
    const last = this.trailPts[this.trailPts.length - 1];
    if (!this.ghostTruth && (!last || last.distanceTo(floor) > 0.05)) {
      this.trailPts.push(floor.clone()); if (this.trailPts.length > TRAIL) this.trailPts.shift();
      this.trail.geometry.setFromPoints(this.trailPts);
    }
    const o = this.alpha;
    this.group.traverse((m) => { if (m.material) m.visible = o > 0.02; });
    this.group.scale.setScalar(0.6 + 0.4 * o);
    this.group.position.copy(floor).multiplyScalar(1 - (0.6 + 0.4 * o)); // scale about the feet
    this.ring.material.opacity = 0.8 * o; this.trail.material.opacity = 0.45 * o;
  }

  dispose() { this.scene.remove(this.group, this.ring, this.trail); }
}

export class PeopleLayer {
  constructor(scene) { this.scene = scene; this.figs = new Map(); }

  /** items: [{ id, keypoints, label }]. Figures absent from the list fade out. */
  update(items, { ghostTruth = false } = {}) {
    const seen = new Set();
    for (const it of items) {
      if (!it.keypoints) continue;
      seen.add(it.id);
      let f = this.figs.get(it.id);
      if (!f || f.dead) { f?.dispose(); f = new Figure(this.scene, it.id, ghostTruth); this.figs.set(it.id, f); }
      f.setTarget(it.keypoints, it.label);
    }
    for (const [id, f] of this.figs) if (!seen.has(id)) f.dead = true;
  }

  animate(dt) {
    for (const [id, f] of this.figs) {
      f.animate(dt);
      if (f.dead && f.alpha < 0.02) { f.dispose(); this.figs.delete(id); }
    }
  }
}
