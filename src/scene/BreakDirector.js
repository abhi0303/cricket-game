// Between deliveries: plays out the gap before the next ball the way a TV broadcast shows it. The players walk (they
// never jump) from where the last ball left them to their places for the next one, while the camera picks out one
// thing: the field being changed, the batter's routine, the bowler and keeper talking, the bowler at his mark, a new
// batter walking in, a new over. Then the camera goes back to where play is watched from and the delivery takes over
// with everyone exactly where it expects them. Only models and the camera are moved; the match and the delivery
// simulation are never touched.
//
// Time is compressed the way television does it: a player the camera can't see covers ground faster, and when
// players have to be somewhere else for a shot (a new over, a new batter, two players brought together to talk) the
// picture dips to dark for a moment while they're placed. Positions are in the delivery frame (see CameraPoses).

import * as THREE from 'three';
import { getClip } from './Animations.js';
import { pickVariant } from '../game/Presentation.js';

const PACES = { walk: 1.45, brisk: 1.8, jog: 3.4 };      // m/s
const CLIP_SPEED = { walk: 1.3, walkBat: 1.25, walkBall: 1.3, walkPolish: 1.3, jog: 3.0, runBat: 5.2, runBall: 5.2 };   // m/s at clip rate 1
const CATCH_UP = 10;        // how much faster a player the camera can't see moves
const TINY_PX = 34;         // a player smaller than this on screen (px tall) moves a little faster too
const TURN = 3.4;           // rad/s, turning on the spot
const DIP_OUT = 0.2, DIP_HOLD = 0.06, DIP_IN = 0.3;      // fade to dark and back
const SETTLE = 0.2;         // the picture holds on the last ball a moment before the camera moves off
const MOVE_IN = 0.85, MOVE_OUT = 0.9;                    // camera moves to the first shot and back to play
const MAX_EXTRA = 2.2;      // longest the break waits past its plan for a player still walking in view
const RELAX = { ready: 'standField', crouch: 'standField' };   // standing about until the ball is near
const DEEP = 40;            // further from the middle than this: a boundary fielder

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _m = new THREE.Matrix4();
const _sph = new THREE.Sphere(new THREE.Vector3(), 1.3);
const ease = u => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

/** One player on the field: where he is, which way he faces, what he's doing, and what he does next. */
class Agent {
  constructor(actor, v, home) {
    this.actor = actor;
    this.model = v.model;
    this.kind = v.kind;
    this.id = actor.id || v.model.player?.id || v.kind;
    this.isBatter = v.kind === 'striker' || v.kind === 'nonStriker';
    this.home = home;               // { x, z, yaw, clip, watch }: as the delivery starts
    this.x = home.x; this.z = home.z; this.yaw = home.yaw;
    this.tasks = [];
    this.task = null;
    this.clip = home.clip; this.ct = 0; this.blend = 0.3;
    this.look = null;               // null, 'watch' (the striker), an Agent, or [x, y, z]
    this.lookW = new THREE.Vector3();
    this.faceTo = null;             // yaw to turn to while standing
    this.path = null;
    this.k = 1;                     // speed-up while unseen
    this.scripted = false;          // part of the shot (not just walking to his place)
    this.seen = true;
  }
  get settled() { return !!this.task?.home && Math.abs(wrap(this.home.yaw - this.yaw)) < 0.04; }
  /** Still doing what the shot needs of him (not just going back to his place). */
  get busy() { return this.tasks.length > 0 || (!!this.task && !this.task.auto); }
  dist(x, z) { return Math.hypot(this.x - x, this.z - z); }
  get homeDist() { return this.dist(this.home.x, this.home.z); }
}

