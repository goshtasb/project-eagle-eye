// Virtual occupants for the simulator: each walks between rooms along the door graph,
// stands or sits for a while, and carries its own (drifting) breathing and heart rate.
// Also the "ghost": a non-human reflector that looks like a still, breathing person.

import { ROOMS, SEATS, randomSpot, route } from '../floorplan.mjs';
import { bodyKeypoints, bodyScatterers } from '../body.mjs';

const TAU = 2 * Math.PI;
const STRIDE = 1.4; // metres per full gait cycle
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class VirtualPerson {
  constructor(id, rand, takenSeats) {
    this.id = id; this.rand = rand; this.takenSeats = takenSeats;
    this.height = 1.62 + rand() * 0.25;
    this.pos = randomSpot(ROOMS[Math.floor(rand() * ROOMS.length)].id, rand);
    this.heading = rand() * TAU;
    this.posture = 'standing';
    this.gaitPhase = 0; this.speed = 0;
    this.walkSpeed = 0.85 + rand() * 0.35;
    this.baseBr = 12 + rand() * 6;   // breaths / min at rest
    this.baseHr = 60 + rand() * 24;  // beats / min at rest
    this.br = this.baseBr; this.hr = this.baseHr;
    this.breathPhase = rand() * TAU; this.heartPhase = rand() * TAU;
    this.mode = 'dwell'; this.timer = 1 + rand() * 3;
    this.path = []; this.seat = null; this.pendingSeat = null;
  }

  pickGoal() {
    const free = SEATS.filter((s) => !this.takenSeats.has(s));
    if (free.length && this.rand() < 0.5) {
      const seat = free[Math.floor(this.rand() * free.length)];
      this.pendingSeat = seat; this.takenSeats.add(seat);
      return seat.pos;
    }
    const room = ROOMS[Math.floor(this.rand() * ROOMS.length)].id;
    return randomSpot(room, this.rand);
  }

  step(dt, speedScale) {
    if (this.mode === 'dwell') {
      this.speed = 0;
      this.timer -= dt * speedScale;
      if (this.timer <= 0) {
        if (this.seat) { this.takenSeats.delete(this.seat); this.seat = null; }
        this.posture = 'standing';
        this.path = route(this.pos, this.pickGoal());
        this.mode = 'walk';
      }
    } else {
      const v = this.walkSpeed * speedScale;
      let budget = v * dt;
      while (budget > 0 && this.path.length) {
        const [tx, ty] = this.path[0];
        const dx = tx - this.pos[0], dy = ty - this.pos[1], d = Math.hypot(dx, dy);
        const want = Math.atan2(dy, dx);
        this.heading += wrapAngle(want - this.heading) * Math.min(1, dt * 6);
        if (d <= budget) { this.pos = [tx, ty]; this.path.shift(); budget -= d; }
        else { this.pos = [this.pos[0] + (dx / d) * budget, this.pos[1] + (dy / d) * budget]; budget = 0; }
      }
      this.speed = v;
      this.gaitPhase = (this.gaitPhase + (TAU * v * dt) / STRIDE) % TAU;
      if (!this.path.length) this.arrive();
    }
    this.stepVitals(dt);
  }

  arrive() {
    this.mode = 'dwell'; this.speed = 0;
    this.timer = 14 + this.rand() * 22;
    if (this.pendingSeat) {
      this.seat = this.pendingSeat; this.pendingSeat = null;
      this.posture = 'sitting'; this.heading = this.seat.face;
    }
  }

  stepVitals(dt) {
    const exert = this.mode === 'walk' ? 1 : 0;
    const tBr = this.baseBr + 4 * exert, tHr = this.baseHr + 16 * exert;
    // Slow relaxation toward the activity target plus a small random walk.
    this.br += (tBr - this.br) * dt * 0.08 + (this.rand() - 0.5) * 0.02;
    this.hr += (tHr - this.hr) * dt * 0.08 + (this.rand() - 0.5) * 0.05;
    this.breathPhase = (this.breathPhase + (TAU * this.br * dt) / 60) % TAU;
    this.heartPhase = (this.heartPhase + (TAU * this.hr * dt) / 60) % TAU;
  }

  // Chest-wall displacement (m): ~4.5 mm breathing + ~0.35 mm cardiac pulse.
  chestDisplacement() {
    const b = 0.0045 * (Math.sin(this.breathPhase) + 0.12 * Math.sin(2 * this.breathPhase));
    const h = 0.00035 * (Math.sin(this.heartPhase) + 0.3 * Math.sin(2 * this.heartPhase));
    return b + h;
  }

  keypoints() {
    return bodyKeypoints({
      pos: this.pos, heading: this.heading, posture: this.posture,
      gaitPhase: this.gaitPhase, speed: this.speed, height: this.height,
    });
  }

  scatterers() { return bodyScatterers(this.keypoints(), this.heading, this.chestDisplacement()); }

  truth() {
    return { id: this.id, ghost: false, pos: [...this.pos], posture: this.posture,
      keypoints: this.keypoints(), br: this.br, hr: this.hr };
  }
}

// A false positive: e.g. a curtain stirred by a fan, or furniture moved after
// calibration. It is static (so it survives the empty-room subtraction) and has a slow
// periodic flutter, so the pipeline happily reports a still person with "vitals".
export class GhostReflector {
  constructor(pos = [4.3, 6.4], z = 1.15) {
    this.id = 'ghost'; this.pos = pos; this.z = z; this.t = 0;
  }

  step(dt) { this.t += dt; }

  scatterers() {
    const sway = 0.003 * Math.sin(TAU * 0.27 * this.t) + 0.00035 * Math.sin(TAU * 1.23 * this.t);
    return [[[this.pos[0] + sway, this.pos[1], this.z], 0.9], [[this.pos[0], this.pos[1], this.z - 0.45], 0.3]];
  }

  truth() { return { id: this.id, ghost: true, pos: [...this.pos], keypoints: null, br: 16.2, hr: 73.8 }; }
}
