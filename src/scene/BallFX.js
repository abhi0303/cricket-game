// Small effects round the ball, all in the delivery frame and none of them touching the simulation: a faint
// tapering streak behind a fast ball (it fades out for slow balls), puffs of dust where it bounces (pitch dust on the
// strip, a fainter one on the grass), a little puff where bat meets ball, and the knock of the stumps. Each is one
// draw call with a fixed pool of vertices, updated in place.
import * as THREE from 'three';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _t = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Vector3();

/**
 * A ribbon behind the ball, always turned to the camera: widest and most opaque at the ball, gone at the tail, and
 * only for a ball moving faster than about 50 km/h (more of it the faster it goes). It covers the last `span` seconds.
 */
export class BallTrail {
  constructor(parent, { max = 24, span = 0.16, radius = 0.036, color = '#f3f1ea' } = {}) {
    this.max = max; this.span = span; this.radius = radius;
    this.pts = [];                       // { x, y, z, t, speed }
    const geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 2 * 3);
    this.col = new Float32Array(max * 2 * 4);
    const c = new THREE.Color(color);
    for (let i = 0; i < max * 2; i++) this.col.set([c.r, c.g, c.b, 0], i * 4);
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    const idx = [];
    for (let i = 0; i < max - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    geo.setIndex(idx);
    this.mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
    parent.add(this.mesh);
  }

  clear() { this.pts.length = 0; this.mesh.visible = false; }

  /** The ball is at p (frame space) at time t, moving at `speed` m/s (null: work it out from the last point). */
  push(p, t, speed = null) {
    const last = this.pts[this.pts.length - 1];
    if (last && t <= last.t) { if (t < last.t - 0.05) this.pts.length = 0; else return; }   // time went back: a replay
    if (speed == null) speed = last ? Math.hypot(p.x - last.x, p.y - last.y, p.z - last.z) / Math.max(1e-3, t - last.t) : 0;
    this.pts.push({ x: p.x, y: p.y, z: p.z, t, speed });
    while (this.pts.length > this.max || (this.pts.length > 2 && t - this.pts[0].t > this.span)) this.pts.shift();
  }

  /** The ball isn't flying: let the streak die away. */
  fade() { this.pts.shift(); if (this.pts.length < 2) this.pts.length = 0; }

  /** Rebuild the ribbon for a camera at camLocal (frame space). */
  update(camLocal) {
    const P = this.pts, n = P.length;
    if (n < 2 || !camLocal) { this.mesh.visible = false; return; }
    const head = P[n - 1];
    const strength = Math.max(0, Math.min(1, (head.speed - 14) / 22));
    if (strength <= 0.01) { this.mesh.visible = false; return; }
    this.mesh.visible = true;
    for (let i = 0; i < this.max; i++) {
      const k = Math.min(n - 1, i), p = P[k];
      const u = n > 1 ? k / (n - 1) : 1;                         // 0 tail .. 1 at the ball
      const prev = P[Math.max(0, k - 1)], next = P[Math.min(n - 1, k + 1)];
      _t.set(next.x - prev.x, next.y - prev.y, next.z - prev.z);
      _c.set(camLocal.x - p.x, camLocal.y - p.y, camLocal.z - p.z);
      _s.crossVectors(_t, _c);
      const len = _s.length();
      if (len < 1e-6) _s.set(0, 1, 0); else _s.multiplyScalar(1 / len);
      const w = this.radius * (0.2 + 0.8 * u);
      _a.set(p.x, p.y, p.z).addScaledVector(_s, w);
      _b.set(p.x, p.y, p.z).addScaledVector(_s, -w);
      this.pos.set([_a.x, _a.y, _a.z, _b.x, _b.y, _b.z], i * 6);
      const alpha = i < n ? 0.34 * strength * Math.pow(u, 1.7) : 0;
      this.col[i * 8 + 3] = alpha; this.col[i * 8 + 7] = alpha;
    }
    const g = this.mesh.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.color.needsUpdate = true;
  }
}