export class BreakDirector {
  /**
   * view: the MatchView, already bound to the next delivery. cams: the CameraManager; camera: the three.js camera.
   * snap: where everyone was (MatchView.snapshot, taken before the ends changed). plan: from BreakPlanner.
   * info: { over, batter, field } caption texts. back: { mode, opts } the playing camera to return to.
   * newcomer: id of a batter just in. memory: an object kept between breaks (variants used last).
   */
  constructor({ view, cams, camera, snap, plan, info = {}, rng, back, newcomer = null, memory = {}, viewH = 720 }) {
    this.view = view; this.cams = cams; this.camera = camera; this.frame = view.frame;
    this.plan = plan; this.info = info; this.rng = rng; this.back = back; this.mem = memory;
    this.viewH = viewH;
    this.T = 0;
    this.dipA = 0; this.dipEv = null;
    this.done = false;
    this.phase = 'main';            // 'main' -> 'return' -> done
    this.ready = false;             // players settle into their stance for the ball (from the return on)
    this.shots = []; this.shotIdx = -1;
    this.S = { pos: [0, 0, 0], target: [0, 0, 0], fov: 40 };
    this.trk = { x: 0, z: 0, a: null, rate: 3 };
    this.cap = null;
    this.frustum = new THREE.Frustum();
    this.probe = new THREE.PerspectiveCamera();

    // the players, from the delivery about to be bowled
    this.agents = [];
    this.fielders = [];
    const pose = {};
    const sim = view.sim;
    for (const [actor, v] of view.view) {
      const p = view.actorPose(actor, v, 0, pose);
      const a = new Agent(actor, v, { x: p.x, z: p.z, yaw: p.yaw, clip: p.clip, watch: p.watch });
      this.agents.push(a);
      if (v.kind === 'fielder') this.fielders.push(a);
      else this[v.kind] = a;        // striker, nonStriker, bowler, keeper, umpire, legUmpire
    }
    this.kind = sim.kind;           // 'pace' | 'spin'
    this.mapState = { phase: 'ready', fielders: this.fielders, keeper: this.keeper, bowler: this.bowler, runners: [this.striker, this.nonStriker].filter(Boolean), ball: null, contactAt: null };
    this.obstacles = [
      { x: 0, z: 10.06, r: 1.0 }, { x: 0, z: -10.06, r: 1.0 },
      ...[this.striker, this.nonStriker, this.umpire].filter(Boolean).map(a => ({ a, x: a.home.x, z: a.home.z, r: 0.8 })),
    ];
    this.newcomer = newcomer && this.agents.find(a => a.isBatter && a.id === newcomer) || null;

    // where they were when the last ball ended (in this frame: the ends may have changed since)
    const yaw0 = this.frame.rotation.y;
    for (const a of this.agents) {
      const s = snap?.get(a.id);
      a.fromSnap = !!s && a !== this.newcomer;
      if (!a.fromSnap) continue;
      this.frame.worldToLocal(_v.set(s.x, 0, s.z));
      a.x = _v.x; a.z = _v.z; a.yaw = wrap(s.yaw - yaw0);
      a.clip = a.model.clip || a.home.clip; a.ct = a.model.clipT || 0;
    }

    // the camera holds where it is for a moment
    this.frame.worldToLocal(_v.copy(cams.pos));
    this.frame.worldToLocal(_w.copy(cams.target));
    this.frozen = { pos: [_v.x, _v.y, _v.z], target: [_w.x, _w.y, _w.z], fov: cams.fov };
    this.setShot(this.frozen.pos, this.frozen.target, this.frozen.fov);
    cams.set('scripted', {});

    this.seq = this.choose();
    if (this.seq.dip) this.startDip(() => this.begin(true), 0.05);
    else this.begin(false);
    this.apply(view, 0);
  }

  // ---------------------------------------------------------------- per frame
  update(dt) {
    if (this.done) return;
    dt = Math.min(dt, 0.1);
    this.T += dt;
    this.updateDip();
    this.updateShots(dt);
    this.updateSeen();
    for (const a of this.agents) this.advance(a, dt);
    if (this.phase === 'main' && this.ret && this.T >= this.ret.min && (this.T >= this.ret.max || this.ret.until())) this.beginReturn();
    if (this.phase === 'return') this.checkDone();
  }

  /** Pose the models (MatchView.update calls this instead of following the delivery). */
  apply(view, dt) {
    const wp = view.watchPoint();
    for (const a of this.agents) {
      const m = a.model;
      m.setShuffle(null);
      let look = null;
      if (a.look === 'watch') look = wp;
      else if (a.look instanceof Agent) look = this.frame.localToWorld(a.lookW.set(a.look.x, 1.5, a.look.z));
      else if (a.look) look = this.frame.localToWorld(a.lookW.set(a.look[0], a.look[1], a.look[2]));
      m.setLook(look);
      m.setPosition(a.x, a.z, a.yaw);
      m.play(a.clip, a.ct, Math.max(dt, 0.001), a.blend);
    }
    if (this.umpire) this.umpire.model.root.visible = true;
  }

  /** Everyone to their places and the camera straight back to play (the player skipped the break). */
  skip() {
    if (this.done) return;
    for (const a of this.agents) this.snapHome(a);
    this.cams.set(this.back.mode, this.back.opts, true);
    this.dipA = 0; this.dipEv = null; this.cap = null;
    this.done = true;
  }

  /** Caption to show now, or null: { main, sub, kind }. */
  captionNow() {
    const c = this.cap;
    return c && this.T >= c.from && this.T < c.to && this.dipA < 0.5 ? c : null;
  }

  // ---------------------------------------------------------------- choosing what to show
  choose() {
    const p = this.plan;
    if (p.featured === 'walkIn' && this.newcomer) return { dip: true, begin: () => this.seqNewBatter() };
    if (p.featured === 'over' && this.bowler) return { dip: true, begin: () => this.seqNewOver() };
    // a fielder with a long way to go (one who chased the ball to the rope, or crosses the ground) is put part of the
    // way there while the picture is dark, so the shot still shows everyone walking the last few metres to his place
    if (p.featured === 'field') return { dip: !p.force && !this.fieldInReach(), budget: 6, begin: () => this.seqField() };
    const kind = p.featured === 'walkIn' || p.featured === 'over' || p.featured === 'field' ? 'batter' : p.interaction || 'batter';
    switch (kind) {
      case 'chat': if (this.keeper && this.bowler) return { dip: true, begin: () => this.seqChat() }; break;
      case 'bowler': if (this.bowler) return { dip: true, begin: () => this.seqBowler() }; break;
      case 'fielders': {
        const f = this.pickFielderMoment();
        if (f) return { dip: f.dip, begin: () => this.seqFielders(f) };
        break;
      }
      case 'shadow': if (this.striker) return { dip: this.striker.homeDist > 4, begin: () => this.seqShadow() }; break;
      default: break;
    }
    return { dip: !!this.striker && this.striker.homeDist > 4, begin: () => this.seqBatter() };
  }

