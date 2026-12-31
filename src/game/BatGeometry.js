// The bat's dimensions as plain data (no three.js), shared by the meshes and the headless bat model (BatSweep).
//
// Bat space (both bats): the top of the handle at the origin, the bat along -y (toe at y = -BAT_LEN), x across the
// face, +z the way the hitting face looks. PlayerModel places this frame at the pose's handle top H with y = H - T
// (toe to handle) and z = the face direction F square to it.
//
// Two bats are drawn: the built-in procedural one (CharacterGeometry.buildBatHandle/buildBatBlade), shown until the
// 3D model loads, and the 3D model (assets/models/gear/bat.glb), which replaces it. They share the frame, the length
// and the width but not the depth: the model's blade sits behind the bat's axis (face 0.2-1.1 cm behind it, back of
// the swell 7.4 cm behind), the built-in one bulges 1.2 cm in front of it with its back 5.9 cm behind. The model's
// handle also leans back about 4.7 degrees from the axis.

/** Handle top to toe (m). */
export const BAT_LEN = 0.85;
/** The middle of the bat, from the handle top (m): where a shot is aimed to meet the ball. */
export const SWEET = 0.62;
/** Where the hands hold the handle, from its top (m): top hand (left) and bottom hand (right). */
export const GRIP = { top: 0.05, bottom: 0.15 };
/** The built-in blade's shoulder and toe (bat-space y). */
export const BLADE = { top: -0.29, toe: -0.85 };

/**
 * The built-in bat. Blade sections [y, half width, spine depth, edge thickness]: the face bulges FACE in front of the
 * axis (+z) in the middle and the back is `spine` behind it (CharacterGeometry.buildBatBlade lofts these).
 * Handle: ribbed grip rings of radius 0.0178 / 0.0191 from y 0 to -0.287, a cap reaching y +0.012, the splice to -0.325.
 */
export const BUILTIN_BLADE = {
  face: 0.012,
  sections: [
    [-0.29, 0.03, 0.03, 0.018], [-0.32, 0.052, 0.034, 0.02], [-0.42, 0.054, 0.04, 0.02], [-0.5, 0.054, 0.05, 0.021],
    [-0.58, 0.054, 0.058, 0.022], [-0.66, 0.054, 0.059, 0.023], [-0.72, 0.054, 0.055, 0.024], [-0.78, 0.054, 0.049, 0.024],
    [-0.82, 0.053, 0.042, 0.024], [-0.845, 0.049, 0.034, 0.022], [-0.85, 0.044, 0.03, 0.02],
  ],
  handle: { radius: 0.0191, top: 0.012, bottom: -0.287, spliceBottom: -0.325 },
};

/**
 * The 3D model bat (bat.glb), measured from its vertices (tests/batGeometry.test.js checks every vertex against it):
 * an envelope [y, xMin, xMax, zBack, zFace] from the handle top to the toe, linear between stations. The handle is
 * the top 0.25 m, the shoulders run from -0.25 to -0.277, full width (10.5 cm) from there to the toe.
 */
export const MODEL_BAT = {
  bounds: { x: [-0.0531, 0.0522], y: [-0.85, 0], z: [-0.0743, 0.0244] },
  handle: { radius: 0.0184, knob: 0.0233, axisZ: [[-0.03, -0.0007], [-0.2125, -0.0153]] },
  profile: [
    [0, -0.0232, 0.0225, -0.0211, 0.0244], [-0.0045, -0.0233, 0.0226, -0.023, 0.0244], [-0.0315, -0.0233, 0.0226, -0.0272, 0.0236],
    [-0.133, -0.0186, 0.018, -0.0272, 0.0177], [-0.2125, -0.0187, 0.0181, -0.0336, 0.0093], [-0.246, -0.0201, 0.0194, -0.0368, 0.003],
    [-0.2525, -0.025, 0.0242, -0.0375, 0.0003], [-0.2585, -0.0286, 0.0278, -0.038, -0.0006], [-0.2635, -0.0339, 0.0331, -0.0389, -0.0015],
    [-0.2675, -0.0492, 0.0484, -0.0391, -0.0021], [-0.272, -0.0526, 0.0517, -0.0401, -0.0023], [-0.277, -0.0526, 0.0517, -0.0401, -0.0024],
    [-0.292, -0.0531, 0.0522, -0.0421, -0.0034], [-0.325, -0.0531, 0.0522, -0.0451, -0.0051], [-0.369, -0.0531, 0.0522, -0.0495, -0.007],
    [-0.416, -0.0531, 0.0522, -0.0547, -0.0083], [-0.4635, -0.0531, 0.0522, -0.0604, -0.0093], [-0.511, -0.0531, 0.0522, -0.0661, -0.0102],
    [-0.5585, -0.0531, 0.0522, -0.0711, -0.0109], [-0.606, -0.0531, 0.0522, -0.0743, -0.0109], [-0.654, -0.0531, 0.0522, -0.0733, -0.0105],
    [-0.701, -0.0531, 0.0522, -0.0662, -0.0098], [-0.747, -0.0531, 0.0522, -0.0554, -0.0084], [-0.788, -0.0531, 0.0522, -0.0441, -0.0061],
    [-0.8195, -0.0531, 0.0522, -0.0351, -0.0039], [-0.839, -0.0526, 0.0518, -0.03, -0.002], [-0.8445, -0.0495, 0.0487, -0.0279, -0.0018],
    [-0.847, -0.0495, 0.0487, -0.0278, -0.0018], [-0.85, -0.0417, 0.0409, -0.0271, -0.026],
  ],
};

/** The built-in bat as the same kind of envelope (blade only), for comparing the two. */
export const BUILTIN_PROFILE = BUILTIN_BLADE.sections.map(([y, half, spine]) => [y, -half, half, -spine, BUILTIN_BLADE.face]);

/**
 * The bat's cross-section at bat-space height y from an envelope (default the 3D model): { xMin, xMax, zBack, zFace },
 * or null above the top or below the toe. out is reused when given.
 */
export function batSection(y, profile = MODEL_BAT.profile, out = {}) {
  const n = profile.length;
  if (y > profile[0][0] + 1e-6 || y < profile[n - 1][0] - 1e-6) return null;   // (1 µm: the model's float32 vertices)
  let i = 0;
  while (i < n - 2 && y < profile[i + 1][0]) i++;
  const a = profile[i], b = profile[i + 1];
  const u = a[0] === b[0] ? 0 : Math.min(1, Math.max(0, (a[0] - y) / (a[0] - b[0])));
  out.xMin = a[1] + (b[1] - a[1]) * u;
  out.xMax = a[2] + (b[2] - a[2]) * u;
  out.zBack = a[3] + (b[3] - a[3]) * u;
  out.zFace = a[4] + (b[4] - a[4]) * u;
  return out;
}
