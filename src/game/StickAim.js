// P3D-D3, the stick's direction on a physical launch (no three.js): how far to turn the swing so that the ball leaves
// where the player's stick asks, found from the impact law itself (BatImpact.batImpact), before the swing is played.
//
// The stick asks for a launch direction relative to the shot's own: turn = dirDeg - SHOTS[shot].dir (degrees,
// ContactIntent.stickTurn), dirDeg being the sim's direction as it always was (the stick's lean, then the aim assist;
// a centred stick's gap from pickGap; the AI's pickGap). The swing is turned by a yaw psi about a vertical axis
// (SwingAim.yawBat, the contact intent's yaw, P3D-D1): the bat's path and its face turn together, the ball's velocity
// does not. At the contact the un-turned swing makes (BatContact), the impact law gives the launch for a turned pair
// (normal, bat velocity); psi is solved so that the launch direction there is the un-turned launch's plus the turn.
// No gain is assumed: each ball's own (1.3 to 1.8, a glancing mirror's) comes out of the law. The swing is then planned
// again with that yaw, and the launch is whatever that swing's own contact and impact give: nothing here sets or
// corrects the ball.
//
// Conventions. Delivery frame: x + off side (of a right-handed batter), y up, z down the pitch towards the batter. A
// launch direction is atan2(v.x, -v.z) in degrees (0 straight back past the bowler, + off side; BatImpact.launchAngles).
// psi (radians) + turns the swing towards the off side, the sense of SwingAim.yawBat in root space (+x towards the
// bowler turned towards +z, the off side) and of the launch direction.
import { batImpact, newImpact, launchAngles } from './BatImpact.js';
import { getClip, emptyPose, CONTACT_T } from '../scene/Animations.js';

/**
 * The solve: secant steps on the impact law's launch direction (at most `steps`), done when within tol degrees of the
 * direction wanted. The first step turns the swing as far as the launch is to turn (a gain of one); the law's own gain
 * takes it from there. A step to a yaw where the law gives no launch is halved back towards the last one that did.
 */
export const STICK_FIT = { steps: 12, tol: 1e-4 };
/** What decision.stick calls reached: the launch within this many degrees of the direction wanted (a report only). */
export const STICK_REACHED_DEG = 1;

const DEG = Math.PI / 180;
const wrap = a => ((((a + 180) % 360) + 360) % 360) - 180;

/**
 * Vector v (delivery frame) turned by psi radians about the vertical, into out: the launch direction atan2(x, -z) of
 * a horizontal vector grows by psi (SwingAim.yawBat's sense: root +x is the delivery frame's -z, root +z its +x).
 */
export function yawVector(v, psi, out = [0, 0, 0]) {
  const c = Math.cos(psi), s = Math.sin(psi), x = v[0], w = -v[2];
  out[0] = x * c + w * s; out[1] = v[1]; out[2] = -(w * c - x * s);
  return out;
}

const _n = [0, 0, 0], _v = [0, 0, 0], _R = { n: _n, ballV: null, batV: _v, local: null, nLocal: null };
/**
 * The impact at contact R ({ n, ballV, batV, local, nLocal }: BatContact's, delivery frame) on a swing turned by psi:
 * the normal and the bat's velocity turned together, the ball's velocity and the contact's place on the bat not.
 * BatImpact.batImpact's result (into out).
 */
export function turnedImpact(R, scale, psi, out = newImpact()) {
  yawVector(R.n, psi, _n); yawVector(R.batV, psi, _v);
  _R.ballV = R.ballV; _R.local = R.local; _R.nLocal = R.nLocal;
  return batImpact(_R, scale, out);
}

const _imp = newImpact();
/** The launch direction (degrees) the impact law gives at contact R on a swing turned by psi, or null (no launch). */
export function turnedDirection(R, scale, psi) {
  const I = turnedImpact(R, scale, psi, _imp);
  return I.ok ? launchAngles(I.v).dir : null;
}

/**
 * The yaw (radians, within +-lim) that makes the impact law at contact R launch the ball along `want` (degrees):
 * { psi, predicted (degrees, the law's direction at psi), steps, why: null | 'limit' (the yaw that far still short of
 * it: psi is the limit) | 'no solve' (no launch at the contact, or the steps ran out) }. Deterministic, no RNG.
 * Where every step launches, the steps are the plain secant's.
 */
export function solveStickYaw(R, scale, want, lim, fit = STICK_FIT) {
  const f = psi => { const d = turnedDirection(R, scale, psi); return d == null ? null : wrap(d - want); };
  const clamp = p => Math.max(-lim, Math.min(lim, p));
  let a = 0, fa = f(0), steps = 0;
  if (fa == null) return { psi: 0, predicted: null, steps, why: 'no solve' };
  if (Math.abs(fa) <= fit.tol) return { psi: 0, predicted: want + fa, steps, why: null };
  let b = clamp(-fa * DEG), fb = f(b);
  while (steps < fit.steps) {
    // no launch that far round (the law refuses it: too fast, not approaching): halve the step back towards the last
    // yaw that launched. A big turn's first step can overshoot into it, its gain being nearer two than one
    if (fb == null) { steps++; b = (a + b) / 2; fb = f(b); continue; }
    if (Math.abs(fb) <= fit.tol) break;
    steps++;
    const slope = (fb - fa) / (b - a);
    if (!(Math.abs(slope) > 1e-12)) break;
    const next = clamp(b - fb / slope);
    if (next === b) break;   // held at the limit
    a = b; fa = fb; b = next; fb = f(b);
  }
  if (fb == null) return { psi: b, predicted: null, steps, why: 'no solve' };
  if (Math.abs(fb) <= fit.tol) return { psi: b, predicted: want + fb, steps, why: null };
  return { psi: b, predicted: want + fb, steps, why: Math.abs(b) >= lim ? 'limit' : 'no solve' };
}

const pose = emptyPose();
/**
 * The stick's pivot: the hips of clip `clip` at clip time ct (the contact key), [x, z] in the player's root space (the
 * axis SwingAim.yawBat turns the swing about), so the bat turns about the batter's body near contact.
 */
export function hipsAt(clip, ct = CONTACT_T) {
  getClip(clip).sample(ct, pose);
  return [pose.root[0], pose.root[2]];
}
