// Draws a DeliverySim: maps simulation actors to animated PlayerModels in the delivery frame,
// shows the ball, its shadow and trail, the pitch marker and the bowling aim marker,
// and records frames for instant replays. It never changes the simulation.
import * as THREE from 'three';
import { PlayerModel } from './PlayerModel.js';
import { CONTACT_T, RELEASE_T, TAKE_CT, TRIGGER_LEAD, BEATEN_AT, BEATEN_OF, PHYSICAL_CLIPS, ANCHORED_CLIPS, copyPose, emptyPose } from './Animations.js';
import { strikerGazeAt, gazeHold } from './Gaze.js';
import { turnToward, shotClipTime, retimedClipTime, retimedAimTime } from './Motion.js';
import { PITCH } from '../game/BallPhysics.js';
import { lengthDef } from '../game/PhysicsConfig.js';
import { BATTER_X, STANCE_Z } from '../game/ShotModel.js';
import { takeYaw } from '../game/DeliverySim.js';
import { signalAt, APPEAL_WAIT } from '../game/UmpireSignals.js';
import { contactMode } from '../game/ContactMode.js';
import { shotClipFor, shotRate, batOffset } from '../game/SwingAim.js';
export { batOffset };

// An appeal (Animations.js 'appeal'): the arms are fully up APPEAL_HELD into the clip and take APPEAL_DOWN to come
// down; the fielders react ANSWER_REACT after the umpire starts his signal.
const APPEAL_HELD = 0.95, APPEAL_DOWN = 0.65, ANSWER_REACT = 0.15;
// How each kind of take is animated (see Animations.js TAKE_CT for when the hands meet the ball).
const TAKE_CLIP = { catchHigh: 'takeHigh', catchChest: 'takeChest', catchLow: 'takeLow', pickup: 'takePickup', barrier: 'takeBarrier' };
import { ballMaterial, setBallLook, registerBall } from './BallLook.js';
import { BallTrail, DustFX, BounceWatch, DUST } from './BallFX.js';

const _spinAxis = new THREE.Vector3(), _q = new THREE.Quaternion(), _cam = new THREE.Vector3(), _w = new THREE.Vector3();
// The ball is drawn at its real size (72 mm across) but never smaller than this radius on screen (CSS pixels), so it
// can still be followed from the far end and in wide shots; at most this many times its real size.
const BALL_R = 0.036, BALL_MODEL_R = 0.055, BALL_MIN_PX = 2.6, BALL_MAX_SCALE = 4.5;
const SEAM_UP = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);   // seam upright, along the pitch

// Clips in which a player stands and watches: the head follows the ball (see PlayerModel.setLook).
const WATCH_CLIPS = new Set(['ready', 'standField', 'crouch', 'umpire', 'waitBat', 'backUp', 'idle']);
const _look = new THREE.Vector3();
const _pose = {};
const _gazeP = new THREE.Vector3(), _gazeAt = { at: 0, w: 0 };
// Cross-fade (s) into each batting clip; others 0.3. The shot clips set their own (MatchView.onEvent).
const BAT_BLEND = { trigger: 0.18, backlift: 0.12, diveBat: 0.12, runBat: 0.22, beatenFront: 0.2, beatenBack: 0.2, celebrateBat: 0.3 };
/** Time constant (s) of a batter turning to a new facing. */
const TURN_TAU = 0.07;


