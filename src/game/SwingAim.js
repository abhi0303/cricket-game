// Steering a shot clip onto the ball (no three.js): the maths PlayerModel applies to a sampled pose, so the sim can
// apply exactly the same aim headlessly (BatSweep). Moved here unchanged from PlayerModel.aimBat.
//
// An aim (PlayerModel.setBatAim / aimShot) is { clip, d, t, sigma, miss, missT, footFix?, high?, twist? }: d moves the
// bat (root space, m) so the clip's sweet spot at contact meets the ball; it is faded in and out around contact and the
// body and feet go with it. miss pulls the bat off the line once the ball has beaten it. twist (radians, only from the
// calibrated aim of BatContact's sync mode) turns the face about the bat's axis, faded in and out the same way; yaw
// and pivot (radians and [x, z], only from a physical launch's contact intent, P3D-D1: ContactIntent) turn the bat
// about a vertical axis, faded the same way.
import { SWEET } from './BatGeometry.js';
import { DEFENCE_AIM, ATTACK_AIM, CONTACT_T } from '../scene/Animations.js';

/** The stroke clip played for each shot (MatchView, on the sim's shotStart). */
export const SHOT_CLIP = {
  defend: 'shot_defend', straightDrive: 'shot_straightDrive', coverDrive: 'shot_coverDrive', flick: 'shot_flick',
  punch: 'shot_punch', cut: 'shot_cut', pull: 'shot_pull', hook: 'shot_hook', lofted: 'shot_lofted', sweep: 'shot_sweep', leave: 'shot_leave',
};
/** The clip for a shot: a back-foot block is its own clip, and a lofted shot off a charge down the pitch carries it. */
export function shotClipFor(shotId, foot, stepOut) {
  let clip = SHOT_CLIP[shotId] || 'shot_defend';
  if (shotId === 'defend' && foot === 'back') clip = 'shot_defendBack';
  if (stepOut && clip === 'shot_lofted') clip = 'shot_stepOut';   // the charge down the pitch, in the clip
  return clip;
}
/** The clip's rate for a shot played at sim time t: the bat reaches CONTACT_T as the sim has it meet the ball (tContact). */
export function shotRate(shotId, t, tContact) { return shotId === 'leave' ? 1.6 : CONTACT_T / Math.max(0.03, tContact - t); }

/**
 * Where the bat goes relative to the ball for a shot's outcome (batter's local space: +x towards the bowler, y up,
 * +z off side). Edges put the ball on the inside (leg-side) or outside edge, a top edge has the bat just under it,
 * and a miss takes the bat well clear: inside the line and over the top. (Moved here unchanged from MatchView: the
 * legacy aim, which the headless contact checks reproduce.)
 */
export function batOffset(outcome) {
  if (!outcome) return null;
  if (outcome.result === 'miss') return [0, 0.13, -0.12];
  if (outcome.result !== 'edge') return null;
  switch (outcome.edgeType) {
    case 'inside': return [0, 0, 0.05];
    case 'outside-thin': return [0, 0.01, -0.058];
    case 'top': return [0, -0.05, 0];
    default: return [0, 0.01, -0.045];   // thick outside edge, leading edge
  }
}

/**
 * The bat's x axis (across the face, + the inside edge) from its y (toe to handle) and face (z) axes: y x z, as
 * BatSweep's frame and the drawn bat have it. Arrays in, array out.
 */
export function batAcross(y, z) {
  const x = [y[1] * z[2] - y[2] * z[1], y[2] * z[0] - y[0] * z[2], y[0] * z[1] - y[1] * z[0]];
  const l = Math.hypot(x[0], x[1], x[2]) || 1;
  return [x[0] / l, x[1] / l, x[2] / l];
}

export const smooth = u => u * u * (3 - 2 * u);
export const clamp01 = u => Math.min(1, Math.max(0, u));
/** 0 before a, up to 1 by b, 1 until c, back down to 0 by d (smoothly). */
export const window01 = (t, [a, b, c, d]) => smooth(clamp01((t - a) / (b - a))) * (1 - smooth(clamp01((t - c) / (d - c))));