  fieldSettled() {
    for (const f of this.fielders) if (!f.settled) return false;
    return !this.keeper || this.keeper.homeDist < 0.5;
  }

  /** The field can be watched moving from where everyone is when nobody has far to go. */
  fieldInReach() {
    for (const a of this.fielders) if (a.homeDist > 14) return false;
    return !this.keeper || this.keeper.homeDist < 6;
  }

  /** Starts the sequence: dipped = the screen is dark, so players can be placed for it. */
  begin(dipped) {
    this.t0 = this.T;
    this.dipped = dipped;
    if (dipped) for (const a of this.agents) this.stage(a, this.seq.budget || 2.6);
    this.seq.begin();
    if (dipped) this.cams.set('scripted', {}, true);
    for (const a of this.agents) if (!a.scripted) a.look = a.home.watch ? 'watch' : null;
  }

  /**
   * Placed while the screen is dark: within an easy walk of his place (budget seconds), on the way there from where
   * he was, so he can still be seen walking in. Someone not on the field last ball comes in from a little way off.
   */
  stage(a, budget) {
    if (a.scripted) return;
    const H = a.home;
    a.task = null; a.path = null;   // set off again from where he's put
    if (!a.fromSnap) {
      if (a.kind === 'fielder' || a.kind === 'keeper') {
        const ang = Math.atan2(H.x, H.z - 9) + this.rng.range(-0.6, 0.6);
        const r = this.rng.range(1.5, 3.6);
        a.x = H.x + Math.sin(ang) * r; a.z = H.z + Math.cos(ang) * r;
        a.yaw = Math.atan2(H.x - a.x, H.z - a.z);
      } else { a.x = H.x; a.z = H.z; a.yaw = H.yaw; }
      a.clip = H.clip;
      return;
    }
    const d = a.homeDist;
    const reach = PACES.walk * budget * this.rng.range(0.3, 0.8);
    if (d > reach) {
      const k = reach / d;
      a.x = H.x + (a.x - H.x) * k; a.z = H.z + (a.z - H.z) * k;
      a.yaw = Math.atan2(H.x - a.x, H.z - a.z);
    }
  }

  // ---------------------------------------------------------------- sequences
  // Each one gives the subjects their tasks, the shots (times from now), the caption and when to go back to play.

  /** The batter's routine at the crease: gloves, helmet, a tap of the pitch, or a step away to look at the bowler. */
  seqBatter() {
    const s = this.striker;
    if (!s) return this.seqField();
    const H = s.home, t = [];
    const v = pickVariant(this.rng, ['gloves', 'helmet', 'tap', 'stepAway'], this.mem.batter);
    this.mem.batter = v;
    if (this.dipped) this.place(s, H.x, H.z, H.yaw);
    else if (s.homeDist > 0.4) t.push({ go: [H.x, H.z], pace: 'walk', face: H.yaw });
    if (v === 'gloves') t.push({ act: 'b_gloves', blend: 0.45, look: null });
    else if (v === 'helmet') t.push({ act: 'b_helmet', blend: 0.45, look: null });
    else if (v === 'tap') t.push({ go: [H.x + 0.15, H.z - 0.9], pace: 'walk', face: Math.PI }, { act: 'b_tap', rate: 1.15, blend: 0.4 }, { go: [H.x, H.z], pace: 'walk', face: H.yaw });
    else t.push({ go: [H.x - 0.55, H.z + 0.55], pace: 'walk', face: Math.PI }, { hold: 'b_ease', dur: 0.9, blend: 0.45, look: this.bowler }, { go: [H.x, H.z], pace: 'walk', face: H.yaw });
    this.script(s, t, true);
    this.shotList([{ at: SETTLE, blend: MOVE_IN, make: (S, u, dt) => this.batterClose(s, dt, { dist: 3.4, side: 0.55, fov: 27 }) }]);
    this.fieldCaption();
    this.ret = { min: this.t0 + SETTLE + MOVE_IN + 0.5, max: this.t0 + 7, until: () => !s.busy && s.settled };
  }

  /** The batter rehearses a shot: picks the bat up, plays it slowly, holds the finish and settles again. */
  seqShadow() {
    const s = this.striker, H = s.home, t = [];
    const shot = pickVariant(this.rng, ['defend', 'straightDrive', 'coverDrive', 'punch', 'flick'], this.mem.shadow);
    this.mem.shadow = shot;
    if (this.dipped) this.place(s, H.x, H.z, H.yaw);
    else if (s.homeDist > 0.4) t.push({ go: [H.x, H.z], pace: 'walk', face: H.yaw });
    t.push({ act: 'stance', dur: 0.3, blend: 0.4, face: H.yaw, look: null },
      { act: 'trigger', dur: 0.45, rate: 1.25, blend: 0.2 },
      { act: 'backlift', dur: 0.34, blend: 0.15 },
      { act: 'shot_' + shot, rate: 0.62, dur: 1.15, blend: 0.15 },
      { act: 'stance', dur: 0.3, blend: 0.6 });
    this.script(s, t, true);
    this.shotList([{ at: SETTLE, blend: MOVE_IN, make: (S, u, dt) => this.batterClose(s, dt, { dist: 4.5, side: 0.8, fov: 30, h: 1.35, y: 1.05 }) }]);
    this.fieldCaption();
    this.ret = { min: this.t0 + SETTLE + MOVE_IN + 0.5, max: this.t0 + 7, until: () => !s.busy && s.settled };
  }

