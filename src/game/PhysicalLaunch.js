// The experimental physical launch (P3B, ?batcontact=physical), headless: the sim's own swing for each shot, the
// contact BatContact finds on it, a gate, and for a contact that passes, the ball off the bat from BatImpact instead of
// the legacy launch. The sim (DeliverySim) owns it, so headless simulations run exactly what the game plays, and the
// view draws the same swing (the aim and the crease shuffle's track from here), so the bat the player sees is the one
// the ball met.
//
// What it changes: only the velocity (and the moment and place, the contact's own) a clean hit leaves the bat with,
// when the gate passes. The sim still decides every outcome as before (clean, edge, miss: ShotModel.resolveShot, its
// RNG draws included, so the RNG sequence up to the launch is the legacy one); edges, misses, leaves and everything
// the gate turns away keep the legacy launch. No spin.
//
// Per delivery (attach): the striker's crease shuffle on the fixed tick (CreaseShuffle, as sync mode draws it), updated
// by the sim every step. At the shot's start (plan): the shuffle frozen into its track, the calibrated aim
// (ContactAim.planAim) for the sim's outcome, BatContact.find over the swing, the gate, BatImpact, and a search of the
// swing against the ball's new path (it must leave the bat and pads cleanly). Defensive blocks are drawn with a foot
// moved clear of its pad by the drawn pads (PlayerModel.aimShot's footFix), which cannot be reproduced here, so they
// keep the view's own aim and the legacy launch.
import { BatSweep, clipReach, newBatFrame } from './BatSweep.js';
import { BatContact, PathBall } from './BatContact.js';
import { planAim } from './ContactAim.js';
import { CreaseShuffle } from './CreaseShuffle.js';
import { batImpact, newImpact, launchAngles } from './BatImpact.js';
import { shotClipFor, shotRate } from './SwingAim.js';
import { planTiming, clipPath, RETIME } from './SwingTiming.js';
import { normalizeIntent, timingParams, aimParams, nominalSpeedIntent, INTENT_LIMITS } from './ContactIntent.js';
import { BATTER_X, STANCE_Z } from './ShotModel.js';
import { simulateBattedBall } from './BallPhysics.js';
import { playerScale, heightScaleOf } from '../scene/Rig.js';
import { CLIPS, DEFENCE_AIM, PHYSICAL_CLIPS } from '../scene/Animations.js';

/**
 * The gate: a bat and pad touch closer than tieMs is a tie; the contact must be within dtMs of the sim's contact time
 * and the aim must have got within residualMm of where it meant to meet the ball (reachable); the ball must leave the
 * drawn bat at minSeparation (m/s) or more, and meet neither bat nor pads again for afterS (s).
 */
export const GATE = { tieMs: 1, dtMs: 1, residualMm: 20, minSeparation: 0.5, afterS: 0.08 };

/**
 * P3D-D2, a speed intent met on the swing as drawn: the aimed middle's speed at contact is measured by a central
 * difference h either side (s; BatContact's own step for the bat's velocity at contact), and counts as the speed asked
 * for within tol of it (a share: the re-timing's own accuracy, SwingTiming.RETIME.step's "about 1 % of the planned
 * speed").
 */
export const SPEED_FIT = { h: 1e-5, tol: 0.01 };

/** The intent the game's physical mode plays with (MatchView; P3D-D2): every hit at its stroke's own speed. */
export const GAME_INTENT = nominalSpeedIntent;

const r6 = v => Math.round(v * 1e6) / 1e6;
const copy3 = a => [a[0], a[1], a[2]];

export class PhysicalLaunch {
  /**
   * body: the worn body the batters wear ('fielder', or null for the built-in one); shape: the bat drawn; retime: a hit
   * (clean or edged) is swung re-timed (P3C, SwingTiming: fastest at contact, slowing after it), else at the legacy
   * clip rate (as P3B); faces: a clean hit is played with the stroke's physical-mode clip (P3C-2,
   * Animations.PHYSICAL_CLIPS: its face at contact re-authored), else with the legacy clip.
   * intent (P3D-D1): (sim, P) => a contact intent (ContactIntent) for the shot being planned, or null; with none, or
   * one that asks for nothing, every decision is P3C's, bit for bit. The game's physical mode passes GAME_INTENT
   * (P3D-D2); the default here stays none.
   */
  constructor({ body = 'fielder', shape = 'model', retime = true, faces = true, intent = null } = {}) {
    this.body = body;
    this.shape = shape;
    this.retime = retime;
    this.faces = faces;
    this.intent = intent;
    this.sweep = new BatSweep();
    this._fa = newBatFrame(); this._fb = newBatFrame();
    this.ball = new PathBall();
    this.after = new PathBall();
    this.contact = { model: new BatContact({ shape: 'model' }), builtin: new BatContact({ shape: 'builtin' }) };
    this.imp = newImpact();
  }

