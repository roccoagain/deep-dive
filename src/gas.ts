// A small fluid simulation for poison: two gases (0 = yours, 1 = hostile) carried by one velocity field, blocked by walls.
import { N, H, type GameMap } from './map';
export const G = N * 2;
/** 0 is yours, 1 is hostile. */
type Channel = 0 | 1;
export type Bounds = [i0: number, i1: number, j0: number, j1: number];
const T = 1 / 20;
/** The smallest box around both. */
const join = (a: Bounds | null, b: Bounds): Bounds =>
  a ? [Math.min(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.max(a[3], b[3])] : [...b];
export class Gas {
  map: GameMap;
  /** Density now, and one step ago for smooth drawing. */
  d: [Float32Array, Float32Array];
  p: [Float32Array, Float32Array];
  t: Float32Array;
  vx: Float32Array;
  vz: Float32Array;
  /** Bit 1 where there is rock, then a bit for rock to the right, left, up and down. 0 is open water all round. */
  wall: Uint8Array;
  acc: number;
  frac: number;
  total: number;
  version: number;
  /** Cells written since the picture was last drawn; null when there are none. Whoever draws it sets this back. */
  fresh: Bounds | null = null;
  /** Cells that may hold gas; null when there is none. */
  b: Bounds | null;
  /** Where the density now may differ from the last step's, and where anything may be moving. */
  private stale: Bounds | null = null;
  private moving: Bounds | null = null;
  /** Whether there may be any of each gas, and between which cells of each row. */
  private some: [boolean, boolean] = [false, false];
  /** And in the last step's. */
  private had: [boolean, boolean] = [false, false];
  private from: [Int16Array, Int16Array] = [new Int16Array(G).fill(G), new Int16Array(G).fill(G)];
  private to: [Int16Array, Int16Array] = [new Int16Array(G).fill(-1), new Int16Array(G).fill(-1)];
  // the same for t, while a step is worked out
  private left = new Int16Array(G);
  private right = new Int16Array(G);
  /** Nothing moves faster than this along either axis: in the box of the last step, and left behind outside it. */
  private fast = 0;
  private rest = 0;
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
    const { solid } = this.map,
      at = (i: number, j: number) => (i < 0 || j < 0 || i >= G || j >= G ? 0 : solid[(j >> 1) * N + (i >> 1)]);
    for (let j = 0; j < G; j++)
      for (let i = 0; i < G; i++)
        this.wall[j * G + i] =
          at(i, j) | (at(i + 1, j) << 1) | (at(i - 1, j) << 2) | (at(i, j - 1) << 3) | (at(i, j + 1) << 4);
  }
  _box(x: number, z: number, r: number, fn: (k: number, w: number, dx: number, dz: number) => void) {
    const i0 = Math.max(1, Math.floor((x - r + H) * 2)),
      i1 = Math.min(G - 2, Math.ceil((x + r + H) * 2)),
      j0 = Math.max(1, Math.floor((z - r + H) * 2)),
      j1 = Math.min(G - 2, Math.ceil((z + r + H) * 2));
    const box: Bounds = [i0, i1, j0, j1];
    this.b = join(this.b, box);
    this.stale = join(this.stale, box);
    this.moving = join(this.moving, box);
    const far = r * r * 1.000001;
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const k = j * G + i;
        if (this.wall[k] & 1) continue;
        const dx = (i + 0.5) / 2 - H - x,
          dz = (j + 0.5) / 2 - H - z;
        if (dx * dx + dz * dz > far) continue;
        const q = Math.hypot(dx, dz) / r;
        if (q < 1) fn(k, 1 - q * q, dx, dz);
      }
  }
  /** full: gas this thick takes no more, and thinner gas takes less the closer it is, so that adding to one spot does not go on growing the cloud. */
  add(ch: Channel, x: number, z: number, r: number, amt: number, full = Infinity) {
    const d = this.d[ch],
      from = this.from[ch],
      to = this.to[ch];
    this.some[ch] = true;
    this._box(x, z, r, (k, w) => {
      d[k] = Math.min(ch ? 2.2 : 1.6, d[k] + amt * w * Math.max(0, 1 - d[k] / full));
      const j = (k / G) | 0,
        i = k - j * G;
      if (i < from[j]) from[j] = i;
      if (i > to[j]) to[j] = i;
    });
  }
  push(x: number, z: number, r: number, px: number, pz: number) {
    this.fast += Math.max(Math.abs(px), Math.abs(pz));
    this._box(x, z, r, (k, w) => {
      this.vx[k] += px * w;
      this.vz[k] += pz * w;
    });
  }
  burst(x: number, z: number, r: number, s: number) {
    this.fast += Math.abs(s);
    this._box(x, z, r, (k, w, dx, dz) => {
      const l = Math.hypot(dx, dz) || 1;
      this.vx[k] += (dx / l) * s * w;
      this.vz[k] += (dz / l) * s * w;
    });
  }
  swirl(x: number, z: number, r: number, s: number, inw: number) {
    this.fast += Math.abs(s) + Math.abs(inw);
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
    this.some[ch] = false;
    this.from[ch].fill(G);
    this.to[ch].fill(-1);
    this.stale = [0, G - 1, 0, G - 1];
  }
  step(dt: number) {
    this.acc += dt;
    if (this.acc < T) {
      this.frac = this.acc / T;
      return;
    }
    this.acc = Math.min(this.acc - T, T);
    this.frac = this.acc / T;
    if (this.stale) {
      const [i0, i1, j0, j1] = this.stale;
      // gas let go outside the map leaves a box with nothing in it, and copying from there would throw
      for (const c of [0, 1] as const)
        if (i0 <= i1 && (this.some[c] || this.had[c])) for (let j = j0; j <= j1; j++) this.p[c].set(this.d[c].subarray(j * G + i0, j * G + i1 + 1), j * G + i0);
      this.had = [...this.some];
      this.stale = null;
    }
    this.version++;
    if (!this.b) {
      this.total = 0;
      return;
    }
    const b: Bounds = [
      Math.max(1, this.b[0] - 3),
      Math.min(G - 2, this.b[1] + 3),
      Math.max(1, this.b[2] - 3),
      Math.min(G - 2, this.b[3] + 3),
    ];
    this.fresh = join(this.fresh, b);
    this.total = 0;
    this.b = null;
    for (const c of [0, 1] as const)
      if (this.some[c]) this.drift(c, b);
      // an empty gas stays empty, but the next one still looks one cell past its own box
      else for (let j = b[2]; j <= b[3]; j++) this.t.fill(0, j * G + b[0], j * G + b[1] + 1);
    this.stale = b;
    if (this.b) {
      this.moving = join(this.moving, b);
      this.flow(b);
    } else if (this.moving) {
      // nothing left to carry
      const [i0, i1, j0, j1] = this.moving;
      for (let j = j0; j <= j1; j++) {
        this.vx.fill(0, j * G + i0, j * G + i1 + 1);
        this.vz.fill(0, j * G + i0, j * G + i1 + 1);
      }
      this.moving = null;
      this.fast = this.rest = 0;
    }
  }
  // Carry one gas along the current, spread it and thin it. Adds what is left to the total and the bounds.
  private drift(c: Channel, [i0, i1, j0, j1]: Bounds) {
    const { vx, vz, wall, t } = this,
      d = this.d[c],
      s = this.p[c],
      from = this.from[c],
      to = this.to[c],
      dec = Math.exp(-T / this.life[c]),
      sp = this.spread[c],
      cut = c ? 0.0022 : 0.0034,
      // how many cells away gas can have come from
      left = this.left,
      right = this.right,
      far = Math.ceil(Math.max(this.fast, this.rest) * T * 2) + 1;
    let sum = this.total,
      a0 = G,
      a1 = 0,
      b0 = G,
      b1 = 0;
    left[j0 - 1] = left[j1 + 1] = G;
    right[j0 - 1] = right[j1 + 1] = -1;
    // Carried. Most of the box is empty, so only the part of each row that gas can reach is worked out.
    for (let j = j0; j <= j1; j++) {
      let l = G,
        h = -1;
      for (let q = Math.max(0, j - far), e = Math.min(G - 1, j + far); q <= e; q++) {
        if (from[q] < l) l = from[q];
        if (to[q] > h) h = to[q];
      }
      l = Math.max(i0, l - far);
      h = Math.min(i1, h + far);
      left[j] = G;
      right[j] = -1;
      if (l > h) {
        t.fill(0, j * G + i0, j * G + i1 + 1);
        continue;
      }
      if (l > i0) t.fill(0, j * G + i0, j * G + l);
      if (h < i1) t.fill(0, j * G + h + 1, j * G + i1 + 1);
      for (let i = l; i <= h; i++) {
        const k = j * G + i;
        if (wall[k] & 1) {
          t[k] = 0;
          continue;
        }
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
        if (v !== 0) {
          if (left[j] === G) left[j] = i;
          right[j] = i;
        }
      }
    }
    // Spread and thinned. Only where there is something here or right beside.
    for (let j = j0; j <= j1; j++) {
      let l = i0,
        h = i1;
      const o = j * G;
      // just outside the box there can be leftovers of the last gas carried, and they count
      if (!(j === j0 && this.any(o - G + i0, o - G + i1)) && !(j === j1 && this.any(o + G + i0, o + G + i1))) {
        if (t[o + i0 - 1] === 0) l = Math.max(i0, Math.min(left[j - 1], left[j], left[j + 1]) - 1);
        if (t[o + i1 + 1] === 0) h = Math.min(i1, Math.max(right[j - 1], right[j], right[j + 1]) + 1);
      }
      // what was here before and is gone now
      const f = from[j],
        g = to[j];
      if (f <= g) d.fill(0, o + f, o + g + 1);
      let m0 = G,
        m1 = -1;
      for (let i = l; i <= h; i++) {
        const k = o + i,
          m = wall[k];
        if (m & 1) continue;
        const v = t[k],
          e = m & 2 ? v : t[k + 1],
          w = m & 4 ? v : t[k - 1],
          n = m & 8 ? v : t[k - G],
          u = m & 16 ? v : t[k + G],
          r = (v + (e + w + n + u - 4 * v) * sp) * dec - cut;
        if (r >= 0.004) {
          d[k] = r;
          sum += r;
          if (i < m0) m0 = i;
          m1 = i;
        }
      }
      from[j] = m0;
      to[j] = m1;
      if (m1 >= 0) {
        if (m0 < a0) a0 = m0;
        if (m1 > a1) a1 = m1;
        if (j < b0) b0 = j;
        b1 = j;
      }
    }
    this.total = sum;
    this.some[c] = b1 > 0;
    if (b1 > 0) this.b = join(this.b, [a0, a1, b0, b1]);
  }
  private any(a: number, b: number) {
    for (let k = a; k <= b; k++) if (this.t[k] !== 0) return true;
    return false;
  }
  // Pressure: dense gas pushes outward, then the current slows and smooths.
  private flow([i0, i1, j0, j1]: Bounds) {
    const { vx, vz, wall } = this,
      damp = Math.exp(-2.1 * T),
      d0 = this.d[0],
      d1 = this.d[1];
    let fast = 0;
    // Each cell needs the new current of the ones to its left and above, and the old one of the rest. Row by row gives that,
    // but every cell then waits for the one before it. Going diagonal by diagonal gives the same numbers without the wait.
    for (let s = i0 + j0; s <= i1 + j1; s++)
      for (let j = Math.max(j0, s - i1), e = Math.min(j1, s - i0); j <= e; j++) {
        const k = j * G + s - j,
          w = wall[k];
        if (w & 1) {
          vx[k] = vz[k] = 0;
          continue;
        }
        const m = d0[k] + d1[k],
          gx = (w & 2 ? m : d0[k + 1] + d1[k + 1]) - (w & 4 ? m : d0[k - 1] + d1[k - 1]),
          gz = (w & 16 ? m : d0[k + G] + d1[k + G]) - (w & 8 ? m : d0[k - G] + d1[k - G]);
        let x = (vx[k] * 0.8 + (vx[k + 1] + vx[k - 1] + vx[k + G] + vx[k - G]) * 0.05 - gx * 0.7) * damp,
          z = (vz[k] * 0.8 + (vz[k + 1] + vz[k - 1] + vz[k + G] + vz[k - G]) * 0.05 - gz * 0.7) * damp;
        if ((w & 2 && x > 0) || (w & 4 && x < 0)) x = 0;
        if ((w & 16 && z > 0) || (w & 8 && z < 0)) z = 0;
        vx[k] = x;
        vz[k] = z;
        const v = Math.max(Math.abs(x), Math.abs(z));
        if (v > fast) fast = v;
      }
    // what moves outside the box is left as it was
    const [a0, a1, b0, b1] = this.moving!;
    this.rest = a0 < i0 || a1 > i1 || b0 < j0 || b1 > j1 ? Math.max(this.rest, this.fast) : 0;
    this.fast = fast;
  }
}
