// P3D, the contact intent (no three.js): how the physical launch's swing is to meet the ball, fixed before the swing
// is planned, so that everything after it stays physical (the swing re-timed and aimed to it, BatContact finding the
// contact on the swing as drawn, BatImpact giving the launch). Nothing here steers the ball after the impact.
//
// P3D-D1 added the fields and the plumbing; P3D-D2 gives `speed` its meaning at contact (nominalSpeedIntent, every hit
// at its stroke's own speed); P3D-D3 adds `turn`, the stick's direction (gameIntent: the game's physical mode's intent,
// PhysicalLaunch.GAME_INTENT, is D2's speed and the stick's turn). A launcher without an intent, or with one that asks
// for nothing, plays P3C's swing, bit for bit; one asking for no turn plays D2's. The fields (all optional; absent or
// zero is P3C's behaviour):
// - phase (s of sim time): where in the swing the ball is met. The stroke's contact key is reached `phase` before the
//   sim's contact (> 0: the bat is past its key when it meets the ball, as when played early; < 0: not yet at it, as
//   when played late). Only for re-timed swings (SwingTiming.planTiming); the sim's contact time is unchanged.
// - speed (m/s, at the player's size; P3D-D2): the speed of the bat's middle (BatGeometry.SWEET down the blade, the
//   point the re-timing follows) at the moment of contact, on the swing as drawn: aimed, as BatContact searches it.
//   The re-timing is planned for it, the aim planned, the aimed middle's speed there measured (a1), and the swing
//   re-timed once for speed x speed / a1 (PhysicalLaunch.plan): at contact the aim's fade is at its peak, so what the
//   aim does to the bat's speed there moves with clip time and scales with the re-timing's rate, a share of the speed
//   the rescale takes out (where it is not a share, as for a few cuts and flicks, the swing nearer the speed asked is
//   kept). Reached: within 1 % (PhysicalLaunch.SPEED_FIT.tol). Not reached when the swing cannot be that slow in the
//   time left (P3C's late swing: faster than asked), the rescale passes INTENT_LIMITS.speed, or the residual stays
//   (decision.speed says which). Null: P3C's swing (the un-aimed
//   middle at the contact key at the stroke's own speed, RETIME.speedPerPower x the shot's power; the aim then changes
//   it at contact: early hits slower, late ones faster).
// - yaw (rad): the swing turned about a vertical axis (SwingAim.yawBat: + towards the off side, +z), its velocity with
//   it, faded in and out with the aim; pivot: that axis, [x, z] in the player's root space (null: the root's origin,
//   the batter's stance, fixed through the shot).
// - twist (rad): the face turned about the bat's axis, where the calibrated aim's own face correction starts from
//   (ContactAim.planAim's twist0).
// - turn (degrees, as launch directions are; P3D-D3): the launch direction asked relative to the one the swing gives
//   unturned (+ towards the off side). The shot is planned unturned first; at the contact that swing makes, the yaw
//   whose impact (BatImpact.batImpact) launches the ball `turn` further round is solved (StickAim.solveStickYaw), and
//   the shot planned again with it (yaw, pivot the batter's hips at the contact key). A clean hit's only: PhysicalLaunch
//   .plan. Not with a yaw of its own (the turn is a yaw).
import { retimedClipTime, retimedAimTime } from '../scene/Motion.js';
import { RETIME } from './SwingTiming.js';
import { SHOTS } from './ShotModel.js';

/** The most an intent may ask: phase (s), yaw and twist (rad), the speed's range (m/s), the turn (degrees, either way round). */
export const INTENT_LIMITS = { phase: 0.05, yaw: Math.PI / 3, twist: Math.PI / 3, speed: [1, 45], turn: 180 };

const finite = (x, name) => {
  if (typeof x !== 'number' || !Number.isFinite(x)) throw new TypeError(`contact intent: ${name} must be a finite number`);
  return x;
};
const within = (x, lim, name) => {
  if (Math.abs(finite(x, name)) > lim) throw new RangeError(`contact intent: |${name}| ${x} beyond ${lim}`);
  return x;
};

/**
 * An intent checked and in its own object: { phase, speed, yaw, pivot, twist }, and turn only when it asks for one (so
 * an intent with no turn is D2's, key for key), or null when there is none or it asks for nothing (so a launcher with
 * no intent and one with an empty intent decide the same, bit for bit). Throws on a value that is not a finite number
 * or is beyond INTENT_LIMITS, and on a turn asked with a yaw.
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
  const turn = within(i.turn ?? 0, INTENT_LIMITS.turn, 'turn');
  if (turn && yaw) throw new RangeError('contact intent: a turn is a yaw of its own; not both');
  if (!phase && speed == null && !yaw && !twist && !turn) return null;
  const out = { phase, speed, yaw, pivot: yaw ? pivot : null, twist };
  if (turn) out.turn = turn;
  return out;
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

const STROKES = new Set(Object.values(RETIME.clips));
/**
 * A shot's own contact speed (m/s at the player's size): RETIME.speedPerPower x its power (ShotModel.SHOTS), the speed
 * P3C's re-timing plans for its stroke; null for a shot whose stroke is not re-timed (a block, the leave).
 */
export function nominalSpeed(shotId) { return STROKES.has(shotId) ? RETIME.speedPerPower * SHOTS[shotId].power : null; }

/**
 * P3D-D2: a hit (clean or edged) met at its stroke's own speed (nominalSpeed) on the swing as drawn, so the aim no
 * longer makes early hits slower and late ones faster. Nothing else: no phase, turn or twist. Null for a miss, a
 * leave, a block (not re-timed) or no shot.
 */
export function nominalSpeedIntent(sim) {
  const sh = sim?.shot, r = sh?.outcome?.result;
  if (r !== 'clean' && r !== 'edge') return null;
  const speed = nominalSpeed(sh.shotId);
  return speed == null ? null : { speed };
}

/**
 * P3D-D3, the stick's turn for a shot (degrees): its direction (sim.shot.dirDeg, as the sim already has it: the
 * stick's lean and the aim assist, a centred stick's gap from pickGap, the AI's pickGap) less the shot's own
 * (ShotModel.SHOTS[shot].dir), wrapped to -180..180. Only a clean hit on a re-timed stroke has one (an edge keeps the
 * legacy launch; a block, a leave and a miss are not launched physically); null otherwise, or with no direction.
 * Reads the sim, draws nothing from its RNG.
 */
export function stickTurn(sim) {
  const sh = sim?.shot;
  if (sh?.outcome?.result !== 'clean' || nominalSpeed(sh.shotId) == null) return null;
  const dir = sh.dirDeg;
  if (typeof dir !== 'number' || !Number.isFinite(dir)) return null;
  const t = dir - SHOTS[sh.shotId].dir;
  return t >= -180 && t < 180 ? t : ((((t + 180) % 360) + 360) % 360) - 180;
}

/**
 * P3D-D3, the game's physical mode (PhysicalLaunch.GAME_INTENT): D2's (nominalSpeedIntent, every hit at its stroke's
 * own speed) and, for a clean hit, the stick's turn (stickTurn). With no turn (the stick at the shot's own direction,
 * an edge), D2's intent itself: the same object, so the same decision, bit for bit.
 */
export function gameIntent(sim) {
  const i = nominalSpeedIntent(sim);
  if (!i) return null;
  const turn = stickTurn(sim);
  return turn ? { ...i, turn } : i;
}
