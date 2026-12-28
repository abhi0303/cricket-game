// The playing surface, drawn in the shader from world position (so it stays sharp from every camera, close up or
// across the ground, with no big textures): the outfield's mowing stripes, which turn light or dark with the way the
// grass leans as seen from the camera, grass that varies in tone at several scales, the closely mown square, worn
// run-ups and the 30-yard circle; and the pitch, which shares the same grass function so its edges fade into the
// outfield without a seam, with its tones (warm centre, straw edges, darker footmarks and rough) and anti-aliased
// crease lines of a constant width. The two materials are three.js standard materials (Lambert on Low) with a few
// chunks patched in, so lighting, shadows and fog work as before.
import * as THREE from 'three';

// Markings (metres, delivery frame = world: the pitch runs along z, stumps at z = ±10.06)
export const MARKINGS = {
  popping: 8.84, bowling: 10.06, returnX: 1.32, returnBack: 11.28, poppingHalf: 1.83, wideX: 0.89, wideTo: 8.2,
  line: 0.05,                   // crease width
  innerR: 27.43,                // 30-yard circle round each set of stumps
};

// --------------------------------------------------------------------------------------------------- noise texture
let noiseTex = null;
/**
 * A tileable 256² data texture of smooth value noise, one frequency band per channel (R broad blobs .. A fine grain),
 * mipmapped so it never shimmers in the distance. Seeded: the same every time.
 */
export function groundNoise() {
  if (noiseTex) return noiseTex;
  const N = 256, data = new Uint8Array(N * N * 4);
  let s = 1234567;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const lattice = P => { const a = new Float32Array(P * P); for (let i = 0; i < a.length; i++) a[i] = rnd(); return a; };
  const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
  const sample = (lat, P, x, y) => {            // x, y in 0..1, tiling
    const fx = x * P, fy = y * P;
    const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fade(fx - x0), ty = fade(fy - y0);
    const at = (i, j) => lat[((j % P + P) % P) * P + ((i % P + P) % P)];
    const a = at(x0, y0), b = at(x0 + 1, y0), c = at(x0, y0 + 1), d = at(x0 + 1, y0 + 1);
    return (a + (b - a) * tx) + ((c + (d - c) * tx) - (a + (b - a) * tx)) * ty;
  };
  // each channel: two octaves (period P and 2P) so the blobs aren't too regular
  const bands = [4, 8, 16, 32].map(P => [[P, lattice(P), 0.65], [P * 2, lattice(P * 2), 0.35]]);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const u = x / N, v = y / N, o = (y * N + x) * 4;
      for (let ch = 0; ch < 4; ch++) {
        let n = 0;
        for (const [P, lat, w] of bands[ch]) n += sample(lat, P, u, v) * w;
        data[o + ch] = Math.max(0, Math.min(255, Math.round(n * 255)));
      }
    }
  }
  noiseTex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  noiseTex.wrapS = noiseTex.wrapT = THREE.RepeatWrapping;
  noiseTex.magFilter = THREE.LinearFilter;
  noiseTex.minFilter = THREE.LinearMipmapLinearFilter;
  noiseTex.generateMipmaps = true;
  noiseTex.anisotropy = 8;
  noiseTex.needsUpdate = true;
  return noiseTex;
}

