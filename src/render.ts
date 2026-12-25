// The pixel-art renderer.
//   1. Shadow pass from the surface light.
//   2. Geometry pass at 2x art resolution: palette ramp, object id, glow, normal, depth. No colors yet, so nothing can blur.
//   3. Vote pass: four samples pick one winner per art pixel.
//   4. Light pass at art resolution: deferred lights, outlines, gas volume, all snapped to palette steps with a world-locked dither.
//   5. Effects drawn into the same art-resolution buffer.
//   6. Whole-number upscale, shifted by the camera's leftover sub-pixel fraction so scrolling stays smooth without shimmer.
import type { BiomeId, Pt, RGB } from './types';
import * as T from 'three';
import { RAMPS, RAMP_HEX, RI, build, type Part } from './models';
import { N, H, type GameMap } from './map';
import { G, type Gas } from './gas';

export let PPU = 16;
const MAXL = 40;
const DEG = Math.PI / 180;
let S55 = Math.sin(55 * DEG),
  C55 = Math.cos(55 * DEG);
const CAM = { r: new T.Vector3(1, 0, 0), u: new T.Vector3(0, C55, -S55), f: new T.Vector3(0, -S55, -C55) };
const uPPU = { value: PPU };
// Art pixels per metre, and camera pitch in degrees.
export function setView(ppu: number, deg: number) {
  PPU = uPPU.value = ppu;
  S55 = Math.sin(deg * DEG);
  C55 = Math.cos(deg * DEG);
  CAM.u.set(0, C55, -S55);
  CAM.f.set(0, -S55, -C55);
}
const Ld = new T.Vector3(-0.42, 1, -0.36).normalize(),
  Lf = Ld.clone().negate(),
  Lr = new T.Vector3(0, 0, 1).cross(Lf).normalize(),
  Lu = Lf.clone().cross(Lr).negate().normalize();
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
  shelf: { S: '#08284a', amb: [0.12, 0.27, 0.4], key: [0.36, 0.56, 0.64], caus: 1, snow: 0, lamp: 12, hue: '#1a6a96' },
  kelp: {
    S: '#07301f',
    amb: [0.12, 0.3, 0.22],
    key: [0.44, 0.6, 0.36],
    caus: 0.8,
    snow: 0.2,
    lamp: 12,
    dark: 0.96,
    hue: '#1c6a4a',
  },
  ruins: {
    S: '#0a2f3c',
    amb: [0.15, 0.28, 0.34],
    key: [0.5, 0.56, 0.5],
    caus: 0.9,
    snow: 0.1,
    lamp: 12,
    hue: '#1f6878',
  },
  glass: {
    S: '#0a1c3e',
    amb: [0.12, 0.2, 0.34],
    key: [0.3, 0.44, 0.6],
    caus: 0,
    snow: 0.3,
    lamp: 12,
    dark: 0.8,
    hue: '#205a94',
  },
  wreck: {
    S: '#0b1a33',
    amb: [0.1, 0.18, 0.27],
    key: [0.24, 0.36, 0.46],
    caus: 0.2,
    snow: 0.5,
    lamp: 11.5,
    dark: 0.92,
    hue: '#24506e',
  },
  vents: {
    S: '#1d0d24',
    amb: [0.2, 0.11, 0.17],
    key: [0.34, 0.22, 0.26],
    caus: 0,
    snow: 0.3,
    lamp: 11,
    dark: 0.84,
    hue: '#642a34',
  },
  whale: {
    S: '#0f1334',
    amb: [0.12, 0.15, 0.28],
    key: [0.28, 0.34, 0.54],
    caus: 0,
    snow: 1,
    lamp: 11.5,
    dark: 0.74,
    hue: '#2c3470',
  },
  hadal: {
    S: '#0c0626',
    amb: [0.13, 0.08, 0.23],
    key: [0.22, 0.16, 0.4],
    caus: 0,
    snow: 0.8,
    lamp: 12.5,
    dark: 0.56,
    hue: '#34186a',
  },
  icon: { S: '#1a2038', amb: [0.5, 0.5, 0.55], key: [0.75, 0.72, 0.66], caus: 0, snow: 0, lamp: 0, hue: '#000000' },
};

