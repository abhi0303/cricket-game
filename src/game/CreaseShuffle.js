// The striker's crease shuffle on a fixed clock (P3A, sync mode). PlayerModel.setShuffle steps the feet after the
// body as it moves across the crease: each foot stays planted until it trails the body, then steps after it. Its state
// machine runs once per rendered frame (the speed's smoothing, when a step starts and when it lands all depend on the
// frame times), so the same guard movement leaves the feet a few centimetres apart at 30 and 60 fps, and with them the
// pads (scripts/verify/contactCalibration.mjs found a ball whose pad order flipped). The legacy path keeps that machine
// as it is. This one makes the same decisions on a fixed tick (TICK, sim time), with the guard interpolated between the
// frames that report it, and a step's progress continuous in sim time: given the same guard track, the feet are the
// same at any frame rate.
//
// At the shot's start the shuffle freezes into a track: every step from then until the feet settle, the guard held
// where the shot was played from (the sim moves it only until the shot). The view's feet and BatSweep's (shot.shuffle)
// both read that one track (feetAt), so the physics has the feet the player is drawn with through the whole swing.
//
// Units: root space (the guard divided by the player's height scale, as setShuffle has it); time in sim seconds.

import { smooth } from './SwingAim.js';

// Side-steps: step time (s), foot lift (m), how far a foot may trail the moving body before it steps, the gap left
// when settling (behind / past the body), the longest step, how far ahead a step lands (m), and how far through its
// step one foot is before the other may lift. (PlayerModel's legacy machine uses the same.)
export const STEP = { dur: 0.16, lift: 0.07, trail: 0.08, settle: 0.02, over: 0.16, maxLen: 0.42, ahead: 0.16, gate: 0.65 };
export const SHUFFLE_TICK = 1 / 240;
const TICK = SHUFFLE_TICK, EPS = 1e-9;
const VSMOOTH = Math.min(1, TICK * 30);   // the legacy machine's speed smoothing, min(1, dt * 30), at dt = TICK
const JUMP = 0.3;                          // a guard further than this from the last is a new start (both feet planted)
const BACKDATE = 0.1;                      // how far before the last update a shot may be frozen from (s)
const SETTLE_TICKS = 2400;                 // a frozen track stops looking for steps after 10 s

const foot = () => ({ z: 0, dir: 0, step: null });

/** A foot's place and lift at time t on its step (or where it stands), into o ([z, lift]). */
function footAt(f, t, o) {
  const st = f.step;
  o[1] = 0;
  if (!st) { o[0] = f.z; return o; }
  const u = (t - st.t0) / STEP.dur;
  if (u <= 0) o[0] = st.from;
  else if (u >= 1) o[0] = st.to;
  else { o[0] = st.from + (st.to - st.from) * smooth(u); o[1] = STEP.lift * Math.sin(Math.PI * u) * Math.min(1, Math.abs(st.to - st.from) / 0.1); }
  return o;
}

/** One tick of the shuffle at time k * TICK, the body at g: the legacy machine's decisions, made on the clock. */
function tick(s, g, k, steps = null) {
  const tk = k * TICK;
  s.v += ((g - s.g) / TICK - s.v) * VSMOOTH;
  s.g = g; s.k = k;
  for (const side of ['L', 'R']) {
    const f = s[side];
    if (f.step && tk >= f.step.t0 + STEP.dur - EPS) { f.z = f.step.to; f.step = null; }
  }
  // Next step: the foot trailing furthest, once the other foot is nearly down. On a tie the back foot leads going
  // across to off and the front foot leads backing away to leg. When the body stops, a foot that landed a little past
  // it stays (a wider stance) rather than stepping back.
  const moving = Math.abs(s.v) > 0.05;
  let pick = null, best = 0;
  for (const side of ['L', 'R']) {
    const f = s[side], o = s[side === 'L' ? 'R' : 'L'];
    if (f.step || (o.step && (tk - o.step.t0) / STEP.dur < STEP.gate)) continue;
    const e = g - f.z;
    const lagging = moving ? e * Math.sign(s.v) > STEP.trail : Math.abs(e) > (e * (f.dir || 0) < 0 ? STEP.over : STEP.settle);
    const kk = Math.abs(e) + ((side === 'R') === (e > 0) ? 0.002 : 0);
    if (lagging && kk > best) { best = kk; pick = side; }
  }
  if (pick) {
    const f = s[pick];
    const to = g + Math.max(-STEP.ahead, Math.min(STEP.ahead, s.v * STEP.dur));   // land where the body will be
    const d = Math.max(-STEP.maxLen, Math.min(STEP.maxLen, to - f.z));
    f.step = { from: f.z, to: f.z + d, t0: tk };
    f.dir = Math.sign(d);
    if (steps) steps[pick].push(f.step);
  }
  return !!pick;
}