// --------------------------------------------------------------------------------------------------- GLSL
const COMMON = /* glsl */`
uniform sampler2D uNoise;
uniform vec3 uGrassA;
uniform vec3 uGrassB;
uniform vec3 uGrassDry;
uniform float uStripe;
uniform float uSat;
varying vec3 vGroundPos;


// Anti-aliased 0/1 square wave: 1 on odd stripes. Fades to 0.5 where a stripe is smaller than a pixel.
float gStripe(float x, float w) {
  float s = sin(3.14159265 * x / w);
  float aa = fwidth(s) * 1.2 + 0.03;
  return smoothstep(-aa, aa, s);
}

// Outfield colour (linear) at ground point p (world x, z) seen from camera position cam. rough: its roughness.
vec3 grassColour(vec2 p, vec3 cam, out float rough) {
  vec3 V = normalize(cam - vec3(p.x, 0.0, p.y));
  vec2 toCam = normalize(cam.xz - p + vec2(1e-4));
  float graze = clamp(1.0 - V.y, 0.0, 1.0);
  graze = 0.3 + 0.7 * graze * graze;
  float r = length(p);
  float field = 1.0 - smoothstep(62.3, 62.9, r);                 // inside the rope: mown in stripes
  // mowing stripes parallel to the pitch; the grass in each leans the other way along it
  float s = gStripe(p.x + 0.5 * uStripe, uStripe);
  float lean = s * 2.0 - 1.0;
  // a fainter cross-cut, twice as wide, leaning across the ground
  float s2 = gStripe(p.y + uStripe, uStripe * 2.0);
  float lean2 = s2 * 2.0 - 1.0;
  float sheen = (lean * toCam.y * 0.12 + lean2 * toCam.x * 0.04) * graze * field;
  vec3 base = mix(uGrassA, uGrassB, mix(0.5, s, field));
  base *= 1.0 + sheen;
  // tone at several scales: broad dry and lush patches, clumps, fine grain
  vec4 n1 = texture2D(uNoise, p / 57.0 + vec2(0.13, 0.71));
  vec4 n2 = texture2D(uNoise, p.yx / 9.3 + vec2(0.41, 0.07));
  vec4 n3 = texture2D(uNoise, p / 1.9 + vec2(0.77, 0.29));
  base = mix(base, uGrassDry, smoothstep(0.52, 0.8, n1.r) * 0.28);
  base *= mix(1.0, 0.9, smoothstep(0.45, 0.2, n1.g));            // lusher, darker patches
  base *= 0.93 + 0.14 * n2.b;
  base *= 0.92 + 0.16 * n3.a;
  // the square (the table of pitches round the strip): mown shorter, a little lighter and drier
  float sq = (1.0 - smoothstep(5.0, 7.5, abs(p.x))) * (1.0 - smoothstep(14.0, 17.0, abs(p.y)));
  base = mix(base, base * vec3(1.05, 1.04, 0.9), sq * 0.55);
  // worn run-ups and the keeper's patch behind each end
  float ay = abs(p.y);
  float runup = (1.0 - smoothstep(0.9, 2.6, abs(p.x + 0.35 * sign(p.y)))) * smoothstep(30.0, 14.0, ay) * smoothstep(11.6, 12.6, ay);
  float keep = (1.0 - smoothstep(0.8, 2.2, abs(p.x - 0.6))) * smoothstep(19.0, 15.0, ay) * smoothstep(11.8, 13.0, ay);
  float wear = clamp(runup * 0.75 + keep * 0.5, 0.0, 1.0) * (0.55 + 0.45 * n2.g);
  base = mix(base, uGrassDry * vec3(1.02, 0.96, 0.85), wear * 0.42);
  // beyond the rope: unstriped and a touch darker
  base *= mix(0.9, 1.0, field);
  // 30-yard circle: two semicircles round the stumps joined by straight lines, dashed white
  float zc = clamp(p.y, -10.06, 10.06);
  float d = abs(length(vec2(p.x, p.y - zc)) - ${MARKINGS.innerR.toFixed(2)});
  float px = max(fwidth(p.x), fwidth(p.y)) + 1e-4;
  float hw = 0.05, w = max(hw, px * 0.5);
  float line = clamp((w - d) / px + 0.5, 0.0, 1.0) * (hw / w);
  float dash = gStripe(atan(p.x, p.y) * 100.0 / 3.14159265, 1.0);   // ~100 dashes round the circle
  base = mix(base, vec3(0.82), line * dash * 0.85);
  // a little less saturated than the raw palette
  float l = dot(base, vec3(0.2126, 0.7152, 0.0722));
  base = mix(vec3(l), base, uSat);
  rough = clamp(0.9 + 0.08 * (n3.a - 0.5) - sq * 0.04 + wear * 0.05, 0.75, 1.0);
  return base;
}
`;

