// Stage generation: a signed-distance cave made of rooms and tunnels, plus path fields. No rendering code here.
import type { Vent } from './vents';
import type { BiomeId, Current, Door, Flow, Landmark, LandmarkDef, Link, Pt, Rng, Room, Site, SiteKind } from './types';
export const N = 120,
  H = N / 2;

export function rng(seed: number): Rng {
  let s = seed >>> 0 || 1;
  const f = (() => {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }) as Rng;
  f.range = (a, b) => a + (b - a) * f();
  f.int = (a, b) => a + Math.floor(f() * (b - a + 1));
  f.pick = a => a[Math.floor(f() * a.length)]!;
  return f;
}
export function noise2(seed: number) {
  const h = (x: number, y: number) => {
    let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 974634777);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  return (x: number, y: number) => {
    const i = Math.floor(x),
      j = Math.floor(y);
    let u = x - i,
      v = y - j;
    u = u * u * (3 - 2 * u);
    v = v * v * (3 - 2 * v);
    return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v;
  };
}
const segDist = (px: number, pz: number, a: Pt, b: Pt) => {
  const dx = b.x - a.x,
    dz = b.z - a.z,
    t = Math.max(0, Math.min(1, ((px - a.x) * dx + (pz - a.z) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(px - a.x - dx * t, pz - a.z - dz * t);
};

/** Is the length of (x, z) under r? Always answers as Math.hypot(x, z) < r would, but only gets the real length, which is slow,
 * when it is too close to call. */
export const under = (x: number, z: number, r: number) => {
  if (!(r > 0)) return false;
  const d = x * x + z * z,
    q = r * r;
  return d < q * 0.999999 || (d < q * 1.000001 && Math.hypot(x, z) < r);
};
// The length of (x, z) if it is under t, otherwise just something that is not. Most walls are too far off to matter, and the
// real length is slow to get. The sliver keeps rounding from ever changing the answer.
const within = (x: number, z: number, t: number) =>
  t > 0 && x * x + z * z < t * t * 1.000001 ? Math.hypot(x, z) : Infinity;
const segWithin = (px: number, pz: number, ax: number, az: number, bx: number, bz: number, t: number) => {
  const dx = bx - ax,
    dz = bz - az,
    u = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1)));
  return within(px - ax - dx * u, pz - az - dz * u, t);
};

