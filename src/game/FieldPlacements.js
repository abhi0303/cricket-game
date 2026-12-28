// Field presets for a right-handed batter, in the delivery frame, and the fielding restrictions.
// Angle 0° = straight down the ground past the bowler, + = off side, ±180° = behind the keeper.
// (All batters are right-handed, so there's no mirrored field for a left-hander.)

import { PITCH } from './BallPhysics.js';

const ORIGIN_Z = 9.2;
const DEEP_R = 58.5;

function polar(angleDeg, dist) {
  const a = angleDeg * Math.PI / 180;
  return { x: dist * Math.sin(a), z: ORIGIN_Z - dist * Math.cos(a) };
}

/** Point at radius R from the ground centre along the ray from the striker at the given angle. */
function deep(angleDeg, R = DEEP_R) {
  const a = angleDeg * Math.PI / 180;
  const c = ORIGIN_Z * Math.cos(a);
  const d = c + Math.sqrt(c * c - (ORIGIN_Z * ORIGIN_Z - R * R));
  return polar(angleDeg, d);
}

const P = (name, angle, dist, close = false) => ({ name, angle, ...(dist === 'deep' ? deep(angle) : polar(angle, dist)), deep: dist === 'deep', close });

export const FIELD_PRESETS = {
  attacking: {
    label: 'Attacking',
    positions: [
      P('first slip', 167, 10.6, true), P('second slip', 158, 11.2, true), P('gully', 130, 12.5, true),
      P('point', 98, 22), P('cover', 60, 24), P('mid-off', 16, 26), P('mid-on', -16, 26),
      P('square leg', -96, 21), P('fine leg', -160, 'deep'),
    ],
  },
  balanced: {
    label: 'Balanced',
    positions: [
      P('first slip', 167, 10.6, true), P('point', 98, 23), P('cover', 58, 25), P('mid-off', 15, 27),
      P('mid-on', -15, 27), P('midwicket', -58, 25), P('square leg', -100, 22),
      P('third man', 158, 'deep'), P('fine leg', -158, 'deep'),
    ],
  },
  defensive: {
    label: 'Defensive',
    positions: [
      P('point', 100, 24), P('mid-off', 14, 27), P('mid-on', -14, 27),
      P('long-off', 16, 'deep'), P('long-on', -18, 'deep'), P('deep cover', 62, 'deep'),
      P('deep midwicket', -62, 'deep'), P('deep square leg', -100, 'deep'), P('third man', 150, 'deep'),
    ],
  },
  // more catchers on the off side for the ball leaving the bat: slips, gully, point and two covers
  offside: {
    label: 'Off-side attack',
    positions: [
      P('first slip', 167, 10.6, true), P('second slip', 158, 11.2, true), P('gully', 128, 12.5, true),
      P('point', 96, 21), P('cover point', 76, 23), P('cover', 56, 24), P('mid-off', 16, 26),
      P('mid-on', -16, 26), P('fine leg', -160, 'deep'),
    ],
  },
  // bowling at the pads or short: five on the leg side (two of them behind square), the boundary protected there
  legside: {
    label: 'Leg-side defence',
    positions: [
      P('point', 98, 22), P('cover', 58, 25), P('mid-off', 14, 27), P('third man', 150, 'deep'),
      P('mid-on', -14, 27), P('square leg', -82, 23), P('deep midwicket', -50, 'deep'),
      P('deep square leg', -100, 'deep'), P('fine leg', -158, 'deep'),
    ],
  },
  spin: {
    label: 'Spin attack',
    positions: [
      P('slip', 148, 2.6, true), P('short leg', -95, 5.5, true), P('point', 95, 21), P('cover', 55, 23),
      P('mid-off', 12, 24), P('mid-on', -12, 24), P('midwicket', -55, 23),
      P('deep square leg', -95, 'deep'), P('long-on', -20, 'deep'),
    ],
  },
  // close catchers either side of the bat for a spinner
  spinClose: {
    label: 'Spin: bat-pad',
    positions: [
      P('slip', 148, 2.6, true), P('short leg', -95, 5.5, true), P('silly point', 72, 4.2, true),
      P('cover', 50, 22), P('mid-off', 10, 24), P('mid-on', -12, 24), P('midwicket', -55, 23),
      P('deep square leg', -95, 'deep'), P('long-on', -20, 'deep'),
    ],
  },
  death: {
    label: 'Death overs',
    positions: [
      P('short third man', 140, 30), P('deep point', 100, 'deep'), P('deep cover', 55, 'deep'),
      P('long-off', 12, 'deep'), P('long-on', -12, 'deep'), P('deep midwicket', -55, 'deep'),
      P('deep square leg', -95, 'deep'), P('fine leg', -158, 'deep'), P('mid-off', 12, 25),
    ],
  },
};

