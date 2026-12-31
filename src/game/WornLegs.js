// The worn body's legs, headless (no three.js): RiggedBody.update's leg solve, so BatContact's pads sit on the shins
// the player is drawn with (P3A). The worn model is posed from our skeleton: each of its bones turned as ours with a
// fixed calibration (tq = ours * K), its hips on ours; then two-bone IK puts its foot on our foot, bending its knee
// towards our knee (RiggedBody.reach). Its legs are its own length, so its knees and shins are not ours: up to about
// 19 mm and a few degrees apart over a swing (P2 put the pads on our shins). The pads hang on its shin bones
// (RiggedBody.addPads). The numbers (Rig.js WORN_RIG[body].legs: K, its hip joints off its hips, each thigh's knee
// joint and own scale, each shin's foot joint) are measured from the model by scripts/verify/capturePads.mjs, which
// also checks this against the drawn legs (--check). A thigh's own scale is not quite uniform (the fielder's: z 1.00008),
// which shears the shin under it: the shin's length then depends on how it is turned in the thigh, and RiggedBody.reach
// measures it as it stands. Near a straight leg the knee is sensitive to that length (a 0.03 mm change moved it 0.25
// mm), so the solve keeps the shear.
//
// Root space throughout (the player's root, unscaled); our bones from BatSweep's BatRig after pose(): hipsP / hipsQ,
// shin[side].tq (hips * thigh), shin[side].q (hips * thigh * shin), shin[side].p (our knee), ankle[side] (our foot).

const qmul = (o, a, b) => {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3], bx = b[0], by = b[1], bz = b[2], bw = b[3];
  o[0] = ax * bw + aw * bx + ay * bz - az * by; o[1] = ay * bw + aw * by + az * bx - ax * bz;
  o[2] = az * bw + aw * bz + ax * by - ay * bx; o[3] = aw * bw - ax * bx - ay * by - az * bz;
  return o;
};
const qrot = (o, q, v) => {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3], vx = v[0], vy = v[1], vz = v[2];
  const tx = 2 * (qy * vz - qz * vy), ty = 2 * (qz * vx - qx * vz), tz = 2 * (qx * vy - qy * vx);
  o[0] = vx + qw * tx + qy * tz - qz * ty; o[1] = vy + qw * ty + qz * tx - qx * tz; o[2] = vz + qw * tz + qx * ty - qy * tx;
  return o;
};
// lengths as three.js takes them (Vector3.length, Quaternion.length: a plain square root; Math.hypot also allocates in V8)
const len3 = (x, y, z) => Math.sqrt(x * x + y * y + z * z);
const len4 = q => Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
const norm = (o, v) => { const l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]); o[0] = v[0] / l; o[1] = v[1] / l; o[2] = v[2] / l; return o; };
const dir = (o, a, b) => { o[0] = b[0] - a[0]; o[1] = b[1] - a[1]; o[2] = b[2] - a[2]; return norm(o, o); };   // a to b, unit
/** three.js Quaternion.setFromUnitVectors (the same steps, so the same rotation). */
const fromUnit = (o, a, b) => {
  let r = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + 1;
  if (r < Number.EPSILON) {
    r = 0;
    if (Math.abs(a[0]) > Math.abs(a[2])) { o[0] = -a[1]; o[1] = a[0]; o[2] = 0; o[3] = r; } else { o[0] = 0; o[1] = -a[2]; o[2] = a[1]; o[3] = r; }
  } else { o[0] = a[1] * b[2] - a[2] * b[1]; o[1] = a[2] * b[0] - a[0] * b[2]; o[2] = a[0] * b[1] - a[1] * b[0]; o[3] = r; }
  const l = len4(o);
  o[0] /= l; o[1] /= l; o[2] /= l; o[3] /= l;
  return o;
};

const conj = (o, q) => { o[0] = -q[0]; o[1] = -q[1]; o[2] = -q[2]; o[3] = q[3]; return o; };

// scratch (module level, named one by one: destructuring the arrays would make an iterator a call)
const v3 = () => [0, 0, 0], q4 = () => [0, 0, 0, 1];
const qh = q4(), qt = q4(), qs = q4(), r1 = q4(), r2 = q4(), q1 = q4(), qi = q4();
const A = v3(), B0 = v3(), ab = v3(), u = v3(), v = v3(), E = v3(), s1 = v3(), d = v3(), B1 = v3(), C1 = v3(), w = v3(), tmp = v3(), b = v3();

