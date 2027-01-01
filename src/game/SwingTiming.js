// P3C, re-timing a stroke for the physical launch (no three.js): the same clip, the same poses in the same order,
// played so that the bat's middle is at its fastest when it meets the ball and slows through the follow-through.
//
// Why: the strokes are keyed (Animations.keyed) with the bat's handle and toe interpolated separately (Catmull-Rom),
// and every stroke meets the ball at its contact key (CONTACT_T), at the bottom of the swing's arc. There the key's
// tangent (the chord between the keys either side) keeps only the part of the toe's motion that carries on through
// the key, so the bat's middle slows right down at contact (4 to 8 m per clip second, against 30 to 47 either side),
// and the clip runs at one rate up to contact (set so the key lands on the sim's contact), then eases to 0.9..1.5.
// So the bat met the ball slowly (median 7.9 m/s) and then sped up behind it (20 to 48 m/s) and caught it again.
//
// The re-timing (Motion.retimedClipTime) plays the clip along the path its bat's middle takes, drawn as the player is
// drawn (BatSweep: the worn body's shoulders and reach, unaimed): from the press, after a hold if the shot was played
// early (the batter waits with the bat up), the speed grows from a quarter of the stroke's contact speed to all of it
// at contact (a smoothstep: most at contact); after contact it falls away to rest by the end of the follow-through,
// quickly at first. A shot played late has less time: the swing starts faster (up to alphaMax of the contact speed),
// then, later still, the batter cuts the backswing short (the clip starts further in, at most at clip time tau0Max,
// the view's cross-fade into the stroke covering the step); only past that does the bat go faster than the stroke's
// contact speed. Only the timing changes: each pose, the aim, the contact key and the moment of contact (the sim's)
// are as before. Used by the physical launch only (PhysicalLaunch: the sim and the view draw the same).
import { BatSweep, newBatFrame } from './BatSweep.js';
import { CONTACT_T } from '../scene/Animations.js';
import { tauAtLength } from '../scene/Motion.js';
import { SHOTS } from './ShotModel.js';

/**
 * The strokes that are re-timed and the shot each plays (for its contact speed); blocks and the leave are not.
 * speedPerPower: the bat's middle at contact (m/s, a player of scale 1) for each unit of the shot's power
 * (ShotModel.SHOTS: 0.74 sweep .. 1.14 lofted drive), so 16 to 25 m/s; alpha: the speed at the start of the swing as
 * a share of that, and alphaMax the most a late shot starts with before its backswing is cut short, tau0Max the
 * furthest into the clip it may start; minFollow: the follow-through lasts at least this (s), tauMax: and ends by
 * this clip time; step: the clip path's sampling (clip s: fine enough that its linear inverse keeps the bat within
 * about 1 % of the planned speed where the bat's speed in the clip changes fast).
 */
export const RETIME = {
  clips: {
    shot_straightDrive: 'straightDrive', shot_coverDrive: 'coverDrive', shot_flick: 'flick', shot_punch: 'punch', shot_cut: 'cut',
    shot_pull: 'pull', shot_hook: 'hook', shot_lofted: 'lofted', shot_stepOut: 'lofted', shot_sweep: 'sweep',
    // physical mode's own strokes (Animations.PHYSICAL_CLIPS, P3C-2)
    shot_punchPhys: 'punch', shot_cutPhys: 'cut', shot_loftedPhys: 'lofted', shot_stepOutPhys: 'lofted', shot_sweepPhys: 'sweep',
    // and those with their faces anchored (Animations.ANCHORED_CLIPS, P3D faces)
    shot_coverDrivePhys: 'coverDrive', shot_flickPhys: 'flick', shot_pullPhys: 'pull',
  },
  speedPerPower: 22, alpha: 0.25, alphaMax: 0.6, tau0Max: 0.15, minFollow: 0.12, tauMax: 0.9, step: 0.0005, restSpeed: 1.5,
};

const PATHS = new Map();   // "body|clip" -> { s, step, n, tauF, sC, sF, vF }
/**
 * The path of a stroke's bat middle: its length so far (root units, increasing) every RETIME.step of clip time from 0
 * to the end of its follow-through (tauF: the first time after 0.5 its speed falls below restSpeed m per clip second,
 * or tauMax), as BatSweep draws it (unaimed) for a worn body ('fielder') or the built-in one (null). Once per clip and
 * body.
 */
