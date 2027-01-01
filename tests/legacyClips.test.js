// The animation clips as they were before P3D faces (ceb2bb4): every clip then (the legacy strokes, the P3C-2
// physical-mode ones, and every other clip), the stroke aim profiles (ATTACK_AIM, DEFENCE_AIM) and which beaten clip
// follows which stroke. P3D faces only adds clips (Animations.ANCHORED_CLIPS: the cover drive's, flick's and pull's
// physical-mode clips and their beaten clips); every clip that was there samples exactly as it did.
// Each clip is sampled every 1/30 s over its length, and at the contact key. The fixture holds, per clip:
// - exact: an FNV-1a hash of every sampled value to its last bit, checked only on the platform it was written on
//   (exactOn): V8's Math.sin, cos, pow, ... differ in their last bits between arm64 macOS and x64 Linux (where the
//   deploy's tests run; see tests/p3cEquivalence.test.js), so a pose's numbers do too;
// - n and two weighted sums of every sampled number (weights 1 + frac(i phi), distinct for each value), checked
//   everywhere to 1e-7: any value moved by more than about 1e-7 moves them, a last-bit difference does not.
//
//   LEGACY_CLIPS_WRITE=1 node --test tests/legacyClips.test.js
//     rewrite the fixture (only from code known to be ceb2bb4's clips)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { CLIPS, ATTACK_AIM, DEFENCE_AIM, BEATEN_OF, CONTACT_T, emptyPose } from '../src/scene/Animations.js';

const FIXTURE = new URL('./fixtures/legacy-clips.json', import.meta.url);
const PLATFORM = `${process.platform}-${process.arch}`;
/** The clips P3D faces adds (physical mode only), and nothing else. */
const ADDED = ['shot_coverDrivePhys', 'shot_flickPhys', 'shot_pullPhys', 'beaten_coverDrivePhys', 'beaten_flickPhys', 'beaten_pullPhys'];

function fnv(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
const PHI1 = 0.6180339887498949, PHI2 = 0.7548776662466927;
/** A value's print: the exact hash of its JSON, its numbers' count and two weighted sums. */
function print(value) {
  let n = 0, s1 = 0, s2 = 0;
  const walk = v => {
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) return;
      s1 += v * (1 + ((n * PHI1) % 1)); s2 += v * (1 + ((n * PHI2) % 1)); n++;
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') for (const k of Object.keys(v).sort()) walk(v[k]);
  };
  walk(value);
  return { exact: fnv(JSON.stringify(value)), n, s1, s2 };
}
function clipSamples(name) {
  const clip = CLIPS[name], pose = emptyPose(), out = [];
  const steps = Math.floor(clip.dur * 30 + 1e-9);
  for (let i = 0; i <= steps; i++) { clip.sample(i / 30, pose); out.push(JSON.parse(JSON.stringify(pose))); }
  clip.sample(CONTACT_T, pose); out.push(JSON.parse(JSON.stringify(pose)));
  clip.sample(clip.dur, pose); out.push(JSON.parse(JSON.stringify(pose)));
  return out;
}
function prints(names) {
  const clips = {};
  for (const name of names) clips[name] = print(clipSamples(name));
  const attack = {};
  for (const k of Object.keys(ATTACK_AIM).filter(k => names.includes(k))) attack[k] = print(ATTACK_AIM[k]);
  const beatenOf = Object.fromEntries(Object.entries(BEATEN_OF).filter(([k]) => names.includes(k)));
  return { clips, attack, defence: print(DEFENCE_AIM), beatenOf };
}
const near = (a, b) => Math.abs(a - b) <= 1e-7 * Math.max(1, Math.abs(b));

test('P3D faces: every clip there was before samples as it did; the only new clips are the three anchored strokes\'', t => {
  if (process.env.LEGACY_CLIPS_WRITE) {
    const names = Object.keys(CLIPS);
    writeFileSync(FIXTURE, JSON.stringify({ note: 'the clips before P3D faces (ceb2bb4): tests/legacyClips.test.js', exactOn: PLATFORM, names, ...prints(names) }) + '\n');
    return;
  }
  const F = JSON.parse(readFileSync(FIXTURE, 'utf8')), exact = F.exactOn === PLATFORM;
  // the clips: every one there was, plus the anchored strokes' and their beaten clips, and nothing else
  assert.deepEqual(Object.keys(CLIPS).filter(k => !F.names.includes(k)).sort(), ADDED.slice().sort());
  assert.deepEqual(F.names.filter(k => !(k in CLIPS)), [], 'no clip taken away');
  const got = prints(F.names);
  const same = (label, have, want) => {
    assert.equal(have.n, want.n, `${label}: as many numbers`);
    assert.ok(near(have.s1, want.s1) && near(have.s2, want.s2), `${label}: ${have.s1} / ${have.s2} for ${want.s1} / ${want.s2}`);
    if (exact) assert.equal(have.exact, want.exact, `${label}: bit for bit`);
  };
  for (const name of F.names) same(name, got.clips[name], F.clips[name]);
  assert.deepEqual(Object.keys(got.attack).sort(), Object.keys(F.attack).sort(), 'ATTACK_AIM: the same strokes');
  for (const k of Object.keys(F.attack)) same(`ATTACK_AIM.${k}`, got.attack[k], F.attack[k]);
  same('DEFENCE_AIM', got.defence, F.defence);
  assert.deepEqual(got.beatenOf, F.beatenOf, 'BEATEN_OF');
  // the new strokes have aim profiles and beaten clips of their own (as P3C-2's do)
  for (const k of ADDED.filter(n => n.startsWith('shot_'))) {
    assert.ok(ATTACK_AIM[k], `${k}: an aim profile`);
    assert.equal(BEATEN_OF[k], k.replace('shot_', 'beaten_'));
  }
  t.diagnostic(`${F.names.length} clips checked ${exact ? 'bit for bit and ' : ''}to 1e-7 (${PLATFORM})`);
});
