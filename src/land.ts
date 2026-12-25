// Turns a stage's distance field into terrain and scatters its props.
import type { Flag, Pt, RGB, Vec3 } from './types';
import * as T from 'three';
import { N, H, noise2, rng, type GameMap } from './map';
import { RI, DRESS, PROPS, PROP_LIGHT, LM_LIGHT, build } from './models';
import { rgb } from './render';
export interface Land {
  geo: T.BufferGeometry;
  /** The biome's three ground colors, as ramp numbers. */
  g: number[];
  height(x: number, z: number): number;
}
export interface Prop extends Pt {
  k: string;
  y: number;
  s: number;
  rot: number;
  seed: number;
  /** Belongs to the stage's landmark. */
  big?: Flag;
  /** A moving piece of it. */
  part?: Flag;
}
export interface PropLight extends Pt {
  y: number;
  r: number;
  c: RGB;
  i: number;
}
/** A corner of the terrain grid. */
type Corner = [i: number, j: number];
const ss = (a: number, b: number, v: number) => {
  v = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return v * v * (3 - 2 * v);
};
export function makeLand(map: GameMap): Land {
  const D = DRESS[map.biome],
    K = 2,
    M = N * K + 1,
    n1 = noise2(map.seed + 9),
    n2 = noise2(map.seed + 21),
    h = new Float32Array(M * M),
    sd = new Float32Array(M * M);
  const S = (x: number, z: number) => {
    const fx = Math.max(0, Math.min(N - 1.001, x - 0.5)),
      fz = Math.max(0, Math.min(N - 1.001, z - 0.5)),
      i = fx | 0,
      j = fz | 0,
      u = fx - i,
      v = fz - j,
      k = j * N + i,
      s = map.sdf;
    return (s[k] * (1 - u) + s[k + 1] * u) * (1 - v) + (s[k + N] * (1 - u) + s[k + N + 1] * u) * v;
  };
  const isP = (x: number, z: number) => map.pillars.some(p => Math.hypot(p.x - x, p.z - z) < p.r + 0.9);
  for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) sd[j * M + i] = S(i / K, j / K);
  for (let j = 0; j < M; j++)
    for (let i = 0; i < M; i++) {
      const x = i / K,
        z = j / K,
        d = sd[j * M + i],
        nn = (n1(x * 0.8, z * 0.8) - 0.5) * 0.5;
      const e = d + nn * Math.min(1, Math.max(0, d) + 0.25);
      // rock between the camera and a cave floor stays low, so nothing hides behind it
      let low = 1;
      if (d > -0.4)
        for (let q = 1; q <= 9; q++) {
          const jj = j - q;
          if (jj < 0) break;
          if (sd[jj * M + i] < -0.2) {
            low = Math.min(1, 0.3 + (q / 9) * 0.7);
            break;
          }
        }
      let y = 1.75 * ss(-0.02, 0.62, e) + 0.95 * ss(1.5, 2.3, e + nn) + 0.9 * ss(3.3, 4.4, e + nn);
      if (isP(x - H, z - H)) y = Math.min(y, 0.9);
      y = Math.min(y, 0.55 + (3.2 * (low - 0.3)) / 0.7 + (low >= 1 ? 9 : 0));
      if (map.lm && map.lmDist(x - H, z - H) < 0.7) y = Math.min(y, 0.12);
      y += d < 0 ? (n2(x * 0.35, z * 0.35) - 0.5) * 0.16 : (n2(x * 1.1, z * 1.1) - 0.5) * 0.34 * Math.min(1, d);
      h[j * M + i] = y;
    }
  const pos: number[] = [],
    nor: number[] = [],
    mat: number[] = [];
  const v = (i: number, j: number): Vec3 => [i / K - H, h[j * M + i], j / K - H];
  const g = D.g.map(k => RI[k]),
    r = D.r.map(k => RI[k]);
  const N3 = (i: number, j: number): Vec3 => {
    const a = h[j * M + Math.max(0, i - 1)],
      b = h[j * M + Math.min(M - 1, i + 1)],
      c = h[Math.max(0, j - 1) * M + i],
      d = h[Math.min(M - 1, j + 1) * M + i],
      x = a - b,
      z = c - d,
      l = Math.hypot(x, (1 * 2) / K, z);
    return [x / l, 2 / K / l, z / l];
  };
  // Corners are given where the ground may be shaded smooth.
  const tri = (a: Vec3, b: Vec3, c: Vec3, ia?: Corner, ib?: Corner, ic?: Corner) => {
    const ux = b[0] - a[0],
      uy = b[1] - a[1],
      uz = b[2] - a[2],
      wx = c[0] - a[0],
      wy = c[1] - a[1],
      wz = c[2] - a[2];
    let nx = uy * wz - uz * wy,
      ny = uz * wx - ux * wz,
      nz = ux * wy - uy * wx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    const cx = (a[0] + b[0] + c[0]) / 3,
      cz = (a[2] + b[2] + c[2]) / 3,
      cy = (a[1] + b[1] + c[1]) / 3;
    const d = S(cx + H, cz + H);
    let R: number,
      k = 0,
      smooth = false;
    if (d < 0.05 && ny > 0.8) {
      R = g[0];
      k = 0;
      smooth = !!ia;
    } else {
      const top = ny > 0.7 && cy > 0.5;
      R = top && n1(cx * 0.22 + 9, cz * 0.22) > 0.5 ? r[1] : r[0];
      k = 2;
      smooth = top && !!ia;
    }
    const corners: [Vec3, Corner | undefined][] = [
      [a, ia],
      [b, ib],
      [c, ic],
    ];
    corners.forEach(([p, i]) => {
      pos.push(...p);
      if (smooth && i) nor.push(...N3(...i));
      else nor.push(nx, ny, nz);
      mat.push(R, k);
    });
  };
  for (let j = 0; j < M - 1; j++)
    for (let i = 0; i < M - 1; i++) {
      if (sd[j * M + i] > 9) {
        if (i % 4 || j % 4) continue;
        const e = Math.min(4, M - 1 - i),
          f = Math.min(4, M - 1 - j);
        const a = v(i, j),
          b = v(i, j + f),
          c = v(i + e, j + f),
          d = v(i + e, j);
        tri(a, b, c);
        tri(a, c, d);
        continue;
      }
      const a = v(i, j),
        b = v(i, j + 1),
        c = v(i + 1, j + 1),
        d = v(i + 1, j);
      if ((i + j) & 1) {
        tri(a, b, c, [i, j], [i, j + 1], [i + 1, j + 1]);
        tri(a, c, d, [i, j], [i + 1, j + 1], [i + 1, j]);
      } else {
        tri(a, b, d, [i, j], [i, j + 1], [i + 1, j]);
        tri(b, c, d, [i, j + 1], [i + 1, j + 1], [i + 1, j]);
      }
    }
  const o = new T.BufferGeometry();
  o.setAttribute('position', new T.BufferAttribute(new Float32Array(pos), 3));
  o.setAttribute('normal', new T.BufferAttribute(new Float32Array(nor), 3));
  o.setAttribute('aMat', new T.BufferAttribute(new Float32Array(mat), 2));
  return {
    geo: o,
    g,
    height: (x: number, z: number) =>
      h[
        Math.max(0, Math.min(M - 1, Math.round((z + H) * K))) * M +
          Math.max(0, Math.min(M - 1, Math.round((x + H) * K)))
      ],
  };
}
const cache: Record<string, T.BufferGeometry> = {};
export const propGeo = (k: string) => cache[k] || (cache[k] = build(PROPS[k]()));
export function scatter(map: GameMap, land: Land, avoid: Pt[]) {
  const D = DRESS[map.biome],
    R = rng(map.seed + 5),
    out: Prop[] = [],
    lights: PropLight[] = [];
  const tot = D.small.reduce((a, b) => a + b[1], 0),
    n1 = noise2(map.seed + 31);
  const put = (k: string, x: number, z: number, s: number, rot: number, y?: number) => {
    out.push({ k, x, y: y ?? Math.max(-0.05, land.height(x, z) - 0.05), z, s, rot, seed: R() });
    const l = PROP_LIGHT[k];
    if (l) lights.push({ x, y: (y || 0) + 1.1 * s + (k === 'chimney' ? 1.8 : 0), z, r: l[1], c: rgb(l[0]), i: l[2] });
  };
  for (const p of map.pillars) {
    if (!map.blocked(p.x, p.z)) continue;
    put(R.pick(D.big), p.x, p.z, Math.min(1.25, 0.5 + p.r * 0.42), R() * 6.28, 0.1);
  }
  const L = map.lm;
  if (L) {
    out.push({ k: L.k, x: L.x, y: 0, z: L.z, s: L.s, rot: 0, seed: 0, big: 1 });
    if (L.k === 'lm_eye')
      for (const k of ['lm_lids', 'lm_iris'])
        out.push({ k, x: L.x, y: 0, z: L.z, s: L.s, rot: 0, seed: 0, big: 1, part: 1 });
    for (const [x, y, z, r, col, i] of LM_LIGHT[L.k])
      lights.push({ x: L.x + x * L.s, y: y * L.s, z: L.z + z * L.s, r: r * L.s, c: rgb(col), i });
  }
  let c = 0,
    g = 0;
  while (c < D.n && g++ < 6000) {
    const x = R.range(-H + 3, H - 3),
      z = R.range(-H + 3, H - 3),
      d = map.sdf[map.idx(x, z)];
    if (d > 1.6 || map.lmDist(x, z) < 0.9) continue;
    const edge = d > -2.2;
    if (!edge && R() > 0.13) continue;
    if (n1(x * 0.2, z * 0.2) < 0.34) continue;
    if (d > -0.35 && d < 0.4) continue;
    if (avoid.some(a => Math.hypot(a.x - x, a.z - z) < 2.2)) continue;
    let r = R() * tot,
      k = D.small[0][0];
    for (const s of D.small)
      if ((r -= s[1]) <= 0) {
        k = s[0];
        break;
      }
    if (k === 'kelp' && !edge) continue;
    const cl = R() < 0.4 ? 3 : 1;
    for (let i = 0; i < cl; i++) {
      const xx = x + (i ? R.range(-1.1, 1.1) : 0),
        zz = z + (i ? R.range(-1.1, 1.1) : 0);
      if (map.sdf[map.idx(xx, zz)] > 1.8) continue;
      put(k, xx, zz, R.range(0.7, 1.2), R() * 6.28);
      c++;
    }
  }
  return { props: out, lights };
}