export function clipPath(clip, body = 'fielder') {
  const key = (body || '-') + '|' + clip;
  let P = PATHS.get(key);
  if (P) return P;
  const step = RETIME.step, n = Math.round(RETIME.tauMax / step) + 1;
  const sweep = new BatSweep({ clip, t0: 0, rate: 1, aim: null, x: 0, z: 0, yaw: 0, scale: 1, missed: false, body });
  const f = newBatFrame(), s = new Float64Array(n);
  let px = 0, py = 0, pz = 0;
  for (let i = 0; i < n; i++) {
    const b = sweep.batAt(clip, i * step, f, null, null);
    const x = b.sweet[0], y = b.sweet[1], z = b.sweet[2];
    // a millimetre per second of clip time at least, so the path always goes on (the inverse is defined everywhere)
    s[i] = i ? s[i - 1] + Math.max(1e-6, Math.hypot(x - px, y - py, z - pz)) : 0;
    px = x; py = y; pz = z;
  }
  const at = t => s[Math.min(n - 1, Math.round(t / step))];
  const speed = t => (at(t + 2 * step) - at(t - 2 * step)) / (4 * step);
  let tauF = 0.5;
  while (tauF < RETIME.tauMax - 0.01 && !(speed(tauF) < RETIME.restSpeed && speed(tauF + 0.01) <= speed(tauF))) tauF += step;
  P = { s, step, n, tauF, sC: at(CONTACT_T), sF: at(tauF), vF: speed(tauF) };
  PATHS.set(key, P);
  return P;
}

/**
 * The re-timing of stroke `clip` played at sim time t0 to meet the ball at tContact (Motion.retimedClipTime's R), or
 * null if the clip is not re-timed. rate: the clip's legacy rate (SwingAim.shotRate), whose pace after the follow-
 * through it keeps; scale: the player's (the bat's speeds are m/s at that scale); body: as clipPath.
 * P3D-D1 (ContactIntent, nothing sets them yet): phase (s), the contact key is reached at tContact - phase instead of
 * at tContact (R.phase, only when set), so the ball is met that far past the key (or, < 0, short of it); speed (m/s at
 * the player's size), the bat's middle at the key instead of the stroke's own (RETIME.speedPerPower x its power).
 */
export function planTiming(clip, { t0, tContact, rate, scale = 1, body = 'fielder', phase = 0, speed = null }) {
  const shot = RETIME.clips[clip];
  if (!shot) return null;
  const P = clipPath(clip, body), T = Math.max(0.03, (phase ? tContact - phase : tContact) - t0);
  const V = (speed != null ? speed : RETIME.speedPerPower * SHOTS[shot].power) / (scale || 1);   // root units per sim second
  // before contact: a swing of nominal length Tn at contact speed V; played early, the batter holds first; played
  // late, the swing starts faster (alpha up to alphaMax), then starts further into the clip (tau0: a shorter
  // backswing), and only then is it faster than V (alpha up to 1, then vc above V)
  let alpha = RETIME.alpha, vc = V, tau0 = 0, A = P.sC;
  const Tn = A / (V * (alpha + (1 - alpha) / 2));
  let hold = 0, Tsw = T;
  if (T >= Tn) { hold = T - Tn; Tsw = Tn; }
  else {
    alpha = 2 * A / (T * V) - 1;
    if (alpha > RETIME.alphaMax) {
      alpha = RETIME.alphaMax;
      const s0 = Math.min(P.sC - V * T * (alpha + (1 - alpha) / 2), P.s[Math.round(RETIME.tau0Max / P.step)]);
      tau0 = tauAtLength(P, s0); A = P.sC - s0;
      alpha = Math.max(alpha, 2 * A / (T * V) - 1);
      if (alpha > 1) { alpha = 1; vc = A / T; }
    }
  }
  // after contact: from vc down to the clip's own speed at the end of the follow-through (tauF), played on at pace
  const pace = Math.min(1.5, Math.max(0.9, rate)), Af = P.sF - P.sC;
  let vend = Math.min(P.vF * pace, vc), p = 2, F = Af / (vend + (vc - vend) / (p + 1));
  const Fmin = Math.max(RETIME.minFollow, (P.tauF - CONTACT_T) / 2.5);
  if (F < Fmin) {
    // a short follow-through (the punch's check): as long as the body needs, the bat slowing sooner
    F = Fmin;
    if (vend * F >= Af) vend = 0.5 * Af / F;
    p = Math.min(12, (vc - vend) * F / (Af - vend * F) - 1);
    if (p < 0) { p = 0; F = Af / ((vend + vc) / 2); }
  }
  const R = { clip, T, hold, Tsw, alpha, vc, V, tau0, s0: P.sC - A, tauC: CONTACT_T, sC: P.sC, tauF: P.tauF, F, p, vend, pace, s: P.s, step: P.step };
  if (phase) R.phase = phase;
  return R;
}
