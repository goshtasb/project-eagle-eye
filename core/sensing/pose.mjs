// Pose stage: track state → 17 COCO keypoints.
//
// HONEST NOTE: research systems (e.g. "DensePose from WiFi") regress keypoints with a
// neural network trained on CSI paired with camera labels. This prototype has no such
// model, so this stage is a *parametric* stand-in that drives the shared body model
// (core/body.mjs) with quantities the pipeline really did estimate:
//   • position and velocity  — from CSI localisation + tracking
//   • heading                — from the direction of travel
//   • gait phase             — integrated from estimated speed
//   • chest motion           — from the recovered breathing waveform
//   • posture                — CSI cannot resolve height with this node geometry (see
//     imager.mjs), so a still track close to a known seat (floor-plan prior) is shown
//     seated. A trained model replaces this whole file; its output contract is the same.

import { bodyKeypoints } from '../body.mjs';
import { RADIO } from '../config.mjs';
import { SEATS } from '../floorplan.mjs';

const STRIDE = 1.4, SEAT_RADIUS = 0.7, STILL_SPEED = 0.25, SIT_AFTER = 1.5; // m, m, m/s, s
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class PoseEstimator {
  constructor() { this.state = new Map(); }

  reset() { this.state.clear(); }

  prune(activeIds) { for (const id of this.state.keys()) if (!activeIds.has(id)) this.state.delete(id); }

  /** @returns {{ keypoints:number[][], posture:string, heading:number }} */
  update(track, breathSample) {
    const dt = 1 / RADIO.packetRate;
    let s = this.state.get(track.id);
    if (!s) { s = { heading: 0, gait: 0, still: 0, posture: 'standing', seat: null }; this.state.set(track.id, s); }

    const speed = track.speed;
    if (speed > STILL_SPEED) {
      s.heading += wrap(Math.atan2(track.vel[1], track.vel[0]) - s.heading) * Math.min(1, dt * 4);
      s.gait = (s.gait + (2 * Math.PI * speed * dt) / STRIDE) % (2 * Math.PI);
      s.still = 0;
    } else {
      s.still += dt;
    }

    const seat = SEATS.map((q) => ({ q, d: Math.hypot(q.pos[0] - track.pos[0], q.pos[1] - track.pos[1]) }))
      .filter((x) => x.d < SEAT_RADIUS).sort((a, b) => a.d - b.d)[0]?.q ?? null;
    if (s.still > SIT_AFTER && seat) { s.posture = 'sitting'; s.seat = seat; }
    else if (speed > STILL_SPEED) { s.posture = 'standing'; s.seat = null; }

    const sitting = s.posture === 'sitting';
    if (sitting) s.heading += wrap(s.seat.face - s.heading) * Math.min(1, dt * 3);
    const pos = sitting ? s.seat.pos : track.pos;
    const keypoints = bodyKeypoints({
      pos, heading: s.heading, posture: s.posture, gaitPhase: s.gait,
      speed: speed > STILL_SPEED ? speed : 0,
      breath: 0.012 * (breathSample ?? 0), // exaggerated ×~3 so the chest visibly breathes
    });
    return { keypoints, posture: s.posture, heading: s.heading, z: sitting ? 0.85 : 1.25 };
  }
}
