// Low-poly cricketer: one skinned mesh on a shared 17-bone skeleton (geometry is cached per kit
// and shared between players), plus bone-attached headgear, bat, ball and shirt prints.
// Procedural clips drive the bones; two-bone IK keeps both hands on the bat and plants the feet
// where a clip puts them (strides, pivots, heel lifts), and the swing is steered onto the ball.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { getClip, emptyPose, copyPose, blendPose, JOINTS, CONTACT_T, SWEET, BAT_LEN, DEFENCE_AIM, ATTACK_AIM } from './Animations.js';
import { jerseyBackTexture, emblemTexture } from './Textures.js';
import { BONES, PARENT, OFFSET, LIMB, HIP_HEIGHT, buildBody, buildHelmet, buildCap, buildUmpireHat, buildBatHandle, buildBatBlade, shade } from './CharacterGeometry.js';
import { ballMaterial, setBallEnvironment, registerBall } from './BallLook.js';
import { loadBody, RiggedBody } from './RiggedBody.js';
import { loadGear } from './GearModels.js';
import { bladeMaterial, batBrandFor, setBatEnvironment } from './BatLook.js';
import { GazeSpring, lookAngles, headTarget, unwrapYaw, limitTurn, HEAD_LIMITS } from './Gaze.js';
import { ellipseDepth, clearTurn } from './BatGuard.js';

const DEG = Math.PI / 180;
// Side-steps when the striker shuffles across the crease: step time (s), foot lift (m), how far a foot may trail
// the moving body before it steps, the gap left when settling (behind / past the body), the longest step, how
// far ahead a step lands (m), and how far through its step one foot is before the other may lift.
const STEP = { dur: 0.16, lift: 0.07, trail: 0.08, settle: 0.02, over: 0.16, maxLen: 0.42, ahead: 0.16, gate: 0.65 };
const smooth = u => u * u * (3 - 2 * u);
const clamp01 = u => Math.min(1, Math.max(0, u));
/** 0 before a, up to 1 by b, 1 until c, back down to 0 by d (smoothly). */
const window01 = (t, [a, b, c, d]) => smooth(clamp01((t - a) / (b - a))) * (1 - smooth(clamp01((t - c) / (d - c))));
// A block on a ball that is getting up (k 0..1 of DEFENCE_AIM.high): the bat lays back about the point that meets the
// ball (handle towards the bowler, face angled down) and meets it further up the blade, so the hands stay about face
// high instead of going up over the head.
function layBack(bat, k, { tilt, up }) {
  const { H, T, F } = bat;
  const L = Math.hypot(H[0] - T[0], H[1] - T[1], H[2] - T[2]) || 1;
  const u = [(H[0] - T[0]) / L, (H[1] - T[1]) / L, (H[2] - T[2]) / L];
  const P = [H[0] - u[0] * SWEET, H[1] - u[1] * SWEET, H[2] - u[2] * SWEET];
  const a = k * tilt * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const rot = v => [v[0] * c + v[1] * s, v[1] * c - v[0] * s, v[2]];   // about the root's z axis: handle end towards +x
  for (const Q of [H, T]) { const r = rot([Q[0] - P[0], Q[1] - P[1], Q[2] - P[2]]); for (let i = 0; i < 3; i++) Q[i] = P[i] + r[i]; }
  const f = rot(F), u2 = rot(u), sh = k * up;
  for (let i = 0; i < 3; i++) { F[i] = f[i]; H[i] -= u2[i] * sh; T[i] -= u2[i] * sh; }
}
const SKINS = ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac', '#a8714a', '#d9a066', '#6b4127'];
const HAIR = ['#17110d', '#2b1d14', '#3d2a1a', '#5a3b22', '#8a6238', '#121212', '#6e6e6e'];
const STYLES = ['short', 'short', 'buzz', 'curly', 'long', 'short', 'bald', 'buzz'];
const BEARDS = ['none', 'none', 'stubble', 'none', 'beard', 'stubble'];
const UMPIRE_SHIRT = '#4f97c9';
const HEAD_SCALE = 1.02;

// One physically based material for every body, headgear and bat. Colour comes from vertex colours (with baked
// AO) and each vertex carries its own roughness/metalness (aRM): matte cloth, satin skin, glossy helmets, metal grilles.
function characterMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 0.22 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = 'attribute vec2 aRM;\nvarying vec2 vRM;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vRM = aRM;');
    sh.fragmentShader = 'varying vec2 vRM;\n' + sh.fragmentShader
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vRM.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vRM.y;');
  };
  m.customProgramCacheKey = () => 'cricketer-rm';
  return m;
}
const sharedMat = characterMaterial();
// The umpire's raised index finger for OUT (the hand is one piece with its fingers curled): one per skin tone.
const fingerGeo = new THREE.CapsuleGeometry(0.0092, 0.064, 3, 8);
const fingerMats = new Map();
const fingerMat = skin => fingerMats.get(skin) || fingerMats.set(skin, new THREE.MeshStandardMaterial({ color: skin, roughness: 0.62, metalness: 0 })).get(skin);
const lowMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });

/** Soft studio-style reflections for the characters (helmet shells, grilles, satin shirts). Call once with the renderer. */
export function setCharacterEnvironment(renderer) {
  const pm = new THREE.PMREMGenerator(renderer);
  sharedMat.envMap = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  sharedMat.needsUpdate = true;
  setBallEnvironment(sharedMat.envMap);
  setBatEnvironment(sharedMat.envMap);
  pm.dispose();
}

// Soft contact shadow under every player (grounds them even where the shadow map is coarse).
let shadowBlob = null;
function contactShadow() {
  if (!shadowBlob) {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(0,0,0,0.55)'); grd.addColorStop(0.5, 'rgba(0,0,0,0.28)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    shadowBlob = { geo: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), mat: new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }) };
  }
  return new THREE.Mesh(shadowBlob.geo, shadowBlob.mat);
}
const cache = new Map();
const cached = (key, make) => { if (!cache.has(key)) cache.set(key, make()); return cache.get(key); };

export function hashStr(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); }

