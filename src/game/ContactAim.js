// Where the swing is aimed for the sim's outcome, headless (no three.js), and how a BatContact result compares with
// that outcome (P3A, the contact calibration).
//
// The legacy aim (MatchView.aimStrikerShot, unchanged and still what legacy and shadow draw) puts the ball's centre
// 5 cm in front of the bat's axis at the middle of the bat, and moves the bat by fixed root-space offsets for an edge
// (batOffset). Both were set for the built-in bat, whose face bulges 1.2 cm in front of its axis: the ball's surface
// then sits 2 mm off it. The 3D model's face is 1.1 cm BEHIND its axis at the middle (BatGeometry.MODEL_BAT), so the
// ball's surface sits 2.5 cm off the drawn face at the moment the sim has the ball hit, and the bat only meets it a
// few ms later, wherever the swing has carried it by then (or not at all). And a root-space edge offset is only across
// the face while the face looks down the pitch: for a cut or a pull it moves the bat along the face's own direction.
//
// The calibrated aim (sync mode) puts the ball's centre where it touches the bat as the outcome says, in the bat's own
// frame, from the collision shape of the bat that is drawn (BatHulls): a radius out from the face at the middle of
// the bat for a clean hit; a radius out from the edge, square to a chosen direction, for each kind of edge. The miss
// keeps the legacy clearance (the whole blade well clear of the ball's path either side of contact).
import { BatShape, BALL_RADIUS, ZONES } from './BatContact.js';
import { batOffset, batAcross } from './SwingAim.js';
import { BAT_LEN, SWEET } from './BatGeometry.js';
import { CONTACT_T } from '../scene/Animations.js';

/**
 * Each kind of edge: the part of the edge it is met on (degrees in the bat's x-z plane: 0 the inside edge, 90 the
 * face, 180 the outside edge) and how square the ball meets it (degrees off the surface: under THIN_DEG is a thin
 * edge). With the ball's velocity relative to the bat known, the contact goes where on that part of the edge the ball
 * meets it nearest that angle; without it, at `deg`. Thick edges and the leading edge meet the ball on the corner of
 * the edge and the face, squarely; a thin outside edge glances off it; a top edge (pull, hook, sweep: a bat going
 * under the ball) is on whichever edge faces up.
 */
export const EDGE_AIM = {
  inside: { range: [5, 80], impact: 50, deg: 40 },
  'outside-thick': { range: [100, 175], impact: 50, deg: 140 },
  leading: { range: [100, 175], impact: 50, deg: 140 },
  'outside-thin': { range: [100, 260], impact: 12, deg: 172 },
  top: { up: { range: [-75, 80], impact: 35, deg: 20 }, down: { range: [100, 255], impact: 35, deg: 160 } },
};

const SHAPES = new Map();
const shapeOf = name => { if (!SHAPES.has(name)) SHAPES.set(name, new BatShape(name)); return SHAPES.get(name); };

/**
 * The calibrated aim's target for an outcome: (along, y, face) => [x, z], the ball's centre in the bat's frame (root
 * units) for the swing to meet; for aimShot / BatSweep.solveAim. null for a miss (the legacy clearance) or a leave.
 * shape: 'model' or 'builtin' (the bat drawn); scale: the player's whole scale (the ball's radius in root units is
 * BALL_RADIUS / scale); u: the ball's velocity relative to the bat at contact (root space, any length), which a thin
 * edge's contact is placed by it (EDGE_AIM: how square the ball meets the edge; without u, a fixed direction).
 */