  /** The bowler and the keeper meet beside the pitch: the bowler explains, points at a spot, the keeper answers. */
  seqChat() {
    const b = this.bowler, k = this.keeper;
    const cz = this.kind === 'spin' ? 4.2 : 3.2, cx = 2.55;
    this.place(b, cx, cz - 0.7, 0);
    this.place(k, cx + 0.08, cz + 0.7, Math.PI);
    b.clip = 'talk'; k.clip = 'listen';
    this.script(b, [{ act: 'talk', dur: 0.85, look: k }, { act: 'point', look: [cx - 1.9, 0.2, cz + 3.5] }, { act: 'talk', dur: 0.3, from: 1.2, look: k }], true);
    this.script(k, [{ hold: 'listen', dur: 1.05, look: b }, { act: 'reply', look: b }, { hold: 'listen', dur: 0.2, look: b }], true);
    this.shotList([{ at: 0, cut: true, make: (S, u, dt) => this.pairShot(b, k, dt, { dist: 4.7, fwd: 1.3, fov: 30 }) }]);
    this.fieldCaption(0.5);
    // back to play once they've parted and walked out of the picture (or soon after)
    this.ret = { min: this.t0 + 2.75, max: this.t0 + 3.3, until: () => !b.seen && !k.seen };
  }

  /** The bowler walks back to his mark polishing the ball, turns, and looks it over, rehearses or waves a fielder. */
  seqBowler() {
    const b = this.bowler, H = b.home;
    const v = pickVariant(this.rng, ['inspect', 'shadow', 'signal', 'polish'], this.mem.bowler);
    this.mem.bowler = v;
    this.place(b, H.x + 0.2, H.z + 1.4, Math.PI);
    b.clip = 'walkPolish';
    const t = [{ go: [H.x, H.z], clip: 'walkPolish', face: H.yaw, look: null }];
    if (v === 'inspect') t.push({ act: 'bw_inspect', rate: 1.2, blend: 0.35 });
    else if (v === 'shadow') t.push({ act: 'bw_shadow', rate: 1.15, blend: 0.35 });
    else if (v === 'signal') t.push({ act: 'bw_signal', rate: 1.2, blend: 0.35, look: this.signalTarget() });
    else t.push({ hold: 'polish', dur: 1.3, blend: 0.35, look: 'watch' });
    this.script(b, t, true);
    this.shotList([{ at: 0, cut: true, make: (S, u, dt) => this.bowlerSide(b, dt) }]);
    this.fieldCaption(0.4);
    this.ret = { min: this.t0 + 1.5, max: this.t0 + 5.5, until: () => !b.busy && b.settled };
  }

  /** Fielders between balls: two team-mates bump fists, one stretches, or the keeper claps his gloves. */
  pickFielderMoment() {
    const v = pickVariant(this.rng, ['pair', 'stretch', 'keeper'], this.mem.fielders);
    if (v === 'keeper' && this.keeper) return { v, a: this.keeper, dip: this.keeper.homeDist > 2.5 };
    const ring = this.fielders.filter(f => Math.hypot(f.home.x, f.home.z) < DEEP);
    if (v === 'pair') {
      let best = null;
      for (let i = 0; i < ring.length; i++) for (let j = i + 1; j < ring.length; j++) {
        const d = Math.hypot(ring[i].home.x - ring[j].home.x, ring[i].home.z - ring[j].home.z);
        if (d > 1.2 && d < 10 && (!best || d < best.d)) best = { d, a: ring[i], b: ring[j] };
      }
      if (best) return { v, a: best.a, b: best.b, dip: true };
    }
    const near = ring.filter(f => f.homeDist < 2.5 && Math.hypot(f.home.x, f.home.z - 9) > 14);
    const a = near.length ? this.rng.pick(near) : ring.length ? this.rng.pick(ring) : null;
    return a ? { v: 'stretch', a, dip: a.homeDist > 2.5 } : null;
  }

  seqFielders(f) {
    this.mem.fielders = f.v;
    const a = f.a, H = a.home;
    if (f.v === 'pair') {
      const b = f.b;
      const mx = (a.home.x + b.home.x) / 2, mz = (a.home.z + b.home.z) / 2;
      const d = Math.hypot(b.home.x - a.home.x, b.home.z - a.home.z), ux = (b.home.x - a.home.x) / d, uz = (b.home.z - a.home.z) / d;
      this.place(a, mx - ux * 0.56, mz - uz * 0.56, Math.atan2(ux, uz));
      this.place(b, mx + ux * 0.56, mz + uz * 0.56, Math.atan2(-ux, -uz));
      this.script(a, [{ act: 'bump', blend: 0.3, look: b }, { act: 'clap', blend: 0.3, look: null }], true);
      this.script(b, [{ act: 'bump', blend: 0.3, look: a }, { hold: 'standField', dur: 0.5, look: null }], true);
      this.shotList([{ at: 0, cut: true, make: (S, u, dt) => this.pairShot(a, b, dt, { dist: 5.2, fwd: 0.6, fov: 30 }) }]);
      this.ret = { min: this.t0 + 2.2, max: this.t0 + 4.8, until: () => !a.busy && !b.busy && a.settled && b.settled };
    } else if (f.v === 'keeper') {
      if (f.dip) this.place(a, H.x, H.z, H.yaw);
      this.script(a, [{ go: [H.x, H.z], pace: 'walk', face: H.yaw }, { act: 'clap', blend: 0.3, look: 'watch' }, { hold: 'standField', dur: 0.3 }], true);
      this.shotList([{ at: f.dip ? 0 : SETTLE, cut: f.dip, blend: MOVE_IN, make: (S, u, dt) => this.keeperFront(a, dt) }]);
      this.ret = { min: this.t0 + 1.8, max: this.t0 + 5, until: () => !a.busy };
    } else {
      if (f.dip) this.place(a, H.x, H.z, H.yaw);
      const v = this.rng.chance(0.5) ? 'stretchUp' : 'stretchSide';
      this.script(a, [{ go: [H.x, H.z], pace: 'walk', face: H.yaw }, { act: v, blend: 0.4, look: null }], true);
      this.shotList([{ at: f.dip ? 0 : SETTLE, cut: f.dip, blend: MOVE_IN, make: (S, u, dt) => this.fielderMedium(a, dt) }]);
      this.ret = { min: this.t0 + 1.8, max: this.t0 + 5.5, until: () => !a.busy };
    }
    this.fieldCaption(0.4);
  }

