// Generates src/game/BatHulls.js: each bat's collision shape for BatContact, as a stack of convex cross-sections, and
// the worn leg pad's (pad before bat).
//
// A cross-section is given by its support h_k = max over the section of (cos θk, sin θk) · (x, z), in K = 32 fixed
// directions θk = 2πk/K (bat space: x across the face, z the face direction). Between stations the supports are linear
// in y. Each station's supports are taken over the bat's surface from the station above to the one below (the
// triangles clipped to that band), so the linear stack contains the whole bat; stations are kept every millimetre and
// then thinned wherever the line between the kept ones stays within TOL of the dense stack. Supports are rounded up to
// the next 0.01 mm, which keeps the stack containing the bat.
//
// The 3D model comes from assets/models/gear/bat.glb (its SHA-256 is recorded: tests/batContact.test.js fails if the
// model changes without this being run again). The built-in bat is rebuilt here from the same numbers
// CharacterGeometry.buildBatBlade / buildBatHandle use (BatGeometry.BUILTIN_BLADE; the handle's rings, cap and splice),
// and scripts/verify/batHullCheck.mjs checks the drawn meshes of both bats against the result in the browser.
// The pad: assets/models/gear/pad.glb (sha256 recorded too) in its own axes, each axis scaled as the worn pad is
// (Rig.js WORN_RIG.fielder.pads: the pad's placement on the shin is a rotation with a different scale on each axis), so
// the stack is in metres of the body (root units) and only a rigid move puts it on the shin.
//   node scripts/batHulls.mjs            write src/game/BatHulls.js
//   node scripts/batHulls.mjs --check    exit 1 if the file is not what this would write
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { BUILTIN_BLADE } from '../src/game/BatGeometry.js';
import { WORN_RIG } from '../src/scene/Rig.js';

const K = 32, TOL = 0.0005, DY = 0.001, UNIT = 1e-5;
const N = Array.from({ length: K }, (_, k) => [Math.cos(2 * Math.PI * k / K), Math.sin(2 * Math.PI * k / K)]);
const MODEL = new URL('../assets/models/gear/bat.glb', import.meta.url);
const PAD = new URL('../assets/models/gear/pad.glb', import.meta.url);
const OUT = new URL('../src/game/BatHulls.js', import.meta.url);

/** A glTF 2.0 binary's triangles: every primitive of every mesh (the nodes here carry no transforms), each vertex
 *  scaled per axis by `scale`. */
function glbTriangles(url, scale = [1, 1, 1]) {
  const b = readFileSync(url);
  const len = b.readUInt32LE(12), json = JSON.parse(b.subarray(20, 20 + len).toString()), bin = 20 + len + 8;
  if (json.nodes.some(n => n.matrix || n.translation || n.rotation || n.scale)) throw new Error(`${url}: node transforms are not handled`);
  const T = [];
  for (const mesh of json.meshes) for (const prim of mesh.primitives) {
    const acc = json.accessors[prim.attributes.POSITION], bv = json.bufferViews[acc.bufferView];
    const off = bin + (bv.byteOffset || 0) + (acc.byteOffset || 0), stride = bv.byteStride || 12;
    const P = [];
    for (let i = 0; i < acc.count; i++) P.push([0, 1, 2].map(k => b.readFloatLE(off + i * stride + 4 * k) * scale[k]));
    const ia = json.accessors[prim.indices], ibv = json.bufferViews[ia.bufferView], ioff = bin + (ibv.byteOffset || 0) + (ia.byteOffset || 0);
    const at = i => ia.componentType === 5123 ? b.readUInt16LE(ioff + i * 2) : b.readUInt32LE(ioff + i * 4);
    for (let i = 0; i < ia.count; i += 3) T.push([P[at(i)], P[at(i + 1)], P[at(i + 2)]]);
  }
  return T;
}

/** The bat model's triangles (bat space). */
export function modelTriangles(url = MODEL) { return glbTriangles(url); }

/** The worn pad's scale on each of its axes (the left pad's; the right one's differs by under 2e-5 of it). */
export function padScale() {
  const M = WORN_RIG.fielder.pads.L;
  return [0, 1, 2].map(i => +Math.hypot(M[i * 4], M[i * 4 + 1], M[i * 4 + 2]).toPrecision(9));
}