export function aimTarget(outcome, shape = 'model', scale = 1, u = null) {
  if (!outcome || outcome.result === 'miss' || outcome.result === 'leave') return null;
  const S = shapeOf(shape), r = BALL_RADIUS / scale, K = S.K;
  if (outcome.result !== 'edge') return along => [0, S.support(-along, K / 4) + r];
  return (along, y, z) => {
    let E = EDGE_AIM[outcome.edgeType] ?? EDGE_AIM['outside-thick'];
    if (outcome.edgeType === 'top') E = batAcross(y, z)[1] >= 0 ? E.up : E.down;
    // only where the bat is edge (the outer EDGE_ACROSS of each half of the blade: a bulging face, as the built-in
    // bat's, turns its corner well inside that)
    const w = S.halfWidth(-along), onEdge = deg => { const [px] = S.supportPoint(-along, deg); return px >= 0 ? px >= EDGE_ACROSS * w.plus : -px >= EDGE_ACROSS * w.minus; };
    const deg = (u && edgeDirection(E, u, y, z, onEdge)) ?? edgeDirection(E, null, y, z, onEdge) ?? E.deg;
    const [px, pz] = S.supportPoint(-along, deg), a = deg * Math.PI / 180;
    return [px + r * Math.cos(a), pz + r * Math.sin(a)];
  };
}
/** An edge's contact is kept to the outer part of each half of the blade (ZONES.edgeFrac is 0.75). */
const EDGE_ACROSS = 0.82;

/**
 * Where on its part of the edge (degrees, bat x-z plane) a ball coming at u (root space; y and z the bat's axes)
 * meets it nearest E.impact degrees off the surface, among the directions ok() allows; null if it would meet none of
 * them (moving away from all of it). Without u: the allowed direction nearest E.deg.
 */
function edgeDirection(E, u, y, z, ok = () => true) {
  let best = null, bestErr = Infinity, ux = 0, uz = 0;
  if (u) {
    const x = batAcross(y, z), n = Math.hypot(u[0], u[1], u[2]) || 1;
    ux = (u[0] * x[0] + u[1] * x[1] + u[2] * x[2]) / n; uz = (u[0] * z[0] + u[1] * z[1] + u[2] * z[2]) / n;
  }
  const want = Math.sin(E.impact * Math.PI / 180);
  for (let deg = E.range[0]; deg <= E.range[1] + 1e-9; deg += 1) {
    if (!ok(deg)) continue;
    let err;
    if (u) {
      const a = deg * Math.PI / 180, s = -(ux * Math.cos(a) + uz * Math.sin(a));   // sine of the angle off the surface
      if (s <= 0.02) continue;                                                     // going away from it, or along it
      err = Math.abs(s - want);
    } else err = Math.abs(deg - E.deg);
    if (err < bestErr) { bestErr = err; best = deg; }
  }
  return best;
}

/** The calibrated aim's limits: where on the blade a ball may be met (m from the handle top: the face, not the
 * splice or the toe), how square a clean hit must be met (degrees off the face's surface) before the face is turned
 * to it, and how far it may be turned; a thin edge's angle; the passes. */
export const CALIBRATED = { along: [0.36, 0.78], squareDeg: 30, twistMax: 60 * Math.PI / 180, passes: 6, rounds: 4, viewPasses: 8 };

/**
 * The calibrated aim for a shot, headless: the target for the outcome (aimTarget) and, from the swing itself,
 * - where on the blade the ball is met: a low ball (a yorker) further down the blade and a high one further up, when
 *   the middle cannot get there (the hands' reach and the grass stop it), within CALIBRATED.along;
 * - the face turned about the bat's axis (twist) when a clean hit would otherwise meet the face less square than
 *   CALIBRATED.squareDeg, or with the face going away from the ball (the cut's swing at contact), up to twistMax;
 * - a thin edge met glancing, from the ball's velocity relative to the bat.
 * Returns { local, along, twist, aim, residual, u } (aim: BatSweep's, without a block's foot fix), or null for a miss
 * or a leave (the legacy aim). sweep: a BatSweep with the shot set (aim null).
 * P3D-D1, a physical launch's contact intent (ContactIntent.aimParams; the defaults are P3C's aim): ct and at, the clip
 * time and the aim's clock at contact when the ball is met off the contact key; yaw and pivot, the swing turned
 * (BatSweep.solveAim); twist0, the face's turn the correction starts from.
 */
