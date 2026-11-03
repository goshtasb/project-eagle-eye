// Kinematic human body model → 17 COCO keypoints in world coordinates.
//
// Used in two places, deliberately the same model:
//  • the simulator, to place the RF scatterers of each virtual person (ground truth);
//  • the pose stage of the sensing pipeline, to turn the *estimated* body state
//    (position, heading, posture, gait phase) into a skeleton for display.
// A trained CSI→pose network (WiFi-DensePose style) would replace the second use.

export const KEYPOINT_NAMES = [
  'nose', 'left_eye', 'right_eye', 'left_ear', 'right_ear',
  'left_shoulder', 'right_shoulder', 'left_elbow', 'right_elbow', 'left_wrist', 'right_wrist',
  'left_hip', 'right_hip', 'left_knee', 'right_knee', 'left_ankle', 'right_ankle',
];

// COCO skeleton edges (index pairs), plus a neck→nose edge for a nicer stick figure.
export const BONES = [
  [5, 6], [5, 7], [7, 9], [6, 8], [8, 10], [5, 11], [6, 12], [11, 12],
  [11, 13], [13, 15], [12, 14], [14, 16], [0, 1], [0, 2], [1, 3], [2, 4],
];

const THIGH = 0.45, SHIN = 0.43, UPPER_ARM = 0.3, FOREARM = 0.27;

// Point along a limb: start + len·(sin a forward, −cos a down) in the sagittal plane.
const limb = ([f, l, u], len, a) => [f + len * Math.sin(a), l, u - len * Math.cos(a)];

function standingLocal(gaitPhase, speed) {
  const amp = 0.45 * Math.min(speed / 1.2, 1);
  const bob = amp > 0 ? 0.03 * Math.cos(2 * gaitPhase) : 0;
  const hipZ = 0.95 + bob, shZ = 1.45 + bob, head = 1.62 + bob;
  const pts = new Array(17);
  pts[0] = [0.11, 0, head]; pts[1] = [0.08, 0.035, head + 0.04]; pts[2] = [0.08, -0.035, head + 0.04];
  pts[3] = [0, 0.08, head + 0.02]; pts[4] = [0, -0.08, head + 0.02];
  pts[5] = [0, 0.19, shZ]; pts[6] = [0, -0.19, shZ];
  pts[11] = [0, 0.1, hipZ]; pts[12] = [0, -0.1, hipZ];
  for (const [side, phase] of [[0, gaitPhase], [1, gaitPhase + Math.PI]]) {
    const swing = amp * Math.sin(phase);
    const bend = 0.9 * amp * Math.max(0, Math.sin(phase + 1.3)) + 0.03;
    const knee = limb(pts[11 + side], THIGH, swing);
    pts[13 + side] = knee;
    pts[15 + side] = limb(knee, SHIN, swing - bend);
    const arm = -0.7 * swing;
    const elbow = limb(pts[5 + side], UPPER_ARM, arm + (side ? -0.04 : 0.04));
    pts[7 + side] = elbow;
    pts[9 + side] = limb(elbow, FOREARM, arm + 0.25 + 0.4 * amp);
  }
  return pts;
}

function sittingLocal() {
  const pts = new Array(17), head = 1.17;
  pts[0] = [0.06, 0, head]; pts[1] = [0.03, 0.035, head + 0.04]; pts[2] = [0.03, -0.035, head + 0.04];
  pts[3] = [-0.05, 0.08, head + 0.02]; pts[4] = [-0.05, -0.08, head + 0.02];
  pts[5] = [-0.08, 0.19, 1.0]; pts[6] = [-0.08, -0.19, 1.0];
  pts[11] = [-0.1, 0.1, 0.5]; pts[12] = [-0.1, -0.1, 0.5];
  for (const s of [0, 1]) {
    const lat = s ? -1 : 1;
    pts[13 + s] = [0.33, 0.11 * lat, 0.52];
    pts[15 + s] = [0.38, 0.12 * lat, 0.09];
    pts[7 + s] = [0.0, 0.22 * lat, 0.74];
    pts[9 + s] = [0.25, 0.15 * lat, 0.6];
  }
  return pts;
}

/**
 * @param {object} st  body state
 * @param {number[]} st.pos       [x, y] floor position (m)
 * @param {number}   st.heading   facing direction (rad, 0 = +x)
 * @param {'standing'|'sitting'} st.posture
 * @param {number}   [st.gaitPhase]  walking cycle phase (rad)
 * @param {number}   [st.speed]      m/s
 * @param {number}   [st.height]     body height (m), scales the model
 * @param {number}   [st.breath]     chest displacement (m), shifts the shoulders forward/up
 * @returns {number[][]} 17 × [x, y, z]
 */
export function bodyKeypoints(st) {
  const local = st.posture === 'sitting' ? sittingLocal() : standingLocal(st.gaitPhase ?? 0, st.speed ?? 0);
  const k = (st.height ?? 1.75) / 1.75, br = st.breath ?? 0;
  const c = Math.cos(st.heading), s = Math.sin(st.heading);
  return local.map(([f, l, u], i) => {
    if (i === 5 || i === 6) { f += br; u += br * 0.5; }
    f *= k; l *= k; u *= k;
    return [st.pos[0] + f * c - l * s, st.pos[1] + f * s + l * c, u];
  });
}

// RF scatterers of a body: [keypoint-derived point, relative reflectivity]. The torso
// (chest) dominates the echo — this is also where breathing / heartbeat motion lives.
export function bodyScatterers(kp, heading, chestDisplacement) {
  const mid = (a, b, w) => a.map((v, i) => v * w + b[i] * (1 - w));
  const shoulders = mid(kp[5], kp[6], 0.5), hips = mid(kp[11], kp[12], 0.5);
  const chest = mid(shoulders, hips, 0.7);
  const fx = Math.cos(heading), fy = Math.sin(heading);
  chest[0] += fx * (0.1 + chestDisplacement);
  chest[1] += fy * (0.1 + chestDisplacement);
  return [
    [chest, 1.0], [hips, 0.35], [kp[0], 0.25],
    [kp[9], 0.12], [kp[10], 0.12], [kp[13], 0.12], [kp[14], 0.12],
  ];
}