/** The leg pad's triangles, in its own axes scaled as worn (root units). */
export function padTriangles(url = PAD) { return glbTriangles(url, padScale()); }

const sgnPow = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);
/** Triangles between two rings of the same length (closed). */
function band(A, B, out) { for (let i = 0; i < A.length; i++) { const j = (i + 1) % A.length; out.push([A[i], A[j], B[i]], [A[j], B[j], B[i]]); } }

/** The built-in bat's surface as triangles (high quality), from the numbers CharacterGeometry builds it with. */
export function builtinTriangles() {
  const T = [];
  // blade: BUILTIN_BLADE sections lofted (CharacterGeometry.buildBatBlade, 32 segments), capped at the shoulder and toe
  const rings = BUILTIN_BLADE.sections.map(([y, rx, spine, edgeT]) => Array.from({ length: 32 }, (_, i) => {
    const a = Math.PI + (i / 32) * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a);
    const x = sgnPow(c, 0.5) * rx, t = 1 - (x / rx) ** 2;
    const z = sn >= 0 ? sgnPow(sn, 0.35) * BUILTIN_BLADE.face : -(edgeT * 0.5 + (spine - edgeT * 0.5) * t) * sgnPow(-sn, 0.6);
    return [x, y, z];
  }));
  for (let r = 0; r < rings.length - 1; r++) band(rings[r], rings[r + 1], T);
  for (const r of [0, rings.length - 1]) { const c = [0, rings[r][0][1], -0.01]; for (let i = 0; i < 32; i++) T.push([c, rings[r][i], rings[r][(i + 1) % 32]]); }
  // handle: ribbed rings every 20.5 mm (radius 17.8 / 19.1 mm, buildBatHandle); a ring of 64 points bounds the drawn 12-gon
  const circle = (y, r, cz = 0, n = 64) => Array.from({ length: n }, (_, i) => [r * Math.cos(2 * Math.PI * i / n), y, cz + r * Math.sin(2 * Math.PI * i / n)]);
  const hr = Array.from({ length: 15 }, (_, i) => circle(-i * 0.0205, 0.0178 + (i % 2) * 0.0013));
  for (let i = 0; i < hr.length - 1; i++) band(hr[i], hr[i + 1], T);
  // the cap: an ellipsoid at y 0.002, radii 19 x 10 x 19 mm
  const lat = 24, lon = 64, E = [];
  for (let a = 0; a <= lat; a++) { const ph = Math.PI * a / lat; E.push(circle(0.002 + 0.01 * Math.cos(ph), 0.019 * Math.sin(ph), 0, lon)); }
  for (let a = 0; a < lat; a++) band(E[a], E[a + 1], T);
  // the splice: a squared box 24 x 50 x 26 mm round (0, -0.3, 0.002); its bounding box contains it
  const box = y => [[-0.012, y, -0.011], [0.012, y, -0.011], [0.012, y, 0.015], [-0.012, y, 0.015]];
  band(box(-0.275), box(-0.325), T);
  return T;
}

/** A triangle clipped to lo <= y <= hi: the corners of what is left. */
function clip(tri, lo, hi) {
  let poly = tri;
  for (const [s, c] of [[1, lo], [-1, -hi]]) {
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], e = poly[(i + 1) % poly.length], da = s * a[1] - c, de = s * e[1] - c;
      if (da >= 0) out.push(a);
      if ((da >= 0) !== (de >= 0)) { const u = da / (da - de); out.push([a[0] + (e[0] - a[0]) * u, a[1] + (e[1] - a[1]) * u, a[2] + (e[2] - a[2]) * u]); }
    }
    poly = out;
    if (!poly.length) break;
  }
  return poly;
}