const ballGeo = new THREE.SphereGeometry(0.05, 20, 14);
// Test whites: cream shirt and trousers, with the team colour kept for the trim, cap and helmet.
const WHITES = { shirt: '#f3f1e9', trousers: '#ebe7da' };
const luminance = hex => { const n = parseInt(hex.slice(1, 7), 16); return (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255; };
const emblemCache = new Map();
const HIDDEN = new THREE.MeshBasicMaterial({ visible: false });

export class PlayerModel {
  /**
   * @param {object} o  { player, team: {primary, secondary, short, emblem}, role: 'batter'|'fielder'|'keeper'|'umpire', withBat, shadows, quality,
   *                      whites (Test kit) }
   */
  constructor(o) {
    const team = o.team || { primary: '#888888', secondary: '#ffffff' };
    this.player = o.player || null;
    const quality = o.quality || 'medium';
    const seed = hashStr(o.player?.id || o.name || String(Math.random()));
    const pick = (arr, k) => arr[Math.floor(seed / k) % arr.length];
    const umpire = o.role === 'umpire';
    const gear = o.role === 'batter' ? 'batter' : o.role === 'keeper' ? 'keeper' : umpire ? 'umpire' : 'fielder';
    const whites = !!o.whites && !umpire;
    // a trim that shows on cream: the team colour, or a dark navy if the team colour is too pale
    const whiteTrim = luminance(team.primary) > 0.72 ? '#1d2a4d' : team.primary;
    this.kit = {
      shirt: umpire ? UMPIRE_SHIRT : whites ? WHITES.shirt : team.primary,
      trousers: umpire ? '#1d1f25' : whites ? WHITES.trousers : shade(team.primary, -0.12),
      trim: umpire ? '#1d2433' : whites ? whiteTrim : team.secondary,
      skin: pick(SKINS, 1),
      hair: pick(HAIR, 7),
      hairStyle: umpire ? 'short' : pick(STYLES, 13),
      beard: pick(BEARDS, 29),
      gear,
      quality: quality === 'low' ? 'low' : 'high',
    };
    const bodyGeo = cached('body:' + JSON.stringify(this.kit), () => buildBody(this.kit));

    // --- skeleton
    this.b = {};
    for (const name of BONES) {
      const bone = new THREE.Bone();
      bone.name = name;
      bone.position.set(...OFFSET[name]);
      this.b[name] = bone;
      if (PARENT[name]) this.b[PARENT[name]].add(bone);
    }
    const mat = quality === 'low' ? lowMat : sharedMat;
    this.mesh = new THREE.SkinnedMesh(bodyGeo, mat);
    this.mesh.add(this.b.hips);
    this.mesh.bind(new THREE.Skeleton(BONES.map(n => this.b[n])));
    // Slightly stylised proportions: a touch larger head (scales the headgear with it).
    this.b.head.scale.setScalar(HEAD_SCALE);
    this.mesh.castShadow = o.shadows !== false;
    this.mesh.frustumCulled = false;
    this.root = new THREE.Group();
    this.root.name = o.player?.name || o.role;
    this.root.add(this.mesh);
    this.blob = contactShadow();
    this.blob.scale.set(0.95, 1, 0.95);
    this.blob.position.y = 0.012;
    this.root.add(this.blob);
    // individual build: a little variation in height
    this.heightScale = umpire ? 1 : 0.95 + ((seed >> 5) % 100) / 100 * 0.1;
    this.root.scale.setScalar(this.heightScale);

    // --- headgear
    const q = this.kit.quality;
    const attach = (geo, parent) => { const m = new THREE.Mesh(geo, mat); m.castShadow = o.shadows !== false; parent.add(m); return m; };
    this.helmetColor = shade(team.primary, -0.28);   // (a worn body's helmet takes it too)
    const helmetGeo = () => cached(`helmet:${team.primary}:${team.secondary}:${q}`, () => buildHelmet(this.helmetColor, team.secondary, q));
    const capGeo = () => cached(`cap:${team.primary}:${team.secondary}:${q}`, () => buildCap(team.primary, team.secondary, q));
    if (gear === 'batter') this.helmet = attach(helmetGeo(), this.b.head);
    else if (gear === 'keeper') { this.cap = attach(capGeo(), this.b.head); this.helmet = attach(helmetGeo(), this.b.head); this.helmet.visible = false; }
    else if (gear === 'umpire') this.hat = attach(cached(`umphat:${q}`, () => buildUmpireHat(q)), this.b.head);
    else this.cap = attach(capGeo(), this.b.head);

    // --- bat (held via IK, positioned in root space)
    if (o.withBat) {
      // handle (grip in the team colour) + willow blade with the maker's stickers
      this.bat = new THREE.Group();
      this.bat.matrixAutoUpdate = false;
      this.batBrand = batBrandFor(o.player?.id, hashStr);
      const handle = new THREE.Mesh(cached(`bathandle:${team.primary}:${q}`, () => buildBatHandle(shade(team.primary, -0.2), q)), mat);
      const blade = new THREE.Mesh(cached(`batblade:${q}`, () => buildBatBlade(q)), bladeMaterial(this.batBrand, quality === 'low' ? 'low' : 'high'));
      for (const m of [handle, blade]) { m.castShadow = o.shadows !== false; this.bat.add(m); }
      this.root.add(this.bat);
      // the 3D bat model takes over from the built-in one once it has loaded (same frame: handle top at the origin)
      loadGear('bat').then(scene => {
        handle.visible = blade.visible = false;
        const model = scene.clone();
        model.traverse(m => { if (m.isMesh) m.castShadow = o.shadows !== false; });
        this.bat.add(model);
      }).catch(err => console.warn('Bat model not loaded; keeping the built-in bat.', err));
    }
    // --- ball in the bowling hand
    this.ball = new THREE.Mesh(ballGeo, ballMaterial());
    registerBall(this.ball, 0.05);
    this.ball.visible = false;
    this.b.handR.add(this.ball);
    this.ball.position.set(0.024, -0.085, 0.004);
    // --- the umpire's index finger, straight out of the curled hand: shown when the pose points (OUT)
    if (umpire) {
      this.finger = new THREE.Mesh(fingerGeo, fingerMat(this.kit.skin));
      this.finger.visible = false;
      this.finger.position.set(0, -0.124, 0.027);
      this.b.handR.add(this.finger);
    }

    // --- shirt prints: name + number on the back, team emblem on the chest
    if (o.player && !umpire && o.showNumber !== false) {
      const t = jerseyBackTexture(o.player.name, o.player.number, whites ? whiteTrim : team.secondary);
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(0.27, 0.27), new THREE.MeshLambertMaterial({ map: t, transparent: true, depthWrite: false }));
      plane.position.set(0, 0.06, -0.119);
      plane.rotation.y = Math.PI;
      this.b.chest.add(plane);
      this.backPlate = plane;
      if (team.emblem) {
        const key = `${team.primary}|${team.secondary}|${team.short}|${team.emblem.shape}|${team.emblem.icon}`;
        if (!emblemCache.has(key)) emblemCache.set(key, new THREE.MeshLambertMaterial({ map: emblemTexture(team, 128), transparent: true, depthWrite: false }));
        const badge = new THREE.Mesh(new THREE.PlaneGeometry(0.075, 0.075), emblemCache.get(key));
        badge.position.set(0.078, 0.135, 0.131);
        badge.rotation.y = 0.32;
        this.b.chest.add(badge);
        this.badge = badge;
      }
    }

    this.pose = emptyPose();
    this.prevPose = emptyPose();
    this.tmpPose = emptyPose();
    this.clip = null;
    this.blend = 1;
    this.blendDur = 0.18;
  }

  /**
   * Wear a rigged character model (RiggedBody) instead of the built-in body: the built-in one (and its helmet,
   * prints and hand ball) is hidden but still animated, and the model copies its pose; the bat stays. It shows
   * once the model has loaded.
   */
  wearBody(name) {
    if (this.bodyName === name) return;
    this.bodyName = name;
    loadBody(name).then(t => {
      if (this.bodyName !== name || this.body) return;
      this.body = new RiggedBody(t, this, { batter: !!this.bat });   // batters wear pads and grip the bat
      // the built-in body stops drawing (its skeleton still animates, and the ball in the hand still shows)
      this.mesh.material = HIDDEN;
      for (const o of [this.helmet, this.cap, this.hat, this.backPlate, this.badge]) if (o) o.visible = false;
      this.body.update();
    }).catch(err => console.warn(`Body "${name}" not loaded; keeping the built-in one.`, err));
  }

  setKeeperHelmet(on) {
    if (!this.helmet || !this.cap || this.bodyName) return;   // a worn model has its own head
    this.helmet.visible = on;
    this.cap.visible = !on;
  }

  /**
   * Show a clip at a given time. Changing clip cross-fades from the last pose, each joint turning the short way
   * round (a bowling arm that ended its action at 340° comes back through 360°, not backwards through 180°).
   */
  play(name, t, dt = 0.016, blendDur = this.blendDur) {
    const clip = getClip(name);
    let fresh = false;
    if (name !== this.clip) {
      copyPose(this.prevPose, this.pose);
      this.unshuffle(this.prevPose);
      this.clip = name;
      this.blend = 0;
      this.blendDur = blendDur;
      fresh = true;
    }
    clip.sample(t, this.tmpPose);
    if (fresh || this.blend === 0) nearestAngles(this.prevPose, this.tmpPose);
    this.clipT = t;
    // a stroke is steered onto the ball; so is the beaten clip that follows it (its feet and body stay where they went)
    if (this.batAim && (this.batAim.clip === name || ATTACK_AIM[this.batAim.clip]?.beaten === name)) this.aimBat(this.tmpPose, t, name);
    if (this.blend < 1) {
      this.blend = Math.min(1, this.blend + dt / Math.max(0.01, this.blendDur));
      blendPose(this.pose, this.prevPose, this.tmpPose, this.blend * this.blend * (3 - 2 * this.blend));
    } else copyPose(this.pose, this.tmpPose);
    this.shuffleFeet(this.pose);
    this.applyLook(this.pose, dt);
    this.updateGaze(this.pose, dt);
    this.guardDt = this.frameDt = dt;   // the bat guard and the head are smoothed over time on this path only
    this.apply(this.pose);
    this.guardDt = this.frameDt = null;
  }

  /**
   * Keep the eyes on a point (world space; the striker on the ball), with weight w 0..1. Call before each play():
   * a frame without it lets the gaze go (eased out), so whatever drives the player next needn't know about it.
   */
  setGaze(target, w = 1) {
    if (!target) { this.gazeOn = false; return; }
    (this.gazeTarget || (this.gazeTarget = new THREE.Vector3())).copy(target);
    this.gazeW = w;
    this.gazeOn = true;
  }

  /** Smooth the gaze (Gaze.js: a critically damped spring on the direction of the eyes) and put it in the pose. */
  updateGaze(p, dt) {
    const g = this.gazeSpring || (this.gazeSpring = new GazeSpring());
    let ang = null;
    if (this.gazeOn) {
      // from the eyes (where the last frame left the head) to the target, in root space
      this.root.updateWorldMatrix(true, false);
      _gz1.set(0, 0.09, 0.09).applyMatrix4(this.b.head.matrixWorld);
      this.root.worldToLocal(_gz1);
      this.root.worldToLocal(_gz2.copy(this.gazeTarget));
      _gzE[0] = _gz1.x; _gzE[1] = _gz1.y; _gzE[2] = _gz1.z;
      _gzT[0] = _gz2.x; _gzT[1] = _gz2.y; _gzT[2] = _gz2.z;
      ang = lookAngles(_gzE, _gzT, g.live ? g.yaw.x : 90, _gzA);
    }
    this.gazeOn = false;
    g.step(ang, this.gazeW ?? 1, dt);
    if (g.w > 1e-3) {
      const o = p.gaze || (p.gaze = [0, 0, 0]);
      o[0] = g.yaw.x; o[1] = g.pitch.x; o[2] = g.w;
    } else p.gaze = null;
  }

  /**
   * Turn the neck and head so the eyes look along gaze [yaw°, pitch°, weight] (root space). The turn is measured from
   * where the chest faces and kept within HEAD_LIMITS; the neck takes its share and the head the rest, and the head
   * keeps the clip's roll (a yaw, then a pitch, from the clip's own head direction). The chest and arms don't move.
   */
  aimHead(gz) {
    const b = this.b, w = Math.min(1, gz[2]);
    const Qc = _gq1.copy(b.hips.quaternion).multiply(b.spine.quaternion).multiply(b.chest.quaternion);
    const Qci = _gq2.copy(Qc).invert();
    const Hc = _gq3.copy(b.neck.quaternion).multiply(b.head.quaternion);           // head, in the chest's frame
    const fc = _gv1.set(0, 0, 1).applyQuaternion(Hc);
    const y0 = Math.atan2(fc.x, fc.z) / DEG, p0 = Math.atan2(-fc.y, Math.hypot(fc.x, fc.z)) / DEG;
    const gc = _gv2.set(Math.cos(gz[1] * DEG) * Math.sin(gz[0] * DEG), -Math.sin(gz[1] * DEG), Math.cos(gz[1] * DEG) * Math.cos(gz[0] * DEG)).applyQuaternion(Qci);
    // the target from where the chest faces, continuous with last frame's (no flip as it passes behind), within the neck
    const pT = Math.atan2(-gc.y, Math.hypot(gc.x, gc.z)) / DEG;
    const yT = this.headYaw = unwrapYaw(Math.atan2(gc.x, gc.z) / DEG, this.headYaw, HEAD_LIMITS, pT);
    let c = headTarget(y0, yT, pT, HEAD_LIMITS, _gzA);
    // and no faster than a head turns: a target dropping straight under the eyes can swing its yaw in a frame
    const dt = this.frameDt;
    if (this.headAim && dt > 0) c = limitTurn(this.headAim, c, HEAD_LIMITS.rate * dt, this.headAim);
    else if (this.headAim) { this.headAim[0] = c[0]; this.headAim[1] = c[1]; }
    else this.headAim = [c[0], c[1]];
    const dy = (c[0] - y0) * w, dp = (c[1] - p0) * w;
    if (Math.abs(dy) + Math.abs(dp) < 0.05) return;
    const inv0 = headTurn(_gq4, y0, p0).invert();
    const s = HEAD_LIMITS.neck;
    const dN = headTurn(_gq5, y0 + dy * s, p0 + dp * s).multiply(inv0);             // the neck's share, chest frame
    const dH = headTurn(_gq6, y0 + dy, p0 + dp).multiply(inv0);                     // the whole turn
    const Nc = _gq7.copy(dN).multiply(b.neck.quaternion);
    b.neck.quaternion.copy(Nc);
    b.head.quaternion.copy(Nc.invert()).multiply(dH.multiply(Hc));
  }

  /**
   * The root is about to move by (dx, dz) world metres without the body moving (a shot played from the crease hands
   * over to the sim's position for the batter): take the move out of the pose shown now, so the cross-fade into the
   * next clip starts from where the body really is instead of jumping with the root.
   */
  rebase(dx, dz) {
    const r = this.root, s = r.scale.x || 1, c = Math.cos(r.rotation.y), sn = Math.sin(r.rotation.y);
    // world -> root axes (rotation about y), in root units
    const lx = (dx * c - dz * sn) / s, lz = (dx * sn + dz * c) / s;
    const p = this.pose;
    p.root[0] -= lx; p.root[2] -= lz;
    for (const k of ['ftL', 'ftR']) if (p[k]) { p[k][0] -= lx; p[k][1] -= lz; }
    for (const k of ['ikL', 'ikR']) if (p[k]) { p[k][0] -= lx; p[k][2] -= lz; }
    if (p.bat) for (const k of ['H', 'T']) { p.bat[k][0] -= lx; p.bat[k][2] -= lz; }
  }

  /** Cross-fade from the pose shown now into whatever is played next (e.g. when a different system takes over). */
  crossfade(dur = 0.3) {
    copyPose(this.prevPose, this.pose);
    this.unshuffle(this.prevPose);
    this.blend = 0;
    this.blendDur = dur;
  }

  /**
   * Watch a point (world space, or null to stop): the head turns and tilts towards it and the upper body turns a
   * little with it, eased in and out, so fielders, the keeper and the umpires follow the ball. Call before play().
   */
  setLook(target) {
    if (!target) { this.lookTarget = null; return; }
    (this.lookTarget || (this.lookTarget = new THREE.Vector3())).copy(target);
  }

  /** Add the look (see setLook) to a pose. */
  applyLook(p, dt) {
    this.lookW = this.lookW || 0;
    this.lookW += ((this.lookTarget ? 1 : 0) - this.lookW) * Math.min(1, dt * 4);
    if (this.lookTarget) {
      this.root.updateWorldMatrix(true, false);
      const d = this.root.worldToLocal(_lk.copy(this.lookTarget));
      d.y -= 1.55;                                            // from about eye height
      const yaw = Math.max(-80, Math.min(80, Math.atan2(d.x, d.z) / DEG));
      const pitch = Math.max(-25, Math.min(35, Math.atan2(-d.y, Math.hypot(d.x, d.z)) / DEG));
      if (!this.lookAng) this.lookAng = [yaw, pitch];
      const k = Math.min(1, dt * 7);
      this.lookAng[0] += (yaw - this.lookAng[0]) * k;
      this.lookAng[1] += (pitch - this.lookAng[1]) * k;
    }
    if (this.lookW < 0.01) { this.lookW = 0; if (!this.lookTarget) this.lookAng = null; return; }
    if (!this.lookAng) return;
    const w = this.lookW, [yaw, pitch] = this.lookAng;
    const tw = Math.max(-22, Math.min(22, yaw * 0.3));         // the chest takes some of the turn
    p.torso[1] += tw * w;
    p.head[1] += (yaw - tw) * w;
    p.head[0] += pitch * 0.8 * w;
  }

  /**
   * Shuffle across the crease (the striker). `g` is how far the body has moved sideways (world metres
   * along the root's +z, the off side) and `time` a clock in seconds. Each foot stays planted until it
   * trails the body, then steps after it with a small lift, so the batter steps across instead of
   * sliding. g = null stops it. Call before play(); the steps go into the pose's foot targets, so
   * replays keep them.
   */
  setShuffle(g, time = 0) {
    if (g == null) { this.shuf = null; return; }
    g /= this.heightScale;
    const s = this.shuf;
    if (!s || time < s.time || Math.abs(g - s.g) > 0.3) {   // first frame, new ball or a jump: plant both feet
      this.shuf = { g, time, v: 0, L: { z: g, step: null }, R: { z: g, step: null }, applied: null };
      return;
    }
    const dt = Math.min(0.1, time - s.time);
    s.time = time;
    if (dt > 0) s.v += ((g - s.g) / dt - s.v) * Math.min(1, dt * 30);
    s.g = g;
    for (const side of ['L', 'R']) {
      const f = s[side];
      if (f.step && (f.step.u += dt / STEP.dur) >= 1) { f.z = f.step.to; f.step = null; }
    }
    // Next step: the foot trailing furthest, once the other foot is nearly down. On a tie the back foot
    // leads going across to off and the front foot leads backing away to leg. When the body stops, a foot
    // that landed a little past it stays (a wider stance) rather than stepping back.
    const moving = Math.abs(s.v) > 0.05;
    let pick = null, best = 0;
    for (const side of ['L', 'R']) {
      const f = s[side], o = s[side === 'L' ? 'R' : 'L'];
      if (f.step || (o.step && o.step.u < STEP.gate)) continue;
      const e = g - f.z;
      const lagging = moving ? e * Math.sign(s.v) > STEP.trail : Math.abs(e) > (e * (f.dir || 0) < 0 ? STEP.over : STEP.settle);
      const k = Math.abs(e) + ((side === 'R') === (e > 0) ? 0.002 : 0);
      if (lagging && k > best) { best = k; pick = side; }
    }
    if (pick) {
      const f = s[pick];
      const to = g + Math.max(-STEP.ahead, Math.min(STEP.ahead, s.v * STEP.dur));   // land where the body will be
      const d = Math.max(-STEP.maxLen, Math.min(STEP.maxLen, to - f.z));
      f.step = { from: f.z, to: f.z + d, u: 0 };
      f.dir = Math.sign(d);
    }
  }

  /** Write the shuffle into the foot targets: planted feet stay where they landed, a stepping foot lifts. */
  shuffleFeet(p) {
    const s = this.shuf;
    if (!s || !(p.legIK > 0.001 && p.ftL && p.ftR)) { if (s) s.applied = null; return; }
    s.applied = {};
    for (const side of ['L', 'R']) {
      const f = s[side], ft = p['ft' + side];
      let z = f.z, lift = 0;
      if (f.step) {
        z = f.step.from + (f.step.to - f.step.from) * smooth(f.step.u);
        lift = STEP.lift * Math.sin(Math.PI * f.step.u) * Math.min(1, Math.abs(f.step.to - f.step.from) / 0.1);
      }
      ft[1] += z - s.g;
      ft[4] = (ft[4] || 0) + lift;
      s.applied[side] = [z - s.g, lift];
    }
  }

  /** Take last frame's shuffle back out of a pose (so a cross-fade from it doesn't count the step twice). */
  unshuffle(p) {
    const a = this.shuf?.applied;
    for (const side of ['L', 'R']) {
      const ft = p['ft' + side];
      if (!ft || !a?.[side]) continue;
      ft[1] -= a[side][0];
      if (ft.length > 4) { ft[4] -= a[side][1]; if (ft[4] < 1e-4) ft.length = 4; }
    }
  }

  /**
   * Steer a shot so the middle of the bat meets the ball. `d` is the offset (root space) from where the
   * clip puts the sweet spot at contact to where the ball will be; it is faded in and out around contact
   * (Gaussian in clip time) and the body leans with it. `miss` pulls the bat off the line once the
   * sim has decided the ball beat the bat.
   */
  setBatAim(clip, d, { t = CONTACT_T, sigma = 0.085 } = {}) {
    this.batAim = clip ? { clip, d, t, sigma, miss: null, missT: 0 } : null;
  }

  /**
   * Aim a shot clip at a ball position (root space) at contact. Iterates because the body lean and the
   * reach fit move the bat too. Returns the offset applied.
   */
  aimShot(clip, ball, maxShift = 0.95) {
    this.batAim = null;
    const c = getClip(clip), p = emptyPose();
    c.sample(CONTACT_T, p);
    if (!p.bat) return null;
    const d = [0, 0, 0];
    const def = DEFENCE_AIM[clip];
    const high = def?.high ? clamp01((ball.y - def.high.from) / def.high.span) : 0;
    const along = SWEET - (high ? high * def.high.up : 0);   // where on the blade the ball is met (from the handle top)
    let fix = [0, 0];
    for (let it = 0; it < 3; it++) {
      this.setBatAim(clip, d.slice());
      this.batAim.footFix = fix;
      this.batAim.high = high;
      c.sample(CONTACT_T, p);
      this.aimBat(p, CONTACT_T);
      this.apply(p, { clip, t: CONTACT_T });
      const { h, y, face } = this.batAxisLocal;
      // the ball sits against the face, a ball radius out from the middle of the blade
      for (let i = 0; i < 3; i++) d[i] += ball.getComponent(i) - face.getComponent(i) * 0.05 - (h.getComponent(i) - y.getComponent(i) * along);
      const len = Math.hypot(d[0], d[1], d[2]);
      if (len > maxShift) for (let i = 0; i < 3; i++) d[i] *= maxShift / len;
      // A block is met in front of the pads: if the front (dodge) foot's pad would be where the bat meets the ball or
      // holds, that foot lands a little further out of the way (the bat has to stay on the ball).
      if (def && this.padShape) {
        this.batAim.d = d.slice();
        for (const tt of [CONTACT_T, 0.5]) {
          c.sample(tt, p);
          this.aimBat(p, tt);
          this.apply(p, { clip, t: tt, pads: false });
          const { h: hh, y: yy } = this.batAxisLocal;
          const fit = { H: hh.toArray(), T: hh.clone().addScaledVector(yy, -BAT_LEN).toArray(), F: [0, 0, 1] };
          // the pad may only go behind the bat or towards the leg side of it, never out in front of it
          const f = this.batAxisLocal.face;
          const allow = v => -v.x * f.x - v.z * f.z <= 0.25 && -v.z <= 0.25;
          const push = this.keepBatOffPads(fit, 1, [def.dodge], false, allow);
          if (push.lengthSq() > 1e-8) {
            fix = [fix[0] - push.x * 1.15, fix[1] - push.z * 1.15];
            const n = Math.hypot(fix[0], fix[1]), cap = def.dodgeMax;
            if (n > cap) fix = [fix[0] * cap / n, fix[1] * cap / n];
          }
          this.batAim.footFix = fix;
        }
      }
    }
    this.setBatAim(clip, d);
    if (def) { this.batAim.footFix = fix; this.batAim.high = high; }
    this.apply(this.pose);
    return d;
  }

  /** The blade (shoulder to toe) in root space at clip time t, with the current aim. */
  bladeAt(clip, t = CONTACT_T) {
    const c = getClip(clip), p = emptyPose();
    c.sample(t, p);
    if (!p.bat) return null;
    if (this.batAim && this.batAim.clip === clip) this.aimBat(p, t);
    this.apply(p, { clip, t });
    const { h, y } = this.batAxisLocal;
    const out = { top: h.clone().addScaledVector(y, -0.3), toe: h.clone().addScaledVector(y, -BAT_LEN) };
    this.apply(this.pose);
    return out;
  }

  /** Where a shot clip puts the middle of the bat at contact with no steering (root space). */
  naturalSweet(clip) {
    const c = getClip(clip), p = emptyPose();
    const keep = this.batAim;
    this.batAim = null;
    c.sample(CONTACT_T, p);
    if (!p.bat) { this.batAim = keep; return null; }
    this.apply(p, { clip, t: CONTACT_T });
    const { h, y } = this.batAxisLocal;
    const out = h.clone().addScaledVector(y, -SWEET);
    this.batAim = keep;
    this.apply(this.pose);
    return out;
  }

  aimBat(p, t, name = this.batAim.clip) {
    const a = this.batAim;
    if (!p.bat) return;
    // A swing is steered only around contact (a Gaussian in clip time); a defensive block stays where it met the
    // ball, from the downswing until the batter recovers (DEFENCE_AIM), with the body and feet on the ball's line.
    // The beaten clip after a stroke keeps the stroke's feet and body (ATTACK_AIM) but not its bat.
    const def = DEFENCE_AIM[a.clip], atk = ATTACK_AIM[name];
    const after = name !== a.clip;
    const g = after ? 0 : def ? window01(t, def.hold) : Math.exp(-0.5 * ((t - a.t) / a.sigma) ** 2);
    if (def && a.high) {
      const k = a.high * g;
      layBack(p.bat, k, def.high);
      // the bottom elbow goes out to the off side (from early in the downswing, ahead of the hands going up), so the
      // forearm stays off the handle as the bat comes down and up to the ball
      const e = a.high * window01(t, [0.02, 0.1, def.hold[2], def.hold[3]]);
      if (p.poleR) p.poleR = [p.poleR[0] * (1 - e), p.poleR[1] * (1 - e) - 0.2 * e, p.poleR[2] * (1 - e) + e];
    }
    let dx = a.d[0] * g, dy = a.d[1] * g, dz = a.d[2] * g;
    if (a.miss && t > a.missT && !after) {
      const k = Math.min(1, (t - a.missT) / 0.05) * Math.exp(-0.5 * ((t - a.t) / (a.sigma * 1.6)) ** 2);
      dx += a.miss[0] * k; dy += a.miss[1] * k; dz += a.miss[2] * k;
    }
    for (const k of ['H', 'T']) { p.bat[k][0] += dx; p.bat[k][1] += dy; p.bat[k][2] += dz; }
    // the body goes with the hands: weight forward/back, bend over a low ball, stand taller for a high one,
    // and stretch further towards a ball well wide of the shot's line
    const wide = Math.max(0, Math.abs(dz) - 0.35) * Math.sign(dz);
    if (def) {
      const lim = v => Math.max(-def.max, Math.min(def.max, v));
      p.root[0] += dx * def.body[0]; p.root[1] += Math.max(-0.07, Math.min(0.03, dy * 0.45)); p.root[2] += lim(dz * def.body[1]);
      // the feet step to the line as they move and back again as they recover; a foot whose pad would be in the
      // bat's way goes a little further out of it (footFix, worked out once in aimShot)
      if (p.legIK > 0.001) {
        for (const [side, f] of Object.entries(def.feet)) {
          const ft = p['ft' + side];
          if (!ft) continue;
          const w = window01(t, [...f.in, ...f.out]);
          const fix = side === def.dodge && a.footFix ? a.footFix : [0, 0];
          ft[0] += (lim(a.d[0] * f.x) + fix[0]) * w;
          ft[1] += (lim(a.d[2] * f.z) + fix[1]) * w;
          if (a.high) ft[3] = Math.max(ft[3], a.high * def.high.toes * w);   // up on the toes to a rising ball
        }
      }
    } else if (atk?.window) {
      // a stroke: the stepping foot goes to the ball's line while it is in the air (and back with its recovery step),
      // and the body goes with it and stays over it through the follow-through, so nothing slides on the grass
      const lim = v => Math.max(-atk.max, Math.min(atk.max, v));
      const wb = window01(t, atk.window), wd = a.d[2], wideD = Math.max(0, Math.abs(wd) - 0.35) * Math.sign(wd);
      p.root[0] += a.d[0] * atk.body[0] * wb; p.root[1] += Math.min(0.03, dy * 0.45); p.root[2] += (wd * atk.body[1] + wideD * 0.5) * wb;
      if (p.legIK > 0.001) {
        for (const [side, f] of Object.entries(atk.feet)) {
          const ft = p['ft' + side];
          if (!ft) continue;
          const w = window01(t, [...f.in, ...f.out]);
          ft[0] += lim(a.d[0] * f.x) * w;
          ft[1] += lim(a.d[2] * f.z) * w;
        }
      }
    } else {
      p.root[0] += dx * 0.35; p.root[1] += Math.min(0.03, dy * 0.45); p.root[2] += dz * 0.3 + wide * 0.5;
    }
    p.torso[0] -= dy * 28;
  }

  /** Snap directly to a pose (used by replays). */
  applyPose(p) { copyPose(this.pose, p); this.apply(p); }

  /**
   * Pose the skeleton (and a worn body). ctx: the clip and clip time the pose is from (default: what is playing),
   * which decides whether the pads may push the bat (not around contact in a shot, where it is on the ball);
   * pads: false never.
   */
  apply(p, ctx = null) {
    const b = this.b;
    const rot = (bone, r, k = 1) => bone.rotation.set(r[0] * DEG * k, r[1] * DEG * k, r[2] * DEG * k);
    // Hips carry the whole body (root rotation is used for dives).
    b.hips.position.set(p.root[0], HIP_HEIGHT + p.root[1], p.root[2]);
    b.hips.rotation.set((p.hips[0] + p.rootRot[0]) * DEG, (p.hips[1] + p.rootRot[1]) * DEG, (p.hips[2] + p.rootRot[2]) * DEG);
    // The torso bend/twist is shared between the lower spine and the chest, the head turn between neck and head.
    rot(b.spine, p.torso, 0.45); rot(b.chest, p.torso, 0.55);
    rot(b.neck, p.head, 0.35); rot(b.head, p.head, 0.65);
    rot(b.armL, p.armL); rot(b.foreL, p.foreL); rot(b.handL, p.handL);
    rot(b.armR, p.armR); rot(b.foreR, p.foreR); rot(b.handR, p.handR);
    rot(b.thighL, p.thighL); rot(b.shinL, p.shinL);
    rot(b.thighR, p.thighR); rot(b.shinR, p.shinR);
    // Keep the feet flat: the ankle cancels the leg's pitch and roll (not while diving / airborne rotations).
    const flat = Math.abs(p.rootRot[0]) + Math.abs(p.rootRot[2]) < 25 ? 0.9 : 0;
    for (const s of ['L', 'R']) {
      const th = p['thigh' + s], sh = p['shin' + s], f = p['foot' + s];
      b['foot' + s].rotation.set((f[0] - (p.hips[0] + th[0] + sh[0]) * flat) * DEG, f[1] * DEG, (f[2] - (p.hips[2] + th[2] + sh[2]) * flat) * DEG);
    }
    if (p.legIK > 0.001 && p.ftL && p.ftR) {
      this.root.updateMatrixWorld(true);
      const w = Math.min(1, p.legIK);
      this.solveLeg('L', p.ftL, w);
      this.solveLeg('R', p.ftR, w);
    }
    this.groundFeet(p);
    if (p.gaze && p.gaze[2] > 1e-3) this.aimHead(p.gaze); else { this.headYaw = null; this.headAim = null; }
    // the ball sits in the right hand: when the pose says so, or whenever this player is holding it
    this.ball.visible = !!(p.ballHand === 'R' || this.holdingBall) && this.showBall !== false;
    if (this.finger) this.finger.visible = p.point > 0;
    // A hand with an IK target (mostly) on it has let go of the bat: the bat is held in the other hand.
    const wL = p.ikL ? (p.ikLw ?? 1) : 0, wR = p.ikR ? (p.ikRw ?? 1) : 0;
    this.gripL = wL < 0.02; this.gripR = wR < 0.02;
    if (this.bat) {
      if (p.bat) {
        this.bat.visible = true;
        const fit = this.fitBat(p.bat, wL < 0.5, wR < 0.5);
        // out of the pads and the body; in a shot not around the contact, where the swing is aimed at the ball
        let wBody = 0;
        if (ctx?.pads !== false) {
          const clip = ctx ? ctx.clip : this.clip, ct = ctx ? ctx.t : this.clipT;
          const shot = clip && clip.startsWith('shot_');
          const w = shot ? Math.min(1, Math.max(0, (Math.abs((ct ?? 1) - CONTACT_T) - 0.05) / 0.1)) : 1;
          if (w > 0 && this.padShape) this.keepBatOffPads(fit, w);
          // the body: closer in to contact than the pads (the swing passes the arms and chest just before and after it)
          const wb = shot ? Math.min(1, Math.max(0, (Math.abs((ct ?? 1) - CONTACT_T) - 0.012) / 0.03)) : 1;
          wBody = this.body && this.bodyGuard !== false ? wb : 0;   // the volumes are fitted to the worn model
          (this.guardAcc || (this.guardAcc = new THREE.Quaternion())).identity();
          if (wBody > 0) {
            // the bat before the guard turns it, and the point it turns about (between the hands)
            const f0 = this.fit0 || (this.fit0 = { H: [0, 0, 0], T: [0, 0, 0], F: [0, 0, 1], piv: new THREE.Vector3() });
            for (let i = 0; i < 3; i++) { f0.H[i] = fit.H[i]; f0.T[i] = fit.T[i]; f0.F[i] = fit.F[i]; }
            _bH.fromArray(fit.H);
            f0.piv.copy(_bH).addScaledVector(_ba.fromArray(fit.T).sub(_bH).normalize(), BODY_VOL.pivot);
            this.keepBatOffBody(fit, wBody, false);
          }
        }
        this.placeBat(fit);
        this.root.updateMatrixWorld(true);
        this.solveHandsOnBat(p.poleL, p.poleR);
        this.batFit = wBody > 0 ? fit : null;   // the arms are checked once the worn body has them (below)
        this.batW = wBody;
      } else this.bat.visible = false;
    }
    if (wL > 0.001 || wR > 0.001) {
      this.root.updateMatrixWorld(true);
      if (wL > 0.001) this.reachHand('L', p.ikL, wL, p.poleL);
      if (wR > 0.001) this.reachHand('R', p.ikR, wR, p.poleR);
    }
    if (this.body) {
      this.body.update();   // a worn model copies the finished pose
      // and the blade out of its arms, where the worn arms really are (they reach the handle their own way): turning
      // the bat moves the hands a little, so up to twice
      const fit = this.batFit;
      if (fit && this.bat?.visible && !(wL > 0.001 || wR > 0.001)) {
        for (let i = 0; i < 2 && this.keepBatOffBody(fit, this.batW, true); i++) {
          this.placeBat(fit);
          this.root.updateMatrixWorld(true);
          this.solveHandsOnBat(p.poleL, p.poleR);
          this.body.update();
        }
        // While playing, the guard's turn eases in and out (time constant GUARD_TAU) instead of jumping from one frame
        // to the next when the swing comes near the body; never near contact, where the bat must be on the ball.
        if (this.guardDt != null) this.smoothGuard(fit, p, this.batW);
      }
      this.batFit = null;
    }
  }

  /** Small proportion errors in the authored poses are corrected so the soles stay on the grass. */
  groundFeet(p) {
    this.root.updateMatrixWorld(true);
    let minY = Infinity;
    for (const s of ['L', 'R']) {
      this.b['foot' + s].getWorldPosition(_v1);
      this.root.worldToLocal(_v1);
      const lift = p?.legIK > 0.001 ? (p['ft' + s]?.[4] || 0) * Math.min(1, p.legIK) : 0;   // a foot meant to be off the ground
      minY = Math.min(minY, _v1.y - LIMB.ankle - lift);
    }
    if (minY < 0.12) this.b.hips.position.y -= minY;   // lift out of the ground / settle small floats; real jumps (> 12 cm) are kept
  }

  /**
   * Put a hand on a target (root space) with weight w: part way between where the arm's pose (or the bat) has
   * it and the target, by turning the arm bones part of the way (pole: the elbow's direction, root space).
   */
  reachHand(side, target, w, pole = null) {
    const upper = this.b['arm' + side], fore = this.b['fore' + side];
    const q0 = _q3.copy(upper.quaternion), q1 = _q4.copy(fore.quaternion);
    this.solveArm(side, this.root.localToWorld(_v10.set(target[0], target[1], target[2])), pole);
    if (w < 0.999) {
      upper.quaternion.slerpQuaternions(q0, _q5.copy(upper.quaternion), w);
      fore.quaternion.slerpQuaternions(q1, _q5.copy(fore.quaternion), w);
      upper.updateMatrixWorld(true);
    }
  }

  /**
   * Keep the bat within arm's reach: if a grip is further from its shoulder than the arm can stretch,
   * slide the whole bat towards that shoulder (hands never float off the handle). Only the hands holding it count.
   */
  fitBat(bat, holdL = true, holdR = true) {
    this.root.updateMatrixWorld(true);
    const reach = LIMB.upper + LIMB.fore + 0.075 - 0.012;
    const H = _f1.set(...bat.H), T = _f2.set(...bat.T);
    const a = _f3.copy(H).sub(T).normalize();
    for (let it = 0; it < 3; it++) {
      let worst = 0;
      for (const [side, off] of [['L', 0.05], ['R', 0.15]]) {
        if (side === 'L' ? !holdL : !holdR) continue;
        const sh = this.root.worldToLocal(this.b['arm' + side].getWorldPosition(_f4));
        const grip = _f5.copy(H).addScaledVector(a, -off);
        const d = grip.distanceTo(sh) - reach;
        if (d > worst) { worst = d; _f6.copy(sh).sub(grip).normalize(); }
      }
      if (worst <= 1e-4) break;
      H.addScaledVector(_f6, worst); T.addScaledVector(_f6, worst);
    }
    // the toe never digs into the turf
    const toeY = H.y - a.y * BAT_LEN;
    if (toeY < 0.012) { H.y += 0.012 - toeY; T.y += 0.012 - toeY; }
    this._fit = this._fit || { H: [0, 0, 0], T: [0, 0, 0], F: [0, 0, 1] };
    H.toArray(this._fit.H); T.toArray(this._fit.T); this._fit.F = bat.F;
    return this._fit;
  }

  /**
   * Keep the blade out of the leg pads the worn body has on (RiggedBody.pads): each pad is its own box, where the
   * leg has put it this frame. If the blade (thickened to its width and depth) is inside one, the bat is moved out
   * along whichever way costs least: in front of a pad, past one of its sides, or (dearest: towards the legs and the
   * body) behind it, by the distance that clears both pads at once. The hands go with it. Returns the move (root
   * space); with apply false only works it out. sides: which pads count; allow(dir): which ways (unit, root space).
   */
  keepBatOffPads(fit, weight = 1, sides = ['L', 'R'], apply = true, allow = null) {
    const body = this.body, root = this.root;
    const shift = _k4.set(0, 0, 0);
    if (!body?.pads) return shift;
    body.update({ arms: false });                       // the worn legs and their pads where this pose puts them
    const box = body.padBox, S = root.getWorldScale(_k9).x;
    const r = 0.06 * S;                                  // the blade round its centre line (11 cm wide, 8 cm deep), m
    // H and T only give the bat's direction (keys are interpolated point by point, so mid-swing they can be closer
    // together than the bat is long): the toe is a bat length down from the top of the handle
    const H = _k1.fromArray(fit.H), yAx = _k3.fromArray(fit.T).sub(H).negate().normalize();
    const T = _k2.copy(H).addScaledVector(yAx, -BAT_LEN);
    const toRoot = _m4.copy(root.matrixWorld).invert();
    // each pad: its inflated box, the blade samples (toe to the shoulder of the blade) in its own space, its axes
    let n = 0, inside = false;
    for (const side of sides) {
      const pad = body.pads[side];
      if (!pad) continue;
      const P = _pads[n++], inv = P.inv.copy(pad.matrixWorld).invert();
      for (let i = 0; i < 3; i++) { _ax[i].setFromMatrixColumn(pad.matrixWorld, i); P.sc[i] = _ax[i].length(); }
      P.lo[0] = box.min.x - r / P.sc[0]; P.lo[1] = box.min.y - r / P.sc[1]; P.lo[2] = box.min.z - r / P.sc[2];
      P.hi[0] = box.max.x + r / P.sc[0]; P.hi[1] = box.max.y + r / P.sc[1]; P.hi[2] = box.max.z + r / P.sc[2];
      for (let i = 0; i <= 8; i++) {
        const q = root.localToWorld(P.q[i].copy(T).addScaledVector(yAx, 0.56 * i / 8)).applyMatrix4(inv);
        if (q.x > P.lo[0] && q.x < P.hi[0] && q.y > P.lo[1] && q.y < P.hi[1] && q.z > P.lo[2] && q.z < P.hi[2]) inside = true;
      }
      // the ways out of this pad, in root space: front (its +z), back, and its two sides (bias: how much we mind it)
      for (let k = 0; k < 4; k++) {
        const W = P.ways[k], [axis, sg] = WAYS[k];
        W.dir.copy(_ax[axis]).transformDirection(toRoot).multiplyScalar(sg);
      }
    }
    if (!inside) return shift;
    // the least-cost way out: for each way, how far along it every sample is clear of every pad (slab intervals)
    const o = _k5.set(0, 0, 0).applyMatrix4(root.matrixWorld);
    let best = null, bestT = 0, bestCost = Infinity;
    for (let pi = 0; pi < n; pi++) for (let k = 0; k < 4; k++) {
      const W = _pads[pi].ways[k];
      if (allow && !allow(W.dir)) continue;
      const dW = _k6.copy(W.dir).transformDirection(root.matrixWorld).multiplyScalar(S).add(o);   // 1 root unit along it
      let m = 0;
      for (let pj = 0; pj < n; pj++) {
        const P = _pads[pj];
        const D = _k7.copy(dW).applyMatrix4(P.inv).sub(_k8.copy(o).applyMatrix4(P.inv));
        for (let i = 0; i <= 8; i++) {
          const q = P.q[i];
          let t0 = -Infinity, t1 = Infinity;
          for (let c = 0; c < 3 && t0 < t1; c++) {
            const qc = q.getComponent(c), dc = D.getComponent(c);
            if (Math.abs(dc) < 1e-9) { if (qc <= P.lo[c] || qc >= P.hi[c]) t1 = -Infinity; continue; }
            let ta = (P.lo[c] - qc) / dc, tb = (P.hi[c] - qc) / dc;
            if (ta > tb) { const x = ta; ta = tb; tb = x; }
            if (ta > t0) t0 = ta;
            if (tb < t1) t1 = tb;
          }
          if (t0 < t1 && t1 > 0) { _iv[m * 2] = t0; _iv[m * 2 + 1] = t1; m++; }
        }
      }
      // the first distance >= 0 outside every interval (in the order they start)
      const order = _ord.slice(0, m).sort((x, y) => _iv[x * 2] - _iv[y * 2]);
      let t = 0;
      for (const j of order) if (_iv[j * 2] <= t + 1e-6 && _iv[j * 2 + 1] > t) t = _iv[j * 2 + 1];
      const cost = t * WAYS[k][2];
      if (cost < bestCost) { bestCost = cost; best = W.dir; bestT = t; }
    }
    if (!best) return shift;
    shift.copy(best).multiplyScalar(bestT + 0.002);
    if (!apply) return shift;
    shift.multiplyScalar(weight);
    const toeY = T.y + shift.y;
    if (toeY < 0.012) shift.y += 0.012 - toeY;   // and never into the turf
    for (const k of ['H', 'T']) for (let i = 0; i < 3; i++) fit[k][i] += shift.getComponent(i);
    return shift;
  }


  /**
   * Keep the blade out of the body: the torso (an elliptical capsule along the spine), the helmet (a sphere) and, with
   * arms, the upper arms and forearms (capsules), all fitted to the worn model (BODY_VOL). If the blade (toe to the
   * shoulder of the blade, thickened) is inside one, the bat is turned about the point between the hands (so both
   * hands stay on the handle and the swing keeps its shape) just far enough to clear it; weight w < 1 turns it part of
   * the way. The bat is never just moved off the body. Returns whether the bat was turned.
   */
  keepBatOffBody(fit, w = 1, arms = false) {
    const b = this.b, V = BODY_VOL;
    this.root.updateMatrixWorld(true);
    const toRoot = _bm.copy(this.root.matrixWorld).invert();
    const pos = (o, out) => out.setFromMatrixPosition(o.matrixWorld).applyMatrix4(toRoot);
    // the volumes, root space
    pos(b.hips, _bv[0]); pos(b.neck, _bv[1]);
    _bq.copy(this.root.getWorldQuaternion(_bq2).invert()).multiply(b.chest.getWorldQuaternion(_bq3));
    _bx.set(1, 0, 0).applyQuaternion(_bq); _bz.set(0, 0, 1).applyQuaternion(_bq);
    _bv[2].fromArray(V.helmetAt).applyMatrix4(b.head.matrixWorld).applyMatrix4(toRoot);
    let nCaps = 0;
    if (arms) for (const sd of ['L', 'R']) {
      // the worn model's arm (shoulder, elbow, wrist) where it has been drawn, else ours
      const [u, m, e] = this.body?.limbs?.['arm' + sd] || [b['arm' + sd], b['fore' + sd], b['hand' + sd]];
      pos(u, _caps[nCaps].a); pos(m, _caps[nCaps].b); _caps[nCaps++].r = V.upper;
      pos(m, _caps[nCaps].a); pos(e, _caps[nCaps].b); _caps[nCaps++].r = V.fore;
    }
    const br = arms ? V.bladeArm : V.blade;
    const H = _bH.fromArray(fit.H), T0 = _bT.fromArray(fit.T);
    const a = _ba.copy(H).sub(T0).normalize();
    const piv = _bP.copy(H).addScaledVector(a, -V.pivot);
    const F = _bF.fromArray(fit.F);
    _bQ.identity();
    let turned = false;
    for (let it = 0; it < 5; it++) {
      // the deepest blade sample inside any volume, and the way out of it
      let worst = 1e-3;
      // the middle of the blade's cross-section is behind the line of the handle (the face is flat, the back is bowed)
      const zf = _bzf.copy(F).addScaledVector(a, -F.dot(a));
      if (zf.lengthSq() > 1e-8) zf.normalize(); else zf.set(0, 0, 0);
      for (let i = 0; i <= 11; i++) {
        const q = _bs.copy(H).addScaledVector(a, -BAT_LEN + (BAT_LEN - V.from) * i / 11).addScaledVector(zf, -V.back);
        // torso: elliptical about the spine (the chest's x and z axes), round over its ends
        const d = segClosest(q, _bv[0], _bv[1], _bc), off = _bo.copy(q).sub(_bc);
        if (d.u > 0 && d.u < 1) {
          const e = ellipseDepth(off.dot(_bx), off.dot(_bz), V.torsoX + br, V.torsoZ + br, _ell);
          if (e.depth > worst) { worst = e.depth; _bn.copy(_bx).multiplyScalar(e.nx).addScaledVector(_bz, e.nz); _bw.copy(q); }
        } else {
          const r = (V.torsoX + V.torsoZ) / 2 + br, len = off.length();
          if (len < r && r - len > worst) { worst = r - len; _bn.copy(len > 1e-6 ? off.multiplyScalar(1 / len) : _bz); _bw.copy(q); }
        }
        // helmet
        const hr = V.helmet + br, hd = q.distanceTo(_bv[2]);
        if (hd < hr && hr - hd > worst) { worst = hr - hd; _bn.copy(q).sub(_bv[2]).multiplyScalar(1 / Math.max(1e-6, hd)); _bw.copy(q); }
        // arms
        for (let c = 0; c < nCaps; c++) {
          const C = _caps[c], cd = segClosest(q, C.a, C.b, _bc).d, rr = C.r + br;
          if (cd < rr && rr - cd > worst) { worst = rr - cd; _bn.copy(q).sub(_bc).multiplyScalar(1 / Math.max(1e-6, cd)); _bw.copy(q); }
        }
      }
      if (worst <= 1e-3) break;
      // turn about the grip so that point moves out along the normal by the depth: angle = depth / |r x n|
      const r = _br.copy(_bw).sub(piv), k = _bk.crossVectors(r, _bn);
      const rn = k.length();
      const ang = clearTurn(worst, rn);
      if (!ang) break;                            // pushed along the bat: turning can't help (and moving it isn't wanted)
      _bq4.setFromAxisAngle(k.multiplyScalar(1 / rn), ang);
      H.sub(piv).applyQuaternion(_bq4).add(piv);
      a.applyQuaternion(_bq4);
      F.applyQuaternion(_bq4);
      _bQ.premultiply(_bq4);
      turned = true;
    }
    if (!turned) return false;
    // the turn (part of it for w < 1), from the bat as it was, about the grip
    const q = w < 0.999 ? _bq4.identity().slerp(_bQ, w) : _bq4.copy(_bQ);
    turnBat(fit, piv, q, this);
    this.guardAcc.premultiply(q);
    return true;
  }

  /** Ease the body guard's turn of the bat over time (see apply): re-place the bat if the eased turn differs. */
  smoothGuard(fit, p, w) {
    const g = this.guardQ || (this.guardQ = new THREE.Quaternion());
    const k = 1 - Math.exp(-Math.max(0, this.guardDt) / GUARD_TAU);
    g.slerp(this.guardAcc, k);
    if (w < 1) g.slerp(this.guardAcc, 1 - w);     // towards contact the guard has no lag at all
    if (Math.abs(g.dot(this.guardAcc)) > 0.99999) return;   // within about half a degree
    const f0 = this.fit0;
    for (let i = 0; i < 3; i++) { fit.H[i] = f0.H[i]; fit.T[i] = f0.T[i]; }
    fit.F = f0.F;
    turnBat(fit, f0.piv, g, this);
    this.placeBat(fit);
    this.root.updateMatrixWorld(true);
    this.solveHandsOnBat(p.poleL, p.poleR);
    this.body.update();
  }

  placeBat({ H, T, F }) {
    const h = _v1.set(...H), t = _v2.set(...T);
    const y = _v3.copy(h).sub(t).normalize();
    const f = _v4.set(...F);
    const z = f.sub(_v5.copy(y).multiplyScalar(f.dot(y)));
    if (z.lengthSq() < 1e-6) z.set(0, 0, 1);
    z.normalize();
    const x = _v5.crossVectors(y, z).normalize();
    this.bat.matrix.makeBasis(x, y, z);
    this.bat.matrix.setPosition(h);
    this.bat.matrixWorldNeedsUpdate = true;
    this.batAxisLocal = { h: h.clone(), y: y.clone(), face: z.clone() };
  }

  solveHandsOnBat(poleL, poleR) {
    const { h, y } = this.batAxisLocal;
    const top = h.clone().addScaledVector(y, -0.05);
    const bottom = h.clone().addScaledVector(y, -0.15);
    this.root.localToWorld(top);
    this.root.localToWorld(bottom);
    this.solveArm('L', top, poleL);
    this.solveArm('R', bottom, poleR);
  }

  /**
   * Two-bone leg IK. ft = [x, z, yaw°, heel] in root space: the ankle goes over (x, z), the foot points
   * along yaw (0 = the way the body faces) and `heel` lifts the heel with the toes kept on the ground.
   * The knee points where the foot does. w blends from the FK pose (0) to the IK solution (1).
   */
  solveLeg(side, ft, w) {
    const thigh = this.b['thigh' + side], shin = this.b['shin' + side], foot = this.b['foot' + side];
    const M = _m2.copy(this.b.hips.matrixWorld).invert().multiply(this.root.matrixWorld);   // root -> hips space
    _qM.setFromRotationMatrix(M);
    const heel = Math.max(0, ft[3] || 0);
    const pitch = Math.asin(Math.min(heel, 0.11) / 0.13);
    const yaw = ft[2] * DEG;
    const T = _l1.set(ft[0], LIMB.ankle + heel + (ft[4] || 0), ft[1]).applyMatrix4(M);   // ft[4]: whole-foot lift (side-steps)
    const kneeYaw = yaw + (side === 'L' ? 0.14 : -0.14);
    const pole = _l2.set(Math.sin(kneeYaw), 0, Math.cos(kneeYaw)).applyQuaternion(_qM);
    const S = thigh.position;
    const a = LIMB.thigh, b = LIMB.shin;
    const dir = _l3.copy(T).sub(S);
    const d = Math.min(a + b - 1e-4, Math.max(Math.abs(a - b) + 1e-3, dir.length()));
    dir.normalize();
    const perp = _l4.copy(pole).addScaledVector(dir, -pole.dot(dir)).normalize();
    const alpha = Math.acos(Math.max(-1, Math.min(1, (a * a + d * d - b * b) / (2 * a * d))));
    const u = _l5.copy(dir).multiplyScalar(Math.cos(alpha)).addScaledVector(perp, Math.sin(alpha));   // hip -> knee
    const f = _l6.copy(S).addScaledVector(u, a).negate().add(T).normalize();                          // knee -> ankle
    // Thigh frame: +y up the bone, +z the kneecap. Shin shares the knee hinge axis (x).
    const yT = u.negate();
    const zT = _l7.copy(pole).addScaledVector(yT, -pole.dot(yT)).normalize();
    const xT = _l8.crossVectors(yT, zT).normalize();
    _qT.setFromRotationMatrix(_m3.makeBasis(xT, yT, zT));
    const yS = f.negate();
    const zS = _l9.crossVectors(xT, yS).normalize();
    _qS.setFromRotationMatrix(_m3.makeBasis(xT, yS, zS));            // shin in hips space
    _qF.setFromEuler(_e1.set(pitch, yaw, 0, 'YXZ')).premultiply(_qM); // foot in hips space
    _qF.premultiply(_q2.copy(_qS).invert());                          // foot relative to the shin
    _qS.premultiply(_q2.copy(_qT).invert());                          // shin relative to the thigh
    thigh.quaternion.slerp(_qT, w);
    shin.quaternion.slerp(_qS, w);
    foot.quaternion.slerp(_qF, w);
    thigh.updateMatrixWorld(true);
  }

  /** Analytic two-bone IK: rotate upper arm and forearm so the palm reaches `target` (world). */
  solveArm(side, target, poleRoot = null) {
    const upper = this.b['arm' + side], fore = this.b['fore' + side];
    const parent = upper.parent;
    parent.updateMatrixWorld(true);
    const inv = _m1.copy(parent.matrixWorld).invert();
    // elbow direction: authored in root space by the clip, else down and slightly out
    if (poleRoot) _pole.set(poleRoot[0], poleRoot[1], poleRoot[2]).transformDirection(_m2.copy(inv).multiply(this.root.matrixWorld));
    else _pole.set(side === 'L' ? 0.55 : -0.55, -1, -0.3).normalize();
    const T = _v1.copy(target).applyMatrix4(inv);
    const Sp = _v2.copy(upper.position);
    const a = LIMB.upper, bLen = LIMB.fore + 0.075;
    const dir = _v3.copy(T).sub(Sp);
    let d = dir.length();
    d = Math.min(a + bLen - 1e-3, Math.max(Math.abs(a - bLen) + 1e-3, d));
    dir.normalize();
    const n = _v5.crossVectors(dir, _pole).normalize();
    const perp = _v6.crossVectors(n, dir).normalize();
    const cosA = (a * a + d * d - bLen * bLen) / (2 * a * d);
    const alpha = Math.acos(Math.max(-1, Math.min(1, cosA)));
    const u = _v7.copy(dir).multiplyScalar(Math.cos(alpha)).addScaledVector(perp, Math.sin(alpha));
    upper.quaternion.setFromUnitVectors(DOWN, u);
    const E = _v8.copy(Sp).addScaledVector(u, a);
    const f = _v9.copy(T).sub(E).normalize();
    f.applyQuaternion(_q1.copy(upper.quaternion).invert());
    fore.quaternion.setFromUnitVectors(DOWN, f);
    upper.updateMatrixWorld(true);
  }

  setPosition(x, z, yaw) {
    this.root.position.set(x, 0, z);
    this.root.rotation.y = yaw;
  }

  dispose() {
    if (this.backPlate) { this.backPlate.material.map.dispose(); this.backPlate.material.dispose(); this.backPlate.geometry.dispose(); }
    this.mesh.skeleton.dispose();
  }
}

