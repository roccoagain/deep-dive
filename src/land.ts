// Turns a stage's distance field into terrain and scatters its props.
import type { Flag, Pt, RGB, Vec3 } from './types';
import { N, H, noise2, rng, type GameMap } from './map';
import { RI, DRESS, PROPS, PROP_LIGHT, LM_LIGHT, build } from './models';
import type { Shape } from './geom';
/** A square of ground: where its corners start, how many it has, and the box around it. */
export interface Tile {
  from: number;
  n: number;
  mid: Vec3;
  half: Vec3;
}
export interface Land {
  /** Position, normal, then ramp and kind, for each corner. */
  geo: Shape;
  /** Row by row, so neighbors that are both in view go in one draw. */
  tiles: Tile[];
  /** The biome's three ground colors, as ramp numbers. */
  g: Vec3;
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
/** Scenery has no color of its own to give off. */
const WHITE: RGB = [1, 1, 1];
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
      if (y > 0.9 && isP(x - H, z - H)) y = 0.9;
      y = Math.min(y, 0.55 + (3.2 * (low - 0.3)) / 0.7 + (low >= 1 ? 9 : 0));
      // the landmark's own model stands here, except where rock fills a gap in it
      if (y > 0.12 && map.lm && !map.filled[map.idx(x - H, z - H)] && map.lmDist(x - H, z - H) < 0.7) y = 0.12;
      y += d < 0 ? (n2(x * 0.35, z * 0.35) - 0.5) * 0.16 : (n2(x * 1.1, z * 1.1) - 0.5) * 0.34 * Math.min(1, d);
      h[j * M + i] = y;
    }
  const g = D.g.map(k => RI[k]) as Vec3,
    r = D.r.map(k => RI[k]);
  // Corners as the shader takes them, and three of them to a triangle.
  let geo = new Float32Array(1 << 19),
    size = 0;
  const index: number[] = [];
  const corner = (x: number, y: number, z: number, nx: number, ny: number, nz: number, R: number, k: number) => {
    if (size + 8 > geo.length) {
      const old = geo;
      geo = new Float32Array(old.length * 2);
      geo.set(old);
    }
    geo[size] = x;
    geo[size + 1] = y;
    geo[size + 2] = z;
    geo[size + 3] = nx;
    geo[size + 4] = ny;
    geo[size + 5] = nz;
    geo[size + 6] = R;
    geo[size + 7] = k;
    size += 8;
    return size / 8 - 1;
  };
  // Where the ground is shaded smooth, triangles share a grid point's corner: one for the floor and one for each rock color.
  const shared = [0, 1, 2].map(() => new Int32Array(M * M).fill(-1));
  const soft = (p: number, way: number, R: number, k: number) => {
    const had = shared[way][p];
    if (had >= 0) return had;
    const i = p % M,
      j = (p - i) / M,
      x = h[j * M + Math.max(0, i - 1)] - h[j * M + Math.min(M - 1, i + 1)],
      z = h[Math.max(0, j - 1) * M + i] - h[Math.min(M - 1, j + 1) * M + i],
      l = Math.hypot(x, 2 / K, z);
    return (shared[way][p] = corner(i / K - H, h[p], j / K - H, x / l, 2 / K / l, z / l, R, k));
  };
  // A triangle between three grid points. Far from open water it is never smooth.
  const tri = (a: number, b: number, c: number, far = false) => {
    const ai = a % M,
      bi = b % M,
      ci = c % M,
      ax = ai / K - H,
      ay = h[a],
      az = (a - ai) / M / K - H,
      bx = bi / K - H,
      by = h[b],
      bz = (b - bi) / M / K - H,
      dx = ci / K - H,
      dy = h[c],
      dz = (c - ci) / M / K - H,
      ux = bx - ax,
      uy = by - ay,
      uz = bz - az,
      wx = dx - ax,
      wy = dy - ay,
      wz = dz - az;
    let nx = uy * wz - uz * wy,
      ny = uz * wx - ux * wz,
      nz = ux * wy - uy * wx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    const cx = (ax + bx + dx) / 3,
      cz = (az + bz + dz) / 3,
      cy = (ay + by + dy) / 3,
      floor = ny > 0.8 && S(cx + H, cz + H) < 0.05,
      top = ny > 0.7 && cy > 0.5,
      way = floor ? 0 : top && n1(cx * 0.22 + 9, cz * 0.22) > 0.5 ? 2 : 1,
      R = way ? r[way - 1] : g[0],
      k = way ? 2 : 0;
    if ((floor || top) && !far) index.push(soft(a, way, R, k), soft(b, way, R, k), soft(c, way, R, k));
    else
      index.push(
        corner(ax, ay, az, nx, ny, nz, R, k),
        corner(bx, by, bz, nx, ny, nz, R, k),
        corner(dx, dy, dz, nx, ny, nz, R, k),
      );
  };
  const cell = (i: number, j: number) => {
    const a = j * M + i;
    if (sd[a] > 9) {
      if (i % 4 || j % 4) return;
      const e = Math.min(4, M - 1 - i),
        f = Math.min(4, M - 1 - j) * M;
      tri(a, a + f, a + f + e, true);
      tri(a, a + f + e, a + e, true);
      return;
    }
    const b = a + M,
      c = b + 1,
      d = a + 1;
    if ((i + j) & 1) {
      tri(a, b, c);
      tri(a, c, d);
    } else {
      tri(a, b, d);
      tri(b, c, d);
    }
  };
  const tiles: Tile[] = [],
    E = 20;
  for (let J = 0; J < M - 1; J += E)
    for (let I = 0; I < M - 1; I += E) {
      const from = index.length;
      for (let j = J; j < J + E; j++) for (let i = I; i < I + E; i++) cell(i, j);
      let lo = Infinity,
        hi = -Infinity;
      for (let k = from; k < index.length; k++) {
        const y = geo[index[k] * 8 + 1];
        lo = Math.min(lo, y);
        hi = Math.max(hi, y);
      }
      tiles.push({
        from,
        n: index.length - from,
        mid: [(I + E / 2) / K - H, (lo + hi) / 2, (J + E / 2) / K - H],
        half: [E / 2 / K, (hi - lo) / 2, E / 2 / K],
      });
    }
  return {
    geo: { geo: geo.slice(0, size), index: new Uint32Array(index) },
    tiles,
    g,
    height: (x: number, z: number) =>
      h[
        Math.max(0, Math.min(M - 1, Math.round((z + H) * K))) * M +
          Math.max(0, Math.min(M - 1, Math.round((x + H) * K)))
      ],
  };
}
/** Props with a front. They never turn it far from the camera. */
const FRONT = new Set(['lancet', 'grave', 'railing']);
const cache: Record<string, Shape> = {};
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
    if (l) lights.push({ x, y: (y || 0) + 1.1 * s + (k === 'chimney' ? 1.8 : 0), z, r: l[0], c: WHITE, i: l[1] });
  };
  for (const p of map.pillars) {
    if (!map.blocked(p.x, p.z)) continue;
    const k = R.pick(D.big);
    put(k, p.x, p.z, Math.min(1.25, 0.5 + p.r * 0.42), k === 'steeple' ? (R() - 0.5) * 0.9 : R() * 6.28, 0.1);
  }
  const L = map.lm;
  if (L) {
    out.push({ k: L.k, x: L.x, y: 0, z: L.z, s: L.s, rot: 0, seed: 0, big: 1 });
    if (L.k === 'lm_eye')
      for (const k of ['lm_lids', 'lm_iris'])
        out.push({ k, x: L.x, y: 0, z: L.z, s: L.s, rot: 0, seed: 0, big: 1, part: 1 });
    for (const [x, y, z, r, i] of LM_LIGHT[L.k])
      lights.push({ x: L.x + x * L.s, y: y * L.s, z: L.z + z * L.s, r: r * L.s, c: WHITE, i });
  }
  // the landmark is the first of them
  for (const v of map.vents.slice(1)) out.push({ k: 'fissure', x: v.x, y: 0, z: v.z, s: 1, rot: 0, seed: 0 });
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
      const s = R.range(0.7, 1.2),
        a = R();
      put(k, xx, zz, s, FRONT.has(k) ? (a - 0.5) * 1.3 : a * 6.28);
      c++;
    }
  }
  return { props: out, lights };
}