  /** Every stroke's reach (BatSweep.clipReach), once, ahead of the first shot. */
  warm(body = this.body) {
    for (const name of Object.keys(CLIPS)) if (name.startsWith('shot_') || name.startsWith('beaten')) clipReach(name, body);
    if (this.retime) for (const name of Object.keys(RETIME.clips)) clipPath(name, body);
    return this;
  }

  /**
   * A delivery's state (DeliverySim.physical). The shuffle starts now, both feet planted under the guard (as its first
   * update would have it): the view draws the striker's feet from it (PlayerModel.setShuffle) from the first frame.
   */
  attach(sim) {
    const id = sim.strikerP?.id || 'striker', hs = heightScaleOf(id), shuffle = new CreaseShuffle();
    shuffle.reset((sim.guard || 0) / hs, sim.t || 0);
    return { shuffle, hs, body: this.body, shape: this.shape, id, decision: null };
  }

  /** Every sim step: the striker's guard into the crease shuffle (root units, as PlayerModel.setShuffle has it). */
  track(sim) {
    const P = sim.physical;
    P.shuffle.update((sim.guard || 0) / P.hs, sim.t);
  }

  /**
   * The shot as BatSweep plays it (the view draws the same: MatchView.shadowSpec). A hit's swing is re-timed (retime,
   * when the launcher re-times); a miss, a leave and a block keep the legacy clip rate. intent: the shot's contact
   * intent (normalized, or null), its phase and speed for the re-timing (SwingTiming.planTiming).
   */
  shotSpec(sim, P, track, intent = null) {
    const sh = sim.shot, o = sh.outcome, legacy = shotClipFor(sh.shotId, sh.foot, sh.stepOut);
    // a clean hit's stroke with its own face (Animations.PHYSICAL_CLIPS, when the launcher re-authors the faces)
    const clip = this.faces && o?.result === 'clean' ? PHYSICAL_CLIPS[legacy] || legacy : legacy;
    const rate = shotRate(sh.shotId, sh.pressT, sh.contact.t), scale = playerScale(P.id, P.body);
    const hit = o?.result === 'clean' || o?.result === 'edge';
    return {
      clip, t0: sh.pressT, rate, aim: null,
      x: BATTER_X + (sim.guard || 0), z: STANCE_Z, yaw: Math.PI / 2, scale,
      missed: o?.result === 'miss' && clip !== 'shot_leave', body: P.body, feet: null, shuffle: track,
      retime: this.retime && hit ? planTiming(clip, { t0: sh.pressT, tContact: sh.contact.t, rate, scale, body: P.body, ...timingParams(intent) }) : null,
    };
  }

  /** The speed (m/s, delivery frame) of the bat's middle at sim time t on the swing of spec drawn with aim. */
  middleSpeed(spec, aim, t) {
    const keep = spec.aim, h = SPEED_FIT.h;
    spec.aim = aim;
    this.sweep.setShot(spec);
    const a = this.sweep.at(t - h, this._fa), b = this.sweep.at(t + h, this._fb);
    spec.aim = keep;
    this.sweep.setShot(spec);
    return a && b ? Math.hypot(b.sweet[0] - a.sweet[0], b.sweet[1] - a.sweet[1], b.sweet[2] - a.sweet[2]) / (2 * h) : null;
  }

