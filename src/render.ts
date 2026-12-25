// The pixel-art renderer.
//   1. Shadow pass from the surface light.
//   2. Geometry pass at 2x art resolution: palette ramp, object id, glow, normal, depth. No colors yet, so nothing can blur.
//   3. Vote pass: four samples pick one winner per art pixel.
//   4. Light pass at art resolution: deferred lights, outlines, gas volume, all snapped to palette steps with a world-locked dither.
//   5. Effects drawn into the same art-resolution buffer.
//   6. Whole-number upscale, shifted by the camera's leftover sub-pixel fraction so scrolling stays smooth without shimmer.
import type { BiomeId, Pt, RGB, Vec3 } from './types';
import { gl, openGL, ready, Mesh, Program, Target, Texture, type Layout, type Uniform } from './gl';
import { cross, unit, weld, type Shape } from './geom';
import { CORNER, RAMPS, RAMP_HEX, RI, build, type Part } from './models';
import { N, H, type GameMap } from './map';
import { G, type Bounds, type Gas } from './gas';
import type { Land, Tile } from './land';

export let PPU = 16;
const MAXL = 40;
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

/** A biome's light: shadow tint, ambient, key light, caustics, drifting snow, lamp reach, darkness and far hue. */
interface Look {
  S: string;
  amb: RGB;
  key: RGB;
  caus: number;
  snow: number;
  lamp: number;
  dark?: number;
  hue: string;
}
const LOOK: Record<BiomeId | 'icon', Look> = {
  shelf: {
    S: '#06121e',
    amb: [0.07, 0.13, 0.17],
    key: [0.2, 0.29, 0.34],
    caus: 0.35,
    snow: 0.45,
    lamp: 11,
    dark: 0.92,
    hue: '#17404a',
  },
  kelp: {
    S: '#08160e',
    amb: [0.1, 0.17, 0.11],
    key: [0.29, 0.36, 0.2],
    caus: 0.3,
    snow: 0.4,
    lamp: 11,
    dark: 0.9,
    hue: '#2c4a22',
  },
  ruins: {
    S: '#0d1018',
    amb: [0.13, 0.14, 0.17],
    key: [0.32, 0.32, 0.34],
    caus: 0.25,
    snow: 0.5,
    lamp: 11.5,
    dark: 0.9,
    hue: '#3a3c4c',
  },
  glass: {
    S: '#0d0f2c',
    amb: [0.09, 0.1, 0.2],
    key: [0.2, 0.22, 0.38],
    caus: 0,
    snow: 0.4,
    lamp: 11.5,
    dark: 0.8,
    hue: '#3a2f74',
  },
  wreck: {
    S: '#0a1018',
    amb: [0.1, 0.14, 0.17],
    key: [0.24, 0.3, 0.35],
    caus: 0.1,
    snow: 0.6,
    lamp: 11,
    dark: 0.9,
    hue: '#2a3c48',
  },
  vents: {
    S: '#1c0810',
    amb: [0.16, 0.07, 0.09],
    key: [0.27, 0.14, 0.14],
    caus: 0,
    snow: 0.5,
    lamp: 11,
    dark: 0.84,
    hue: '#6a1c20',
  },
  whale: {
    S: '#0d0e22',
    amb: [0.1, 0.11, 0.18],
    key: [0.22, 0.24, 0.35],
    caus: 0,
    snow: 1,
    lamp: 11.5,
    dark: 0.74,
    hue: '#2e2c58',
  },
  hadal: {
    S: '#0c0418',
    amb: [0.1, 0.05, 0.15],
    key: [0.2, 0.1, 0.26],
    caus: 0,
    snow: 0.9,
    lamp: 12.5,
    dark: 0.56,
    hue: '#4a0f3c',
  },
  icon: { S: '#1a2038', amb: [0.5, 0.5, 0.55], key: [0.75, 0.72, 0.66], caus: 0, snow: 0, lamp: 0, hue: '#000000' },
};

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
// Divers, enemies and shots keep an outline when scenery is in front of them. Ids are listed at the uOut colors.
const showsThrough = (id: number) => (id >= 2 && id <= 8) || id === 15;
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
  if (vId < 1.5 || (vId > 8.5 && vId < 14.5)) discard;
  o = vec2(vId, vD);
}
`;
const rigVertex = (swing: string, tumble: string) => `
precision highp float;
precision highp int;
${PROJ}
in vec3 position, normal;
in vec4 aMat, aWalk, aPose;
in vec3 aPiv, aAxis;
in vec4 iPos, iScl, iPose, iLook, iLean;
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
    float gk = 0.;
    R = a > .53 ? uG.y : uG.x;
    if (vn(q * .21 + 77.) * .75 + vn(q * 1.1) * .25 > .66) {
      R = uG.z;
      gk = 1.;
    }
    if (gk < .5) {
      float w = vn(q * .35) * 5.;
      float s = sin(q.y * 4.2 + q.x * .7 + w * 1.6);
      k += s > .86 ? .13 : s < -.9 ? -.13 : 0.;
    }
    float r = h2(floor(vW.xz * 12.) / 12. + 7.1);
    if (r > .988)
      k -= .24;
    else if (r < .008)
      k += .22;
    if (gk > .5 && vn(q * 2.6) > .64) k -= .13;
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
uniform vec3 uCam, uR, uU, uF, uShCam, uShR, uShU, uShF, uAmb, uKey, uLdir, uHue;
uniform vec2 uRes;
uniform ivec2 uPx;
uniform float uPPU, uShH, uCaus, uT, uGasF, uGasOn, uIcon, uDark, uPress;
uniform vec4 uLP[${MAXL}], uLC[${MAXL}];
uniform int uNL;
uniform vec4 uLamp, uAim, uRing, uZone;
uniform vec3 uOut[16];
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
  vec3 a[5] = vec3[5](vec3(.07, .21, .19), vec3(.13, .40, .22), vec3(.30, .62, .20), vec3(.62, .84, .26),
                      vec3(.93, 1., .55));
  vec3 b[5] = vec3[5](vec3(.18, .05, .26), vec3(.40, .09, .42), vec3(.72, .16, .58), vec3(.95, .38, .66),
                      vec3(1., .78, .86));
  return c == 0 ? a[i] : b[i];
}
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy), mx = ivec2(uRes) - 1;
  vec4 a = texelFetch(tA, c, 0), b = texelFetch(tB, c, 0);
  if (dot(b.xyz, b.xyz) < .01) {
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
  vec3 key = uKey * nl * sh * uDark;
  if (uCaus > 0. && n.y > .3 && topl < .5) {
    vec2 q = floor(P.xz * uPPU * .5) / (uPPU * .5);
    float k1 = worl(q * .07 + vec2(uT * .012, uT * .009)),
          k2 = worl(q * .075 + vec2(-uT * .011, uT * .008) + .4);
    float k = 1. - min(1., abs(k1 - k2) * 5.);
    key *= 1. + uCaus * ((step(.8, k)) * .6 - .08);
  }
  vec3 L = (uAmb * uDark * (.62 + .38 * n.y) + key) * (1. - .8 * topl);
  // creatures, divers and salvage keep some light of their own, more as the water darkens
  if (id >= 2 && uIcon < .5) L += vec3(.32, .33, .36) * clamp(1.4 - uDark, 0., 1.);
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
      L += vec3(1., .88, .68) *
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
  L += vec3(.22, .52, .10) * min(g0.x, 1.) * .3 + vec3(.5, .08, .42) * min(g0.y, 1.) * .34;
  float lum = max(max(L.r, L.g), L.b) * .62 + dot(L, vec3(.33)) * .38;
  vec3 tint = L / max(lum, .001);
  tint = floor(tint * 14. + .5) / 14.;
  float st = lum * 4.1 - .2 + (a.g - .5) * 4.;
  // edges: bright lips, dark creases, outlines around anything that matters
  int oid = 0;
  float crease = 0., lip = 0.;
  for (int i = 0; i < 4; i++) {
    ivec2 o = i == 0 ? ivec2(0, 1) : i == 1 ? ivec2(0, -1) : i == 2 ? ivec2(1, 0) : ivec2(-1, 0);
    ivec2 q = clamp(c + o, ivec2(0), mx);
    vec4 an = texelFetch(tA, q, 0), bn = texelFetch(tB, q, 0);
    int ni = int(an.b * 255. + .5);
    if (dot(bn.xyz, bn.xyz) < .01) bn.w = 40.;
    float dd = d - bn.w;
    if (ni >= 2 && ((ni != id && dd > -.12) || (ni == id && dd > .8))) oid = ni;
    if (dd > .45) crease = 1.;
    if (dd < -.45 && i < 1) lip = 1.;
    if (i == 0 && n.y < .75 && bn.y > .9 && abs(dd) < .45) lip = max(lip, .8);
  }
  st += lip * 1.1 - crease * .9;
  st += (by - .5) * .2;
  if (a.a > 0.) st = max(st, 2.4 + a.a * 3.1 + (by - .5) * .3);
  int s = int(clamp(floor(st), 0., 5.));
  vec3 col = texelFetch(tRamp, ivec2(s, ramp), 0).rgb;
  col *= mix(vec3(1.), tint, a.a > .4 ? .0 : .5);
  float dk = clamp(1. - lum * 2.6, 0., 1.) * (1. - a.a);
  col = mix(col, uHue * .42, dk * .34 * step(uIcon, .5));
  // mist lies on the floor wherever no light reaches
  if (id < 2 && uIcon < .5 && P.y < 1.5) {
    vec2 q = floor(P.xz * uPPU * .5) / (uPPU * .5);
    float m = 1.1 - worl(q * .035 + vec2(uT * .006, uT * .003)) - worl(q * .06 - vec2(uT * .005, 0.)) * .6;
    float mk = clamp(m * 1.6, 0., 1.) * clamp(1.25 - lum * 1.6, 0., 1.) * (1. - a.a);
    if (mk > by) col = mix(col, uHue * .62, .3);
  }
  if (oid > 0) {
    col = uOut[oid];
    if (uIcon > .5) col = vec3(.045, .06, .11);
  }
  // anyone behind scenery shows through it: you brightest, then crew, then enemies in red
  if (uIcon < .5 && (id < 2 || id == 9 || id == 10) && P.y > .35) {
    int who = through(c, mx, d);
    if (who > 0) {
      vec3 tone = who == 4 ? vec3(.80, .97, 1.) : who == 2 ? vec3(.36, .86, .80) : vec3(.96, .28, .34);
      bool edge = through(c + ivec2(1, 0), mx, d) == 0 || through(c - ivec2(1, 0), mx, d) == 0 ||
                  through(c + ivec2(0, 1), mx, d) == 0 || through(c - ivec2(0, 1), mx, d) == 0;
      col = mix(col, tone, edge ? (who == 4 ? .95 : .7) : (who == 4 ? .42 : .24));
    }
  }
  // charge zone and sonar on the ground
  if (uZone.w > 0. && id < 2) {
    float r = length(P.xz - uZone.xy), e = abs(r - uZone.z);
    if (P.y < 1.) {
      float an = atan(P.x - uZone.x, P.z - uZone.y);
      if (e < .09)
        col = mix(col, vec3(.36, .95, .95), .9);
      else if (r < uZone.z && e < .8) {
        float zk = (.8 - e) * .45;
        if (by < zk) col = mix(col, vec3(.2, .75, .8), .6);
      }
      if (uZone.w < 1. && abs(r - uZone.z * .985) < .32 && an / 6.2832 + .5 < uZone.w)
        col = vec3(1., .85, .35);
    }
  }
  if (uRing.w > 0.) {
    float e = uRing.z - length(P.xz - uRing.xy);
    if (e > 0. && e < 2.6) {
      float k = 1. - e / 2.6;
      if (k * k > by) col = mix(col, vec3(.45, 1., .92), .75);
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
        int ch = mixg.y > mixg.x ? 1 : 0;
        int si = int(clamp(floor(lit * 5.6 + (by - .5) * .35), 0., 4.));
        float al = (acc > .72 ? .70 : acc > .42 ? .54 : acc > .2 ? .36 : (by < acc * 3. ? .28 : 0.));
        if (id >= 2) al = min(al, .24);
        if (a.a > .5) al *= .5;
        if (oid >= 3) al *= .6;
        vec3 gc = gpal(ch, si);
        col = mix(col, gc, al);
      }
    }
  }
  if (uPress > 0. && uIcon < .5) {
    vec2 q = v / (uRes / uPPU * .5);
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
uniform sampler2D tFont;
uniform ivec2 uPx;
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
    d[i] = o.squash || 0;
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
  uAmb: v3(),
  uKey: v3(),
  uLdir: { value: Ld },
  uHue: v3(),
  uRes: { value: [0, 0] },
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
  uLamp: v4(),
  uAim: v4(0, 1, 1, 0),
  uRing: v4(),
  uZone: v4(),
  uOut: { value: [] as number[] },
});