export const FIELD_PRESET_IDS = Object.keys(FIELD_PRESETS);

export function keeperPosition(kind) {
  return kind === 'spin' ? { x: 0.05, z: PITCH.half + 0.8 } : { x: 0.15, z: PITCH.half + 8.5 };
}

// ------------------------------------------------------------------ fielding restrictions
export const CIRCLE_R = 27.43;   // the fielding circle: 30 yards round each middle stump, joined by straight lines

/** Is a point inside the 30-yard circle (with `margin` metres to spare)? */
export function inCircle(p, margin = 0) {
  const dz = Math.max(0, Math.abs(p.z) - PITCH.half);
  return Math.hypot(p.x, dz) <= CIRCLE_R - margin;
}

/** A position's angle from the striker (degrees, as in the presets) and its distance from him. */
export const angleOf = p => Math.atan2(p.x, ORIGIN_Z - p.z) * 180 / Math.PI;
export const distOf = p => Math.hypot(p.x, ORIGIN_Z - p.z);

/**
 * Fielding restrictions. Limited overs (ICC playing conditions): at most 2 fielders outside the circle in the
 * powerplay, then 5 (4 in the middle overs of a 50-over game), and at most 5 on the leg side. All cricket
 * (Law 28.4): at most 2 behind square on the leg side. `over` is the over about to be bowled, from 0.
 * The powerplay is the first 10 overs of 50, 6 of 20, and the first 30% (at least one over) of shorter games.
 */
export function fieldRestrictions({ test = false, overs = 20, over = 0 } = {}) {
  if (test) return { maxOut: 9, maxLeg: 9, maxBehindLeg: 2, powerplay: false };
  let powerplay, maxOut;
  if (overs >= 50) { powerplay = over < 10; maxOut = powerplay ? 2 : over < 40 ? 4 : 5; }
  else { powerplay = over < Math.max(1, Math.ceil(overs * 0.3)); maxOut = powerplay ? 2 : 5; }
  return { maxOut, maxLeg: 5, maxBehindLeg: 2, powerplay };
}

// What a fielder brought in from the boundary (or sent out to it) is called.
const IN_NAME = { 'long-off': 'mid-off', 'long-on': 'mid-on', 'deep cover': 'cover', 'deep point': 'point', 'deep midwicket': 'midwicket',
  'deep square leg': 'square leg', 'third man': 'short third man', 'fine leg': 'short fine leg', 'short third man': 'backward point' };
const OUT_NAME = Object.fromEntries(Object.entries(IN_NAME).map(([a, b]) => [b, a]));

/** Move a position to an angle and distance from the striker, keeping its flags and name up to date. */
function place(s, angle, d) {
  const q = polar(angle, d);
  const wasDeep = s.deep;
  s.x = q.x; s.z = q.z; s.angle = angle;
  s.deep = !inCircle(s);
  if (wasDeep && !s.deep) s.name = IN_NAME[s.name] || s.name;
  else if (!wasDeep && s.deep) s.name = OUT_NAME[s.name] || s.name;
  if (s.deep) s.close = false;
}

/** The furthest a fielder at this angle can stand and still be inside the circle (m from the striker). */
function ringDist(angle, margin = 2.5) {
  let d = 34;
  while (d > 12 && !inCircle(polar(angle, d), margin)) d -= 0.5;
  return d;
}

/** Smallest angle between two directions (degrees). */
const gap = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

/**
 * Make a field legal: the extra fielders behind square on the leg side come forward of square, extra leg-side
 * fielders cross to the matching off-side position, and extra fielders outside the circle come in to it at the
 * same angle (the one whose boundary is best covered by another comes in first). Returns new positions.
 */
export function restrictField(spots, R) {
  const out = spots.map(s => ({ ...s, angle: s.angle ?? angleOf(s) }));
  if (!R) return out;
  const leg = s => s.x < -0.5;
  const behind = s => leg(s) && s.z > PITCH.popping;
  for (let guard = 0; guard < 9; guard++) {
    const b = out.filter(behind);
    if (b.length <= R.maxBehindLeg) break;
    const s = b.sort((p, q) => q.angle - p.angle)[0];   // the squarest moves forward of square
    place(s, -80, distOf(s));
  }
  for (let guard = 0; guard < 9; guard++) {
    const l = out.filter(leg);
    if (l.length <= R.maxLeg) break;
    const s = l.sort((p, q) => q.angle - p.angle)[0];   // the straightest crosses over
    place(s, -s.angle, distOf(s));
  }
  for (let guard = 0; guard < 9; guard++) {
    const o = out.filter(s => !inCircle(s));
    if (o.length <= R.maxOut) break;
    let pick = o[0], best = Infinity;
    for (const s of o) {
      const g = Math.min(...o.filter(t => t !== s).map(t => gap(s.angle, t.angle)));
      if (g < best) { best = g; pick = s; }
    }
    place(pick, pick.angle, Math.min(ringDist(pick.angle), 27));
  }
  return out;
}