  /** The field changing: a high view over the bowler's end of the batter's half as the fielders walk to new places. */
  seqField() {
    this.shotList([{ at: SETTLE, blend: 1.05, make: (S, u) => this.fieldWide(u) }]);
    this.fieldCaption(0.5, true);
    this.ret = { min: this.t0 + SETTLE + 1.05 + 1.2, max: this.t0 + 3.7, until: () => this.fieldSettled() };
  }

  /** A new over: a wide view of the field setting, then the new bowler walking back to his mark. */
  seqNewOver() {
    const b = this.bowler, H = b.home;
    this.place(b, H.x + 0.3, H.z + 2.5, Math.PI);
    b.clip = 'walkPolish';
    const v = pickVariant(this.rng, ['inspect', 'polish', 'shadow'].filter(x => x !== this.mem.bowler), this.mem.over);
    this.mem.over = v;
    const t = [{ go: [H.x, H.z], clip: 'walkPolish', face: H.yaw, look: null }];
    t.push(v === 'inspect' ? { act: 'bw_inspect', rate: 1.2, blend: 0.35 } : v === 'shadow' ? { act: 'bw_shadow', rate: 1.15, blend: 0.35 } : { hold: 'polish', dur: 1.1, blend: 0.35, look: 'watch' });
    this.script(b, t, true);
    const k = this.keeper;
    if (k && !k.scripted) {
      // the keeper walks the last few steps to his place and claps his gloves together
      const kh = k.home;
      if (k.homeDist < 1.5) { k.x = kh.x + 1.6; k.z = kh.z - 2.6; k.yaw = Math.atan2(kh.x - k.x, kh.z - k.z); }
      this.script(k, [{ go: [kh.x, kh.z], pace: 'walk', face: kh.yaw }, { act: 'clap', blend: 0.3, look: 'watch' }], false);
    }
    this.shotList([
      { at: 0, cut: true, make: (S, u) => this.establishing(u) },
      { at: 1.5, blend: 0.85, make: (S, u, dt) => this.bowlerSide(b, dt) },
    ]);
    const o = this.info.over;
    if (o) this.cap = { main: o.main, sub: o.sub, kind: 'over', from: this.T + 0.35, to: this.T + 3.4 };
    this.ret = { min: this.t0 + 2.8, max: this.t0 + 5.5, until: () => !b.busy && b.settled };
  }

  /** A new batter walks out to the crease, looking round the field, marks his guard and settles into his stance. */
  seqNewBatter() {
    const n = this.newcomer, H = n.home;
    const atStriker = n.kind === 'striker';
    const sx = H.x - 3.4, sz = H.z + (atStriker ? 1.35 : -1.35);
    this.place(n, sx, sz, Math.atan2(H.x - sx, H.z - sz));
    n.clip = 'walkBat';
    const scan = this.fielders.length ? this.rng.pick(this.fielders) : null;
    const t = [{ go: [H.x, H.z], pace: 'brisk', look: scan }];
    if (atStriker) t.push({ act: 'b_tap', rate: 1.2, blend: 0.4, face: H.yaw === Math.PI / 2 ? Math.PI : H.yaw, look: null }, { act: 'stance', dur: 0.3, face: H.yaw, blend: 0.45 });
    else t.push({ hold: 'waitBat', dur: 0.4, face: H.yaw, blend: 0.4, look: 'watch' });
    this.script(n, t, true);
    const shots = [{ at: 0, cut: true, make: (S, u, dt) => this.walkIn(n, dt) }];
    if (atStriker) shots.push({ at: 2.0, blend: 0.9, make: (S, u, dt) => this.batterClose(n, dt, { dist: 3.4, side: 0.55, fov: 27 }) });
    this.shotList(shots);
    const o = this.info.batter;
    if (o) this.cap = { main: o.main, sub: o.sub, kind: 'batter', from: this.T + 0.4, to: this.T + 3.6 };
    this.ret = { min: this.t0 + 2.2, max: this.t0 + 6.5, until: () => !n.busy && n.settled };
  }

  /** Caption for a field change (or a powerplay starting or ending) shown alongside another moment. */
  fieldCaption(from = SETTLE + 0.5, featured = false) {
    const f = this.info.field;
    if (!f || (!f.changed && !featured)) return;
    this.cap = { main: f.main, sub: f.sub, kind: 'field', from: this.T + from, to: this.T + from + 2.6 };
  }