// A block on a ball that is getting up (k 0..1 of DEFENCE_AIM.high): the bat lays back about the point that meets the
// ball (handle towards the bowler, face angled down) and meets it further up the blade, so the hands stay about face
// high instead of going up over the head.
export function layBack(bat, k, { tilt, up }) {
  const { H, T, F } = bat;
  const L = Math.hypot(H[0] - T[0], H[1] - T[1], H[2] - T[2]) || 1;
  const u = [(H[0] - T[0]) / L, (H[1] - T[1]) / L, (H[2] - T[2]) / L];
  const P = [H[0] - u[0] * SWEET, H[1] - u[1] * SWEET, H[2] - u[2] * SWEET];
  const a = k * tilt * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const rot = v => [v[0] * c + v[1] * s, v[1] * c - v[0] * s, v[2]];   // about the root's z axis: handle end towards +x
  for (const Q of [H, T]) { const r = rot([Q[0] - P[0], Q[1] - P[1], Q[2] - P[2]]); for (let i = 0; i < 3; i++) Q[i] = P[i] + r[i]; }
  const f = rot(F), u2 = rot(u), sh = k * up;
  for (let i = 0; i < 3; i++) { F[i] = f[i]; H[i] -= u2[i] * sh; T[i] -= u2[i] * sh; }
}

/**
 * Turn the bat's face about its own axis (handle to toe) by ang radians, in place: + turns the face towards the
 * inside edge (+x, the bat frame's y x z). The calibrated aim's face correction (aim.twist).
 */
export function twistBat(bat, ang) {
  const { H, T, F } = bat;
  const L = Math.hypot(H[0] - T[0], H[1] - T[1], H[2] - T[2]) || 1;
  const k = [(H[0] - T[0]) / L, (H[1] - T[1]) / L, (H[2] - T[2]) / L], c = Math.cos(ang), s = Math.sin(ang);
  const kf = k[0] * F[0] + k[1] * F[1] + k[2] * F[2], x = [k[1] * F[2] - k[2] * F[1], k[2] * F[0] - k[0] * F[2], k[0] * F[1] - k[1] * F[0]];
  for (let i = 0; i < 3; i++) F[i] = F[i] * c + x[i] * s + k[i] * kf * (1 - c);
}

/**
 * Turn the bat about a vertical axis by ang radians, in place (P3D-D1, a contact intent's yaw: ContactIntent): + turns
 * it towards the off side (root +x towards +z), its handle, toe and face together. pivot: the axis, [x, z] in root
 * space (null: the root's origin). No allocation.
 */
export function yawBat(bat, ang, pivot = null) {
  const c = Math.cos(ang), s = Math.sin(ang), px = pivot ? pivot[0] : 0, pz = pivot ? pivot[1] : 0;
  yawPoint(bat.H, c, s, px, pz); yawPoint(bat.T, c, s, px, pz); yawPoint(bat.F, c, s, 0, 0);
}
function yawPoint(Q, c, s, px, pz) {
  const x = Q[0] - px, z = Q[2] - pz;
  Q[0] = px + x * c - z * s; Q[2] = pz + x * s + z * c;
}

/** Does an aim for clip `aimClip` steer a pose of clip `name` (the stroke itself, or the beaten clip after it)? */
export function aimApplies(a, name) { return !!a && (a.clip === name || ATTACK_AIM[a.clip]?.beaten === name); }

/**
 * Steer pose p (a sample of clip `name` at clip time t) with aim a, in place.
 * A swing is steered only around contact (a Gaussian in the aim's clock ta: the clip time, or for a re-timed stroke
 * Motion.retimedAimTime); a defensive block stays where it met the ball, from the downswing until the batter
 * recovers (DEFENCE_AIM), with the body and feet on the ball's line. The feet and body follow the poses (clip time t).
 * The beaten clip after a stroke keeps the stroke's feet and body (ATTACK_AIM) but not its bat.
 */
