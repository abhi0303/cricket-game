// The ball off the bat (P3B, the physical launch's impact), headless: a rigid bat, free at the moment of impact,
// struck by a rigid ball, an impulse along the contact normal with a coefficient of restitution, no friction (no spin:
// the tangential velocity is kept). The bat's velocity is the drawn swing's own at the contact point at the exact
// contact time (BatContact's result), never a rendered frame's difference.
//
// The bat is free over the impact because the impact lasts about a millisecond, too short for the hands to act on it
// (the standard assumption for bat impacts). Its effective mass at the contact point (what the ball feels) then comes
// from its mass and inertia: 1/M = 1/m_bat + (r x n) . I^-1 (r x n), r from its centre of mass to the contact point,
// n the normal, I its inertia about the centre of mass, in the bat's own axes.
//
// The numbers: a 1.20 kg bat, its centre of mass 0.332 m from the toe and 0.0505 kg m^2 about it across the blade (a
// measured bat: Sheffield Hallam's "Flare", 1.202 kg, 0.332 m, 0.0505 kg m^2); about its long axis about a fortieth of
// that (the blade's width and depth); the ball 0.16 kg. The coefficient of restitution falls with the approach speed
// (a cricket ball's is about 0.58 at low speed); assumed here 0.60 - 0.0035 per m/s of normal approach speed, within
// 0.40..0.60 (0.48 at 34 m/s). A launch faster than 45 m/s is refused as extreme: the fastest measured in range
// hitting is 39.5 m/s (Loughborough), and faster ones here come from the clips' bat speed late in a stroke.
import { PHYSICS } from './PhysicsConfig.js';
import { BAT_LEN } from './BatGeometry.js';

/** The bat as a rigid body (SI units), in bat space: y from the toe to the handle, x across, z the face. */
export const BAT_BODY = { mass: 1.2, comFromToe: 0.332, inertia: { x: 0.0505, y: 0.0012, z: 0.0505 } };
export const BALL_MASS = PHYSICS.ballMass;
/** Restitution against the normal approach speed (m/s). */
export const RESTITUTION = { e0: 0.60, slope: 0.0035, min: 0.40, max: 0.60 };
/** The launch is refused past this speed (m/s), or below this normal approach speed (m/s: not an impact). */
export const IMPACT_LIMITS = { maxSpeed: 45, minApproach: 1 };

/** The coefficient of restitution at a normal approach speed |vn| (m/s). */
export function restitution(vn) {
  const R = RESTITUTION;
  return Math.min(R.max, Math.max(R.min, R.e0 - R.slope * Math.abs(vn)));
}

/**
 * The bat's effective mass (kg) for an impulse along nLocal (bat space, unit) at bat-space point local (bat units,
 * the handle top at the origin), the bat drawn at scale `scale` (its points that much further from the centre of mass).
 */
export function effectiveMass(local, nLocal, scale = 1) {
  const B = BAT_BODY, s = scale || 1;
  const rx = local[0] * s, ry = (local[1] + (BAT_LEN - B.comFromToe)) * s, rz = local[2] * s;
  const nx = nLocal[0], ny = nLocal[1], nz = nLocal[2];
  const cx = ry * nz - rz * ny, cy = rz * nx - rx * nz, cz = rx * ny - ry * nx;   // r x n
  return 1 / (1 / B.mass + cx * cx / B.inertia.x + cy * cy / B.inertia.y + cz * cz / B.inertia.z);
}

/** A result to reuse (no allocation per impact). */
export function newImpact() {
  return { ok: false, why: null, v: [0, 0, 0], speed: 0, e: 0, mEff: 0, J: 0, vn: 0, separation: 0 };
}

/**
 * The ball's velocity off the bat for BatContact result R (delivery frame: R.ballV, R.batV at the contact time, R.n
 * the bat's outward normal there, R.local / R.nLocal the contact point and normal in bat space); scale, the drawn
 * bat's. out.ok false (out.why) when it is not an impact this can launch: not approaching, not finite, too fast.
 * out.separation: how fast the ball leaves the drawn bat along the normal afterwards (m/s; the drawn bat keeps its
 * swing, it does not recoil).
 */
export function batImpact(R, scale = 1, out = newImpact()) {
  out.ok = false; out.why = null;
  const n = R.n, vb = R.ballV, vp = R.batV;
  const vn = (vb[0] - vp[0]) * n[0] + (vb[1] - vp[1]) * n[1] + (vb[2] - vp[2]) * n[2];
  out.vn = vn;
  if (!Number.isFinite(vn)) { out.why = 'not finite'; return out; }
  if (vn > -IMPACT_LIMITS.minApproach) { out.why = 'not approaching'; return out; }
  const e = restitution(vn), mEff = effectiveMass(R.local, R.nLocal, scale), m = BALL_MASS;
  const J = -(1 + e) * vn / (1 / m + 1 / mEff);   // the impulse on the ball, along n (N s)
  for (let i = 0; i < 3; i++) out.v[i] = vb[i] + (J / m) * n[i];
  out.e = e; out.mEff = mEff; out.J = J;
  out.speed = Math.sqrt(out.v[0] * out.v[0] + out.v[1] * out.v[1] + out.v[2] * out.v[2]);
  out.separation = (out.v[0] - vp[0]) * n[0] + (out.v[1] - vp[1]) * n[1] + (out.v[2] - vp[2]) * n[2];
  if (!Number.isFinite(out.speed) || !Number.isFinite(mEff)) { out.why = 'not finite'; return out; }
  if (out.speed > IMPACT_LIMITS.maxSpeed) { out.why = 'too fast'; return out; }
  out.ok = true;
  return out;
}

/** A velocity (delivery frame) as the legacy launch's { speed, dir, elev } (BallPhysics.launchVelocity's convention). */
export function launchAngles(v) {
  const speed = Math.hypot(v[0], v[1], v[2]);
  if (!(speed > 0)) return { speed, dir: 0, elev: 0 };
  return { speed, dir: Math.atan2(v[0], -v[2]) * 180 / Math.PI, elev: Math.asin(Math.max(-1, Math.min(1, v[1] / speed))) * 180 / Math.PI };
}
