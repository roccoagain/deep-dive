// The pixel-art renderer.
//   1. Shadow pass from the surface light.
//   2. Geometry pass at 2x art resolution: palette ramp, object id, glow, normal, depth. No colors yet, so nothing can blur.
//   3. Vote pass: four samples pick one winner per art pixel.
//   4. Light pass at art resolution: grey bodies in flat steps, then color where it means something: outlines by role, areas on
//      the floor, sonar and gas.
//   5. Effects drawn into the same art-resolution buffer.
//   6. Whole-number upscale, shifted by the camera's leftover sub-pixel fraction so scrolling stays smooth without shimmer.
import type { BiomeId, Flag, Pt, RGB, Vec3 } from './types';
import { gl, openGL, ready, Mesh, Program, Target, Texture, type Layout, type Uniform } from './gl';
import { cross, unit, weld, type Shape } from './geom';
import { CORNER, RAMPS, RAMP_HEX, RI, build, type Part, type RampId } from './models';
import { ELITES, TIERS } from './data';
import { N, H, type GameMap } from './map';
import { G, type Bounds, type Gas } from './gas';
import type { Land, Tile } from './land';

export let PPU = 16;
const MAXL = 40;
/** Areas of colored floor at once. */
const MAXF = 16;
const DEG = Math.PI / 180;
let S55 = Math.sin(55 * DEG),
  C55 = Math.cos(55 * DEG);
const CAM: Record<'r' | 'u' | 'f', Vec3> = { r: [1, 0, 0], u: [0, C55, -S55], f: [0, -S55, -C55] };
const uPPU = { value: PPU };
// Art pixels per metre, and camera pitch in degrees.
export function setView(ppu: number, deg: number) {
  PPU = uPPU.value = ppu;
  S55 = Math.sin(deg * DEG);
  C55 = Math.cos(deg * DEG);
  CAM.u = U.uU.value = [0, C55, -S55];
  CAM.f = U.uF.value = [0, -S55, -C55];
}
const minus = (v: Vec3) => v.map(q => -q) as Vec3,
  dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  // a point from its distances along three directions
  sum = (a: Vec3, x: number, b: Vec3, y: number, c: Vec3, z: number) =>
    a.map((q, i) => q * x + b[i] * y + c[i] * z) as Vec3;
const Ld = unit(-0.42, 1, -0.36),
  Lf = minus(Ld),
  Lr = unit(...cross([0, 0, 1], Lf)),
  Lu = unit(...minus(cross(Lf, Lr)));
