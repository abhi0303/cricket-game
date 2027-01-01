// P3D, the contact intent (no three.js): how the physical launch's swing is to meet the ball, fixed before the swing
// is planned, so that everything after it stays physical (the swing re-timed and aimed to it, BatContact finding the
// contact on the swing as drawn, BatImpact giving the launch). Nothing here steers the ball after the impact.
//
// P3D-D1 adds only the fields and the plumbing; nothing in the game makes an intent yet, so every swing is P3C's. The
// fields (all optional; absent or zero is P3C's behaviour):
// - phase (s of sim time): where in the swing the ball is met. The stroke's contact key is reached `phase` before the
//   sim's contact (> 0: the bat is past its key when it meets the ball, as when played early; < 0: not yet at it, as
//   when played late). Only for re-timed swings (SwingTiming.planTiming); the sim's contact time is unchanged.
// - speed (m/s, at the player's size): the bat's middle at the contact key, in place of the stroke's own
//   (RETIME.speedPerPower x the shot's power). Null: the stroke's own.
// - yaw (rad): the swing turned about a vertical axis (SwingAim.yawBat: + towards the off side, +z), its velocity with
//   it, faded in and out with the aim; pivot: that axis, [x, z] in the player's root space (null: the root's origin,
//   the batter's stance, fixed through the shot).
// - twist (rad): the face turned about the bat's axis, where the calibrated aim's own face correction starts from
//   (ContactAim.planAim's twist0).
import { retimedClipTime, retimedAimTime } from '../scene/Motion.js';

/** The most an intent may ask: phase (s), yaw and twist (rad), the speed's range (m/s). */
export const INTENT_LIMITS = { phase: 0.05, yaw: Math.PI / 3, twist: Math.PI / 3, speed: [1, 45] };

const finite = (x, name) => {
  if (typeof x !== 'number' || !Number.isFinite(x)) throw new TypeError(`contact intent: ${name} must be a finite number`);
  return x;
};
const within = (x, lim, name) => {
  if (Math.abs(finite(x, name)) > lim) throw new RangeError(`contact intent: |${name}| ${x} beyond ${lim}`);
  return x;
};

/**
 * An intent checked and in its own object: { phase, speed, yaw, pivot, twist }, or null when there is none or it asks
 * for nothing (so a launcher with no intent and one with an empty intent decide the same, bit for bit). Throws on a
 * value that is not a finite number or is beyond INTENT_LIMITS.
 */
export function normalizeIntent(i) {
  if (i == null) return null;
  const phase = within(i.phase ?? 0, INTENT_LIMITS.phase, 'phase'), yaw = within(i.yaw ?? 0, INTENT_LIMITS.yaw, 'yaw'), twist = within(i.twist ?? 0, INTENT_LIMITS.twist, 'twist');
  let speed = i.speed ?? null;
  if (speed != null) {
    finite(speed, 'speed');
    if (speed < INTENT_LIMITS.speed[0] || speed > INTENT_LIMITS.speed[1]) throw new RangeError(`contact intent: speed ${speed} outside ${INTENT_LIMITS.speed.join('..')} m/s`);
  }
  let pivot = null;
  if (i.pivot != null) {
    if (!Array.isArray(i.pivot) || i.pivot.length !== 2) throw new TypeError('contact intent: pivot must be [x, z]');
    pivot = [finite(i.pivot[0], 'pivot x'), finite(i.pivot[1], 'pivot z')];
  }
  if (!phase && speed == null && !yaw && !twist) return null;
  return { phase, speed, yaw, pivot: yaw ? pivot : null, twist };
}

/** SwingTiming.planTiming's options from an intent: none for no intent. */
export function timingParams(intent) {
  if (!intent) return {};
  const o = {};
  if (intent.phase) o.phase = intent.phase;
  if (intent.speed != null) o.speed = intent.speed;
  return o;
}

/**
 * ContactAim.planAim's options from an intent, for a swing re-timed by R (null: at the legacy clip rate) played at
 * sim time t0 and meeting the ball at tContact: the clip time (ct) and the aim's clock (at) at contact when the
 * intent's phase moves the contact off the key (R.phase), the yaw and its pivot, and the twist to start from. None
 * for no intent.
 */
export function aimParams(intent, R, t0, tContact) {
  if (!intent) return {};
  const o = {};
  if (R?.phase) { o.ct = retimedClipTime(R, tContact - t0); o.at = retimedAimTime(R, tContact - t0); }
  if (intent.yaw) { o.yaw = intent.yaw; if (intent.pivot) o.pivot = intent.pivot.slice(); }
  if (intent.twist) o.twist0 = intent.twist;
  return o;
}