/** A preset's positions, made legal for the restrictions in force (null: none). */
export function fieldSpots(presetId, limits = null) {
  const preset = FIELD_PRESETS[presetId] || FIELD_PRESETS.balanced;
  return restrictField(preset.positions.map((p, i) => ({ ...p, i })), limits);
}

/**
 * The small changes a captain makes between balls: a few fielders a step or two squarer, finer, closer or deeper
 * (boundary riders stay on the boundary, ring fielders in the ring), and sometimes one goes out to the boundary or
 * comes in from it. Close catchers stay put. The result obeys `limits`.
 */
export function tweakField(spots, rng, { count = 2, bigMove = false, limits = null } = {}) {
  const out = spots.map(s => ({ ...s, angle: s.angle ?? angleOf(s) }));
  const free = rng.shuffle(out.filter(s => !s.close));
  for (const s of free.slice(0, count)) {
    const a = s.angle + rng.range(4, 10) * rng.sign();
    if (Math.sign(a) !== Math.sign(s.angle) || Math.abs(a) > 172) continue;   // stays on its side of the wicket
    if (s.deep) { const q = deep(a); s.x = q.x; s.z = q.z; s.angle = a; continue; }
    const d = Math.min(ringDist(a, 2), Math.max(12, distOf(s) + rng.range(1.5, 3.5) * rng.sign()));
    place(s, a, d);
  }
  if (bigMove) {
    const outside = out.filter(s => s.deep).length;
    const ring = free.filter(s => !s.deep && distOf(s) > 15);
    const deepOnes = free.filter(s => s.deep);
    if (ring.length && (!limits || outside < limits.maxOut) && (!deepOnes.length || rng.chance(0.55))) {
      const s = rng.pick(ring); const q = deep(s.angle);
      place(s, s.angle, distOf(q));
    } else if (deepOnes.length) {
      const s = rng.pick(deepOnes);
      place(s, s.angle, Math.min(ringDist(s.angle), 27));
    }
  }
  return restrictField(out, limits);
}

/**
 * Who goes where when the field is changed during an over: overall the least walking (squared, so two medium
 * walks beat one long one), with the close catching positions kept for good catchers and the boundary for good
 * arms. `from`: Map(player id -> {x, z}) of where each fielder is now. Returns [{ player, spot }].
 */
export function matchFielders(spots, fielders, from) {
  const n = Math.min(spots.length, fielders.length);
  const P = fielders.slice(0, n), S = spots.slice(0, n);
  const cost = (p, s) => {
    const f = from?.get(p.id) || s;
    return (f.x - s.x) ** 2 + (f.z - s.z) ** 2 + (s.close ? (100 - (p.catching ?? 60)) * 12 : 0) + (s.deep ? (100 - (p.fielding ?? 60)) * 6 : 0);
  };
  // greedy start (cheapest pairs first), then swap pairs while that lowers the total
  const pairs = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) pairs.push([cost(P[i], S[j]), i, j]);
  pairs.sort((a, b) => a[0] - b[0]);
  const ofP = new Array(n).fill(-1), used = new Set();
  for (const [, i, j] of pairs) if (ofP[i] < 0 && !used.has(j)) { ofP[i] = j; used.add(j); }
  for (let pass = 0, better = true; better && pass < 30; pass++) {
    better = false;
    for (let i = 0; i < n; i++) for (let k = i + 1; k < n; k++) {
      const a = ofP[i], b = ofP[k];
      if (cost(P[i], S[b]) + cost(P[k], S[a]) < cost(P[i], S[a]) + cost(P[k], S[b]) - 1e-6) { ofP[i] = b; ofP[k] = a; better = true; }
    }
  }
  return P.map((p, i) => ({ player: p, spot: S[ofP[i]] }));
}

/**
 * Put the nine outfielders into a preset's positions. Close catching spots go to the best catchers.
 * @param {object[]} fielders  players excluding the bowler and keeper
 * @param {object} limits  fielding restrictions in force (see fieldRestrictions), or null
 */
export function assignFielders(presetId, fielders, limits = null) {
  const spots = fieldSpots(presetId, limits);
  const order = spots.slice().sort((a, b) => Number(b.close) - Number(a.close) || Number(a.deep) - Number(b.deep));
  const byCatch = fielders.slice().sort((a, b) => b.catching - a.catching);
  const byArm = fielders.slice().sort((a, b) => b.fielding - a.fielding);
  const used = new Set();
  const out = [];
  for (const s of order) {
    const pool = s.deep ? byArm : byCatch;
    const p = pool.find(x => !used.has(x.id));
    if (!p) break;
    used.add(p.id);
    out.push({ player: p, spot: s });
  }
  return out;
}