const DOWN = new THREE.Vector3(0, -1, 0);
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3(), _v5 = new THREE.Vector3();
const _v6 = new THREE.Vector3(), _v7 = new THREE.Vector3(), _v8 = new THREE.Vector3(), _v9 = new THREE.Vector3();
const _m1 = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _m3 = new THREE.Matrix4(), _m4 = new THREE.Matrix4();
const _ax = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
// keepBatOffPads: per pad its inverse matrix, axis scales, inflated box, blade samples and ways out; slab intervals
const _pads = [0, 1].map(() => ({ inv: new THREE.Matrix4(), sc: [1, 1, 1], lo: [0, 0, 0], hi: [0, 0, 0],
  q: Array.from({ length: 9 }, () => new THREE.Vector3()), ways: Array.from({ length: 4 }, () => ({ dir: new THREE.Vector3() })) }));
// [pad axis, sign, cost per metre]: in front of the pad, past either side of it, behind it (towards the legs)
const WAYS = [[2, 1, 1], [0, 1, 1.25], [0, -1, 1.25], [2, -1, 2]];
const _iv = new Float64Array(2 * 2 * 9 * 2), _ord = Array.from({ length: 2 * 9 * 2 }, (_, i) => i);
const _q3 = new THREE.Quaternion(), _q4 = new THREE.Quaternion(), _q5 = new THREE.Quaternion(), _v10 = new THREE.Vector3();
/** Turn each joint angle of `a` by whole turns to be within half a turn of `b` (so a blend from a to b takes the short way). */
function nearestAngles(a, b) {
  for (const k in a) {
    const va = a[k], vb = b[k];
    if (k === 'root' || !Array.isArray(va) || va.length !== 3 || !Array.isArray(vb)) continue;
    for (let i = 0; i < 3; i++) va[i] -= 360 * Math.round((va[i] - vb[i]) / 360);
  }
}
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _qM = new THREE.Quaternion(), _qT = new THREE.Quaternion(), _qS = new THREE.Quaternion(), _qF = new THREE.Quaternion();
const _e1 = new THREE.Euler();
const _lk = new THREE.Vector3();
/**
 * The body the blade stays out of (root units, fitted to the worn model's mesh): the torso's half-width and half-depth
 * about the spine, the helmet's radius and its centre in the head bone's frame, the upper arm and forearm radii, the
 * blade's half-thickness (against the body, and against the arms where touching is fine), the turning point below the
 * top of the handle (between the hands) and where the blade starts.
 */