const hex = (h: string): RGB => {
  const n = parseInt(h.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
export const rgb = hex;

/** A biome's grey and its light: ambient, key light, caustics, drifting snow, lamp reach and darkness. */
interface Look {
  /** What white looks like here, and the fog where no light reaches. */
  tone: string;
  fog: string;
  amb: number;
  key: number;
  caus: number;
  snow: number;
  lamp: number;
  dark?: number;
}
const LOOK: Record<BiomeId | 'icon', Look> = {
  shelf: { tone: '#eef4f8', fog: '#2b333a', amb: 0.13, key: 0.29, caus: 0.35, snow: 0.45, lamp: 11, dark: 0.92 },
  kelp: { tone: '#eef4ee', fog: '#262e29', amb: 0.14, key: 0.31, caus: 0.3, snow: 0.4, lamp: 11, dark: 0.9 },
  ruins: { tone: '#f8f4ec', fog: '#3a3937', amb: 0.16, key: 0.34, caus: 0.25, snow: 0.5, lamp: 11.5, dark: 0.9 },
  glass: { tone: '#e8eefc', fog: '#383f4e', amb: 0.15, key: 0.32, caus: 0, snow: 0.4, lamp: 11.5, dark: 0.8 },
  wreck: { tone: '#e8eef2', fog: '#30373e', amb: 0.14, key: 0.3, caus: 0.1, snow: 0.6, lamp: 11, dark: 0.9 },
  vents: { tone: '#f8ece6', fog: '#382f2c', amb: 0.11, key: 0.22, caus: 0, snow: 0.5, lamp: 11, dark: 0.84 },
  whale: { tone: '#f2f2f8', fog: '#44464f', amb: 0.13, key: 0.28, caus: 0, snow: 1, lamp: 11.5, dark: 0.74 },
  hadal: { tone: '#e6e4ee', fog: '#23212c', amb: 0.11, key: 0.2, caus: 0, snow: 0.9, lamp: 12.5, dark: 0.56 },
  icon: { tone: '#f4f6f8', fog: '#000000', amb: 0.52, key: 0.71, caus: 0, snow: 0, lamp: 0 },
};
/** Ramps that keep their color on a grey body: what tells one diver from another, and ice on the frozen. */
const KEEP = new Set<RampId>(['suitA', 'suitP', 'suitM', 'suitB', 'suitK', 'suitR', 'suitF', 'char', 'ice']);

// ---------- what each color means ----------
/** Who a model belongs to. It picks the outline, and what glows on it. */
export const ROLE = {
  /** Ground, props, and nothing in particular. */
  none: 0,
  prop: 1,
  crew: 2,
  foe: 3,
  me: 4,
  /** One for each elite, in the order of ELITES. */
  elite: 5,
  thing: 9,
  near: 10,
  /** One for each tier of item. */
  tier: 11,
  shot: 17,
  gold: 18,
  boss: 19,
  heal: 20,
} as const;
export const INK = {
  white: '#ffffff',
  soft: '#b4c0cc',
  red: '#ff4656',
  cyan: '#45e6f2',
  gold: '#ffc83a',
  green: '#62e07a',
  dark: '#07080b',
};
const ROLES = 21;

// ---------- shared shader pieces ----------
const v3 = (x = 0, y = 0, z = 0): Uniform<Vec3> => ({ value: [x, y, z] }),
  v4 = (x = 0, y = 0, z = 0, w = 0) => ({ value: [x, y, z, w] });
const U = {
  uPPU,
  uCam: v3(),
  uR: { value: CAM.r },
  uU: { value: CAM.u },
  uF: { value: CAM.f },
  uHalf: { value: [15, 8] },
  uSnap: { value: 1 },
  uPush: v3(),
  uAnim: { value: 0 },
};
const PROJ = `
uniform float uPPU;
uniform vec3 uCam, uR, uU, uF;
uniform vec2 uHalf;
vec3 toView(vec3 p) {
  vec3 q = p - uCam;
  return vec3(dot(q, uR), dot(q, uU), dot(q, uF));
}
vec4 proj(vec3 v) {
  return vec4(v.x / uHalf.x, v.y / uHalf.y, v.z / 70., 1.);
}
`;
// How a part moves on a creature or prop: walking, idling and posing.
const SWING = `
  float ph = floor(iScl.y * 1.2732 + .5) / 1.2732;
  float a = aWalk.x * sin(ph + aWalk.y) * iScl.z + aWalk.z * sin(uAnim * 3. + aWalk.w + iScl.w * 6.) +
            aPose.x * iPose.x + aPose.y * iPose.y;
`;
// Divers, enemies and shots keep an outline when scenery is in front of them. Ids are listed at ROLE.
const showsThrough = (id: number) => (id >= 2 && id <= 8) || id === 15 || id === 17;
// Id and depth of those models alone, to compare with the full picture.
const SILHOUETTE_F = `
precision highp float;
precision highp int;
flat in float vId;
in float vD;
in vec3 vW;
out vec2 o;
void main() {
  if (vW.y < .05) discard;
  if (vId < 1.5 || (vId > 8.5 && vId < 14.5) || abs(vId - 16.) < .5 || vId > 17.5) discard;
  o = vec2(vId, vD);
}
`;
// A diver laid out flat and swimming headfirst (Marlin). The spine tips forward at the hips. The head, and the arm that
// swings about the spine, hinge back so bill and blade point ahead; the feet hinge on so the toes trail. Then a wave runs
// from the head down to the feet, wider as it goes.
/** Radians of that wave in each metre. */
export const SWIM_K = 2.7;
const SWIM = `
  float up = iSwim.x, h = position.y;
  float fore = aPose.x > 0. && aAxis.y > .5 ? 1. : smoothstep(1.22, 1.34, h);
  float toes = 1. - smoothstep(.1, .24, h);
  vec3 X = vec3(1., 0., 0.), hip = vec3(0., .92, 0.);
  vec3 joint = fore > 0. ? vec3(0., 1.28, 0.) : toes > 0. ? vec3(0., .17, 0.) : hip;
  float body = 1.48 * up, bend = mix(mix(body, 2.8 * up, toes), .06 * up, fore);
  p = hip + rotA(joint - hip, X, body) + rotA(p - joint, X, bend);
  n = rotA(n, X, bend);
  if (h < 1.22 && fore > 0.) p.y += .2 * up;
  p.z *= 1. + .28 * iSwim.z;
  vec3 Z = vec3(0., 0., 1.);
  p = hip + rotA(p - hip, Z, iSwim.w);
  n = rotA(n, Z, iSwim.w);
  float wide = iSwim.z * (.03 + .36 * (1. - smoothstep(-1.1, 1., p.z))), at = iSwim.y + ${SWIM_K} * p.z;
  p.y += wide * sin(at);
  p.x += wide * .7 * sin(at + .6);
  n.z -= ${SWIM_K} * wide * (n.y * cos(at) + n.x * .7 * cos(at + .6));
`;
// A diver folding up: x tips the whole body forward about its middle, y bends the legs (1 crouches with the feet still under
// the hips, 2 brings the knees to the chest), z bends the back and w draws the arms in.
const FOLD = `
  float h = position.y, deep = min(1., iFold.y);
  bool arm = aPose.x != 0. || aPose.y != 0.;
  vec3 X = vec3(1., 0., 0.), hip = vec3(0., .84, 0.);
  p.x = sign(p.x) * (min(abs(p.x), .24) + max(0., abs(p.x) - .24) * (1. - .55 * iFold.w));
  p.z = min(p.z, .3) + max(0., p.z - .3) * (1. - .6 * iFold.w);
  float shin = .85 * deep;
  if (h < .8 && !arm) {
    vec3 knee = vec3(0., .45, 0.), at = p - hip;
    if (h < .43) {
      at = rotA(knee - hip, X, -iFold.y) + rotA(p - knee, X, shin);
      n = rotA(n, X, shin);
    } else {
      at = rotA(at, X, -iFold.y);
      n = rotA(n, X, -iFold.y);
    }
    p = hip + at;
  } else {
    float b = iFold.z * (arm ? 1. : smoothstep(.76, 1.05, h));
    vec3 neck = vec3(0., 1.28, 0.);
    float nod = arm ? 0. : iFold.z * .45 * smoothstep(1.24, 1.36, h);
    p = hip + rotA(neck - hip, X, b) + rotA(p - neck, X, b + nod);
    n = rotA(n, X, b + nod);
  }
  p.y -= .39 * (1. - cos(deep)) + .4 * (1. - cos(shin));
  vec3 mid = vec3(0., .7, .05);
  p = mid + rotA(p - mid, X, iFold.x);
  n = rotA(n, X, iFold.x);
`;
const rigVertex = (swing: string, tumble: string) => `
precision highp float;
precision highp int;
${PROJ}
in vec3 position, normal;
in vec4 aMat, aWalk, aPose;
in vec3 aPiv, aAxis;
in vec4 iPos, iScl, iPose, iLook, iLean, iSwim, iFold;
uniform float uSnap, uAnim;
uniform vec3 uPush;
flat out vec4 vMat;
flat out float vId;
out vec3 vN;
out float vD;
out vec3 vW;
vec3 rotA(vec3 p, vec3 k, float a) {
  float c = cos(a), s = sin(a);
  return p * c + cross(k, p) * s + k * dot(k, p) * (1. - c);
}
void main() {
  ${swing}
  vec3 p = position, n = normal;
  if (a != 0.) {
    p = aPiv + rotA(p - aPiv, aAxis, a);
    n = rotA(n, aAxis, a);
  }
  p.yz += aPose.zw * iPose.x;
  if (aMat.z > 2.5 ? abs(iPose.z - aMat.z + 1.) > .5 : aMat.z > 1.5 ? abs(iPose.z - 1.) > .5 : (aMat.z > .5 && iPose.z > .5)) p = vec3(0., -50., 0.);
  if (iSwim.x > 0.) {
    ${SWIM}
  }
  if (iFold != vec4(0.)) {
    ${FOLD}
  }
  p *= iScl.x;
  ${tumble}
  float r = iPos.w, c = cos(r), s = sin(r);
  p = vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
  n = vec3(n.x * c + n.z * s, n.y, -n.x * s + n.z * c);
  p.xz += iLean.xy * max(0., p.y);
  p *= vec3(1. + iLean.z * .5, 1. - iLean.z, 1. + iLean.z * .5);
  if (aMat.w > 0.) {
    float h = max(0., p.y);
    p.x += aMat.w * h * h * .07 * sin(uAnim * 1.4 + iPos.x * .7 + h * .7);
    p.z += aMat.w * h * h * .04 * sin(uAnim * 1.1 + iPos.z * .6 + h);
    vec2 q = iPos.xz - uPush.xy;
    float d = length(q);
    if (uPush.z > 0. && d < 1.7) p.xz += q / max(d, .1) * (1.7 - d) * min(1., h * .5) * aMat.w;
  }
  if (iLook.w > 0.) p.y -= iLook.w * 2.4;
  vec3 v = toView(p + iPos.xyz);
  if (uSnap > .5) {
    vec3 o = toView(iPos.xyz);
    vec2 q = floor(o.xy * uPPU + .5) / uPPU;
    v.xy += q - o.xy;
  }
  vMat = vec4(iLook.y >= 0. ? iLook.y : (aMat.x > ${RI.accent - 0.5} ? iLook.x : aMat.x), aMat.y, iPose.w, iLook.w);
  vId = iLook.z;
  vN = n;
  vD = v.z;
  vW = p + iPos.xyz;
  gl_Position = proj(v);
}
`;
const RIG_V = rigVertex(SWING, '');
// Loose debris: no joints, the whole piece tumbles.
const TUMBLE = `
  vec3 axis = normalize(vec3(.5, .7, .3));
  p = rotA(p, axis, iScl.y);
  n = rotA(n, axis, iScl.y);
`;
const CHUNK_V = rigVertex('float a = 0.;', TUMBLE);
const RIG_F = `
precision highp float;
precision highp int;
flat in vec4 vMat;
flat in float vId;
in vec3 vN;
in float vD;
in vec3 vW;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
void main() {
  if (vMat.w > 0. && vW.y < .02) discard;
  float r = vMat.x, e = vMat.y;
  float k = .5;
  if (vMat.z > .75) {
    r = ${RI.white}.;
    e = 1.;
  } else if (vMat.z > 0.)
    k = .8;
  o0 = vec4(r / 255., k, vId / 255., e);
  o1 = vec4(normalize(vN), vD);
}
`;
// Depth from the light, and nothing else.
const SHADOW_F = `
precision highp float;
flat in vec4 vMat;
in float vD;
in vec3 vW;
out float o;
void main() {
  if (vMat.w > 0. && vW.y < .02) discard;
  o = vD;
}
`;
const LAND_SHADOW_V = `
precision highp float;
${PROJ} in vec3 position;
out float vD;
void main() {
  vec3 v = toView(position);
  vD = v.z;
  gl_Position = proj(v);
}
`;
const LAND_SHADOW_F = `
precision highp float;
in float vD;
out float o;
void main() {
  o = vD;
}
`;
const LAND_V = `
precision highp float;
${PROJ} in vec3 position, normal;
in vec2 aMat;
flat out float vR;
out vec3 vN, vW;
out float vD, vK;
void main() {
  vec3 v = toView(position);
  vR = aMat.x;
  vK = aMat.y;
  vN = normal;
  vW = position;
  vD = v.z;
  gl_Position = proj(v);
}
`;
const LAND_F = `
precision highp float;
precision highp int;
uniform float uPPU;
flat in float vR;
in vec3 vN, vW;
in float vD, vK;
uniform vec3 uG;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
float h2(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  float k = .5, R = vR;
  vec3 n = normalize(vN);
  if (vK < 1.5) {
    float tx = uPPU * .75;
    vec2 q = floor(vW.xz * tx) / tx;
    float a = vn(q * .16 + 31.) * .7 + vn(q * .55 + 9.) * .3;
    R = a > .53 ? uG.y : uG.x;
    if (vn(q * .21 + 77.) * .75 + vn(q * 1.1) * .25 > .66)
      R = uG.z;
    else if (sin(q.y * 4.2 + q.x * .7 + vn(q * .35) * 8.) > .9)
      k += .13;
  } else {
    float s = vW.y * 3. + vn(vW.xz * 1.3) * 2.2;
    k += fract(s) < .2 ? -.2 : 0.;
  }
  o0 = vec4(R / 255., k, 0., 0.);
  o1 = vec4(n, vD);
}
`;
const FS_V = `
precision highp float;
void main() {
  gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0., 1.);
}
`;
const VOTE_F = `
precision highp float;
precision highp int;
uniform sampler2D tA, tB;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy) * 2;
  vec4 a[4], b[4];
  for (int i = 0; i < 4; i++) {
    ivec2 q = c + ivec2(i & 1, i >> 1);
    a[i] = texelFetch(tA, q, 0);
    b[i] = texelFetch(tB, q, 0);
  }
  int w = 0;
  float best = -1.;
  for (int i = 0; i < 4; i++) {
    float s = 0.;
    for (int j = 0; j < 4; j++)
      if (abs(a[i].r - a[j].r) < .002 && abs(a[i].b - a[j].b) < .002) s += 1.;
    if (a[i].a > .5) s += 1.1;
    if (a[i].b > .006) s += .6;
    s -= b[i].w * .004;
    if (dot(b[i].xyz, b[i].xyz) < .01) s -= 3.;
    if (s > best) {
      best = s;
      w = i;
    }
  }
  o0 = a[w];
  o1 = b[w];
}
`;
const LIGHT_F = `
precision highp float;
precision highp int;
uniform sampler2D tA, tB, tS, tRamp, tNoise, tGas, tWall, tSh;
uniform vec3 uCam, uR, uU, uF, uShCam, uShR, uShU, uShF, uLdir, uFog, uSonar;
uniform vec2 uRes, uSeen;
uniform ivec2 uPx;
uniform float uPPU, uShH, uCaus, uT, uGasF, uGasOn, uIcon, uDark, uPress, uAmb, uKey;
uniform vec4 uLP[${MAXL}], uLC[${MAXL}];
// Areas on the floor: center, radius (or half the width of a strip) and how full; color and strength; a strip's way and length.
uniform vec4 uFA[${MAXF}], uFB[${MAXF}], uFC[${MAXF}];
uniform int uNL, uNF;
uniform vec4 uLamp, uAim, uRing;
uniform vec3 uOut[${ROLES}];
out vec4 oC;
float bayer(ivec2 p) {
  p &= 3;
  int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return (float(m[p.y * 4 + p.x]) + .5) / 16.;
}
vec2 wuv(vec2 p) {
  return (p + ${H}.) / ${N}.;
}
float sdf(vec2 p) {
  return (texture(tWall, wuv(p)).r - .5) * 12.;
}
vec2 gas(vec2 p) {
  vec4 g = texture(tGas, wuv(p));
  return mix(g.ba, g.rg, uGasF) * 2.2;
}
float worl(vec2 p) {
  return texture(tNoise, p).r;
}
float gN;
float dens(vec3 q, vec2 g) {
  float s = g.x + g.y;
  gN = 1.;
  if (s < .05) return 0.;
  float h = q.y / (.55 + 1.25 * min(s, 1.3));
  float t = uT;
  float n = worl(q.xz * .105 + vec2(t * .013, -q.y * .09 - t * .022)) * .62 +
            worl(q.xz * .23 + vec2(-t * .02 + q.y * .12, t * .017)) * .38;
  gN = n;
  return clamp((min(s, 1.2) * 1.25 - h * h * .6 - n * 1.25 + .06) * 3., 0., 1.);
}
// Id of whoever stands behind the surface at this pixel, or 0.
int through(ivec2 p, ivec2 mx, float d) {
  vec4 s = texelFetch(tS, clamp(p, ivec2(0), mx), 0);
  return s.r > 1.5 && s.g > d + .45 ? int(s.r + .5) : 0;
}
vec3 gpal(int c, int i) {
  vec3 k = c == 0 ? uOut[${ROLE.heal}] : uOut[${ROLE.foe}];
  return i < 3 ? k * (.22 + float(i) * .26) : mix(k, vec3(1.), float(i - 3) * .3 + .12);
}
float grey(vec3 c) {
  return dot(c, vec3(.3, .59, .11));
}
// The height or the distance from rock that a contour line follows.
float level(vec2 p, float y) {
  return floor(y > .35 ? y * 2.2 + 40. : -sdf(p) * .8);
}
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy), mx = ivec2(uRes) - 1;
  vec4 a = texelFetch(tA, c, 0), b = texelFetch(tB, c, 0);
  bool bare = dot(b.xyz, b.xyz) < .01; // no ground here at all
  if (bare) {
    if (uIcon > .5) {
      oC = vec4(0.);
      for (int i = 0; i < 4; i++) {
        ivec2 o = i == 0 ? ivec2(1, 0) : i == 1 ? ivec2(-1, 0) : i == 2 ? ivec2(0, 1) : ivec2(0, -1);
        ivec2 q = clamp(c + o, ivec2(0), mx);
        vec4 bn = texelFetch(tB, q, 0);
        if (dot(bn.xyz, bn.xyz) > .01) oC = vec4(.045, .06, .11, 1.);
      }
      return;
    }
    b = vec4(0., 1., 0., 20.);
    a = vec4(${RI.black}./ 255., .3, 0., 0.);
  }
  int ramp = int(a.r * 255. + .5), id = int(a.b * 255. + .5);
  vec3 n = normalize(b.xyz);
  float d = b.w;
  vec2 v = (gl_FragCoord.xy - .5 * uRes) / uPPU;
  vec3 P = uCam + uR * v.x + uU * v.y + uF * d;
  ivec2 wp = c + uPx;
  float by = bayer(wp);
  float topl = id < 1 ? smoothstep(.7, 1.7, P.y) : 0.;
  // surface light, shadows, caustics
  float nl = max(0., dot(n, uLdir));
  float sh = 1.;
  if (uIcon < .5) {
    vec3 q = P + n * .09 - uShCam;
    vec2 s = vec2(dot(q, uShR), dot(q, uShU)) / uShH * .5 + .5;
    if (texture(tSh, s).r < dot(q, uShF) - .1) sh = 0.;
  }
  float key = uKey * nl * sh * uDark;
  if (uCaus > 0. && n.y > .3 && topl < .5) {
    vec2 q = floor(P.xz * uPPU * .5) / (uPPU * .5);
    float k1 = worl(q * .07 + vec2(uT * .012, uT * .009)),
          k2 = worl(q * .075 + vec2(-uT * .011, uT * .008) + .4);
    float k = 1. - min(1., abs(k1 - k2) * 5.);
    key *= 1. + uCaus * ((step(.8, k)) * .6 - .08);
  }
  vec3 L = vec3((uAmb * uDark * (.62 + .38 * n.y) + key) * (1. - .8 * topl));
  // creatures, divers and salvage keep some light of their own, more as the water darkens
  if (id >= 2 && uIcon < .5) L += .34 * clamp(1.4 - uDark, 0., 1.);
  // the diver's lantern, blocked by rock
  if (uLamp.w > 0.) {
    vec3 q = uLamp.xyz - P;
    float l = length(q.xz);
    if (l < uLamp.w * 1.35) {
      vec2 dir = q.xz / max(l, .01);
      float occ = 1.;
      if (P.y < 1.25 && l > .8) {
        float t = P.y > .25 ? 1.3 : .35;
        for (int i = 0; i < 16; i++) {
          if (t >= l - .3) break;
          float s = sdf(P.xz + dir * t);
          if (s > .35) {
            occ = 0.;
            break;
          }
          t += max(.4, -s * .8);
        }
      }
      float at = clamp(1. - l / uLamp.w, 0., 1.);
      float cone = smoothstep(.1, .85, dot(-dir, uAim.xy));
      float at2 = clamp(1. - l / (uLamp.w * 1.35), 0., 1.);
      vec3 lv = normalize(q);
      L += .9 *
           (at * (.30 + .26 * max(0., dot(n, lv))) + at2 * cone * .46 * (.4 + .6 * max(0., dot(n, lv)))) *
           occ * uAim.z * mix(1., .45, topl);
    }
  }
  for (int i = 0; i < ${MAXL}; i++) {
    if (i >= uNL) break;
    vec3 q = uLP[i].xyz - P;
    float l = length(q) / uLP[i].w;
    if (l < 1.) {
      float at = (1. - l) * (1. - l * .4);
      L += uLC[i].rgb * uLC[i].a * at * (.45 + .55 * max(0., dot(n, normalize(q))));
    }
  }
  vec2 g0 = uGasOn > .5 ? gas(P.xz) : vec2(0.);
  float lum = max(max(L.r, L.g), L.b) * .62 + dot(L, vec3(.33)) * .38;
  vec3 tint = floor(L / max(lum, .001) * 14. + .5) / 14.;
  float st = lum * 4.1 - .2 + (a.g - .5) * 4.;
  // edges: bright lips and dark creases on scenery, and a line in its own color around anything that matters
  int oid = 0, hid = 0;
  float crease = 0., lip = 0., inner = 0.;
  ivec2 E[12] = ivec2[12](ivec2(0, 1), ivec2(0, -1), ivec2(1, 0), ivec2(-1, 0), ivec2(1, 1), ivec2(1, -1),
                          ivec2(-1, 1), ivec2(-1, -1), ivec2(0, 2), ivec2(0, -2), ivec2(2, 0), ivec2(-2, 0));
  for (int i = 0; i < 12; i++) {
    ivec2 q = clamp(c + E[i], ivec2(0), mx);
    vec4 an = texelFetch(tA, q, 0), bn = texelFetch(tB, q, 0);
    int ni = int(an.b * 255. + .5);
    if (dot(bn.xyz, bn.xyz) < .01) bn.w = 40.;
    float dd = d - bn.w;
    bool over = ni != id && dd > -.12;
    if (i > 3) {
      // one more pixel out: solid for a boss, a faint glow for the rest
      if (ni >= 2 && over) {
        if (ni == ${ROLE.boss} && oid == 0) oid = ni;
        hid = ni;
      }
      continue;
    }
    if (ni >= 2 && over) oid = ni;
    if (ni >= 2 && ni == id && dd > .5) inner = 1.;
    if (dd > .45) crease = 1.;
    if (ni == 1 && over && dd > .2) crease = 1.;
    if (dd < -.45 && i < 1) lip = 1.;
    if (i == 0 && n.y < .75 && bn.y > .9 && abs(dd) < .45) lip = max(lip, .8);
  }
  st -= crease * .9;
  // whole steps, and no more than four of them on the scenery
  int s = int(clamp(floor(st), 0., id < 2 ? 3. : 5.));
  vec3 col = texelFetch(tRamp, ivec2(s, ramp), 0).rgb;
  if (id >= 2) col = col * 1.3 + .05;
  if (uIcon < .5) {
    col *= mix(vec3(1.), tint, .55);
    float dk = clamp(1. - lum * 2.6, 0., 1.);
    if (id < 2) {
      col = mix(col, uFog * .45, floor(dk * 4. + .5) / 4. * .6);
      if (P.y < 1.5) {
        // mist lies on the floor wherever no light reaches
        vec2 q = floor(P.xz * uPPU * .5) / (uPPU * .5);
        float m = 1.1 - worl(q * .035 + vec2(uT * .006, uT * .003)) - worl(q * .06 - vec2(uT * .005, 0.)) * .6;
        if (clamp(m * 1.6, 0., 1.) * clamp(1.25 - lum * 1.6, 0., 1.) > .45) col = mix(col, uFog, .35);
      }
      // the scenery's own lines
      if (lip > 0. && topl < .5) col = mix(col, uFog + .34, clamp(lum * 1.5 + .08, 0., .75) * lip);
    }
    // what glows is in the color of whoever it belongs to
    if (a.a > .1) {
      bool hot = ramp == ${RI.white};
      vec3 k = id < 2 ? vec3(grey(col) * .5 + .42) : hot ? vec3(1.) : ramp >= ${RI.suitA} && ramp < ${RI.accent} ? texelFetch(tRamp, ivec2(5, ramp), 0).rgb : uOut[id];
      col = mix(col, k, clamp(a.a * 1.3, .35, 1.));
    }
  } else if (a.a > 0.)
    col = mix(col, texelFetch(tRamp, ivec2(5, ramp), 0).rgb, a.a);
  if (bare) col = uFog * .3;
  if (id < 2 && uIcon < .5 && !bare) {
    // sonar: a front that draws the lie of the land behind it, which then fades
    if (uRing.w > 0.) {
      float r = length(P.xz - uRing.xy), t = uRing.z - r / 34.;
      if (t > 0. && r < 54.) {
        float k = max(0., 1. - t / 3.);
        float o = 1. / uPPU, l = level(P.xz, P.y);
        vec4 bu = texelFetch(tB, min(c + ivec2(0, 1), mx), 0), br = texelFetch(tB, min(c + ivec2(1, 0), mx), 0);
        vec3 Pu = uCam + uR * v.x + uU * (v.y + o) + uF * bu.w, Pr = uCam + uR * (v.x + o) + uU * v.y + uF * br.w;
        bool line = id < 1 && (level(Pu.xz, Pu.y) != l || level(Pr.xz, Pr.y) != l);
        col = mix(col, uSonar * (grey(col) * 1.5 + .06), .7 * k);
        if (line) col = mix(col, uSonar, .85 * k * k);
        if (t < .012) col = mix(col, uSonar, .95);
        else if (t < .07) col += uSonar * .22;
      }
    }
    // over that, areas that color the floor, its rock and its lines
    for (int i = 0; i < ${MAXF}; i++) {
      if (i >= uNF) break;
      vec2 q = P.xz - uFA[i].xy;
      float e, along;
      if (uFC[i].z > 0.) {
        float u = dot(q, uFC[i].xy);
        e = min(min(u, uFC[i].z - u), uFA[i].z - abs(dot(q, vec2(uFC[i].y, -uFC[i].x))));
        along = u / uFC[i].z;
      } else {
        e = uFA[i].z - length(q);
        along = length(q) / uFA[i].z;
      }
      if (e < 0.) continue;
      vec3 k = uFB[i].rgb;
      float w = uFB[i].a;
      col = mix(col, k * (grey(col) * 1.5 + .09), w * (along < uFA[i].w ? 1. : .5));
      if (along < uFA[i].w) col += k * .13 * w;
      if (e < 1.5 / uPPU) col = mix(col, k, w);
    }
  }
  if (uIcon > .5) {
    if (oid > 0 || inner > 0.) col = vec3(.03, .034, .045);
  } else if (oid > 0) {
    // an elite is an enemy first
    col = oid >= ${ROLE.elite} && oid < ${ROLE.elite + 4} ? uOut[${ROLE.foe}] : uOut[oid];
  } else if (inner > 0.) {
    vec3 k = uOut[id];
    col = id == ${ROLE.crew} || id == ${ROLE.me} ? vec3(.05, .055, .07) : id >= ${ROLE.elite} && id < ${ROLE.elite + 4} ? k : k * .55;
  } else if (hid > 0 && id < 2) {
    col = mix(col, hid >= ${ROLE.elite} && hid < ${ROLE.elite + 4} ? uOut[${ROLE.foe}] : uOut[hid], .22);
  }
  // anyone behind scenery shows through it: you brightest, then crew, then enemies in red
  if (uIcon < .5 && (id < 2 || id == ${ROLE.thing} || id == ${ROLE.near}) && P.y > .35) {
    int who = through(c, mx, d);
    if (who > 0) {
      vec3 tone = who == ${ROLE.me} || who == ${ROLE.crew} ? uOut[who] : uOut[${ROLE.foe}];
      bool edge = through(c + ivec2(1, 0), mx, d) == 0 || through(c - ivec2(1, 0), mx, d) == 0 ||
                  through(c + ivec2(0, 1), mx, d) == 0 || through(c - ivec2(0, 1), mx, d) == 0;
      col = mix(col, tone, edge ? (who == ${ROLE.me} ? .95 : .75) : (who == ${ROLE.me} ? .3 : .16));
    }
  }
  // the gas: march the view ray through a noisy density built from the simulated field
  if (uGasOn > .5) {
    float len = clamp((2.5 - P.y) / (-uF.y), 0., 4.4);
    float mxg = 0.;
    for (int i = 0; i < 4; i++) {
      vec2 g = gas((P - uF * len * float(i) / 3.).xz);
      mxg = max(mxg, g.x + g.y);
    }
    if (mxg > .03) {
      float acc = 0., lit = 0., wt = 0.;
      vec2 mixg = vec2(0.);
      float dt = len / 11.;
      for (int i = 0; i < 11; i++) {
        vec3 q = P - uF * (len - dt * (float(i) + .5));
        vec2 g = gas(q.xz);
        float dn = dens(q, g), nn = gN;
        if (dn > 0.) {
          float w = dn * (1. - acc) * min(1., dt * 3.);
          vec3 q2 = q + uLdir * .42;
          float d2 = dens(q2, gas(q2.xz));
          lit += w * (.52 - nn * 1.12 + .42 * (dn - d2) + q.y * .17);
          mixg += g * w;
          wt += w;
          acc += w;
          if (acc > .95) break;
        }
      }
      if (acc > .06) {
        lit = lit / max(wt, .001) + min(lum, 1.) * .10;
        // where the two overlap they marble, and theirs always keeps a good share
        float bad = mixg.y / max(mixg.x + mixg.y, .001);
        if (mixg.y > .08 * wt) bad = max(bad, .45);
        float vein = (worl(P.xz * .14 + vec2(uT * .012, -uT * .009)) - .5) * 2.4 + .5;
        int ch = clamp(vein, .04, .96) < bad ? 1 : 0;
        int si = int(clamp(floor(lit * 5.6 + (by - .5) * .35), 0., 4.));
        float al = (acc > .72 ? .70 : acc > .42 ? .54 : acc > .2 ? .36 : (by < acc * 3. ? .28 : 0.));
        if (id >= 2) al = min(al, .24);
        if (a.a > .5) al *= .5;
        if (oid > 0) al = min(al, .12);
        vec3 gc = gpal(ch, si);
        col = mix(col, gc, al);
      }
    }
    // their gas is hatched, with a line where it starts to hurt, and nothing of yours covers either
    if (g0.y > .1 && P.y < .4 && id < 2 && oid == 0) {
      float st2 = 1. / uPPU;
      float lo = min(min(gas(P.xz + vec2(st2 * 1.5, 0.)).y, gas(P.xz - vec2(st2 * 1.5, 0.)).y),
                     min(gas(P.xz + vec2(0., st2 * 1.5)).y, gas(P.xz - vec2(0., st2 * 1.5)).y));
      vec3 k = uOut[${ROLE.foe}];
      if (lo <= .1) col = mix(col, k, .9);
      else if (fract((P.x + P.z) * .95 - uT * .16) < .2) col = mix(col, k, .62);
    }
  }
  if (uPress > 0. && uIcon < .5) {
    vec2 q = v / (uSeen / uPPU * .5);
    float e = dot(q * q, q * q);
    float vg = (e - .55) * uPress * .62;
    if (vg > by) col *= .68;
  }
  oC = vec4(col, 1.);
}
`;
// ---------- effects ----------
const FXD = `
uniform sampler2D tB;
float sd() {
  vec4 b = texelFetch(tB, ivec2(gl_FragCoord.xy), 0);
  return dot(b.xyz, b.xyz) < .01 ? 60. : b.w;
}
`;
const PART_V = `
precision highp float;
${PROJ} in vec3 position;
in vec4 iA, iB, iC;
out vec2 q;
flat out vec4 vC, vB;
out float vD;
void main() {
  vec3 v = toView(iA.xyz);
  float s = iA.w / uPPU;
  v.xy = floor(v.xy * uPPU + .5) / uPPU + (mod(iA.w, 2.) > .5 ? .5 / uPPU : 0.);
  v.xy += position.xy * s * (iB.y > 2.5 && iB.y < 3.5 ? vec2(5. / 7., 1.) : vec2(1.));
  // fire stands on its spot, so what is in front of its foot hides it
  if (iB.y > 6.5) v.y += .5 * s;
  q = position.xy + .5;
  vC = iC;
  vB = iB;
  vD = v.z;
  gl_Position = vec4(v.x / uHalf.x, v.y / uHalf.y, 0., 1.);
}
`;
const PART_F = `
precision highp float;
precision highp int;
in vec2 q;
flat in vec4 vC, vB;
in float vD;
uniform sampler2D tFont, tNoise;
uniform ivec2 uPx;
uniform float uT;
${FXD} out vec4 o;
float bayer(ivec2 p) {
  p &= 3;
  int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return (float(m[p.y * 4 + p.x]) + .5) / 16.;
}
void main() {
  if (vB.w < .5 && vD > sd() + .25) discard;
  vec2 p = q * 2. - 1.;
  float r = length(p), a = vC.a;
  int s = int(vB.y + .5);
  if (s == 1 && r > 1.02) discard;
  if (s == 2 && (r > 1.02 || r < vB.z)) discard;
  if (s == 3) {
    float g = texelFetch(tFont, ivec2(int(vB.z + .5) * 5 + int(q.x * 5.), 6 - int(q.y * 7.)), 0).r;
    if (g < .25) discard;
    if (g < .75) {
      o = vec4(.03, .04, .08, 1.) * a;
      return;
    }
  }
  if (s == 4) {
    a *= step(bayer(ivec2(gl_FragCoord.xy) + uPx), (1. - r) * vB.z);
  }
  if (s == 5 && abs(p.x) + abs(p.y) > 1.) discard;
  if (s == 6 && min(abs(p.x), abs(p.y)) > .2) discard;
  if (s == 7) {
    // a tongue of fire: a is how fiercely it burns, vB.z tells one from another
    float u = q.y, sd0 = vB.z;
    float n = texture(tNoise, vec2(p.x * .22 + sd0 * 3.7, u * .3 - uT * .75 + sd0)).r;
    float m = texture(tNoise, vec2(p.x * .5 - sd0, u * .6 - uT * 1.3)).r;
    float x = p.x + sin(uT * 7. + sd0 * 40. + u * 5.) * .22 * u;
    float w = (.34 + .5 * a) * pow(max(0., 1. - u / (.45 + .55 * a)), .75) * smoothstep(-.12, .22, u);
    float k = w - abs(x) + (.42 - n) * .75 * u + (.4 - m) * .3 * w;
    if (w < .02 || k < .02) discard;
    o = vec4(k > .34 ? vec3(1.) : k > .17 ? vec3(1., .96, .84) : vC.rgb * (k > .08 ? 1. : .55), 1.);
    return;
  }
  if (s == 8) {
    // a blaze: many tongues on one bed, rising and falling out of step
    float u = q.y, sd0 = vB.z * 19.;
    float x = p.x + sin(uT * 5. + sd0 + u * 6.) * .1 * u;
    float t = max(pow(.5 + .5 * cos(x * 8.6 + sd0 + sin(uT * 2.3 + sd0) * .9), 2.8), .72 * pow(.5 + .5 * cos(x * 14. - sd0 * 1.7 - uT * 2.6), 2.2));
    float n = texture(tNoise, vec2(p.x * .3 + vB.z * 3.1, u * .35 - uT * .8)).r;
    float h = (1. - x * x) * (.13 + (.25 + .65 * a) * t * (.75 + .25 * sin(uT * 8. + x * 3. + sd0))) + (.4 - n) * .22;
    float k = 1. - u / max(h, .001);
    if (abs(x) > 1. || h < .03 || k < .03) discard;
    if (k > .5 && u < .1 * x * x * 4. * n) discard;
    o = vec4(k > .62 && abs(x) < .75 ? vec3(1.) : k > .36 ? vec3(1., .96, .84) : vC.rgb * (k > .16 ? 1. : .6), 1.);
    return;
  }
  if (a <= .01) discard;
  o = vec4(vC.rgb * a, a * (1. - vB.x));
}
`;
const GND_V = `
precision highp float;
${PROJ} in vec3 position;
in vec4 iA, iB, iC;
out vec2 q;
flat out vec4 vC, vB;
flat out vec2 sz;
out float vD;
void main() {
  vec2 p = position.xy * iB.xy;
  if (iB.w > 99.5) p.y = (position.y + .5) * iB.y;
  float c = cos(iA.w), s = sin(iA.w);
  vec3 w = iA.xyz + vec3(p.x * c + p.y * s, 0., -p.x * s + p.y * c);
  vec3 v = toView(w);
  q = p;
  sz = iB.xy;
  vC = iC;
  vB = iB;
  vD = v.z;
  gl_Position = vec4(v.x / uHalf.x, v.y / uHalf.y, 0., 1.);
}
`;
const GND_F = `
precision highp float;
precision highp int;
in vec2 q;
flat in vec4 vC, vB;
flat in vec2 sz;
in float vD;
uniform float uT, uPPU;
uniform ivec2 uPx;
uniform sampler2D tNoise, tA;
${FXD} out vec4 o;
float bayer(ivec2 p) {
  p &= 3;
  int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return (float(m[p.y * 4 + p.x]) + .5) / 16.;
}
float by;
float dt(float k) {
  return (by < k ? 1. : 0.);
}
float d2(float t, float a, float b) {
  return (by < t ? a : b);
}
void main() {
  ivec2 ic = ivec2(gl_FragCoord.xy);
  float dd = sd();
  int id = int(texelFetch(tA, ic, 0).b * 255. + .5);
  if (vD > dd + (id >= 2 ? -.02 : .5)) discard;
  by = bayer(ic + uPx);
  int s = int(vB.w + .5);
  float pr = vB.z, R = sz.x * .5, r = length(q), a = 0.;
  vec3 c = vC.rgb;
  float px = 1.4 / uPPU;
  if (s == 0) {
    if (r > R) discard;
    if (r > R - px)
      a = 1.;
    else if (r < R * pr)
      a = d2(.5, .55, .28);
    else
      a = d2(.22, .4, .1);
  } else if (s == 100 || s == 101) {
    float w = sz.x * .5;
    if (abs(q.x) > w) discard;
    if (s == 101) {
      a = abs(q.x) < px * .8 ? 1. : 0.;
      if (fract(q.y * 1.6 - uT * 2.) < .35) a *= .3;
    } else {
      if (w - abs(q.x) < px || q.y < px || sz.y - q.y < px)
        a = .95;
      else if (q.y < sz.y * pr)
        a = d2(.5, .55, .28);
      else
        a = d2(.22, .4, .1);
    }
  } else if (s == 3) {
    float w = .1 + R * .09 * (1. - pr);
    if (r > R || r < R - w) discard;
    a = dt((1. - pr) * 1.4);
  } else if (s == 4) {
    float an = atan(q.x, q.y);
    float u = (an * vC.a + 1.3) / 2.6;
    if (u < 0. || u > 1. || r > R) discard;
    float hd = pr * 1.5;
    float tail = clamp((hd - u) * 2.2, 0., 1.);
    if (u > hd) discard;
    float in0 = R * (.55 + .32 * tail);
    if (r < in0) discard;
    a = dt((1. - tail) * 1.25 + .05);
    if (r > R - px * 2.5 && tail < .6) c = vec3(1.);
    o = vec4(c * a, a * .75);
    return;
  } else if (s == 5 || s == 6) {
    if (r > R) discard;
    float n = texture(tNoise, (q + vB.xx) * .21 + vec2(uT * .03, -uT * .09)).r;
    float k = (1. - r / R) * 1.6 - n;
    if (k < .05) discard;
    c = s == 5 ? (k > .75  ? vec3(1., .95, .6)
                  : k > .4 ? vec3(1., .6, .2)
                           : vec3(.8, .25, .12))
               : (k > .7    ? vec3(1.)
                  : k > .35 ? vec3(1., .95, .4)
                            : vec3(.45, .5, .9));
    a = pr * (k > .4 ? .95 : .8 * dt(.7));
  } else if (s == 107) {
    float w = sz.x * .5;
    float e = abs(q.x) / w;
    if (e > 1.) discard;
    float n = texture(tNoise, vec2(q.x * .3, q.y * .12 - uT * .8)).r;
    c = e < .35 ? vec3(1.) : e < .7 + n * .3 ? c : c * .6;
    a = e < .8 ? .95 : .7 * dt(.5);
  } else if (s == 108) {
    // a cutting jet: a hard core with bright knots in it, and the water boiling around it
    float u = q.y / sz.y, w = sz.x * .5;
    float n = texture(tNoise, vec2(q.x * .35 + 3., q.y * .16 - uT * 2.6)).r;
    float e = abs(q.x) / (w * (.16 + .84 * pow(u, .8)));
    float fr = 1. - smoothstep(.62, 1., u + (n - .4) * .5);
    if (e + n * .55 > 1.15 || fr < .05) discard;
    float core = (.1 + .07 * abs(sin(q.y * 4.2 - uT * 3.))) * (1. - u * u) * w;
    if (abs(q.x) < core)
      c = vec3(1.);
    else if (e + n * .5 < .72)
      c = vec3(1., .96, .84);
    else
      c = c * (n > .5 ? .5 : .9);
    a = abs(q.x) < core ? 1. : dt(fr * 1.3) * .95;
  } else if (s == 8) {
    if (r > R) discard;
    float an = atan(q.x, q.y);
    float sp = fract((an / 6.2832) * 3. + r * .28 + uT * 1.3);
    float e = sp < .24 ? 1. : sp < .42 ? .5 : 0.;
    a = (e > .9 ? .8 : .55 * dt(e)) * (r < R * .12 ? 0. : 1.);
    if (r > R - px) a = .7;
    if (sp < .08) c = vec3(.95, 1., 1.);
    if (r < R * .16) c = vec3(.02, .05, .1), a = .8;
    a *= pr;
  } else if (s == 9) {
    if (r > R) discard;
    vec2 g = abs(fract(q * 1.1) - .5);
    a = (max(g.x, g.y) > .43 ? .9 : 0.) * pr;
    if (r > R - px * 2.) a = .9 * pr;
  } else if (s == 10) {
    if (abs(r - R + px) > px) discard;
    a = fract(atan(q.x, q.y) / 6.2832 * 8. + uT * .6) < .6 ? 1. : 0.;
  } else if (s == 11) {
    if (r > R) discard;
    float an = atan(q.x, q.y);
    float n = texture(tNoise, vec2(an * .35 + pr * .0, .3)).r;
    float cr = abs(fract(an / 6.2832 * 7. + n * .6) - .5);
    a = (cr < .06 * (1. - r / R) + .012 ? 1. : 0.) * dt((1. - pr) * 1.5) * .85;
  } else if (s == 12) {
    if (r > R) discard;
    float k = 1. - r / R;
    a = .8 * dt(k * pr);
  }
  if (a <= .01) discard;
  a *= vC.a;
  o = vec4(c * a, a);
}
`;
const BEAM_V = `
precision highp float;
${PROJ} in vec3 position;
in vec4 iA, iB, iC;
flat out vec4 vC;
out float vD;
out float e;
void main() {
  vec3 a = toView(iA.xyz), b = toView(iB.xyz);
  vec2 d = b.xy - a.xy;
  float l = max(length(d), .001);
  d /= l;
  vec2 m = vec2(-d.y, d.x);
  vec3 v = mix(a, b, position.x + .5);
  v.xy += m * position.y * iA.w / uPPU;
  vC = iC;
  e = position.y;
  vD = v.z;
  gl_Position = vec4(v.x / uHalf.x, v.y / uHalf.y, 0., 1.);
}
`;
const BEAM_F = `
precision highp float;
flat in vec4 vC;
in float vD, e;
${FXD} out vec4 o;
void main() {
  if (vD > sd() + .5) discard;
  o = vec4(vC.rgb * vC.a, vC.a);
}
`;
const UP_F = `
precision highp float;
precision highp int;
uniform sampler2D tC;
uniform vec2 uOff, uRes;
uniform float uP, uFade;
out vec4 o;
vec3 T(vec2 u) {
  return texture(tC, u).rgb;
}
void main() {
  vec2 p = gl_FragCoord.xy / uP + uOff + 1.;
  if (fract(uP) > 0.) {
    // part way through a zoom, art pixels are not whole screen pixels: blend the seams, or they would crawl
    vec2 f = fract(p);
    f = clamp(f * uP, 0., .5) + clamp((f - 1.) * uP + .5, 0., .5);
    o = vec4(T((floor(p) + f) / uRes) * uFade, 1.);
    return;
  }
  ivec2 c = clamp(ivec2(floor(p)), ivec2(0), ivec2(uRes) - 1);
  vec3 k = texelFetch(tC, c, 0).rgb;
  o = vec4(k * uFade, 1.);
}
`;

const RIG: Layout = [
    ['position', 3],
    ['normal', 3],
    ['aMat', 4],
    ['aPiv', 3],
    ['aAxis', 3],
    ['aWalk', 4],
    ['aPose', 4],
  ],
  COPY: Layout = [
    ['iPos', 4],
    ['iScl', 4],
    ['iPose', 4],
    ['iLook', 4],
    ['iLean', 3],
    ['iSwim', 4],
    ['iFold', 4],
  ],
  LAND: Layout = [
    ['position', 3],
    ['normal', 3],
    ['aMat', 2],
  ],
  QUAD: Layout = [['position', 3]],
  LANES: Layout = [
    ['iA', 4],
    ['iB', 4],
    ['iC', 4],
  ];
/** How one copy of a model is drawn. */
export interface CopyOpts {
  s?: number;
  walk?: number;
  mv?: number;
  seed?: number;
  /** The two poses. */
  pa?: number;
  pb?: number;
  hide?: number;
  flash?: number;
  /** Ramp for the accent parts, and one to use for everything. */
  acc?: number;
  ramp?: number;
  /** Picks the outline color, and whether it shows through scenery. */
  id?: number;
  /** How far it is still in the ground, 0 to 1. */
  rise?: number;
  /** Lean, in world x and z for each unit of height, and squash (above 0 is shorter and wider). */
  lx?: number;
  lz?: number;
  squash?: number;
  /** Swimming headfirst: how flat (0 to 1), where the wave is, how strong it is, and roll about the way it is going. */
  swim?: readonly [number, number, number, number];
  /** Folding up: how far the body tips forward, how bent the legs are (0 to 2), how bent the back is, and arms drawn in. */
  fold?: readonly [number, number, number, number];
}
// Many copies of one rigged model in one draw.
export class Batch extends Mesh {
  /** Copies added since the last flush. */
  k = 0;
  through = false;
  shown = false;
  constructor(
    geo: Shape,
    max: number,
    public chunk = false,
  ) {
    super(geo, RIG, COPY, max);
  }
  add(x: number, y: number, z: number, rot: number, o: CopyOpts) {
    if (this.k >= this.max) return;
    if (showsThrough(o.id ?? 0)) this.through = true;
    const d = this.data;
    let i = this.k++ * this.each;
    d[i++] = x;
    d[i++] = y;
    d[i++] = z;
    d[i++] = rot;
    d[i++] = o.s ?? 1;
    d[i++] = o.walk || 0;
    d[i++] = o.mv || 0;
    d[i++] = o.seed || 0;
    d[i++] = o.pa || 0;
    d[i++] = o.pb || 0;
    d[i++] = o.hide || 0;
    d[i++] = o.flash || 0;
    d[i++] = o.acc ?? RI.steel;
    d[i++] = o.ramp ?? -1;
    d[i++] = o.id ?? 0;
    d[i++] = o.rise || 0;
    d[i++] = o.lx || 0;
    d[i++] = o.lz || 0;
    d[i++] = o.squash || 0;
    const w = o.swim;
    d[i++] = w ? w[0] : 0;
    d[i++] = w ? w[1] : 0;
    d[i++] = w ? w[2] : 0;
    d[i++] = w ? w[3] : 0;
    const f = o.fold;
    d[i++] = f ? f[0] : 0;
    d[i++] = f ? f[1] : 0;
    d[i++] = f ? f[2] : 0;
    d[i] = f ? f[3] : 0;
  }
  flush() {
    this.n = this.k;
    this.shown = this.through;
    this.k = 0;
    this.through = false;
    this.send();
  }
}
// Many flat quads in one draw: three groups of four numbers each, which every shader reads its own way.
class QuadBatch extends Mesh {
  k = 0;
  constructor(
    max: number,
    private p: Program,
  ) {
    super(
      weld(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3),
      QUAD,
      LANES,
      max,
    );
  }
  put(
    a: number,
    b: number,
    c: number,
    d: number,
    e: number,
    f: number,
    g: number,
    h: number,
    i: number,
    j: number,
    k: number,
    l: number,
  ) {
    if (this.k >= this.max) return;
    const q = this.k++ * 12,
      A = this.data;
    A[q] = a;
    A[q + 1] = b;
    A[q + 2] = c;
    A[q + 3] = d;
    A[q + 4] = e;
    A[q + 5] = f;
    A[q + 6] = g;
    A[q + 7] = h;
    A[q + 8] = i;
    A[q + 9] = j;
    A[q + 10] = k;
    A[q + 11] = l;
  }
  flush() {
    this.n = this.k;
    this.k = 0;
    if (!this.n) return;
    this.send();
    this.p.use();
    this.draw();
  }
}

const GLYPH = '0123456789+!-k.';
const BITS: Record<string, string> = {
  0: '111101101101111',
  1: '010110010010111',
  2: '111001111100111',
  3: '111001111001111',
  4: '101101111001001',
  5: '111100111001111',
  6: '111100111101111',
  7: '111001010010010',
  8: '111101111101111',
  9: '111101111001111',
  '+': '000010111010000',
  '!': '010010010000010',
  '-': '000000111000000',
  k: '100101110101101',
  '.': '000000000000010',
};
function fontTex() {
  const w = GLYPH.length * 5,
    d = new Uint8Array(w * 7);
  [...GLYPH].forEach((g, i) => {
    for (let y = 0; y < 5; y++)
      for (let x = 0; x < 3; x++)
        if (BITS[g][y * 3 + x] === '1') {
          for (let a = -1; a < 2; a++)
            for (let b = -1; b < 2; b++) {
              const k = (y + 1 + a) * w + i * 5 + x + 1 + b;
              if (d[k] < 128) d[k] = 128;
            }
        }
    for (let y = 0; y < 5; y++)
      for (let x = 0; x < 3; x++) if (BITS[g][y * 3 + x] === '1') d[(y + 1) * w + i * 5 + x + 1] = 255;
  });
  return new Texture(w, 7, 'R8', d);
}
export const glyph = (c: string) => GLYPH.indexOf(c);
function noiseTex() {
  // tiling cellular noise: round cells make round puffs
  const n = 256,
    d = new Uint8Array(n * n);
  const layer = (cells: number, seed: number) => {
    const p: [number, number][] = [];
    let s = seed;
    const r = () => ((s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) | 0), (s >>> 0) / 4294967296);
    for (let i = 0; i < cells * cells; i++) p.push([r(), r()]);
    return (x: number, y: number) => {
      const fx = x * cells,
        fy = y * cells,
        cx = Math.floor(fx),
        cy = Math.floor(fy);
      let m = 81;
      for (let j = -1; j < 2; j++)
        for (let i = -1; i < 2; i++) {
          const q = p[((cy + j + cells) % cells) * cells + ((cx + i + cells) % cells)],
            dx = cx + i + q[0] - fx,
            dy = cy + j + q[1] - fy;
          m = Math.min(m, dx * dx + dy * dy);
        }
      return Math.sqrt(m);
    };
  };
  const a = layer(7, 11),
    b = layer(15, 77);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const v = Math.min(1, a(x / n, y / n)) * 0.72 + Math.min(1, b(x / n, y / n)) * 0.36;
      d[y * n + x] = Math.min(255, v * 255);
    }
  return new Texture(n, n, 'R8', d, true, true);
}

