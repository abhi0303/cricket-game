// The cricketers' shared 17-bone rig as plain data (no three.js), so the sim can pose it headlessly: bone names,
// parents, rest offsets (parent space, metres) and limb lengths, plus each player's build (height scale).
// CharacterGeometry re-exports these for the meshes; PlayerModel builds its skeleton from them.

export const BONES = ['hips', 'spine', 'chest', 'neck', 'head', 'armL', 'foreL', 'handL', 'armR', 'foreR', 'handR', 'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR'];
export const PARENT = { hips: null, spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck', armL: 'chest', foreL: 'armL', handL: 'foreL', armR: 'chest', foreR: 'armR', handR: 'foreR', thighL: 'hips', shinL: 'thighL', footL: 'shinL', thighR: 'hips', shinR: 'thighR', footR: 'shinR' };
export const LIMB = { upper: 0.32, fore: 0.275, hand: 0.17, thigh: 0.44, shin: 0.41, ankle: 0.075 };
export const HIP_HEIGHT = 0.98;
export const OFFSET = {
  hips: [0, HIP_HEIGHT, 0], spine: [0, 0.10, 0], chest: [0, 0.20, 0], neck: [0, 0.26, 0], head: [0, 0.08, 0],
  armL: [0.178, 0.215, 0], foreL: [0, -LIMB.upper, 0], handL: [0, -LIMB.fore, 0],
  armR: [-0.178, 0.215, 0], foreR: [0, -LIMB.upper, 0], handR: [0, -LIMB.fore, 0],
  thighL: [0.093, -0.055, 0], shinL: [0, -LIMB.thigh, 0], footL: [0, -LIMB.shin, 0],
  thighR: [-0.093, -0.055, 0], shinR: [0, -LIMB.thigh, 0], footR: [0, -LIMB.shin, 0],
};
/** Rest-pose world (root-local) position of each bone. */
export const REST = {};
for (const b of BONES) {
  const o = OFFSET[b], p = PARENT[b] ? REST[PARENT[b]] : [0, 0, 0];
  REST[b] = [p[0] + o[0], p[1] + o[1], p[2] + o[2]];
}

/** A small stable hash of a string (a player's id): picks their looks and build. */
export function hashStr(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); }

/** A player's height scale (the whole model, bat included, is scaled by it): 0.95..1.049 from the id's hash; umpires 1. */
export function heightScaleFor(seed, umpire = false) { return umpire ? 1 : 0.95 + ((seed >> 5) % 100) / 100 * 0.1; }

/** The height scale of a player with this id, as PlayerModel gives it. */
export function heightScaleOf(id, umpire = false) { return heightScaleFor(hashStr(id), umpire); }

/**
 * A worn body model (RiggedBody) changes our skeleton: the spine, neck, head and shoulder offsets become the model's
 * (so the arm IK works from its shoulders), and the whole player is scaled by sizeFix so the head stands where a
 * built-in player's does. RiggedBody works these out from the model when it loads; they are recorded here (measured
 * from it in the browser) so the sim can pose the same skeleton headlessly. sha256: the model file they belong to
 * (tests/batSweep.test.js fails if the file changes, so they are measured again).
 */
export const WORN_RIG = {
  fielder: {
    file: 'assets/models/fielder/fielder.glb',
    sha256: '8ea10522edb1dc2d7c30e0e28a7fa58dd65005b2b0fc119009969aa6d23ac476',
    sizeFix: 1.00876174673,
    offset: {
      spine: [-1.62604352871e-7, 0.0994671359493, 0.00362611662956],
      chest: [-4.33783550635e-7, 0.252665306749, -0.033579465341],
      neck: [-2.69239256445e-7, 0.156852955972, -0.011151678631],
      head: [-2.00481046209e-7, 0.116943855937, 0.0411050273425],
      armL: [0.166316331594, 0.160784385411, -0.0170209056863],
      armR: [-0.166316977709, 0.160784879542, -0.0170209009498],
    },
  },
};

/** The skeleton's bone offsets with a worn body (a WORN_RIG name) or the built-in one (null). */
export function rigOffsets(body = null) {
  const w = body ? WORN_RIG[body] : null;
  if (body && !w) throw new Error(`No rig recorded for body "${body}"`);
  return w ? { ...OFFSET, ...w.offset } : OFFSET;
}

/** A player's whole-model scale: their height scale, times the worn body's size fix. */
export function playerScale(id, body = null) { return heightScaleOf(id) * (body ? WORN_RIG[body].sizeFix : 1); }