// ---------- shared shader pieces ----------
const U = {
  uPPU,
  uCam: { value: new T.Vector3() },
  uR: { value: CAM.r },
  uU: { value: CAM.u },
  uF: { value: CAM.f },
  uHalf: { value: new T.Vector2(15, 8) },
  uSnap: { value: 1 },
  uT: { value: 0 },
  uPush: { value: new T.Vector3(0, 0, 0) },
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
flat in vec4 vMat;
flat in float vId;
in vec3 vN;
in float vD;
in vec3 vW;
out vec4 o;
void main() {
  if (vW.y < .05) discard;
  if (vId < 1.5 || (vId > 8.5 && vId < 14.5)) discard;
  o = vec4(vId, vD, vMat.z, 1.);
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
in vec3 position;
void main() {
  gl_Position = vec4(position.xy, 0., 1.);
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
    vec4 sb = texture(tSh, s);
    float zz = dot(q, uShF) - .1;
    if (dot(sb.xyz, sb.xyz) > .01 && sb.w < zz) sh = 0.;
  }
  vec3 key = uKey * nl * sh * uDark;
  if (uCaus > 0. && n.y > .3 && topl < .5) {
    vec2 q = floor(P.xz * uPPU * .5) / (uPPU * .5);
    float k1 = worl(q * .07 + vec2(uT * .012, uT * .009)),
          k2 = worl(q * .075 + vec2(-uT * .011, uT * .008) + .4);
    float k = 1. - min(1., abs(k1 - k2) * 5.);
    key *= 1. + uCaus * ((step(.8, k)) * .6 - .08);
  }
  vec3 L = (uAmb * uDark * (.62 + .38 * n.y) + key) * (1. - .62 * topl);
  // creatures, divers and salvage keep some light of their own, more as the water darkens
  if (id >= 2 && uIcon < .5) L += vec3(.30, .32, .36) * clamp(1. - uDark, 0., 1.);
  // the diver's lamp, blocked by rock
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
      L += vec3(.86, .92, .84) *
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

type Uniforms = Record<string, T.IUniform>;
const raw = (vs: string, fs: string, u: Uniforms, o: T.ShaderMaterialParameters = {}) =>
  new T.RawShaderMaterial({ glslVersion: T.GLSL3, vertexShader: vs, fragmentShader: fs, uniforms: u, ...o });

type Lanes<K extends string> = Record<K, { array: Float32Array; attr: T.InstancedBufferAttribute }>;
// Four numbers per instance, for each name.
function lanes<K extends string>(g: T.InstancedBufferGeometry, max: number, names: readonly K[]) {
  const out = {} as Lanes<K>;
  for (const k of names) {
    const array = new Float32Array(max * 4),
      attr = new T.InstancedBufferAttribute(array, 4);
    attr.setUsage(T.DynamicDrawUsage);
    g.setAttribute(k, attr);
    out[k] = { array, attr };
  }
  return out;
}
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
export class Batch {
  max: number;
  n = 0;
  g = new T.InstancedBufferGeometry();
  a: Lanes<'iPos' | 'iScl' | 'iPose' | 'iLook' | 'iLean'>;
  mesh: T.Mesh;
  through = false;
  constructor(geo: T.BufferGeometry, max: number, mat: T.Material) {
    this.max = max;
    const g = this.g;
    for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]!);
    this.a = lanes(g, max, ['iPos', 'iScl', 'iPose', 'iLook', 'iLean']);
    g.instanceCount = 0;
    this.mesh = new T.Mesh(g, mat);
    this.mesh.frustumCulled = false;
  }
  add(x: number, y: number, z: number, rot: number, o: CopyOpts) {
    const i = this.n;
    if (i >= this.max) return;
    this.n++;
    if (showsThrough(o.id ?? 0)) this.through = true;
    const k = i * 4,
      A = this.a.iPos.array,
      B = this.a.iScl.array,
      C = this.a.iPose.array,
      D = this.a.iLook.array,
      E = this.a.iLean.array;
    A[k] = x;
    A[k + 1] = y;
    A[k + 2] = z;
    A[k + 3] = rot;
    B[k] = o.s ?? 1;
    B[k + 1] = o.walk || 0;
    B[k + 2] = o.mv || 0;
    B[k + 3] = o.seed || 0;
    C[k] = o.pa || 0;
    C[k + 1] = o.pb || 0;
    C[k + 2] = o.hide || 0;
    C[k + 3] = o.flash || 0;
    D[k] = o.acc ?? RI.steel;
    D[k + 1] = o.ramp ?? -1;
    D[k + 2] = o.id ?? 0;
    D[k + 3] = o.rise || 0;
    E[k] = o.lx || 0;
    E[k + 1] = o.lz || 0;
    E[k + 2] = o.squash || 0;
  }
  flush() {
    this.g.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n)
      for (const { attr: a } of Object.values(this.a)) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, this.n * 4);
        a.needsUpdate = true;
      }
    this.mesh.userData.through = this.n > 0 && this.through;
    this.through = false;
    this.n = 0;
  }
}
// Many flat quads in one draw: three groups of four numbers each, which every shader reads its own way.
class QuadBatch {
  max: number;
  n = 0;
  g = new T.InstancedBufferGeometry();
  a: Lanes<'iA' | 'iB' | 'iC'>;
  mesh: T.Mesh;
  constructor(max: number, mat: T.Material) {
    this.max = max;
    const g = this.g;
    g.setAttribute(
      'position',
      new T.BufferAttribute(
        new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]),
        3,
      ),
    );
    this.a = lanes(g, max, ['iA', 'iB', 'iC']);
    this.mesh = new T.Mesh(g, mat);
    this.mesh.frustumCulled = false;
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
    if (this.n >= this.max) return;
    const q = this.n++ * 4,
      A = this.a.iA.array,
      B = this.a.iB.array,
      C = this.a.iC.array;
    A[q] = a;
    A[q + 1] = b;
    A[q + 2] = c;
    A[q + 3] = d;
    B[q] = e;
    B[q + 1] = f;
    B[q + 2] = g;
    B[q + 3] = h;
    C[q] = i;
    C[q + 1] = j;
    C[q + 2] = k;
    C[q + 3] = l;
  }
  flush() {
    this.g.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n)
      for (const { attr: a } of Object.values(this.a)) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, this.n * 4);
        a.needsUpdate = true;
      }
    this.n = 0;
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
  const t = new T.DataTexture(d, w, 7, T.RedFormat, T.UnsignedByteType);
  t.unpackAlignment = 1;
  t.minFilter = t.magFilter = T.NearestFilter;
  t.needsUpdate = true;
  return t;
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
      let m = 9;
      for (let j = -1; j < 2; j++)
        for (let i = -1; i < 2; i++) {
          const q = p[((cy + j + cells) % cells) * cells + ((cx + i + cells) % cells)];
          m = Math.min(m, Math.hypot(cx + i + q[0] - fx, cy + j + q[1] - fy));
        }
      return m;
    };
  };
  const a = layer(7, 11),
    b = layer(15, 77);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const v = Math.min(1, a(x / n, y / n)) * 0.72 + Math.min(1, b(x / n, y / n)) * 0.36;
      d[y * n + x] = Math.min(255, v * 255);
    }
  const t = new T.DataTexture(d, n, n, T.RedFormat, T.UnsignedByteType);
  t.wrapS = t.wrapT = T.RepeatWrapping;
  t.minFilter = t.magFilter = T.LinearFilter;
  t.needsUpdate = true;
  return t;
}

