// The maths of keeping the bat out of the body (PlayerModel.keepBatOffBody), as plain functions: unit tested.
import { CONTACT_T } from './Animations.js';

/**
 * When the guards act, in clip time: in a stroke (a shot_ clip) the pad guard is off within GUARD_WINDOW.pads.off of
 * contact and full beyond off + ramp, the body guard the same with its own (closer) window; in any other clip both
 * are full. Inside the body's window the bat drawn is exactly BatSweep's: the contact window BatContact relies on.
 */
export const GUARD_WINDOW = { pads: { off: 0.05, ramp: 0.1 }, body: { off: 0.012, ramp: 0.03 } };

/**
 * The guards' weights [pads, body] (0..1) for clip `clip` at clip time ct (PlayerModel.apply). hold (optional, the
 * contact-window hold: { clip, ct }): the bat must also be unguarded round that moment of that clip, the same windows
 * about it (both weights are the smaller of the two). out: a 2-array filled in and returned.
 */
export function guardWeights(clip, ct, out = [0, 0], hold = null) {
  const shot = clip && clip.startsWith('shot_'), P = GUARD_WINDOW.pads, B = GUARD_WINDOW.body;
  const o = Math.abs((ct ?? 1) - CONTACT_T);
  out[0] = shot ? Math.min(1, Math.max(0, (o - P.off) / P.ramp)) : 1;
  out[1] = shot ? Math.min(1, Math.max(0, (o - B.off) / B.ramp)) : 1;
  if (hold && hold.clip === clip && ct != null) {
    const h = Math.abs(ct - hold.ct);
    out[0] = Math.min(out[0], Math.max(0, (h - P.off) / P.ramp));
    out[1] = Math.min(out[1], Math.max(0, (h - B.off) / B.ramp));
  }
  return out;
}

/**
 * How far a point is inside an ellipse (half-axes Rx, Rz) at offset (ox, oz) from its centre, and the way out
 * (unit, in the ellipse's axes). Outside: depth 0. Depth is the first-order distance to the edge along the gradient
 * (exact on a circle). out = { depth, nx, nz } is filled in and returned.
 */
export function ellipseDepth(ox, oz, Rx, Rz, out = { depth: 0, nx: 0, nz: 1 }) {
  const f = Math.hypot(ox / Rx, oz / Rz);
  out.depth = 0; out.nx = 0; out.nz = 1;
  if (f >= 1) return out;
  const gx = ox / (Rx * Rx), gz = oz / (Rz * Rz), gl = Math.hypot(gx, gz);
  if (gl < 1e-9) { out.depth = Math.min(Rx, Rz); return out; }   // on the centre line: straight out the front
  out.depth = (1 - f) * f / gl;
  out.nx = gx / gl; out.nz = gz / gl;
  return out;
}

/**
 * The turn (rad) about the grip that moves a point of the blade out by `depth` along the way out, where rn is
 * |r x n| (r: from the grip to the point, n: the unit way out); a touch more than needed so it ends clear. 0 when
 * the way out is along the bat (turning can't help), at most `max` per step.
 */
export function clearTurn(depth, rn, max = 0.5, minArm = 0.04) {
  if (!(depth > 0) || rn < minArm) return 0;
  return Math.min(max, (depth * 1.05 + 0.004) / rn);
}