export function aimBat(a, p, t, name = a.clip, ta = t) {
  if (!p.bat) return;
  const def = DEFENCE_AIM[a.clip], atk = ATTACK_AIM[name];
  const after = name !== a.clip;
  const g = after ? 0 : def ? window01(t, def.hold) : Math.exp(-0.5 * ((ta - a.t) / a.sigma) ** 2);
  if (def && a.high) {
    const k = a.high * g;
    layBack(p.bat, k, def.high);
    // the bottom elbow goes out to the off side (from early in the downswing, ahead of the hands going up), so the
    // forearm stays off the handle as the bat comes down and up to the ball
    const e = a.high * window01(t, [0.02, 0.1, def.hold[2], def.hold[3]]);
    if (p.poleR) p.poleR = [p.poleR[0] * (1 - e), p.poleR[1] * (1 - e) - 0.2 * e, p.poleR[2] * (1 - e) + e];
  }
  if (a.twist && g > 0) twistBat(p.bat, a.twist * g);   // the calibrated aim's face correction, eased like the aim
  if (a.yaw && g > 0) yawBat(p.bat, a.yaw * g, a.pivot);   // a contact intent's turn of the swing (P3D-D1), eased the same
  let dx = a.d[0] * g, dy = a.d[1] * g, dz = a.d[2] * g;
  if (a.miss && t > a.missT && !after) {
    const k = Math.min(1, (t - a.missT) / 0.05) * Math.exp(-0.5 * ((ta - a.t) / (a.sigma * 1.6)) ** 2);
    dx += a.miss[0] * k; dy += a.miss[1] * k; dz += a.miss[2] * k;
  }
  for (const k of ['H', 'T']) { p.bat[k][0] += dx; p.bat[k][1] += dy; p.bat[k][2] += dz; }
  // the body goes with the hands: weight forward/back, bend over a low ball, stand taller for a high one,
  // and stretch further towards a ball well wide of the shot's line
  const wide = Math.max(0, Math.abs(dz) - 0.35) * Math.sign(dz);
  if (def) {
    const lim = v => Math.max(-def.max, Math.min(def.max, v));
    p.root[0] += dx * def.body[0]; p.root[1] += Math.max(-0.07, Math.min(0.03, dy * 0.45)); p.root[2] += lim(dz * def.body[1]);
    // the feet step to the line as they move and back again as they recover; a foot whose pad would be in the
    // bat's way goes a little further out of it (footFix, worked out once in aimShot)
    if (p.legIK > 0.001) {
      for (const [side, f] of Object.entries(def.feet)) {
        const ft = p['ft' + side];
        if (!ft) continue;
        const w = window01(t, [...f.in, ...f.out]);
        const fix = side === def.dodge && a.footFix ? a.footFix : [0, 0];
        ft[0] += (lim(a.d[0] * f.x) + fix[0]) * w;
        ft[1] += (lim(a.d[2] * f.z) + fix[1]) * w;
        if (a.high) ft[3] = Math.max(ft[3], a.high * def.high.toes * w);   // up on the toes to a rising ball
      }
    }
  } else if (atk?.window) {
    // a stroke: the stepping foot goes to the ball's line while it is in the air (and back with its recovery step),
    // and the body goes with it and stays over it through the follow-through, so nothing slides on the grass
    const lim = v => Math.max(-atk.max, Math.min(atk.max, v));
    const wb = window01(t, atk.window), wd = a.d[2], wideD = Math.max(0, Math.abs(wd) - 0.35) * Math.sign(wd);
    p.root[0] += a.d[0] * atk.body[0] * wb; p.root[1] += Math.min(0.03, dy * 0.45); p.root[2] += (wd * atk.body[1] + wideD * 0.5) * wb;
    if (p.legIK > 0.001) {
      for (const [side, f] of Object.entries(atk.feet)) {
        const ft = p['ft' + side];
        if (!ft) continue;
        const w = window01(t, [...f.in, ...f.out]);
        ft[0] += lim(a.d[0] * f.x) * w;
        ft[1] += lim(a.d[2] * f.z) * w;
      }
    }
  } else {
    p.root[0] += dx * 0.35; p.root[1] += Math.min(0.03, dy * 0.45); p.root[2] += dz * 0.3 + wide * 0.5;
  }
  p.torso[0] -= dy * 28;
}