// Everything the lighting pass reads. The effects share some of these.
const lightUniforms = (r: Pick<Renderer, 'sRT' | 'rampT' | 'noise' | 'gasT' | 'wallT' | 'shRT'>) => ({
  uPPU,
  tA: { value: null as T.Texture | null },
  tB: { value: null as T.Texture | null },
  tS: { value: r.sRT.texture },
  tRamp: { value: r.rampT },
  tNoise: { value: r.noise },
  tGas: { value: r.gasT },
  tWall: { value: r.wallT },
  tSh: { value: r.shRT.textures[1] },
  uCam: U.uCam,
  uR: { value: CAM.r },
  uU: { value: CAM.u },
  uF: { value: CAM.f },
  uShCam: { value: new T.Vector3() },
  uShR: { value: Lr },
  uShU: { value: Lu },
  uShF: { value: Lf },
  uAmb: { value: new T.Vector3() },
  uKey: { value: new T.Vector3() },
  uLdir: { value: Ld },
  uHue: { value: new T.Vector3() },
  uRes: { value: new T.Vector2() },
  uPx: { value: new T.Vector2() },
  uShH: { value: 19 },
  uCaus: { value: 0 },
  uT: { value: 0 },
  uGasF: { value: 0 },
  uGasOn: { value: 0 },
  uIcon: { value: 0 },
  uDark: { value: 1 },
  uPress: { value: 0 },
  uLP: { value: Array.from({ length: MAXL }, () => new T.Vector4()) },
  uLC: { value: Array.from({ length: MAXL }, () => new T.Vector4()) },
  uNL: { value: 0 },
  uLamp: { value: new T.Vector4() },
  uAim: { value: new T.Vector4(0, 1, 1, 0) },
  uRing: { value: new T.Vector4() },
  uZone: { value: new T.Vector4() },
  uOut: { value: [] as T.Vector3[] },
});