  /** A fielder to wave into place: one in the ring, on the bowler's half. */
  signalTarget() {
    const c = this.fielders.filter(f => f.home.z < 0 && Math.hypot(f.home.x, f.home.z) < DEEP);
    return c.length ? this.rng.pick(c) : 'watch';
  }

  // ---------------------------------------------------------------- shots (delivery frame; write into this.S)
  setShot(pos, target, fov) {
    const S = this.S;
    S.pos[0] = pos[0]; S.pos[1] = pos[1]; S.pos[2] = pos[2];
    S.target[0] = target[0]; S.target[1] = target[1]; S.target[2] = target[2];
    S.fov = fov;
  }
  set6(px, py, pz, tx, ty, tz, fov) {
    const S = this.S;
    S.pos[0] = px; S.pos[1] = py; S.pos[2] = pz; S.target[0] = tx; S.target[1] = ty; S.target[2] = tz; S.fov = fov;
  }

  /** Follow a player (or the middle of two) with a smoothed point, like a camera operator panning. */
  track(dt, a, b = null, rate = 3) {
    const t = this.trk;
    const x = b ? (a.x + b.x) / 2 : a.x, z = b ? (a.z + b.z) / 2 : a.z;
    if (t.a !== a) { t.a = a; t.x = x; t.z = z; }
    const k = 1 - Math.exp(-rate * Math.max(dt, 0));
    t.x += (x - t.x) * k; t.z += (z - t.z) * k;
    return t;
  }

  /** A: the batter in a medium close-up, from in front and a little towards the bowler, moving with him. */
  batterClose(a, dt, { dist = 3.4, side = 0.55, fov = 27, h = 1.5, y = 1.32 } = {}) {
    const t = this.track(dt, a, null, 2.4);
    const az = a.home.yaw + side;
    this.set6(t.x + Math.sin(az) * dist, h, t.z + Math.cos(az) * dist, t.x, y, t.z, fov);
  }

  /** B: two players from the side, a little in front of the first (whose face we see), medium-wide. */
  pairShot(a, b, dt, { dist = 4.8, fwd = 1.2, fov = 30 } = {}) {
    const t = this.track(dt, a, b, 2);
    if (!this.pairAxis || this.pairAxis.a !== a) {
      const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
      const ux = dx / l, uz = dz / l;
      let nx = uz, nz = -ux;
      const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
      if (nx * mx + nz * (mz - 0) < 0) { nx = -nx; nz = -nz; }   // from the side away from the middle
      this.pairAxis = { a, cx: mx + nx * dist + ux * fwd, cz: mz + nz * dist + uz * fwd };
    }
    this.set6(this.pairAxis.cx, 1.55, this.pairAxis.cz, t.x, 1.22, t.z, fov);
  }

  /** C: high over the bowler's end, the batter's half of the field below (the run-up out of the picture). */
  fieldWide(u) {
    this.set6(-2.5 + u * 0.3, 23 - u * 0.25, -9.5, 0, 0, 21, 52);
  }

  /** D: the bowler side-on, tracked as he walks back to his mark and turns. */
  bowlerSide(a, dt) {
    const t = this.track(dt, a, null, 3.5);
    this.set6(t.x + 4.4, 1.45, t.z - 0.5, t.x, 1.2, t.z, 30);
  }

  /** Over the ground from behind the bowler's end on the off side, drifting in (the bowler's mark in the corner). */
  establishing(u) {
    const k = Math.min(1, u / 3);
    this.set6(21 - 2 * k, 12.5 - 0.8 * k, -44 + 3 * k, -2, 0, 0, 40);
  }

  /** The new batter walking in, the camera backing away in front of him. */
  walkIn(a, dt) {
    const t = this.track(dt, a, null, 4);
    if (!this.walkAxis || this.walkAxis.a !== a) {
      const dx = a.home.x - a.x, dz = a.home.z - a.z, l = Math.hypot(dx, dz) || 1;
      this.walkAxis = { a, ux: dx / l, uz: dz / l };
    }
    const { ux, uz } = this.walkAxis;
    this.set6(t.x + ux * 3.9 - uz * 1.4, 1.45, t.z + uz * 3.9 + ux * 1.4, t.x, 1.25, t.z, 32);
  }

  /** The keeper from in front and to the off side. */
  keeperFront(a, dt) {
    const t = this.track(dt, a);
    this.set6(a.home.x + 2.0, 1.3, a.home.z - 3.4, t.x, 1.05, t.z, 30);
  }

  /** A fielder from the middle side of him, the crowd behind. */
  fielderMedium(a, dt) {
    const t = this.track(dt, a);
    const H = a.home, l = Math.hypot(H.x, H.z - 2) || 1, ix = -H.x / l, iz = -(H.z - 2) / l;
    this.set6(H.x + ix * 5.2 - iz * 1.4, 1.45, H.z + iz * 5.2 + ix * 1.4, t.x, 1.3, t.z, 33);
  }

  shotList(list) {
    this.shots = list.map(s => ({ ...s, at: this.T + s.at }));
    // under a dip the picture comes back on the first shot (nothing to move from)
    if (this.dipped && this.shots.length) Object.assign(this.shots[0], { at: this.T, cut: true });
    this.shotIdx = -1;
  }