const DUST_VERT = /* glsl */`
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
uniform float uScale;
varying float vA;
varying vec3 vC;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(aSize * uScale / max(0.05, -mv.z), 0.0, 512.0);
  vA = aAlpha; vC = aColor;
}`;
const DUST_FRAG = /* glsl */`
varying float vA;
varying vec3 vC;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d) * 2.0;
  float a = vA * pow(clamp(1.0 - r, 0.0, 1.0), 1.6);
  if (a < 0.004) discard;
  gl_FragColor = vec4(vC, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Soft puffs (dust, chalk), from a fixed pool of particles drawn as one set of points. */
export class DustFX {
  constructor(parent, max = 72) {
    this.max = max;
    this.parts = Array.from({ length: max }, () => ({ life: 0, age: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, s0: 0.1, s1: 0.4, a: 0.3, r: 1, g: 1, b: 1 }));
    this.next = 0;
    const geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 3); this.size = new Float32Array(max); this.alpha = new Float32Array(max); this.color = new Float32Array(max * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.color, 3).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({ vertexShader: DUST_VERT, fragmentShader: DUST_FRAG, uniforms: { uScale: { value: 500 } }, transparent: true, depthWrite: false });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
    this.points.visible = false;
    const size = new THREE.Vector2();
    this.points.onBeforeRender = (renderer, scene, camera) => {
      renderer.getDrawingBufferSize(size);
      mat.uniforms.uScale.value = size.y / (2 * Math.tan((camera.fov || 45) * Math.PI / 360));
    };
    this.live = 0;
    parent.add(this.points);
  }

  clear() { for (const p of this.parts) p.life = 0; this.live = 0; this.points.visible = false; }

  /**
   * A puff of `count` particles at p (frame space): spread (m/s) sideways, up (m/s), sizes s0 → s1 (m) over `life`
   * seconds, starting at opacity `alpha`, in colour `color` (linear THREE.Color). dir: an optional push along x, z.
   */
  burst(p, { count = 8, spread = 0.8, up = 0.6, s0 = 0.08, s1 = 0.45, life = 0.8, alpha = 0.32, color, dir = null, rng = Math.random } = {}) {
    for (let i = 0; i < count; i++) {
      const q = this.parts[this.next];
      this.next = (this.next + 1) % this.max;
      const ang = rng() * Math.PI * 2, sp = spread * (0.35 + 0.65 * rng());
      Object.assign(q, {
        life: life * (0.75 + 0.5 * rng()), age: 0,
        x: p.x + (rng() - 0.5) * 0.08, y: Math.max(0.02, p.y), z: p.z + (rng() - 0.5) * 0.08,
        vx: Math.cos(ang) * sp + (dir ? dir.x : 0), vy: up * (0.5 + 0.5 * rng()), vz: Math.sin(ang) * sp + (dir ? dir.z : 0),
        s0: s0 * (0.8 + 0.4 * rng()), s1: s1 * (0.75 + 0.5 * rng()), a: alpha * (0.7 + 0.3 * rng()),
        r: color.r, g: color.g, b: color.b,
      });
    }
    this.points.visible = true;
  }

  update(dt) {
    if (!this.points.visible) return;
    let live = 0;
    for (let i = 0; i < this.max; i++) {
      const q = this.parts[i];
      if (q.life > 0 && q.age < q.life) {
        q.age += dt;
        const drag = Math.exp(-3.2 * dt);
        q.vx *= drag; q.vz *= drag; q.vy = q.vy * drag - 0.4 * dt;
        q.x += q.vx * dt; q.y = Math.max(0.03, q.y + q.vy * dt); q.z += q.vz * dt;
        const u = Math.min(1, q.age / q.life);
        this.pos[i * 3] = q.x; this.pos[i * 3 + 1] = q.y; this.pos[i * 3 + 2] = q.z;
        this.size[i] = q.s0 + (q.s1 - q.s0) * (1 - (1 - u) * (1 - u));
        this.alpha[i] = q.a * (1 - u) * (1 - u) * Math.min(1, u * 12 + 0.2);
        this.color[i * 3] = q.r; this.color[i * 3 + 1] = q.g; this.color[i * 3 + 2] = q.b;
        live++;
      } else { this.alpha[i] = 0; this.size[i] = 0; }
    }
    const g = this.points.geometry.attributes;
    g.position.needsUpdate = true; g.aSize.needsUpdate = true; g.aAlpha.needsUpdate = true; g.aColor.needsUpdate = true;
    this.live = live;
    if (!live) this.points.visible = false;
  }
}

/**
 * Watches a ball's height for bounces: a fall that turns into a rise within a ball's height of the ground. feed()
 * returns { x, z, vy } (vy: the speed it came down at, m/s) on the frame after the bounce, else null.
 */
export class BounceWatch {
  constructor() { this.reset(); }
  reset() { this.h = []; }
  feed(p, t) {
    const h = this.h;
    if (h.length && t <= h[h.length - 1].t) { if (t < h[h.length - 1].t - 0.05) h.length = 0; else return null; }
    h.push({ x: p.x, y: p.y, z: p.z, t });
    if (h.length > 3) h.shift();
    if (h.length < 3) return null;
    const [a, b, c] = h;
    if (b.y < 0.2 && b.y <= a.y && c.y > b.y + 0.002) {
      const vy = (a.y - b.y) / Math.max(1e-3, b.t - a.t);
      if (vy > 1.2) { this.h = [c]; return { x: b.x, z: b.z, vy }; }
    }
    return null;
  }
}

export const DUST = {
  pitch: new THREE.Color('#e4d7b8'),
  grass: new THREE.Color('#8c8a5e'),
  chalk: new THREE.Color('#f1ede2'),
};