/** A model to cut an icon from: bare parts are centered and shrunk to fit; with p they are placed as told. */
type SheetItem = Part[] | { p: Part[]; s?: number; y?: number; r?: number };
export interface Sheet {
  url: string;
  cols: number;
  rows: number;
  cell: number;
}
export class Renderer {
  r: T.WebGLRenderer;
  rigMat: T.RawShaderMaterial;
  chunkMat: T.RawShaderMaterial;
  silM: T.RawShaderMaterial;
  landMat: T.RawShaderMaterial;
  voteM: T.RawShaderMaterial;
  lightM: T.RawShaderMaterial;
  upM: T.RawShaderMaterial;
  landU: typeof U & { uG: { value: T.Vector3 } };
  upU;
  L: ReturnType<typeof lightUniforms>;
  scene: T.Scene;
  dummy: T.OrthographicCamera;
  /** One big triangle, for full-screen passes. */
  fs: T.Scene;
  fsm: T.Mesh;
  noise: T.DataTexture;
  rampT: T.DataTexture;
  gasT: T.DataTexture;
  wallT: T.DataTexture;
  // targets: shadows, geometry at double size, geometry, silhouettes, color
  shRT: T.WebGLRenderTarget;
  gRT: T.WebGLRenderTarget;
  vRT: T.WebGLRenderTarget;
  sRT: T.WebGLRenderTarget;
  cRT: T.WebGLRenderTarget;
  fx: T.Scene;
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
  land: T.Mesh | null;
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
    const r = (this.r = new T.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: !!globalThis.__SHOT,
    }));
    r.outputColorSpace = T.LinearSRGBColorSpace;
    r.autoClear = false;
    r.setClearColor(0, 0);
    if (
      !r.getContext().getExtension('EXT_color_buffer_float') &&
      !r.getContext().getExtension('EXT_color_buffer_half_float')
    )
      throw Error('This game needs WebGL 2 with float render targets.');
    this.rigMat = raw(RIG_V, RIG_F, U, { side: T.DoubleSide, blending: T.NoBlending });
    this.chunkMat = raw(CHUNK_V, RIG_F, U, { side: T.DoubleSide, blending: T.NoBlending });
    this.silM = raw(RIG_V, SILHOUETTE_F, U, { side: T.DoubleSide, blending: T.NoBlending });
    this.landU = { ...U, uG: { value: new T.Vector3() } };
    this.landMat = raw(LAND_V, LAND_F, this.landU, { side: T.DoubleSide, blending: T.NoBlending });
    this.scene = new T.Scene();
    this.dummy = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.scene.matrixAutoUpdate = false;
    this.fs = new T.Scene();
    const tri = new T.BufferGeometry();
    tri.setAttribute('position', new T.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.fsm = new T.Mesh(tri);
    this.fsm.frustumCulled = false;
    this.fs.add(this.fsm);
    this.noise = noiseTex();
    this.rampT = new T.DataTexture(new Uint8Array(6 * RAMPS.length * 4), 6, RAMPS.length, T.RGBAFormat);
    this.rampT.minFilter = this.rampT.magFilter = T.NearestFilter;
    this.gasT = new T.DataTexture(new Uint8Array(G * G * 4), G, G, T.RGBAFormat);
    this.gasT.minFilter = this.gasT.magFilter = T.LinearFilter;
    this.wallT = new T.DataTexture(new Uint8Array(N * N), N, N, T.RedFormat);
    this.wallT.minFilter = this.wallT.magFilter = T.LinearFilter;
    this.wallT.unpackAlignment = 1;
    const rt = (w: number, h: number, n: number, depth: boolean) => {
      const t = new T.WebGLRenderTarget(w, h, {
        count: n,
        minFilter: T.NearestFilter,
        magFilter: T.NearestFilter,
        depthBuffer: depth,
        type: T.UnsignedByteType,
      });
      if (n > 1) t.textures[1].type = T.HalfFloatType;
      return t;
    };
    this.shRT = rt(1024, 1024, 2, true);
    this.gRT = rt(4, 4, 2, true);
    this.vRT = rt(2, 2, 2, false);
    this.sRT = new T.WebGLRenderTarget(2, 2, {
      minFilter: T.NearestFilter,
      magFilter: T.NearestFilter,
      type: T.HalfFloatType,
    });
    this.cRT = rt(2, 2, 1, false);
    this.cRT.texture.minFilter = this.cRT.texture.magFilter = T.LinearFilter;
    const L = (this.L = lightUniforms(this));
    const O = Array.from({ length: 16 }, () => new T.Vector3(0.035, 0.045, 0.09));
    L.uOut.value = O;
    const so = (i: number, h: string) => O[i].set(...hex(h));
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
    this.voteM = raw(
      FS_V,
      VOTE_F,
      { tA: { value: null }, tB: { value: null } },
      { depthTest: false, depthWrite: false, blending: T.NoBlending },
    );
    this.lightM = raw(FS_V, LIGHT_F, L, { depthTest: false, depthWrite: false, blending: T.NoBlending });
    this.upU = {
      tC: { value: null as T.Texture | null },
      uOff: { value: new T.Vector2() },
      uRes: L.uRes,
      uP: { value: 1 },
      uFade: { value: 1 },
    };
    this.upM = raw(FS_V, UP_F, this.upU, { depthTest: false, depthWrite: false, blending: T.NoBlending });
    const fxO: T.ShaderMaterialParameters = {
        depthTest: false,
        depthWrite: false,
        transparent: true,
        blending: T.CustomBlending,
        blendEquation: T.AddEquation,
        blendSrc: T.OneFactor,
        blendDst: T.OneMinusSrcAlphaFactor,
        side: T.DoubleSide,
      },
      fu = {
        uPPU,
        uCam: U.uCam,
        uR: { value: CAM.r },
        uU: { value: CAM.u },
        uF: { value: CAM.f },
        uHalf: U.uHalf,
        tA: L.tA,
        tB: L.tB,
        uT: L.uT,
        uPx: L.uPx,
        tNoise: L.tNoise,
        tFont: { value: fontTex() },
      };
    this.fx = new T.Scene();
    this.ground = new QuadBatch(700, raw(GND_V, GND_F, fu, fxO));
    this.beams = new QuadBatch(1800, raw(BEAM_V, BEAM_F, fu, fxO));
    this.parts = new QuadBatch(4200, raw(PART_V, PART_F, fu, fxO));
    this.ground.mesh.renderOrder = 1;
    this.beams.mesh.renderOrder = 2;
    this.parts.mesh.renderOrder = 3;
    this.fx.add(this.ground.mesh, this.beams.mesh, this.parts.mesh);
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
      D = this.rampT.image.data as Uint8Array,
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
    this.rampT.needsUpdate = true;
    this.L.uAmb.value.set(...l.amb);
    this.L.uKey.value.set(...l.key);
    this.L.uHue.value.set(...hex(l.hue));
    this.L.uCaus.value = l.caus;
  }
  batch(geo: T.BufferGeometry, max: number, chunk?: boolean) {
    const b = new Batch(geo, max, chunk ? this.chunkMat : this.rigMat);
    this.scene.add(b.mesh);
    return b;
  }
  drop(b: Batch) {
    this.scene.remove(b.mesh);
    b.g.dispose();
  }
  resize(w: number, h: number, dpr: number) {
    const W = Math.max(2, Math.round(w * dpr)),
      Hh = Math.max(2, Math.round(h * dpr));
    this.P = Math.max(1, Math.round(Math.min(Hh / 280, W / 380)));
    this.r.setSize(W, Hh, false);
    this.W = W;
    this.Hh = Hh;
    this.art(Math.ceil(W / this.P) + 3, Math.ceil(Hh / this.P) + 3);
    this.dpr = dpr;
  }
  art(w: number, h: number) {
    this.aw = w;
    this.ah = h;
    this.gRT.setSize(w * 2, h * 2);
    this.vRT.setSize(w, h);
    this.sRT.setSize(w, h);
    this.cRT.setSize(w, h);
  }
  setLand(geo: T.BufferGeometry) {
    if (this.land) {
      this.scene.remove(this.land);
      this.land.geometry.dispose();
    }
    this.land = new T.Mesh(geo, this.landMat);
    this.land.frustumCulled = false;
    this.scene.add(this.land);
  }
  setWalls(map: GameMap) {
    const d = this.wallT.image.data as Uint8Array;
    for (let i = 0; i < N * N; i++) d[i] = Math.max(0, Math.min(255, (map.sdf[i] / 12 + 0.5) * 255));
    this.wallT.needsUpdate = true;
    this.gasV = -1;
  }
  setGas(g: Gas) {
    this.L.uGasOn.value = g.total > 0 ? 1 : 0;
    this.L.uGasF.value = g.frac;
    if (g.version === this.gasV) return;
    this.gasV = g.version;
    if (!g.total && this.gasClean) return;
    const d = this.gasT.image.data as Uint8Array,
      a = g.d[0],
      b = g.d[1],
      c = g.p[0],
      e = g.p[1],
      k = 255 / 2.2;
    if (g.b) {
      for (let i = 0, j = 0; i < G * G; i++, j += 4) {
        d[j] = a[i] * k;
        d[j + 1] = b[i] * k;
        d[j + 2] = c[i] * k;
        d[j + 3] = e[i] * k;
      }
      this.gasClean = false;
    } else {
      d.fill(0);
      this.gasClean = true;
    }
    this.gasT.needsUpdate = true;
  }
  light(x: number, y: number, z: number, r: number, c: RGB, i = 1) {
    if (
      Math.abs(x - this.cam.x) > this.aw / PPU / 2 + r ||
      Math.abs(z - this.cam.z) > this.ah / PPU / (2 * S55) + r + 2
    )
      return;
    this.lights.push([x, y, z, r, c, i]);
  }
  fsPass(m: T.Material, rt: T.WebGLRenderTarget | null) {
    this.fsm.material = m;
    this.r.setRenderTarget(rt);
    this.r.render(this.fs, this.dummy);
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
    const r = this.r,
      L = this.L; // snap the camera to whole art pixels and keep the remainder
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
    U.uCam.value
      .set(0, 0, 0)
      .addScaledVector(CAM.r, qx / PPU)
      .addScaledVector(CAM.u, qy / PPU)
      .addScaledVector(CAM.f, this.cam.z * -C55);
    this.upU.uOff.value.set(
      vx * PPU - qx + (this.aw - 2 - this.W / this.P) / 2,
      vy * PPU - qy + (this.ah - 2 - this.Hh / this.P) / 2,
    );
    L.uPx.value.set(qx & 1023, qy & 1023);
    L.uRes.value.set(this.aw, this.ah);
    L.uT.value = U.uAnim.value = Math.floor(time * 12) / 12;
    // shadows, locked to whole shadow texels
    const HH = 19,
      px = (2 * HH) / 1024,
      f = new T.Vector3(this.cam.x, 0, this.cam.z),
      a = Math.round(f.dot(Lr) / px) * px,
      b = Math.round(f.dot(Lu) / px) * px;
    const sc = L.uShCam.value.set(0, 0, 0).addScaledVector(Lr, a).addScaledVector(Lu, b).addScaledVector(Lf, f.dot(Lf));
    const cam = U.uCam.value.clone();
    U.uCam.value.copy(sc);
    U.uR.value = Lr;
    U.uU.value = Lu;
    U.uF.value = Lf;
    U.uHalf.value.set(HH, HH);
    U.uSnap.value = 0;
    r.setRenderTarget(this.shRT);
    r.clear();
    r.render(this.scene, this.dummy);
    U.uCam.value.copy(cam);
    U.uR.value = CAM.r;
    U.uU.value = CAM.u;
    U.uF.value = CAM.f;
    U.uHalf.value.set(this.aw / PPU / 2, this.ah / PPU / 2);
    U.uSnap.value = 1;
    r.setRenderTarget(this.gRT);
    r.clear();
    r.render(this.scene, this.dummy);
    this.silhouettes();
    this.voteM.uniforms.tA.value = this.gRT.textures[0];
    this.voteM.uniforms.tB.value = this.gRT.textures[1];
    this.fsPass(this.voteM, this.vRT);
    const src = this.vRT;
    const ls = this.lights;
    if (ls.length > MAXL) ls.sort((p, q) => q[5] * q[3] - p[5] * p[3]);
    const nl = Math.min(MAXL, ls.length);
    for (let i = 0; i < nl; i++) {
      const l = ls[i];
      L.uLP.value[i].set(l[0], l[1], l[2], l[3]);
      L.uLC.value[i].set(l[4][0], l[4][1], l[4][2], l[5]);
    }
    L.uNL.value = nl;
    ls.length = 0;
    L.tA.value = src.textures[0];
    L.tB.value = src.textures[1];
    this.fsPass(this.lightM, this.cRT);
    r.setRenderTarget(this.cRT);
    this.ground.flush();
    this.beams.flush();
    this.parts.flush();
    r.render(this.fx, this.dummy);
    this.upU.tC.value = this.cRT.texture;
    this.upU.uP.value = this.P;
    this.fsPass(this.upM, null);
  }
  // Draw only what should show through scenery, into its own small target.
  silhouettes() {
    const r = this.r,
      hidden: T.Object3D[] = [];
    for (const m of this.scene.children)
      if (m.visible && !m.userData.through) {
        m.visible = false;
        hidden.push(m);
      }
    this.scene.overrideMaterial = this.silM;
    r.setRenderTarget(this.sRT);
    r.clear();
    r.render(this.scene, this.dummy);
    this.scene.overrideMaterial = null;
    for (const m of hidden) m.visible = true;
  }
  push(x: number, z: number, on: number) {
    U.uPush.value.set(x, z, on);
  }
  // Render a sheet of models once, through the same pipeline, and cut it into icons.
  sheet(list: SheetItem[], cell: number): Sheet {
    setView(16, 55);
    const cols = 12,
      rows = Math.ceil(list.length / cols),
      keep = this.scene,
      sav = [this.aw, this.ah, this.look] as const;
    this.scene = new T.Scene();
    this.setLook('icon');
    const bs: Batch[] = [];
    const cw = cell / PPU;
    this.art(cols * cell, rows * cell);
    const W = this.aw / PPU,
      Hh = this.ah / PPU;
    const view = { r: new T.Vector3(1, 0, 0), u: new T.Vector3(0, 1, 0), f: new T.Vector3(0, 0, -1) };
    list.forEach((it, i) => {
      const bare = Array.isArray(it),
        o = bare ? { p: it } : it,
        g = build(o.p),
        b = new Batch(g, 1, this.rigMat);
      let k = ((0.92 * cw) / 1.25) * (o.s || 1),
        ox = 0,
        oy = -(o.y || 0) * k;
      if (bare) {
        // shrink and center anything that would spill into the next icon
        const q = g.getAttribute('position').array,
          c = Math.cos(-0.32),
          n = Math.sin(-0.32),
          m = [9, -9, 9, -9],
          lim = cw - 4.5 / PPU;
        for (let j = 0; j < q.length; j += 3) {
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
      this.scene.add(b.mesh);
      bs.push(b);
      b.add(((i % cols) + 0.5) * cw - W / 2 + ox, Hh / 2 - (Math.floor(i / cols) + 0.5) * cw + oy, 0, o.r ?? -0.32, {
        s: k,
        acc: RI.steel,
        id: 2,
      });
      b.flush();
    });
    const L = this.L,
      r = this.r;
    U.uCam.value.set(0, 0, 0);
    U.uR.value = view.r;
    U.uU.value = view.u;
    U.uF.value = view.f;
    U.uHalf.value.set(W / 2, Hh / 2);
    U.uAnim.value = 0;
    r.setRenderTarget(this.gRT);
    r.clear();
    r.render(this.scene, this.dummy);
    this.voteM.uniforms.tA.value = this.gRT.textures[0];
    this.voteM.uniforms.tB.value = this.gRT.textures[1];
    this.fsPass(this.voteM, this.vRT);
    const kd = L.uLdir.value;
    L.uLdir.value = new T.Vector3(-0.5, 0.7, 0.6).normalize();
    L.uIcon.value = 1;
    L.uNL.value = 0;
    L.uLamp.value.w = 0;
    L.uGasOn.value = 0;
    L.uZone.value.w = 0;
    L.uRing.value.w = 0;
    L.uDark.value = 1;
    L.uRes.value.set(this.aw, this.ah);
    L.tA.value = this.vRT.textures[0];
    L.tB.value = this.vRT.textures[1];
    this.fsPass(this.lightM, this.cRT);
    const px = new Uint8Array(this.aw * this.ah * 4);
    r.readRenderTargetPixels(this.cRT, 0, 0, this.aw, this.ah, px);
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
    for (const b of bs) b.g.dispose();
    this.scene = keep;
    this.art(sav[0], sav[1]);
    this.look = sav[2];
    U.uR.value = CAM.r;
    U.uU.value = CAM.u;
    U.uF.value = CAM.f;
    return out;
  }
}
