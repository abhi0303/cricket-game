// Camera placement maths in the delivery frame (pure functions, unit tested).
// Delivery frame: striker's stumps at z = +10.06, bowler's end at z = -10.06.

export const STRIKER_Z = 10.06;
export const BOWLER_END_Z = -10.06;

// Camera choices shown in Settings. `end` says which end of the pitch the camera looks from.
export const BATTING_VIEWS = [
  { id: 'behind', label: 'Behind batsman', end: 'striker' },
  { id: 'behindLow', label: 'Behind batsman (low)', end: 'striker' },
  { id: 'behindHigh', label: 'Behind batsman (high)', end: 'striker' },
  { id: 'bowlerEnd', label: "Bowler's end (TV broadcast)", end: 'bowler' },
  { id: 'umpire', label: "Umpire's end (umpire's eye)", end: 'bowler' },
];
export const BOWLING_VIEWS = [
  { id: 'behindBowler', label: 'Behind bowler', end: 'bowler' },
  { id: 'behindBowlerHigh', label: 'Behind bowler (high)', end: 'bowler' },
  { id: 'batsmanEnd', label: "Batsman's end", end: 'striker' },
];
const LEGACY = { standard: 'behind', low: 'behindLow', high: 'behindHigh' };
export const normalizeBattingView = id => (BATTING_VIEWS.some(v => v.id === id) ? id : LEGACY[id] || 'behind');
export const normalizeBowlingView = id => (BOWLING_VIEWS.some(v => v.id === id) ? id : 'behindBowler');
export const viewEnd = id => [...BATTING_VIEWS, ...BOWLING_VIEWS].find(v => v.id === id)?.end || 'striker';
/** From the bowler's end the picture is mirrored: screen-right is the batter's leg side. */
export const viewMirrored = id => viewEnd(id) === 'bowler';

export const UMPIRE_EYE = [0.05, 1.66, -11.95];

/** Batting cameras: behind the striker (three heights), the TV view from the bowler's end, or the umpire's eye. */
export function battingCam(variant = 'behind') {
  const v = {
    behind: { pos: [0.95, 2.85, 15.9], target: [0.0, 0.75, -3.5], fov: 40 },
    behindLow: { pos: [0.55, 1.75, 13.8], target: [0.05, 1.0, -4], fov: 44 },
    behindHigh: { pos: [0.4, 4.6, 19.5], target: [0.0, 0.6, -2.5], fov: 38 },
    // TV broadcast: high behind the bowler's arm on a long lens, so bowler and batter look a similar size.
    // Framed like the TV shot: keeper and slips along the top, the batter a third of the way down,
    // the bowler and umpire just above the score strip. (Same line of sight, aimed at the striker's end.)
    bowlerEnd: { pos: [-0.9, 13.0, -64], target: [-0.2, -1.47, 9.1], fov: 6.6 },
    // Where the umpire stands, at eye height, behind the bowler's stumps.
    umpire: { pos: UMPIRE_EYE.slice(), target: [-0.1, 0.9, 9.4], fov: 30 },
  }[normalizeBattingView(variant)];
  return { ...v, pos: v.pos.slice(), target: v.target.slice() };
}

/** Behind the bowler: follows the run-up, then settles behind the bowler's end. */
export function bowlingCam(bowler, phase = 'runup', variant = 'standard') {
  const high = variant === 'high';
  if (phase === 'aim') return { pos: [1.4, high ? 6.5 : 3.6, BOWLER_END_Z - (high ? 13 : 9.5)], target: [0.0, 0.6, 7.5], fov: 40 };
  const bz = Math.min(bowler.z, -9.2);
  const t = Math.min(1, Math.max(0, (bowler.z + 26) / 17));
  const back = 7.2 - 1.6 * t;
  return {
    pos: [bowler.x + 1.15 - 0.4 * t, (high ? 5.5 : 2.95) - 0.25 * t, bz - back],
    target: [0.15, 0.95, 8.5],
    fov: 40,
  };
}

// A hit that never goes further than this from the batter's stumps (m) keeps the batting camera: a block, a soft
// push, a ball off the pad. There's nothing to follow, and pulling out wide for it looks wrong.
export const QUIET_RADIUS = 16;