// One giant thing per stage, in a big room near the middle. walls: [ax, az, bx, bz, r] around its center; they are solid and match the model.
export const LANDMARKS: Record<BiomeId, LandmarkDef> = {
  shelf: {
    k: 'lm_arch',
    r: 11.5,
    walls: [
      [-5.4, 0.3, -5.4, 0.3, 1.5],
      [5.2, -0.4, 5.2, -0.4, 1.5],
    ],
  },
  wreck: {
    k: 'lm_ship',
    r: 14.5,
    walls: [
      [-12, 0, -4.4, 0, 2.05],
      [4.8, -0.6, 10.6, -2, 1.75],
    ],
  },
  vents: { k: 'lm_vent', r: 12, walls: [[0, 0, 0, 0, 3.5]] },
  kelp: {
    k: 'lm_kelp',
    r: 12.5,
    walls: [
      [0, 0, 0, 0, 2.5],
      ...[0.4, 1.7, 2.9, 4.2, 5.4].map(a => [
        Math.sin(a) * 2,
        Math.cos(a) * 2,
        Math.sin(a) * 4.6,
        Math.cos(a) * 4.6,
        0.55,
      ]),
    ],
  },
  ruins: {
    k: 'lm_temple',
    r: 13.5,
    walls: [
      [0, -0.6, 0, -0.6, 1.7],
      ...[-7.5, -4.5, 4.5, 7.5].flatMap(x => [
        [x, -5, x, -5, 0.75],
        [x, 4.6, x, 4.6, 0.75],
      ]),
    ],
  },
  glass: {
    k: 'lm_geode',
    r: 13,
    walls: [
      [-5.4, 1.6, -4.4, -3, 1.3],
      [-4.4, -3, 0, -5.2, 1.4],
      [0, -5.2, 4.4, -3, 1.4],
      [4.4, -3, 5.4, 1.6, 1.3],
    ],
  },
  whale: {
    k: 'lm_whale',
    r: 14.5,
    walls: [
      [-9.4, 0, -12.4, 0, 1.6],
      ...[-6.6, -2.2, 2.2, 6.6].flatMap(x => {
        const w = ribW(x);
        return [
          [x, w, x, w, 0.5],
          [x, -w, x, -w, 0.5],
        ];
      }),
    ],
  },
  hadal: {
    k: 'lm_eye',
    r: 12.5,
    walls: [
      [0, 0, 0, 0, 3.1],
      [-6.4, 2.2, -6.4, 2.2, 0.6],
      [6.2, 2.8, 6.2, 2.8, 0.6],
      [-4.6, -5.4, -4.6, -5.4, 0.6],
      [5, -5, 5, -5, 0.6],
    ],
  },
};
export function ribW(x: number) {
  return 4.3 - Math.pow(Math.abs(x + 0.6) / 7.6, 2) * 1.7;
}
// How a stage is laid out. Each biome draws one of its shapes at random, so the same place is never built the same way twice.
type Layout = 'caves' | 'canyon' | 'ring' | 'flats' | 'twin' | 'halls';
export const SHAPES: Partial<Record<BiomeId, Layout[]>> = {
  shelf: ['caves', 'ring', 'flats'],
  kelp: ['flats', 'canyon', 'caves'],
  ruins: ['halls'],
  wreck: ['caves', 'twin', 'flats'],
  vents: ['caves', 'canyon', 'ring'],
  glass: ['canyon', 'ring', 'twin'],
  whale: ['caves', 'twin', 'canyon'],
};
type Pillar = Pt & { r: number };
const LAYOUT: Record<Layout, (R: Rng, rooms: Room[], links: Link[], pillars: Pillar[]) => void> = {
  // rooms scattered round the landmark
  caves(R, rooms, links) {
    fill(R, rooms, 12, 6, 11, 45);
    web(R, rooms, links, 7, [2.6, 4], [2.4, 3.6]);
  },
  // one long bending trench with pockets off its sides
  canyon(R, rooms, links) {
    const t = R() * 6.283,
      X = Math.cos(t),
      Z = Math.sin(t),
      b = R.range(15, 22) * (R() < 0.5 ? 1 : -1),
      lm = rooms[0],
      n = 8,
      P = [];
    for (let i = 0; i < n; i++) {
      const u = (i / (n - 1)) * 2 - 1,
        w = Math.sin(u * 3.1) * b,
        o = { x: X * u * 46 - Z * w, z: Z * u * 46 + X * w, r: R.range(6, 8.5) };
      o.x = Math.max(-47, Math.min(47, o.x));
      o.z = Math.max(-47, Math.min(47, o.z));
      P.push(o);
    }
    for (let i = 1; i < n; i++) links.push([P[i - 1], P[i], R.range(4.4, 5.6)]);
    const mid = P.reduce((a, o) => (Math.hypot(o.x - lm.x, o.z - lm.z) < Math.hypot(a.x - lm.x, a.z - lm.z) ? o : a));
    links.push([mid, lm, 4.5]);
    rooms.push(...P);
    const k = rooms.length;
    fill(R, rooms, k + 4, 5, 7.5, 47);
    for (const o of rooms.slice(k)) links.push([o, near(o, rooms.slice(0, k)), R.range(2.4, 3.2)]);
  },
  // a loop around the landmark, with spokes in
  ring(R, rooms, links) {
    const lm = rooms[0],
      n = 8,
      a0 = R() * 6.283,
      P = [];
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * 6.283,
        d = R.range(33, 41);
      P.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, r: R.range(6, 9) });
    }
    for (let i = 0; i < n; i++) links.push([P[i], P[(i + 1) % n], R.range(3, 4.4)]);
    const o = R.int(0, 2);
    for (const i of [o, o + 3, o + 5]) links.push([lm, P[i % n], R.range(3, 4)]);
    rooms.push(...P);
    const k = rooms.length;
    fill(R, rooms, k + 3, 4.8, 6.5, 47);
    for (const q of rooms.slice(k)) links.push([q, near(q, rooms.slice(0, k)), 2.8]);
  },
  // wide open ground broken up by rock stacks
  flats(R, rooms, links, pillars) {
    const a0 = R() * 6.283;
    for (let i = 0; i < 4; i++) {
      const a = a0 + i * 1.571 + R.range(-0.25, 0.25),
        d = R.range(25, 30);
      rooms.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, r: R.range(14, 17) });
      links.push([rooms[0], rooms[i + 1], 6]);
    }
    for (const o of rooms.slice(1))
      for (let i = 0; i < 7; i++) {
        const a = R() * 6.283,
          d = R.range(0.15, 0.9) * o.r;
        pillars.push({ x: o.x + Math.cos(a) * d, z: o.z + Math.sin(a) * d, r: R.range(1, 2.8) });
      }
    const k = rooms.length;
    fill(R, rooms, k + 4, 5, 7, 50);
    for (const q of rooms.slice(k)) links.push([q, near(q, rooms.slice(0, k)), 3]);
  },
  // two halves joined by a few narrow crossings
  twin(R, rooms, links) {
    const t = R() * 6.283,
      X = Math.cos(t),
      Z = Math.sin(t),
      side: [Room[], Room[]] = [[], []];
    for (const s of [0, 1] as const)
      for (let i = 0, g = 0; i < 6 && g < 300; g++) {
        const u = (s ? 1 : -1) * R.range(17, 46),
          v = R.range(-44, 44),
          o = { x: X * u - Z * v, z: Z * u + X * v, r: R.range(6, 9.5) };
        if (Math.max(Math.abs(o.x), Math.abs(o.z)) > 47 || !clearOf(o, rooms)) continue;
        rooms.push(o);
        side[s].push(o);
        i++;
      }
    for (const S of side) web(R, S, links, 3, [3, 4.4], [2.6, 3.6]);
    for (const S of side) links.push([rooms[0], near(rooms[0], S), 3.4]);
    const P = side[0]
      .flatMap(a => side[1].map((b): Link => [a, b, Math.hypot(a.x - b.x, a.z - b.z)]))
      .sort((a, b) => a[2] - b[2]);
    if (P[0]) links.push([P[0][0], P[0][1], 2.6]);
    const e = P.find(q => q[0] !== P[0][0] && q[1] !== P[0][1]);
    if (e) links.push([e[0], e[1], 2.6]);
  },
  // a drowned city: square halls on a grid, straight streets between them
  halls(R, rooms, links) {
    const C = 22,
      at: Record<string, Room> = {},
      lm = rooms[0];
    lm.x = lm.z = 0;
    lm.sq = 1;
    at['2,2'] = lm;
    const drop = new Set<string>();
    while (drop.size < 8) {
      const k = `${R.int(0, 4)},${R.int(0, 4)}`;
      if (!'1,2 2,1 3,2 2,3 2,2'.includes(k)) drop.add(k);
    }
    for (let i = 0; i < 5; i++)
      for (let j = 0; j < 5; j++) {
        const k = `${i},${j}`;
        if (at[k] || drop.has(k)) continue;
        const w = R.range(5.2, 7.6);
        rooms.push(
          (at[k] = {
            x: (i - 2) * C + R.range(-1.5, 1.5),
            z: (j - 2) * C + R.range(-1.5, 1.5),
            r: w,
            rz: R.range(5.2, 7.6),
            sq: 1,
          }),
        );
      }
    const E: Link[] = [];
    for (let i = 0; i < 5; i++)
      for (let j = 0; j < 5; j++)
        for (const [a, b] of [
          [1, 0],
          [0, 1],
        ] as const) {
          const p = at[`${i},${j}`],
            q = at[`${i + a},${j + b}`];
          if (p && q) E.push([p, q, 2.4]);
        }
    for (const e of E) if (e.includes(lm) || R() < 0.78) links.push(e);
    joinUp(rooms, links);
  },
};
const clearOf = (o: Room, rooms: Room[], k = 0.92) =>
  rooms.every(q => Math.hypot(q.x - o.x, q.z - o.z) > (q.r + o.r) * k);