export class MatchView {
  constructor(stadium, { shadows = true, quality = 'medium' } = {}) {
    this.stadium = stadium;
    this.quality = quality;
    this.frame = stadium.frame;
    this.shadows = shadows;
    this.models = new Map();
    this.active = new Set();
    this.view = new Map(); // per-actor view state
    this.recording = null;
    this.replay = null;
    // BatContact (P2): off unless ?batcontact=shadow|sync; then each shot's contact is predicted and recorded, never used
    // (loaded only then, so legacy batting loads none of it)
    const mode = contactMode();
    this.contactShadow = null;
    // sync and physical modes: the crease shuffle on a fixed clock, frozen at the shot into the track BatSweep shares
    // (CreaseShuffle; in physical mode the sim's own, PhysicalLaunch)
    this.tickShuffle = mode === 'sync' || mode === 'physical';
    // physical mode (P3B, experimental): the launcher MatchController hands each delivery (DeliverySim.launcher)
    this.launcher = null;
    this.contactReady = mode === 'legacy' ? Promise.resolve(null)
      : Promise.all([import('../game/ContactShadow.js'), mode === 'physical' ? import('../game/PhysicalLaunch.js') : null]).then(([M, PL]) => {
        this.contactShadow = new M.ContactShadow({ mode });
        this.contactShadow.warmMs = this.contactShadow.warm('fielder');   // every stroke's reach for the worn body, once
        // every hit met at its stroke's own speed on the swing as drawn (P3D-D2: PhysicalLaunch.GAME_INTENT); the
        // cover drive's, flick's and pull's faces anchored (P3D faces: Animations.ANCHORED_CLIPS)
        if (PL) this.launcher = new PL.PhysicalLaunch({ body: 'fielder', shape: 'model', intent: PL.GAME_INTENT, faces: 'anchored' });
        return this.contactShadow;
      });

    // Ball, shadow, streak and dust
    // Leather ball with a stitched seam (red for Tests, white otherwise), spinning in flight.
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(BALL_MODEL_R, 28, 18), ballMaterial());
    registerBall(this.ball, BALL_MODEL_R);   // becomes the 3D ball model (leather and stitching) once it's loaded
    this.ball.castShadow = false;
    this.ballSpin = 0;
    this.look = { whites: false, ball: 'white', wear: 0 };
    this.frame.add(this.ball);
    this.ballShadow = new THREE.Mesh(new THREE.CircleGeometry(0.06, 14).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.35, depthWrite: false }));
    this.frame.add(this.ballShadow);
    this.trail = new BallTrail(this.frame, { radius: BALL_R });
    this.dust = new DustFX(this.frame);
    this.bounces = new BounceWatch();
    this.camera = null; this.renderer = null;

    // Pitch marker (where the ball bounced)
    this.pitchMark = new THREE.Mesh(new THREE.RingGeometry(0.07, 0.11, 16).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.0, depthWrite: false }));
    this.pitchMark.position.y = 0.02;
    this.frame.add(this.pitchMark);

    // Bowling aim marker: bright red with a white rim, so it reads on the light pitch
    const AIM_RED = '#ff1f3d';
    const flat = (geo, color, opacity) => {
      const m = new THREE.Mesh(geo.rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false }));
      m.renderOrder = 3;
      return m;
    };
    const aim = new THREE.Group();
    aim.add(flat(new THREE.RingGeometry(0.34, 0.4, 40), '#ffffff', 0.95));
    aim.add(flat(new THREE.RingGeometry(0.22, 0.34, 40), AIM_RED, 1));
    aim.add(flat(new THREE.RingGeometry(0.16, 0.22, 40), '#ffffff', 0.9));
    aim.add(flat(new THREE.CircleGeometry(0.09, 20), AIM_RED, 1));
    aim.position.y = 0.025;
    aim.visible = false;
    this.aim = aim;
    this.frame.add(aim);
    // Band showing the selected length's pitching range
    this.band = flat(new THREE.PlaneGeometry(1, 1), AIM_RED, 0.2);
    this.band.renderOrder = 2;
    this.band.position.y = 0.02;
    this.band.visible = false;
    this.frame.add(this.band);

  }

  /** The camera the match is seen through (the streak turns to face it; the ball keeps a minimum size in it). */
  setCamera(camera, renderer) { this.camera = camera; this.renderer = renderer; }

  /** The camera's position in the delivery frame, or null. */
  cameraLocal() { return this.camera ? this.frame.worldToLocal(_cam.copy(this.camera.position)) : null; }

  /** Real size, or bigger when it would be smaller on screen than BALL_MIN_PX. */
  sizeBall() {
    let s = BALL_R / BALL_MODEL_R;
    const cam = this.camera, h = this.renderer?.domElement?.clientHeight;
    if (cam && h) {
      const d = this.ball.getWorldPosition(_w).distanceTo(cam.position);
      const px = BALL_R * h / (2 * Math.tan(cam.fov * Math.PI / 360) * Math.max(0.1, d));
      if (px < BALL_MIN_PX) s *= Math.min(BALL_MAX_SCALE, BALL_MIN_PX / px);
    }
    this.ball.scale.setScalar(s);
  }

  /** Dust where the ball bounced: pitch dust on the strip, a smaller, fainter puff on the grass. */
  bounceDust(b) {
    const onPitch = Math.abs(b.x) < 1.5 && Math.abs(b.z) < 11.6;
    const k = Math.min(1, b.vy / 7);
    if (k < 0.15) return;
    const p = { x: b.x, y: 0.03, z: b.z };
    if (onPitch) this.dust.burst(p, { count: Math.round(6 + 6 * k), spread: 0.5 + 0.6 * k, up: 0.35 + 0.5 * k, s0: 0.07, s1: 0.36 + 0.3 * k, life: 0.75 + 0.45 * k, alpha: 0.3 + 0.2 * k, color: DUST.pitch });
    else this.dust.burst(p, { count: Math.round(3 + 3 * k), spread: 0.35, up: 0.25, s0: 0.05, s1: 0.2 + 0.12 * k, life: 0.5, alpha: 0.1 + 0.08 * k, color: DUST.grass });
  }

  /** A puff for a moment in the recording (the bat meeting the ball, the stumps being hit). */
  fxPuff(kind, p) {
    if (kind === 'contact') this.dust.burst(p, { count: 4, spread: 0.6, up: 0.2, s0: 0.03, s1: 0.16, life: 0.3, alpha: 0.2, color: DUST.chalk });
    else if (kind === 'stumps') this.dust.burst(p, { count: 6, spread: 0.7, up: 0.45, s0: 0.05, s1: 0.32, life: 0.75, alpha: 0.2, color: DUST.pitch });
  }

  // ------------------------------------------------------------------ models
  /** Kit and ball for what's being played: { whites, ball: 'red' | 'white', wear 0..1 }. */
  setLook({ whites = false, ball = 'white', wear = 0 } = {}) {
    this.look = { whites: !!whites, ball, wear };
    setBallLook(ball, wear);
  }

  /** body: a rigged model to wear instead of the built-in body (see RiggedBody), e.g. 'fielder'. */
  modelFor(player, team, role, body = null) {
    const whites = this.look.whites && role !== 'umpire';
    const key = `${player?.id || role}:${role}${whites ? ':whites' : ''}${body ? ':' + body : ''}`;
    let m = this.models.get(key);
    if (!m) {
      m = new PlayerModel({ player, team, role, withBat: role === 'batter', shadows: this.shadows, quality: this.quality, whites });
      m.showBall = false;
      if (body) m.wearBody(body);
      this.models.set(key, m);
      this.frame.add(m.root);
    }
    return m;
  }

  hideAll() { for (const m of this.models.values()) m.root.visible = false; this.active.clear(); }

  /**
   * Where everyone on the field is now (world space), by player id: { x, z, yaw }. Taken before the next ball is
   * set up, so the players can walk from there to their places (the ends may change in between).
   */
  snapshot() {
    const out = new Map();
    const yaw0 = this.frame.rotation.y;
    for (const m of this.active) {
      if (!m.root.visible || !m.player?.id) continue;
      const p = m.root.getWorldPosition(_w);
      out.set(m.player.id, { x: p.x, z: p.z, yaw: m.root.rotation.y + yaw0 });
    }
    return out;
  }

  /**
   * Attach to a new delivery: decide which models are on the field. Batters, the bowler and the fielders wear the
   * player model and the keeper the keeper model, each in their team's kit (batterBody: null for built-in batters).
   */
  bind(sim, { battingTeam, bowlingTeam, batterBody = 'fielder' }) {
    this.sim = sim;
    this.hideAll();
    this.view.clear();
    const add = (actor, model, kind) => { model.root.visible = true; this.active.add(model); this.view.set(actor, { model, kind, clip: null, t0: 0 }); };
    for (const r of sim.runners) add(r, this.modelFor(r.player, battingTeam, 'batter', batterBody), r.id === sim.strikerP.id ? 'striker' : 'nonStriker');
    // physical mode: the sim works the striker's swing out with the body and bat drawn at the shot (as shadowSpec)
    if (sim.physical) {
      sim.physical.drawn = () => {
        const m = this.strikerModel();
        return m ? { body: m.body ? m.bodyName : null, shape: m.bat?.children.length > 2 ? 'model' : 'builtin' } : null;
      };
    }
    add(sim.bowler, this.modelFor(sim.bowler.player, bowlingTeam, 'fielder', 'fielder'), 'bowler');   // the fielder model, in this team's kit
    // In the nets it's just batter and bowler: no keeper, fielders or umpires.
    if (!sim.nets) {
      const keeper = this.modelFor(sim.keeper.player, bowlingTeam, 'keeper', 'keeper');   // the keeper model, in this team's kit
      keeper.setKeeperHelmet(sim.kind === 'spin');
      add(sim.keeper, keeper, 'keeper');
      for (const f of sim.fielders) add(f, this.modelFor(f.player, bowlingTeam, 'fielder', 'fielder'), 'fielder');
      add(sim.umpire, this.modelFor({ id: 'ump1', name: 'Umpire' }, null, 'umpire'), 'umpire');
      add(sim.legUmpire, this.modelFor({ id: 'ump2', name: 'Umpire' }, null, 'umpire'), 'legUmpire');
    }
    const bowlerModel = this.view.get(sim.bowler).model;
    bowlerModel.showBall = true;
    for (const m of this.active) if (m !== bowlerModel) m.showBall = false;
    this.stadium.resetStumps();
    this.trail.clear(); this.dust.clear(); this.bounces.reset();
    this.pitchMark.material.opacity = 0;
    this.bounceShown = false;
    this.shotView = null;
    this.deliverStart = null;
    this.releaseSeen = false;
    this.recording = { frames: [], start: null, done: false, stumps: [], fx: [], marks: {} };
    this.stumpBy = null;      // { id, t, end }: who is breaking the wicket with the ball, from when
    this.appeal = null;       // { t, denied }: the bowler and keeper appeal to the umpire (an LBW shout)
    for (const m of this.active) { m.setBatAim(null); m.setShuffle(null); }
    if (this.contactShadow) { this.contactShadow.pending = null; for (const m of this.active) m.contactHold = null; }
    this.update(0);
  }

  // ------------------------------------------------------------------ events from the sim
  onEvent(ev) {
    const sim = this.sim;
    if (!sim) return;
    switch (ev.type) {
      case 'shotStart': {
        // The swing is timed so the bat reaches the ball exactly when the sim has it meet the ball (tContact),
        // and aimed at where the ball is then: a hit ball leaves from the face of the bat.
        const lead = Math.max(0.05, ev.lead || 0.14);
        const tContact = ev.tContact ?? ev.t + lead;
        // physical mode (P3C): a clean hit's stroke as the sim plays it, with its own face (PHYSICAL_CLIPS, or
        // ANCHORED_CLIPS), and its swing re-timed (SwingTiming); else the legacy clip at the clip rate
        const D = sim.physical?.decision, legacy = shotClipFor(ev.shotId, ev.foot, ev.stepOut);
        const clip = D?.spec?.clip && (D.spec.clip === PHYSICAL_CLIPS[legacy] || D.spec.clip === ANCHORED_CLIPS[legacy]) ? D.spec.clip : legacy;
        const rate = shotRate(ev.shotId, ev.t, tContact);
        // the blend in from the backlift finishes well before contact, however late the shot was played
        const blend = Math.min(0.18, 0.4 * (tContact - ev.t) / (sim.deliveryScale || 1));
        // tEnd: when the eyes reach the point of contact (a leave: when the ball passes the bat)
        const tEnd = ev.shotId === 'leave' ? (sim.tBallAtBatter ?? tContact) : tContact;
        const retime = D?.spec?.clip === clip ? D.spec.retime ?? null : null;
        this.shotView = { clip, t0: ev.t, rate, retime, blend, foot: ev.shotId === 'sweep' ? 'front' : ev.foot, stepOut: !!ev.stepOut, planned: !!ev.outcome, tEnd };
        // sync mode: the feet's steps through the shot, fixed now (the guard stays where the shot was played from); in
        // physical mode the sim has frozen its own (the striker's feet are drawn from it)
        if (this.tickShuffle && !sim.physical) this.strikerModel()?.freezeShuffle((BATTER_X + (sim.guard || 0)) - BATTER_X, ev.t);
        this.aimStrikerShot(clip, tContact, !!ev.stepOut, ev.outcome, rate);
        if (this.contactShadow) this.shadowBegin(ev, tContact);
        break;
      }
      case 'timing': {
        // The sim has decided the contact: pull the bat off the line for a miss, onto an edge for an edge.
        const res = sim.shotResult, m = this.strikerModel();
        if (res && m?.batAim && !this.shotView?.planned) {   // a planned shot was aimed for its outcome from the start
          const miss = res.result === 'miss' ? [0, 0.13, -0.1]
            : res.result === 'edge' ? (res.edgeType === 'inside' ? [0, 0, 0.045] : [0, 0.01, -0.045]) : null;
          if (miss) { m.batAim.miss = miss; m.batAim.missT = CONTACT_T - 0.02; }
        }
        if (this.contactShadow) this.shadowSettle();
        break;
      }
      case 'stumpsHit': {
        const strength = ev.runout ? 0.8 : 1.2;
        this.stadium.breakStumps(ev.end, strength);
        this.recording?.stumps.push({ t: ev.t, end: ev.end, strength });   // replays break them at the same moment
        this.puff('stumps', { x: 0, y: 0.03, z: ev.end === 'striker' ? PITCH.half : -PITCH.half }, ev.t);
        break;
      }
      case 'contact': if (ev.p && !ev.edge) this.puff('contact', ev.p, ev.t); break;
      case 'breakStumps': this.stumpBy = { id: ev.by, t: ev.t, end: ev.end }; break;
      case 'appeal': this.appeal = { t: ev.t ?? sim.t, denied: !!ev.denied, answer: null }; break;
      // the umpire answers the shout at ev.at: the arms stay up till then (unless they have come down already)
      case 'decision': if (this.appeal && ev.at + ANSWER_REACT <= this.appealHold()) this.appeal.answer = ev.at; break;
      default: break;
    }
    // key moments for the replay director
    if (this.recording && ['release', 'contact', 'padHit', 'bodyHit', 'catch', 'boundary', 'wicket', 'stumpsHit', 'keeperCollect'].includes(ev.type)) {
      const m = this.recording.marks;
      if (m[ev.type] == null) m[ev.type] = ev.t ?? sim.t;
    }
  }

  // ------------------------------------------------------------------ BatContact shadow (P2): records only
  /** The striker's shot as BatSweep plays it: what the view holds now (a copy of the bat aim). */
  shadowSpec(m, sv, missed) {
    const a = m.batAim;
    const aim = a ? { ...a, d: a.d.slice(), miss: a.miss ? a.miss.slice() : null, footFix: a.footFix ? a.footFix.slice() : a.footFix } : null;
    const f = m.shuf?.applied, shuffle = m.shuffleTrack;
    return { clip: sv.clip, t0: sv.t0, rate: sv.rate, aim, x: m.root.position.x, z: m.root.position.z, yaw: m.root.rotation.y, scale: m.root.scale.x,
      missed, body: m.body ? m.bodyName : null, feet: !shuffle && f ? { L: f.L ? f.L.slice() : null, R: f.R ? f.R.slice() : null } : null, shuffle, retime: sv.retime ?? null };
  }

  /** At the shot's start: predict the swing as aimed (all of it for a planned shot or a leave). */
  shadowBegin(ev, tContact) {
    const S = this.contactShadow, m = this.strikerModel(), sim = this.sim, sv = this.shotView;
    S.pending = null;
    if (m) m.contactHold = null;
    if (!m || !sv || !m.bat || sim.tRelease == null || !sim.plan || !Number.isFinite(sv.t0)) return;
    const leave = ev.shotId === 'leave', planned = leave || !!ev.outcome;
    const spec = this.shadowSpec(m, sv, ev.outcome?.result === 'miss' && sv.clip !== 'shot_leave');
    const first = S.begin({ spec, path: sim.plan.path, tRelease: sim.tRelease, tContact, shape: m.bat.children.length > 2 ? 'model' : 'builtin', planned });
    this.shadowHold(m, first);
    if (leave) this.shadowHold(m, S.settle({ legacy: { result: 'leave' } }));
  }

  /** At the legacy contact: the rest of the swing as settled, and the record. */
  shadowSettle() {
    const S = this.contactShadow, m = this.strikerModel(), sv = this.shotView, res = this.sim.shotResult;
    if (!S.pending || !m || !sv) return;
    const final = this.shadowSpec(m, sv, res?.result === 'miss' && sv.clip !== 'shot_leave');
    const rec = S.settle({ final, legacy: res || { result: 'none' } });
    // physical mode: what the sim's launcher decided for this shot, beside the drawn swing's own contact
    const D = this.sim.physical?.decision;
    if (rec && D) rec.launch = { eligible: D.eligible, why: D.why, speed: D.launch?.speed ?? null, t: D.contact?.hit ? D.contact.t : null, zone: D.contact?.zone ?? null };
    this.shadowHold(m, rec);
  }

  /** Sync mode: a predicted contact outside the guards' window holds them off round it (BatGuard.guardWeights). */
  shadowHold(m, r) {
    if (this.contactShadow.mode === 'shadow' || !r || !r.hit || r.synced) return;
    m.contactHold = { clip: r.hitClip, ct: r.ct };
  }

  /** A puff now, kept for the replay. */
  puff(kind, p, t) {
    this.fxPuff(kind, p);
    this.recording?.fx.push({ t: t ?? this.sim.t, kind, p: { x: p.x, y: p.y, z: p.z } });
  }

  strikerModel() {
    for (const v of this.view.values()) if (v.kind === 'striker') return v.model;
    return null;
  }

  /**
   * Where the striker's root stands during a shot: at the crease, however far the shot takes the body (the clips carry
   * the stride and the charge down the pitch themselves, with the feet planted).
   */
  shotAnchorZ() { return STANCE_Z; }

  /**
   * Steer the striker's swing to where the ball will be at contact, for the outcome the sim has settled: the middle
   * of the bat on the ball, the ball on an edge, or the bat going past it (beaten, or out of reach).
   */
  aimStrikerShot(clip, tContact, stepOut, outcome = null, rate = 1) {
    const m = this.strikerModel(), sim = this.sim;
    if (!m || clip === 'shot_leave' || sim.tRelease == null) { m?.setBatAim(null); return; }
    m.setPosition(BATTER_X + (sim.guard || 0), this.shotAnchorZ(), Math.PI / 2);
    m.root.updateMatrixWorld(true);
    const ballAt = t => { const p = sim.plan.path.at(Math.max(0, t - sim.tRelease)).p; return m.root.worldToLocal(this.frame.localToWorld(new THREE.Vector3(p.x, p.y, p.z))); };
    const ball = ballAt(tContact);
    const k = 1 / (m.root.scale.x || 1);
    // physical mode (P3B): the sim has aimed the swing itself (PhysicalLaunch.plan, the calibrated aim) and found the
    // contact on it: draw exactly that aim, so the bat drawn is the one the ball met (a block, a miss: aimed below)
    const simAim = sim.physical?.decision?.aim;
    if (simAim && simAim.clip === clip) {
      m.setBatAim(clip, simAim.d.slice(), { t: simAim.t, sigma: simAim.sigma });
      if (simAim.twist) m.batAim.twist = simAim.twist;
      if (simAim.yaw) { m.batAim.yaw = simAim.yaw; if (simAim.pivot) m.batAim.pivot = simAim.pivot.slice(); }   // a contact intent's (P3D-D1)
      return;
    }
    // sync mode (BatContact, P3A): the swing aimed so the bat drawn meets the ball as the sim's outcome says, at its
    // contact time (ContactAim.planAim: the ball against the face or the edge, met where the bat can get to it, the
    // face turned to it if needed); a miss keeps the legacy clearance
    const plan = outcome?.result !== 'miss' && (this.contactShadow?.mode === 'sync' || this.contactShadow?.mode === 'physical') ? this.contactShadow.planAim(this.shadowSpec(m, this.shotView, false), outcome, sim, tContact, m) : null;
    if (plan) { m.aimShot(clip, ball, 0.95, plan.local, { along: plan.along, twist: plan.twist, passes: plan.passes }); return; }
    if (outcome?.result !== 'miss') {
      const off = batOffset(outcome);
      if (off) ball.add(new THREE.Vector3(...off).multiplyScalar(k));
      m.aimShot(clip, ball);
      return;
    }
    // A miss: the bat goes past the ball and no part of the blade may touch it on the way. Beaten, the swing is aimed
    // just inside and over the line of the ball; out of reach, it goes through on its own line. Either way the swing
    // is checked either side of contact and pushed away from the ball until the whole blade is clear.
    const nat = m.naturalSweet(clip);
    const target = outcome.reason === 'Out of reach' && nat ? nat.clone() : ball.clone().add(new THREE.Vector3(...batOffset(outcome)).multiplyScalar(k));
    let d = m.aimShot(clip, target);
    const clear = 0.18 * k, seg = new THREE.Vector3(), q = new THREE.Vector3();
    const closest = () => {
      let worst = null;
      for (let dc = -0.09; dc <= 0.0901; dc += 0.015) {
        const b = m.bladeAt(clip, CONTACT_T + dc);
        if (!b) break;
        const p = ballAt(tContact + dc / rate);
        seg.subVectors(b.toe, b.top);
        const u = Math.max(0, Math.min(1, q.subVectors(p, b.top).dot(seg) / seg.lengthSq()));
        const near = b.top.clone().addScaledVector(seg, u), dist = near.distanceTo(p);
        if (dist < clear && (!worst || dist < worst.d)) worst = { d: dist, dir: dist > 1e-4 ? near.sub(p).normalize() : new THREE.Vector3(0, 1, 0) };
      }
      return worst;
    };
    let restarted = false;
    for (let it = 0; it < 8; it++) {
      const w = closest();
      if (!w) break;
      if (d && Math.hypot(d[0], d[1], d[2]) > 0.94 && nat && !restarted) {
        // stretched as far as the swing goes: start again from its natural line
        restarted = true;
        target.copy(nat);
      } else target.addScaledVector(w.dir, clear - w.d + 0.01 * k);
      d = m.aimShot(clip, target);
    }
  }

  // ------------------------------------------------------------------ per-frame sync
  update(dt) {
    if (this.replay) { this.updateReplay(dt); return; }
    const sim = this.sim;
    if (!sim) return;
    if (this.director) {
      // Between balls (see BreakDirector): it moves the players; the ball stays in the bowler's hand.
      this.updateHolder();
      this.director.apply(this, dt);
      this.syncBall(dt);
      this.aim.visible = this.band.visible = false;
      return;
    }
    const t = sim.t;
    this.updateHolder();
    this.lookAt = this.watchPoint();
    for (const [actor, v] of this.view) this.syncActor(actor, v, t, dt);
    this.syncBall(dt);
    // Aim marker for the human bowler
    const showAim = sim.control.bowl === 'user' && (sim.phase === 'ready' || sim.phase === 'runup') && !this.aim.userHidden;
    this.aim.visible = showAim;
    this.band.visible = showAim;
    if (showAim) {
      const L = lengthDef(sim.spec.length);
      const z = L.range ? PITCH.half - sim.spec.target.len : PITCH.popping;   // full toss: aimed at the batter
      this.aim.position.set(sim.spec.target.x, 0.025, z);
      const s = 1 + Math.sin(t * 6) * 0.08;
      this.aim.scale.set(s, 1, s);
      const [a, b] = L.range || [-0.25, 0.25].map(v => PITCH.half - PITCH.popping + v);
      this.band.scale.set(2.2, 1, Math.max(0.3, b - a));
      this.band.position.set(0, 0.02, PITCH.half - (a + b) / 2);
    }
    this.record(t);
  }

  /** Show or hide the players and the ball (ball tracking shows only the pitch, stumps and the graphic). */
  setActorsVisible(on) {
    for (const m of this.active) m.root.visible = on && !(this.hideUmpire && m.player?.id === 'ump1');
    this.ball.visible = on && this.ball.visible;
    this.ballShadow.visible = on && this.ballShadow.visible;
    this.trail.mesh.visible = on && this.trail.mesh.visible;
    this.dust.points.visible = on && this.dust.points.visible;
    this.pitchMark.material.opacity = on ? this.pitchMark.material.opacity : 0;
  }

  /** What the players watch (world space): the ball once it's bowled, the striker before that. */
  watchPoint() {
    const sim = this.sim, b = sim.ball;
    const live = b?.p && b.state !== 'hand' && (sim.phase === 'flight' || sim.phase === 'inplay' || sim.phase === 'dead');
    const p = live ? b.p : { x: 0.3, y: 1.0, z: PITCH.half - 1.2 };
    return this.frame.localToWorld(_look.set(p.x, Math.max(0.1, p.y), p.z));
  }

  /**
   * Is the appeal on now (bowler, keeper and the close catchers)? The arms go up and stay up until the umpire
   * answers (a shout turned down while the ball is still live dies away on its own), then come down.
   */
  appealing(t) { return !!this.appeal && t >= this.appeal.t && t < this.appealHold() + APPEAL_DOWN; }
  /** When the appealing arms start to come down. */
  appealHold() {
    const a = this.appeal;
    if (a.answer != null) return a.answer + ANSWER_REACT;
    return a.t + (a.denied ? 2.4 : APPEAL_WAIT + ANSWER_REACT);
  }
  /** Time into the appeal clip: up to its held pose, held, then down after the answer. */
  appealCt(t) {
    const hold = this.appealHold(), e = t - this.appeal.t;
    return t < hold ? Math.min(e, APPEAL_HELD) : APPEAL_HELD + (t - hold);
  }

  /** A fielder with the ball has it in the hand (not floating beside them) until it's thrown. */
  updateHolder() {
    const sim = this.sim, b = sim.ball;
    const held = b.holder && (b.state === 'held' || b.state === 'pickup' || (b.state === 'thrown' && b.throw && sim.t < b.throw.start));
    const holder = held ? this.view.get(sim.fielderById(b.holder))?.model : null;
    for (const m of this.active) { m.holdingBall = m === holder; if (m === holder) m.showBall = true; }
    this.holderModel = holder;
  }

  syncActor(actor, v, t, dt) {
    const p = this.actorPose(actor, v, t, _pose);
    const m = v.model;
    m.setShuffle(p.shuffle, t, this.tickShuffle, v.kind === 'striker' ? this.sim.physical?.shuffle : null);
    m.setGaze(p.gaze, p.gazeW);
    if (v.kind === 'umpire') m.root.visible = !this.hideUmpire;
    m.setLook(p.watch && this.lookAt ? this.lookAt : null);
    // The batters turn (to run, at the end of a run, back to the crease) over a fraction of a second instead of in
    // one frame; the sim's own facing is unchanged. A jump in position (a new ball) takes the new facing at once.
    // When a batter's root moves to a new place as the clip changes (a shot played from the crease hands over to the
    // sim's position: running, waiting down the pitch after a charge), the body stays where it is and blends across.
    let yaw = p.yaw;
    if ((v.kind === 'striker' || v.kind === 'nonStriker') && dt > 0) {
      const r = m.root, jx = p.x - r.position.x, jz = p.z - r.position.z, jump = Math.hypot(jx, jz);
      const rebase = m.clip && p.clip !== m.clip && jump > 0.02 && jump < 2.6;
      if (rebase) m.rebase(jx, jz);
      if (rebase || jump <= 1) yaw = turnToward(r.rotation.y, p.yaw, dt, TURN_TAU);
    }
    m.setPosition(p.x, p.z, yaw);
    m.play(p.clip, p.ct, Math.max(dt, 0.001), p.blend, p.aimT);
  }

  /**
   * Where an actor is and what it's doing at sim time t, from the sim (out: { clip, ct, x, z, yaw, blend, shuffle,
   * watch }). Also gives the between-ball director the pose each player has to be in when the delivery starts.
   */
  actorPose(actor, v, t, out = {}) {
    const sim = this.sim;
    let clip = 'idle', ct = actor.actionT || 0, x = actor.x, z = actor.z, yaw = actor.yaw ?? 0, blend, shuf = null, gaze = null, aimT = null;
    switch (v.kind) {
      case 'striker':
      case 'nonStriker': {
        const isStriker = v.kind === 'striker';
        const running = actor.action === 'run';
        const gx = BATTER_X + (sim.guard || 0);   // the striker's guard: where they have shuffled to across the crease
        let shuffle = false;
        // Out: a striker who played a shot holds it for a moment (played on, edged behind) before walking off.
        const hold = isStriker && this.shotView && this.shotView.clip !== 'shot_leave' && t - this.shotView.t0 < 2.4 ? 0.9 : 0;
        if (actor.action === 'out' && actor.actionT >= hold) { clip = 'walkOff'; ct = actor.actionT - hold; yaw = Math.PI / 2 + 0.6; x = actor.x - (actor.actionT - hold) * 0.6; }
        else if (actor.action === 'celebrate') { clip = 'celebrateBat'; yaw = 0; }
        else if (actor.action === 'dive') { clip = 'diveBat'; ct = actor.actionT; yaw = actor.yaw ?? 0; }
        else if (running) { clip = 'runBat'; yaw = actor.yaw ?? 0; ct = t; }
        else if (isStriker && this.shotView && (sim.phase === 'flight' || t - this.shotView.t0 < 2.4) && Math.abs(actor.z - 9) < 2.2) {
          // timed to meet the ball at contact, then at a natural pace through the follow-through and the recovery
          const sv = this.shotView;
          clip = sv.clip; ct = sv.retime ? retimedClipTime(sv.retime, t - sv.t0) : shotClipTime(t - sv.t0, sv.rate, CONTACT_T); yaw = Math.PI / 2; blend = sv.blend;
          if (sv.retime) aimT = retimedAimTime(sv.retime, t - sv.t0);   // the aim's clock (BatSweep.aimTime)
          // the clip moves the body itself (stride, weight transfer, the charge): keep the root where the shot started
          x = gx; z = this.shotAnchorZ(); shuffle = true;
          // played and missed: react once the swing has gone through, on the same feet
          const missed = sim.shotResult?.result === 'miss' && clip !== 'shot_leave';
          if (missed && ct > BEATEN_AT) { clip = BEATEN_OF[clip] || 'beatenBack'; ct = ct - BEATEN_AT; blend = 0.1; }
          gaze = this.ballGaze(t, this.shotView.tEnd ?? t, gazeHold(missed ? 'shot_leave' : this.shotView.clip));
        } else if (isStriker && actor.end === 'striker' && Math.abs(actor.z - 9) < 1.5) {
          // tapping the bat while the bowler runs in, the pick-up as he reaches the crease, the backlift at release
          const toRelease = sim.phase === 'runup' ? sim.releaseDelay - (t - sim.tRunStart) : Infinity;
          if (sim.phase === 'flight') { clip = 'backlift'; ct = t - (sim.tRelease ?? t); }
          else if (toRelease <= TRIGGER_LEAD) { clip = 'trigger'; ct = TRIGGER_LEAD - toRelease; }
          else { clip = 'stance'; ct = t; }
          // eyes on the ball: in the bowler's hand as he runs in, then down the pitch (no shot: until it's past)
          if (sim.phase === 'flight' && sim.tBallAtBatter != null) gaze = this.ballGaze(t, sim.tBallAtBatter, gazeHold(null));
          else if (sim.phase === 'runup' || sim.phase === 'ready') gaze = this.bowlerBall();
          yaw = Math.PI / 2;
          x = gx; z = STANCE_Z; shuffle = true;
        } else {
          clip = sim.phase === 'runup' && !isStriker ? 'backUp' : 'waitBat';
          ct = t;
          yaw = actor.end === 'striker' ? Math.PI : 0;
          if (actor.end === 'striker' && !isStriker) { yaw = Math.PI / 2; clip = 'stance'; }
        }
        shuf = shuffle ? x - BATTER_X : null;
        // cross-fade times into each batting clip (the shot's own blend can be a few hundredths of a second when it
        // was played late, and must not carry over into what follows it)
        if (blend == null) blend = BAT_BLEND[clip] ?? 0.3;
        break;
      }
      case 'bowler': {
        if (actor.action === 'runup') { clip = 'runBall'; ct = t * (sim.kind === 'spin' ? 0.8 : 1.1); }
        else if (actor.action === 'deliver' || actor.action === 'follow') {
          if (this.deliverStart == null) this.deliverStart = t;
          const stride = 0.42;
          clip = { fast: 'deliverFast', 'fast-medium': 'deliverMedium', medium: 'deliverMedium', 'off-spin': 'deliverOffSpin', 'leg-spin': 'deliverLegSpin' }[sim.bowlerP.bowlingType] || 'deliverMedium';
          ct = (t - this.deliverStart) * (RELEASE_T / stride);
        } else if (sim.phase === 'ready') { clip = 'standField'; ct = t; yaw = 0; }
        else if (this.stumpBy?.id === actor.id && t - this.stumpBy.t < 1.4) { clip = 'stump'; ct = t - this.stumpBy.t; yaw = this.stumpBy.end === 'striker' ? Math.PI : 0; }
        else { const fc = this.fieldClip(actor, t, v); clip = fc.clip; ct = fc.ct; if (fc.yaw != null) yaw = fc.yaw; }
        if (clip === 'celebrate') clip = 'celebrateBowler';
        if (this.appealing(t) && ['deliver', 'follow', 'ready', 'celebrate'].includes(actor.action)) {
          // turns round to the umpire behind him as he appeals
          const u = Math.min(1, (t - this.appeal.t) / 0.35);
          clip = 'appeal'; ct = this.appealCt(t); yaw = (actor.yaw ?? 0) + 2.6 * u * u * (3 - 2 * u);
        }
        break;
      }
      case 'keeper': {
        if (this.stumpBy?.id === actor.id && t - this.stumpBy.t < 1.4) { clip = 'stump'; ct = t - this.stumpBy.t; yaw = this.stumpBy.end === 'striker' ? Math.PI : 0; break; }
        if (actor.action === 'crouch') {
          // standing up to a spinner the keeper stays down until the ball is past the bat (and out of the camera's way)
          const rise = sim.kind === 'spin' ? 0.02 : 0.25;
          const arriving = sim.phase === 'flight' && sim.tBallAtBatter != null && t > sim.tBallAtBatter - rise;
          clip = arriving ? 'collect' : 'crouch';
          ct = arriving ? t - (sim.tBallAtBatter - rise) : t;
        } else { const fc = this.fieldClip(actor, t, v); clip = fc.clip; ct = fc.ct; if (fc.yaw != null) yaw = fc.yaw; }
        if (sim.phase !== 'inplay' && sim.phase !== 'dead') yaw = Math.PI;
        if (actor.target && sim.phase === 'flight') { x = actor.x + (actor.target.x - actor.x) * Math.min(1, (t - (sim.tBallAtBatter ?? t) + 0.4) * 2); }
        if (this.appealing(t) && ['crouch', 'collect', 'ready', 'celebrate'].includes(actor.action)) { clip = 'appeal'; ct = this.appealCt(t); yaw = Math.PI; }
        break;
      }
      case 'fielder': {
        // a fielder covering the stumps breaks the wicket like the keeper does
        if (this.stumpBy?.id === actor.id && t - this.stumpBy.t < 1.4) { clip = 'stump'; ct = t - this.stumpBy.t; yaw = this.stumpBy.end === 'striker' ? Math.PI : 0; break; }
        const fc = this.fieldClip(actor, t, v); clip = fc.clip; ct = fc.ct; if (fc.yaw != null) yaw = fc.yaw;
        // the close catchers (slips, gully, short leg, silly point) join an LBW shout, turned to the umpire
        if (this.appealing(t) && !actor.chasing && ['ready', 'crouch', 'celebrate'].includes(actor.action)
          && Math.hypot(actor.x, actor.z - PITCH.half) < 22) {
          clip = 'appeal'; ct = this.appealCt(t);
          const u = sim.umpire;
          if (u) yaw = Math.atan2(u.x - actor.x, u.z - actor.z);
        }
        break;
      }
      case 'umpire': {
        // the signals one after another (UmpireSignals.js), facing down the pitch; at ease before and after
        const sg = actor.action === 'signal' ? signalAt(actor.signals?.length ? actor.signals : actor.signal ? [actor.signal] : [], actor.actionT) : null;
        if (sg) { clip = 'sig_' + sg.signal; ct = sg.t; blend = 0.28; } else { clip = 'umpire'; ct = t; }
        yaw = 0;
        break;
      }
      case 'legUmpire': clip = 'umpire'; ct = t; yaw = Math.PI / 2; break;
    }
    out.clip = clip; out.ct = ct; out.aimT = aimT; out.x = x; out.z = z; out.yaw = yaw; out.blend = blend; out.shuffle = shuf;
    out.watch = WATCH_CLIPS.has(clip) && v.kind !== 'striker';
    out.gaze = gaze; out.gazeW = gaze ? this.gazeW : 0;
    return out;
  }

  /**
   * The striker's eyes on the delivery (world point, or null once they have let go; weight in this.gazeW): a little
   * ahead of the ball on its path, settling on where it meets the bat (tEnd) and held there for `hold` (Gaze.js).
   */
  ballGaze(t, tEnd, hold) {
    const sim = this.sim;
    if (sim.tRelease == null || !sim.plan?.path) return null;
    const g = strikerGazeAt(t, tEnd, hold, undefined, undefined, _gazeAt);
    if (g.w <= 0) return null;
    this.gazeW = g.w;
    const p = sim.plan.path.at(Math.max(0, g.at - sim.tRelease)).p;
    return this.frame.localToWorld(_gazeP.set(p.x, p.y, p.z));
  }

  /** The ball in the bowler's hand (world), for the striker to watch as he runs in. */
  bowlerBall() {
    const m = this.view.get(this.sim.bowler)?.model;
    if (!m) return null;
    this.gazeW = 1;
    return m.ball.getWorldPosition(_gazeP);
  }

  /** Which way a fielder faces for a take and (for a dive) which side he goes, worked out once per take. */
  takeLook(actor, g, v) {
    if (!v.takeLook || v.takeLook.t !== g.t) {
      const yaw = takeYaw(actor, g.p, g.v);
      const ox = g.p.x - actor.x, oz = g.p.z - actor.z;
      const side = ox * Math.cos(yaw) - oz * Math.sin(yaw) >= 0 ? 1 : -1;   // + = the fielder's left
      v.takeLook = { t: g.t, yaw, clip: g.kind === 'dive' ? (side > 0 ? 'takeDiveL' : 'takeDiveR') : TAKE_CLIP[g.kind] };
    }
    return v.takeLook;
  }

  fieldClip(actor, t, v = null) {
    const a = actor.action, sim = this.sim;
    if (v) {
      // Taking the ball now (or just taken it): the take clip from the moment the hands met it. The catcher
      // finishes taking the catch before joining the celebrations.
      const done = actor.takeDone;
      const celebrating = a === 'celebrate' && actor.actionT < 0.75 && sim.ball.holder === actor.id;
      if (done && (['catch', 'dive', 'pickup'].includes(a) || celebrating)) {
        const look = this.takeLook(actor, done, v);
        return { clip: look.clip, ct: TAKE_CT[look.clip] + actor.actionT, yaw: look.yaw };
      }
      // About to take it: start the move so the hands meet the ball as it arrives, facing it.
      const g = actor.take;
      if (g && actor.chasing && sim.ball.state === 'batted') {
        const lead = g.t - t;
        const ct = TAKE_CT[g.kind === 'dive' ? 'takeDiveL' : TAKE_CLIP[g.kind]];
        if (lead >= 0 && lead <= ct) {
          const look = this.takeLook(actor, g, v);
          return { clip: look.clip, ct: ct - lead, yaw: look.yaw };
        }
      }
    }
    if (a === 'run') return { clip: this.sim.ball.holder === actor.id ? 'runBall' : 'run', ct: t };
    if (a === 'ready') return { clip: this.sim.phase === 'inplay' || this.sim.phase === 'dead' ? 'standField' : 'ready', ct: t };
    if (a === 'crouch') return { clip: 'crouch', ct: t };
    if (['dive', 'catch', 'pickup', 'throw', 'collect', 'celebrate'].includes(a)) return { clip: a, ct: actor.actionT };
    return { clip: 'standField', ct: t };
  }

  syncBall(dt) {
    const sim = this.sim;
    const b = sim.ball;
    // In the bowler's hand before release, or in a fielder's hand once gathered: drawn in that hand.
    const inHand = b.state === 'hand' || !!this.holderModel;
    this.ball.visible = !inHand;
    const bowlerModel = this.view.get(sim.bowler)?.model;
    if (bowlerModel) bowlerModel.showBall = b.state === 'hand' || this.holderModel === bowlerModel;
    if (!inHand && b.p) {
      this.ball.position.set(b.p.x, Math.max(BALL_R, b.p.y), b.p.z);
      this.sizeBall();
      this.spinBall(b, dt);
      this.placeBallShadow(b.p);
      const bounce = this.bounces.feed(b.p, sim.t);
      if (bounce) this.bounceDust(bounce);
    } else { this.ballShadow.visible = false; this.bounces.reset(); }

    // A streak behind a fast ball while it's flying
    const flying = b.state === 'delivery' || b.state === 'batted' || b.state === 'thrown';
    if (flying && b.p && !inHand) this.trail.push(b.p, sim.t, b.v ? Math.hypot(b.v.x, b.v.y, b.v.z) : null);
    else this.trail.fade();
    this.trail.update(this.cameraLocal());
    this.dust.update(dt);

    // Pitch marker
    if (sim.plan?.bounce && !this.bounceShown && sim.tRelease != null && sim.t - sim.tRelease >= sim.plan.bounce.t) {
      this.bounceShown = true;
      this.pitchMark.position.set(sim.plan.bounce.x, 0.02, sim.plan.bounce.z);
      this.pitchMark.material.opacity = 0.9;
    } else this.pitchMark.material.opacity = Math.max(0, this.pitchMark.material.opacity - dt * 0.25);
  }

  /** The ball's shadow on the ground under it: softer and fainter the higher it is. */
  placeBallShadow(p) {
    this.ballShadow.visible = true;
    this.ballShadow.position.set(p.x, 0.018, p.z);
    const h = Math.max(0, p.y);
    const s = 1 + h * 0.18;
    this.ballShadow.scale.set(s, 1, s);
    this.ballShadow.material.opacity = Math.max(0.06, 0.36 - h * 0.035);
  }

  /**
   * Turn the ball as it travels: a seamer's backspin with the seam upright, a spinner's ball rotating about
   * the line of flight, a hit ball tumbling, and a ball on the grass rolling.
   */
  spinBall(b, dt) {
    const sim = this.sim, v = b.v || { x: 0, y: 0, z: 0 };
    const speed = Math.hypot(v.x, v.y, v.z);
    let rate, axis;
    if (b.state === 'delivery') {
      if (sim.kind === 'spin') { rate = 9; axis = _spinAxis.set(0.25, 0.35, 1).normalize(); }
      else { rate = 7; axis = _spinAxis.set(1, 0, 0); }
    } else if (b.p.y <= 0.06 && speed > 0.05) {
      rate = Math.min(14, speed / 0.36); axis = _spinAxis.set(v.z, 0, -v.x).normalize();   // rolling
    } else {
      rate = Math.min(10, speed * 0.35); axis = _spinAxis.set(0.6, 0.3, 0.75).normalize();
    }
    this.ballSpin += rate * Math.PI * 2 * dt;
    this.ball.quaternion.copy(_q.setFromAxisAngle(axis, this.ballSpin)).multiply(SEAM_UP);
  }

  // ------------------------------------------------------------------ replay
  /** Record a frame (from just before the delivery stride until shortly after the ball is dead). */
  record(t) {
    const rec = this.recording, sim = this.sim;
    if (!rec || rec.done) return;
    if (rec.start == null) {
      const stride = sim.phase === 'runup' && sim.releaseDelay - (t - sim.tRunStart) < 0.9;
      if (!stride && sim.phase !== 'flight') return;
      rec.start = t;
    }
    if (rec.frames.length && t - rec.frames[rec.frames.length - 1].t < 1 / 40) return;
    if (sim.phase === 'dead' && t - (sim.deadAt ?? t) > 1.2) { rec.done = true; return; }
    if (rec.frames.length > 1100) { rec.done = true; return; }
    const actors = [];
    for (const m of this.active) actors.push({ m, x: m.root.position.x, z: m.root.position.z, yaw: m.root.rotation.y, pose: copyPose(emptyPose(), m.pose), ball: m.ball.visible });
    rec.frames.push({ t, ball: this.ball.visible ? [this.ball.position.x, this.ball.position.y, this.ball.position.z] : null, q: this.ball.quaternion.toArray(), actors });
  }

  hasReplay() { return !!(this.recording && this.recording.frames.length > 10); }

  /** Key moments of the recorded ball (sim time): release, contact, padHit, catch, boundary, wicket, stumps. */
  get replayMarks() { return this.recording?.marks || {}; }
  get replayRange() { const f = this.recording?.frames; return f?.length ? [f[0].t, f[f.length - 1].t] : null; }

  /**
   * Play back the last delivery. segments: [{ from, to, speed, kind, label }] in sim time, played in order
   * (e.g. the broadcast angle, then a slow-motion close-up). Without segments: the last few seconds.
   * Returns the playback length in seconds.
   */
  startReplay({ speed = 0.55, fromEnd = 3.5, segments = null } = {}) {
    if (!this.hasReplay()) return 0;
    const [first, last] = this.replayRange;
    let segs = segments?.length ? segments : [{ from: Math.max(first, last - fromEnd - 1.2), to: last, speed }];
    segs = segs.map(s => ({ ...s, from: Math.max(first, Math.min(last, s.from)), to: Math.max(first, Math.min(last, s.to)) })).filter(s => s.to > s.from + 0.05);
    if (!segs.length) return 0;
    this.replay = { frames: this.recording.frames, segs, i: 0, t: segs[0].from, events: this.recording.stumps || [], fx: this.recording.fx || [] };
    this.enterSegment();
    return segs.reduce((d, s) => d + (s.to - s.from) / s.speed, 0);
  }

  /** The stumps as they stood at the start of the segment (whole, unless they were already broken). */
  enterSegment() {
    const r = this.replay, seg = r.segs[r.i];
    this.stadium.resetStumps();
    r.applied = new Set();
    r.events.forEach((e, k) => { if (e.t <= seg.from) { this.stadium.breakStumps(e.end, e.strength); r.applied.add(k); } });
    if (r.applied.size) this.stadium.settleStumps();
    this.stadium.stumpTimeScale = seg.speed;   // bails fly in slow motion too
    r.fxDone = new Set(r.fx.map((e, k) => (e.t <= seg.from ? k : -1)).filter(k => k >= 0));
    this.trail.clear(); this.dust.clear(); this.bounces.reset();
  }

  /** Leave the stumps as the ball left them. */
  stopReplay() {
    const r = this.replay;
    if (r) {
      this.stadium.resetStumps();
      for (const e of r.events) this.stadium.breakStumps(e.end, e.strength);
      if (r.events.length) this.stadium.settleStumps();
      this.stadium.stumpTimeScale = 1;
    }
    this.replay = null;
  }

  get replaySegment() { return this.replay ? this.replay.segs[this.replay.i] : null; }

  updateReplay(dt) {
    const r = this.replay;
    let seg = r.segs[r.i];
    r.t += dt * seg.speed;
    if (r.t >= seg.to) {
      if (r.i < r.segs.length - 1) { r.i++; seg = r.segs[r.i]; r.t = seg.from; this.enterSegment(); }
      else r.t = seg.to;
    }
    r.events.forEach((e, k) => { if (!r.applied.has(k) && e.t <= r.t) { this.stadium.breakStumps(e.end, e.strength); r.applied.add(k); } });
    r.fx.forEach((e, k) => { if (!r.fxDone.has(k) && e.t <= r.t) { this.fxPuff(e.kind, e.p); r.fxDone.add(k); } });
    this.dust.update(dt * seg.speed);
    const f = r.frames;
    let i = 0;
    while (i < f.length - 1 && f[i + 1].t <= r.t) i++;
    const fr = f[i];
    for (const a of fr.actors) {
      a.m.root.visible = true;
      a.m.setPosition(a.x, a.z, a.yaw);
      a.m.applyPose(a.pose);
      a.m.ball.visible = a.ball;
    }
    if (fr.ball) {
      const p = { x: fr.ball[0], y: fr.ball[1], z: fr.ball[2] };
      this.ball.visible = true;
      this.ball.position.set(p.x, p.y, p.z);
      this.sizeBall();
      if (fr.q) this.ball.quaternion.fromArray(fr.q);
      this.placeBallShadow(p);
      this.trail.push(p, fr.t);
      const bounce = this.bounces.feed(p, fr.t);
      if (bounce) this.bounceDust(bounce);
    } else { this.ball.visible = false; this.ballShadow.visible = false; this.trail.fade(); }
    this.trail.update(this.cameraLocal());
    this.replayBall = fr.ball ? { x: fr.ball[0], y: fr.ball[1], z: fr.ball[2] } : null;
  }

  get replayDone() { const r = this.replay; return !r || (r.i === r.segs.length - 1 && r.t >= r.segs[r.i].to); }
}
