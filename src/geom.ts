/*! @license Shape generators adapted from three.js r188, Copyright 2010-2026 Three.js Authors, SPDX-License-Identifier: MIT */
// Primitive shapes, as plain triangle lists. The generators and the math follow three.js to the last bit, so every model
// looks as it did when three.js built it.
import type { Vec3 } from './types';

type V3 = Readonly<Vec3>;
/** Three corners to a triangle, nothing shared. No normals until they are asked for. */
export interface Geo {
  pos: Float32Array;
  nor?: Float32Array;
}
const { sin, cos, sqrt, PI } = Math;
export const unit = (x: number, y: number, z: number): Vec3 => {
  const k = 1 / (sqrt(x * x + y * y + z * z) || 1);
  return [x * k, y * k, z * k];
};
export const cross = (a: V3, b: V3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const soup = (pos: ArrayLike<number>, nor?: ArrayLike<number>): Geo => ({
  pos: new Float32Array(pos),
  nor: nor && new Float32Array(nor),
});
// Give each triangle its own corners.
const spread = (v: number[], n: number[], ix: number[]): Geo => {
  const pos = new Float32Array(ix.length * 3),
    nor = new Float32Array(ix.length * 3);
  ix.forEach((k, i) => {
    for (let q = 0; q < 3; q++) {
      pos[i * 3 + q] = v[k * 3 + q];
      nor[i * 3 + q] = n[k * 3 + q];
    }
  });
  return { pos, nor };
};
/** One normal to a face. */
export function facet(p: Float32Array) {
  const o = new Float32Array(p.length),
    f = Math.fround;
  for (let i = 0; i < p.length; i += 9) {
    const c = cross(
        [p[i + 6] - p[i + 3], p[i + 7] - p[i + 4], p[i + 8] - p[i + 5]],
        [p[i] - p[i + 3], p[i + 1] - p[i + 4], p[i + 2] - p[i + 5]],
      ),
      n = unit(f(c[0]), f(c[1]), f(c[2]));
    for (let q = 0; q < 9; q++) o[i + q] = n[q % 3];
  }
  return o;
}
/** A place, a turn (Euler angles, x first) and a size, for points and for normals. */
export function placing(t: V3, r: V3, s: V3) {
  const c1 = cos(r[0] / 2),
    c2 = cos(r[1] / 2),
    c3 = cos(r[2] / 2),
    s1 = sin(r[0] / 2),
    s2 = sin(r[1] / 2),
    s3 = sin(r[2] / 2),
    x = s1 * c2 * c3 + c1 * s2 * s3,
    y = c1 * s2 * c3 - s1 * c2 * s3,
    z = c1 * c2 * s3 + s1 * s2 * c3,
    w = c1 * c2 * c3 - s1 * s2 * s3,
    x2 = x + x,
    y2 = y + y,
    z2 = z + z,
    xx = x * x2,
    xy = x * y2,
    xz = x * z2,
    yy = y * y2,
    yz = y * z2,
    zz = z * z2,
    wx = w * x2,
    wy = w * y2,
    wz = w * z2,
    a = (1 - (yy + zz)) * s[0],
    b = (xy + wz) * s[0],
    c = (xz - wy) * s[0],
    d = (xy - wz) * s[1],
    e = (1 - (xx + zz)) * s[1],
    f = (yz + wx) * s[1],
    g = (xz + wy) * s[2],
    h = (yz - wx) * s[2],
    i = (1 - (xx + yy)) * s[2],
    // inverse transpose, for normals
    t1 = i * e - f * h,
    t2 = f * g - i * d,
    t3 = h * d - e * g,
    det = a * t1 + b * t2 + c * t3,
    q = det === 0 ? 0 : 1 / det,
    n = [
      t1 * q,
      (c * h - i * b) * q,
      (f * b - c * e) * q,
      t2 * q,
      (i * a - c * g) * q,
      (c * d - f * a) * q,
      t3 * q,
      (b * g - h * a) * q,
      (e * a - b * d) * q,
    ];
  return {
    point: (x: number, y: number, z: number): Vec3 => [
      a * x + d * y + g * z + t[0],
      b * x + e * y + h * z + t[1],
      c * x + f * y + i * z + t[2],
    ],
    normal: (x: number, y: number, z: number) =>
      unit(n[0] * x + n[1] * y + n[2] * z, n[3] * x + n[4] * y + n[5] * z, n[6] * x + n[7] * y + n[8] * z),
  };
}

export function box(w: number, h: number, d: number) {
  const v: number[] = [],
    n: number[] = [],
    ix: number[] = [];
  const side = (u: number, q: number, k: number, du: number, dq: number, W: number, H: number, D: number) => {
    const b = v.length / 3;
    for (const y of [-H / 2, H - H / 2])
      for (const x of [-W / 2, W - W / 2]) {
        const p = [0, 0, 0],
          m = [0, 0, 0];
        p[u] = x * du;
        p[q] = y * dq;
        p[k] = D / 2;
        m[k] = D > 0 ? 1 : -1;
        v.push(...p);
        n.push(...m);
      }
    ix.push(b, b + 2, b + 1, b + 2, b + 3, b + 1);
  };
  side(2, 1, 0, -1, -1, d, h, w);
  side(2, 1, 0, 1, -1, d, h, -w);
  side(0, 2, 1, 1, 1, w, d, h);
  side(0, 2, 1, 1, -1, w, d, -h);
  side(0, 1, 2, 1, -1, w, h, d);
  side(0, 1, 2, -1, -1, w, h, -d);
  return spread(v, n, ix);
}
/** A sphere, or the part of one above an angle from its top. */
export function sphere(r: number, W: number, H: number, round = PI * 2, down = PI) {
  const v: number[] = [],
    n: number[] = [],
    ix: number[] = [],
    end = Math.min(down, PI);
  for (let j = 0; j <= H; j++) {
    const y = r * cos((j / H) * down),
      q = sqrt(r * r - y * y);
    for (let i = 0; i <= W; i++) {
      const a = (i / W) * round,
        p: Vec3 = [-q * cos(a), y, q * sin(a)];
      v.push(...p);
      n.push(...unit(...p));
    }
  }
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const b = j * (W + 1) + i,
        a = b + 1,
        c = b + W + 1,
        d = c + 1;
      if (j) ix.push(a, b, d);
      if (j !== H - 1 || end < PI) ix.push(b, c, d);
    }
  return spread(v, n, ix);
}
export function cylinder(top: number, bottom: number, h: number, S: number) {
  const v: number[] = [],
    n: number[] = [],
    ix: number[] = [],
    half = h / 2,
    slope = (bottom - top) / h;
  for (let j = 0; j < 2; j++) {
    const r = j * (bottom - top) + top;
    for (let i = 0; i <= S; i++) {
      const a = (i / S) * PI * 2,
        s = sin(a),
        c = cos(a);
      v.push(r * s, -j * h + half, r * c);
      n.push(...unit(s, slope, c));
    }
  }
  for (let a = 0; a < S; a++) {
    const b = a + S + 1;
    if (top > 0) ix.push(a, b, a + 1);
    if (bottom > 0) ix.push(b, b + 1, a + 1);
  }
  for (const [r, s] of [
    [top, 1],
    [bottom, -1],
  ]) {
    if (r <= 0) continue;
    const m = v.length / 3;
    v.push(0, half * s, 0);
    n.push(0, s, 0);
    for (let i = 0; i <= S; i++) {
      const a = (i / S) * PI * 2;
      v.push(r * sin(a), half * s, r * cos(a));
      n.push(0, s, 0);
    }
    for (let i = m + 1; i <= m + S; i++) s > 0 ? ix.push(i, i + 1, m) : ix.push(i + 1, i, m);
  }
  return spread(v, n, ix);
}
export function capsule(r: number, h: number, C: number, S: number) {
  const v: number[] = [],
    n: number[] = [],
    ix: number[] = [],
    half = h / 2,
    rows = C * 2 + 1;
  for (let j = 0; j <= rows; j++) {
    const low = j <= C,
      a = ((low ? j / C : (j - C - 1) / C) * PI) / 2,
      y = low ? -half - r * cos(a) : half + r * sin(a),
      q = low ? r * sin(a) : r * cos(a),
      m = low ? -r * cos(a) : r * sin(a);
    // the two rings the straight part runs between
    const ring = j === C + 1;
    for (let i = 0; i <= S; i++) {
      const b = (i / S) * PI * 2,
        R = ring ? r : q;
      v.push(-R * cos(b), ring ? -half + h : y, R * sin(b));
      n.push(...unit(-R * cos(b), ring ? 0 : m, R * sin(b)));
      if (j && i < S) {
        const e = j * (S + 1) + i,
          d = e - S - 1;
        ix.push(d, d + 1, e, d + 1, e + 1, e);
      }
    }
  }
  return spread(v, n, ix);
}
export function torus(R: number, r: number, A: number, S: number, arc: number) {
  const v: number[] = [],
    n: number[] = [],
    ix: number[] = [];
  for (let j = 0; j <= A; j++) {
    const a = (j / A) * (PI * 2);
    for (let i = 0; i <= S; i++) {
      const u = (i / S) * arc,
        x = (R + r * cos(a)) * cos(u),
        y = (R + r * cos(a)) * sin(u),
        z = r * sin(a);
      v.push(x, y, z);
      n.push(...unit(x - R * cos(u), y - R * sin(u), z));
      if (j && i) {
        const d = (S + 1) * j + i,
          c = d - S - 1;
        ix.push(d - 1, c - 1, d, c - 1, c, d);
      }
    }
  }
  return spread(v, n, ix);
}
// A solid with every face cut into (D + 1)² and pushed out to the radius.
function solid(V: V3[], F: number[], r: number, D: number): Geo {
  const v: number[] = [],
    C = D + 1,
    lerp = (a: V3, b: V3, t: number): Vec3 => [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
      a[2] + (b[2] - a[2]) * t,
    ],
    put = (p: V3) => v.push(...unit(...(p as Vec3)).map(q => q * r));
  for (let f = 0; f < F.length; f += 3) {
    const [a, b, c] = [V[F[f]], V[F[f + 1]], V[F[f + 2]]],
      g = Array.from({ length: C + 1 }, (_, i) => {
        const p = lerp(a, c, i / C),
          q = lerp(b, c, i / C);
        return Array.from({ length: C - i + 1 }, (_, j) => (i === C ? p : lerp(p, q, j / (C - i))));
      });
    for (let i = 0; i < C; i++)
      for (let j = 0; j < 2 * (C - i) - 1; j++) {
        const k = j >> 1;
        put(g[i][k + 1]);
        put(g[i + 1][j % 2 ? k + 1 : k]);
        put(j % 2 ? g[i + 1][k] : g[i][k]);
      }
  }
  const pos = new Float32Array(v);
  if (!D) return { pos, nor: facet(pos) };
  const nor = new Float32Array(v.length);
  for (let i = 0; i < v.length; i += 3) nor.set(unit(pos[i], pos[i + 1], pos[i + 2]), i);
  return { pos, nor };
}
const Q = (1 + sqrt(5)) / 2;
export const ico = (r: number, d = 0) =>
  solid(
    [
      [-1, Q, 0],
      [1, Q, 0],
      [-1, -Q, 0],
      [1, -Q, 0],
      [0, -1, Q],
      [0, 1, Q],
      [0, -1, -Q],
      [0, 1, -Q],
      [Q, 0, -1],
      [Q, 0, 1],
      [-Q, 0, -1],
      [-Q, 0, 1],
    ],
    // prettier-ignore
    [0,11,5,0,5,1,0,1,7,0,7,10,0,10,11,1,5,9,5,11,4,11,10,2,10,7,6,7,1,8,3,9,4,3,4,2,3,2,6,3,6,8,3,8,9,4,9,5,2,4,11,6,2,10,8,6,7,9,8,1],
    r,
    d,
  );