  updateShots(dt) {
    if (this.phase !== 'main') return;
    let i = this.shotIdx;
    while (i + 1 < this.shots.length && this.T >= this.shots[i + 1].at) i++;
    if (i !== this.shotIdx) {
      this.shotIdx = i;
      const s = this.shots[i];
      s.t0 = this.T;
      this.trk.a = null;
      s.make(this.S, 0, 0);
      if (s.cut) this.cams.set('scripted', {}, true);
      else this.cams.transition(s.blend || MOVE_IN, { lead: 0.4 });   // turn to the subject, then travel
      return;
    }
    if (i >= 0) this.shots[i].make(this.S, this.T - this.shots[i].t0, dt);
  }

  // ---------------------------------------------------------------- back to play
  beginReturn() {
    this.phase = 'return';
    this.ready = true;
    this.retAt = this.T;
    // Anyone still on his way who'd be in the playing camera's picture and can't get there in the time it takes
    // to move back: the picture dips instead, and everyone is put in place.
    if (this.lateForPlay().length) {
      this.startDip(() => {
        for (const a of this.agents) this.snapHome(a);
        this.cams.set(this.back.mode, this.back.opts, true);
      });
    } else {
      this.cams.set(this.back.mode, this.back.opts);
      this.cams.transition(MOVE_OUT, { lead: -0.35 });   // pull back still on the subject, then look down the pitch
    }
  }