/** Does a hit ball's path (BallPhysics Path, with an optional boundary) stay near the batter? */
export function staysNearBat(path, boundary = null, radius = QUIET_RADIUS) {
  if (!path || boundary) return !path;
  for (const p of path.p) if (Math.hypot(p.x, p.z - STRIKER_Z) > radius) return false;
  return true;
}

/** After the ball is hit: high behind one end (the end the player was watching from), tracking the ball. */
export function followCam(ball, end = 'striker') {
  const endZ = end === 'bowler' ? BOWLER_END_Z : STRIKER_Z;
  const sign = end === 'bowler' ? -1 : 1;
  const dist = Math.hypot(ball.x, ball.z - endZ);
  const height = 9 + Math.min(26, dist * 0.32);
  const back = 16 + Math.min(20, dist * 0.2);
  const pos = [ball.x * 0.25, height, endZ + sign * back];
  const target = [ball.x, Math.max(0, ball.y * 0.6), ball.z];
  return { pos, target, fov: 46 };
}

// The umpire at the bowler's end giving a signal, seen from in front at chest height (delivery frame, offsets
// from where he stands): a little to one side, the other side, three-quarter on from either side, and last a
// high one looking down over the heads of players in front of him.
export const UMPIRE_CAMS = [
  { dx: 1.05, y: 1.6, dz: 4.7 },
  { dx: -1.55, y: 1.6, dz: 4.5 },
  { dx: 3.4, y: 1.7, dz: 3.4 },
  { dx: -3.6, y: 1.7, dz: 3.2 },
  { dx: 0.5, y: 3.9, dz: 3.5 },
];
const UMPIRE_AT = { x: -0.25, z: BOWLER_END_Z - 1.9 };
const UMPIRE_HALF = 0.32;    // the umpire's half-width, m
const PLAYER_HALF = 0.62;    // a player's, arms out (appealing, celebrating)

/** The umpire shot for an umpire standing at u ({x, z}), from angle v (an index into UMPIRE_CAMS). */
export function umpireCamPose(u = UMPIRE_AT, v = 0) {
  const c = UMPIRE_CAMS[v] || UMPIRE_CAMS[0];
  return { pos: [u.x + c.dx, c.y, u.z + c.dz], target: [u.x, 1.3, u.z], fov: 30 };
}

/**
 * Does a player at b ({x, z}) cover the umpire at u, seen from the camera at p ([x, y, z])? On screen: the
 * player's outline (as wide as his arms) overlaps the umpire's, and he stands between the two. (Once the ball is
 * dead the players stay where they are.)
 */
export function coversUmpire(p, u, b) {
  const ax = u.x - p[0], az = u.z - p[2], dist = Math.hypot(ax, az);
  const bx = b.x - p[0], bz = b.z - p[2], d = Math.hypot(bx, bz);
  if (d < 0.75) return true;                        // standing on the camera
  if (d > dist - 0.4) return false;                  // beside or behind the umpire
  const along = (bx * ax + bz * az) / dist;
  if (along <= 0) return false;                      // behind the camera
  const off = Math.abs(Math.atan2(bx * az - bz * ax, bx * ax + bz * az));
  return off < Math.atan2(PLAYER_HALF, d) + Math.atan2(UMPIRE_HALF, dist);
}

/**
 * The first umpire angle with nobody in front of the umpire on screen (players at { x, z }), else the high one,
 * which looks down over their heads. side: try the three-quarter angles first (a leg bye's raised knee is lost
 * straight on).
 */
export function pickUmpireCam(u = UMPIRE_AT, players = [], { side = false } = {}) {
  const order = side ? [2, 3, 0, 1] : [0, 1, 2, 3];
  for (const v of order) {
    const p = umpireCamPose(u, v).pos;
    if (!players.some(b => coversUmpire(p, u, b))) return v;
  }
  return UMPIRE_CAMS.length - 1;
}

/**
 * An LBW shout, from over the umpire's shoulder: the umpire in the near corner, the bowler turned to him
 * appealing, the keeper and slips beyond at the far end.
 */
