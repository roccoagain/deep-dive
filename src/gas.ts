// A small fluid simulation for poison: two gases (0 = yours, 1 = hostile) carried by one velocity field, blocked by walls.
import { N, H, type GameMap } from './map';
export const G = N * 2;
/** 0 is yours, 1 is hostile. */
type Channel = 0 | 1;
export type Bounds = [i0: number, i1: number, j0: number, j1: number];
export class Gas {
  map: GameMap;
  /** Density now, and one step ago for smooth drawing. */
  d: [Float32Array, Float32Array];
  p: [Float32Array, Float32Array];
  t: Float32Array;
  vx: Float32Array;
  vz: Float32Array;
  wall: Uint8Array;
  acc: number;
  frac: number;
  total: number;
  version: number;
  /** Cells written since the picture was last drawn; null when there are none. Whoever draws it sets this back. */
  fresh: Bounds | null = null;
  /** Cells that may hold gas; null when there is none. */
  b: Bounds | null;
  life: [number, number];
  spread: [number, number];
  constructor(map: GameMap) {
    this.map = map;
    const n = G * G;
    this.d = [new Float32Array(n), new Float32Array(n)];
    this.p = [new Float32Array(n), new Float32Array(n)];
    this.t = new Float32Array(n);
    this.vx = new Float32Array(n);
    this.vz = new Float32Array(n);
    this.wall = new Uint8Array(n);
    this.rewall();
    this.acc = 0;
    this.frac = 0;
    this.total = 0;
    this.version = 0;
    this.b = null;
    this.life = [4.2, 4.2];
    this.spread = [0.085, 0.11];
  }
  rewall() {
    for (let j = 0; j < G; j++)
      for (let i = 0; i < G; i++) this.wall[j * G + i] = this.map.solid[(j >> 1) * N + (i >> 1)];
  }
  _box(x: number, z: number, r: number, fn: (k: number, w: number, dx: number, dz: number) => void) {
    const i0 = Math.max(1, Math.floor((x - r + H) * 2)),
      i1 = Math.min(G - 2, Math.ceil((x + r + H) * 2)),
      j0 = Math.max(1, Math.floor((z - r + H) * 2)),
      j1 = Math.min(G - 2, Math.ceil((z + r + H) * 2));
    const b = this.b || (this.b = [i0, i1, j0, j1]);
    b[0] = Math.min(b[0], i0);
    b[1] = Math.max(b[1], i1);
    b[2] = Math.min(b[2], j0);
    b[3] = Math.max(b[3], j1);
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const k = j * G + i;
        if (this.wall[k]) continue;
        const dx = (i + 0.5) / 2 - H - x,
          dz = (j + 0.5) / 2 - H - z,
          q = Math.hypot(dx, dz) / r;
        if (q < 1) fn(k, 1 - q * q, dx, dz);
      }
  }
  add(ch: Channel, x: number, z: number, r: number, amt: number) {
    const d = this.d[ch];
    this._box(x, z, r, (k, w) => {
      d[k] = Math.min(ch ? 2.2 : 1.6, d[k] + amt * w);
    });
  }
  push(x: number, z: number, r: number, px: number, pz: number) {
    this._box(x, z, r, (k, w) => {
      this.vx[k] += px * w;
      this.vz[k] += pz * w;
    });
  }
  burst(x: number, z: number, r: number, s: number) {
    this._box(x, z, r, (k, w, dx, dz) => {
      const l = Math.hypot(dx, dz) || 1;
      this.vx[k] += (dx / l) * s * w;
      this.vz[k] += (dz / l) * s * w;
    });
  }
  swirl(x: number, z: number, r: number, s: number, inw: number) {
    this._box(x, z, r, (k, w, dx, dz) => {
      const l = Math.hypot(dx, dz) || 1;
      this.vx[k] += ((-dz * s - dx * inw) / l) * w;
      this.vz[k] += ((dx * s - dz * inw) / l) * w;
    });
  }
  at(ch: Channel, x: number, z: number) {
    const i = Math.floor((x + H) * 2),
      j = Math.floor((z + H) * 2);
    return i < 0 || j < 0 || i >= G || j >= G ? 0 : this.d[ch][j * G + i];
  }
  clear(ch: Channel) {
    this.d[ch].fill(0);
  }
  step(dt: number) {
    this.acc += dt;
    const T = 1 / 20;
    if (this.acc < T) {
      this.frac = this.acc / T;
      return;
    }
    this.acc = Math.min(this.acc - T, T);
    this.frac = this.acc / T;
    for (const c of [0, 1] as const) this.p[c].set(this.d[c]);
    this.version++;
    if (!this.b) {
      this.total = 0;
      return;
    }
    let [i0, i1, j0, j1] = this.b;
    i0 = Math.max(1, i0 - 3);
    i1 = Math.min(G - 2, i1 + 3);
    j0 = Math.max(1, j0 - 3);
    j1 = Math.min(G - 2, j1 + 3);
    const f = this.fresh;
    this.fresh = f ? [Math.min(f[0], i0), Math.max(f[1], i1), Math.min(f[2], j0), Math.max(f[3], j1)] : [i0, i1, j0, j1];
    const { vx, vz, wall, t } = this,
      damp = Math.exp(-2.1 * T),
      decs = this.life.map(l => Math.exp(-T / l));
    let sum = 0,
      a0 = G,
      a1 = 0,
      b0 = G,
      b1 = 0;
    for (const c of [0, 1] as const) {
      const d = this.d[c],
        s = this.p[c],
        dec = decs[c],
        sp = this.spread[c],
        cut = c ? 0.0022 : 0.0034;
      let any = false;
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const k = j * G + i;
          if (wall[k]) {
            t[k] = 0;
            continue;
          }
          // carry gas along the current
          let v = s[k];
          const ux = vx[k],
            uz = vz[k];
          if (ux * ux + uz * uz > 0.02) {
            const x = Math.max(1, Math.min(G - 2.01, i - ux * T * 2)),
              z = Math.max(1, Math.min(G - 2.01, j - uz * T * 2)),
              xi = x | 0,
              zi = z | 0,
              fx = x - xi,
              fz = z - zi,
              q = zi * G + xi;
            v = (s[q] * (1 - fx) + s[q + 1] * fx) * (1 - fz) + (s[q + G] * (1 - fx) + s[q + G + 1] * fx) * fz;
          }
          t[k] = v;
        }
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const k = j * G + i;
          if (wall[k]) {
            d[k] = 0;
            continue;
          }
          const v = t[k];
          const e = wall[k + 1] ? v : t[k + 1],
            w = wall[k - 1] ? v : t[k - 1],
            n = wall[k - G] ? v : t[k - G],
            o = wall[k + G] ? v : t[k + G];
          let r = (v + (e + w + n + o - 4 * v) * sp) * dec - cut;
          if (r < 0.004) r = 0;
          d[k] = r;
          if (r > 0) {
            sum += r;
            any = true;
            if (i < a0) a0 = i;
            if (i > a1) a1 = i;
            if (j < b0) b0 = j;
            if (j > b1) b1 = j;
          }
        }
    }
    // Pressure: dense gas pushes outward, then the current slows and smooths.
    const d0 = this.d[0],
      d1 = this.d[1];
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const k = j * G + i;
        if (wall[k]) {
          vx[k] = vz[k] = 0;
          continue;
        }
        const m = d0[k] + d1[k],
          gx = (wall[k + 1] ? m : d0[k + 1] + d1[k + 1]) - (wall[k - 1] ? m : d0[k - 1] + d1[k - 1]),
          gz = (wall[k + G] ? m : d0[k + G] + d1[k + G]) - (wall[k - G] ? m : d0[k - G] + d1[k - G]);
        let x = (vx[k] * 0.8 + (vx[k + 1] + vx[k - 1] + vx[k + G] + vx[k - G]) * 0.05 - gx * 0.7) * damp,
          z = (vz[k] * 0.8 + (vz[k + 1] + vz[k - 1] + vz[k + G] + vz[k - G]) * 0.05 - gz * 0.7) * damp;
        if ((wall[k + 1] && x > 0) || (wall[k - 1] && x < 0)) x = 0;
        if ((wall[k + G] && z > 0) || (wall[k - G] && z < 0)) z = 0;
        vx[k] = x;
        vz[k] = z;
      }
    this.total = sum;
    this.b = sum > 0 ? [a0, a1, b0, b1] : null;
    if (!this.b) {
      vx.fill(0);
      vz.fill(0);
    }
  }
}
