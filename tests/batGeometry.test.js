import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BAT_LEN, SWEET, GRIP, BLADE, BUILTIN_BLADE, BUILTIN_PROFILE, MODEL_BAT, batSection } from '../src/game/BatGeometry.js';
import * as Anim from '../src/scene/Animations.js';

const GLB = new URL('../assets/models/gear/bat.glb', import.meta.url);

/** The bat model's glTF JSON and its vertex positions (plain glTF 2.0 binary, no compression). */
function readGlb(url) {
  const b = readFileSync(url);
  assert.equal(b.readUInt32LE(0), 0x46546c67, 'glTF binary magic');
  const len = b.readUInt32LE(12);
  const json = JSON.parse(b.subarray(20, 20 + len).toString());
  const bin = 20 + len + 8;
  const prim = json.meshes[0].primitives[0];
  const acc = json.accessors[prim.attributes.POSITION], bv = json.bufferViews[acc.bufferView];
  assert.equal(acc.componentType, 5126, 'float positions');
  const off = bin + (bv.byteOffset || 0) + (acc.byteOffset || 0), stride = bv.byteStride || 12;
  const P = [];
  for (let i = 0; i < acc.count; i++) P.push([b.readFloatLE(off + i * stride), b.readFloatLE(off + i * stride + 4), b.readFloatLE(off + i * stride + 8)]);
  return { json, acc, P };
}

test('the bat constants are the ones the game has always used (and Animations still exports them)', () => {
  assert.equal(BAT_LEN, 0.85);
  assert.equal(SWEET, 0.62);
  assert.deepEqual(GRIP, { top: 0.05, bottom: 0.15 });   // PlayerModel.fitBat / solveHandsOnBat
  assert.deepEqual(BLADE, { top: -0.29, toe: -0.85 });
  assert.equal(Anim.BAT_LEN, BAT_LEN);
  assert.equal(Anim.SWEET, SWEET);
  // the built-in blade's sections, as CharacterGeometry.buildBatBlade had them inline before
  assert.deepEqual(BUILTIN_BLADE.sections, [
    [-0.29, 0.03, 0.03, 0.018], [-0.32, 0.052, 0.034, 0.02], [-0.42, 0.054, 0.04, 0.02], [-0.5, 0.054, 0.05, 0.021],
    [-0.58, 0.054, 0.058, 0.022], [-0.66, 0.054, 0.059, 0.023], [-0.72, 0.054, 0.055, 0.024], [-0.78, 0.054, 0.049, 0.024],
    [-0.82, 0.053, 0.042, 0.024], [-0.845, 0.049, 0.034, 0.022], [-0.85, 0.044, 0.03, 0.02],
  ]);
  assert.equal(BUILTIN_BLADE.face, 0.012);
  assert.equal(BUILTIN_PROFILE[0][0], BLADE.top);
  assert.equal(BUILTIN_PROFILE.at(-1)[0], BLADE.toe);
});

test('the 3D bat model is in the game\'s bat frame: one untransformed node, handle top at 0, toe at -BAT_LEN', () => {
  const { json, acc } = readGlb(GLB);
  assert.equal(json.scenes[json.scene ?? 0].nodes.length, 1);
  const node = json.nodes[json.scenes[json.scene ?? 0].nodes[0]];
  for (const k of ['translation', 'rotation', 'scale', 'matrix']) assert.equal(node[k], undefined, `node has no ${k}`);
  assert.equal(node.children, undefined);
  assert.equal(json.meshes.length, 1);
  assert.ok(!json.extensionsUsed?.length, 'no compression extensions');
  const { x, y, z } = MODEL_BAT.bounds;
  const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);
  near(acc.min[0], x[0], 1e-4, 'x min'); near(acc.max[0], x[1], 1e-4, 'x max');
  near(acc.min[1], -BAT_LEN, 1e-6, 'toe'); near(acc.max[1], 0, 1e-6, 'handle top');
  near(acc.min[1], y[0], 1e-6, 'y min'); near(acc.max[1], y[1], 1e-6, 'y max');
  near(acc.min[2], z[0], 1e-4, 'z min'); near(acc.max[2], z[1], 1e-4, 'z max');
});

test('every vertex of the 3D bat lies inside the recorded profile, and the profile is tight', () => {
  const { P } = readGlb(GLB);
  const s = {};
  let worst = 0;
  for (const p of P) {
    const e = batSection(p[1], MODEL_BAT.profile, s);
    assert.ok(e, `vertex at y ${p[1]} is on the bat`);
    worst = Math.max(worst, e.xMin - p[0], p[0] - e.xMax, e.zBack - p[2], p[2] - e.zFace);
  }
  assert.ok(worst <= 0.0005, `outside the profile by at most 0.5 mm (${(worst * 1000).toFixed(2)} mm)`);
  // and it is no bigger than it must be: each edge of each station is reached within 1 mm by the bat between that
  // station's neighbours (the model's rings are not quite square to the bat, so a station covers its band)
  const prof = MODEL_BAT.profile;
  for (let i = 0; i < prof.length; i++) {
    const [y, xMin, xMax, zBack, zFace] = prof[i], hi = prof[i - 1]?.[0] ?? y, lo = prof[i + 1]?.[0] ?? y;
    const ring = P.filter(p => p[1] <= hi + 1e-6 && p[1] >= lo - 1e-6);
    assert.ok(ring.length, `vertices near station ${y}`);
    const ext = [Math.min(...ring.map(p => p[0])), Math.max(...ring.map(p => p[0])), Math.min(...ring.map(p => p[2])), Math.max(...ring.map(p => p[2]))];
    const gaps = [ext[0] - xMin, xMax - ext[1], ext[2] - zBack, zFace - ext[3]];
    assert.ok(gaps.every(g => g <= 0.001), `station ${y} tight: ${gaps.map(g => (g * 1000).toFixed(2)).join(' ')} mm`);
  }
});

test('the two bats: same length and width, but the model\'s blade sits behind the axis', () => {
  const mid = batSection(-SWEET, MODEL_BAT.profile), builtin = batSection(-SWEET, BUILTIN_PROFILE);
  assert.ok(Math.abs((mid.xMax - mid.xMin) - (builtin.xMax - builtin.xMin)) < 0.004, 'widths within 4 mm');
  assert.ok(mid.zFace < 0 && builtin.zFace > 0, 'the model\'s face is behind the bat axis, the built-in one in front of it');
  assert.ok(builtin.zFace - mid.zFace > 0.02 && builtin.zFace - mid.zFace < 0.03, `face ${((builtin.zFace - mid.zFace) * 1000).toFixed(1)} mm apart at the sweet spot`);
  assert.equal(batSection(0.01, MODEL_BAT.profile), null);
  assert.equal(batSection(-0.86, MODEL_BAT.profile), null);
});