/**
 * The worn body's shin bone on one side, as RiggedBody.update leaves it: out.p its position (the worn knee) and out.q
 * its rotation, root space. legs: WORN_RIG[body].legs; rig: a posed BatRig; scale: the player's whole scale (the IK's
 * tolerances are in world units). No allocations.
 */
export function wornShin(legs, rig, side, out = { p: [0, 0, 0], q: [0, 0, 0, 1] }, scale = 1) {
  const K = legs.K, S = rig.shin[side];
  // its hip joint: our hips' place, its hips turned as ours (with K)
  qmul(qh, rig.hipsQ, K.hips);
  qrot(A, qh, legs.hip[side]);
  A[0] += rig.hipsP[0]; A[1] += rig.hipsP[1]; A[2] += rig.hipsP[2];
  // its thigh and shin turned as ours, before the IK: the knee and the foot they put
  qmul(qt, S.tq, side === 'L' ? K.thighL : K.thighR);
  qmul(qs, S.q, side === 'L' ? K.shinL : K.shinR);
  const th = legs.thigh[side], k0 = th.knee, sc = th.scale, l1 = len3(k0[0], k0[1], k0[2]);
  qrot(B0, qt, k0); B0[0] += A[0]; B0[1] += A[1]; B0[2] += A[2];
  // the shin's foot joint in the thigh's frame, sheared by the thigh's own scale: its length as reach measures it
  qrot(tmp, qs, legs.shin[side].foot);
  qrot(b, conj(qi, qt), tmp);
  b[0] *= sc[0]; b[1] *= sc[1]; b[2] *= sc[2];
  const l2 = len3(b[0], b[1], b[2]);
  // RiggedBody.reach: the foot onto ours (the ankle), the knee towards ours
  const t = rig.ankle[side], pole = S.p;
  const ta = len3(t[0] - A[0], t[1] - A[1], t[2] - A[2]);
  const D = Math.min(Math.max(ta, Math.abs(l1 - l2) + 1e-4 / scale), l1 + l2 - 1e-4 / scale);
  dir(u, A, t);
  v[0] = pole[0] - A[0]; v[1] = pole[1] - A[1]; v[2] = pole[2] - A[2];
  let k = v[0] * u[0] + v[1] * u[1] + v[2] * u[2];
  v[0] -= u[0] * k; v[1] -= u[1] * k; v[2] -= u[2] * k;
  if (v[0] * v[0] + v[1] * v[1] + v[2] * v[2] < 1e-10 / (scale * scale)) {
    v[0] = B0[0] - A[0]; v[1] = B0[1] - A[1]; v[2] = B0[2] - A[2];
    k = v[0] * u[0] + v[1] * u[1] + v[2] * u[2];
    v[0] -= u[0] * k; v[1] -= u[1] * k; v[2] -= u[2] * k;
  }
  norm(v, v);
  const along = (l1 * l1 - l2 * l2 + D * D) / (2 * D), h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  for (let i = 0; i < 3; i++) E[i] = A[i] + u[i] * along + v[i] * h;
  // the thigh swung so the knee lands there (the shin goes with it), then the shin so the foot lands on ours
  dir(s1, A, B0);
  dir(d, A, E);
  fromUnit(r1, s1, d);
  ab[0] = B0[0] - A[0]; ab[1] = B0[1] - A[1]; ab[2] = B0[2] - A[2];
  qrot(tmp, r1, ab);
  B1[0] = A[0] + tmp[0]; B1[1] = A[1] + tmp[1]; B1[2] = A[2] + tmp[2];
  qmul(q1, r1, qt);
  qrot(C1, q1, b); C1[0] += B1[0]; C1[1] += B1[1]; C1[2] += B1[2];
  dir(s1, B1, C1);
  dir(w, B1, t);
  fromUnit(r2, s1, w);
  qmul(q1, r1, qs);
  qmul(out.q, r2, q1);
  // (K's shin entries are off unit length by ~2e-7, as RiggedBody works them out from sheared matrices; the drawn shin's
  // final rotation is read back from its matrix, so it is unit)
  const l = len4(out.q);
  out.q[0] /= l; out.q[1] /= l; out.q[2] /= l; out.q[3] /= l;
  out.p[0] = B1[0]; out.p[1] = B1[1]; out.p[2] = B1[2];
  return out;
}