  /**
   * At the shot's start (the sim's outcome decided, sim.shot.outcome): the swing, the contact, the gate and the
   * launch. Returns the decision (also sim.physical.decision): { eligible, why, aim (for the view, or null: it aims
   * itself), spec, contact, launch }, intent (only when the launcher's intent asked for something: as normalized) and
   * speed (P3D-D2, only when it asked for a speed and the swing is re-timed: { requested, aimed0, planned, aimed,
   * reached, why }, m/s).
   * No RNG, nothing in the sim changed but the decision itself. An intent that is not valid (ContactIntent) is turned
   * away ('bad intent': the view aims itself and the legacy launch stands).
   */
  plan(sim) {
    const P = sim.physical, sh = sim.shot, o = sh?.outcome;
    const d = { eligible: false, why: null, aim: null, spec: null, contact: null, launch: null, ms: 0 };
    P.decision = d;
    if (!sh || !o || !sim.plan || sim.tRelease == null) { d.why = 'no shot'; return d; }
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    // the body and bat the striker is drawn with (the view's, when it is watching: MatchView.bind), else the defaults
    const w = P.drawn?.();
    if (w) { P.body = w.body; P.shape = w.shape; }
    const track = P.shuffle.freeze((sim.guard || 0) / P.hs, sh.pressT);
    const finish = why => { d.why = why; d.ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0; return d; };
    // the contact intent (P3D-D1): none unless the launcher was given one
    let intent = null, bad = null;
    if (this.intent) {
      try { intent = normalizeIntent(this.intent(sim, P)); } catch (e) { bad = e.message; }
      if (intent) d.intent = intent;
    }
    const spec = this.shotSpec(sim, P, track, intent);
    d.spec = spec;
    if (bad) return finish(`bad intent: ${bad}`);
    if (spec.clip === 'shot_leave' || o.result === 'leave') return finish('leave');
    if (o.result === 'miss') return finish('miss');
    // a defensive block's dodging foot is moved clear of the drawn pads (PlayerModel.aimShot): the view aims it
    if (DEFENCE_AIM[spec.clip]) return finish(o.result === 'clean' ? 'block' : 'edge');
    const tContact = sh.contact.t, path = sim.plan.path;
    const aimFor = () => {
      this.sweep.setShot(spec);
      return planAim({ sweep: this.sweep, shot: spec, outcome: o, path, tRelease: sim.tRelease, tContact, shape: P.shape, ...aimParams(intent, spec.retime, spec.t0, tContact) });
    };
    const drawn = a => {
      const x = { clip: a.clip, d: copy3(a.d), t: a.t, sigma: a.sigma, miss: null, missT: 0, twist: a.twist || 0 };
      if (a.yaw) { x.yaw = a.yaw; if (a.pivot) x.pivot = a.pivot.slice(); }
      return x;
    };
    let plan = aimFor();
    if (!plan) return finish(o.result === 'clean' ? 'no aim' : 'edge');
    // P3D-D2: a speed intent is the bat's speed at contact on the swing as drawn. The swing was re-timed for it, then
    // aimed; the aim changes the speed there (its body follow and reach fit move with clip time, so the change is a
    // share of the speed): re-timed once for speed x speed / a1, and aimed again (its face turn depends on the bat's
    // velocity). Where the aim's change is not a share of the speed (a few cuts and flicks), the rescaled swing can end
    // further from the speed asked than the first: the first is kept then, as it is when the re-timed swing cannot be
    // aimed. decision.speed: what was asked, the aimed speed of the first swing (aimed0) and of the one kept (aimed),
    // the speed the kept one is re-timed for, reached (aimed within SPEED_FIT.tol of the speed asked), and if not, why:
    // time (too late to swing that slowly: the re-timing goes as slowly as the time left allows, as P3C's does), limit
    // (the rescale passed INTENT_LIMITS.speed), no aim (the re-timed swing could not be aimed), residual (still off).
    if (intent?.speed != null && spec.retime) {
      const want = intent.speed, a1 = this.middleSpeed(spec, drawn(plan.aim), tContact);
      const sp = d.speed = { requested: want, aimed0: a1 == null ? null : r6(a1), planned: want, aimed: a1 == null ? null : r6(a1), reached: false, why: null };
      const near = v => Math.abs(v / want - 1) <= SPEED_FIT.tol;
      if (!(a1 > 0)) sp.why = 'no bat';
      // too late for a swing that slow: it already goes as slowly as the time left allows (faster than asked)
      else if (spec.retime.vc > spec.retime.V) sp.why = near(a1) ? null : 'time';
      else {
        const R1 = spec.retime, plan1 = plan, [lo, hi] = INTENT_LIMITS.speed, S0 = want * want / a1, S = Math.min(hi, Math.max(lo, S0));
        spec.retime = planTiming(spec.clip, { t0: spec.t0, tContact, rate: spec.rate, scale: spec.scale, body: P.body, ...timingParams(intent), speed: S });
        plan = aimFor();
        const a2 = plan ? this.middleSpeed(spec, drawn(plan.aim), tContact) : null;
        let aimed = a2;
        // the first swing nearer the speed asked (or the only one aimed): kept
        if (!(a2 > 0) || Math.abs(a2 - want) > Math.abs(a1 - want)) { spec.retime = R1; plan = plan1; aimed = a1; } else sp.planned = r6(S);
        sp.aimed = r6(aimed);
        if (!near(aimed)) sp.why = S !== S0 ? 'limit' : spec.retime.vc > spec.retime.V ? 'time' : a2 > 0 ? 'residual' : 'no aim';
      }
      sp.reached = !sp.why;
    }
    const a = plan.aim;
    d.aim = drawn(a);
    d.residualMm = r6(Math.hypot(plan.residual[0], plan.residual[1], plan.residual[2]) * 1000);
    spec.aim = d.aim;   // the swing as the view draws it (an edge's too)
    if (o.result !== 'clean') return finish('edge');
    // the contact on the swing as drawn
    this.sweep.setShot(spec);
    this.ball.set(path, sim.tRelease);
    const C = this.contact[P.shape] || this.contact.model;
    const end = Math.min(sim.tRelease + path.duration, tContact + 0.25);
    const R = C.find(this.sweep, this.ball, spec.t0, end);
    const c = d.contact = {
      hit: R.hit, t: R.t, dtMs: R.hit ? r6((R.t - tContact) * 1000) : null, zone: R.zone, edgeSide: R.edgeSide, grazing: R.grazing,
      order: R.order, pad: R.pad.hit ? { side: R.pad.side, t: R.pad.t, dtMs: r6((R.pad.t - (R.hit ? R.t : tContact)) * 1000) } : null,
      p: copy3(R.p), n: copy3(R.n), local: copy3(R.local), nLocal: copy3(R.nLocal), ball: copy3(R.ball), ballV: copy3(R.ballV), batV: copy3(R.batV),
      vn: R.vn, initialOverlap: R.initialOverlap, steps: R.steps,
    };
    // the gate
    if (R.initialOverlap) return finish('initial overlap');
    if (R.order === 'pad') return finish(`pad first (${R.pad.side === 'L' ? 'front' : 'back'})`);
    if (!R.hit) return finish('no contact');
    if (R.pad.hit && Math.abs(R.pad.t - R.t) * 1000 <= GATE.tieMs) return finish('bat-pad tie');
    if (R.zone !== 'middle' && R.zone !== 'face') return finish(`zone ${R.zone}${R.edgeSide ? '/' + R.edgeSide : ''}`);
    if (R.grazing) return finish('grazing');
    if (Math.abs(R.t - tContact) * 1000 > GATE.dtMs) return finish('off contact time');
    if (d.residualMm > GATE.residualMm) return finish('unreachable aim');
    const imp = batImpact(R, spec.scale, this.imp);
    if (!imp.ok) return finish(`impact: ${imp.why}`);
    if (!(imp.separation >= GATE.minSeparation)) return finish('not separating');
    const v = copy3(imp.v), angles = launchAngles(v);
    d.launch = { v, speed: r6(angles.speed), dir: r6(angles.dir), elev: r6(angles.elev), t: R.t, p: copy3(R.ball), e: r6(imp.e), mEff: r6(imp.mEff), vn: r6(imp.vn), separation: r6(imp.separation) };
    // the ball's new path must leave the bat and both pads: the rest of the swing searched against it
    const after = simulateBattedBall({ x: R.ball[0], y: R.ball[1], z: R.ball[2] }, { x: v[0], y: v[1], z: v[2] }, { dt: 1e-3, maxT: GATE.afterS, startT: R.t });
    this.after.set(after.path, 0);
    const R2 = C.find(this.sweep, this.after, R.t + 2e-4, R.t + GATE.afterS);
    d.after = { hit: R2.hit, pad: R2.pad.hit ? R2.pad.side : null, minDistanceMm: r6(R2.minDistance * 1000), steps: R2.steps };
    if (R2.order === 'pad' || (R2.pad.hit && !R2.hit)) return finish('pad after impact');
    if (R2.hit) return finish('bat re-contact');
    d.eligible = true;
    return finish(null);
  }
}