/** A model to cut an icon from: bare parts are centered and shrunk to fit; with p they are placed as told. */
type SheetItem = Part[] | { p: Part[]; s?: number; y?: number; r?: number };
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
  /** Screen pixels to an art pixel. */
  P: number;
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
    const O = (L.uOut.value = Array.from({ length: 16 }, () => [0.035, 0.045, 0.09]).flat());
    const so = (i: number, h: string) => O.splice(i * 3, 3, ...hex(h));
    so(2, '#0a1326');
    so(3, '#200a18');
    so(4, '#0a1326');
    so(5, '#ff7a2e');
    so(6, '#9fe8ff');
    so(7, '#ffe84a');
    so(8, '#ff3d9a');
    so(9, '#0a1620');
    so(10, '#f4ffff');
    so(11, '#cfe3ea');
    so(12, '#4be07a');
    so(13, '#ff5a45');
    so(14, '#ffd24a');
    so(15, '#ff2f4a');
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
      S = hex(l.S),
      D = this.rampT.data!,
      mix = (a: RGB, b: RGB, t: number) => a.map((v, i) => v + (b[i] - v) * t) as RGB,
      mul = (a: RGB, k: number) => a.map(v => v * k) as RGB;
    RAMPS.forEach((id, j) => {
      const b = hex(RAMP_HEX[id]);
      const st = [
        mix(mul(b, 0.12), S, 0.72),
        mix(mul(b, 0.33), mul(S, 1.7), 0.42),
        mix(mul(b, 0.6), mul(S, 2.2), 0.18),
        mul(b, 0.85),
        mix(mul(b, 1.05), [1, 1, 0.92], 0.1),
        mix(b, [1, 1, 0.94], 0.5),
      ];
      st.forEach((c, i) => {
        for (let q = 0; q < 3; q++) D[(j * 6 + i) * 4 + q] = Math.max(0, Math.min(255, c[q] * 255));
        D[(j * 6 + i) * 4 + 3] = 255;
      });
    });
    this.rampT.stale = true;
    this.L.uAmb.value = l.amb;
    this.L.uKey.value = l.key;
    this.L.uHue.value = hex(l.hue);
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
    this.P = Math.max(1, Math.round(Math.min(Hh / 280, W / 380)));
    (gl.canvas as HTMLCanvasElement).width = W;
    (gl.canvas as HTMLCanvasElement).height = Hh;
    this.W = W;
    this.Hh = Hh;
    this.art(Math.ceil(W / this.P) + 3, Math.ceil(Hh / this.P) + 3);
    this.dpr = dpr;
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
      this.lights.length = this.ground.k = this.beams.k = this.parts.k = 0;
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
    L.uT.value = U.uAnim.value = Math.floor(time * 12) / 12;
    // shadows, locked to whole shadow texels
    const HH = 19,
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
  sheet(list: SheetItem[], cell: number): Sheet {
    setView(16, 55);
    const cols = 12,
      rows = Math.ceil(list.length / cols),
      keep = this.scene,
      tiles = this.tiles,
      sav = [this.aw, this.ah, this.look] as const;
    this.scene = [];
    this.tiles = [];
    this.setLook('icon');
    const cw = cell / PPU;
    this.art(cols * cell, rows * cell);
    const W = this.aw / PPU,
      Hh = this.ah / PPU;
    list.forEach((it, i) => {
      const bare = Array.isArray(it),
        o = bare ? { p: it } : it,
        g = build(o.p),
        b = this.batch(g, 1);
      let k = ((0.92 * cw) / 1.25) * (o.s || 1),
        ox = 0,
        oy = -(o.y || 0) * k;
      if (bare) {
        // shrink and center anything that would spill into the next icon
        const q = g.geo,
          c = Math.cos(-0.32),
          n = Math.sin(-0.32),
          m = [9, -9, 9, -9],
          lim = cw - 4.5 / PPU;
        for (let j = 0; j < q.length; j += CORNER) {
          const x = q[j] * c + q[j + 2] * n;
          m[0] = Math.min(m[0], x);
          m[1] = Math.max(m[1], x);
          m[2] = Math.min(m[2], q[j + 1]);
          m[3] = Math.max(m[3], q[j + 1]);
        }
        k = Math.min(k, lim / (m[1] - m[0]), lim / (m[3] - m[2]));
        const fit = (lo: number, hi: number) => Math.max(0, -lim / 2 - lo * k) + Math.min(0, lim / 2 - hi * k);
        ox = fit(m[0], m[1]);
        oy = fit(m[2], m[3]);
      }
      b.add(((i % cols) + 0.5) * cw - W / 2 + ox, Hh / 2 - (Math.floor(i / cols) + 0.5) * cw + oy, 0, o.r ?? -0.32, {
        s: k,
        acc: RI.steel,
        id: 2,
      });
      b.flush();
    });
    const L = this.L;
    U.uCam.value = [0, 0, 0];
    U.uR.value = [1, 0, 0];
    U.uU.value = [0, 1, 0];
    U.uF.value = [0, 0, -1];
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
    L.uZone.value[3] = 0;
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
