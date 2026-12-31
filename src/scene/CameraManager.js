// Drives the Three.js camera from the pure camera poses, with smoothing and hard cuts.
import * as THREE from 'three';
import { battingCam, bowlingCam, followCam, cinematicCam, menuCam, toWorld, normalizeBattingView, normalizeBowlingView } from './CameraPoses.js';

export class CameraManager {
  constructor(camera) {
    this.camera = camera;
    this.mode = 'menu';
    this.opts = {};
    this.pos = new THREE.Vector3(0, 30, 80);
    this.target = new THREE.Vector3(0, 0, 0);
    this.fov = 45;
    this.cutNext = true;
    this.t = 0;
    this.battingView = 'behind';
    this.bowlingView = 'behindBowler';
    this.look = { x: 0, y: 0 };   // right-stick nudge
  }

  setViews(batting, bowling) {
    this.battingView = normalizeBattingView(batting);
    this.bowlingView = normalizeBowlingView(bowling);
    this.cutNext = true;
  }

  /** Switch camera mode. cut = jump immediately instead of easing. */
  set(mode, opts = {}, cut = false) {
    if (mode !== this.mode || opts.kind !== this.opts.kind) this.modeT = 0;
    this.mode = mode;
    this.opts = opts;
    if (cut) { this.cutNext = true; this.tr = null; }
  }

  /**
   * Move from where the camera is now to wherever its mode wants it over `dur` seconds (eased in and out), instead
   * of chasing it: for the planned moves between broadcast shots and back to the playing camera.
   * lead > 0: the camera turns to its new subject first and then travels (going in to a shot); lead < 0: it travels
   * still looking at the old subject and turns at the end (pulling back out). The path rises a little in the middle
   * (an arc, like a crane) so it never passes through the players it moves round.
   */
  transition(dur = 0.9, { lead = 0, arc = true } = {}) {
    this.tr = { pos: this.pos.clone(), target: this.target.clone(), fov: this.fov, t: 0, dur: Math.max(0.05, dur), lead, arc, lift: null };
  }

  /** Is a transition() still under way? */
  get moving() { return !!this.tr; }

  /** Where a mode would put the camera (world space { pos, target, fov }), without switching to it. */
  poseOf(mode, opts = {}, ctx = {}) {
    const m = this.mode, o = this.opts;
    this.mode = mode; this.opts = opts;
    const d = this.desired(ctx);
    this.mode = m; this.opts = o;
    return d;
  }

  desired(ctx) {
    const yaw = ctx.frameYaw || 0;
    let p;
    switch (this.mode) {
      case 'menu': return menuCam(this.t);
      case 'batting': p = battingCam(this.battingView); break;
      case 'bowling':
        p = this.bowlingView === 'batsmanEnd' ? battingCam('behindHigh')
          : bowlingCam(ctx.bowler || { x: 1.4, z: -26 }, this.opts.phase || 'runup', this.bowlingView === 'behindBowlerHigh' ? 'high' : 'standard');
        break;
      case 'follow': {
        p = followCam(ctx.ball || { x: 0, y: 1, z: 0 }, this.opts.end || 'striker');
        // look a little ahead of the ball, along the ground, so the shot's direction opens up in the frame
        const v = ctx.ballV;
        if (v) { const k = FOLLOW_LEAD; p.target[0] += v.x * k; p.target[2] += v.z * k; }
        break;
      }
      case 'cinematic': p = cinematicCam(this.opts.kind, { ...ctx, t: this.modeT, exit: this.opts.exit, end: this.opts.end, umpire: this.opts.umpire, variant: this.opts.variant }); break;
      // a shot given each frame (between balls; see BreakDirector), in the delivery frame
      case 'scripted': {
        const s = ctx.shot || this.lastShot;
        if (!s) { p = battingCam(); break; }
        this.lastShot = s;
        return { pos: toWorld(s.pos, yaw), target: toWorld(s.target, yaw), fov: s.fov };
      }
      default: p = battingCam();
    }
    const nudge = [this.look.x * 1.5, this.look.y * 0.8, 0];
    return { pos: toWorld([p.pos[0] + nudge[0], p.pos[1] + nudge[1], p.pos[2]], yaw), target: toWorld(p.target, yaw), fov: p.fov };
  }

  update(dt, ctx = {}) {
    this.t += dt;
    this.modeT = (this.modeT || 0) + dt;
    const d = this.desired(ctx);
    if (this.tr && !this.cutNext) {
      // a planned move: from the pose it started at to the one wanted now, eased (smootherstep)
      const tr = this.tr;
      tr.t += dt;
      const u = Math.min(1, tr.t / tr.dur), k = smoother(u);
      const kt = tr.lead > 0 ? smoother(Math.min(1, u / (1 - tr.lead))) : tr.lead < 0 ? smoother(Math.max(0, (u + tr.lead) / (1 + tr.lead))) : k;
      this.pos.copy(tr.pos).lerp(_v.set(...d.pos), k);
      if (tr.arc) {
        if (tr.lift == null) tr.lift = Math.min(2.5, tr.pos.distanceTo(_v) * 0.25);
        this.pos.y += tr.lift * Math.sin(Math.PI * k);
      }
      this.target.copy(tr.target).lerp(_v.set(...d.target), kt);
      this.fov = tr.fov + (d.fov - tr.fov) * k;
      if (u >= 1) this.tr = null;
      this.place(dt);
      return;
    }
    this.tr = null;
    let rate = this.mode === 'menu' ? 2 : this.mode === 'follow' ? 3.2 : this.mode === 'bowling' ? 7 : this.mode === 'cinematic' ? (this.opts.kind === 'boundary' ? 4 : 8) : 6;
    // a new move eases in over its first moments instead of starting at full speed
    const ramp = Math.min(1, this.modeT / EASE_IN);
    rate *= 0.3 + 0.7 * ramp * ramp * (3 - 2 * ramp);
    // a scripted shot is already smooth (the director eases it): follow it exactly
    const k = this.cutNext || this.mode === 'scripted' ? 1 : 1 - Math.exp(-rate * dt);
    this.pos.lerp(_v.set(...d.pos), k);
    this.target.lerp(_v.set(...d.target), k === 1 ? 1 : 1 - Math.exp(-(rate * 1.6) * dt));
    this.fov += (d.fov - this.fov) * k;
    this.cutNext = false;
    this.place(dt);
  }

  place(dt) {
    this.camera.position.copy(this.pos);
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt);
      this.camera.position.x += (Math.random() - 0.5) * this.shake * 0.25;
      this.camera.position.y += (Math.random() - 0.5) * this.shake * 0.25;
    }
    this.camera.lookAt(this.target);
    if (Math.abs(this.camera.fov - this.fov) > 0.01) { this.camera.fov = this.fov; this.camera.updateProjectionMatrix(); }
  }
}

const _v = new THREE.Vector3();
const smoother = u => u * u * u * (u * (u * 6 - 15) + 10);
const EASE_IN = 0.45;       // seconds for a new camera move to reach full speed
const FOLLOW_LEAD = 0.12;   // seconds of the ball's travel the follow camera looks ahead
