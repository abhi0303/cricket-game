// Developer-only BatContact overlay (?debug=batcontact, which also turns shadow mode on; F9 hides it): the bat's
// collision shape where the physics has it (BatSweep at the sim's time, drawn over the rendered bat), the worn pads'
// collision shapes on the worn shins solved from BatSweep's legs (WornLegs.js), the ball's collision sphere, and the last prediction's contact point and normal, with a panel of the
// prediction and the shadow agreement so far. It reads the view and the sim and changes neither.
import * as THREE from 'three';
import { BatShape, padBoxes, BALL_RADIUS } from '../game/BatContact.js';
import { BatSweep, newBatFrame } from '../game/BatSweep.js';
import { wornShin } from '../game/WornLegs.js';
import { WORN_RIG } from './Rig.js';

export function batContactDebugEnabled(search = location.search) {
  try { return new URLSearchParams(search).get('debug') === 'batcontact'; } catch { return false; }
}

/** The hull's cross-section at station i: the polygon its 32 support planes cut (bat space x, z). */
function section(S, i) {
  let poly = [[-0.3, -0.3], [0.3, -0.3], [0.3, 0.3], [-0.3, 0.3]];
  for (let k = 0; k < S.K; k++) {
    const c = S.c[k], s = S.s[k], h = S.h[i * S.K + k], out = [];
    for (let j = 0; j < poly.length; j++) {
      const a = poly[j], b = poly[(j + 1) % poly.length], da = c * a[0] + s * a[1] - h, db = c * b[0] + s * b[1] - h;
      if (da <= 0) out.push(a);
      if ((da < 0) !== (db < 0)) { const u = da / (da - db); out.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]); }
    }
    poly = out;
    if (!poly.length) break;
  }
  return poly;
}

function hullLines(S, color) {
  const pts = [], rings = [];
  for (let i = 0; i < S.n; i++) rings.push(section(S, i));
  // a ring every few stations (and the ends), and lines down the bat through 8 of the corners
  const step = Math.max(1, Math.round(S.n / 40));
  for (let i = 0; i < S.n; i++) {
    if (i % step && i !== S.n - 1) continue;
    const r = rings[i], y = S.ys[i];
    for (let j = 0; j < r.length; j++) { const a = r[j], b = r[(j + 1) % r.length]; pts.push(a[0], y, a[1], b[0], y, b[1]); }
  }
  for (let d = 0; d < 8; d++) {
    const ang = (d / 8) * Math.PI * 2, ux = Math.cos(ang), uz = Math.sin(ang);
    let prev = null;
    for (let i = 0; i < S.n; i++) {
      const r = rings[i];
      if (!r.length) continue;
      let best = r[0], bv = -Infinity;
      for (const p of r) { const v = p[0] * ux + p[1] * uz; if (v > bv) { bv = v; best = p; } }
      const cur = [best[0], S.ys[i], best[1]];
      if (prev) pts.push(...prev, ...cur);
      prev = cur;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.9 }));
  l.renderOrder = 12; l.frustumCulled = false;
  return l;
}