const copyState = s => ({ k: s.k, g: s.g, v: s.v, L: { ...s.L, step: s.L.step && { ...s.L.step } }, R: { ...s.R, step: s.R.step && { ...s.R.step } } });

/**
 * The feet on a frozen track at time t, against the body at g (default the track's): out.L / out.R = [dz, lift],
 * dz the foot's place across the crease less the body's (root units), lift how high it is off the ground. No
 * allocations when out is given.
 */
export function feetAt(track, t, out = { L: [0, 0], R: [0, 0] }, g = track.g) {
  for (let k = 0; k < 2; k++) {
    const side = k ? 'R' : 'L', T = track[side], o = out[side];
    let z = T.z, lift = 0;
    for (let i = 0; i < T.steps.length; i++) {
      const st = T.steps[i];
      if (t <= st.t0) break;
      const u = (t - st.t0) / STEP.dur;
      if (u >= 1) { z = st.to; continue; }
      z = st.from + (st.to - st.from) * smooth(u);
      lift = STEP.lift * Math.sin(Math.PI * u) * Math.min(1, Math.abs(st.to - st.from) / 0.1);
      break;
    }
    o[0] = z - g; o[1] = lift;
  }
  return out;
}

export class CreaseShuffle {
  constructor() { this.s = null; this.track = null; this.t = 0; this.g = 0; this.applied = null; this._out = { L: [0, 0], R: [0, 0] }; }

  /** Both feet planted under the body at g, the clock at time. */
  reset(g, time) {
    const k = Math.floor(time / TICK + EPS);
    this.s = { k, g, v: 0, L: { ...foot(), z: g }, R: { ...foot(), z: g } };
    this.track = null; this.t = time; this.g = g;
  }

  /** The body at g (root units across the crease) at sim time `time`: the ticks since the last call, g interpolated. */
  update(g, time) {
    const s = this.s;
    if (!s || time < this.t || Math.abs(g - this.g) > JUMP) { this.reset(g, time); return this; }
    if (!this.track) this.advance(s, g, time);
    this.t = time; this.g = g;
    return this;
  }

  advance(s, g, time) {
    const t0 = this.t, g0 = this.g, span = time - t0;
    for (let k = s.k + 1; k * TICK <= time + EPS; k++) {
      const tk = k * TICK;
      tick(s, span > EPS ? g0 + (g - g0) * Math.min(1, (tk - t0) / span) : g, k);
    }
  }

  /**
   * Freeze at the shot's start: the ticks up to `time` (the guard reaching g there), then every step until the feet
   * settle with the body held at g. Returns the track (also this.track), which the feet follow from now on.
   */
  freeze(g, time) {
    if (this.track && this.track.g === g && this.track.t === Math.max(time, this.t)) return this.track;
    // (the press is back-dated to when the key went down, DeliverySim.inputShot, so it can come a little before the
    // last frame the feet were updated for: then the track goes on from where they are)
    if (!this.s || time < this.t - BACKDATE || Math.abs(g - this.g) > JUMP) this.reset(g, time);
    const s = copyState(this.s);
    if (!this.track && time > this.t) this.advance(s, g, time);
    const steps = { L: [], R: [] };
    for (const side of ['L', 'R']) if (s[side].step) steps[side].push({ ...s[side].step });
    // the planted place each foot starts the track from (a step under way starts from where it lifted)
    const z = { L: s.L.step ? s.L.step.from : s.L.z, R: s.R.step ? s.R.step.from : s.R.z };
    for (let k = s.k + 1, quiet = 0; k <= s.k + SETTLE_TICKS && quiet < 2; k++) {
      tick(s, g, k, steps);
      quiet = !s.L.step && !s.R.step && Math.abs(s.v) <= 0.05 ? quiet + 1 : 0;
    }
    this.t = Math.max(this.t, time); this.g = g;
    this.track = { g, t: this.t, L: { z: z.L, steps: steps.L }, R: { z: z.R, steps: steps.R } };
    return this.track;
  }

  /** The feet now (at the last update), against the body: { L: [dz, lift], R } (reused). */
  feet(out = this._out) {
    if (this.track) return feetAt(this.track, this.t, out, this.g);
    for (let k = 0; k < 2; k++) {
      const o = out[k ? 'R' : 'L'];
      footAt(this.s[k ? 'R' : 'L'], this.t, o);
      o[0] -= this.g;
    }
    return out;
  }
}