export function planAim({ sweep, shot, outcome, path, tRelease, tContact, shape = 'model', ct = CONTACT_T, at = ct, yaw = 0, pivot = null, twist0 = 0 }) {
  if (shot.clip === 'shot_leave' || !outcome || outcome.result === 'miss') return null;
  const ballAt = t => toRoot(path.at(Math.max(0, t - tRelease)).p, shot);
  const ball = ballAt(tContact), C = CALIBRATED, clean = outcome.result !== 'edge';
  const vb = path.at(Math.max(0, tContact - tRelease)).v, c = Math.cos(shot.yaw), sn = Math.sin(shot.yaw);
  const vBall = [vb.x * c - vb.z * sn, vb.y, vb.x * sn + vb.z * c];   // the ball's velocity in root space (directions)
  const f = { H: [0, 0, 0], T: [0, 0, 0], x: [0, 0, 0], y: [0, 0, 0], z: [0, 0, 0], sweet: [0, 0, 0] };
  const fa = { ...f, H: [0, 0, 0], T: [0, 0, 0], x: [0, 0, 0], y: [0, 0, 0], z: [0, 0, 0] }, fb = { ...fa, H: [0, 0, 0], T: [0, 0, 0], x: [0, 0, 0], y: [0, 0, 0], z: [0, 0, 0] };
  let along = null, twist = twist0, u = null, aim = null, local = null;
  for (let round = 0; round < C.rounds; round++) {
    local = aimTarget(outcome, shape, shot.scale, u);
    aim = sweep.solveAim(shot.clip, ball, { local, passes: C.passes, along, twist, measure: true, ct, at, yaw, pivot });
    if (!aim) return null;
    // the ball's velocity relative to the bat's point at its centre, at contact (root space)
    const keep = sweep.shot;
    sweep.setShot({ ...shot, aim });
    sweep.batAt(shot.clip, ct, f, aim, null, at);
    const [lx, lz] = local(aim.along, f.y, f.z), h = 1e-4 * (shot.rate || 1);
    const A = sweep.rootAt(tContact - 1e-4, fa, aim), B = sweep.rootAt(tContact + 1e-4, fb, aim);
    sweep.setShot(keep);
    if (A && B) {
      const P = F => [0, 1, 2].map(i => F.H[i] - F.y[i] * aim.along + F.x[i] * lx + F.z[i] * lz);
      const pa = P(fa), pb = P(fb), s = shot.scale || 1;
      u = [0, 1, 2].map(i => vBall[i] / s - (pb[i] - pa[i]) / 2e-4);
    }
    let changed = false;
    // meet the ball where the bat can get to it: along the blade by what is left along the bat's axis
    const res = aim.residual, rl = Math.hypot(res[0], res[1], res[2]);
    if (rl > 0.002) {
      const next = Math.min(C.along[1], Math.max(C.along[0], aim.along - (res[0] * f.y[0] + res[1] * f.y[1] + res[2] * f.y[2])));
      if (Math.abs(next - aim.along) > 1e-4) { along = next; changed = true; }
    }
    // a clean hit: the face turned to the ball if it would be met too glancing (or going away from it)
    if (clean && u) {
      const x = batAcross(f.y, f.z), n = Math.hypot(u[0], u[1], u[2]) || 1;
      const ux = (u[0] * x[0] + u[1] * x[1] + u[2] * x[2]) / n, uz = (u[0] * f.z[0] + u[1] * f.z[1] + u[2] * f.z[2]) / n;
      const want = -Math.sin(C.squareDeg * Math.PI / 180);
      if (uz > want) {   // less square than wanted
        const rho = Math.hypot(ux, uz), psi = Math.atan2(ux, uz);
        // turning the face by p: uz' = uz cos p + ux sin p = rho cos(p - psi); the smallest turn that reaches want
        let add;
        if (rho <= Math.abs(want)) add = Math.atan2(-ux, -uz);   // cannot: as square as it goes
        else { const w = Math.acos(want / rho), a1 = psi + w, a2 = psi - w; add = Math.abs(wrap(a1)) < Math.abs(wrap(a2)) ? wrap(a1) : wrap(a2); }
        const next = Math.max(-C.twistMax, Math.min(C.twistMax, twist + add));
        if (Math.abs(next - twist) > 1e-3) { twist = next; changed = true; }
      }
    }
    if (!changed && round > 0) break;
  }
  return { local, along: aim.along, twist, aim, residual: aim.residual, u };
}
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