// Everything the lighting pass reads. The effects share some of these.
const lightUniforms = (r: Pick<Renderer, 'gRT' | 'sRT' | 'vRT' | 'rampT' | 'noise' | 'gasT' | 'wallT' | 'shRT'>) => ({
  uPPU,
  tA: { value: r.vRT.t[0] },
  tB: { value: r.vRT.t[1] },
  tS: { value: r.sRT.t[0] },
  tRamp: { value: r.rampT },
  tNoise: { value: r.noise },
  tGas: { value: r.gasT },
  tWall: { value: r.wallT },
  tSh: { value: r.shRT.t[0] },
  uCam: U.uCam,
  uR: U.uR,
  uU: U.uU,
  uF: U.uF,
  uShCam: v3(),
  uShR: { value: Lr },
  uShU: { value: Lu },
  uShF: { value: Lf },
  uAmb: { value: 0 },
  uKey: { value: 0 },
  uLdir: { value: Ld },
  uFog: v3(),
  uSonar: { value: hex(INK.cyan) },
  uRes: { value: [0, 0] },
  /** The part of it on screen: less than all of it during a zoom. */
  uSeen: { value: [0, 0] },
  uPx: { value: [0, 0] },
  uShH: { value: 19 },
  uCaus: { value: 0 },
  uT: { value: 0 },
  uGasF: { value: 0 },
  uGasOn: { value: 0 },
  uIcon: { value: 0 },
  uDark: { value: 1 },
  uPress: { value: 0 },
  uLP: { value: new Float32Array(MAXL * 4) },
  uLC: { value: new Float32Array(MAXL * 4) },
  uNL: { value: 0 },
  uFA: { value: new Float32Array(MAXF * 4) },
  uFB: { value: new Float32Array(MAXF * 4) },
  uFC: { value: new Float32Array(MAXF * 4) },
  uNF: { value: 0 },
  uLamp: v4(),
  uAim: v4(0, 1, 1, 0),
  uRing: v4(),
  uOut: { value: [] as number[] },
});