export function appealCamPose(u = UMPIRE_AT) {
  return { pos: [u.x + 1.7, 2.05, u.z - 3.4], target: [u.x + 0.75, 1.15, u.z + 7.5], fov: 40 };
}

/** Cinematic shots used only for replays, boundary moments and the umpire's signals. */
export function cinematicCam(kind, ctx = {}) {
  const ball = ctx.ball || { x: 0, y: 1, z: 0 };
  switch (kind) {
    case 'umpire': return umpireCamPose(ctx.umpire || UMPIRE_AT, ctx.variant || 0);
    case 'appeal': return appealCamPose(ctx.umpire || UMPIRE_AT);
    case 'sideOn': return { pos: [26, 3.2, 5], target: [0, 1, 6], fov: 30 };
    case 'stumpCam': return { pos: [0.6, 0.35, STRIKER_Z + 1.4], target: [0, 0.4, 0], fov: 55 };
    case 'boundary': {
      const a = Math.atan2(ctx.exit?.x ?? ball.x, ctx.exit?.z ?? ball.z);
      const r = 64.5;   // between the rope (63 m) and the boundary boards (68.7 m), in front of the stands
      return { pos: [Math.sin(a + 0.25) * r, 2.2, Math.cos(a + 0.25) * r], target: [ball.x, ball.y, ball.z], fov: 42 };
    }
    case 'orbit': {
      const t = ctx.t || 0;
      const a = 1.2 + t * 0.35;
      return { pos: [Math.sin(a) * 9, 2.4, STRIKER_Z - 1 + Math.cos(a) * 9], target: [0, 1.0, STRIKER_Z - 1], fov: 40 };
    }
    case 'bowlerEnd': return { pos: [-2.5, 2.2, BOWLER_END_Z - 6], target: [0, 1, STRIKER_Z], fov: 26 };
    // ball tracking: high behind the bowler down the pitch, then in front of the striker's stumps
    case 'hawkEye': return { pos: [0, 2.7, BOWLER_END_Z - 2.6], target: [0, 0.45, 6.5], fov: 21 };
    case 'hawkEyeStumps': return { pos: [0.45, 0.85, STRIKER_Z - 4.5], target: [0, 0.42, STRIKER_Z], fov: 24 };
    // bowled: low on the off side just in front of the stumps (clear of a keeper standing up)
    case 'stumpSide': return { pos: [1.45, 0.42, STRIKER_Z - 1.15], target: [0, 0.36, STRIKER_Z], fov: 34 };
    // LBW from square on the off side, low: pad, ball and stumps in one frame
    case 'sideOnLow': return { pos: [7.5, 0.75, 9.1], target: [0, 0.45, 9.5], fov: 30 };
    // following the ball from beside its path (catches and boundaries)
    case 'ballCam': return { pos: [ball.x * 0.55 + 3.5, 3.4 + Math.max(0, ball.y) * 0.4, STRIKER_Z + (ball.z - STRIKER_Z) * 0.55 + 2], target: [ball.x, Math.max(0.3, ball.y), ball.z], fov: 34 };
    // side-on at the popping crease where a run-out or stumping happened
    case 'creaseCam': {
      const z = ctx.end === 'nonStriker' ? -8.84 : 8.84;
      return { pos: [6.5, 1.3, z], target: [0, 0.55, z], fov: 34 };
    }
    case 'crowd': return { pos: [0, 12, 30], target: [0, 12, 90], fov: 50 };
    default: return { pos: [0, 30, 60], target: [0, 0, 0], fov: 45 };
  }
}

/** Main-menu orbit, in world space. */
export function menuCam(t) {
  const a = t * 0.05;
  return { pos: [Math.sin(a) * 78, 26 + Math.sin(t * 0.13) * 4, Math.cos(a) * 78], target: [0, 2, 0], fov: 45 };
}

/** Rotate a delivery-frame point into world space for the current ends (frameYaw 0 or π). */
export function toWorld([x, y, z], frameYaw) {
  const c = Math.cos(frameYaw), s = Math.sin(frameYaw);
  return [x * c + z * s, y, -x * s + z * c];
}