/** The ball's centre in the root space of a shot (delivery-frame point p; shot { x, z, yaw, scale }), into out. */
export function toRoot(p, shot, out = [0, 0, 0]) {
  const c = Math.cos(shot.yaw), s = Math.sin(shot.yaw), dx = p.x - shot.x, dz = p.z - shot.z;
  out[0] = (dx * c - dz * s) / shot.scale; out[1] = p.y / shot.scale; out[2] = (dx * s + dz * c) / shot.scale;
  return out;
}

/**
 * The legacy miss: aimed just inside and over the line of the ball (beaten) or on the swing's own line (out of reach),
 * then pushed away from the ball until the blade (shoulder to toe) is 18 cm clear of its path at 13 clip times either
 * side of contact. MatchView.aimStrikerShot without its guards (it measures the blade drawn, which the pad guard can
 * move a little away from contact). sweep: a BatSweep with the shot set (aim null); ballAt(t) the ball (root space)
 * at sim time t.
 */
function missAim(sweep, clip, outcome, ball, k, rate, tContact, ballAt) {
  const f = sweep._missF || (sweep._missF = { H: [0, 0, 0], T: [0, 0, 0], x: [0, 0, 0], y: [0, 0, 0], z: [0, 0, 0], sweet: [0, 0, 0] });
  const n = sweep.batAt(clip, CONTACT_T, f, null);
  const nat = n ? [f.H[0] - f.y[0] * SWEET, f.H[1] - f.y[1] * SWEET, f.H[2] - f.y[2] * SWEET] : null;
  const off = batOffset(outcome);
  const target = outcome.reason === 'Out of reach' && nat ? nat.slice() : [ball[0] + off[0] * k, ball[1] + off[1] * k, ball[2] + off[2] * k];
  let aim = sweep.solveAim(clip, target);
  const clear = 0.18 * k;
  const closest = () => {
    let worst = null;
    for (let dc = -0.09; dc <= 0.0901; dc += 0.015) {
      const b = sweep.batAt(clip, CONTACT_T + dc, f, aim);
      if (!b) break;
      const p = ballAt(tContact + dc / rate);
      const top = [f.H[0] - f.y[0] * 0.3, f.H[1] - f.y[1] * 0.3, f.H[2] - f.y[2] * 0.3];
      const seg = [-f.y[0] * (BAT_LEN - 0.3), -f.y[1] * (BAT_LEN - 0.3), -f.y[2] * (BAT_LEN - 0.3)];
      const l2 = seg[0] ** 2 + seg[1] ** 2 + seg[2] ** 2;
      const u = Math.max(0, Math.min(1, ((p[0] - top[0]) * seg[0] + (p[1] - top[1]) * seg[1] + (p[2] - top[2]) * seg[2]) / l2));
      const near = [top[0] + seg[0] * u, top[1] + seg[1] * u, top[2] + seg[2] * u];
      const dist = Math.hypot(near[0] - p[0], near[1] - p[1], near[2] - p[2]);
      if (dist < clear && (!worst || dist < worst.d)) worst = { d: dist, dir: dist > 1e-4 ? [(near[0] - p[0]) / dist, (near[1] - p[1]) / dist, (near[2] - p[2]) / dist] : [0, 1, 0] };
    }
    return worst;
  };
  let restarted = false;
  for (let it = 0; it < 8; it++) {
    const w = closest();
    if (!w) break;
    const d = aim?.d;
    if (d && Math.hypot(d[0], d[1], d[2]) > 0.94 && nat && !restarted) { restarted = true; target.splice(0, 3, ...nat); }
    else for (let i = 0; i < 3; i++) target[i] += w.dir[i] * (clear - w.d + 0.01 * k);
    aim = sweep.solveAim(clip, target);
  }
  return aim;
}

