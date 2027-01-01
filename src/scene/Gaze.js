// Where a batter's eyes are and how the head gets there: plain maths (no three.js), so it can be unit tested.
//
// The striker watches the ball from the bowler's hand, down the pitch and onto the bat. The direction of the eyes
// (yaw and pitch in the batter's root space) follows the ball through a critically damped spring: smooth, no
// overshoot, and the same path whatever the frame rate (the spring is solved exactly for each step, not integrated).
// PlayerModel.aimHead turns the neck and head (not the chest: the arms and the bat hang off it) within what a neck
// can do, keeping the head's roll from the clip.

const DEG = Math.PI / 180;

/**
 * How far the head can turn and tilt from where the chest faces (deg), the neck's share of the turn, and how fast
 * (deg/s) the head turns about the chest at most, chasing the ball (a quick head turn; no snap).
 */
export const HEAD_LIMITS = { yaw: 85, up: 40, down: 55, neck: 0.4, rate: 720 };

/** The striker's gaze: spring rate (1/s), how long the eyes stay on the contact point, how long they take to let go. */
export const GAZE = {
  omega: 15,           // spring rate: settles in about 0.3 s
  ease: 0.12,          // time constant (s) of the weight easing in and out
  holdDefend: 0.5,     // a block: head down over the ball while it drops dead
  holdShot: 0.22,      // a stroke: eyes on the point of contact through it
  holdTurn: 0.12,      // a cross-bat stroke the body turns hard through (pull, hook, sweep): shorter
  holdLeave: 0.08,     // a leave / no shot: the clip turns the head after the ball
  release: 0.35,       // then the clip's own head comes back over this long
};

/**
 * One exact step of a critically damped spring (x towards target at rate omega) over dt: frame-rate independent,
 * never overshoots a fixed target. s = { x, v } is changed in place and returned.
 */
export function springStep(s, target, omega, dt) {
  if (!(dt > 0)) return s;
  const e = Math.exp(-omega * dt), d = s.x - target, tmp = (s.v + omega * d) * dt;
  s.x = target + (d + tmp) * e;
  s.v = (s.v - omega * tmp) * e;
  return s;
}

/** Ease w towards target with time constant tau (frame-rate independent). */
export function easeTo(w, target, dt, tau) {
  if (!(dt > 0)) return w;
  return target + (w - target) * Math.exp(-dt / Math.max(1e-4, tau));
}

/**
 * Direction from eye to target as [yaw, pitch] (deg) in the space they are given in: yaw about +y from +z towards +x,
 * pitch positive looking down. `near` (deg) puts the yaw within half a turn of it (no jump across ±180).
 */
export function lookAngles(eye, target, near = 0, out = [0, 0]) {
  const dx = target[0] - eye[0], dy = target[1] - eye[1], dz = target[2] - eye[2];
  let yaw = Math.atan2(dx, dz) / DEG;
  yaw -= 360 * Math.round((yaw - near) / 360);
  out[0] = yaw;
  out[1] = Math.atan2(-dy, Math.hypot(dx, dz)) / DEG;
  return out;
}

/** Unit direction for [yaw, pitch] (deg), as lookAngles measures them. */
export function angleDir(yaw, pitch, out = [0, 0, 0]) {
  const cy = Math.cos(yaw * DEG), sy = Math.sin(yaw * DEG), cp = Math.cos(pitch * DEG), sp = Math.sin(pitch * DEG);
  out[0] = cp * sy; out[1] = -sp; out[2] = cp * cy;
  return out;
}

/** Keep a head direction (deg, relative to the chest) within what the neck allows. */
export function clampHead(yaw, pitch, lim = HEAD_LIMITS, out = [0, 0]) {
  out[0] = Math.max(-lim.yaw, Math.min(lim.yaw, yaw));
  out[1] = Math.max(-lim.up, Math.min(lim.down, pitch));
  return out;
}

const smooth01 = u => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));

/**
 * The target's yaw from where the chest faces (deg), kept continuous with last frame's (`prev`, null to start afresh):
 * a target swinging round behind the body (a pull: the chest turns hard away from the ball) goes on past ±180 on the
 * side it went round, so the head stays at that shoulder's limit, carried round by the chest, instead of flipping to
 * the other one. Only a target come nearly all the way round (past 180 + the limit) is taken the short way again.
 * Near straight up or down (pitch pT beyond POLE) a target crosses over the top, not round the back: its yaw is
 * taken as it is (headTarget keeps the clip's yaw there anyway).
 */