// The closest of L to o. There is always at least one other room to find.
const near = (o: Room, L: Room[]) =>
  L.reduce<Room | null>(
    (a, q) => (q !== o && (!a || Math.hypot(q.x - o.x, q.z - o.z) < Math.hypot(a.x - o.x, a.z - o.z)) ? q : a),
    null,
  )!;
function fill(R: Rng, rooms: Room[], n: number, r0: number, r1: number, far: number) {
  for (let g = 0; rooms.length < n && g < 900; g++) {
    const a = R() * 6.283,
      d = Math.sqrt(R()) * far,
      o = { x: Math.cos(a) * d, z: Math.sin(a) * d, r: R.range(r0, r1) };
    if (clearOf(o, rooms)) rooms.push(o);
  }
}
// Shortest tunnels that join every room, then a few extra for loops.
type Span = [number, number];
function web(R: Rng, rooms: Room[], links: Link[], extra: number, w: Span, w2: Span) {
  const inT = [rooms[0]],
    out = rooms.slice(1),
    own: Link[] = [];
  while (out.length) {
    let b: [Room, Room] | null = null,
      bd = 1e9;
    for (const i of inT)
      for (const o of out) {
        const d = Math.hypot(i.x - o.x, i.z - o.z);
        if (d < bd) {
          bd = d;
          b = [i, o];
        }
      }
    if (!b) break;
    own.push([...b, R.range(...w)]);
    inT.push(b[1]);
    out.splice(out.indexOf(b[1]), 1);
  }
  const C: Link[] = [];
  for (let i = 0; i < rooms.length; i++)
    for (let j = i + 1; j < rooms.length; j++)
      if (!own.some(l => l.includes(rooms[i]) && l.includes(rooms[j])))
        C.push([rooms[i], rooms[j], Math.hypot(rooms[i].x - rooms[j].x, rooms[i].z - rooms[j].z)]);
  C.sort((a, b) => a[2] - b[2]);
  for (const c of C.slice(0, extra)) own.push([c[0], c[1], R.range(...w2)]);
  links.push(...own);
}
// Add links until every room can be reached from the first.
function joinUp(rooms: Room[], links: Link[]) {
  for (;;) {
    const seen = new Set([rooms[0]]);
    for (let g = 1; g;) {
      g = 0;
      for (const l of links)
        if (seen.has(l[0]) !== seen.has(l[1])) {
          seen.add(l[0]);
          seen.add(l[1]);
          g = 1;
        }
    }
    const o = rooms.find(q => !seen.has(q));
    if (!o) return;
    links.push([o, near(o, [...seen]), 2.4]);
  }
}
export const SITES: SiteKind[] = ['market', 'spring', 'nest', 'garden'];
/** Chance that a clam garden's place on the map goes to the garden. Otherwise one clam lies somewhere by itself. */
const GARDEN = 0.25;
/** Half the width that every tunnel keeps, however rough its walls. */
const LANE = 1.6;
/** Open cells there have to be past each end of a current. About a quarter of a stage. */
const ONWARD = 900;
export class GameMap {
  seed: number;
  biome: BiomeId;
  arena: boolean;
  N: number;
  R: Rng;
  rooms: Room[];
  pillars: Pillar[];
  /** The stage's giant, if it has one. */
  lm?: Landmark;
  shape?: Layout;
  /** 1 where there is rock. */
  solid: Uint8Array;
  /** Distance to the nearest wall: below 0 is open water. */
  sdf: Float32Array;
  /** 1 where a gap was too narrow and got filled with rock. */
  filled = new Uint8Array(N * N);
  spawn: Pt;
  beacon: Pt;
  /** Where the great eye fights from, on the dives where it does. */
  lair?: Pt;
  currents: Current[];
  /** Where the floor can erupt, in the Vent Gardens. */
  vents: Vent[] = [];
  sites: Site[] = [];
  /** A single clam lies out on the map in place of a clam garden. */
  loneClam = false;
  door: Door | null = null;
  /** Every open cell that can be reached. */
  floor: number[] = [];
  beaconFlow?: Flow;
  private _q?: Int32Array;
  constructor(seed: number, biome: BiomeId, arena?: boolean, lair?: boolean) {
    this.seed = seed;
    this.biome = biome;
    this.arena = !!arena;
    if (lair) this.lair = { x: 0, z: -28 };
    this.N = N;
    const R = (this.R = rng(seed)),
      n1 = noise2(seed + 1),
      n2 = noise2(seed + 2);
    const rooms: Room[] = (this.rooms = []),
      links: Link[] = [],
      pillars: Pillar[] = (this.pillars = []);
    if (arena) {
      rooms.push({ x: 0, z: -6, r: 21 }, { x: 0, z: 30, r: 9 }, { x: -27, z: 22, r: 6.5 }, { x: 27, z: 22, r: 6.5 });
      links.push([rooms[0], rooms[1], 4], [rooms[0], rooms[2], 3.2], [rooms[0], rooms[3], 3.2]);
      for (let i = 0; i < 6; i++) {
        if (lair && i === 4) continue; // it would stand right in front of the eye
        const a = (i / 6) * 6.283 + 0.52;
        pillars.push({ x: Math.cos(a) * 13, z: -6 + Math.sin(a) * 13, r: 1.5 });
      }
      if (biome === 'hadal') this.lm = { ...LANDMARKS.hadal, x: 0, z: -31, s: 1.75, walls: [], far: 1 };
    } else {
      const lm = LANDMARKS[biome];
      if (lm) {
        const o: Room = { x: R.range(-7, 7), z: R.range(-7, 7), r: lm.r, lm: 1 };
        rooms.push(o);
        this.lm = { ...lm, x: o.x, z: o.z, s: 1 };
      }
      const L = SHAPES[biome] || ['caves'];
      this.shape = R.pick(L);
      LAYOUT[this.shape](R, rooms, links, pillars);
      this.addSites(R, rooms, links);
      for (const r of rooms)
        if (r.r > 7 && !r.lm && !r.site && this.shape !== 'flats') {
          const k = R.int(1, 3);
          for (let i = 0; i < k; i++) {
            const a = R() * 6.283,
              d = R.range(0.35, 0.7) * r.r;
            pillars.push({ x: r.x + Math.cos(a) * d, z: r.z + Math.sin(a) * d, r: R.range(0.8, 1.7) });
          }
        }
    }
    const solid = (this.solid = new Uint8Array(N * N)),
      sdf = (this.sdf = new Float32Array(N * N));
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const x = i + 0.5 - H,
          z = j + 0.5 - H;
        let d = 1e9;
        for (const r of rooms)
          d = Math.min(
            d,
            r.sq
              ? Math.max(Math.abs(x - r.x) - r.r, Math.abs(z - r.z) - (r.rz || r.r))
              : within(x - r.x, z - r.z, d + r.r) - r.r,
          );
        for (const l of links) d = Math.min(d, segWithin(x, z, l[0].x, l[0].z, l[1].x, l[1].z, d + l[2]) - l[2]);
        const rough = this.shape === 'halls' ? 0.22 : 1;
        d += ((n1(x * 0.16, z * 0.16) - 0.5) * 5 + (n2(x * 0.42, z * 0.42) - 0.5) * 1.8) * rough;
        // However rough the walls, the middle of a tunnel stays open.
        for (const l of links) d = Math.min(d, segWithin(x, z, l[0].x, l[0].z, l[1].x, l[1].z, d + LANE) - LANE);
        for (const p of pillars) {
          const q = within(x - p.x, z - p.z, p.r + 0.4 - d);
          if (q < Infinity) d = Math.max(d, p.r - q + (n2(x * 0.7, z * 0.7) - 0.5) * 0.8);
        }
        // no rock right up against the landmark, where it would leave gaps
        if (this.lm && !arena) d = Math.min(d, this.lmDist(x, z) - 2.6);
        if (this.lm)
          for (const w of this.lm.walls)
            d = Math.max(d, w[4] - segWithin(x - this.lm.x, z - this.lm.z, w[0], w[1], w[2], w[3], w[4] - d));
        if (this.lair) d = Math.min(d, Math.hypot(x - this.lair.x, z - this.lair.z - 1) - 7);
        const e = Math.max(Math.abs(x), Math.abs(z)) - (H - 5);
        d = Math.max(d, e);
        sdf[j * N + i] = d;
        solid[j * N + i] = d > 0 ? 1 : 0;
      }
    this.fillGaps();
    // Keep only what is reachable from the first room.
    let s = this.freeNear(rooms[0].x, rooms[0].z + (arena ? 10 : 0));
    const f = this.flow(s.x, s.z);
    for (let k = 0; k < N * N; k++)
      if (!solid[k] && f[k] < 0) {
        solid[k] = 1;
        sdf[k] = Math.max(0.5, -sdf[k]);
      }
    // Spawn and beacon at the two ends of a long walk.
    if (arena) {
      this.spawn = this.freeNear(0, 31);
      this.beacon = this.freeNear(0, lair ? -14 : -6);
    } else {
      this.seal();
      // Start in any of the outer rooms, and put the beacon a long walk away.
      const ends = (from: Pt) => {
        const g = this.flow(from.x, from.z);
        return rooms
          .filter(r => !r.lm && !r.site)
          .map(r => this.freeNear(r.x, r.z))
          .map(c => ({ c, d: g[this.idx(c.x, c.z)] }))
          .sort((p, q) => q.d - p.d);
      };
      const E = ends(s);
      this.spawn = E[R.int(0, Math.min(4, E.length - 2))].c;
      const opts = ends(this.spawn);
      this.beacon = opts[R.int(0, Math.min(2, opts.length - 2))].c;
    }
    this.listFloor();
    if (biome === 'vents' && !arena && this.lm) {
      // the great smoker, and a crack in the floor of up to three other rooms
      this.vents.push({ x: this.lm.x, z: this.lm.z, r: 9.5 });
      for (const r of rooms.filter(r => !r.lm && !r.site).sort((a, b) => b.r - a.r)) {
        const q = this.freeNear(r.x, r.z, 1.5);
        if (this.vents.length > 3) break;
        if (Math.hypot(q.x - this.spawn.x, q.z - this.spawn.z) < 13 || Math.hypot(q.x - this.beacon.x, q.z - this.beacon.z) < 13) continue;
        if (this.vents.some(v => Math.hypot(v.x - q.x, v.z - q.z) < v.r + 8)) continue;
        this.vents.push({ ...q, r: 6.5 });
      }
    }
    // Long tunnels with a current running through them. It turns round now and then.
    this.currents = arena
      ? []
      : links
          .filter(l => !l.shut && !l[0].site && !l[1].site)
          .map(([a, b, w]) => {
            const l = Math.hypot(b.x - a.x, b.z - a.z),
              X = (b.x - a.x) / l,
              Z = (b.z - a.z) / l,
              u = Math.max(1, a.r * 0.55),
              v = Math.max(1, b.r * 0.55);
            return {
              a: { x: a.x + X * u, z: a.z + Z * u },
              b: { x: b.x - X * v, z: b.z - Z * v },
              X,
              Z,
              w,
              l: l - u - v,
            };
          })
          .filter(c => c.l > 9 && c.w < 5.8 && this.lmDist((c.a.x + c.b.x) / 2, (c.a.z + c.b.z) / 2) > 5)
          .sort((p, q) => q.l - p.l)
          .reduce<Current[]>((L, c) => (L.length < 3 && this.leadsOn(c) ? [...L, c] : L), []);
  }
  /** Is this open cell part of a gap too narrow to swim through? Every way through has to fit a square of two by two cells,
   * which is room enough for anything that collide() moves. */
  private tight(k: number) {
    const s = this.solid,
      sq = (q: number) => !s[q] && !s[q + 1] && !s[q + N] && !s[q + N + 1],
      // the four squares this cell can be a corner of
      nw = sq(k - N - 1),
      ne = sq(k - N),
      sw = sq(k - 1),
      se = sq(k);
    if (!nw && !ne && !sw && !se) return true;
    // two squares that only meet at this corner
    if ((nw && se && !ne && !sw) || (ne && sw && !nw && !se)) return true;
    // a neighbor that no square shares with it, to the right or below
    if ((!s[k + 1] && !ne && !se) || (!s[k + N] && !sw && !se)) return true;
    // open water on the other side of a corner, where shots slip through
    return !!((s[k + 1] && s[k + N] && !s[k + N + 1]) || (s[k - 1] && s[k + N] && !s[k + N - 1]));
  }
  /** Fill gaps that could be seen and shot through but not swum through. Filling one can make another, so go on until none are left.
   * Returns the filled cells and what their distances were. The outermost cells are always rock. */
  private fillGaps() {
    const cells: Door['cells'] = [];
    for (let more = true; more;) {
      more = false;
      for (let k = N; k < N * N - N; k++)
        if (!this.solid[k] && this.tight(k)) {
          cells.push([k, this.sdf[k]]);
          this.solid[k] = this.filled[k] = 1;
          this.sdf[k] = Math.max(0.5, -this.sdf[k]);
          more = true;
        }
    }
    return cells;
  }
  /** Does a current carry a diver all the way through, whichever way it runs, and is there plenty of map to go on to from
   * both ends without swimming back against it? */
  private leadsOn(c: Current) {
    const o = { x: 0, z: 0 };
    for (const way of [1, -1])
      for (const side of [-0.5, 0, 0.5]) {
        const from = way > 0 ? c.a : c.b;
        o.x = from.x + c.X * way + c.Z * side * c.w;
        o.z = from.z + c.Z * way - c.X * side * c.w;
        if (this.blocked(o.x, o.z)) {
          if (side) continue;
          return false;
        }
        for (let i = 0; i < c.l * 8; i++) {
          o.x += c.X * way * 0.2;
          o.z += c.Z * way * 0.2;
          this.collide(o, 0.5);
        }
        const u = ((o.x - c.a.x) * c.X + (o.z - c.a.z) * c.Z) * way + (way > 0 ? 0 : c.l);
        if (u < c.l - 2) return false;
      }
    // Plug the middle of the tunnel and see how much can still be reached from each end.
    const plug: number[] = [],
      mx = (c.a.x + c.b.x) / 2,
      mz = (c.a.z + c.b.z) / 2;
    for (let k = 0; k < N * N; k++) {
      const x = (k % N) + 0.5 - H - mx,
        z = Math.floor(k / N) + 0.5 - H - mz;
      if (!this.solid[k] && Math.abs(x * c.X + z * c.Z) < 1.5 && Math.abs(x * c.Z - z * c.X) < c.w + 2) plug.push(k);
    }
    for (const k of plug) this.solid[k] = 1;
    const on = [c.a, c.b].every(e => {
      const q = this.freeNear(e.x, e.z, 0.3);
      return this.flow(q.x, q.z).reduce((n, v) => n + +(v >= 0), 0) > ONWARD;
    });
    for (const k of plug) this.solid[k] = 0;
    return on;
  }
  listFloor() {
    const f = this.flow(this.spawn.x, this.spawn.z);
    this.floor = [];
    for (let k = 0; k < N * N; k++) if (!this.solid[k] && f[k] >= 0) this.floor.push(k);
  }
  // Small side rooms with something particular in each. The first one starts out shut.
  addSites(R: Rng, rooms: Room[], links: Link[]) {
    this.sites = [];
    const kinds = [
        'vault' as const,
        ...SITES.map((k): [number, SiteKind] => [R(), k])
          .sort((a, b) => a[0] - b[0])
          .map(q => q[1]),
      ].slice(0, 4),
      main = rooms.slice();
    const sq = this.shape === 'halls';
    for (const kind of kinds) {
      if (kind === 'garden' && R() >= GARDEN) {
        this.loneClam = true;
        continue;
      }
      let o: Room | null = null;
      for (let g = 0; g < 500 && !o; g++) {
        const q: Room = { x: R.range(-48, 48), z: R.range(-48, 48), r: kind === 'nest' ? 6.6 : 5.6, site: kind, sq };
        if (sq) q.r -= 0.8;
        if (clearOf(q, rooms, 1.12 - g * 0.0006)) o = q;
      }
      if (!o) continue;
      const n = near(o, main),
        d = Math.hypot(n.x - o.x, n.z - o.z);
      if (d > 34) continue;
      const l: Link = [n, o, kind === 'vault' ? 2.3 : 2.7];
      if (kind === 'vault') l.shut = true;
      links.push(l);
      rooms.push(o);
      this.sites.push({ kind, room: o, link: l, x: o.x, z: o.z, r: o.r });
    }
  }
  // Plug the vault's tunnel with rock. If that would cut off anything else, or leaves another way in, it stays open.
  seal() {
    for (const s of this.sites) {
      const c = this.freeNear(s.room.x, s.room.z);
      s.x = c.x;
      s.z = c.z;
      s.r = s.room.r;
    }
    const v = this.sites.find(s => s.kind === 'vault');
    if (!v) return;
    const o = v.room,
      n = v.link[0],
      d = Math.hypot(n.x - o.x, n.z - o.z),
      X = (n.x - o.x) / d,
      Z = (n.z - o.z) / d,
      start = this.freeNear(n.x, n.z);
    for (let q = o.r + 1.2; q < d - 2; q += 1) {
      const x = o.x + X * q,
        z = o.z + Z * q,
        r = 3.4,
        cells: Door['cells'] = [],
        from = (c: number) => Math.max(0, Math.floor(c + H - r) - 1),
        to = (c: number) => Math.min(N, Math.ceil(c + H + r) + 1);
      for (let j = from(z); j < to(z); j++)
        for (let i = from(x); i < to(x); i++) {
          const k = j * N + i;
          if (!this.solid[k] && Math.hypot(i + 0.5 - H - x, j + 0.5 - H - z) < r) cells.push([k, this.sdf[k]]);
        }
      if (!cells.length) continue;
      for (const [k] of cells) {
        this.solid[k] = 1;
        this.sdf[k] = Math.max(0.7, r - Math.hypot((k % N) + 0.5 - H - x, Math.floor(k / N) + 0.5 - H - z));
      }
      cells.push(...this.fillGaps());
      const f = this.flow(start.x, start.z);
      let lost = 0,
        away = 0;
      for (let k = 0; k < N * N; k++)
        if (!this.solid[k] && f[k] < 0) {
          lost++;
          if (Math.hypot((k % N) + 0.5 - H - o.x, Math.floor(k / N) + 0.5 - H - o.z) > o.r + 6) away++;
        }
      if (f[this.idx(v.x, v.z)] < 0 && lost < 330 && !away) {
        this.door = { x, z, r, cells, site: v };
        v.shut = true;
        return;
      }
      for (const [k, q] of cells) {
        this.solid[k] = 0;
        this.sdf[k] = q;
      }
    }
  }
  openDoor() {
    const d = this.door;
    if (!d) return;
    for (const [k, q] of d.cells) {
      this.solid[k] = 0;
      this.sdf[k] = q;
    }
    this.door = null;
    d.site.shut = false;
    this.listFloor();
  }
  // Push from a current at this point, written into out. Returns its strength, 0 to 1.
  currentAt(x: number, z: number, time: number, out: Pt) {
    for (const c of this.currents) {
      const dx = x - c.a.x,
        dz = z - c.a.z,
        u = dx * c.X + dz * c.Z;
      if (u < 0 || u > c.l) continue;
      const v = Math.abs(dx * c.Z - dz * c.X),
        k = Math.min(1, u / 2, (c.l - u) / 2) * Math.max(0, Math.min(1, (c.w + 0.4 - v) / 1.2));
      if (k <= 0) continue;
      const t = time % 90,
        s = t < 45 ? Math.min(1, t / 2, (45 - t) / 2) : -Math.min(1, (t - 45) / 2, (90 - t) / 2);
      out.x = c.X * s * k;
      out.z = c.Z * s * k;
      return Math.abs(s) * k;
    }
    return 0;
  }
  // Distance to the landmark's solid parts.
  lmDist(x: number, z: number) {
    const L = this.lm;
    if (!L) return 99;
    let d = L.far ? Math.hypot(x - L.x, z - L.z) - 9 : 99;
    for (const w of L.walls)
      d = Math.min(d, segDist(x - L.x, z - L.z, { x: w[0], z: w[1] }, { x: w[2], z: w[3] }) - w[4]);
    return d;
  }
  idx(x: number, z: number) {
    const i = Math.max(0, Math.min(N - 1, Math.floor(x + H))),
      j = Math.max(0, Math.min(N - 1, Math.floor(z + H)));
    return j * N + i;
  }
  blocked(x: number, z: number) {
    return this.solid[this.idx(x, z)] === 1;
  }
  freeNear(x: number, z: number, room = 1) {
    for (let r = 0; r < 40; r++)
      for (let a = 0; a < Math.max(1, r * 6); a++) {
        const t = (a / Math.max(1, r * 6)) * 6.283,
          px = x + Math.cos(t) * r * 0.7,
          pz = z + Math.sin(t) * r * 0.7;
        if (this.sdf[this.idx(px, pz)] < -room && !this.solid[this.idx(px, pz)])
          return { x: Math.floor(px) + 0.5, z: Math.floor(pz) + 0.5 };
      }
    return { x: 0, z: 0 };
  }
  // Breadth-first distances from a point; -1 is unreachable.
  flow(x: number, z: number, out?: Flow | null): Flow {
    const d = out || new Int16Array(N * N);
    d.fill(-1);
    const q = this._q || (this._q = new Int32Array(N * N));
    let h = 0,
      t = 0;
    const s = this.idx(x, z),
      solid = this.solid;
    d[s] = 0;
    q[t++] = s;
    // Written out four times because this runs all the time, and a helper here made it much slower.
    while (h < t) {
      const k = q[h++],
        v = d[k] + 1;
      let m = k + 1;
      if (m < N * N && d[m] < 0 && !solid[m]) {
        d[m] = v;
        q[t++] = m;
      }
      m = k - 1;
      if (m >= 0 && d[m] < 0 && !solid[m]) {
        d[m] = v;
        q[t++] = m;
      }
      m = k + N;
      if (m < N * N && d[m] < 0 && !solid[m]) {
        d[m] = v;
        q[t++] = m;
      }
      m = k - N;
      if (m >= 0 && d[m] < 0 && !solid[m]) {
        d[m] = v;
        q[t++] = m;
      }
    }
    return d;
  }
  flowDir(f: Flow, x: number, z: number, out: Pt) {
    const i = Math.floor(x + H),
      j = Math.floor(z + H);
    let best = 1e9,
      bi = 0,
      bj = 0;
    const c = f[this.idx(x, z)];
    for (let b = -1; b <= 1; b++)
      for (let a = -1; a <= 1; a++) {
        if (!a && !b) continue;
        const ii = i + a,
          jj = j + b;
        if (ii < 0 || jj < 0 || ii >= N || jj >= N) continue;
        const v = f[jj * N + ii];
        if (v < 0) continue;
        if (a && b && (this.solid[j * N + ii] || this.solid[jj * N + i])) continue;
        const w = v + (a && b ? 0.4 : 0);
        if (w < best) {
          best = w;
          bi = a;
          bj = b;
        }
      }
    if (best > 1e8 || c === 0) {
      out.x = 0;
      out.z = 0;
      return out;
    }
    const tx = i + bi + 0.5 - H - x,
      tz = j + bj + 0.5 - H - z,
      l = Math.hypot(tx, tz) || 1;
    out.x = tx / l;
    out.z = tz / l;
    return out;
  }
  los(ax: number, az: number, bx: number, bz: number) {
    const dx = bx - ax,
      dz = bz - az,
      solid = this.solid;
    let q = Math.sqrt(dx * dx + dz * dz) / 0.45;
    // so close to a whole number that rounding could tip it: get the exact length
    if (Math.abs(q - Math.round(q)) < 1e-6) q = Math.hypot(dx, dz) / 0.45;
    const n = Math.ceil(q);
    for (let i = 1; i < n; i++) {
      const t = i / n,
        x = ax + dx * t + H,
        z = az + dz * t + H;
      if (x >= 0 && z >= 0 && x < N && z < N ? solid[(z | 0) * N + (x | 0)] === 1 : this.blocked(x - H, z - H))
        return false;
    }
    return true;
  }
  // Push a circle out of walls. Returns true if it touched one.
  collide(o: Pt, r: number) {
    let hit = false;
    r = Math.min(r, 0.95);
    const i0 = Math.floor(o.x - r + H),
      i1 = Math.floor(o.x + r + H),
      j0 = Math.floor(o.z - r + H),
      j1 = Math.floor(o.z + r + H);
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        if (i >= 0 && j >= 0 && i < N && j < N && !this.solid[j * N + i]) continue;
        const cx = Math.max(i - H, Math.min(o.x, i + 1 - H)),
          cz = Math.max(j - H, Math.min(o.z, j + 1 - H));
        let dx = o.x - cx,
          dz = o.z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r * r) continue;
        hit = true;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2),
            p = (r - d) / d;
          o.x += dx * p;
          o.z += dz * p;
        } else {
          const l = o.x - (i - H),
            rr = i + 1 - H - o.x,
            u = o.z - (j - H),
            dn = j + 1 - H - o.z,
            m = Math.min(l, rr, u, dn);
          if (m === l) o.x = i - H - r;
          else if (m === rr) o.x = i + 1 - H + r;
          else if (m === u) o.z = j - H - r;
          else o.z = j + 1 - H + r;
        }
      }
    return hit;
  }
  randFloor(R: Rng, margin = 1): Pt {
    for (let i = 0; i < 300; i++) {
      const k = this.floor[Math.floor(R() * this.floor.length)];
      if (this.sdf[k] < -margin) {
        const x = (k % N) + 0.5 - H,
          z = Math.floor(k / N) + 0.5 - H;
        if (this.lm && this.lmDist(x, z) < (z < this.lm.z ? 3.6 : 0.9)) continue;
        /* not tucked behind something tall */ return { x, z };
      }
    }
    return { ...this.spawn };
  }
  block(x: number, z: number, r: number) {
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++)
        if (Math.hypot(i + 0.5 - H - x, j + 0.5 - H - z) < r) {
          this.solid[j * N + i] = 1;
        }
  }
}