const BODY_VOL = { torsoX: 0.17, torsoZ: 0.13, helmet: 0.152, helmetAt: [-0.016, 0.108, 0.044], upper: 0.068, fore: 0.052,
  blade: 0.06, bladeArm: 0.06, back: 0.024, pivot: 0.1, from: 0.29 };
const _bm = new THREE.Matrix4(), _bv = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const [_bx, _bz, _bH, _bT, _ba, _bP, _bF, _bs, _bc, _bo, _bn, _bw, _br, _bk] = Array.from({ length: 14 }, () => new THREE.Vector3());
const [_bq, _bq2, _bq3, _bq4, _bQ] = Array.from({ length: 5 }, () => new THREE.Quaternion());
const _bzf = new THREE.Vector3();
const _caps = Array.from({ length: 4 }, () => ({ a: new THREE.Vector3(), b: new THREE.Vector3(), r: 0 }));
const _segOut = { u: 0, d: 0 }, _ell = { depth: 0, nx: 0, nz: 1 };
/** How fast the body guard's turn of the bat follows what it needs (s). */
const GUARD_TAU = 0.04;
/** Turn a bat fit (H, T, F root space) by q about the point piv; the toe is kept out of the turf. */
function turnBat(fit, piv, q, model) {
  const H = _tH.fromArray(fit.H), a = _ta.copy(H).sub(_tT.fromArray(fit.T)).normalize();
  H.sub(piv).applyQuaternion(q).add(piv);
  a.applyQuaternion(q);
  const toeY = H.y - a.y * BAT_LEN;
  if (toeY < 0.012) H.y += 0.012 - toeY;
  H.toArray(fit.H);
  _tT.copy(H).addScaledVector(a, -BAT_LEN).toArray(fit.T);
  fit.F = _tF.fromArray(fit.F).applyQuaternion(q).toArray(model._fitF || (model._fitF = [0, 0, 1]));
}
const _tH = new THREE.Vector3(), _ta = new THREE.Vector3(), _tT = new THREE.Vector3(), _tF = new THREE.Vector3();
/** Closest point (into out) on segment AB to q; returns { u (0..1 along it), d (distance) } (shared object). */
function segClosest(q, A, B, out) {
  const abx = B.x - A.x, aby = B.y - A.y, abz = B.z - A.z, L2 = abx * abx + aby * aby + abz * abz;
  let u = L2 > 1e-12 ? ((q.x - A.x) * abx + (q.y - A.y) * aby + (q.z - A.z) * abz) / L2 : 0;
  u = u < 0 ? 0 : u > 1 ? 1 : u;
  out.set(A.x + abx * u, A.y + aby * u, A.z + abz * u);
  _segOut.u = u; _segOut.d = out.distanceTo(q);
  return _segOut;
}
// gaze / aimHead
const _gz1 = new THREE.Vector3(), _gz2 = new THREE.Vector3(), _gzE = [0, 0, 0], _gzT = [0, 0, 0], _gzA = [0, 0];
const _gv1 = new THREE.Vector3(), _gv2 = new THREE.Vector3(), _gEu = new THREE.Euler();
const [_gq1, _gq2, _gq3, _gq4, _gq5, _gq6, _gq7] = Array.from({ length: 7 }, () => new THREE.Quaternion());
/** The head turned by yaw (about the chest's up) then pitch (deg, down > 0), as a rotation (into q). */
function headTurn(q, yaw, pitch) { return q.setFromEuler(_gEu.set(pitch * DEG, yaw * DEG, 0, 'YXZ')); }
const _pole = new THREE.Vector3();
const _k1 = new THREE.Vector3(), _k2 = new THREE.Vector3(), _k3 = new THREE.Vector3(), _k4 = new THREE.Vector3(), _k5 = new THREE.Vector3();
const _k6 = new THREE.Vector3(), _k7 = new THREE.Vector3(), _k8 = new THREE.Vector3(), _k9 = new THREE.Vector3(), _k10 = new THREE.Vector3();
const [_f1, _f2, _f3, _f4, _f5, _f6] = Array.from({ length: 6 }, () => new THREE.Vector3());
const [_l1, _l2, _l3, _l4, _l5, _l6, _l7, _l8, _l9] = Array.from({ length: 9 }, () => new THREE.Vector3());

export { sharedMat, JOINTS };