export const oct = (r: number) =>
  solid(
    [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
    ],
    // prettier-ignore
    [0,2,4,0,4,3,0,3,5,0,5,2,1,2,5,1,5,3,1,3,4,1,4,2],
    r,
    0,
  );

/** Finished corners, and which three make each triangle. */
export interface Shape {
  geo: Float32Array;
  index: Uint16Array | Uint32Array;
}
/** Find corners that are the same in every number, so each is stored and shaded once. Uses up the array it is given. */
export function weld(geo: Float32Array, size: number): Shape {
  const bits = new Uint32Array(geo.buffer, geo.byteOffset, geo.length),
    n = geo.length / size,
    index = new Uint32Array(n),
    // slot to corner + 1, never more than half full
    slots = new Uint32Array(2 << (32 - Math.clz32(n))),
    mask = slots.length - 1;
  let m = 0;
  for (let i = 0; i < n; i++) {
    const at = i * size;
    let h = 0;
    for (let q = 0; q < size; q++) h = Math.imul(h ^ bits[at + q], 0x9e3779b1) ^ (h >>> 15);
    for (h ^= h >>> 16; ; h++) {
      const k = slots[(h &= mask)] - 1;
      if (k < 0) {
        bits.copyWithin(m * size, at, at + size);
        slots[h] = m + 1;
        index[i] = m++;
        break;
      }
      let q = 0;
      while (q < size && bits[k * size + q] === bits[at + q]) q++;
      if (q === size) {
        index[i] = k;
        break;
      }
    }
  }
  return { geo: geo.slice(0, m * size), index: m < 65536 ? new Uint16Array(index) : index };
}