/** A model to cut an icon from: bare parts, and any with fit, are centered and shrunk to fit; with p they are placed as told.
 * mid centers them on what can be seen, not on where they stand. */
type SheetItem = Part[] | { p: Part[]; s?: number; y?: number; r?: number; fit?: Flag; mid?: Flag; o?: CopyOpts };
export interface Sheet {
  url: string;
  cols: number;
  rows: number;
  cell: number;
}
type Solids = Record<'rig' | 'chunk' | 'land', Program>;
export class Renderer {
  /** Models, loose debris and ground: as seen, and as they block the light. */
  seen: Solids;
  shade: Solids;
  /** Models that show through scenery, alone. */
  sil: Program;
  vote: Program;
  lit: Program;
  up: Program;
  landU = { ...U, uG: v3() };
  upU;
  L: ReturnType<typeof lightUniforms>;
  scene: Batch[] = [];
  noise: Texture;
  rampT: Texture;
  gasT: Texture;
  wallT: Texture;
  // targets: shadows, geometry at double size, geometry, silhouettes, color
  shRT: Target;
  gRT: Target;
  vRT: Target;
  sRT: Target;
  cRT: Target;
  ground: QuadBatch;
  beams: QuadBatch;
  parts: QuadBatch;
  /** This frame's lights: x, y, z, radius, color, strength. */
  lights: [x: number, y: number, z: number, r: number, c: RGB, i: number][];
  /** This frame's areas of colored floor: rank, then the three groups of four the shader takes. */
  fields: number[][] = [];
  cam: Pt;
  shake: number;
  /** A shove of the camera along a blow, in world units. It springs back by itself. */
  kick: Pt = { x: 0, z: 0 };
  gasV: number;
  gasClean = false;
  /** Where the gas picture is not blank. */
  gasAt: Bounds | null = null;
  land: Mesh | null;
  tiles: Tile[] = [];
  look!: Look;
  /** Screen pixels to an art pixel. Whole, except part way through a zoom. */
  P: number;
  /** The same with no zoom, and how many steps in (or out, below 0) the player has zoomed. */
  P0 = 2;
  steps = 0;
  /** How many times farther the picture reaches than with no zoom, at least 1. */
  wide = 1;
  /** Canvas size in screen pixels, then in art pixels. */
  W = 0;
  Hh = 0;
  aw = 0;
  ah = 0;
  dpr = 1;
  constructor(canvas: HTMLCanvasElement) {
    openGL(canvas);
    const rig = [...RIG, ...COPY];
    this.seen = {
      rig: new Program(RIG_V, RIG_F, U, rig),
      chunk: new Program(CHUNK_V, RIG_F, U, rig),
      land: new Program(LAND_V, LAND_F, this.landU, LAND),
    };
    this.shade = {
      rig: new Program(RIG_V, SHADOW_F, U, rig),
      chunk: new Program(CHUNK_V, SHADOW_F, U, rig),
      land: new Program(LAND_SHADOW_V, LAND_SHADOW_F, U, LAND),
    };
    this.sil = new Program(RIG_V, SILHOUETTE_F, U, rig);
    this.noise = noiseTex();
    this.rampT = new Texture(6, RAMPS.length, 'RGBA8', new Uint8Array(6 * RAMPS.length * 4));
    this.gasT = new Texture(G, G, 'RGBA8', new Uint8Array(G * G * 4), true);
    this.wallT = new Texture(N, N, 'R8', new Uint8Array(N * N), true);
    this.shRT = new Target(1024, 1024, ['R16F'], true);
    this.gRT = new Target(4, 4, ['RGBA8', 'RGBA16F'], true);
    this.vRT = new Target(2, 2, ['RGBA8', 'RGBA16F']);
    this.sRT = new Target(2, 2, ['RG16F'], true);
    this.cRT = new Target(2, 2, ['RGBA8'], false, true);
    const L = (this.L = lightUniforms(this));
    const out: string[] = [];
    out[ROLE.none] = out[ROLE.prop] = INK.dark;
    out[ROLE.crew] = INK.soft;
    out[ROLE.me] = out[ROLE.near] = INK.white;
    out[ROLE.foe] = out[ROLE.shot] = out[ROLE.boss] = INK.red;
    out[ROLE.thing] = INK.cyan;
    out[ROLE.gold] = INK.gold;
    out[ROLE.heal] = INK.green;
    Object.values(ELITES).forEach((e, i) => (out[ROLE.elite + i] = e.color));
    TIERS.forEach((t, i) => (out[ROLE.tier + i] = t.color));
    L.uOut.value = out.flatMap(hex);
    this.vote = new Program(FS_V, VOTE_F, { tA: { value: this.gRT.t[0] }, tB: { value: this.gRT.t[1] } });
    this.lit = new Program(FS_V, LIGHT_F, L);
    this.upU = {
      tC: { value: this.cRT.t[0] },
      uOff: { value: [0, 0] },
      uRes: L.uRes,
      uP: { value: 1 },
      uFade: { value: 1 },
    };
    this.up = new Program(FS_V, UP_F, this.upU);
    const fu = { ...L, uHalf: U.uHalf, tFont: { value: fontTex() } },
      quads = [...QUAD, ...LANES];
    this.ground = new QuadBatch(700, new Program(GND_V, GND_F, fu, quads));
    this.beams = new QuadBatch(1800, new Program(BEAM_V, BEAM_F, fu, quads));
    this.parts = new QuadBatch(4200, new Program(PART_V, PART_F, fu, quads));
    this.lights = [];
    this.cam = { x: 0, z: 0 };
    this.shake = 0;
    this.gasV = -1;
    this.land = null;
    this.P = 2;
    this.setLook('shelf');
  }
  setLook(k: keyof typeof LOOK) {
    const l = (this.look = LOOK[k]),
      icon = k === 'icon',
      tone = hex(l.tone),
      D = this.rampT.data!,
      // brightness of the six steps
      V = icon ? [0.05, 0.13, 0.27, 0.46, 0.68, 0.9] : [0.06, 0.125, 0.205, 0.3, 0.42, 0.58];
    RAMPS.forEach((id, j) => {
      const b = hex(RAMP_HEX[id]),
        lum = b[0] * 0.3 + b[1] * 0.59 + b[2] * 0.11,
        top = Math.max(...b),
        sat = 1 - Math.min(...b) / top,
        // an icon has no outline to say what it is, so its strongest colors stay
        keep = KEEP.has(id) ? 0.85 : icon && sat > 0.6 && top > 0.75 ? 0.8 : 0;
      V.forEach((v, i) => {
        const g = v * (0.7 + 0.55 * lum);
        for (let q = 0; q < 3; q++) {
          const c = g * tone[q] * (1 - keep) + b[q] * Math.min(1, v * (icon ? 1.35 : 1.6) + (icon ? 0 : 0.22)) * keep;
          D[(j * 6 + i) * 4 + q] = Math.min(255, c * 255);
        }
        D[(j * 6 + i) * 4 + 3] = 255;
      });
    });
    this.rampT.stale = true;
    this.L.uAmb.value = l.amb;
    this.L.uKey.value = l.key;
    this.L.uFog.value = hex(l.fog);
    this.L.uCaus.value = l.caus;
  }
  batch(geo: Shape, max: number, chunk?: boolean) {
    const b = new Batch(geo, max, chunk);
    this.scene.push(b);
    return b;
  }
  drop(b: Batch) {
    this.scene.splice(this.scene.indexOf(b), 1);
    b.drop();
  }
  resize(w: number, h: number, dpr: number) {
    const W = Math.max(2, Math.round(w * dpr)),
      Hh = Math.max(2, Math.round(h * dpr));
    this.P0 = Math.max(1, Math.round(Math.min(Hh / 280, W / 380)));
    (gl.canvas as HTMLCanvasElement).width = W;
    (gl.canvas as HTMLCanvasElement).height = Hh;
    this.W = W;
    this.Hh = Hh;
    this.dpr = dpr;
    this.zoomBy(0);
    this.P = this.P0 + this.steps;
    this.fit(this.P);
  }
  /** Zoom in by so many steps, from half again as far out to twice as close. */
  zoomBy(n: number) {
    this.steps = Math.max(-Math.floor(this.P0 / 3), Math.min(this.P0, this.steps + n));
  }
  /** Glide to the zoom asked for, or jump to none at all on the menus. */
  glide(dt: number, menu: boolean) {
    const to = this.P0 + (menu ? 0 : this.steps);
    if (this.P === to) return;
    const P = to + (this.P - to) * Math.exp(-14 * dt);
    this.P = menu || Math.abs(P - to) < 0.03 ? to : P;
    // make room for the widest view of the glide at once, and give it back at the end, not a little every frame
    const least = Math.min(this.P, to);
    if (this.P === to || Math.ceil(this.W / least) + 3 > this.aw) this.fit(least);
  }
  /** Size the picture to cover the screen at P. */
  fit(P: number) {
    this.wide = Math.max(1, this.P0 / P);
    this.art(Math.ceil(this.W / P) + 3, Math.ceil(this.Hh / P) + 3);
  }
  art(w: number, h: number) {
    this.aw = w;
    this.ah = h;
    this.gRT.size(w * 2, h * 2);
    this.vRT.size(w, h);
    this.sRT.size(w, h);
    this.cRT.size(w, h);
  }
  setLand({ geo, tiles }: Pick<Land, 'geo' | 'tiles'>) {
    this.tiles = tiles;
    this.land?.drop();
    this.land = new Mesh(geo, LAND);
    this.land.n = 1;
  }
  setWalls(map: GameMap) {
    const d = this.wallT.data!;
    for (let i = 0; i < N * N; i++) d[i] = Math.max(0, Math.min(255, (map.sdf[i] / 12 + 0.5) * 255));
    this.wallT.stale = true;
    this.gasV = -1;
  }
  setGas(g: Gas) {
    this.L.uGasOn.value = g.total > 0 ? 1 : 0;
    this.L.uGasF.value = g.frac;
    if (g.version === this.gasV) return;
    const anew = this.gasV < 0,
      d = this.gasT.data!;
    this.gasV = g.version;
    if (!g.total && this.gasClean) return;
    const f = g.fresh,
      o = this.gasAt;
    g.fresh = null;
    if (!g.b) {
      d.fill(0);
      this.gasT.stale = true;
      this.gasClean = true;
      this.gasAt = null;
      return;
    }
    this.gasClean = false;
    // Only what the last steps touched, and what was drawn before them, can have changed.
    const all: Bounds = [0, G - 1, 0, G - 1],
      [i0, i1, j0, j1] =
        anew || !f
          ? all
          : o
            ? [Math.min(f[0], o[0]), Math.max(f[1], o[1]), Math.min(f[2], o[2]), Math.max(f[3], o[3])]
            : f,
      [a, b] = g.d,
      [c, e] = g.p,
      k = 255 / 2.2;
    for (let y = j0; y <= j1; y++)
      for (let i = y * G + i0, j = i * 4, end = y * G + i1; i <= end; i++, j += 4) {
        d[j] = a[i] * k;
        d[j + 1] = b[i] * k;
        d[j + 2] = c[i] * k;
        d[j + 3] = e[i] * k;
      }
    this.gasAt = f ?? all;
    this.gasT.rows(j0, j1 - j0 + 1);
  }
  light(x: number, y: number, z: number, r: number, c: RGB, i = 1) {
    if (
      Math.abs(x - this.cam.x) > this.aw / PPU / 2 + r ||
      Math.abs(z - this.cam.z) > this.ah / PPU / (2 * S55) + r + 2
    )
      return;
    this.lights.push([x, y, z, r, c, i]);
  }
  /**
   * Color the floor: a circle of radius r, or with len a strip r to each side of a line that starts at x, z and runs along rot.
   * full is how much of it has filled, k its strength. When there are too many, the first to go are those with the lowest rank.
   */
  field(x: number, z: number, r: number, c: RGB, k = 0.6, full = 0, rank = 0, rot = 0, len = 0) {
    const far = r + len;
    if (
      Math.abs(x - this.cam.x) > this.aw / PPU / 2 + far ||
      Math.abs(z - this.cam.z) > this.ah / PPU / (2 * S55) + far + 2
    )
      return;
    this.fields.push([rank, x, z, r, full, ...c, k, Math.sin(rot), Math.cos(rot), len, 0]);
  }
  // One big triangle over the whole target.
  fill(p: Program) {
    p.use();
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  // Every solid thing, from wherever the uniforms say.
  solids(rt: Target, p: Solids, far = 0) {
    rt.use();
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(far, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.clearColor(0, 0, 0, 0);
    p.rig.use();
    for (const b of this.scene) if (!b.chunk) b.draw();
    if (this.scene.some(b => b.chunk && b.n)) {
      p.chunk.use();
      for (const b of this.scene) if (b.chunk) b.draw();
    }
    p.land.use();
    this.terrain();
    rt.done();
    gl.disable(gl.DEPTH_TEST);
  }
  // The tiles of ground in view, a run of neighbors at a time.
  terrain() {
    const { uCam, uR, uU, uHalf } = U,
      sees = (t: Tile, a: Vec3, half: number) =>
        Math.abs(dot(t.mid, a) - dot(uCam.value, a)) <
        half + Math.abs(a[0]) * t.half[0] + Math.abs(a[1]) * t.half[1] + Math.abs(a[2]) * t.half[2];
    let from = 0,
      n = 0;
    for (const t of this.tiles)
      if (sees(t, uR.value, uHalf.value[0]) && sees(t, uU.value, uHalf.value[1])) {
        if (from + n !== t.from) {
          if (n) this.land!.draw(from, n);
          from = t.from;
          n = 0;
        }
        n += t.n;
      }
    if (n) this.land!.draw(from, n);
  }
  screenToWorld(px: number, py: number): Pt {
    const v = [
      ((px * this.dpr) / this.P - this.W / this.P / 2) / PPU,
      -((py * this.dpr) / this.P - this.Hh / this.P / 2) / PPU,
    ];
    const y = 0.8;
    const zz = -(v[1] - y * C55) / S55;
    return { x: this.cam.x + v[0], z: this.cam.z + zz };
  }
  worldToScreen(x: number, y: number, z: number) {
    const vx = x - this.cam.x,
      vy = y * C55 - (z - this.cam.z) * S55;
    return {
      x: ((vx * PPU + this.W / this.P / 2) * this.P) / this.dpr,
      y: ((-vy * PPU + this.Hh / this.P / 2) * this.P) / this.dpr,
    };
  }
  render(time: number, dt: number) {
    if (!ready()) {
      // nowhere to draw: forget this frame, or it would all come out at once later
      this.lights.length = this.fields.length = this.ground.k = this.beams.k = this.parts.k = 0;
      return;
    }
    const L = this.L; // snap the camera to whole art pixels and keep the remainder
    let sx = 0,
      sy = 0;
    if (this.shake > 0) {
      const m = Math.min(5, this.shake);
      sx = Math.round((Math.random() * 2 - 1) * m) / PPU;
      sy = Math.round((Math.random() * 2 - 1) * m) / PPU;
      this.shake = Math.max(0, this.shake - dt * 22);
    }
    sx += this.kick.x;
    sy -= this.kick.z * S55;
    const back = Math.exp(-16 * dt);
    this.kick.x *= back;
    this.kick.z *= back;
    const vx = this.cam.x + sx,
      vy = -this.cam.z * S55 + sy,
      qx = Math.floor(vx * PPU),
      qy = Math.floor(vy * PPU);
    U.uCam.value = sum(CAM.r, qx / PPU, CAM.u, qy / PPU, CAM.f, this.cam.z * -C55);
    this.upU.uOff.value = [
      vx * PPU - qx + (this.aw - 2 - this.W / this.P) / 2,
      vy * PPU - qy + (this.ah - 2 - this.Hh / this.P) / 2,
    ];
    L.uPx.value = [qx & 1023, qy & 1023];
    L.uRes.value = [this.aw, this.ah];
    L.uSeen.value = [Math.ceil(this.W / this.P) + 3, Math.ceil(this.Hh / this.P) + 3];
    L.uT.value = U.uAnim.value = Math.floor(time * 12) / 12;
    // shadows, locked to whole shadow texels
    const HH = 19 * this.wide,
      px = (2 * HH) / 1024,
      f: Vec3 = [this.cam.x, 0, this.cam.z],
      a = Math.round(dot(f, Lr) / px) * px,
      b = Math.round(dot(f, Lu) / px) * px,
      cam = U.uCam.value;
    U.uCam.value = L.uShCam.value = sum(Lr, a, Lu, b, Lf, dot(f, Lf));
    U.uR.value = Lr;
    U.uU.value = Lu;
    U.uF.value = Lf;
    U.uHalf.value = [HH, HH];
    L.uShH.value = HH;
    U.uSnap.value = 0;
    this.solids(this.shRT, this.shade, 6e4);
    U.uCam.value = cam;
    U.uR.value = CAM.r;
    U.uU.value = CAM.u;
    U.uF.value = CAM.f;
    U.uHalf.value = [this.aw / PPU / 2, this.ah / PPU / 2];
    U.uSnap.value = 1;
    this.solids(this.gRT, this.seen);
    this.silhouettes();
    this.vRT.use();
    this.fill(this.vote);
    const ls = this.lights;
    if (ls.length > MAXL) ls.sort((p, q) => q[5] * q[3] - p[5] * p[3]);
    const nl = Math.min(MAXL, ls.length);
    for (let i = 0; i < nl; i++) {
      const l = ls[i];
      L.uLP.value.set([l[0], l[1], l[2], l[3]], i * 4);
      L.uLC.value.set([...l[4], l[5]], i * 4);
    }
    L.uNL.value = nl;
    ls.length = 0;
    // strongest last, so that a warning lies over anything else
    const fs = this.fields.sort((p, q) => p[0] - q[0]).slice(-MAXF);
    fs.forEach((f, i) => {
      L.uFA.value.set(f.slice(1, 5), i * 4);
      L.uFB.value.set(f.slice(5, 9), i * 4);
      L.uFC.value.set(f.slice(9, 13), i * 4);
    });
    L.uNF.value = fs.length;
    this.fields.length = 0;
    this.cRT.use();
    this.fill(this.lit);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.ground.flush();
    this.beams.flush();
    this.parts.flush();
    gl.disable(gl.BLEND);
    this.upU.uP.value = this.P;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.W, this.Hh);
    this.fill(this.up);
  }
  // Draw only what should show through scenery, into its own small target.
  silhouettes() {
    this.sRT.use();
    gl.enable(gl.DEPTH_TEST);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    this.sil.use();
    for (const b of this.scene) if (b.shown) b.draw();
    this.sRT.done();
    gl.disable(gl.DEPTH_TEST);
  }
  push(x: number, z: number, on: number) {
    U.uPush.value = [x, z, on];
  }
  // Render a sheet of models once, through the same pipeline, and cut it into icons.
  // tilt: how far down it looks at them, in radians.
  sheet(list: SheetItem[], cell: number, tilt = 0): Sheet {
    setView(16, 55);
    const cols = 12,
      rows = Math.ceil(list.length / cols),
      keep = this.scene,
      tiles = this.tiles,
      sav = [this.aw, this.ah, this.look] as const;
    this.scene = [];
    this.tiles = [];
    this.setLook('icon');
    const cw = cell / PPU,
      up = Math.cos(tilt),
      back = Math.sin(tilt);
    this.art(cols * cell, rows * cell);
    const W = this.aw / PPU,
      Hh = this.ah / PPU;
    list.forEach((it, i) => {
      const o: Exclude<SheetItem, Part[]> = Array.isArray(it) ? { p: it, fit: 1 } : it,
        turn = o.r ?? -0.32,
        g = build(o.p),
        b = this.batch(g, 1);
      let k = ((0.92 * cw) / 1.25) * (o.s || 1),
        ox = 0,
        oy = -(o.y || 0) * k;
      if (o.fit) {
        // shrink and center anything that would spill into the next icon
        const q = g.geo,
          c = Math.cos(turn),
          n = Math.sin(turn),
          m = [9, -9, 9, -9],
          lim = cw - 4.5 / PPU;
        for (let j = 0; j < q.length; j += CORNER) {
          const x = q[j] * c + q[j + 2] * n,
            y = q[j + 1] * up - (q[j + 2] * c - q[j] * n) * back;
          m[0] = Math.min(m[0], x);
          m[1] = Math.max(m[1], x);
          m[2] = Math.min(m[2], y);
          m[3] = Math.max(m[3], y);
        }
        k = Math.min(k, lim / (m[1] - m[0]), lim / (m[3] - m[2]));
        const fit = (lo: number, hi: number) =>
          o.mid ? (-(lo + hi) / 2) * k : Math.max(0, -lim / 2 - lo * k) + Math.min(0, lim / 2 - hi * k);
        ox = fit(m[0], m[1]);
        oy = fit(m[2], m[3]);
      }
      b.add(((i % cols) + 0.5) * cw - W / 2 + ox, (Hh / 2 - (Math.floor(i / cols) + 0.5) * cw + oy) / up, 0, turn, {
        s: k,
        acc: RI.steel,
        id: 2,
        ...o.o,
      });
      b.flush();
    });
    const L = this.L;
    U.uCam.value = [0, 0, 0];
    U.uR.value = [1, 0, 0];
    U.uU.value = [0, up, -back];
    U.uF.value = [0, -back, -up];
    U.uHalf.value = [W / 2, Hh / 2];
    U.uAnim.value = 0;
    this.solids(this.gRT, this.seen);
    this.vRT.use();
    this.fill(this.vote);
    const kd = L.uLdir.value;
    L.uLdir.value = unit(-0.5, 0.7, 0.6);
    L.uIcon.value = 1;
    L.uNL.value = 0;
    L.uLamp.value[3] = 0;
    L.uGasOn.value = 0;
    L.uNF.value = 0;
    L.uRing.value[3] = 0;
    L.uDark.value = 1;
    L.uRes.value = [this.aw, this.ah];
    this.cRT.use();
    this.fill(this.lit);
    const px = new Uint8Array(this.aw * this.ah * 4);
    gl.readPixels(0, 0, this.aw, this.ah, gl.RGBA, gl.UNSIGNED_BYTE, px);
    L.uIcon.value = 0;
    L.uLdir.value = kd;
    const cv = document.createElement('canvas');
    cv.width = this.aw;
    cv.height = this.ah;
    const cx = cv.getContext('2d')!,
      im = cx.createImageData(this.aw, this.ah);
    for (let y = 0; y < this.ah; y++)
      im.data.set(px.subarray((this.ah - 1 - y) * this.aw * 4, (this.ah - y) * this.aw * 4), y * this.aw * 4);
    cx.putImageData(im, 0, 0);
    const out = { url: cv.toDataURL(), cols, rows, cell };
    for (const b of this.scene) b.drop();
    this.scene = keep;
    this.tiles = tiles;
    this.art(sav[0], sav[1]);
    this.look = sav[2];
    U.uR.value = CAM.r;
    U.uU.value = CAM.u;
    U.uF.value = CAM.f;
    return out;
  }
}