/**
 * The aim a swing is drawn with, headless: 'legacy' (MatchView.aimStrikerShot as legacy and shadow draw it) or
 * 'calibrated' (sync mode). sweep: a BatSweep with the shot set; shot: its spec (x, z, yaw, scale, clip, rate);
 * outcome: the sim's (shotStart); path / tRelease: the delivery; tContact: the sim's contact; shape: the bat drawn.
 * Null for a leave. (The view's own aimShot also moves a defensive block's dodging foot clear of its pad: footFix,
 * not reproduced here.)
 */
export function swingAim(kind, { sweep, shot, outcome, path, tRelease, tContact, shape = 'model', passes = 3, measure = false }) {
  if (shot.clip === 'shot_leave') return null;
  const ballAt = t => toRoot(path.at(Math.max(0, t - tRelease)).p, shot);
  const ball = ballAt(tContact), k = 1 / (shot.scale || 1);
  if (outcome?.result === 'miss') return missAim(sweep, shot.clip, outcome, ball, k, shot.rate, tContact, ballAt);
  if (kind === 'calibrated') {
    const plan = planAim({ sweep, shot, outcome, path, tRelease, tContact, shape });
    // as the view draws it: aimShot again with the plan's target, height and twist (its own passes)
    const aim = sweep.solveAim(shot.clip, ball, { local: plan.local, along: plan.along, twist: plan.twist, passes: CALIBRATED.viewPasses, measure });
    if (aim) aim.plan = { along: plan.along, twist: plan.twist };
    return aim;
  }
  const off = batOffset(outcome);
  if (off) for (let i = 0; i < 3; i++) ball[i] += off[i] * k;
  return sweep.solveAim(shot.clip, ball, { passes, measure });
}

// ------------------------------------------------------------------ the outcome against the contact
/**
 * What a legacy outcome means for where the ball meets the bat: 'middle' (clean), 'edge-in' (inside edge), 'thick-out'
 * (thick outside edge), 'thin-out' (thin outside edge), 'edge-out' (leading edge: either outside edge), 'top' (top
 * edge) or 'none' (a miss, a leave).
 */
export function expectedContact(legacy) {
  const r = legacy?.result;
  if (r === 'clean') return 'middle';
  if (r !== 'edge') return 'none';
  switch (legacy.edgeType) {
    case 'inside': return 'edge-in';
    case 'outside-thin': return 'thin-out';
    case 'outside-thick': return 'thick-out';
    case 'top': return 'top';
    default: return 'edge-out';   // the leading edge
  }
}

/**
 * Does a contact (BatContact result or a shadow record: hit, zone, edgeSide, upSide) match the legacy outcome?
 * middle: the middle or the face of the blade; edge-in / edge-out: a thick or thin edge on that side; thick-out /
 * thin-out: that outside edge; top: an edge on the side facing up; none: no bat (a pad, or nothing).
 */
export function contactMatches(legacy, rec) {
  const want = expectedContact(legacy), hit = !!rec?.hit, z = rec?.zone, side = rec?.edgeSide;
  const edge = z === 'thickEdge' || z === 'thinEdge';
  switch (want) {
    case 'none': return !hit;
    case 'middle': return hit && (z === 'middle' || z === 'face');
    case 'edge-in': return hit && edge && side === 'inside';
    case 'edge-out': return hit && edge && side === 'outside';
    case 'thin-out': return hit && z === 'thinEdge' && side === 'outside';
    case 'thick-out': return hit && z === 'thickEdge' && side === 'outside';
    case 'top': return hit && edge && side === rec.upSide;
    default: return false;
  }
}

/** A contact's class for tables: 'none', or the zone (with the edge's side). */
export function contactLabel(rec) {
  if (!rec?.hit) return 'none';
  return rec.edgeSide ? `${rec.zone}/${rec.edgeSide}` : rec.zone;
}

export { ZONES };