export const POLE = 63;
export function unwrapYaw(yT, prev, lim = HEAD_LIMITS, pT = 0) {
  if (prev == null || Math.abs(pT) > POLE) return yT;
  let y = yT - 360 * Math.round((yT - prev) / 360);
  if (Math.abs(y) > 180 + lim.yaw) y -= 360 * Math.sign(y);
  return y;
}

/**
 * Where the head turns for a target, in the chest's frame (deg): y0 the clip's own head yaw, yT, pT the target
 * (yT from unwrapYaw). The target, clamped to the neck's limits; nearly straight down the target's yaw means little
 * (a small wobble of the ball there would spin the head), so there the clip's yaw is kept. out = [yaw, pitch].
 */
export function headTarget(y0, yT, pT, lim = HEAD_LIMITS, out = [0, 0]) {
  const ky = smooth01((88 - Math.abs(pT)) / (88 - POLE));
  return clampHead(y0 + (yT - y0) * ky, pT, lim, out);
}

/**
 * Move a head direction cur = [yaw, pitch] (deg) towards target by at most maxDeg of turn (the angle between the two
 * directions, near enough: yaw counts for less looking up or down). out may be cur. Returns out.
 */
export function limitTurn(cur, target, maxDeg, out = [0, 0]) {
  const dy = target[0] - cur[0], dp = target[1] - cur[1];
  const cp = Math.cos(((cur[1] + target[1]) / 2) * DEG);
  const d = Math.hypot(dy * cp, dp);
  const k = d > maxDeg && d > 1e-9 ? maxDeg / d : 1;
  out[0] = cur[0] + dy * k; out[1] = cur[1] + dp * k;
  return out;
}

/**
 * When on the ball's path the striker's eyes are, and how much they lead the head (sim time). Before the ball
 * reaches the bat (tEnd: contact, or the ball passing the batter) the eyes are a little ahead of the ball, by the
 * spring's lag (2 / omega), so the head keeps up with it without snapping; they never get ahead of tEnd, so the head
 * settles on the point of contact and stays there (watching the ball onto the bat). After tEnd they hold that
 * point for `hold`, then the weight goes back to 0 over `release`. Returns { at, w } (at: path time, sim clock).
 */
export function strikerGazeAt(t, tEnd, hold, release = GAZE.release, omega = GAZE.omega, out = { at: 0, w: 0 }) {
  out.at = Math.min(t + 2 / omega, tEnd);
  const u = (t - tEnd - hold) / Math.max(1e-4, release);
  out.w = u <= 0 ? 1 : u >= 1 ? 0 : 1 - u * u * (3 - 2 * u);
  return out;
}

/** How long a shot clip keeps the eyes on the point of contact (a physical-mode stroke's as its legacy clip's). */
export function gazeHold(clip) {
  if (clip && clip.endsWith('Phys')) clip = clip.slice(0, -4);
  if (clip === 'shot_defend' || clip === 'shot_defendBack') return GAZE.holdDefend;
  if (!clip || clip === 'shot_leave') return GAZE.holdLeave;
  if (clip === 'shot_pull' || clip === 'shot_hook' || clip === 'shot_sweep') return GAZE.holdTurn;
  return GAZE.holdShot;
}

/**
 * The smoothed gaze of one player: feed it the target direction each frame (or null to let go) and read back
 * [yaw, pitch, weight]. State is plain numbers, so a replay can store the result in the pose.
 */
export class GazeSpring {
  constructor() { this.yaw = { x: 0, v: 0 }; this.pitch = { x: 0, v: 0 }; this.w = 0; this.live = false; }
  reset() { this.live = false; this.w = 0; this.yaw.v = this.pitch.v = 0; }
  /** angles: [yaw, pitch] (deg) or null; w: wanted weight 0..1. Returns this. */
  step(angles, w, dt, omega = GAZE.omega, tau = GAZE.ease) {
    if (angles) {
      if (!this.live || this.w < 1e-3) {          // starting to look: from the direction itself, at rest
        this.yaw.x = angles[0]; this.pitch.x = angles[1]; this.yaw.v = this.pitch.v = 0; this.live = true;
      } else {
        const ty = angles[0] - 360 * Math.round((angles[0] - this.yaw.x) / 360);
        springStep(this.yaw, ty, omega, dt);
        springStep(this.pitch, angles[1], omega, dt);
      }
    }
    this.w = easeTo(this.w, angles ? w : 0, dt, tau);
    if (!angles && this.w < 1e-3) this.reset();
    return this;
  }
}
