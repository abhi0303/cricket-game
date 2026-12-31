// The maths of keeping the bat out of the body (PlayerModel.keepBatOffBody), as plain functions: unit tested.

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