/** The stack for a surface: { y: stations (top first), h: supports per station (K each, m) }. */
export function buildHull(T) {
  const ys = T.flat().map(p => p[1]), top = Math.max(...ys), bottom = Math.min(...ys);
  const tMin = T.map(t => Math.min(t[0][1], t[1][1], t[2][1])), tMax = T.map(t => Math.max(t[0][1], t[1][1], t[2][1]));
  const support = (lo, hi) => {
    const h = new Array(K).fill(-Infinity);
    for (let i = 0; i < T.length; i++) {
      if (tMax[i] < lo - 1e-9 || tMin[i] > hi + 1e-9) continue;
      for (const p of clip(T[i], lo, hi)) for (let k = 0; k < K; k++) { const s = N[k][0] * p[0] + N[k][1] * p[2]; if (s > h[k]) h[k] = s; }
    }
    return h;
  };
  const dense = [];
  for (let y = top; y > bottom + 1e-9; y -= DY) dense.push(y);
  if (dense.at(-1) > bottom + 1e-7) dense.push(bottom);
  const Hd = dense.map((y, i) => support(dense[i + 1] ?? y, dense[i - 1] ?? y));
  const keep = [0];
  for (let a = 0; a < dense.length - 1;) {
    let best = a + 1;
    for (let b = a + 2; b < dense.length; b++) {
      let ok = true;
      for (let i = a + 1; i < b && ok; i++) {
        const u = (dense[a] - dense[i]) / (dense[a] - dense[b]);
        for (let k = 0; k < K; k++) { const v = Hd[a][k] + (Hd[b][k] - Hd[a][k]) * u; if (v < Hd[i][k] - 1e-9 || v > Hd[i][k] + TOL) { ok = false; break; } }
      }
      if (ok) best = b; else break;
    }
    keep.push(best);
    a = best;
  }
  // rounded outwards to the unit (the end stations past the ends, to within 0.1 µm): the stack still contains the
  // dense one, and so the bat
  const yOf = (i, n) => (n === 0 ? Math.ceil(dense[i] / UNIT - 0.01) : n === keep.length - 1 ? Math.floor(dense[i] / UNIT + 0.01) : Math.round(dense[i] / UNIT)) * UNIT;
  return { y: keep.map(yOf), h: keep.map(i => Hd[i].map(v => Math.ceil(v / UNIT - 1e-6) * UNIT)) };
}

function source(model, builtin, pad, sha, padSha) {
  const enc = hull => `{\n    y: [${hull.y.map(v => Math.round(v / UNIT)).join(', ')}],\n    h: [\n${hull.h.map(r => '      ' + r.map(v => Math.round(v / UNIT)).join(', ')).join(',\n')},\n    ],\n  }`;
  return `// Generated by scripts/batHulls.mjs: do not edit. Each bat's collision shape for BatContact: stations (bat-space y,
// top first) and, per station, the cross-section's support in ${K} directions (cos θk, sin θk) in the (x, z) plane,
// θk = 2πk/${K}, linear between stations; all in units of ${UNIT} m (0.01 mm), rounded outwards. The stack contains the
// bat: the 3D model (assets/models/gear/bat.glb, sha256 ${sha}) or the built-in one. And the worn leg pad's
// (assets/models/gear/pad.glb, sha256 ${padSha}), along its own y, in its own axes scaled by PAD_SCALE.
export const HULL_K = ${K};
export const HULL_UNIT = ${UNIT};
export const MODEL_SHA256 = '${sha}';
export const PAD_SHA256 = '${padSha}';
export const PAD_SCALE = [${padScale().join(', ')}];
export const HULLS = {
  model: ${enc(model)},
  builtin: ${enc(builtin)},
  pad: ${enc(pad)},
};
`;
}

/** What src/game/BatHulls.js should hold, from the bat model and the built-in bat as they are now. */
export function generated() {
  const sha = f => createHash('sha256').update(readFileSync(f)).digest('hex');
  return source(buildHull(modelTriangles()), buildHull(builtinTriangles()), buildHull(padTriangles()), sha(MODEL), sha(PAD));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const text = generated();
  if (process.argv.includes('--check')) {
    const same = readFileSync(OUT, 'utf8') === text;
    console.log(same ? 'src/game/BatHulls.js is up to date' : 'src/game/BatHulls.js differs from the generator: run node scripts/batHulls.mjs');
    process.exitCode = same ? 0 : 1;
  } else {
    writeFileSync(OUT, text);
    console.log('wrote src/game/BatHulls.js', text.length, 'bytes');
  }
}