  lateForPlay() {
    const pose = this.cams.poseOf(this.back.mode, this.back.opts, { frameYaw: this.frame.rotation.y, bowler: this.view.sim.bowler });
    const c = this.probe;
    c.fov = pose.fov; c.aspect = this.camera.aspect; c.near = this.camera.near; c.far = this.camera.far;
    c.position.set(pose.pos[0], pose.pos[1], pose.pos[2]);
    c.lookAt(pose.target[0], pose.target[1], pose.target[2]);
    c.updateProjectionMatrix(); c.updateMatrixWorld();
    const f = new THREE.Frustum().setFromProjectionMatrix(_m.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse));
    const out = [];
    for (const a of this.agents) {
      if (a.settled) continue;
      const left = a.homeDist / PACES.walk + (a.busy ? 1.2 : 0);
      if (left <= MOVE_OUT + 0.25) continue;
      this.frame.localToWorld(_v.set(a.x, 0.9, a.z));
      const hv = this.frame.localToWorld(_w.set(a.home.x, 0.9, a.home.z));
      if (f.intersectsSphere(_sph.set(_v, 1.3)) || f.intersectsSphere(_sph.set(hv, 1.3))) out.push(a);
    }
    return out;
  }

  checkDone() {
    if (this.dipEv || this.cams.moving) return;
    const late = this.agents.filter(a => !a.settled);
    if (!late.length) { this.done = true; return; }
    // nearly there: wait for them (those out of the picture hurry); much later than planned, put them in place
    if (this.T - this.retAt > MOVE_OUT + MAX_EXTRA) { for (const a of late) this.snapHome(a); this.done = true; }
  }

  snapHome(a) {
    const H = a.home;
    a.x = H.x; a.z = H.z; a.yaw = H.yaw;
    a.tasks.length = 0;
    a.task = { hold: null, home: true, auto: true, started: false };
    a.clip = H.clip; a.ct = 0; a.blend = 0.25; a.faceTo = null;
    a.look = H.watch ? 'watch' : null;
  }

  // ---------------------------------------------------------------- the dip to dark
  startDip(onPeak, delay = 0) {
    this.dipEv = { t0: this.T + delay, onPeak, peaked: false };
  }

  updateDip() {
    const e = this.dipEv;
    if (!e) return;
    const u = this.T - e.t0;
    if (u < 0) return;
    if (u < DIP_OUT) this.dipA = ease(u / DIP_OUT);
    else if (!e.peaked) { this.dipA = 1; e.peaked = true; e.onPeak(); }
    else if (u < DIP_OUT + DIP_HOLD) this.dipA = 1;
    else {
      this.dipA = 1 - ease((u - DIP_OUT - DIP_HOLD) / DIP_IN);
      if (this.dipA <= 0) { this.dipA = 0; this.dipEv = null; }
    }
  }

  // ---------------------------------------------------------------- players
  /** Who the camera can see now: anyone else catches up (and everyone while the picture is dark). */
  updateSeen() {
    const cam = this.camera;
    cam.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(_m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const dark = this.dipA > 0.97;
    const f = Math.tan(cam.fov * Math.PI / 360) * 2;
    for (const a of this.agents) {
      this.frame.localToWorld(_v.set(a.x, 0.9, a.z));
      a.seen = !dark && this.frustum.intersectsSphere(_sph.set(_v, 1.3));
      if (!a.seen) { a.k = CATCH_UP; continue; }
      const px = 1.8 * this.viewH / (Math.max(1, _v.distanceTo(cam.position)) * f);
      a.k = !a.scripted && px < TINY_PX ? 1.9 : 1;
    }
  }

  /** Put a player where a shot needs him (only while the picture is dark). */
  place(a, x, z, yaw) {
    a.x = x; a.z = z; a.yaw = yaw; a.scripted = true;
  }

  script(a, tasks, scripted) {
    a.tasks = tasks;
    a.task = null;
    a.scripted = a.scripted || scripted;
  }

  homeTask(a) {
    const d = a.homeDist;
    // fielders jog to a far-off place; the bowler walks back to his mark and the batters to their creases
    if (d > 0.04) return { go: [a.home.x, a.home.z], pace: d > 9 && (a.kind === 'fielder' || a.kind === 'keeper') ? 'jog' : 'walk', face: a.home.yaw, auto: true };
    return { hold: null, home: true, auto: true };
  }

  advance(a, dt) {
    for (let i = 0; i < 4; i++) {
      if (!a.task) { a.task = a.tasks.shift() || this.homeTask(a); a.task.started = false; }
      if (!this.run(a, a.task, dt)) break;
      a.task = null;
      dt = 0;
    }
    // turning on the spot
    if (a.faceTo != null && !a.path?.length) {
      const d = wrap(a.faceTo - a.yaw), step = TURN * a.k * Math.max(dt, 0.016);
      a.yaw = Math.abs(d) <= step ? a.faceTo : a.yaw + Math.sign(d) * step;
      if (a.yaw === a.faceTo) a.faceTo = null;
    }
  }

  /** Run one task for a frame: true when it's finished. */
  run(a, task, dt) {
    if (!task.started) {
      task.started = true;
      if ('look' in task) a.look = task.look;
      if (task.go) {
        a.path = this.route(a, task.go[0], task.go[1]);
        a.speed = PACES[task.pace || 'walk'];
        const clip = task.clip || this.moveClip(a, task.pace);
        if (clip !== a.clip) { a.clip = clip; a.blend = 0.3; }
        a.faceTo = null;
      } else {
        const name = task.home ? this.homeClip(a) : (task.act || task.hold);
        if (task.home) { a.look = a.home.watch ? 'watch' : null; a.faceTo = a.home.yaw; }
        a.clip = name; a.ct = task.from || 0; a.blend = task.blend ?? 0.35;
        if (task.face != null) a.faceTo = task.face;
        const c = getClip(name);
        task.end = task.home ? Infinity : this.T + (task.dur ?? Math.max(0.1, (c.dur - (task.from || 0)) / (task.rate || 1)));
      }
    }
    if (task.go) {
      const v = a.speed * a.k;
      let rem = v * dt;
      while (a.path.length && rem > 0) {
        const w = a.path[0], dx = w[0] - a.x, dz = w[1] - a.z, d = Math.hypot(dx, dz);
        if (d <= rem) { a.x = w[0]; a.z = w[1]; rem -= d; a.path.shift(); }
        else { a.x += dx / d * rem; a.z += dz / d * rem; rem = 0; }
      }
      a.ct += dt * (a.speed / (CLIP_SPEED[a.clip] || 1.3)) * Math.min(a.k, 2);
      if (a.path.length) {
        const w = a.path[0], want = Math.atan2(w[0] - a.x, w[1] - a.z), d = wrap(want - a.yaw), step = TURN * 1.5 * a.k * dt;
        a.yaw += Math.abs(d) <= step ? d : Math.sign(d) * step;
        return false;
      }
      // there: turn to face the way he's wanted, stepping round if it's far
      if (task.face == null) return true;
      const d = wrap(task.face - a.yaw);
      if (Math.abs(d) < 0.45) { a.faceTo = task.face; return true; }
      a.yaw += Math.sign(d) * Math.min(Math.abs(d), TURN * a.k * dt);
      a.ct -= dt * 0.4 * (a.speed / (CLIP_SPEED[a.clip] || 1.3));   // a slower step while turning
      return false;
    }
    if (task.home) {
      const want = this.homeClip(a);
      if (want !== a.clip) { a.clip = want; a.blend = 0.45; }
      a.ct += dt;
      return false;
    }
    a.ct += dt * (task.rate || 1);
    return this.T >= task.end;
  }

  homeClip(a) { return this.ready || !RELAX[a.home.clip] ? a.home.clip : RELAX[a.home.clip]; }

  moveClip(a, pace) {
    if (pace === 'jog') return a.isBatter ? 'runBat' : 'jog';
    if (a.isBatter) return 'walkBat';
    if (a.kind === 'bowler') return 'walkBall';
    return 'walk';
  }

  /** A path to (x, z) that steps round the stumps and the batters and umpire standing at their places. */
  route(a, x, z) {
    const sx = a.x, sz = a.z, dx = x - sx, dz = z - sz, L = Math.hypot(dx, dz);
    if (L < 1.5) return [[x, z]];
    const ux = dx / L, uz = dz / L;
    let worst = null;
    for (const o of this.obstacles) {
      if (o.a === a) continue;
      const t = (o.x - sx) * ux + (o.z - sz) * uz;
      if (t < 0.4 || t > L - 0.4) continue;
      const px = sx + ux * t, pz = sz + uz * t, d = Math.hypot(o.x - px, o.z - pz);
      if (d < o.r && (!worst || t < worst.t)) worst = { o, t, px, pz };
    }
    if (!worst) return [[x, z]];
    const { o } = worst;
    let nx = worst.px - o.x, nz = worst.pz - o.z;
    const nl = Math.hypot(nx, nz);
    if (nl < 1e-3) { nx = -uz; nz = ux; } else { nx /= nl; nz /= nl; }
    return [[o.x + nx * (o.r + 0.3), o.z + nz * (o.r + 0.3)], [x, z]];
  }
}