export class BatContactDebug {
  constructor(stadium, view) {
    this.view = view;
    this.visible = true;
    this.group = new THREE.Group();
    this.group.name = 'batContactDebug';
    stadium.frame.add(this.group);
    this.bat = new THREE.Group();
    this.bat.matrixAutoUpdate = false;
    this.hulls = { model: hullLines(new BatShape('model'), '#00e5ff'), builtin: hullLines(new BatShape('builtin'), '#ffe600') };
    for (const h of Object.values(this.hulls)) this.bat.add(h);
    this.group.add(this.bat);
    const mat = c => new THREE.MeshBasicMaterial({ color: c, wireframe: true, depthTest: false, transparent: true, opacity: 0.8 });
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(BALL_RADIUS, 12, 8), mat('#ffffff'));
    this.hit = new THREE.Mesh(new THREE.SphereGeometry(0.012, 10, 6), new THREE.MeshBasicMaterial({ color: '#ff2bd6', depthTest: false }));
    this.normal = new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), new THREE.Vector3(), 0.25, '#ff2bd6', 0.05, 0.03);
    this.normal.line.material.depthTest = false; this.normal.cone.material.depthTest = false;
    this.padHit = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 6), new THREE.MeshBasicMaterial({ color: '#ff8a00', depthTest: false }));
    for (const o of [this.ball, this.hit, this.normal, this.padHit]) { o.renderOrder = 13; this.group.add(o); }
    this.pads = {};
    const pad = hullLines(new BatShape('pad'), '#7cff4f');
    for (const side of ['L', 'R']) {
      const e = side === 'L' ? pad : new THREE.LineSegments(pad.geometry, pad.material);
      e.matrixAutoUpdate = false; e.renderOrder = 12; e.frustumCulled = false;
      this.pads[side] = e; this.group.add(e);
    }
    this.boxes = padBoxes('fielder');
    this.sweep = new BatSweep();
    this.f = newBatFrame();
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._v = new THREE.Vector3(); this._s = new THREE.Vector3();
    this._shin = { p: [0, 0, 0], q: [0, 0, 0, 1] };
    this.panel = document.createElement('div');
    this.panel.className = 'physics-debug';
    this.panel.style.cssText = 'top:auto;bottom:8px;left:8px;right:auto;max-width:420px';
    document.body.appendChild(this.panel);
    addEventListener('keydown', e => { if (e.code === 'F9') { this.visible = !this.visible; this.apply(); } });
    this.apply();
  }

  apply() { this.group.visible = this.visible; this.panel.style.display = this.visible ? 'block' : 'none'; }

  update(sim) {
    if (!this.visible) return;
    const S = this.view.contactShadow, m = this.view.strikerModel(), sv = this.view.shotView;
    const spec = S?.pending?.spec || S?.last?.spec;
    let shown = false;
    this.ball.visible = !!sim?.ball?.p;
    if (sim?.ball?.p) this.ball.position.set(sim.ball.p.x, sim.ball.p.y, sim.ball.p.z);
    if (sim && m && sv && spec && spec.t0 === sv.t0) {
      this.sweep.setShot(spec);
      const want = this.sweep.clipAt(sim.t), b = m.clip === want.clip ? this.sweep.at(sim.t, this.f) : null;
      if (b) {
        shown = true;
        const s = spec.scale, M = this._m.makeBasis(this._v.fromArray(b.x), this._s.fromArray(b.y), new THREE.Vector3().fromArray(b.z));
        M.scale(this._v.set(s, s, s)).setPosition(b.H[0], b.H[1], b.H[2]);
        this.bat.matrix.copy(M); this.bat.matrixWorldNeedsUpdate = true;
        const shape = S.pending?.shape || S.last?.shape || 'model';
        this.hulls.model.visible = shape === 'model'; this.hulls.builtin.visible = shape === 'builtin';
        // the pads on the worn shins (the pad's own axes and origin on the shin, the shin's turn, the player's)
        const rig = this.sweep.rig, c = Math.cos(spec.yaw), sn = Math.sin(spec.yaw), legs = WORN_RIG[spec.body]?.legs;
        for (const side of ['L', 'R']) {
          const e = this.pads[side], box = this.boxes[side];
          e.visible = !!legs;
          if (!legs) continue;
          const sh = wornShin(legs, rig, side, this._shin, s);
          const q = this._q.set(sh.q[0], sh.q[1], sh.q[2], sh.q[3]);
          const ax = [0, 1, 2].map(i => new THREE.Vector3().fromArray(box.a[i]).applyQuaternion(q));
          const ctr = new THREE.Vector3().fromArray(box.o).applyQuaternion(q).add(this._v.fromArray(sh.p));
          const toF = v => new THREE.Vector3(v.x * c + v.z * sn, v.y, -v.x * sn + v.z * c);
          const P = toF(ctr).multiplyScalar(s).add(new THREE.Vector3(spec.x, 0, spec.z));
          e.matrix.makeBasis(toF(ax[0]).multiplyScalar(box.mx), toF(ax[1]), toF(ax[2])).scale(this._s.set(s, s, s)).setPosition(P);
          e.matrixWorldNeedsUpdate = true;
        }
      }
    }
    this.bat.visible = shown;
    for (const side of ['L', 'R']) if (!shown) this.pads[side].visible = false;
    const r = S?.last?.rec, cur = r && sv && r.t0 === sv.t0;
    this.hit.visible = this.normal.visible = !!(cur && r.hit);
    if (cur && r.hit) {
      this.hit.position.fromArray(r.p);
      this.normal.position.fromArray(r.p);
      this.normal.setDirection(this._v.fromArray(r.n));
    }
    this.padHit.visible = !!(cur && r.pad);
    if (cur && r.pad) this.padHit.position.fromArray(r.pad.p);
    const st = S ? S.stats() : null, f = (v, d = 1) => (v == null ? '—' : (+v).toFixed(d));
    const rows = [
      ['Mode', S ? S.mode : 'legacy (no shadow)'],
      ['Shot', cur ? `${r.clip} × ${f(r.rate, 2)}` : '—'],
      ['Legacy', cur ? `${r.legacy.result}${r.legacy.edgeType ? ' / ' + r.legacy.edgeType : ''}${r.legacy.reason ? ' (' + r.legacy.reason + ')' : ''}` : '—'],
      ['Physics', cur ? (r.hit ? `${r.zone}${r.edgeSide ? ' / ' + r.edgeSide : ''}${r.grazing ? ', grazing' : ''} at ${f(r.dt * 1000, 2)} ms (ct ${f(r.ct, 3)})` : r.pad ? `pad ${r.pad.side} first` : `no contact (closest ${f(r.minDistance * 1000, 0)} mm)`) : '—'],
      ['Window', cur && r.hit ? (r.synced ? 'synced (guards off: drawn bat = physics bat)' : `guards ${f(r.guard[0], 2)} / ${f(r.guard[1], 2)}`) : '—'],
      ['Search', cur ? `${r.steps} steps, ${f(r.ms, 2)} ms` : '—'],
      ['Agreement', st && st.n ? `contact ${st.contactAgree}/${st.n}, kind ${st.kindAgree}/${st.n}, pad first ${st.padFirst}` : '—'],
    ];
    this.panel.innerHTML = `<b>BatContact debug</b> <small>(F9 hides)</small><table>${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('')}</table>`;
  }
}