const PITCH_GLSL = /* glsl */`
uniform vec3 uLine;

// Coverage of an anti-aliased line segment of half-width hw: drawn at least a pixel wide, fainter when thinner.
float gSeg(vec2 p, vec2 a, vec2 b, float hw, float px) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  vec2 q = pa - ba * h;
  float d = max(abs(q.x), abs(q.y));                           // square ends
  float w = max(hw, px * 0.5);
  return clamp((w - d) / px + 0.5, 0.0, 1.0) * (hw / w);
}

float gCreases(vec2 p) {
  float px = max(fwidth(p.x), fwidth(p.y)) + 1e-4;
  float hw = ${(MARKINGS.line / 2).toFixed(3)};
  vec2 q = vec2(p.x, abs(p.y));                                  // both ends are the same
  float c = 0.0;
  c = max(c, gSeg(q, vec2(-${MARKINGS.poppingHalf}, ${MARKINGS.popping}), vec2(${MARKINGS.poppingHalf}, ${MARKINGS.popping}), hw, px));
  c = max(c, gSeg(q, vec2(-${MARKINGS.returnX}, ${MARKINGS.bowling}), vec2(${MARKINGS.returnX}, ${MARKINGS.bowling}), hw, px));
  vec2 r = vec2(abs(p.x), q.y);
  c = max(c, gSeg(r, vec2(${MARKINGS.returnX}, ${MARKINGS.popping}), vec2(${MARKINGS.returnX}, ${MARKINGS.returnBack}), hw, px));
  c = max(c, gSeg(r, vec2(${MARKINGS.wideX}, ${MARKINGS.wideTo}), vec2(${MARKINGS.wideX}, ${MARKINGS.popping}), hw, px));
  return c;
}

// The prepared strip: its colour (from the photo texture, graded) and how much of the strip (vs grass) is here.
vec3 pitchTone(vec2 p, vec3 tex, out float mask, out float rough) {
  float ax = abs(p.x), az = abs(p.y);
  vec4 ne = texture2D(uNoise, vec2(p.x / 0.7, p.y / 2.9) + vec2(0.31, 0.53));
  vec4 nf = texture2D(uNoise, p / 0.55 + vec2(0.11, 0.6));
  vec4 nm = texture2D(uNoise, p / 2.3 + vec2(0.5, 0.2));
  // an uneven edge where the strip meets the grass
  float ex = 1.36 + 0.1 * ne.g, ez = 11.55 + 0.25 * ne.b;
  mask = (1.0 - smoothstep(ex, ex + 0.26, ax)) * (1.0 - smoothstep(ez, ez + 0.45, az));
  vec3 c = tex * vec3(0.96, 0.86, 0.72);                         // warmer, sun-baked
  // straw-coloured grass left on the outer edges of the strip
  float outer = smoothstep(0.85, 1.5, ax + 0.15 * (ne.r - 0.5));
  c = mix(c, c * vec3(0.86, 0.92, 0.66), outer * 0.55);
  // a polished line down the middle, where the ball pitches most
  float polish = (1.0 - smoothstep(0.15, 0.75, ax)) * (1.0 - smoothstep(6.5, 8.2, az));
  c *= 1.0 + 0.05 * polish;
  // darker worn earth: the batters' guard and footmarks at the crease, the bowlers' landing and follow-through
  // rough outside the line, and the keeper's marks behind the stumps
  float guard = exp(-pow((az - 9.15) / 0.75, 2.0)) * (1.0 - smoothstep(0.15, 0.85, ax));
  float landing = exp(-pow((az - 9.0) / 0.4, 2.0)) * exp(-pow((ax - 0.5) / 0.32, 2.0));
  float follow = exp(-pow((az - 6.8) / 1.7, 2.0)) * smoothstep(0.35, 0.65, ax) * (1.0 - smoothstep(0.95, 1.3, ax));
  float keeper = exp(-pow((az - 11.0) / 0.5, 2.0)) * (1.0 - smoothstep(0.2, 0.9, ax));
  float worn = clamp(guard * 0.75 + landing * 0.7 + follow * 0.45 + keeper * 0.5, 0.0, 1.0);
  worn *= smoothstep(0.25, 0.75, nf.g * 0.7 + nm.b * 0.5);
  c = mix(c, c * vec3(0.66, 0.57, 0.48), worn);
  // gentle unevenness over the whole strip
  c *= 0.94 + 0.12 * nm.r;
  rough = clamp(0.86 - 0.07 * polish + 0.08 * worn + 0.05 * (nf.a - 0.5), 0.7, 0.98);
  return c;
}
`;

