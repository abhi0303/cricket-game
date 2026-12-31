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
    // its legs as RiggedBody.update poses them from ours (src/game/WornLegs.js): K, the calibration that turns our
    // bones' rotations (root space) into its own (tq = ours * K); its hip joints off its hips (in its hips' frame); each
    // thigh's knee joint in its frame and its own scale (not quite uniform, which shears the shin under it); each shin's
    // foot joint in its frame (root units). Then two-bone IK puts its foot on ours, the knee bending towards ours.
    legs: {
      K: { hips: [0.0182188356905, -0.0000261568891962, 3.40344889365e-7, 0.999834022897], thighL: [-0.00217198600472, 3.72668908406e-9, 0.999997641236, -2.82278023777e-8], shinL: [-0.0017804635045, 0.00000504136190273, 0.999998596902, 0.00000419684323222], thighR: [0.00217140512178, 7.43178896027e-10, 0.999997642497, -1.38120206303e-8], shinR: [0.00178194402275, 0.00000330929123281, 0.99999854609, -0.00000332971150633] },
      hip: { L: [0.0963696291424, 0.00524882920039, -0.00333783915535], R: [-0.0963699560325, 0.00524914407383, -0.00332776028316] },
      thigh: { L: { knee: [2.61669319776e-8, 0.463104925336, -3.40175518132e-9], scale: [1.00000031999, 1.00000021296, 1.00010898626] }, R: { knee: [1.27755665663e-8, 0.463104495352, -7.21784572095e-10], scale: [1.00000034793, 1.00000027856, 1.0000802867] } },
      shin: { L: { foot: [2.83991014668e-7, 0.448634888551, -4.77501549146e-7] }, R: { foot: [1.04868266987e-8, 0.448635820813, 5.26819687212e-9] } },
    },
    // its leg pads (RiggedBody.addPads): each pad's matrix (column-major 4x4, pad model space to its own shin bone's
    // frame, root units) and the pad model's box. Measured by scripts/verify/capturePads.mjs (and checked there
    // against the drawn pads with --check).
    pads: {
      file: 'assets/models/gear/pad.glb',
      sha256: '9975bf49b74ee7bac5f90d542f082113a981be12871b251b705b4091b609d9a9',
      L: [-0.50246876957, -0.00000347160785221, -0.00173492869784, 0, 0.00000428654494097, -0.717881692175, 0.0000294901327562, 0, -0.00218173755247, -0.0000130814231735, 0.631617587772, 0, -0.0000804770570435, 0.502516719983, 0.0224089587456, 1],
      R: [-0.502469583057, 0.00000136106625751, 0.00173604077975, 0, -0.00000170227445716, -0.717868251434, 0.0000184747615303, 0, 0.00218279511543, -0.00000785650584184, 0.631631729929, 0, 0.0000787056232074, 0.502507497008, 0.0224171717127, 1],
      box: { min: [-0.198169618845, 0, -0.0714497119188], max: [0.197006046772, 0.999712049961, 0.12918831408] },
      mirror: 'R',   // the right pad is the model mirrored in its own x (RiggedBody: GearModels.mirrored)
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