const VERT_DECL = 'varying vec3 vGroundPos;\n';
const VERT_POS = '\nvGroundPos = (modelMatrix * vec4(transformed, 1.0)).xyz;';

/** Patch a standard (or Lambert) material: kind 'ground' or 'pitch'. */
function patch(mat, kind, uniforms) {
  const standard = !!mat.isMeshStandardMaterial;
  mat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = VERT_DECL + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>' + VERT_POS);
    let frag = COMMON + (kind === 'pitch' ? PITCH_GLSL : '') + shader.fragmentShader;
    const body = kind === 'pitch'
      ? `
        float gRough, pRough, pMask;
        vec3 gCol = grassColour(vGroundPos.xz, cameraPosition, gRough);
        vec3 pCol = pitchTone(vGroundPos.xz, diffuseColor.rgb, pMask, pRough);
        diffuseColor.rgb = mix(gCol, pCol, pMask);
        diffuseColor.rgb = mix(diffuseColor.rgb, uLine, gCreases(vGroundPos.xz) * 0.95);
        float surfRough = mix(gRough, pRough, pMask);`
      : `
        float surfRough;
        diffuseColor.rgb = grassColour(vGroundPos.xz, cameraPosition, surfRough);`;
    frag = frag.replace('#include <map_fragment>', '#include <map_fragment>' + body);
    if (standard) frag = frag.replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = surfRough;');
    shader.fragmentShader = frag;
  };
  mat.customProgramCacheKey = () => `ground-${kind}-${standard ? 's' : 'l'}`;
  return mat;
}

/** Linear-space uniforms for a grass palette [stripeA, stripeB] (sRGB hex). */
function grassUniforms(palette) {
  const lin = h => new THREE.Color(h);   // THREE.Color is linear (the hex is converted from sRGB)
  const a = lin(palette[0]), b = lin(palette[1]);
  const dry = a.clone().lerp(b, 0.5).lerp(new THREE.Color('#a39a5a'), 0.45);
  return {
    uNoise: { value: groundNoise() },
    uGrassA: { value: a }, uGrassB: { value: b }, uGrassDry: { value: dry },
    uStripe: { value: 6.2 }, uSat: { value: 0.9 },
  };
}

/** The outfield material. quality 'low' uses Lambert (no roughness). */
export function outfieldMaterial(palette, quality = 'medium') {
  const u = grassUniforms(palette);
  const mat = quality === 'low' ? new THREE.MeshLambertMaterial({ color: '#ffffff' }) : new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.92, metalness: 0 });
  mat.userData.grass = u;
  return patch(mat, 'ground', u);
}

/** The pitch material over its photo texture (map) and bump map; its grass edges match outfieldMaterial(palette). */
export function pitchMaterial(palette, { map, bumpMap, quality = 'medium' }) {
  const u = { ...grassUniforms(palette), uLine: { value: new THREE.Color('#f4f3ec') } };
  const opts = { map, bumpMap, bumpScale: 1.1 };
  const mat = quality === 'low' ? new THREE.MeshLambertMaterial(opts) : new THREE.MeshStandardMaterial({ ...opts, roughness: 0.86, metalness: 0 });
  mat.userData.grass = u;
  return patch(mat, 'pitch', u);
}

/**
 * The pitch plane: wider and longer than the strip so its edges can fade into the grass. Its texture coordinates
 * still put the 3.66 × 24 m photo texture over the middle (clamped beyond it).
 */
export function pitchGeometry(width = 4.4, length = 26) {
  const geo = new THREE.PlaneGeometry(width, length, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position, uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) + 1.83) / 3.66, 1 - (pos.getZ(i) + 12) / 24);
  return geo;
}
