// Every model is built from primitive shapes in code. Each part carries a palette ramp and a simple joint, animated in the vertex shader.
import type { BiomeId, ClassId, EnemyId, Flag, ItemId, ThingKind, Vec3 } from './types';
import * as G from './geom';

// ---------- palette ramps: one base color each, expanded to six steps in render.js ----------
const RAMP_DEF = {
  white: '#ffffff',
  black: '#1a1c28',
  steel: '#8fa3b5',
  iron: '#56657a',
  brass: '#d9a441',
  copper: '#c46a3c',
  rust: '#a4502c',
  orange: '#f0822e',
  red: '#d8404a',
  crimson: '#a3253f',
  pink: '#f27fa5',
  magenta: '#d63a96',
  violet: '#8a5bd6',
  indigo: '#4b4fa8',
  navy: '#34487e',
  blue: '#3f83d8',
  sky: '#7cc6f0',
  cyan: '#4fe0e0',
  teal: '#2f9c95',
  green: '#4fb560',
  lime: '#a8e04a',
  olive: '#7d8a3c',
  yellow: '#ffd84a',
  cream: '#f0e2bf',
  bone: '#d8cdb0',
  sand: '#c9ab78',
  silt: '#9b8f86',
  brown: '#7a5138',
  wood: '#9a6a41',
  skin: '#e0a582',
  ice: '#bdeeff',
  toxic: '#8fe03a',
  hostile: '#e23ad0',
  gold: '#ffc82e',
  glass: '#a5e8e0',
  g1a: '#6f7d80',
  g1b: '#5a6c72',
  g1c: '#33585a',
  r1a: '#3f4a5c',
  r1b: '#57605c',
  g2a: '#5c6365',
  g2b: '#4c5257',
  g2c: '#6b4a3a',
  r2a: '#3f4852',
  r2b: '#5a6062',
  g3a: '#564446',
  g3b: '#43383f',
  g3c: '#8a3f2a',
  r3a: '#3a3038',
  r3b: '#633f38',
  g4a: '#85807e',
  g4b: '#6c6a74',
  g4c: '#a39a84',
  r4a: '#454a60',
  r4b: '#777a86',
  g5a: '#3c3252',
  g5b: '#2e2a46',
  g5c: '#5a2c56',
  r5a: '#2c2746',
  r5b: '#4a3468',
  g6a: '#596648',
  g6b: '#46583f',
  g6c: '#6a5f38',
  r6a: '#33433a',
  r6b: '#525c38',
  g7a: '#8a8577',
  g7b: '#74756f',
  g7c: '#4f625f',
  r7a: '#5f6468',
  r7b: '#8b8474',
  g8a: '#5c6380',
  g8b: '#4a5074',
  g8c: '#5f7a98',
  r8a: '#30385c',
  r8b: '#5a6690',
  moss: '#465236',
  weed: '#6a6c38',
  rot: '#7c2a44',
  mauve: '#5e4a72',
  wax: '#d6c49a',
  slate: '#565d6c',
  // the patch of color that tells each diver apart
  suitA: '#6f98ff',
  suitP: '#b4e84a',
  suitM: '#a98cff',
  suitB: '#ff94bd',
  suitK: '#ff9c4a',
  suitR: '#f4ecc2',
  suitF: '#9fdcff',
  char: '#23252e',
  accent: '#ffffff',
};
export type RampId = keyof typeof RAMP_DEF;
export const RAMPS = Object.keys(RAMP_DEF) as RampId[];
export const RI = Object.fromEntries(RAMPS.map((k, i) => [k, i])) as Record<RampId, number>;
export const RAMP_HEX: Record<RampId, string> = RAMP_DEF;

type Pair = readonly [number, number];
type V3 = Readonly<Vec3>;
/** A point on a tube, and how thick it is there. */
type Knot = readonly [x: number, y: number, z: number, r: number];
type Geo = G.Geo;
/** How a part is placed, and how it moves. */
export interface PartOpts {
  at?: V3;
  rot?: V3;
  scl?: number | V3;
  /** Hard edges. */
  flat?: Flag;
  /** Glow, 0 to 1. */
  em?: number;
  /** 1: gone when pose z is up. 2: only there when it is 1. 3 and 4: only there when it is 2 or 3. */
  hide?: number;
  sway?: number;
  /** What it turns around, and which way. */
  piv?: V3;
  ax?: V3;
  /** Amplitude and phase. */
  walk?: Pair;
  idle?: Pair;
  pose?: Pair;
  /** How far the poses slide it, along y and z. */
  mv?: Pair;
}
export interface Part {
  geo: Geo;
  ramp: RampId | number;
  o: PartOpts;
}
export type Model = () => Part[];

// ---------- shape helpers ----------
const V = (a: V3 | undefined, d = 0): V3 => a || [d, d, d];
const scale3 = (s: PartOpts['scl']): V3 => (s === undefined ? [1, 1, 1] : typeof s === 'number' ? [s, s, s] : s);
const box = G.box;
const sph = (r: number, a = 10, b = 7) => G.sphere(r, a, b);
const dome = (r: number, a = 12, b = 6, k = 0.5) => G.sphere(r, a, b, 6.2832, Math.PI * k);
const ico = G.ico;
const cyl = (a: number, b: number, h: number, s = 8) => G.cylinder(a, b, h, s);
const cone = (r: number, h: number, s = 7) => G.cylinder(0, r, h, s);
const cap = (r: number, l: number, s = 8) => G.capsule(r, l, 3, s);
const tor = (R: number, r: number, s = 14, arc = 6.2832) => G.torus(R, r, 6, s, arc);
const oct = G.oct;
// A tapering tube through [x, y, z, radius] points: ribs, arches, tentacles.
const tube = (P0: readonly Knot[], seg = 7) => {
  const v: number[] = [],
    nn: number[] = [],
    R = P0.map((p, i) => {
      const a = P0[Math.max(0, i - 1)]!,
        b = P0[Math.min(P0.length - 1, i + 1)]!;
      const t = G.unit(b[0] - a[0], b[1] - a[1], b[2] - a[2]),
        u = G.unit(...G.cross(Math.abs(t[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], t)),
        w = G.cross(t, u);
      return Array.from({ length: seg + 1 }, (_, k): [Vec3, Vec3] => {
        const c = (k / seg) * Math.PI * 2,
          n = u.map((q, j) => q * Math.cos(c) + w[j] * Math.sin(c)) as Vec3;
        return [[p[0] + n[0] * p[3], p[1] + n[1] * p[3], p[2] + n[2] * p[3]], n];
      });
    });
  for (let i = 0; i < R.length - 1; i++)
    for (let k = 0; k < seg; k++)
      for (const q of [R[i][k], R[i][k + 1], R[i + 1][k + 1], R[i][k], R[i + 1][k + 1], R[i + 1][k]]) {
        v.push(...q[0]);
        nn.push(...q[1]);
      }
  return G.soup(v, nn);
};
// Skin over matching outlines, each a ring of [x, y, z]: hulls and jaws.
const loft = (rings: V3[][]) => {
  const v: number[] = [],
    q = (a: V3, b: V3, c: V3, d: V3) => v.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (let i = 0; i < rings.length - 1; i++) {
    const A = rings[i],
      C = rings[i + 1];
    for (let k = 0; k < A.length - 1; k++) q(A[k], A[k + 1], C[k + 1], C[k]);
  }
  return G.soup(v);
};
// A crescent of water: an outline of [distance, height] carried round an arc, thinner and lower toward its ends. rag
// roughens it.
const surf = (line: Pair[], rag = 0, half = 0.75, n = 22) =>
  loft(
    Array.from({ length: n + 1 }, (_, i): V3[] => {
      const a = half * (1 - (2 * i) / n),
        k = Math.sqrt(Math.cos((a / half) * 1.55)),
        r = rag * [1, -0.6, 0.3, -1][i % 4]!;
      return [...line, line[0]!].map(([d, y]) => {
        const at = 1 + (d - 1) * k + r * k;
        return [Math.sin(a) * at, y * k * (1 + r), Math.cos(a) * at];
      });
    }),
  );
// Move a finished set of parts as one piece.
const group = (parts: Part[], at: Vec3, rot: Vec3 = [0, 0, 0]): Part[] =>
  parts.map(({ geo, ramp, o }) => {
    const m = G.placing(V(o.at), V(o.rot), scale3(o.scl)),
      g: Geo = { pos: geo.pos.slice(), nor: (geo.nor ?? G.facet(geo.pos)).slice() };
    for (let i = 0; i < g.pos.length; i += 3) {
      g.pos.set(m.point(g.pos[i], g.pos[i + 1], g.pos[i + 2]), i);
      g.nor!.set(m.normal(g.nor![i], g.nor![i + 1], g.nor![i + 2]), i);
    }
    return { geo: g, ramp, o: { ...o, at, rot, scl: undefined } };
  });
// A fin, blade or armor plate: an outline of [z, y] points that is sharp at the edge and th thick at its middle (c, or the average point).
const fin = (pts: Pair[], th = 0.06, c?: Pair) => {
  const n = pts.length;
  const mid: Pair = c || [pts.reduce((a, q) => a + q[0], 0) / n, pts.reduce((a, q) => a + q[1], 0) / n];
  let ar = 0;
  pts.forEach((q, i) => {
    const r = pts[(i + 1) % n];
    ar += q[0] * r[1] - r[0] * q[1];
  });
  const L = ar < 0 ? pts : [...pts].reverse(),
    v: number[] = [];
  L.forEach((q, i) => {
    const r = L[(i + 1) % n];
    v.push(th / 2, mid[1], mid[0], 0, q[1], q[0], 0, r[1], r[0], -th / 2, mid[1], mid[0], 0, r[1], r[0], 0, q[1], q[0]);
  });
  return G.soup(v);
};
// A part. o: at, rot, scl, flat, em (glow 0-1), hide (1 = gone when pose z is up, 2 = only then), sway, piv, ax, walk:[amp,phase], idle:[amp,phase], pose:[a,b], mv:[y,z]
export const P = (geo: Geo, ramp: RampId | number, o: PartOpts = {}): Part => ({ geo, ramp, o });

/** Floats to a corner: position and normal, then aMat, aPiv, aAxis, aWalk and aPose as the vertex shader names them. */
export const CORNER = 24;
export function build(parts: Part[]) {
  const out = new Float32Array(parts.reduce((a, p) => a + p.geo.pos.length / 3, 0) * CORNER);
  let j = 0;
  for (const { geo, ramp, o } of parts) {
    const s = scale3(o.scl),
      t = V(o.at),
      m = G.placing(t, V(o.rot), s),
      flip = s[0] * s[1] * s[2] < 0,
      p = geo.pos,
      n = o.flat ? G.facet(p) : geo.nor!,
      R = typeof ramp === 'number' ? ramp : RI[ramp],
      same = [
        R,
        o.em || 0,
        o.hide || 0,
        o.sway || 0,
        ...(o.piv || t),
        ...(o.ax || [1, 0, 0]),
        ...(o.walk || [0, 0]),
        ...(o.idle || [0, 0]),
        ...(o.pose || [0, 0]),
        ...(o.mv || [0, 0]),
      ];
    if (R === undefined) throw Error('no ramp ' + ramp);
    for (let k = 0; k < p.length / 3; k++, j += CORNER) {
      const i = 3 * (flip ? k - (k % 3) + [0, 2, 1][k % 3] : k);
      out.set(m.point(p[i], p[i + 1], p[i + 2]), j);
      out.set(m.normal(n[i], n[i + 1], n[i + 2]), j + 3);
      out.set(same, j + 6);
    }
  }
  return G.weld(out, CORNER);
}
/** Both sides: once with 1, once with -1. */
const mir = (f: (s: number) => Part[]) => [...f(1), ...f(-1)];
const PI = Math.PI,
  X: Vec3 = [1, 0, 0],
  Y: Vec3 = [0, 1, 0],
  Z: Vec3 = [0, 0, 1];

// ---------- player classes ----------
const legs = (r: RampId, w = 0.2, h = 0.42, foot: RampId = 'black') =>
  mir(s => [
    P(cap(0.13, h * 0.5), r, {
      at: [w * s, h * 0.5 + 0.06, 0],
      piv: [w * s, h + 0.1, 0],
      ax: X,
      walk: [0.85, s > 0 ? 0 : PI],
    }),
    P(box(0.26, 0.16, 0.38), foot, {
      at: [w * s, 0.08, 0.07],
      piv: [w * s, h + 0.1, 0],
      ax: X,
      walk: [0.85, s > 0 ? 0 : PI],
    }),
  ]);
// Shared body parts. F: a sharp plate. Q: a plate facing forward. limb: thigh, shin, knee plate, shaped boot.
const F = (pts: Pair[], th: number, ramp: RampId, o?: PartOpts) => P(fin(pts, th), ramp, { flat: 1, ...o }),
  FWD: Vec3 = [0, PI / 2, 0],
  TUBE: Vec3 = [PI / 2, 0, 0];
const Q = (pts: Pair[], th: number, ramp: RampId, at: Vec3, o?: PartOpts) => F(pts, th, ramp, { at, rot: FWD, ...o });
const limb = (suit: RampId, shin: RampId, plate: RampId, boot: RampId, w = 0.19, k = 1, sw = 0.85) =>
  mir(s => {
    const o: PartOpts = { piv: [w * s, 0.74, 0], ax: X, walk: [sw, s > 0 ? 0 : PI] };
    return [
      P(cap(0.13 * k, 0.2, 10), suit, { at: [w * s, 0.6, 0], ...o }),
      P(cyl(0.125 * k, 0.1 * k, 0.36, 10), shin, { at: [w * s, 0.31, 0], ...o }),
      F(
        [
          [-0.09, -0.16],
          [0.09, -0.16],
          [0.13, 0.04],
          [0, 0.2],
          [-0.13, 0.04],
        ],
        0.15 * k,
        plate,
        { at: [w * s, 0.4, 0.1 * k], rot: FWD, ...o },
      ),
      P(cap(0.105 * k, 0.16, 10), boot, { at: [w * s, 0.11, 0.09], rot: TUBE, ...o }),
      P(box(0.23 * k, 0.06, 0.4), 'black', { at: [w * s, 0.03, 0.08], ...o }),
    ];
  });
const hose = (ramp: RampId, x: number, y: number, z: number, r: number, rot: Vec3, arc = PI, th = 0.035) =>
  P(tor(r, th, 12, arc), ramp, { at: [x, y, z], rot });
const anchorParts = (o: PartOpts = {}, k = 1) => {
  const at = (x: number, y: number, z: number): PartOpts => ({
    ...o,
    at: [x * k + (o.at?.[0] || 0), y * k + (o.at?.[1] || 0), z * k + (o.at?.[2] || 0)],
  });
  return [
    // lies along +z
    P(cyl(0.1 * k, 0.13 * k, 1.9 * k, 7), 'steel', { ...at(0, 0, 1.0), rot: [PI / 2, 0, 0] }),
    P(tor(0.2 * k, 0.06 * k, 10), 'brass', { ...at(0, 0, -0.12), rot: [PI / 2, 0, 0] }),
    P(cyl(0.07 * k, 0.07 * k, 1.0 * k, 6), 'iron', { ...at(0, 0, 0.3), rot: [0, 0, PI / 2] }),
    P(tor(0.72 * k, 0.13 * k, 14, PI), 'steel', { ...at(0, 0, 1.3), rot: [PI / 2, 0, 0] }),
    ...mir(s => [
      F(
        [
          [-0.52, 0.1],
          [-0.02, -0.22],
          [0.12, 0.02],
          [0.02, 0.3],
        ].map(q => [q[0] * k, q[1] * k]),
        0.2 * k,
        'steel',
        { ...at(0.72 * s, 0, 1.26), rot: [0, 0, (-s * PI) / 2] },
      ),
    ]),
    P(cone(0.16 * k, 0.34 * k, 5), 'red', { ...at(0, 0, 2.12), rot: [PI / 2, 0, 0] }),
  ];
};
/** A ship's wheel that faces you, R to the rim. */
const shipwheel = (R: number): Part[] => [
  P(tor(R * 0.72, 0.065, 16), 'wood'),
  P(tor(R * 0.72, 0.03, 16), 'brass', { at: [0, 0, 0.06], em: 0.3 }),
  P(cyl(0.15, 0.15, 0.16, 9), 'brass', { rot: TUBE, em: 0.3 }),
  ...[0, 1, 2, 3].map(i => P(cyl(0.035, 0.035, R * 2.1, 5), 'wood', { rot: [0, 0, (i * PI) / 4] })),
  ...Array.from({ length: 8 }, (_, i) => P(sph(0.075, 6, 4), 'red', { at: [Math.sin((i * PI) / 4) * R * 1.05, Math.cos((i * PI) / 4) * R * 1.05, 0], em: 0.5 })),
];
/** Everything the view can draw by name, besides items and props. */
export type ModelId =
  | ClassId
  | Exclude<EnemyId, 'gazer'> // the great eye is drawn as the stage's landmark
  | ThingKind
  | 'gaffhook'
  | 'breaker'
  | 'foam'
  | 'crabling'
  | 'king'
  | 'weapon'
  | 'mound'
  | 'wheel'
  | 'spike'
  | 'weedbed'
  | 'toppler'
  | 'seamine'
  | 'chime'
  | 'carrion'
  | 'tent'
  | 'lock'
  | 'crystal'
  | 'shot'
  | 'bolt'
  | 'fish'
  | 'flaskp'
  | 'coin'
  | 'chunk';
export const MODELS: Record<ModelId, Model> = {
  // Hull breaker: three-port brass helmet, bolted plates, belt-fed rotary rivet cannon.
  riveter: () => {
    const gun: PartOpts = { mv: [0, -0.18] },
      G = (geo: Geo, ramp: RampId, x: number, y: number, z: number, o?: PartOpts) =>
        P(geo, ramp, { at: [0.2 + x, 0.95 + y, z], ...gun, ...o });
    return [
      ...limb('brown', 'steel', 'brass', 'iron', 0.2, 1.12),
      P(cyl(0.36, 0.27, 0.52, 14), 'steel', { at: [0, 0.98, 0], scl: [1, 1, 0.84] }),
      P(cyl(0.3, 0.31, 0.13, 14), 'brown', { at: [0, 0.72, 0], scl: [1, 1, 0.9] }),
      Q(
        [
          [-0.1, -0.05],
          [0.1, -0.05],
          [0.1, 0.05],
          [-0.1, 0.05],
        ],
        0.1,
        'brass',
        [0, 0.72, 0.27],
      ),
      ...mir(s => [
        P(box(0.12, 0.17, 0.11), 'iron', { at: [0.21 * s, 0.69, 0.2], rot: [0, 0.5 * s, 0] }),
        P(box(0.07, 0.5, 0.05), 'brown', { at: [0.15 * s, 1.0, 0.29], rot: [-0.1, 0, 0] }),
      ]),
      // collar and helmet
      P(cyl(0.27, 0.36, 0.14, 16), 'brass', { at: [0, 1.25, 0] }),
      P(tor(0.31, 0.04, 18), 'copper', { at: [0, 1.24, 0], rot: TUBE }),
      ...[0, 1, 2, 3, 4, 5, 6, 7].map(i =>
        P(sph(0.035, 6, 5), 'cream', {
          at: [Math.sin(i * 0.785 + 0.39) * 0.33, 1.28, Math.cos(i * 0.785 + 0.39) * 0.33],
        }),
      ),
      P(sph(0.31, 18, 14), 'brass', { at: [0, 1.52, 0], scl: [1, 1.04, 1] }),
      P(cyl(0.205, 0.225, 0.1, 16), 'copper', { at: [0, 1.52, 0.27], rot: TUBE }),
      P(cyl(0.165, 0.165, 0.05, 16), 'cyan', { at: [0, 1.52, 0.315], rot: TUBE, em: 0.85 }),
      ...[-0.07, 0.07].map(x => P(box(0.028, 0.33, 0.035), 'copper', { at: [x, 1.52, 0.345] })),
      P(box(0.33, 0.028, 0.035), 'copper', { at: [0, 1.55, 0.345] }),
      F(
        [
          [0.16, -0.02],
          [0.2, 0.05],
          [-0.08, 0.13],
          [-0.2, 0.02],
          [-0.1, -0.03],
        ],
        0.07,
        'suitR',
        { at: [0, 1.83, 0.0] },
      ),
      ...mir(s => [
        P(cyl(0.1, 0.12, 0.08, 12), 'copper', { at: [0.29 * s, 1.54, 0.04], rot: [0, 0, PI / 2] }),
        P(cyl(0.07, 0.07, 0.03, 12), 'cyan', { at: [0.34 * s, 1.54, 0.04], rot: [0, 0, PI / 2], em: 0.7 }),
      ]),
      P(cyl(0.055, 0.07, 0.14, 10), 'iron', { at: [-0.2, 1.8, 0.16], rot: TUBE }),
      P(cyl(0.05, 0.05, 0.03, 10), 'yellow', { at: [-0.2, 1.8, 0.24], rot: TUBE, em: 1 }),
      // tanks
      ...mir(s => [
        P(cap(0.125, 0.36, 11), 'steel', { at: [0.14 * s, 1.04, -0.36] }),
        P(cyl(0.06, 0.06, 0.1, 8), 'brass', { at: [0.14 * s, 1.38, -0.36] }),
        P(cyl(0.132, 0.132, 0.05, 11), 'suitR', { at: [0.14 * s, 1.14, -0.36] }),
        hose('black', 0.15 * s, 1.38, -0.2, 0.15, [0, PI / 2, 0], PI),
      ]),
      // plates and arms
      ...mir(s => [
        F(
          [
            [0.2, -0.12],
            [0.17, 0.08],
            [0, 0.17],
            [-0.17, 0.08],
            [-0.2, -0.12],
          ],
          0.24,
          'suitR',
          { at: [0.41 * s, 1.17, 0], rot: [0, 0, -0.5 * s] },
        ),
        F(
          [
            [0.16, -0.08],
            [0, 0.08],
            [-0.16, -0.08],
          ],
          0.2,
          'copper',
          { at: [0.47 * s, 1.04, 0], rot: [0, 0, -0.35 * s] },
        ),
      ]),
      P(cap(0.105, 0.18, 10), 'steel', { at: [0.44, 1.0, 0.1], rot: [0.6, 0, 0] }),
      P(cyl(0.1, 0.12, 0.24, 10), 'brown', { at: [0.42, 0.9, 0.3], rot: [1.3, 0, -0.2], ...gun }),
      P(cap(0.105, 0.2, 10), 'steel', { at: [-0.38, 1.0, 0.16], rot: [0.9, 0, 0.3] }),
      P(cyl(0.1, 0.12, 0.26, 10), 'brown', { at: [-0.24, 0.9, 0.4], rot: [1.3, 0, 0.7] }),
      P(sph(0.1, 9, 7), 'iron', { at: [-0.06, 0.88, 0.55], ...gun }),
      // cannon
      G(box(0.25, 0.27, 0.44), 'iron', 0, 0, 0.46),
      G(box(0.27, 0.06, 0.3), 'suitR', 0, 0.13, 0.44),
      G(box(0.06, 0.1, 0.2), 'steel', 0, 0.2, 0.5),
      ...[0.6, 0.5].map(z => G(box(0.28, 0.04, 0.035), 'suitR', 0, 0.02, z, { em: 0.9 })),
      G(cyl(0.17, 0.17, 0.1, 14), 'steel', 0, 0, 0.74, { rot: TUBE }),
      ...[0, 1, 2, 3, 4].map(i =>
        G(cyl(0.042, 0.042, 0.56, 8), 'steel', Math.sin(i * 1.257) * 0.095, Math.cos(i * 1.257) * 0.095, 1.05, {
          rot: TUBE,
        }),
      ),
      G(cyl(0.045, 0.045, 0.5, 8), 'black', 0, 0, 1.02, { rot: TUBE }),
      G(cyl(0.155, 0.155, 0.06, 14), 'suitR', 0, 0, 1.12, { rot: TUBE }),
      G(cyl(0.15, 0.15, 0.05, 14), 'iron', 0, 0, 1.3, { rot: TUBE }),
      G(cyl(0.17, 0.17, 0.16, 14), 'brass', -0.02, -0.22, 0.48, { rot: [0, 0, PI / 2] }),
      G(cyl(0.1, 0.1, 0.18, 10), 'copper', -0.02, -0.22, 0.48, { rot: [0, 0, PI / 2] }),
    ];
  },
  // Drowned knight: great helm, stacked pauldrons, chain across the chest, torn cape.
  anchor: () => {
    const arm: PartOpts = { piv: [0, 1, 0], ax: Y, pose: [1.5, 0], hide: 3 },
      // at rest: the anchor over one shoulder, tipped upright by pose b as it goes up there
      rest: PartOpts = { piv: [0.52, 1.5, 0], ax: X, pose: [0, 1], walk: [0.045, 0], idle: [0.012, 0], hide: 1 },
      free: PartOpts = { piv: [-0.58, 1.28, 0], ax: X, walk: [0.55, 0], idle: [0.03, 0], hide: 1 },
      smash: PartOpts = { piv: [0, 1.15, 0], ax: X, pose: [0, -1], hide: 4 },
      held = (o: PartOpts) => [
        P(cap(0.13, 0.22, 10), 'navy', { at: [0.6, 1.06, 0.1], rot: [0.7, 0, 0], ...o }),
        P(cyl(0.16, 0.12, 0.28, 10), 'steel', { at: [0.58, 0.96, 0.34], rot: [1.3, 0, 0], ...o }),
        P(sph(0.15, 10, 7), 'brass', { at: [0.48, 0.93, 0.52], ...o }),
        P(cap(0.13, 0.26, 10), 'navy', { at: [-0.46, 1.03, 0.26], rot: [1.0, 0, 0.4], ...o }),
        P(cyl(0.15, 0.12, 0.28, 10), 'steel', { at: [-0.24, 0.96, 0.46], rot: [1.3, 0, 0.95], ...o }),
        P(sph(0.14, 10, 7), 'brass', { at: [0.02, 0.95, 0.56], ...o }),
        ...anchorParts({ at: [0.3, 0.95, 0.42], ...o }, 0.92),
      ],
      D = Math.SQRT1_2;
    return [
      ...limb('iron', 'steel', 'steel', 'iron', 0.24, 1.32),
      P(cyl(0.5, 0.34, 0.6, 14), 'navy', { at: [0, 1.06, 0], scl: [1, 1, 0.78] }),
      Q(
        [
          [-0.3, -0.3],
          [0.3, -0.3],
          [0.38, 0.1],
          [0.24, 0.26],
          [-0.24, 0.26],
          [-0.38, 0.1],
        ],
        0.3,
        'steel',
        [0, 1.14, 0.27],
      ),
      Q(
        [
          [-0.05, -0.24],
          [0.05, -0.24],
          [0.07, 0.2],
          [-0.07, 0.2],
        ],
        0.1,
        'suitA',
        [0, 1.13, 0.42],
      ),
      // chain slung over one shoulder
      ...[0, 1, 2, 3, 4, 5, 6].map(i =>
        P(tor(0.066, 0.022, 9), i % 2 ? 'brass' : 'iron', {
          at: [-0.33 + i * 0.11, 1.38 - i * 0.1, 0.4 - Math.abs(i - 3) * 0.03],
          rot: [i % 2 ? 0.9 : 0, i % 2 ? 0.6 : 0, 0.8],
        }),
      ),
      P(cyl(0.38, 0.4, 0.14, 14), 'suitA', { at: [0, 0.73, 0], scl: [1, 1, 0.86] }),
      Q(
        [
          [-0.12, -0.09],
          [0.12, -0.09],
          [0.15, 0.03],
          [0, 0.12],
          [-0.15, 0.03],
        ],
        0.12,
        'brass',
        [0, 0.73, 0.36],
      ),
      Q(
        [
          [-0.17, 0.2],
          [0.17, 0.2],
          [0.13, -0.2],
          [0.04, -0.12],
          [-0.04, -0.27],
          [-0.13, -0.16],
        ],
        0.06,
        'suitA',
        [0, 0.5, 0.33],
        { sway: 0.12 },
      ),
      ...mir(s => [
        F(
          [
            [0.18, 0.16],
            [-0.18, 0.16],
            [-0.14, -0.14],
            [0.02, -0.2],
            [0.16, -0.12],
          ],
          0.1,
          'steel',
          { at: [0.37 * s, 0.6, 0], rot: [0, 0, 0.2 * s] },
        ),
      ]),
      // cape
      Q(
        [
          [-0.36, 0.5],
          [0.36, 0.5],
          [0.46, -0.32],
          [0.26, -0.2],
          [0.12, -0.48],
          [-0.06, -0.26],
          [-0.24, -0.52],
          [-0.44, -0.3],
        ],
        0.1,
        'crimson',
        [0, 0.82, -0.42],
        { rot: [0.16, PI / 2, 0], sway: 0.2 },
      ),
      // great helm
      P(cyl(0.25, 0.29, 0.36, 14), 'iron', { at: [0, 1.55, 0.02] }),
      P(dome(0.255, 14, 7), 'iron', { at: [0, 1.72, 0.02], scl: [1, 0.72, 1] }),
      P(cyl(0.31, 0.36, 0.1, 14), 'steel', { at: [0, 1.36, 0] }),
      Q(
        [
          [-0.23, 0.03],
          [0, -0.02],
          [0.23, 0.03],
          [0.23, 0.09],
          [0, 0.06],
          [-0.23, 0.09],
        ],
        0.05,
        'yellow',
        [0, 1.55, 0.27],
        { em: 1 },
      ),
      Q(
        [
          [-0.035, -0.2],
          [0.035, -0.2],
          [0.05, 0.24],
          [0, 0.3],
          [-0.05, 0.24],
        ],
        0.1,
        'steel',
        [0, 1.55, 0.3],
      ),
      ...mir(s => [
        Q(
          [
            [-0.09, -0.12],
            [0.06, -0.12],
            [0.1, 0.03],
            [-0.09, 0.0],
          ],
          0.08,
          'steel',
          [0.13 * s, 1.45, 0.25],
          { rot: [0, PI / 2 + 0.5 * s, 0] },
        ),
        F(
          [
            [0.05, -0.05],
            [0.12, 0.16],
            [-0.02, 0.36],
            [-0.05, 0.12],
            [-0.1, -0.03],
          ],
          0.08,
          'bone',
          { at: [0.27 * s, 1.68, 0], rot: [0, 0, -0.7 * s] },
        ),
      ]),
      F(
        [
          [0.24, -0.02],
          [0.16, 0.12],
          [-0.08, 0.2],
          [-0.34, 0.08],
          [-0.28, -0.08],
        ],
        0.06,
        'suitA',
        { at: [0, 1.9, 0], idle: [0.04, 0], ax: X, piv: [0, 1.85, 0] },
      ),
      // pauldrons: three stacked shells and barnacles
      ...mir(s => [
        ...[0, 1, 2].map(i =>
          P(dome(0.33 - i * 0.035, 14, 6), i === 1 ? 'suitA' : 'steel', {
            at: [(0.5 + i * 0.045) * s, 1.37 - i * 0.1, 0],
            rot: [0, 0, -0.55 * s - i * 0.12 * s],
            scl: [1, 0.74, 1.02],
          }),
        ),
        F(
          [
            [0.1, 0],
            [0, 0.24],
            [-0.1, 0],
          ],
          0.1,
          'steel',
          { at: [0.58 * s, 1.58, 0], rot: [0, 0, -0.5 * s] },
        ),
      ]),
      ...(
        [
          [-0.6, 1.55, 0.16],
          [-0.7, 1.46, 0.1],
          [0.66, 1.5, -0.14],
        ] as const
      ).map(q => P(cyl(0.025, 0.055, 0.06, 7), 'cream', { at: q })),
      P(cap(0.13, 0.2, 10), 'navy', { at: [0.64, 1.1, 0.16], rot: [1.0, 0, 0], ...rest }),
      P(cyl(0.12, 0.16, 0.28, 10), 'steel', { at: [0.6, 1.12, 0.4], rot: [0.9, 0, 0.15], ...rest }),
      P(sph(0.16, 10, 7), 'brass', { at: [0.54, 1.27, 0.56], ...rest }),
      ...group(anchorParts(rest, 0.92), [0.54, 1.2, 0.68], [PI + 0.62, 0, 0]),
      P(cap(0.13, 0.24, 10), 'navy', { at: [-0.62, 1.06, 0], rot: [0, 0, -0.12], ...free }),
      P(cyl(0.13, 0.18, 0.28, 10), 'steel', { at: [-0.65, 0.84, 0.05], rot: [-0.25, 0, -0.08], ...free }),
      P(sph(0.16, 10, 7), 'brass', { at: [-0.66, 0.66, 0.1], ...free }),
      // both hands on the anchor: swung about the spine (pose a) or brought down overhead (pose b); fists shown while it is thrown
      ...held(arm),
      ...held(smash),
      ...mir(s => {
        const m: PartOpts = { hide: 2, mv: s > 0 ? [0, 0.6] : [0, 0] };
        return [
          P(cap(0.13, 0.24, 10), 'navy', { at: [0.58 * s, 1.03, 0.16], rot: [0.9, 0, 0], ...m }),
          P(cyl(0.18, 0.13, 0.28, 10), 'steel', { at: [0.53 * s, 0.97, 0.38], rot: [1.4, 0, 0], ...m }),
          P(sph(0.2, 11, 8), 'brass', { at: [0.5 * s, 0.96, 0.58], scl: [1, 0.9, 1.1], ...m }),
          ...[-0.09, 0, 0.09].map(x =>
            F(
              [
                [0.13, 0],
                [-0.04, 0.07],
                [-0.04, -0.07],
              ],
              0.07,
              'steel',
              { at: [0.5 * s + x, 0.99, 0.78], ...m },
            ),
          ),
        ];
      }),
    ];
  },
  // Plague alchemist: beaked gas mask, jellyfish mantle, split coat, glowing tanks and vials.
  plume: () => {
    const R1: PartOpts = { piv: [0.34, 1.16, 0], ax: X, pose: [-1.6, 0] },
      L1: PartOpts = { piv: [-0.34, 1.16, 0], ax: X, pose: [0, -1.4] };
    return [
      ...limb('black', 'indigo', 'violet', 'brown', 0.14, 0.9),
      P(cyl(0.27, 0.19, 0.5, 13), 'indigo', { at: [0, 0.98, 0], scl: [1, 1, 0.82] }),
      P(cyl(0.21, 0.23, 0.08, 12), 'brass', { at: [0, 0.75, 0], scl: [1, 1, 0.88] }),
      // coat: five panels that sway
      ...[-2.3, -1.45, 1.45, 2.3, PI].map((a, i) =>
        F(
          [
            [-0.1, 0.28],
            [0.1, 0.28],
            [0.2, -0.22],
            [0.05, -0.34],
            [-0.18, -0.26],
          ],
          0.07,
          i % 2 ? 'indigo' : 'violet',
          { at: [Math.sin(a) * 0.27, 0.5, Math.cos(a) * 0.25], rot: [0, a + PI / 2, 0], sway: 0.22 },
        ),
      ),
      ...mir(s => [
        F(
          [
            [-0.08, 0.28],
            [0.09, 0.28],
            [0.12, -0.3],
            [-0.1, -0.18],
          ],
          0.06,
          'indigo',
          { at: [0.2 * s, 0.5, 0.2], rot: [0, 0.55 * s + PI / 2, 0], sway: 0.16 },
        ),
      ]),
      // mantle: a jellyfish bell with a lit rim and tendrils
      P(dome(0.4, 18, 7), 'violet', { at: [0, 1.1, 0], scl: [1, 0.62, 0.95] }),
      P(tor(0.385, 0.032, 20), 'suitP', { at: [0, 1.11, 0], rot: TUBE, scl: [1, 0.95, 1], em: 0.9 }),
      ...[0.6, 1.5, 2.4, 3.14, 3.9, 4.8, 5.7].map((a, i) =>
        P(cone(0.032, 0.36 + (i % 3) * 0.08, 6), i % 2 ? 'suitP' : 'violet', {
          at: [Math.sin(a) * 0.37, 0.92 - (i % 3) * 0.03, Math.cos(a) * 0.35],
          rot: [PI, 0, 0],
          em: i % 2 ? 0.7 : 0,
          sway: 0.3,
        }),
      ),
      // hood and mask
      P(sph(0.27, 16, 12), 'indigo', { at: [0, 1.47, -0.04], scl: [1, 1.06, 1.06] }),
      P(sph(0.2, 14, 10), 'black', { at: [0, 1.45, 0.11] }),
      F(
        [
          [-0.08, 0.1],
          [0.14, 0.08],
          [0.36, -0.03],
          [0.56, -0.24],
          [0.3, -0.15],
          [0.08, -0.12],
          [-0.08, -0.1],
        ],
        0.19,
        'brown',
        { at: [0, 1.42, 0.22] },
      ),
      ...[0.1, 0.2, 0.3].map((z, i) =>
        P(tor(0.075 - i * 0.018, 0.014, 10), 'brass', {
          at: [0, 1.41 - i * i * 0.018, 0.22 + z],
          rot: [0.25 + i * 0.12, 0, 0],
        }),
      ),
      P(cyl(0.43, 0.46, 0.035, 20), 'indigo', { at: [0, 1.66, -0.04], rot: [0.1, 0, 0.06] }),
      P(cyl(0.2, 0.25, 0.24, 14), 'indigo', { at: [0.0, 1.78, -0.06], rot: [-0.06, 0, 0.06] }),
      P(cyl(0.252, 0.258, 0.06, 14), 'suitP', { at: [0, 1.7, -0.05], rot: [0.0, 0, 0.06], em: 0.6 }),
      P(cyl(0.19, 0.2, 0.03, 14), 'violet', { at: [-0.01, 1.9, -0.07], rot: [-0.06, 0, 0.06] }),
      ...mir(s => [
        P(cyl(0.088, 0.1, 0.08, 13), 'iron', { at: [0.115 * s, 1.5, 0.26], rot: [PI / 2, 0, -0.35 * s] }),
        P(cyl(0.058, 0.058, 0.03, 13), 'suitP', { at: [0.127 * s, 1.5, 0.31], rot: [PI / 2, 0, -0.35 * s], em: 1 }),
        P(cyl(0.07, 0.07, 0.13, 10), 'copper', { at: [0.19 * s, 1.35, 0.22], rot: [1.2, 0, -0.9 * s] }),
      ]),
      // tanks
      ...mir(s => [
        P(cyl(0.115, 0.115, 0.5, 12), 'toxic', { at: [0.14 * s, 1.08, -0.4], em: 0.8 }),
        ...[0.82, 1.08, 1.34].map(y => P(cyl(0.128, 0.128, 0.05, 12), 'brass', { at: [0.14 * s, y, -0.4] })),
        P(dome(0.12, 12, 5), 'copper', { at: [0.14 * s, 1.36, -0.4] }),
        hose('black', 0.16 * s, 1.38, -0.2, 0.2, [0, PI / 2 + 0.25 * s, 0], PI, 0.03),
      ]),
      // bandolier of vials
      ...[0, 1, 2, 3].map(i =>
        P(cap(0.034, 0.08, 7), (['toxic', 'pink', 'toxic', 'cyan'] as const)[i]!, {
          at: [-0.17 + i * 0.11, 1.03 - i * 0.07, 0.245 - Math.abs(i - 1.5) * 0.02],
          rot: [0, 0, -0.5],
          em: 0.85,
        }),
      ),
      // throwing arm with flask, gust arm with nozzle
      P(cap(0.075, 0.2, 9), 'indigo', { at: [0.37, 1.05, 0.08], rot: [0.6, 0, 0.1], ...R1 }),
      P(cone(0.13, 0.32, 10), 'violet', { at: [0.38, 0.95, 0.28], rot: [-PI / 2 + 0.3, 0, 0], ...R1 }),
      P(sph(0.06, 8, 6), 'black', { at: [0.38, 0.92, 0.44], ...R1 }),
      P(sph(0.13, 13, 10), 'toxic', { at: [0.38, 0.95, 0.57], em: 0.95, ...R1 }),
      P(cyl(0.04, 0.05, 0.12, 9), 'glass', { at: [0.38, 1.1, 0.57], ...R1 }),
      P(cyl(0.05, 0.05, 0.05, 9), 'wood', { at: [0.38, 1.17, 0.57], ...R1 }),
      P(cap(0.075, 0.2, 9), 'indigo', { at: [-0.37, 1.05, 0.08], rot: [0.6, 0, -0.1], ...L1 }),
      P(cone(0.13, 0.3, 10), 'violet', { at: [-0.38, 0.95, 0.28], rot: [-PI / 2 + 0.3, 0, 0], ...L1 }),
      P(cyl(0.055, 0.055, 0.2, 9), 'iron', { at: [-0.38, 0.92, 0.46], rot: TUBE, ...L1 }),
      P(cyl(0.12, 0.05, 0.14, 12), 'copper', { at: [-0.38, 0.92, 0.6], rot: TUBE, ...L1 }),
      P(cyl(0.09, 0.09, 0.02, 12), 'suitP', { at: [-0.38, 0.92, 0.665], rot: TUBE, em: 0.8, ...L1 }),
    ];
  },
  // Wreck cutter: a bundle of lit magnesium rods across the back, a tall welding mask with one burning slit, a split
  // leather coat, and a torch as long as an arm.
  flare: () => {
    const R1: PartOpts = { mv: [0, -0.06] },
      L1: PartOpts = { piv: [-0.36, 1.16, 0], ax: X, pose: [0, -1.4], walk: [0.25, 0] },
      G = (geo: Geo, ramp: RampId, y: number, z: number, o?: PartOpts) => P(geo, ramp, { at: [0.36, 0.95 + y, z], rot: TUBE, ...R1, ...o });
    return [
      ...limb('black', 'iron', 'suitF', 'black', 0.18, 1.05),
      P(cyl(0.36, 0.21, 0.54, 13), 'iron', { at: [0, 1.0, 0], scl: [1, 1, 0.8] }),
      P(cyl(0.25, 0.27, 0.1, 12), 'suitF', { at: [0, 0.74, 0], scl: [1, 1, 0.88] }),
      P(box(0.14, 0.13, 0.08), 'white', { at: [0, 0.74, 0.25], em: 0.6 }),
      // coat: long split tails, scorched at the hem
      ...[-2.5, -1.75, 1.75, 2.5, PI].flatMap(a => {
        const at = (r: number, y: number): PartOpts => ({ at: [Math.sin(a) * r, y, Math.cos(a) * r * 0.9], rot: [0, a + PI / 2, 0], sway: 0.24 });
        return [
          F(
            [
              [-0.11, 0.3],
              [0.11, 0.3],
              [0.25, -0.3],
              [0.02, -0.4],
              [-0.21, -0.26],
            ],
            0.08,
            'brown',
            at(0.3, 0.48),
          ),
          F(
            [
              [-0.17, 0.05],
              [0.2, 0.05],
              [0.24, -0.05],
              [0.02, -0.13],
              [-0.2, -0.02],
            ],
            0.09,
            'suitF',
            { ...at(0.33, 0.22), em: 0.55 },
          ),
        ];
      }),
      // chest: a crossed harness round a lit gauge
      ...mir(s => [P(box(0.08, 0.56, 0.06), 'brown', { at: [0.02 * s, 1.03, 0.28], rot: [-0.08, 0, 0.62 * s] })]),
      P(cyl(0.12, 0.12, 0.07, 12), 'brass', { at: [0, 1.04, 0.32], rot: TUBE }),
      P(cyl(0.08, 0.08, 0.05, 12), 'suitF', { at: [0, 1.04, 0.36], rot: TUBE, em: 1 }),
      // a bundle of rods as thick as an arm, slung across the back and burning at the top
      ...[
        [-0.17, 0, 1.5],
        [0.02, -0.09, 1.86],
        [0.19, 0.02, 1.64],
      ].flatMap(([o, z, l]) => {
        const A = -0.62,
          on = (d: number): PartOpts => ({
            at: [-0.3 + Math.cos(A) * o! + Math.sin(-A) * d, 0.52 + Math.sin(-A) * -o! + Math.cos(A) * d, -0.42 + z!],
            rot: [0, 0, A],
          });
        return [
          P(cyl(0.09, 0.09, l! * 0.62, 9), 'iron', on(l! * 0.31)),
          P(cyl(0.085, 0.09, l! * 0.26, 9), 'suitF', { ...on(l! * 0.75), em: 0.8 }),
          P(ico(0.13, 0), 'white', { ...on(l! * 0.92), flat: 1, em: 1 }),
        ];
      }),
      ...[0.35, 0.75].map(d =>
        P(box(0.56, 0.1, 0.3), 'brown', { at: [-0.3 + Math.sin(0.62) * d, 0.52 + Math.cos(0.62) * d, -0.42], rot: [0, 0, -0.62] }),
      ),
      // hood, and a mask like a furnace door
      P(sph(0.28, 14, 11), 'black', { at: [0, 1.5, -0.03] }),
      Q(
        [
          [-0.1, -0.36],
          [0.1, -0.36],
          [0.24, -0.08],
          [0.27, 0.2],
          [0.13, 0.33],
          [-0.13, 0.33],
          [-0.27, 0.2],
          [-0.24, -0.08],
        ],
        0.15,
        'steel',
        [0, 1.51, 0.21],
      ),
      P(box(0.42, 0.13, 0.06), 'black', { at: [0, 1.58, 0.28] }),
      P(box(0.36, 0.075, 0.06), 'white', { at: [0, 1.58, 0.3], em: 1 }),
      ...[-0.08, 0, 0.08].map(x => P(box(0.03, 0.16, 0.04), 'black', { at: [x, 1.35, 0.29] })),
      ...mir(s => [P(cyl(0.08, 0.08, 0.07, 10), 'suitF', { at: [0.29 * s, 1.55, 0.04], rot: [0, 0, PI / 2], em: 0.4 })]),
      // shoulders: one great plate, one bare
      F(
        [
          [0.24, -0.16],
          [0.27, 0.06],
          [0.06, 0.24],
          [-0.2, 0.14],
          [-0.24, -0.16],
        ],
        0.32,
        'suitF',
        { at: [-0.45, 1.2, 0], rot: [0, 0, 0.5] },
      ),
      P(dome(0.16, 12, 5), 'steel', { at: [0.38, 1.18, 0], rot: [0, 0, -0.5] }),
      P(cap(0.1, 0.2, 9), 'iron', { at: [0.42, 1.02, 0.1], rot: [0.6, 0, 0], ...R1 }),
      P(cyl(0.1, 0.14, 0.28, 9), 'brown', { at: [0.39, 0.93, 0.31], rot: [1.3, 0, -0.1], ...R1 }),
      P(cap(0.1, 0.2, 9), 'iron', { at: [-0.43, 1.0, 0.08], rot: [0.5, 0, 0], ...L1 }),
      P(cyl(0.1, 0.14, 0.28, 9), 'brown', { at: [-0.41, 0.88, 0.26], rot: [1.1, 0, 0.2], ...L1 }),
      P(sph(0.1, 9, 7), 'black', { at: [-0.39, 0.82, 0.4], ...L1 }),
      // the torch
      G(cyl(0.075, 0.09, 0.56, 10), 'brass', 0, 0.62),
      ...[0.48, 0.62, 0.76].map(z => G(cyl(0.105, 0.105, 0.04, 10), 'iron', 0, z)),
      G(cyl(0.04, 0.04, 0.44, 8), 'copper', 0.12, 0.64),
      G(cyl(0.15, 0.08, 0.2, 12), 'steel', 0, 0.98),
      G(cyl(0.11, 0.11, 0.05, 12), 'white', 0, 1.08, { em: 1 }),
      hose('black', 0.36, 1.02, 0.0, 0.36, [0, PI / 2, 0], PI, 0.04),
    ];
  },
  // Swordfish duelist: long bill, sail crest, countershaded armor, crescent tail for a coat, curved blade.
  marlin: () => {
    const F = (pts: Pair[], th: number, ramp: RampId, o?: PartOpts) => P(fin(pts, th), ramp, { flat: 1, ...o }),
      arm: PartOpts = { piv: [0, 1, 0], ax: Y, pose: [1.5, 0] },
      off: PartOpts = { piv: [-0.3, 1.22, 0], ax: X, walk: [0.5, 0], pose: [0, -1.5] };
    return [
      ...mir(s => {
        const o: PartOpts = { piv: [0.15 * s, 0.74, 0], ax: X, walk: [0.85, s > 0 ? 0 : PI] };
        return [
          P(cap(0.115, 0.2, 10), 'indigo', { at: [0.15 * s, 0.62, 0], ...o }),
          P(cyl(0.12, 0.085, 0.36, 10), 'navy', { at: [0.16 * s, 0.3, 0], ...o }),
          F(
            [
              [-0.1, -0.2],
              [0.1, -0.2],
              [0.15, 0.1],
              [0, 0.24],
              [-0.08, 0.1],
            ],
            0.16,
            'steel',
            { at: [0.16 * s, 0.34, 0.09], ...o },
          ),
          P(cone(0.12, 0.42, 8), 'steel', { at: [0.16 * s, 0.08, 0.13], rot: [PI / 2, 0, 0], scl: [1, 1, 0.62], ...o }),
          F(
            [
              [0, -0.12],
              [-0.34, 0.16],
              [-0.06, 0.12],
            ],
            0.05,
            'suitM',
            { at: [0.2 * s, 0.36, -0.08], em: 0.5, ...o },
          ),
        ];
      }),
      // torso: broad shoulders, narrow waist, pale belly plates
      P(cyl(0.33, 0.19, 0.5, 12), 'blue', { at: [0, 1.0, 0], scl: [1, 1, 0.74] }),
      P(cyl(0.21, 0.22, 0.12, 12), 'indigo', { at: [0, 0.72, 0], scl: [1, 1, 0.82] }),
      ...[0, 1, 2].map(i =>
        F(
          [
            [-0.1, -0.07],
            [0.1, -0.07],
            [0.12, 0.06],
            [0, 0.1],
            [-0.12, 0.06],
          ],
          0.12,
          'white',
          { at: [0, 1.13 - i * 0.13, 0.2 - i * 0.025], rot: [0, PI / 2, 0], scl: [1, 1, 1.35 - i * 0.22] },
        ),
      ),
      P(oct(0.07), 'suitM', { at: [0, 1.2, 0.29], em: 1, scl: [1, 1.3, 0.7] }),
      ...[0, 1, 2].map(i =>
        F(
          [
            [-0.09, -0.06],
            [0.09, -0.06],
            [0.05, 0.1],
            [-0.05, 0.1],
          ],
          0.1,
          'steel',
          { at: [0, 1.18 - i * 0.15, -0.24 + i * 0.03], rot: [0, PI / 2, 0], scl: [1, 1, 1.3 - i * 0.2] },
        ),
      ),
      // tail fin worn as a split coat
      ...mir(s => [
        F(
          [
            [0, 0.12],
            [-0.2, 0.06],
            [-0.74, -0.5],
            [-0.5, -0.42],
            [-0.12, -0.2],
          ],
          0.06,
          'blue',
          { at: [0.13 * s, 0.74, -0.12], rot: [0, 0.42 * s, 0], sway: 0.22 },
        ),
        F(
          [
            [-0.08, 0.02],
            [-0.78, -0.52],
            [-0.46, -0.3],
            [-0.2, -0.08],
          ],
          0.09,
          'sky',
          { at: [0.15 * s, 0.71, -0.13], rot: [0, 0.42 * s, 0], em: 0.55, sway: 0.22 },
        ),
      ]),
      // head: a streamlined skull drawn out into the bill
      P(sph(0.25, 16, 12), 'blue', { at: [0, 1.52, -0.02], scl: [0.88, 0.92, 1.25] }),
      P(sph(0.2, 14, 10), 'white', { at: [0, 1.43, 0.1], scl: [0.9, 0.62, 1.2] }),
      P(cone(0.155, 0.5, 12), 'blue', { at: [0, 1.51, 0.4], rot: [PI / 2 + 0.1, 0, 0], scl: [1, 1, 0.72] }),
      P(cyl(0.012, 0.06, 0.92, 8), 'steel', { at: [0, 1.44, 1.0], rot: [PI / 2 + 0.1, 0, 0], scl: [1.25, 1, 0.7] }),
      P(cyl(0.01, 0.03, 0.8, 6), 'white', { at: [0, 1.475, 0.98], rot: [PI / 2 + 0.1, 0, 0], em: 0.5 }),
      ...mir(s => [
        F(
          [
            [0.17, -0.05],
            [-0.14, 0.075],
            [-0.1, -0.025],
            [0.02, -0.06],
          ],
          0.05,
          'suitM',
          { at: [0.165 * s, 1.55, 0.25], rot: [0, -0.42 * s, -0.25 * s], em: 1 },
        ),
        F(
          [
            [0.05, 0.04],
            [-0.42, 0.26],
            [-0.3, 0.06],
            [-0.04, -0.07],
          ],
          0.06,
          'suitM',
          { at: [0.2 * s, 1.5, -0.1], rot: [0, -0.55 * s, 0], idle: [0.07, s], ax: Y, piv: [0.2 * s, 1.5, -0.08] },
        ),
      ]),
      // sail: dark membrane with lit rays, sweeping from brow to mid back
      F(
        [
          [0.2, 0],
          [0.1, 0.34],
          [-0.12, 0.56],
          [-0.42, 0.52],
          [-0.62, 0.2],
          [-0.6, -0.22],
          [-0.3, -0.12],
        ],
        0.1,
        'suitM',
        { at: [0, 1.66, -0.06], idle: [0.04, 0], ax: X, piv: [0, 1.6, -0.1] },
      ),
      ...[
        [0.06, 0.3, 0.62],
        [-0.1, 0.5, 0.3],
        [-0.36, 0.48, -0.12],
        [-0.56, 0.18, -0.55],
      ].map(([z, y, r], i) =>
        P(cyl(0.012, 0.026, Math.hypot(z + 0.14, y + 0.02), 5), 'ice', {
          at: [0, 1.66 + (y - 0.02) / 2, -0.06 + (z - 0.14) / 2],
          rot: [Math.atan2(z + 0.14, y + 0.02), 0, 0],
          em: 0.9,
          idle: [0.04, 0],
          ax: X,
          piv: [0, 1.6, -0.1],
        }),
      ),
      // shoulders and off hand
      ...mir(s => [
        F(
          [
            [0.17, -0.06],
            [0.1, 0.1],
            [-0.12, 0.14],
            [-0.34, 0.02],
            [-0.12, -0.1],
          ],
          0.2,
          'steel',
          { at: [0.36 * s, 1.24, 0], rot: [0, -0.35 * s, -0.45 * s] },
        ),
      ]),
      P(cap(0.08, 0.2, 9), 'blue', { at: [-0.38, 1.06, 0.04], rot: [0.35, 0, -0.3], ...off }),
      P(cyl(0.09, 0.07, 0.26, 9), 'steel', { at: [-0.42, 0.88, 0.2], rot: [1.0, 0, -0.1], ...off }),
      F(
        [
          [0.08, 0],
          [-0.3, 0.16],
          [-0.12, -0.04],
        ],
        0.05,
        'suitM',
        { at: [-0.48, 0.92, 0.16], em: 0.5, ...off },
      ),
      P(sph(0.085, 9, 7), 'indigo', { at: [-0.42, 0.8, 0.34], ...off }),
      // blade arm swings about the spine
      P(cap(0.08, 0.22, 9), 'blue', { at: [0.38, 1.06, 0.1], rot: [0.8, 0, 0.12], ...arm }),
      P(cyl(0.09, 0.07, 0.28, 9), 'steel', { at: [0.38, 0.95, 0.32], rot: [1.25, 0, 0], ...arm }),
      F(
        [
          [0.1, 0],
          [-0.3, 0.16],
          [-0.12, -0.04],
        ],
        0.05,
        'suitM',
        { at: [0.45, 1.0, 0.26], em: 0.5, ...arm },
      ),
      P(sph(0.09, 9, 7), 'indigo', { at: [0.37, 0.9, 0.48], ...arm }),
      P(cyl(0.03, 0.035, 0.42, 7), 'black', { at: [0.37, 0.9, 0.46], rot: [PI / 2, 0, 0], ...arm }),
      P(tor(0.085, 0.028, 12), 'brass', { at: [0.37, 0.9, 0.64], ...arm }),
      F(
        [
          [0, -0.05],
          [0.5, -0.055],
          [1.05, 0.02],
          [1.52, 0.2],
          [1.0, 0.12],
          [0.45, 0.06],
          [0, 0.05],
        ],
        0.06,
        'white',
        { at: [0.37, 0.9, 0.68], rot: [0, 0, 0.65], em: 0.35, ...arm },
      ),
      F(
        [
          [0.04, -0.05],
          [0.5, -0.065],
          [1.05, 0.01],
          [1.5, 0.19],
          [1.0, 0.035],
          [0.5, -0.02],
        ],
        0.075,
        'suitM',
        { at: [0.37, 0.9, 0.68], rot: [0, 0, 0.65], em: 1, ...arm },
      ),
    ];
  },
  // Crab matriarch: horned carapace hood, one great claw, a glowing clutch on her back.
  brood: () => {
    const R1: PartOpts = { piv: [0.38, 1.12, 0], ax: X, pose: [-1.1, 0], walk: [0.3, PI] },
      L1: PartOpts = { piv: [-0.42, 1.14, 0], ax: X, pose: [0, -0.95], walk: [0.22, 0] };
    return [
      ...limb('brown', 'teal', 'teal', 'copper', 0.19, 1.08),
      P(cyl(0.33, 0.25, 0.5, 14), 'copper', { at: [0, 0.97, 0], scl: [1, 1, 0.82] }),
      ...[0, 1, 2].map(i =>
        Q(
          [
            [-0.2 + i * 0.025, -0.07],
            [0.2 - i * 0.025, -0.07],
            [0.24 - i * 0.03, 0.05],
            [0, 0.1],
            [-0.24 + i * 0.03, 0.05],
          ],
          0.14,
          i % 2 ? 'cream' : 'bone',
          [0, 1.15 - i * 0.13, 0.22 - i * 0.015],
        ),
      ),
      P(cyl(0.27, 0.29, 0.08, 13), 'brown', { at: [0, 0.74, 0], scl: [1, 1, 0.86] }),
      Q(
        [
          [-0.07, -0.06],
          [0.07, -0.06],
          [0.09, 0.04],
          [0, 0.08],
          [-0.09, 0.04],
        ],
        0.1,
        'suitB',
        [0, 0.74, 0.25],
        { em: 0.8 },
      ),
      // tasset plates
      ...[-1.9, -1.0, 1.0, 1.9].map((a, i) =>
        F(
          [
            [-0.12, 0.13],
            [0.12, 0.13],
            [0.14, -0.06],
            [0, -0.2],
            [-0.14, -0.06],
          ],
          0.09,
          'teal',
          { at: [Math.sin(a) * 0.31, 0.61, Math.cos(a) * 0.27], rot: [0, a + PI / 2, 0], sway: 0.1 },
        ),
      ),
      // head under the shell
      P(sph(0.22, 16, 12), 'copper', { at: [0, 1.42, 0.05] }),
      Q(
        [
          [-0.18, -0.05],
          [0.18, -0.05],
          [0.2, 0.06],
          [-0.2, 0.06],
        ],
        0.12,
        'black',
        [0, 1.475, 0.22],
      ),
      ...mir(s => [
        F(
          [
            [0.09, -0.02],
            [-0.07, 0.05],
            [-0.05, -0.025],
            [0.02, -0.045],
          ],
          0.05,
          'yellow',
          { at: [0.095 * s, 1.475, 0.3], rot: [0, (-PI / 2) * s + 0.25 * s, 0], scl: [1, 1.5, 1.15], em: 1 },
        ),
        F(
          [
            [-0.03, 0.05],
            [0.05, 0.03],
            [0.03, -0.13],
            [-0.03, -0.05],
          ],
          0.06,
          'orange',
          { at: [0.07 * s, 1.36, 0.28], rot: [0, 0, 0.2 * s], idle: [0.12, s * 2], ax: X, piv: [0.06 * s, 1.36, 0.24] },
        ),
      ]),
      P(dome(0.36, 18, 8, 0.52), 'teal', { at: [0, 1.54, -0.06], rot: [-0.2, 0, 0], scl: [1.14, 0.86, 1.06] }),
      Q(
        [
          [-0.4, -0.02],
          [-0.22, -0.05],
          [0, -0.12],
          [0.22, -0.05],
          [0.4, -0.02],
          [0.26, 0.1],
          [0, 0.14],
          [-0.26, 0.1],
        ],
        0.16,
        'teal',
        [0, 1.64, 0.22],
      ),
      ...mir(s => [
        F(
          [
            [-0.06, -0.06],
            [0.06, -0.06],
            [0.12, 0.18],
            [0.02, 0.42],
            [-0.02, 0.16],
          ],
          0.12,
          'cream',
          { at: [0.24 * s, 1.78, 0.02], rot: [0, 0.2 * s, -0.62 * s] },
        ),
        F(
          [
            [-0.05, -0.03],
            [0.06, -0.03],
            [0.04, 0.16],
          ],
          0.08,
          'cream',
          { at: [0.38 * s, 1.6, 0.06], rot: [0, 0, -1.2 * s] },
        ),
        P(cyl(0.025, 0.035, 0.17, 7), 'teal', { at: [0.1 * s, 1.87, 0.14], rot: [0.35, 0, -0.2 * s] }),
        P(sph(0.055, 9, 7), 'suitB', { at: [0.12 * s, 1.97, 0.18], em: 0.9 }),
      ]),
      F(
        [
          [0.1, 0],
          [0, 0.16],
          [-0.1, 0],
        ],
        0.1,
        'cream',
        { at: [0, 1.84, -0.1] },
      ),
      F(
        [
          [0.08, 0],
          [-0.04, 0.15],
          [-0.1, 0],
        ],
        0.1,
        'cream',
        { at: [0, 1.74, -0.3], rot: [-0.6, 0, 0] },
      ),
      ...(
        [
          [-0.2, 1.76, -0.16],
          [0.21, 1.75, -0.19],
          [-0.1, 1.84, 0.02],
          [0.13, 1.83, 0.0],
        ] as const
      ).map(q => P(sph(0.045, 7, 5), 'cyan', { at: q })),
      // clutch: a woven cradle packed with eggs
      P(cyl(0.33, 0.2, 0.36, 13), 'wood', { at: [0, 0.98, -0.4] }),
      ...[0.9, 1.02, 1.14].map(y =>
        P(tor(0.225 + (y - 0.8) * 0.36, 0.025, 16), 'sand', { at: [0, y, -0.4], rot: TUBE }),
      ),
      ...[
        [0, 1.24, -0.4, 0.15],
        [-0.2, 1.2, -0.34, 0.12],
        [0.2, 1.2, -0.34, 0.12],
        [-0.13, 1.2, -0.58, 0.12],
        [0.13, 1.2, -0.58, 0.12],
        [-0.07, 1.38, -0.44, 0.1],
        [0.1, 1.36, -0.4, 0.1],
      ].map(([x, y, z, r], i) =>
        P(sph(r, 12, 9), i % 3 === 1 ? 'orange' : 'suitB', {
          at: [x, y, z],
          scl: [1, 1.12, 1],
          em: 0.8,
          idle: [0.04, i],
          ax: Z,
          piv: [x, 1.1, z],
        }),
      ),
      ...mir(s => [hose('brown', 0.2 * s, 1.14, -0.1, 0.24, [0, PI / 2, 0], PI, 0.03)]),
      // the claw
      F(
        [
          [0.2, -0.12],
          [0.14, 0.12],
          [-0.04, 0.2],
          [-0.2, 0.06],
          [-0.18, -0.12],
        ],
        0.24,
        'teal',
        { at: [-0.4, 1.19, 0], rot: [0, 0, 0.5] },
      ),
      P(cap(0.1, 0.16, 9), 'copper', { at: [-0.46, 1.02, 0.08], rot: [0.6, 0, -0.1], ...L1 }),
      P(sph(0.12, 11, 8), 'teal', { at: [-0.48, 0.92, 0.24], ...L1 }),
      F(
        [
          [-0.16, 0.04],
          [0.02, 0.2],
          [0.3, 0.17],
          [0.62, 0.0],
          [0.36, 0.03],
          [0.24, -0.0],
          [0.02, -0.05],
        ],
        0.22,
        'red',
        { at: [-0.48, 0.9, 0.4], rot: [0, 0.15, 0.35], ...L1 },
      ),
      F(
        [
          [-0.12, -0.0],
          [0.18, -0.04],
          [0.36, -0.03],
          [0.56, 0.0],
          [0.32, -0.16],
          [0.02, -0.17],
        ],
        0.19,
        'orange',
        { at: [-0.48, 0.86, 0.4], rot: [0.1, 0.15, 0.35], ...L1 },
      ),
      ...[0.12, 0.24].map(z =>
        F(
          [
            [0.05, 0],
            [0, 0.1],
            [-0.05, 0],
          ],
          0.07,
          'cream',
          { at: [-0.55, 1.06, 0.4 + z], rot: [0, 0, 0.35], ...L1 },
        ),
      ),
      // the throwing arm
      F(
        [
          [0.15, -0.1],
          [0.1, 0.08],
          [-0.05, 0.13],
          [-0.15, -0.02],
          [-0.1, -0.1],
        ],
        0.18,
        'teal',
        { at: [0.36, 1.19, 0], rot: [0, 0, -0.5] },
      ),
      P(cap(0.08, 0.18, 9), 'copper', { at: [0.4, 1.04, 0.06], rot: [0.5, 0, 0.1], ...R1 }),
      P(cyl(0.1, 0.075, 0.24, 10), 'brown', { at: [0.42, 0.93, 0.27], rot: [1.2, 0, 0], ...R1 }),
      P(sph(0.07, 8, 6), 'skin', { at: [0.42, 0.9, 0.42], ...R1 }),
    ];
  },
  // Shark bounty hunter: blunt snout full of teeth, crimson hood and scarf, bone gaff on a chain, a gutting knife.
  mako: () => {
    const R1: PartOpts = { piv: [0.32, 1.16, 0], ax: X, pose: [-1.25, 0], walk: [0.2, PI] },
      L1: PartOpts = { piv: [0, 1, 0], ax: Y, pose: [0, 1.25], walk: [0.1, 0] };
    return [
      ...limb('black', 'iron', 'suitK', 'black', 0.16, 0.98),
      P(cyl(0.31, 0.19, 0.52, 14), 'steel', { at: [0, 1.0, 0], scl: [1, 1, 0.78] }),
      Q(
        [
          [-0.13, -0.2],
          [0.13, -0.2],
          [0.19, 0.12],
          [0, 0.22],
          [-0.19, 0.12],
        ],
        0.13,
        'white',
        [0, 1.02, 0.19],
      ),
      ...mir(s =>
        [0, 1, 2].map(i =>
          Q(
            [
              [-0.06, -0.012],
              [0.06, 0.012],
              [0.05, 0.03],
            ],
            0.05,
            'iron',
            [0.17 * s, 1.1 - i * 0.07, 0.22],
            { scl: [1, 1, s] },
          ),
        ),
      ),
      F(
        [
          [0.05, -0.05],
          [0.05, 0.05],
          [-0.05, 0.05],
          [-0.05, -0.05],
        ],
        0.1,
        'brown',
        { at: [0, 1.06, 0.24], rot: [0, PI / 2, 0.75], scl: [1, 1, 6.4] },
      ),
      P(cyl(0.205, 0.22, 0.1, 13), 'brown', { at: [0, 0.74, 0], scl: [1, 1, 0.86] }),
      ...[-0.13, 0.0, 0.13].map((x, i) => P(cone(0.032, 0.13, 5), 'bone', { at: [x, 0.67, 0.2], rot: [PI, 0, 0] })),
      P(cyl(0.062, 0.062, 0.03, 10), 'gold', { at: [0.13, 0.75, 0.19], rot: TUBE, em: 0.5 }),
      // split coat
      ...mir(s => [
        F(
          [
            [-0.1, 0.26],
            [0.12, 0.24],
            [0.2, -0.24],
            [0.04, -0.12],
            [-0.16, -0.34],
          ],
          0.07,
          'suitK',
          { at: [0.21 * s, 0.52, -0.1], rot: [0, 0.5 * s, 0.1 * s], sway: 0.2 },
        ),
      ]),
      F(
        [
          [0.0, 0.22],
          [-0.12, 0.2],
          [-0.34, -0.2],
          [-0.14, -0.14],
        ],
        0.1,
        'red',
        { at: [0, 0.6, -0.16], sway: 0.22 },
      ),
      // shark head and hood
      P(sph(0.23, 16, 12), 'steel', { at: [0, 1.5, 0.02], scl: [0.95, 0.9, 1.15] }),
      F(
        [
          [-0.12, 0.13],
          [0.14, 0.13],
          [0.5, 0.04],
          [0.46, -0.03],
          [0.1, -0.05],
          [-0.12, -0.04],
        ],
        0.34,
        'steel',
        { at: [0, 1.52, 0.08] },
      ),
      F(
        [
          [-0.08, 0.02],
          [0.32, 0.02],
          [0.25, -0.07],
          [0.0, -0.13],
        ],
        0.29,
        'white',
        { at: [0, 1.39, 0.08], rot: [0.2, 0, 0] },
      ),
      ...mir(s => [
        ...[0, 1, 2, 3, 4].map(i =>
          F(
            [
              [0.03, 0],
              [0, -0.075],
              [-0.03, 0],
            ],
            0.035,
            'bone',
            { at: [(0.13 - i * 0.025) * s, 1.475 - i * 0.004, 0.22 + i * 0.062], em: 0.25 },
          ),
        ),
        F(
          [
            [0.09, -0.03],
            [-0.09, 0.05],
            [-0.06, -0.03],
          ],
          0.05,
          'red',
          { at: [0.15 * s, 1.57, 0.2], rot: [0, -0.35 * s, 0], em: 1 },
        ),
        ...[0, 1, 2].map(i =>
          F(
            [
              [0.012, 0.07],
              [-0.012, 0.07],
              [-0.03, -0.06],
              [-0.008, -0.06],
            ],
            0.03,
            'suitK',
            { at: [0.215 * s, 1.47, 0.06 - i * 0.05] },
          ),
        ),
      ]),
      F(
        [
          [0.2, 0.05],
          [0.1, 0.2],
          [-0.16, 0.22],
          [-0.4, 0.02],
          [-0.34, -0.2],
          [-0.12, -0.02],
        ],
        0.4,
        'suitK',
        { at: [0, 1.6, -0.08] },
      ),
      F(
        [
          [0.14, 0],
          [0.04, 0.1],
          [-0.16, 0.34],
          [-0.12, 0.1],
          [-0.18, -0.03],
        ],
        0.08,
        'steel',
        { at: [0, 1.79, -0.1], idle: [0.04, 0], ax: X, piv: [0, 1.7, -0.1] },
      ),
      P(tor(0.24, 0.085, 14), 'suitK', { at: [0, 1.26, 0], rot: TUBE }),
      F(
        [
          [0.0, 0.07],
          [-0.3, 0.1],
          [-0.72, -0.12],
          [-0.5, -0.12],
          [-0.66, -0.3],
          [-0.2, -0.09],
        ],
        0.07,
        'red',
        { at: [0.1, 1.24, -0.18], rot: [0, -0.25, 0], idle: [0.12, 1], ax: X, piv: [0.1, 1.24, -0.18], sway: 0.15 },
      ),
      // tail
      ...[0, 1, 2].map(i =>
        P(cap(0.12 - i * 0.028, 0.14, 10), 'steel', {
          at: [0, 0.72 - i * 0.04, -0.24 - i * 0.19],
          rot: [PI / 2 + 0.2, 0, 0],
          piv: [0, 0.74, -0.1],
          ax: Y,
          walk: [0.12 + i * 0.1, 0],
          idle: [0.05 + i * 0.05, i * 0.5],
        }),
      ),
      F(
        [
          [0.1, 0],
          [-0.04, 0.12],
          [-0.24, 0.4],
          [-0.16, 0.02],
          [-0.22, -0.24],
          [-0.02, -0.07],
        ],
        0.07,
        'steel',
        { at: [0, 0.62, -0.8], piv: [0, 0.74, -0.1], ax: Y, walk: [0.42, 0], idle: [0.2, 1.5] },
      ),
      ...mir(s => [
        F(
          [
            [0.17, -0.08],
            [0.08, 0.1],
            [-0.1, 0.13],
            [-0.3, 0.02],
            [-0.12, -0.1],
          ],
          0.2,
          'iron',
          { at: [0.36 * s, 1.21, 0], rot: [0, -0.2 * s, -0.45 * s] },
        ),
      ]),
      // gaff arm: a pole with a bone hook, chain on the forearm
      P(cap(0.08, 0.2, 9), 'steel', { at: [0.38, 1.05, 0.06], rot: [0.5, 0, 0.1], ...R1 }),
      P(cyl(0.095, 0.075, 0.24, 10), 'black', { at: [0.4, 0.94, 0.26], rot: [1.2, 0, 0], ...R1 }),
      ...[0, 1, 2].map(i =>
        P(tor(0.098, 0.018, 11), 'brass', { at: [0.4, 0.97 - i * 0.02, 0.19 + i * 0.07], rot: [-0.35, 0, 0], ...R1 }),
      ),
      P(cyl(0.032, 0.032, 1.05, 7), 'wood', { at: [0.4, 0.9, 0.75], rot: TUBE, ...R1 }),
      P(cyl(0.05, 0.05, 0.1, 8), 'brass', { at: [0.4, 0.9, 1.24], rot: TUBE, ...R1 }),
      F(
        [
          [0, 0.04],
          [0.26, 0.05],
          [0.42, -0.06],
          [0.4, -0.24],
          [0.2, -0.33],
          [0.27, -0.2],
          [0.27, -0.08],
          [0.18, -0.03],
          [0, -0.04],
        ],
        0.08,
        'bone',
        { at: [0.4, 0.9, 1.28], em: 0.3, ...R1 },
      ),
      F(
        [
          [0.05, 0.04],
          [0.24, 0.16],
          [0.16, 0.04],
        ],
        0.06,
        'bone',
        { at: [0.4, 0.9, 1.28], em: 0.3, ...R1 },
      ),
      // knife arm
      P(cap(0.08, 0.2, 9), 'steel', { at: [-0.38, 1.05, 0.08], rot: [0.6, 0, -0.1], ...L1 }),
      P(cyl(0.095, 0.075, 0.24, 10), 'black', { at: [-0.4, 0.94, 0.28], rot: [1.2, 0, 0], ...L1 }),
      P(sph(0.075, 9, 7), 'steel', { at: [-0.4, 0.9, 0.43], ...L1 }),
      P(cyl(0.03, 0.035, 0.2, 7), 'brown', { at: [-0.4, 0.9, 0.45], rot: TUBE, ...L1 }),
      F(
        [
          [0, -0.05],
          [0.34, -0.1],
          [0.52, 0.06],
          [0.3, 0.06],
          [0, 0.045],
        ],
        0.06,
        'white',
        { at: [-0.4, 0.9, 0.54], rot: [0, 0, 0.6], em: 0.3, ...L1 },
      ),
    ];
  },
  // Plume's Undertow: a wave curling over, one metre out from whoever sent it and as wide as the gust. It is drawn bigger as
  // it travels, so it spreads. The foam is a model of its own to take the color of the gas.
  breaker: () => [
    P(
      surf([
        [0.76, 0],
        [0.86, 0.06],
        [0.94, 0.13],
        [1.02, 0.17],
        [1.08, 0.155],
        [1.02, 0.12],
        [0.98, 0.07],
        [0.97, 0],
      ]),
      'ice',
      { flat: 1 },
    ),
  ],
  foam: () => [
    P(
      surf(
        [
          [1.0, 0.16],
          [1.045, 0.185],
          [1.1, 0.165],
          [1.125, 0.11],
          [1.08, 0.13],
        ],
        0.022,
      ),
      'white',
      { flat: 1, em: 1 },
    ),
    // streaks down its back
    P(
      surf(
        [
          [0.86, 0.066],
          [0.875, 0.09],
          [0.89, 0.085],
        ],
        0.03,
        0.5,
      ),
      'white',
      { flat: 1, em: 1 },
    ),
  ],
  gaffhook: () => [
    F(
      [
        [-0.1, 0.06],
        [0.26, 0.08],
        [0.5, -0.06],
        [0.48, -0.32],
        [0.22, -0.46],
        [0.31, -0.27],
        [0.31, -0.1],
        [0.18, -0.04],
        [-0.1, -0.06],
      ],
      0.13,
      'bone',
      { em: 0.4 },
    ),
    F(
      [
        [-0.1, -0.06],
        [0.26, -0.08],
        [0.5, 0.06],
        [0.48, 0.32],
        [0.22, 0.46],
        [0.31, 0.27],
        [0.31, 0.1],
        [0.18, 0.04],
        [-0.1, 0.06],
      ],
      0.13,
      'bone',
      { em: 0.4 },
    ),
    P(cyl(0.06, 0.06, 0.3, 8), 'brass', { at: [0, 0, -0.2], rot: TUBE }),
  ],
  crabling: () => [
    P(dome(0.36, 9, 5, 0.55), 'teal', { at: [0, 0.22, 0], scl: [1.2, 0.95, 1] }),
    P(sph(0.12, 7, 5), 'suitB', { at: [0, 0.5, -0.05], em: 0.9, hide: 1 }),
    // molted: a heavy bone shell with horns, the one that cracks
    P(ico(0.4, 1), 'cream', { at: [0, 0.36, -0.04], scl: [1.25, 0.72, 1.05], flat: 1, hide: 2 }),
    ...[-0.26, 0, 0.26].map(x => P(cone(0.08, 0.34, 5), 'white', { at: [x, 0.7 - Math.abs(x) * 0.4, -0.04], rot: [0, 0, -x * 2.2], hide: 2 })),
    ...mir(s => [
      P(sph(0.07, 6, 5), 'white', { at: [0.12 * s, 0.4, 0.32], em: 0.8 }),
      ...[-0.18, 0.05, 0.24].map((z, i) =>
        P(box(0.3, 0.07, 0.08), 'orange', {
          at: [0.44 * s, 0.16, z],
          rot: [0, -z * 1.4 * s, -0.5 * s],
          piv: [0.28 * s, 0.24, z],
          ax: Y,
          walk: [0.5, i * 2.1 + (s > 0 ? 0 : PI)],
        }),
      ),
      P(sph(0.13, 7, 5), 'orange', {
        at: [0.28 * s, 0.26, 0.42],
        scl: [0.8, 0.8, 1.4],
        piv: [0.28 * s, 0.26, 0.2],
        ax: X,
        pose: [-1.2, 0],
      }),
    ]),
  ],
  // All of them at once: a horned shell like their mother's, eggs glowing along the ridge, two claws as big as she is.
  king: () => [
    P(ico(0.95, 1), 'teal', { at: [0, 0.62, -0.08], scl: [1.25, 0.72, 1], flat: 1 }),
    P(sph(0.8, 12, 8), 'orange', { at: [0, 0.48, 0.02], scl: [1.25, 0.4, 1.02] }),
    // lapped plates, bone at the edges
    ...[0.42, 0, -0.42].map((z, i) =>
      P(cyl(0.42, 0.62, 0.16, 9), i % 2 ? 'cream' : 'teal', { at: [0, 1.16 + (i === 1 ? 0.1 : 0), z], scl: [1.35, 1, 0.6], rot: [z * 0.7, 0, 0], flat: 1 }),
    ),
    // the clutch
    ...[-0.42, -0.14, 0.14, 0.42].map((x, i) =>
      P(sph(0.17 + (i % 2) * 0.04, 9, 7), 'suitB', { at: [x, 1.36 - Math.abs(x) * 0.3, -0.22], em: 0.9, idle: [0.05, i], ax: Z, piv: [x, 1.1, -0.22] }),
    ),
    // the crown
    ...[-0.72, -0.38, 0, 0.38, 0.72].map((x, i) =>
      P(cone(0.13, 0.62 + (i === 2 ? 0.25 : 0), 5), 'cream', { at: [x, 1.36 - Math.abs(x) * 0.45, 0.5], rot: [0.5, 0, -x * 0.8] }),
    ),
    ...Array.from({ length: 7 }, (_, i) => {
      const a = (i / 6 - 0.5) * 3.4 + PI;
      return P(cone(0.1, 0.42, 5), 'cream', { at: [Math.sin(a) * 1.2, 0.7, Math.cos(a) * 1.0], rot: [1.1 * Math.cos(a), 0, -1.1 * Math.sin(a)] });
    }),
    ...mir(s => [
      P(cyl(0.05, 0.06, 0.32, 7), 'teal', { at: [0.25 * s, 0.92, 0.88], rot: [0.4, 0, -0.15 * s] }),
      P(sph(0.13, 9, 7), 'white', { at: [0.27 * s, 1.1, 0.96], em: 1 }),
      ...[-0.45, 0, 0.4].flatMap((z, i) => {
        const o: PartOpts = { piv: [0.85 * s, 0.55, z], ax: Y, walk: [0.42, i * 2.1 + (s > 0 ? 0 : PI)] };
        return [
          P(cone(0.14, 0.85, 6), 'teal', { at: [1.25 * s, 0.68, z], rot: [0, 0, -1.25 * s], ...o }),
          P(cone(0.11, 0.85, 5), 'orange', { at: [1.62 * s, 0.36, z * 1.15], rot: [PI, 0, 0.2 * s], ...o }),
        ];
      }),
      ...[
        P(cap(0.19, 0.5, 9), 'teal', { at: [0.95 * s, 0.6, 0.72], rot: [1.2, 0, -0.3 * s] }),
        P(sph(0.42, 11, 8), 'orange', { at: [0.92 * s, 0.6, 1.25], scl: [0.8, 0.8, 1.15] }),
        P(cone(0.24, 0.85, 6), 'red', { at: [0.78 * s, 0.68, 1.85], rot: [PI / 2, 0, 0.16 * s] }),
        P(cone(0.16, 0.66, 6), 'orange', { at: [1.12 * s, 0.55, 1.78], rot: [PI / 2, 0, -0.14 * s] }),
      ].map(q => ((q.o = { ...q.o, piv: [0.85 * s, 0.6, 0.45], ax: X, pose: [-1.15, 0] }), q)),
    ]),
  ],
  weapon: () => anchorParts({ at: [0, 0, -1] }, 1),

  // ---------- enemies ----------
  // Low and wide: a pale shell split down the middle, with hooked claws held out in front.
  skitter: () => [
    P(ico(0.4, 1), 'black', { at: [0, 0.34, 0], scl: [1.1, 0.5, 1], flat: 1 }),
    ...mir(s => [
      P(ico(0.34, 0), 'bone', { at: [0.17 * s, 0.5, -0.05], scl: [0.8, 0.55, 1.25], rot: [0, 0.2 * s, -0.25 * s], flat: 1 }),
      P(sph(0.09, 6, 5), 'yellow', { at: [0.15 * s, 0.5, 0.42], em: 1 }),
      ...[-0.3, 0, 0.3].map((z, i) =>
        P(cone(0.08, 0.72, 4), 'accent', {
          at: [0.6 * s, 0.24, z * 1.3],
          rot: [0, -z * 1.5 * s, -2.05 * s],
          piv: [0.3 * s, 0.35, z],
          ax: Y,
          walk: [0.5, i * 2.1 + (s > 0 ? 0 : PI)],
        }),
      ),
      P(cap(0.1, 0.26, 6), 'accent', {
        at: [0.4 * s, 0.36, 0.42],
        rot: [1.2, 0, 0.4 * s],
        piv: [0.3 * s, 0.34, 0.2],
        ax: X,
        pose: [-1.3, 0],
      }),
      P(cone(0.13, 0.52, 4), 'bone', {
        at: [0.34 * s, 0.38, 0.82],
        rot: [PI / 2, 0, 0.35 * s],
        piv: [0.3 * s, 0.34, 0.2],
        ax: X,
        pose: [-1.3, 0],
      }),
    ]),
  ],
  // A long needle with a ragged sail.
  dart: () => [
    P(cone(0.24, 1.2, 6), 'bone', { at: [0, 1.1, 0.45], rot: [PI / 2, 0, 0], flat: 1 }),
    P(cone(0.05, 0.9, 5), 'white', { at: [0, 1.1, 1.3], rot: [PI / 2, 0, 0] }),
    P(cone(0.24, 0.8, 6), 'black', { at: [0, 1.1, -0.55], rot: [-PI / 2, 0, 0], flat: 1 }),
    F(
      [
        [0.35, 0.05],
        [0.1, 0.5],
        [-0.05, 0.3],
        [-0.3, 0.62],
        [-0.4, 0.3],
        [-0.65, 0.45],
        [-0.6, 0.02],
      ],
      0.08,
      'accent',
      { at: [0, 1.2, 0] },
    ),
    F(
      [
        [0.2, 0],
        [-0.25, 0.42],
        [-0.1, 0],
        [-0.25, -0.42],
      ],
      0.07,
      'accent',
      { at: [0, 1.1, -0.95], piv: [0, 1.1, -0.6], ax: Y, idle: [0.55, 0], walk: [0.4, 0] },
    ),
    ...mir(s => [
      P(sph(0.08, 6, 5), 'red', { at: [0.17 * s, 1.18, 0.5], em: 1 }),
      F(
        [
          [0.2, 0],
          [-0.1, 0.5],
          [-0.3, 0.42],
          [-0.2, 0],
        ],
        0.06,
        'accent',
        { at: [0.18 * s, 1.05, 0.05], rot: [0, 0, -1.25 * s], idle: [0.3, 0], ax: Z, piv: [0.15 * s, 1.05, 0] },
      ),
    ]),
  ],
  // A cracked spiral shell, with something wet leaning out of it.
  spitter: () => [
    P(cap(0.24, 0.8), 'accent', { at: [0, 0.2, 0.15], rot: [PI / 2, 0, 0], scl: [1.25, 1, 0.7] }),
    P(ico(0.48, 1), 'iron', { at: [0, 0.72, -0.2], scl: [0.75, 1, 1.05], flat: 1 }),
    ...mir(s => [
      P(tor(0.33, 0.13, 10), 'bone', { at: [0.22 * s, 0.72, -0.2], rot: [0, PI / 2, 0], flat: 1 }),
      P(cone(0.14, 0.34, 5), 'bone', { at: [0.42 * s, 0.74, -0.2], rot: [0, 0, -1.57 * s] }),
      P(cyl(0.03, 0.05, 0.42, 5), 'accent', { at: [0.16 * s, 0.66, 0.44], rot: [0.3, 0, -0.35 * s], idle: [0.15, s] }),
      P(sph(0.09, 6, 5), 'yellow', { at: [0.24 * s, 0.88, 0.5], em: 1, idle: [0.15, s] }),
    ]),
    ...[-0.75, -0.45, 0].map((z, i) => P(cone(0.09, 0.3, 4), 'bone', { at: [0, 1.2 - i * 0.02 - (z + 0.2) ** 2, z], rot: [z * 1.2, 0, 0] })),
    P(cyl(0.2, 0.13, 0.4, 7), 'accent', { at: [0, 0.5, 0.6], rot: [1.1, 0, 0], piv: [0, 0.4, 0.4], ax: X, pose: [-0.7, 0] }),
    P(sph(0.14, 6, 5), 'magenta', { at: [0, 0.6, 0.78], em: 0.9, piv: [0, 0.4, 0.4], ax: X, pose: [-0.7, 0] }),
  ],
  // A sea mine that breathes: riveted band, long spikes, a grin.
  puffer: () => [
    P(ico(0.52, 1), 'accent', { at: [0, 1, 0], flat: 1 }),
    P(tor(0.5, 0.08, 14), 'iron', { at: [0, 1.02, 0], rot: TUBE }),
    ...Array.from({ length: 13 }, (_, i) => {
      const y = 1 - ((i + 0.5) / 13) * 1.6,
        r = Math.sqrt(1 - y * y),
        a = i * 2.4 + 0.6;
      return P(cone(0.09, 0.42, 4), 'bone', {
        at: [Math.sin(a) * r * 0.62, 1 + y * 0.6, Math.cos(a) * r * 0.62],
        rot: [Math.acos(y) * Math.cos(a), 0, -Math.acos(y) * Math.sin(a)],
      });
    }),
    ...mir(s => [
      P(sph(0.11, 7, 5), 'yellow', { at: [0.24 * s, 1.2, 0.42], em: 1 }),
      F(
        [
          [0.15, 0],
          [0, 0.36],
          [-0.12, 0.2],
          [-0.24, 0.3],
          [-0.15, 0],
        ],
        0.06,
        'accent',
        { at: [0.48 * s, 0.98, -0.05], rot: [0, 0, -1.4 * s], idle: [0.6, 0], ax: Z, piv: [0.45 * s, 0.98, 0] },
      ),
    ]),
    P(box(0.44, 0.1, 0.1), 'black', { at: [0, 0.9, 0.5] }),
    ...[-0.15, -0.05, 0.05, 0.15].map(x => P(cone(0.04, 0.13, 4), 'white', { at: [x, 0.92, 0.55], rot: [PI, 0, 0] })),
    P(sph(0.3, 8, 6), 'red', { at: [0, 1.42, 0], scl: [1, 0.3, 1], em: 0.7 }),
  ],
  // A hermit living in the breech of a deck gun, which it points at the sky.
  mortar: () => [
    P(ico(0.5, 1), 'accent', { at: [0, 0.4, 0.1], scl: [1.15, 0.6, 1], flat: 1 }),
    ...group(
      [
        P(cyl(0.34, 0.44, 0.9, 10), 'iron', { at: [0, 0.45, 0] }),
        P(tor(0.36, 0.09, 12), 'bone', { at: [0, 0.9, 0], rot: TUBE }),
        P(tor(0.43, 0.06, 12), 'steel', { at: [0, 0.4, 0], rot: TUBE }),
        P(cyl(0.25, 0.25, 0.04, 10), 'red', { at: [0, 0.93, 0], em: 0.9 }),
      ],
      [0, 0.45, -0.2],
      [0.38, 0, 0],
    ).map(q => ((q.o = { ...q.o, mv: [-0.18, 0] }), q)),
    ...mir(s => [
      P(sph(0.09, 6, 5), 'yellow', { at: [0.15 * s, 0.62, 0.58], em: 1 }),
      ...[-0.25, 0.1, 0.42].map((z, i) =>
        P(cone(0.1, 0.75, 4), 'accent', {
          at: [0.66 * s, 0.24, z],
          rot: [0, 0, -2.1 * s],
          piv: [0.35 * s, 0.35, z],
          ax: Y,
          walk: [0.45, i * 2.1 + (s > 0 ? 0 : PI)],
        }),
      ),
      P(cone(0.14, 0.42, 5), 'bone', { at: [0.36 * s, 0.32, 0.8], rot: [PI / 2, 0, 0.3 * s] }),
    ]),
  ],
  // A torn shroud with a skull at the front of it.
  ray: () => [
    P(ico(0.4, 1), 'black', { at: [0, 1.25, 0.05], scl: [0.9, 0.4, 1.5], flat: 1 }),
    P(ico(0.24, 1), 'bone', { at: [0, 1.32, 0.56], scl: [1, 0.7, 1.15], flat: 1 }),
    ...mir(s => [
      F(
        [
          [0.75, 0],
          [0.45, 0.7],
          [-0.1, 1.5],
          [-0.2, 1.0],
          [-0.55, 1.05],
          [-0.5, 0.6],
          [-0.95, 0.45],
          [-0.8, 0],
        ],
        0.12,
        'accent',
        { at: [0.05 * s, 1.24, 0], rot: [0, 0, -1.5 * s], ax: Z, piv: [0.1 * s, 1.24, 0], idle: [0.3 * s, 0], pose: [0.5 * s, 0] },
      ),
      P(cap(0.045, 1.0, 5), 'bone', {
        at: [0.62 * s, 1.32, -0.02],
        rot: [0, 0.12 * s, 1.52 * s],
        ax: Z,
        piv: [0.1 * s, 1.24, 0],
        idle: [0.3 * s, 0],
        pose: [0.5 * s, 0],
      }),
      P(sph(0.07, 6, 5), 'red', { at: [0.11 * s, 1.38, 0.76], em: 1 }),
      P(cone(0.05, 0.3, 4), 'bone', { at: [0.18 * s, 1.24, 0.86], rot: [PI / 2, 0, 0.2 * s] }),
    ]),
    P(tube([[0, 1.24, -0.6, 0.09], [0, 1.2, -1.1, 0.06], [0.08, 1.15, -1.6, 0.04], [0, 1.15, -2.0, 0.01]], 5), 'accent', {
      ax: Y,
      piv: [0, 1.24, -0.6],
      idle: [0.35, 1],
    }),
  ],
  // A chandelier: a pleated bell, a bright heart, long arms.
  jelly: () => [
    P(dome(0.66, 9, 5, 0.55), 'accent', { at: [0, 1.25, 0], flat: 1 }),
    P(sph(0.2, 8, 5), 'cyan', { at: [0, 1.88, 0], em: 1 }),
    // veins of light running down the bell
    ...Array.from({ length: 5 }, (_, i) => {
      const a = i * 1.257 + 0.3,
        X1 = Math.sin(a),
        Z1 = Math.cos(a);
      return P(
        tube(
          [
            [X1 * 0.14, 1.9, Z1 * 0.14, 0.05],
            [X1 * 0.48, 1.72, Z1 * 0.48, 0.05],
            [X1 * 0.68, 1.3, Z1 * 0.68, 0.04],
          ],
          4,
        ),
        'cyan',
        { em: 0.9 },
      );
    }),
    P(cone(0.12, 0.4, 5), 'bone', { at: [0, 2.02, 0] }),
    ...Array.from({ length: 9 }, (_, i) => {
      const a = (i / 9) * 6.283;
      return P(cone(0.09, 0.34, 4), 'bone', { at: [Math.sin(a) * 0.64, 1.16, Math.cos(a) * 0.64], rot: [PI, 0, 0] });
    }),
    P(tor(0.6, 0.05, 18), 'cyan', { at: [0, 1.3, 0], rot: TUBE, em: 0.8 }),
    ...Array.from({ length: 6 }, (_, i) => {
      const a = (i / 6) * 6.283;
      return P(cone(0.09, 1.15, 4), i % 2 ? 'accent' : 'bone', {
        at: [Math.sin(a) * 0.34, 0.62, Math.cos(a) * 0.34],
        rot: [PI, 0, 0],
        piv: [Math.sin(a) * 0.34, 1.2, Math.cos(a) * 0.34],
        ax: [Math.cos(a), 0, -Math.sin(a)],
        idle: [0.3, i * 1.7],
        pose: [-1, 0],
      });
    }),
  ],
  // A dead man in a brass helmet, dragging his air hose. The light inside is not his.
  diver: () => [
    ...limb('iron', 'black', 'steel', 'black', 0.19, 0.95),
    P(cyl(0.34, 0.24, 0.6, 9), 'accent', { at: [0, 0.98, 0], scl: [1, 1, 0.8], flat: 1 }),
    P(cyl(0.3, 0.36, 0.14, 10), 'steel', { at: [0, 1.28, 0] }),
    P(sph(0.36, 10, 8), 'bone', { at: [0, 1.56, 0] }),
    P(cyl(0.22, 0.24, 0.1, 10), 'iron', { at: [0, 1.56, 0.3], rot: TUBE }),
    P(cyl(0.17, 0.17, 0.05, 10), 'red', { at: [0, 1.56, 0.36], rot: TUBE, em: 1 }),
    P(box(0.045, 0.4, 0.05), 'black', { at: [0, 1.56, 0.4], rot: [0, 0, 0.5] }),
    P(box(0.045, 0.4, 0.05), 'black', { at: [0, 1.56, 0.4], rot: [0, 0, -0.8] }),
    P(tube([[0, 1.75, -0.3, 0.06], [0.1, 1.5, -0.7, 0.06], [-0.1, 0.8, -0.9, 0.05], [0.1, 0.2, -1.3, 0.04]], 6), 'black', { idle: [0.1, 0] }),
    ...mir(s => [
      P(ico(0.2, 0), 'steel', { at: [0.38 * s, 1.2, 0], scl: [1, 0.7, 1], flat: 1 }),
      P(cap(0.1, 0.36), 'accent', { at: [0.34 * s, 0.98, 0.26], rot: [1.3, 0, 0] }),
    ]),
    P(cyl(0.07, 0.07, 1.3, 6), 'iron', { at: [0.2, 1.0, 0.75], rot: TUBE }),
    P(cone(0.15, 0.5, 4), 'white', { at: [0.2, 1.0, 1.6], rot: TUBE }),
    P(box(0.5, 0.06, 0.08), 'steel', { at: [0.2, 1.0, 1.2] }),
    P(box(0.14, 0.24, 0.3), 'black', { at: [0.2, 0.9, 0.36] }),
  ],
  // All neck and jaws, ribbed like a drain.
  lurker: () => [
    P(cyl(0.38, 0.56, 0.7, 8), 'accent', { at: [0, 0.3, -0.1], flat: 1 }),
    P(cyl(0.34, 0.4, 0.7, 8), 'accent', { at: [0, 0.85, -0.05], rot: [0.25, 0, 0], flat: 1 }),
    ...[0.22, 0.5, 0.78, 1.04].map(y => P(tor(0.5 - y * 0.12, 0.06, 10), 'bone', { at: [0, y, -0.08], rot: TUBE })),
    P(ico(0.44, 1), 'iron', { at: [0, 1.42, 0.2], scl: [0.95, 0.65, 1.4], rot: [-0.2, 0, 0], flat: 1 }),
    P(ico(0.4, 1), 'accent', { at: [0, 1.06, 0.4], scl: [0.9, 0.35, 1.4], flat: 1, piv: [0, 1.1, 0.0], ax: X, pose: [0.7, 0] }),
    P(sph(0.26, 7, 5), 'crimson', { at: [0, 1.2, 0.35], scl: [1, 0.6, 1.3], em: 0.6 }),
    ...mir(s => [
      ...[0.3, 0.55, 0.8].map((z, i) => P(cone(0.06, 0.34, 4), 'white', { at: [(0.3 - i * 0.07) * s, 1.18, z], rot: [PI, 0, 0] })),
      ...[0.42, 0.68].map(z =>
        P(cone(0.05, 0.28, 4), 'white', { at: [0.26 * s, 1.26, z], piv: [0, 1.1, 0], ax: X, pose: [0.7, 0] }),
      ),
      P(sph(0.09, 6, 5), 'lime', { at: [0.32 * s, 1.56, 0.42], em: 1 }),
    ]),
    F(
      [
        [0.35, 0],
        [0.1, 0.42],
        [-0.05, 0.26],
        [-0.3, 0.5],
        [-0.35, 0.2],
        [-0.65, 0.2],
        [-0.55, -0.3],
      ],
      0.08,
      'bone',
      { at: [0, 1.6, -0.1] },
    ),
  ],
  // A giant tube worm: a banded chimney of a tube, and a plume of red feathers round a mouth.
  boilworm: () => [
    P(cyl(0.42, 0.62, 0.9, 9), 'iron', { at: [0, 0.35, 0], flat: 1 }),
    ...[0.2, 0.52, 0.8].map(y => P(tor(0.6 - y * 0.2, 0.07, 10), 'bone', { at: [0, y, 0], rot: TUBE })),
    P(cyl(0.3, 0.36, 1.1, 9), 'accent', { at: [0, 1.25, 0], piv: [0, 0.8, 0], ax: X, idle: [0.08, 0], pose: [0.35, 0] }),
    P(cyl(0.34, 0.24, 0.3, 9), 'bone', { at: [0, 1.85, 0], flat: 1, piv: [0, 0.8, 0], ax: X, idle: [0.08, 0], pose: [0.35, 0] }),
    P(sph(0.2, 8, 6), 'white', { at: [0, 1.94, 0.14], em: 1, piv: [0, 0.8, 0], ax: X, idle: [0.08, 0], pose: [0.35, 0] }),
    ...Array.from({ length: 9 }, (_, i) => {
      const a = (i / 9) * 6.283;
      return P(cone(0.13, 0.85, 4), 'red', {
        at: [Math.sin(a) * 0.42, 2.2, Math.cos(a) * 0.42],
        rot: [Math.cos(a) * 0.65, 0, -Math.sin(a) * 0.65],
        scl: [1, 1, 0.5],
        em: 0.3,
        piv: [0, 0.8, 0],
        ax: X,
        idle: [0.08, 0],
        pose: [0.35, 0],
      });
    }),
  ],
  // One claw far too big for it, cocked back over its shoulder.
  snapper: () => [
    ...[0, 1, 2, 3].map(i =>
      P(sph(0.34 - i * 0.05, 9, 6), i % 2 ? 'bone' : 'accent', { at: [0, 0.5 - i * 0.05, 0.2 - i * 0.3], scl: [1, 0.85, 1], flat: 1 }),
    ),
    P(cone(0.3, 0.34, 5), 'bone', { at: [0, 0.3, -0.95], rot: [-1.9, 0, 0], scl: [1.3, 1, 0.3], flat: 1 }),
    P(cone(0.1, 0.5, 4), 'accent', { at: [0, 0.66, 0.6], rot: [1.3, 0, 0], flat: 1 }),
    ...mir(s => [
      P(sph(0.09, 6, 5), 'yellow', { at: [0.17 * s, 0.74, 0.4], em: 1 }),
      P(cyl(0.02, 0.02, 1.1, 4), 'bone', { at: [0.25 * s, 0.9, 0.75], rot: [1, 0, -0.35 * s], idle: [0.12, s] }),
      ...[-0.25, 0, 0.25].map((z, i) =>
        P(cone(0.05, 0.6, 4), 'bone', { at: [0.42 * s, 0.22, z], rot: [0, 0, -2.3 * s], piv: [0.2 * s, 0.35, z], ax: Y, walk: [0.5, i * 2.1 + (s > 0 ? 0 : PI)] }),
      ),
    ]),
    P(cap(0.1, 0.24, 6), 'accent', { at: [-0.34, 0.42, 0.4], rot: [1.2, 0, 0.2] }),
    P(cone(0.1, 0.34, 4), 'bone', { at: [-0.36, 0.4, 0.68], rot: TUBE }),
    ...[
      P(cap(0.13, 0.3, 7), 'accent', { at: [0.46, 0.55, 0.3], rot: [1.3, 0, 0] }),
      P(sph(0.38, 10, 7), 'red', { at: [0.5, 0.7, 0.85], scl: [0.75, 0.85, 1.3], flat: 1 }),
      P(cone(0.2, 0.7, 5), 'bone', { at: [0.5, 0.55, 1.5], rot: [1.65, 0, 0], flat: 1 }),
    ].map(p => ({ ...p, o: { ...p.o, piv: [0.4, 0.5, 0.1] as Vec3, ax: X, pose: [-0.55, 0.35] as Pair } })),
    // the thumb of it, open until it snaps
    P(cone(0.19, 0.72, 5), 'white', { at: [0.5, 1.02, 1.4], rot: [1.15, 0, 0], flat: 1, piv: [0.5, 0.85, 0.9], ax: X, pose: [-0.95, 0.4] }),
  ],
  // A sea dragon that could be a piece of weed, but for its eyes.
  dragon: () => [
    P(
      tube([
        [0, 1.95, 0.25, 0.16],
        [0, 1.8, -0.02, 0.2],
        [0, 1.35, 0.02, 0.28],
        [0, 0.95, -0.05, 0.24],
        [0, 0.6, -0.3, 0.14],
        [0, 0.45, -0.7, 0.09],
        [0, 0.62, -1.0, 0.05],
        [0, 0.84, -0.9, 0.03],
      ]),
      'accent',
      { flat: 1, idle: [0.06, 0], ax: X, piv: [0, 1.2, 0] },
    ),
    ...[1.6, 1.3, 1.02].map(y => P(tor(0.25, 0.045, 9), 'bone', { at: [0, y, 0], rot: TUBE })),
    P(ico(0.22, 1), 'accent', { at: [0, 2.0, 0.3], scl: [0.9, 0.9, 1.2], flat: 1 }),
    P(cyl(0.05, 0.1, 0.62, 7), 'bone', { at: [0, 1.9, 0.72], rot: [1.75, 0, 0], piv: [0, 1.95, 0.3], ax: X, pose: [-0.35, 0.3] }),
    P(cyl(0.12, 0.05, 0.12, 7), 'red', { at: [0, 1.85, 1.04], rot: [1.75, 0, 0], em: 0.5, piv: [0, 1.95, 0.3], ax: X, pose: [-0.35, 0.3] }),
    ...mir(s => [
      P(sph(0.08, 6, 5), 'yellow', { at: [0.19 * s, 2.06, 0.38], em: 1 }),
      // leaves for fins
      ...[
        [0.1, 2.35, 0.1, 0.5],
        [0.34, 1.62, -0.1, 0.62],
        [0.32, 1.1, -0.15, 0.55],
        [0.2, 0.62, -0.5, 0.42],
      ].flatMap(([x, y, z, l], i) => {
        const o: PartOpts = { piv: [x! * s * 0.5, y!, z!], ax: Z, idle: [0.16, i * 1.3] };
        return [
          P(cyl(0.02, 0.035, l!, 4), 'bone', { at: [(x! + l! * 0.3) * s, y! + 0.06, z!], rot: [0, 0, -1.1 * s], ...o }),
          P(ico(0.2, 0), i % 2 ? 'moss' : 'weed', { at: [(x! + l! * 0.72) * s, y! + 0.2, z!], scl: [1.2, 0.95, 0.22], rot: [0, 0.3 * s, 0.5 * s], flat: 1, ...o }),
        ];
      }),
    ]),
  ],
  // A robed statue, hooded, with its hands over its eyes until it strikes.
  watcher: () => [
    P(cyl(0.34, 0.52, 1.25, 8), 'accent', { at: [0, 0.62, 0], flat: 1 }),
    ...[0, 1, 2, 3, 4, 5].map(i => P(cyl(0.03, 0.06, 1.15, 4), 'bone', { at: [Math.sin(i * 1.05 - 0.52) * 0.45, 0.58, Math.cos(i * 1.05 - 0.52) * 0.45], rot: [-Math.cos(i * 1.05 - 0.52) * 0.14, 0, Math.sin(i * 1.05 - 0.52) * 0.14] })),
    P(ico(0.42, 0), 'accent', { at: [0, 1.32, -0.02], scl: [1.15, 0.6, 0.85], flat: 1 }),
    P(sph(0.3, 9, 7), 'bone', { at: [0, 1.72, 0.04], scl: [0.9, 1.1, 0.95], flat: 1 }),
    P(dome(0.38, 10, 5, 0.62), 'accent', { at: [0, 1.74, -0.06], flat: 1 }),
    ...mir(s => [
      P(sph(0.075, 6, 4), 'red', { at: [0.12 * s, 1.74, 0.3], em: 1 }),
      // broken wings
      F(
        [
          [-0.2, 0.3],
          [-0.55, 1.15],
          [-0.95, 0.9],
          [-0.75, 0.35],
          [-1.0, 0.1],
          [-0.5, -0.45],
        ],
        0.1,
        s > 0 ? 'accent' : 'bone',
        { at: [0.2 * s, 1.25, 0], rot: [0, -0.75 * s, 0], scl: s > 0 ? 1 : [1, 0.7, 0.8] },
      ),
      ...[
        P(cap(0.11, 0.42, 7), 'accent', { at: [0.42 * s, 1.35, 0.22], rot: [1.0, 0, 0.15 * s], flat: 1 }),
        P(cap(0.09, 0.36, 7), 'bone', { at: [0.3 * s, 1.55, 0.44], rot: [-0.4, 0, 0.6 * s], flat: 1 }),
        P(cone(0.12, 0.34, 4), 'white', { at: [0.17 * s, 1.78, 0.46], rot: [0, 0, 0.35 * s], scl: [1, 1, 0.5], flat: 1 }),
      ].map(p => ({ ...p, o: { ...p.o, piv: [0.4 * s, 1.35, 0] as Vec3, ax: X, pose: [-1.1, 1.2] as Pair } })),
    ]),
  ],
  // What is left of a helmsman, still holding on to the wheel.
  helmsman: () => [
    ...limb('iron', 'black', 'rust', 'black', 0.19, 1),
    P(cyl(0.4, 0.28, 0.66, 9), 'accent', { at: [0, 1.0, 0], scl: [1, 1, 0.8], flat: 1 }),
    P(cyl(0.3, 0.52, 0.5, 9), 'accent', { at: [0, 0.68, -0.04], scl: [1, 1, 0.85], flat: 1 }),
    ...[0.84, 1.02, 1.2].map(y => P(sph(0.04, 5, 4), 'brass', { at: [0.1, y, 0.32], em: 0.4 })),
    P(sph(0.26, 9, 7), 'bone', { at: [0, 1.56, 0.02], flat: 1 }),
    P(box(0.28, 0.1, 0.2), 'bone', { at: [0, 1.36, 0.1], flat: 1 }),
    P(cyl(0.34, 0.27, 0.2, 9), 'accent', { at: [0, 1.82, -0.02], flat: 1 }),
    P(cyl(0.2, 0.24, 0.05, 8), 'black', { at: [0, 1.72, 0.22], rot: [0.35, 0, 0] }),
    P(sph(0.07, 6, 5), 'brass', { at: [0, 1.83, 0.3], em: 0.6 }),
    ...mir(s => [
      P(sph(0.075, 6, 4), 'red', { at: [0.1 * s, 1.56, 0.25], em: 1 }),
      P(ico(0.17, 0), 'brass', { at: [0.42 * s, 1.28, 0], scl: [1.2, 0.5, 1], flat: 1 }),
      P(cap(0.1, 0.46, 7), 'accent', { at: [0.42 * s, 1.1, 0.3], rot: [1.25, 0, -0.1 * s], piv: [0.4 * s, 1.25, 0], ax: X, pose: [-1.0, 1.1] }),
      P(sph(0.1, 6, 5), 'bone', { at: [0.44 * s, 1.0, 0.64], piv: [0.4 * s, 1.25, 0], ax: X, pose: [-1.0, 1.1] }),
    ]),
    // hide 1: gone while it is flying
    ...shipwheel(0.58).map(p => {
      const [x, y, z] = p.o.at ?? [0, 0, 0];
      return { ...p, o: { ...p.o, at: [x, y + 1.05, z + 0.72] as Vec3, piv: [0, 1.25, 0] as Vec3, ax: X, pose: [-0.8, 0] as Pair, hide: 1 } };
    }),
  ],
  wheel: () => shipwheel(0.72).map(p => ({ ...p, o: { ...p.o, rot: [(p.o.rot?.[0] ?? 0) + PI / 2, 0, p.o.rot?.[2] ?? 0] as Vec3, at: [p.o.at?.[0] ?? 0, 0, p.o.at?.[1] ?? 0] as Vec3 } })),
  // A squat crab that carries a geode, open at the front.
  geodeback: () => [
    P(ico(0.7, 1), 'iron', { at: [0, 0.5, 0], scl: [1.15, 0.5, 1], flat: 1 }),
    P(dome(0.86, 9, 5, 0.55), 'accent', { at: [0, 0.62, -0.2], flat: 1 }),
    ...[
      [0, 1.35, -0.1, 0.34, 1.35, 0, -0.1],
      [0.42, 1.2, -0.25, 0.25, 1.0, 0.55, -0.1],
      [-0.44, 1.2, -0.15, 0.27, 1.1, -0.5, 0],
      [0.16, 1.15, -0.62, 0.24, 0.95, 0.2, -0.65],
      [-0.25, 1.08, 0.35, 0.2, 0.75, -0.25, 0.5],
      [0.3, 1.05, 0.3, 0.18, 0.7, 0.35, 0.5],
    ].map(([x, y, z, r, h, a, b], i) => P(oct(1), i % 3 === 1 ? 'white' : 'sky', { at: [x!, y!, z!], scl: [r!, h! * 0.62, r!], rot: [b!, 0, -a!], em: 0.55, flat: 1 })),
    ...mir(s => [
      P(sph(0.08, 6, 5), 'red', { at: [0.2 * s, 0.72, 0.72], em: 1 }),
      ...[-0.4, 0, 0.4].map((z, i) =>
        P(cone(0.11, 0.8, 4), 'bone', { at: [0.86 * s, 0.3, z * 1.2], rot: [0, -z * s, -2.1 * s], piv: [0.5 * s, 0.4, z], ax: Y, walk: [0.45, i * 2.1 + (s > 0 ? 0 : PI)] }),
      ),
      ...[
        P(cap(0.14, 0.34, 6), 'accent', { at: [0.6 * s, 0.52, 0.62], rot: [1.2, 0, -0.3 * s] }),
        P(oct(0.3), 'sky', { at: [0.62 * s, 0.5, 1.08], scl: [0.8, 0.8, 1.6], em: 0.4, flat: 1 }),
      ].map(p => ({ ...p, o: { ...p.o, piv: [0.5 * s, 0.5, 0.3] as Vec3, ax: X, pose: [0.5, 0] as Pair } })),
    ]),
  ],
  // An eel with no jaw: a round mouth full of hooks on a body of slime.
  hagfish: () => [
    ...[0, 1, 2, 3, 4, 5].map(i =>
      P(sph(0.27 - i * 0.03, 8, 6), i % 2 ? 'rot' : 'accent', { at: [0, 0.62 - i * 0.05, 0.3 - i * 0.28], scl: [1, 0.95, 1.25], flat: 1, piv: [0, 0.6, 0.3 - i * 0.14], ax: Y, walk: [0.16 + i * 0.07, -i * 0.9], idle: [0.1 + 0.04 * i, -i * 0.8] }),
    ),
    F(
      [
        [0.3, 0],
        [0, 0.3],
        [-0.45, 0.12],
        [-0.4, -0.16],
      ],
      0.05,
      'rot',
      { at: [0, 0.42, -1.3], piv: [0, 0.6, -0.4], ax: Y, walk: [0.55, -5], idle: [0.34, -4.4] },
    ),
    P(tor(0.22, 0.09, 10), 'pink', { at: [0, 0.64, 0.56], pose: [0, 0] }),
    P(cyl(0.2, 0.16, 0.1, 9), 'crimson', { at: [0, 0.64, 0.52], rot: TUBE, em: 0.5 }),
    ...Array.from({ length: 7 }, (_, i) => {
      const a = (i / 7) * 6.283;
      return P(cone(0.05, 0.24, 4), 'white', { at: [Math.sin(a) * 0.2, 0.64 + Math.cos(a) * 0.2, 0.68], rot: [PI / 2 + Math.cos(a) * 0.4, 0, Math.sin(a) * 0.4] });
    }),
    ...mir(s => [
      P(sph(0.045, 5, 4), 'white', { at: [0.19 * s, 0.8, 0.4], em: 1 }),
      P(cone(0.03, 0.34, 4), 'pink', { at: [0.24 * s, 0.6, 0.8], rot: [1.3, 0, -0.6 * s], idle: [0.2, s] }),
    ]),
  ],
  spike: () => [P(oct(1), 'sky', { at: [0, 0.55, 0], scl: [0.34, 1.2, 0.34], em: 0.6, flat: 1 }), P(oct(1), 'white', { at: [0.3, 0.25, 0.1], scl: [0.18, 0.6, 0.18], rot: [0, 0, -0.5], em: 0.6, flat: 1 })],
  // ---------- what the places do: see perils.ts ----------
  weedbed: () =>
    Array.from({ length: 11 }, (_, i) => {
      const a = i * 2.4,
        r = 0.9 * Math.sqrt(i / 11),
        x = Math.sin(a) * r,
        z = Math.cos(a) * r,
        h = 0.34 + ((i * 7) % 5) * 0.07;
      // one unit across: the view stretches it to fit
      return [-1, 0, 1].map(s =>
        P(cone(0.05, h * 1.5, 3), (i + s) % 3 ? 'olive' : 'lime', { at: [x + s * 0.07, h * 0.5, z + (i % 2) * 0.05], rot: [0.35 * Math.cos(a), a, s * 0.55], scl: [1, 1, 0.45], sway: 0.5, flat: 1 }),
      );
    }).flat(),
  // Stands, leans and falls over forwards (pose x is how far). Its foot stays where it is.
  toppler: () => {
    const fall: PartOpts = { piv: [0, 0.34, 0.3], ax: X, pose: [1.52, 0], flat: 1 };
    return [
      P(box(1.25, 0.24, 1.25), 'r7b', { at: [0, 0.12, 0], flat: 1 }),
      P(box(0.5, 0.06, 0.1), 'black', { at: [0.1, 0.36, 0.5], rot: [0, 0.3, 0] }),
      ...[0, 1, 2, 3, 4].map(i => P(cyl(0.42, 0.44, 1.02, 10), i % 2 ? 'r7a' : 'r7b', { at: [0, 0.86 + i * 1.04, 0], rot: [0, i * 0.5, 0], ...fall })),
      ...[1.38, 3.46].map(y => P(tor(0.45, 0.05, 10), 'moss', { at: [0, y, 0], rot: TUBE, ...fall })),
      P(box(0.14, 0.9, 0.05), 'black', { at: [0.12, 1.2, 0.43], rot: [0, 0, 0.5], ...fall }),
      P(box(0.1, 0.7, 0.05), 'black', { at: [-0.1, 1.8, 0.43], rot: [0, 0, -0.4], ...fall }),
      P(cyl(0.72, 0.42, 0.34, 10), 'r7b', { at: [0, 5.95, 0], ...fall }),
      P(box(1.3, 0.22, 1.3), 'r7b', { at: [0, 6.2, 0], ...fall }),
    ];
  },
  // A horned mine on the sand, with a length of chain.
  seamine: () => [
    P(sph(0.62, 11, 8), 'iron', { at: [0, 0.62, 0], flat: 1 }),
    P(tor(0.63, 0.06, 14), 'rust', { at: [0, 0.62, 0], rot: TUBE }),
    ...Array.from({ length: 9 }, (_, i) => {
      const a = i * 2.4,
        y = 1 - (i / 8) * 1.25,
        r = Math.sqrt(Math.max(0, 1 - y * y)),
        d: Vec3 = [Math.sin(a) * r, y, Math.cos(a) * r];
      return [
        P(cyl(0.07, 0.1, 0.24, 6), 'steel', { at: [d[0] * 0.68, 0.62 + y * 0.68, d[2] * 0.68], rot: [Math.acos(y) * Math.cos(a), 0, -Math.acos(y) * Math.sin(a)] }),
        P(sph(0.07, 6, 4), 'red', { at: [d[0] * 0.82, 0.62 + y * 0.82, d[2] * 0.82], em: 0.9 }),
      ];
    }).flat(),
    ...[0, 1, 2, 3].map(i => P(tor(0.13, 0.04, 8), 'rust', { at: [0.62 + i * 0.2, 0.07, 0.3 + i * 0.08], rot: [PI / 2, 0, 0], scl: [1.2, 0.8, 1] })),
  ],
  // A cluster of crystal round one tall one, which lights up.
  chime: () => [
    P(oct(1), 'sky', { at: [0, 1.5, 0], scl: [0.42, 1.55, 0.42], rot: [0.08, 0, 0], em: 0.5, flat: 1 }),
    ...[0, 1, 2, 3, 4].map(i => {
      const a = i * 1.257;
      return P(oct(1), i % 2 ? 'r8b' : 'white', { at: [Math.sin(a) * 0.5, 0.45, Math.cos(a) * 0.5], scl: [0.2, 0.62 + (i % 3) * 0.16, 0.2], rot: [Math.cos(a) * 0.5, 0, -Math.sin(a) * 0.5], em: 0.25, flat: 1 });
    }),
    P(tor(0.52, 0.05, 12), 'brass', { at: [0, 1.5, 0], rot: TUBE }),
  ],
  // A slab of whale: fat, meat and two ribs.
  carrion: () => [
    P(ico(0.9, 1), 'pink', { at: [0, 0.38, 0], scl: [1.35, 0.55, 1], flat: 1 }),
    P(ico(0.8, 1), 'cream', { at: [0.15, 0.62, -0.05], scl: [1.25, 0.42, 0.9], flat: 1 }),
    P(ico(0.7, 1), 'steel', { at: [-0.25, 0.74, -0.25], scl: [1.3, 0.4, 0.8], flat: 1 }),
    ...[-0.35, 0.2, 0.7].map((x, i) =>
      P(tube([[x, 0.4, 0.5, 0.1], [x + 0.05, 1.05, 0.55, 0.1], [x + 0.1, 1.5, 0.15, 0.08], [x + 0.1, 1.55 - i * 0.1, -0.3, 0.04]], 6), 'bone', { flat: 1 }),
    ),
    ...[0.2, 1.9, 3.1, 4.6].map(a => P(sph(0.2, 6, 5), 'crimson', { at: [Math.sin(a) * 1.15, 0.14, Math.cos(a) * 0.9], scl: [1, 0.6, 1], flat: 1 })),
  ],
  mound: () => [
    P(ico(0.7, 1), 'g1b', { at: [0, 0, 0], scl: [1, 0.42, 1], flat: 1 }),
    P(ico(0.4, 0), 'accent', { at: [0, 0.16, 0], scl: [1.2, 0.4, 1.2], flat: 1 }),
  ],
  // A veiled mourner under a crown of candles.
  chorister: () => [
    P(cone(0.5, 1.5, 8), 'accent', { at: [0, 0.95, 0], sway: 0.35, flat: 1 }),
    P(cone(0.32, 1.0, 6), 'iron', { at: [0, 1.15, 0.08], flat: 1 }),
    P(cone(0.32, 0.8, 7), 'bone', { at: [0, 1.85, -0.04], flat: 1 }),
    P(sph(0.19, 8, 6), 'black', { at: [0, 1.72, 0.12] }),
    ...mir(s => [
      P(sph(0.05, 5, 4), 'yellow', { at: [0.07 * s, 1.74, 0.3], em: 1 }),
      P(cone(0.14, 0.7, 5), 'bone', {
        at: [0.42 * s, 1.36, 0.12],
        rot: [0, 0, 2.2 * s],
        piv: [0.2 * s, 1.4, 0],
        ax: Z,
        pose: [0.8 * s, 0],
        idle: [0.1, 0],
      }),
    ]),
    P(tor(0.46, 0.05, 18), 'yellow', { at: [0, 2.12, -0.05], rot: TUBE, em: 1, idle: [0.1, 0] }),
    ...[0, 1, 2, 3, 4].map(i =>
      P(cone(0.06, 0.3, 4), 'white', { at: [Math.sin(i * 1.257) * 0.46, 2.28, -0.05 + Math.cos(i * 1.257) * 0.46], em: 1, idle: [0.1, 0] }),
    ),
  ],
  // A walking chapel: plates stacked up its back, ringed with spikes.
  shellback: () => [
    P(ico(1.12, 1), 'iron', { at: [0, 1.05, -0.35], scl: [1.05, 0.8, 1.1], flat: 1 }),
    ...[0, 1, 2].map(i =>
      P(cyl(0.72 - i * 0.24, 1.02 - i * 0.24, 0.26, 7), i % 2 ? 'accent' : 'bone', {
        at: [0, 1.6 + i * 0.27, -0.42 - i * 0.06],
        rot: [-0.12, 0.3 * i, 0],
        flat: 1,
      }),
    ),
    P(cone(0.22, 0.7, 5), 'bone', { at: [0, 2.6, -0.56], rot: [-0.12, 0, 0] }),
    ...Array.from({ length: 9 }, (_, i) => {
      const a = (i / 8 - 0.5) * 4.4 + PI;
      return P(cone(0.16, 0.6, 5), 'bone', {
        at: [Math.sin(a) * 1.2, 1.25, -0.35 + Math.cos(a) * 1.25],
        rot: [1.1 * Math.cos(a), 0, -1.1 * Math.sin(a)],
      });
    }),
    P(ico(0.55, 1), 'accent', { at: [0, 0.6, 0.6], scl: [1.3, 0.75, 1], flat: 1 }),
    P(box(0.6, 0.12, 0.1), 'red', { at: [0, 0.72, 1.1], em: 0.8 }),
    ...mir(s => [
      P(cyl(0.06, 0.08, 0.4, 5), 'accent', { at: [0.26 * s, 1.0, 0.95], rot: [0.5, 0, 0] }),
      P(sph(0.13, 7, 5), 'yellow', { at: [0.26 * s, 1.2, 1.06], em: 1 }),
      ...[-0.6, 0, 0.55].map((z, i) =>
        P(cone(0.18, 1.1, 5), 'accent', {
          at: [1.2 * s, 0.38, z],
          rot: [0, 0, -2.1 * s],
          piv: [0.7 * s, 0.5, z],
          ax: Y,
          walk: [0.4, i * 2.1 + (s > 0 ? 0 : PI)],
        }),
      ),
      ...(
        [
          [cap(0.2, 0.5), 'accent', [0.86, 0.8, 1.0], [1.1, 0, -0.3 * s]],
          [ico(0.42, 1), 'bone', [0.86, 0.78, 1.55], [0, 0, 0]],
          [cone(0.2, 0.7, 4), 'white', [0.7, 0.8, 2.1], [PI / 2, 0, 0.2 * s]],
          [cone(0.15, 0.55, 4), 'iron', [1.05, 0.7, 2.0], [PI / 2, 0, -0.1 * s]],
        ] as [Geo, RampId, Vec3, Vec3][]
      ).map(([g, c, q, rot]) =>
        P(g, c, { at: [q[0] * s, q[1], q[2]], rot, flat: 1, piv: [0.7 * s, 0.8, 0.5], ax: X, pose: [-1.9, 0.3] }),
      ),
    ]),
  ],
  // A crab the size of a boat, wearing one: iron plates, a mast it never shook off, one arm all crusher.
  crab: () => {
    const arm = (g: Geo, c: RampId, at: Vec3, rot: Vec3, s: number, o: PartOpts = {}) =>
      P(g, c, { at, rot, piv: [1.4 * s, 1.3, 0.4], ax: X, pose: [-0.5, -1.2], flat: 1, ...o });
    return [
      P(ico(1.6, 1), 'black', { at: [0, 1.25, 0], scl: [1.4, 0.55, 1.05], flat: 1 }),
      // plates, lapped from the front to the back
      ...(
        [
          [0, 1.85, 0.85, 1.35, 'accent'],
          [0, 2.1, 0.2, 1.7, 'bone'],
          [0, 2.25, -0.5, 1.45, 'accent'],
          [0, 2.05, -1.1, 1.0, 'bone'],
        ] as const
      ).map(([x, y, z, w, c], i) => P(cyl(0.5, 1, 0.36, 7), c, { at: [x, y, z], scl: [w, 1, 0.62], rot: [0.42 - i * 0.28, 0, 0], flat: 1 })),
      // what shows between them once they split
      ...[0.55, -0.15, -0.8].map((z, i) => P(box(2.9 - i * 0.4, 0.2, 0.17), 'red', { at: [0, 2.24, z], rot: [0, 0.12 - i * 0.1, 0], em: 1, hide: 2 })),
      P(box(0.16, 0.2, 2.3), 'red', { at: [0.5, 2.4, -0.1], rot: [0, 0.5, 0], em: 1, hide: 2 }),
      // spikes along the rim
      ...Array.from({ length: 11 }, (_, i) => {
        const a = (i / 10 - 0.5) * 4.2 + PI;
        return P(cone(0.2, 0.75 + (i % 2) * 0.35, 5), 'bone', {
          at: [Math.sin(a) * 2.15, 1.6, Math.cos(a) * 1.55],
          rot: [1.0 * Math.cos(a), 0, -1.0 * Math.sin(a)],
        });
      }),
      // the mast and its cross
      ...group(
        [
          P(cyl(0.12, 0.16, 2.0, 6), 'iron', { at: [0, 1, 0] }),
          P(box(1.2, 0.16, 0.16), 'iron', { at: [0, 1.4, 0] }),
          P(cone(0.16, 0.4, 6), 'bone', { at: [0, 2.15, 0] }),
          ...mir(s => [P(cyl(0.02, 0.02, 1.3, 4), 'steel', { at: [0.28 * s, 0.8, 0], rot: [0, 0, 0.45 * s] })]),
        ],
        [-0.85, 1.95, -0.7],
        [-0.35, 0.3, 0.35],
      ),
      // face
      P(box(1.3, 0.34, 0.34), 'black', { at: [0, 1.15, 1.45] }),
      P(box(0.8, 0.1, 0.1), 'red', { at: [0, 1.2, 1.63], em: 0.9 }),
      ...mir(s => [
        P(cone(0.16, 0.75, 4), 'white', { at: [0.32 * s, 0.95, 1.7], rot: [PI, 0, 0.45 * s], idle: [0.14, s], ax: Z, piv: [0.32 * s, 1.2, 1.6] }),
        P(cone(0.12, 0.5, 4), 'white', { at: [0.68 * s, 1.0, 1.55], rot: [PI, 0, 0.3 * s] }),
        P(cyl(0.09, 0.13, 0.75, 6), 'accent', { at: [0.42 * s, 1.95, 1.35], rot: [0.35, 0, -0.2 * s], idle: [0.1, s] }),
        P(sph(0.22, 8, 6), 'yellow', { at: [0.5 * s, 2.35, 1.5], em: 1, idle: [0.1, s] }),
        P(cone(0.2, 0.35, 5), 'iron', { at: [0.5 * s, 2.6, 1.42], rot: [-0.3, 0, 0], idle: [0.1, s] }),
        ...[-0.9, -0.2, 0.5]
          .map((z, i) => {
            const o: PartOpts = { piv: [1.4 * s, 1.1, z], ax: Y, walk: [0.32, i * 2.1 + (s > 0 ? 0 : PI)], flat: 1 };
            return [
              P(cone(0.26, 1.6, 5), 'accent', { at: [2.1 * s, 1.35, z], rot: [0, 0, -1.2 * s], ...o }),
              P(ico(0.24, 0), 'bone', { at: [2.75 * s, 1.55, z * 1.1], ...o }),
              P(cone(0.2, 1.7, 5), 'bone', { at: [2.95 * s, 0.75, z * 1.2], rot: [PI, 0, 0.18 * s], ...o }),
            ];
          })
          .flat(),
      ]),
      // the crusher
      arm(cap(0.36, 0.9), 'accent', [1.75, 1.25, 1.1], [1.2, 0, -0.5], 1),
      arm(ico(0.95, 1), 'iron', [1.8, 1.25, 2.1], [0, 0, 0], 1, { scl: [0.9, 0.75, 1.1] }),
      arm(ico(0.62, 0), 'bone', [1.8, 1.72, 2.0], [0, 0.3, 0], 1, { scl: [1.1, 0.5, 1.3] }),
      arm(cone(0.5, 1.6, 5), 'bone', [1.4, 1.35, 3.35], [PI / 2, 0, 0.22], 1),
      arm(cone(0.36, 1.25, 5), 'accent', [2.2, 1.15, 3.15], [PI / 2, 0, -0.18], 1),
      ...[0, 1, 2].map(i => arm(cone(0.1, 0.32, 4), 'white', [1.78 - i * 0.05, 1.3, 2.9 + i * 0.32], [0, 0, 1.57], 1)),
      // and the small, quick one
      arm(cap(0.24, 0.8), 'accent', [-1.6, 1.2, 1.1], [1.2, 0, 0.5], -1),
      arm(ico(0.46, 1), 'iron', [-1.6, 1.15, 1.85], [0, 0, 0], -1, { scl: [0.85, 0.7, 1.2] }),
      arm(cone(0.2, 1.1, 4), 'bone', [-1.42, 1.2, 2.7], [PI / 2, 0, -0.12], -1),
      arm(cone(0.15, 0.95, 4), 'bone', [-1.82, 1.1, 2.6], [PI / 2, 0, 0.14], -1),
    ];
  },
  // Mostly mouth. A jaw like a rowing boat, ribs showing through, and a caged light held out for you to follow.
  angler: () => {
    const jaw: PartOpts = { piv: [0, 1, 0.1], ax: X, pose: [0.5, 0.15] };
    return [
      P(ico(1.45, 1), 'accent', { at: [0, 1.85, -0.35], scl: [0.95, 0.85, 1.25], flat: 1 }),
      P(ico(1.1, 1), 'black', { at: [0, 1.55, 0.55], scl: [1.05, 0.65, 0.8], flat: 1 }),
      // brow and skull plate
      P(ico(0.95, 0), 'bone', { at: [0, 2.5, 0.45], scl: [1.15, 0.42, 1.0], rot: [0.25, 0, 0], flat: 1 }),
      P(sph(0.7, 9, 6), 'crimson', { at: [0, 1.4, 0.75], scl: [1, 0.55, 0.8], em: 0.35 }),
      P(sph(0.8, 9, 6), 'red', { at: [0, 1.5, 0.75], scl: [1.1, 0.7, 0.9], em: 1, hide: 2 }),
      // jaws
      P(tor(1.2, 0.24, 10, PI), 'bone', { at: [0, 0.85, 0.35], rot: [PI / 2, 0, 0], scl: [1, 1.35, 1], flat: 1, ...jaw }),
      P(tor(1.05, 0.2, 10, PI), 'iron', { at: [0, 2.0, 0.4], rot: [PI / 2, 0, 0], scl: [1, 1.2, 1], flat: 1 }),
      ...Array.from({ length: 9 }, (_, i) => {
        const a = (i / 8 - 0.5) * 2.5;
        return P(cone(0.13, 0.85 + (i % 2) * 0.4, 4), 'white', {
          at: [Math.sin(a) * 1.18, 1.25, 0.35 + Math.cos(a) * 1.5],
          rot: [0.18 * Math.cos(a), 0, -0.18 * Math.sin(a)],
          ...jaw,
        });
      }),
      ...Array.from({ length: 8 }, (_, i) => {
        const a = (i / 7 - 0.5) * 2.2;
        return P(cone(0.11, 0.7 + (i % 2) * 0.3, 4), 'white', { at: [Math.sin(a) * 1.03, 1.75, 0.4 + Math.cos(a) * 1.22], rot: [PI, 0, 0] });
      }),
      // ribs
      ...[-0.35, -0.85, -1.35].map((z, i) =>
        P(tor(1.32 - i * 0.2, 0.09, 12, PI), 'bone', { at: [0, 1.75, z], scl: [1, 1, 1.4] }),
      ),
      ...mir(s => [
        P(sph(0.17, 8, 6), 'cyan', { at: [0.72 * s, 2.45, 1.2], em: 1 }),
        F(
          [
            [0.5, 0],
            [0.25, 0.9],
            [-0.05, 0.7],
            [-0.3, 1.2],
            [-0.45, 0.8],
            [-0.8, 0.9],
            [-0.5, 0],
          ],
          0.14,
          'accent',
          { at: [1.15 * s, 1.5, -0.4], rot: [0, 0, -1.2 * s], ax: Z, piv: [1.1 * s, 1.5, -0.4], idle: [0.3, 0], walk: [0.2, 0] },
        ),
      ]),
      // spine
      ...[0.1, -0.4, -0.9, -1.4].map((z, i) =>
        P(cone(0.13, 1.15 - i * 0.18, 4), 'bone', { at: [0, 3.2 - i * 0.18, z - 0.15], rot: [-0.6, 0, 0] }),
      ),
      P(cone(0.85, 1.7, 7), 'accent', { at: [0, 1.75, -2.2], rot: [-PI / 2, 0, 0], flat: 1 }),
      F(
        [
          [0.5, 0],
          [-0.3, 1.2],
          [-0.35, 0.65],
          [-0.9, 0.85],
          [-0.6, 0.1],
          [-1.0, -0.4],
          [-0.4, -0.45],
          [-0.3, -1],
        ],
        0.16,
        'accent',
        { at: [0, 1.75, -2.9], piv: [0, 1.7, -2], ax: Y, idle: [0.35, 0], walk: [0.3, 0] },
      ),
      // the light, in its cage
      P(
        tube([
          [0, 2.7, 0.3, 0.13],
          [0, 3.7, 0.9, 0.1],
          [0, 3.9, 1.8, 0.07],
          [0, 3.4, 2.5, 0.05],
        ]),
        'iron',
        { idle: [0.08, 0], piv: [0, 2.8, 0.4] },
      ),
      ...[
        P(oct(0.36), 'yellow', { at: [0, 2.95, 2.55], em: 1 }),
        ...[0, 1, 2].map(i => P(tor(0.44, 0.045, 10), 'bone', { at: [0, 2.95, 2.55], rot: [0, i * 1.047, 0] })),
        P(cone(0.3, 0.3, 6), 'iron', { at: [0, 3.42, 2.55] }),
      ].map(q => ((q.o = { ...q.o, idle: [0.08, 0], piv: [0, 2.8, 0.4] }), q)),
    ];
  },
  // The skull of something that was never alive, with horns swept back along its neck.
  coil: () => {
    const jaw: PartOpts = { ax: X, piv: [0, 0.8, 0], pose: [0.55, 0], idle: [0.05, 0] };
    return [
      P(ico(1.0, 1), 'iron', { at: [0, 1.15, -0.1], scl: [1, 0.8, 1.15], flat: 1 }),
      // long snout, bone over iron
      P(cone(0.8, 2.0, 6), 'bone', { at: [0, 1.4, 1.25], rot: [PI / 2, 0.52, 0], scl: [1, 1, 0.55], flat: 1 }),
      P(ico(0.72, 0), 'bone', { at: [0, 1.75, 0.2], scl: [1.2, 0.5, 1.2], flat: 1 }),
      P(cone(0.66, 1.7, 6), 'accent', { at: [0, 0.75, 1.1], rot: [PI / 2, 0.52, 0], scl: [1, 1, 0.35], flat: 1, ...jaw }),
      P(box(0.7, 0.14, 1.3), 'red', { at: [0, 1.05, 0.95], em: 0.8 }),
      P(box(0.13, 0.16, 1.7), 'red', { at: [0.08, 1.95, 0.75], rot: [0.28, 0.12, 0], em: 1, hide: 2 }),
      ...mir(s => [
        ...[0.75, 1.15, 1.55].map((z, i) => P(cone(0.09, 0.45, 4), 'white', { at: [(0.5 - i * 0.13) * s, 1.05, z], rot: [PI, 0, 0] })),
        ...[0.95, 1.4].map((z, i) => P(cone(0.08, 0.38, 4), 'white', { at: [(0.42 - i * 0.13) * s, 1.0, z], ...jaw })),
        P(sph(0.19, 7, 5), 'yellow', { at: [0.56 * s, 1.62, 0.72], em: 1 }),
        P(sph(0.11, 6, 4), 'yellow', { at: [0.74 * s, 1.4, 0.42], em: 1 }),
        P(
          tube(
            [
              [0.55 * s, 1.75, -0.2, 0.24],
              [1.15 * s, 2.3, -0.7, 0.18],
              [1.3 * s, 2.5, -1.5, 0.11],
              [1.05 * s, 2.35, -2.2, 0.02],
            ],
            6,
          ),
          'bone',
        ),
        F(
          [
            [0.4, 0],
            [-0.2, 0.9],
            [-0.3, 0.5],
            [-0.8, 0.75],
            [-0.6, 0],
          ],
          0.1,
          'accent',
          { at: [0.85 * s, 1.05, -0.3], rot: [0, 0, -1.3 * s], idle: [0.12 * s, 0], ax: Z, piv: [0.8 * s, 1, -0.3] },
        ),
      ]),
    ];
  },
  // One link of it: an iron plate over a rib cage with a light inside.
  coilseg: () => [
    P(sph(0.78, 9, 6), 'black', { at: [0, 0.85, 0], scl: [1, 0.8, 0.85] }),
    P(ico(0.85, 0), 'accent', { at: [0, 1.32, -0.02], scl: [1.1, 0.5, 0.95], flat: 1 }),
    P(cone(0.24, 0.95, 4), 'bone', { at: [0, 1.95, -0.2], rot: [-0.6, 0, 0] }),
    P(box(0.9, 0.1, 0.12), 'yellow', { at: [0, 1.32, 0.68], em: 1 }),
    P(box(1.2, 0.16, 0.13), 'red', { at: [0, 1.74, 0.18], rot: [0, 0.3, 0], em: 1, hide: 2 }),
    ...mir(s => [
      P(
        tube(
          [
            [0.5 * s, 1.45, 0.1, 0.13],
            [1.05 * s, 1.2, 0.12, 0.11],
            [1.2 * s, 0.6, 0.12, 0.08],
            [0.95 * s, 0.1, 0.12, 0.02],
          ],
          5,
        ),
        'bone',
        { ax: Y, walk: [0.3, 0], piv: [0.7 * s, 0.6, 0] },
      ),
      P(cone(0.13, 0.6, 4), 'bone', { at: [0.62 * s, 1.72, -0.25], rot: [-0.5, 0, -0.75 * s] }),
    ]),
  ],
  // A cathedral bell with its chain still on, and the hands of everyone who went down with it.
  bell: () => {
    const sw: PartOpts = { ax: X, piv: [0, 4.2, 0], pose: [0.4, 0], idle: [0.05, 0] };
    return [
      P(cyl(0.45, 0.95, 0.5, 10), 'bone', { at: [0, 3.55, 0], flat: 1, ...sw }),
      P(cyl(0.95, 1.2, 1.1, 10), 'accent', { at: [0, 2.75, 0], flat: 1, ...sw }),
      P(cyl(1.2, 1.75, 0.8, 10), 'accent', { at: [0, 1.8, 0], flat: 1, ...sw }),
      ...(
        [
          [1.72, 0.2, 1.38, 'bone'],
          [1.24, 0.09, 2.2, 'iron'],
          [0.98, 0.09, 3.3, 'iron'],
        ] as const
      ).map(([R, t, y, c]) => P(tor(R, t, 16), c, { at: [0, y, 0], rot: TUBE, ...sw })),
      // a window on each side, lit from within
      ...[0, 1, 2, 3, 4].map(i => {
        const a = i * 1.257;
        return P(box(0.26, 0.8, 0.12), 'red', { at: [Math.sin(a) * 1.08, 2.78, Math.cos(a) * 1.08], rot: [-0.2 * Math.cos(a), a, 0], em: 0.9, ...sw });
      }),
      // the crack
      ...(
        [
          [0.55, 2.15, 1.35, 0.4, 0.95],
          [0.75, 2.85, 0.95, -0.35, 0.8],
          [0.5, 3.4, 0.65, 0.5, 0.6],
        ] as const
      ).map(([x, y, z, t, h]) => P(box(0.17, h, 0.25), 'red', { at: [x, y, z], rot: [-0.35, 0.4, t], em: 1, hide: 2, ...sw })),
      // clapper
      P(cyl(0.07, 0.07, 1.4, 6), 'iron', { at: [0, 1.6, 0], ax: X, piv: [0, 2.6, 0], pose: [-0.9, 0], idle: [0.12, 0] }),
      P(sph(0.42, 9, 6), 'red', { at: [0, 0.85, 0], em: 0.9, ax: X, piv: [0, 2.6, 0], pose: [-0.9, 0], idle: [0.12, 0] }),
      // crown loops and the broken chain
      ...[0, 1.571].map(a => P(tor(0.34, 0.1, 10, PI), 'iron', { at: [0, 3.8, 0], rot: [0, a, 0], ...sw })),
      ...[0, 1, 2, 3].map(i =>
        P(tor(0.22, 0.075, 8), i % 2 ? 'bone' : 'steel', { at: [0, 4.35 + i * 0.32, -i * 0.12], rot: [0, i * 1.57, 0], idle: [0.12, i * 0.4], ax: X, piv: [0, 4.2, 0] }),
      ),
      // the drowned, holding on
      ...Array.from({ length: 7 }, (_, i) => {
        const a = (i / 7) * 6.283 + 0.45,
          X1 = Math.sin(a),
          Z1 = Math.cos(a),
          o: PartOpts = { ax: [Z1, 0, -X1], piv: [X1 * 1.7, 1.35, Z1 * 1.7], idle: [0.14, i * 1.9], pose: [0, -0.8] };
        return [
          P(
            tube(
              [
                [X1 * 1.55, 1.55, Z1 * 1.55, 0.13],
                [X1 * 2.15, 1.15, Z1 * 2.15, 0.1],
                [X1 * 2.05, 0.45, Z1 * 2.05, 0.08],
              ],
              5,
            ),
            'bone',
            o,
          ),
          ...[-0.22, 0, 0.22].map(d =>
            P(cone(0.05, 0.4, 4), 'white', { at: [X1 * 2.05 + Z1 * d, 0.24, Z1 * 2.05 - X1 * d], rot: [PI, 0, 0], ...o }),
          ),
        ];
      }).flat(),
    ];
  },
  // A mantis shrimp in an executioner's hood. The arms are folded clubs, and they are already moving.
  mantis: () => {
    const arm = (g: Geo, c: RampId, at: Vec3, rot: Vec3, s: number, o: PartOpts = {}) =>
      P(g, c, { at: [at[0] * s, at[1], at[2]], rot, flat: 1, piv: [0.6 * s, 1.75, 0.5], ax: X, pose: s > 0 ? [-0.9, 0] : [0, -0.9], ...o });
    return [
      // tail plates, one behind the other
      ...[0, 1, 2, 3, 4].map(i =>
        P(ico(0.82 - i * 0.06, 1), i % 2 ? 'bone' : 'accent', {
          at: [0, 1.15 - i * 0.12, -0.45 - i * 0.55],
          scl: [1.05, 0.62, 0.6],
          flat: 1,
          ax: Y,
          piv: [0, 1, 0],
          walk: [0.05 * i, 0],
          idle: [0.02 * i, 0],
        }),
      ),
      ...[0, 1, 2, 3].map(i => P(cone(0.11, 0.5, 4), 'bone', { at: [0, 1.78 - i * 0.12, -0.6 - i * 0.55], rot: [-0.5, 0, 0] })),
      ...[0, 1, 2].map(i => P(box(1.15 - i * 0.12, 0.14, 0.13), 'red', { at: [0, 1.55 - i * 0.12, -0.72 - i * 0.55], em: 1, hide: 2 })),
      ...[-0.7, 0, 0.7].map(a =>
        F(
          [
            [0.2, 0],
            [-0.9, 0.36],
            [-1.15, 0],
            [-0.9, -0.36],
          ],
          0.12,
          a ? 'accent' : 'bone',
          { at: [Math.sin(a) * -0.3, 0.62, -3.0], rot: [0, -a, PI / 2] },
        ),
      ),
      // chest and hood
      P(ico(0.85, 1), 'iron', { at: [0, 1.6, 0.1], scl: [0.95, 0.95, 0.9], flat: 1 }),
      P(cone(0.72, 1.5, 7), 'black', { at: [0, 2.75, 0.2], rot: [-0.22, 0, 0], flat: 1, hide: 1 }),
      P(ico(0.55, 1), 'bone', { at: [0, 2.45, 0.35], scl: [1, 0.85, 1], flat: 1, hide: 2 }),
      ...[-0.5, -0.2, 0.2, 0.5].map(a => P(cone(0.1, 0.95, 4), 'bone', { at: [a * 1.1, 3.05, 0.1], rot: [-0.35, 0, -a * 1.3], hide: 2 })),
      P(box(0.6, 0.12, 0.16), 'red', { at: [0, 2.28, 0.86], em: 0.9 }),
      ...mir(s => [
        P(cyl(0.05, 0.07, 0.5, 5), 'accent', { at: [0.42 * s, 2.55, 0.7], rot: [0.3, 0, -0.7 * s], idle: [0.12, s] }),
        P(sph(0.23, 8, 6), 'yellow', { at: [0.64 * s, 2.78, 0.8], scl: [0.8, 1.15, 0.9], em: 1, idle: [0.12, s] }),
        P(box(0.34, 0.06, 0.4), 'black', { at: [0.64 * s, 2.78, 0.86], idle: [0.12, s] }),
        P(
          tube(
            [
              [0.2 * s, 2.5, 0.9, 0.05],
              [0.5 * s, 3.2, 1.5, 0.035],
              [1.0 * s, 3.3, 1.9, 0.01],
            ],
            4,
          ),
          'bone',
          { idle: [0.1, s] },
        ),
        // folded arm: shoulder, forearm, club
        arm(ico(0.36, 0), 'bone', [0.78, 1.9, 0.35], [0, 0, 0], s),
        arm(cap(0.2, 0.7), 'accent', [0.95, 1.55, 0.75], [0.9, 0, -0.1 * s], s),
        arm(cap(0.24, 0.75), 'iron', [0.92, 1.65, 1.3], [-0.7, 0, 0.1 * s], s),
        arm(ico(0.5, 1), 'bone', [0.85, 1.95, 1.85], [0, 0, 0], s, { scl: [0.85, 0.85, 1.15] }),
        arm(tor(0.4, 0.09, 10), 'red', [0.85, 1.95, 1.8], [0, 0, 0], s, { em: 0.9, scl: [0.95, 0.95, 1] }),
        ...[-0.15, 0.25, 0.6].map((z, i) =>
          P(cone(0.12, 1.5, 4), 'accent', {
            at: [1.0 * s, 0.6, z],
            rot: [PI, 0, 0.55 * s],
            piv: [0.5 * s, 1.1, z],
            ax: X,
            walk: [0.4, i * 2.1 + (s > 0 ? 0 : PI)],
          }),
        ),
      ]),
    ];
  },
  // The drowned king: a mitre of flesh, a mask of bone, a crown grown into it, and arms where its robe should be.
  bathyarch: () => [
    P(ico(2.1, 2), 'accent', { at: [0, 2.7, -0.5], scl: [1, 1.12, 1.05], flat: 1 }),
    P(cone(1.6, 3.4, 8), 'iron', { at: [0, 5.2, -1.1], rot: [-0.45, 0, 0], flat: 1 }),
    ...[0, 1].map(i => P(tor(1.06 - i * 0.46, 0.13, 12), 'bone', { at: [0, 4.75 + i * 0.88, -0.88 - i * 0.43], rot: [PI / 2 - 0.45, 0, 0] })),
    P(oct(0.3), 'magenta', { at: [0, 6.8, -1.87], em: 1 }),
    P(cyl(2.0, 2.75, 1.1, 12), 'black', { at: [0, 0.8, 0], flat: 1 }),
    P(tor(2.4, 0.18, 16), 'bone', { at: [0, 1.15, 0], rot: TUBE }),
    // crown
    P(tor(1.62, 0.2, 16), 'bone', { at: [0, 4.1, -0.35], rot: [PI / 2 - 0.25, 0, 0], flat: 1 }),
    ...Array.from({ length: 11 }, (_, i) => {
      const a = (i / 10 - 0.5) * 4.0;
      return [
        P(cone(0.25, 1.4 + (i % 2) * 0.8, 5), 'bone', {
          at: [Math.sin(a) * 1.72, 4.75 + (i % 2) * 0.3, -0.35 + Math.cos(a) * 1.62],
          rot: [0.32 * Math.cos(a), 0, -0.4 * Math.sin(a)],
        }),
        i % 2 ? P(oct(0.17), 'magenta', { at: [Math.sin(a) * 1.84, 4.1, -0.3 + Math.cos(a) * 1.82], em: 1 }) : P(sph(0.12, 6, 4), 'iron', { at: [Math.sin(a) * 1.82, 4.12, -0.32 + Math.cos(a) * 1.78] }),
      ];
    }).flat(),
    // mask
    P(ico(1.15, 1), 'white', { at: [0, 2.75, 1.05], scl: [1.1, 1.15, 0.65], flat: 1 }),
    P(cone(0.5, 1.4, 5), 'bone', { at: [0, 1.75, 1.75], rot: [PI - 0.35, 0, 0], flat: 1 }),
    P(box(0.14, 0.9, 0.12), 'red', { at: [0.32, 3.35, 1.72], rot: [-0.3, 0, 0.35], em: 1, hide: 2 }),
    P(box(0.12, 0.7, 0.12), 'red', { at: [-0.25, 2.1, 1.9], rot: [0.1, 0, -0.4], em: 1, hide: 2 }),
    ...mir(s => [
      P(sph(0.42, 9, 6), 'black', { at: [0.52 * s, 2.85, 1.5], scl: [1.15, 0.8, 0.8] }),
      P(sph(0.24, 8, 6), 'yellow', { at: [0.52 * s, 2.85, 1.72], em: 1 }),
      P(cone(0.24, 1.2, 4), 'iron', { at: [0.72 * s, 3.4, 1.55], rot: [0, 0, 1.95 * s], flat: 1 }),
      P(sph(0.24, 7, 5), 'magenta', { at: [1.75 * s, 2.1, 1.1], em: 1 }),
      P(sph(0.18, 7, 5), 'magenta', { at: [1.6 * s, 1.55, 1.5], em: 1 }),
      // beard
      ...[0.25, 0.65, 1.05].map((x, i) =>
        P(
          tube(
            [
              [x * s, 1.9, 1.7 - i * 0.1, 0.2],
              [x * 1.2 * s, 1.1, 2.3 - i * 0.12, 0.15],
              [x * 1.5 * s, 0.5, 2.5 - i * 0.1, 0.05],
            ],
            6,
          ),
          i % 2 ? 'bone' : 'accent',
          { idle: [0.14, i * 1.4 + s], ax: X, piv: [x * s, 1.9, 1.7] },
        ),
      ),
    ]),
    ...Array.from({ length: 8 }, (_, i) => {
      const a = (i / 8) * 6.283 + 0.39,
        X1 = Math.sin(a),
        Z1 = Math.cos(a),
        o: PartOpts = { piv: [X1 * 1.8, 0.4, Z1 * 1.8], ax: Y, idle: [0.22, i * 1.3], pose: [0, 0.25] };
      return [
        P(
          tube([
            [X1 * 1.8, 0.7, Z1 * 1.8, 0.52],
            [X1 * 2.9, 0.45, Z1 * 2.9, 0.4],
            [X1 * 3.7 + Z1 * 0.4, 0.35, Z1 * 3.7 - X1 * 0.4, 0.26],
            [X1 * 4.2 + Z1 * 1.1, 0.4, Z1 * 4.2 - X1 * 1.1, 0.06],
          ]),
          i % 2 ? 'accent' : 'iron',
          o,
        ),
        ...[2.4, 3.0, 3.6].map((d, j) => P(cone(0.13, 0.42, 4), 'bone', { at: [X1 * d + Z1 * j * 0.17, 0.98 - j * 0.14, Z1 * d - X1 * j * 0.17], ...o })),
      ];
    }).flat(),
  ],
  tent: () => [
    P(sph(0.6, 9, 7), 'accent', { at: [0, 0, 0] }),
    P(sph(0.44, 8, 5), 'magenta', { at: [0, -0.24, 0], em: 0.3 }),
  ],

  // ---------- things you use ----------
  chest: () => [
    P(box(1.1, 0.55, 0.8), 'teal', { at: [0, 0.34, 0] }),
    P(box(1.16, 0.12, 0.86), 'brass', { at: [0, 0.1, 0] }),
    P(cyl(0.42, 0.42, 1.08, 10), 'teal', {
      at: [0, 0.62, 0],
      rot: [0, 0, PI / 2],
      piv: [0, 0.62, -0.4],
      ax: X,
      pose: [-1.5, 0],
    }),
    ...[-0.4, 0.4].map(x =>
      P(cyl(0.46, 0.46, 0.14, 10), 'brass', {
        at: [x, 0.62, 0],
        rot: [0, 0, PI / 2],
        piv: [0, 0.62, -0.4],
        ax: X,
        pose: [-1.5, 0],
      }),
    ),
    P(box(0.24, 0.26, 0.12), 'cyan', { at: [0, 0.6, 0.44], em: 1, hide: 1 }),
  ],
  big: () => [
    P(box(1.5, 0.75, 1.05), 'navy', { at: [0, 0.45, 0] }),
    P(box(1.58, 0.16, 1.13), 'brass', { at: [0, 0.12, 0] }),
    P(cyl(0.56, 0.56, 1.48, 12), 'navy', {
      at: [0, 0.85, 0],
      rot: [0, 0, PI / 2],
      piv: [0, 0.85, -0.5],
      ax: X,
      pose: [-1.5, 0],
    }),
    ...[-0.58, 0, 0.58].map(x =>
      P(cyl(0.61, 0.61, 0.15, 12), 'brass', {
        at: [x, 0.85, 0],
        rot: [0, 0, PI / 2],
        piv: [0, 0.85, -0.5],
        ax: X,
        pose: [-1.5, 0],
      }),
    ),
    P(box(0.34, 0.34, 0.14), 'green', { at: [0, 0.82, 0.6], em: 1, hide: 1 }),
  ],
  legend: () => [
    P(dome(0.9, 12, 6, 0.5), 'black', { at: [0, 0.1, 0], scl: [1, 0.5, 1] }),
    P(ico(0.7, 1), 'crimson', { at: [0, 0.85, 0], flat: 1, em: 0.2, hide: 1 }),
    P(ico(0.46, 0), 'red', { at: [0, 0.85, 0], em: 1, flat: 1, idle: [0.8, 0], ax: Y }),
    ...Array.from({ length: 5 }, (_, i) => {
      const a = (i / 5) * 6.283;
      return P(cone(0.17, 1.5, 5), 'bone', {
        at: [Math.sin(a) * 0.82, 0.8, Math.cos(a) * 0.82],
        rot: [-0.35 * Math.cos(a), 0, 0.35 * Math.sin(a)],
        piv: [Math.sin(a) * 0.8, 0.1, Math.cos(a) * 0.8],
        ax: [Math.cos(a), 0, -Math.sin(a)],
        pose: [0.8, 0],
      });
    }),
  ],
  trio: () => [
    P(cyl(2.35, 2.5, 0.1, 3), 'iron', { at: [0, 0.05, -0.1], rot: [0, PI, 0] }),
    P(cyl(2.0, 2.0, 0.06, 3), 'navy', { at: [0, 0.11, -0.1], rot: [0, PI, 0] }),
    P(cyl(0.3, 0.4, 0.5, 6), 'steel', { at: [0, 0.3, 0] }),
    P(sph(0.2, 8, 6), 'cyan', { at: [0, 0.62, 0], em: 1 }),
    ...[
      [0, -1.55],
      [-1.5, 1],
      [1.5, 1],
    ].flatMap(([x, z]) => [
      P(cyl(0.5, 0.62, 0.42, 11), 'steel', { at: [x, 0.26, z] }),
      P(tor(0.52, 0.06, 15), 'cyan', { at: [x, 0.48, z], rot: [PI / 2, 0, 0], em: 0.8 }),
      P(box(0.12, 0.06, Math.hypot(x, z) - 0.8), 'cyan', {
        at: [x * 0.5, 0.15, z * 0.5],
        rot: [0, Math.atan2(x, z), 0],
        em: 0.5,
      }),
    ]),
  ],
  barrel: () => [
    P(cyl(0.34, 0.34, 0.8, 9), 'wood', { at: [0, 0.4, 0] }),
    P(cyl(0.4, 0.4, 0.3, 9), 'wood', { at: [0, 0.4, 0] }),
    ...[0.16, 0.64].map(y => P(cyl(0.38, 0.38, 0.08, 9), 'iron', { at: [0, y, 0] })),
    P(cyl(0.22, 0.22, 0.06, 8), 'gold', { at: [0, 0.82, 0], em: 0.5, hide: 1 }),
  ],
  clam: () => [
    ...[1, -1].map(s =>
      P(dome(0.85, 12, 5, 0.5), s > 0 ? 'violet' : 'pink', {
        at: [0, 0.36, 0],
        scl: [1, 0.5 * s, 0.85],
        piv: [0, 0.36, -0.7],
        ax: X,
        pose: s > 0 ? [-0.5, 0] : [0, 0],
        rot: s > 0 ? [-0.5, 0, 0] : [0, 0, 0],
        idle: s > 0 ? [0.06, 0] : [0, 0],
      }),
    ),
    P(sph(0.24, 9, 7), 'white', { at: [0, 0.5, 0.15], em: 0.8, hide: 1 }),
  ],
  altar: () => [
    P(cyl(0.75, 0.9, 0.3, 7), 'silt', { at: [0, 0.15, 0], flat: 1 }),
    P(cyl(0.5, 0.6, 0.5, 7), 'silt', { at: [0, 0.5, 0], flat: 1 }),
    P(dome(0.5, 10, 4, 0.5), 'crimson', { at: [0, 0.74, 0], scl: [1, 0.35, 1], em: 0.4, hide: 1 }),
    ...[0, 2.1, 4.2].map(a =>
      P(cone(0.12, 1.3, 5), 'bone', {
        at: [Math.sin(a) * 0.8, 0.75, Math.cos(a) * 0.8],
        rot: [-0.25 * Math.cos(a), 0, 0.25 * Math.sin(a)],
      }),
    ),
  ],
  // Something with too many arms, kneeling, holding out a gift.
  idol: () => [
    P(cyl(0.8, 0.95, 0.24, 7), 'silt', { at: [0, 0.12, 0], flat: 1 }),
    P(ico(0.62, 1), 'silt', { at: [0, 0.62, -0.15], scl: [1.1, 0.8, 0.9], flat: 1 }),
    P(ico(0.4, 1), 'steel', { at: [0, 1.75, -0.2], scl: [0.9, 1.25, 0.95], flat: 1 }),
    P(cone(0.42, 0.8, 6), 'steel', { at: [0, 2.35, -0.38], rot: [-0.45, 0, 0], flat: 1 }),
    P(cyl(0.3, 0.48, 0.7, 7), 'silt', { at: [0, 1.15, -0.15], flat: 1 }),
    ...[-0.24, -0.08, 0.08, 0.24].map((x, i) =>
      P(cone(0.08, 0.7, 5), 'steel', { at: [x, 1.25, 0.14], rot: [PI - 0.25, 0, 0], idle: [0.08, i], ax: X, piv: [x, 1.5, 0.05] }),
    ),
    ...mir(s => [
      P(sph(0.09, 6, 5), 'pink', { at: [0.16 * s, 1.82, 0.14], em: 1, hide: 1 }),
      P(
        tube(
          [
            [0.36 * s, 1.35, -0.1, 0.13],
            [0.72 * s, 0.95, 0.25, 0.1],
            [0.3 * s, 1.1, 0.72, 0.07],
          ],
          5,
        ),
        'steel',
      ),
      P(
        tube(
          [
            [0.4 * s, 1.2, -0.25, 0.12],
            [1.0 * s, 1.5, -0.3, 0.09],
            [0.95 * s, 2.15, -0.2, 0.03],
          ],
          5,
        ),
        'silt',
      ),
      P(cone(0.09, 0.3, 5), 'cream', { at: [0.75 * s, 0.38, 0.45] }),
      P(sph(0.05, 5, 4), 'yellow', { at: [0.75 * s, 0.58, 0.45], em: 1, hide: 1 }),
    ]),
    P(cyl(0.34, 0.24, 0.1, 8), 'gold', { at: [0, 1.12, 0.75] }),
  ],
  // A diver's locker, its door open once it is empty.
  locker: () => [
    P(box(1.1, 1.5, 0.7), 'iron', { at: [0, 0.8, 0] }),
    P(box(1.2, 0.12, 0.8), 'steel', { at: [0, 1.58, 0] }),
    P(box(0.92, 1.24, 0.06), 'slate', { at: [0, 0.8, 0.36] }),
    ...[1.12, 1.26].map(y => P(box(0.5, 0.05, 0.05), 'black', { at: [0, y, 0.4] })),
    P(box(0.92, 0.1, 0.05), 'orange', { at: [0, 0.9, 0.4], em: 0.7, hide: 1 }),
    P(sph(0.08, 6, 5), 'brass', { at: [0.32, 0.7, 0.42] }),
  ],
  swap: () => [
    P(ico(0.6, 1), 'copper', { at: [0, 0.6, 0], scl: [1.2, 0.7, 1], flat: 1 }),
    P(box(1.2, 0.1, 0.8), 'wood', { at: [0, 1.02, 0], idle: [0.03, 0] }),
    ...mir(s => [
      P(sph(0.1, 6, 5), 'white', { at: [0.2 * s, 0.85, 0.6], em: 0.6 }),
      ...[-0.3, 0, 0.3].map((z, i) =>
        P(box(0.5, 0.1, 0.12), 'copper', { at: [0.8 * s, 0.3, z], rot: [0, 0, -0.6 * s], idle: [0.08, i] }),
      ),
      P(sph(0.24, 7, 5), 'copper', { at: [0.6 * s, 0.5, 0.7], scl: [0.8, 0.7, 1.2], idle: [0.15, s] }),
    ]),
  ],
  vent: () => [
    P(cyl(0.4, 0.9, 0.5, 8), 'r3a', { at: [0, 0.25, 0], flat: 1 }),
    P(cyl(0.34, 0.34, 0.06, 8), 'orange', { at: [0, 0.5, 0], em: 1, hide: 1 }),
    P(ico(0.3, 0), 'r3b', { at: [0.8, 0.1, 0.3], flat: 1 }),
    P(ico(0.24, 0), 'r3b', { at: [-0.7, 0.1, 0.5], flat: 1 }),
  ],
  // Hangs over whatever is shut while the beacon charges. Tall, as it is seen from above.
  lock: () => [
    P(box(0.84, 0.86, 0.2), 'gold', { at: [0, 0, 0], em: 0.8 }),
    P(tor(0.25, 0.085, 12, PI), 'white', { at: [0, 0.8, 0], scl: [1, 1.5, 1], em: 0.6 }),
    ...mir(s => [P(cyl(0.085, 0.085, 0.42, 6), 'white', { at: [0.25 * s, 0.6, 0], em: 0.6 })]),
    P(box(0.2, 0.42, 0.06), 'black', { at: [0, 0, 0.11] }),
  ],
  beacon: () => [
    ...[0, 2.094, 4.188].flatMap(a => [
      P(cyl(0.1, 0.16, 2.1, 6), 'steel', {
        at: [Math.sin(a) * 0.8, 0.95, Math.cos(a) * 0.8],
        rot: [-0.45 * Math.cos(a), 0, 0.45 * Math.sin(a)],
      }),
      P(cyl(0.34, 0.4, 0.16, 8), 'iron', { at: [Math.sin(a) * 1.24, 0.08, Math.cos(a) * 1.24] }),
    ]),
    P(cyl(0.5, 0.4, 0.3, 10), 'brass', { at: [0, 1.75, 0] }),
    P(sph(0.44, 12, 8), 'cyan', { at: [0, 2.35, 0], em: 1, ax: Y }),
    P(tor(0.72, 0.09, 18), 'brass', { at: [0, 2.35, 0], rot: [0.4, 0, 0], ax: Y, idle: [1.2, 0], piv: [0, 2.35, 0] }),
    P(tor(0.95, 0.07, 20), 'red', { at: [0, 2.35, 0], rot: [1.2, 0, 0.3], ax: Y, idle: [-0.9, 1], piv: [0, 2.35, 0] }),
  ],
  gate: () => [
    P(tor(1.35, 0.2, 20), 'r5b', { at: [0, 1.5, 0], rot: [-0.35, 0, 0] }),
    P(cyl(1.25, 1.25, 0.06, 18), 'accent', { at: [0, 1.5, 0], rot: [PI / 2 - 0.35, 0, 0], em: 0.75 }),
    P(cyl(0.7, 0.7, 0.1, 14), 'white', { at: [0, 1.52, 0.03], rot: [PI / 2 - 0.35, 0, 0], em: 0.7 }),
    P(box(1.6, 0.3, 0.9), 'r5a', { at: [0, 0.15, 0] }),
    ...[0, 1, 2, 3, 4, 5].map(i =>
      P(oct(0.16), 'gold', {
        at: [Math.sin(i * 1.047) * 1.35, 1.5 + Math.cos(i * 1.047) * 1.27, -Math.cos(i * 1.047) * 0.46 + 0.16],
        em: 0.6,
      }),
    ),
  ],
  crystal: () => [
    P(cone(0.2, 1.1, 5), 'lime', { at: [0, 0.5, 0], flat: 1, em: 0.45 }),
    P(cone(0.14, 0.7, 5), 'toxic', { at: [0.2, 0.3, 0.05], rot: [0, 0, -0.5], flat: 1, em: 0.35 }),
    P(cone(0.12, 0.6, 5), 'lime', { at: [-0.17, 0.26, 0.08], rot: [0.2, 0, 0.5], flat: 1, em: 0.45 }),
  ],
  shot: () => [
    P(sph(0.5, 8, 6), 'accent', { at: [0, 0, 0], em: 0.55 }),
    P(sph(0.27, 7, 5), 'white', { at: [0, 0.3, 0.2], em: 1 }),
  ],
  bolt: () => [
    P(cyl(0.16, 0.16, 1.2, 6), 'accent', { at: [0, 0, 0], rot: [PI / 2, 0, 0], em: 0.8 }),
    P(cone(0.3, 0.5, 5), 'white', { at: [0, 0, 0.75], rot: [PI / 2, 0, 0], em: 0.8 }),
  ],
  fish: () => [
    P(cone(0.26, 0.8, 6), 'accent', { at: [0, 0, 0.1], rot: [PI / 2, 0, 0] }),
    P(box(0.05, 0.4, 0.3), 'accent', { at: [0, 0, -0.45], idle: [0.8, 0], ax: Y, piv: [0, 0, -0.2] }),
    P(sph(0.09, 5, 4), 'yellow', { at: [0, 0.16, 0.2], em: 1 }),
  ],
  flaskp: () => [
    P(sph(0.34, 9, 7), 'toxic', { at: [0, 0, 0], em: 0.8 }),
    P(cyl(0.12, 0.12, 0.3, 7), 'brass', { at: [0, 0.36, 0] }),
  ],
  coin: () => [P(cyl(0.24, 0.24, 0.1, 8), 'gold', { at: [0, 0, 0], rot: [PI / 2, 0, 0], em: 0.55 })],
  chunk: () => [P(box(0.3, 0.3, 0.3), 'accent', { at: [0, 0, 0] })],
};

// ---------- set dressing by biome ----------
export const PROPS: Record<string, Model> = {
  // a crack in the floor of the Vent Gardens: a low broken rim around something bright
  fissure: () => [
    P(cyl(0.95, 1.0, 0.06, 9), 'black', { at: [0, 0.06, 0] }),
    P(cyl(0.42, 0.5, 0.06, 7), 'white', { at: [0, 0.1, 0], em: 1 }),
    ...Array.from({ length: 9 }, (_, i) => {
      const a = (i / 9) * 6.283,
        r = 1.15 + (i % 3) * 0.1;
      return P(ico(0.34 + (i % 2) * 0.12, 0), i % 2 ? 'r3a' : 'r3b', { at: [Math.sin(a) * r, 0.1, Math.cos(a) * r], scl: [1.2, 0.8, 1], rot: [0, i * 1.7, 0.3], flat: 1 });
    }),
    ...[0.4, 1.7, 2.9, 4.1, 5.3].map((a, i) =>
      P(
        tube(
          [0, 1, 2, 3].map((k): Knot => {
            const b = a + Math.sin(k * 2.4 + i) * 0.22,
              r = 1.3 + k * (0.65 + (i % 2) * 0.2);
            return [Math.sin(b) * r, 0.05, Math.cos(b) * r, 0.1 - k * 0.028];
          }),
          4,
        ),
        'white',
        { em: 0.7 },
      ),
    ),
  ],
  kelp: () =>
    Array.from({ length: 3 }, (_, k) => {
      const a = k * 2.1,
        x = Math.sin(a) * 0.28,
        z = Math.cos(a) * 0.28,
        h = 3 + k * 0.7;
      return [
        P(cyl(0.05, 0.09, h, 5), 'weed', { at: [x, h / 2, z], sway: 1 }),
        ...Array.from({ length: 5 + k }, (_, i) =>
          P(box(0.46, 0.05, 0.22), i % 2 ? 'moss' : 'weed', {
            at: [x + (i % 2 ? 0.24 : -0.24), 0.5 + i * 0.52, z],
            rot: [0.3, i, i % 2 ? 0.5 : -0.5],
            sway: 1,
          }),
        ),
      ];
    }).flat(),
  fan: () => [
    P(cyl(0.07, 0.1, 0.5, 5), 'rot', { at: [0, 0.25, 0] }),
    ...[-0.7, -0.35, 0, 0.35, 0.7].map((a, i) =>
      P(box(0.12, 0.95 - Math.abs(a) * 0.3, 0.08), i % 2 ? 'crimson' : 'rot', {
        at: [Math.sin(a) * 0.55, 0.45 + Math.cos(a) * 0.42, 0],
        rot: [0, 0, -a],
        sway: 0.2,
      }),
    ),
  ],
  tubes: () =>
    [
      [0, 0, 1.0],
      [0.32, 0.1, 0.7],
      [-0.28, 0.16, 0.8],
      [0.06, 0.34, 0.5],
    ].flatMap(([x, z, h]) => [
      P(cyl(0.17, 0.14, h, 8), 'mauve', { at: [x, h / 2, z] }),
      P(cyl(0.11, 0.11, 0.05, 8), 'yellow', { at: [x, h, z], em: 0.7 }),
    ]),
  brain: () => [
    P(dome(0.7, 10, 5, 0.5), 'rot', { at: [0, 0, 0], scl: [1, 0.8, 1] }),
    P(tor(0.44, 0.07, 12), 'brown', { at: [0, 0.38, 0], rot: [PI / 2, 0, 0] }),
    P(tor(0.2, 0.06, 10), 'brown', { at: [0, 0.54, 0], rot: [PI / 2, 0, 0] }),
  ],
  staghorn: () =>
    [
      [0, 0, 0],
      [0.4, 0, 0.5],
      [-0.4, 0.1, -0.5],
      [0.1, 0.4, 0.2],
      [-0.1, -0.4, -0.3],
    ].flatMap(([x, z, a]) => [
      P(cyl(0.06, 0.11, 1.0, 5), 'bone', { at: [x * 0.5, 0.5, z * 0.5], rot: [z, 0, -a] }),
      P(sph(0.1, 5, 4), 'wax', { at: [x * 0.5 + a * 0.5, 0.98, z * 1.0], em: 0.15 }),
    ]),
  rock: () => [
    P(ico(0.6, 1), 'r1a', { at: [0, 0.18, 0], scl: [1.2, 0.7, 1], flat: 1 }),
    P(ico(0.3, 0), 'r1b', { at: [0.6, 0.08, 0.3], flat: 1 }),
  ],
  urchin: () => [
    P(sph(0.2, 7, 5), 'black', { at: [0, 0.16, 0] }),
    ...Array.from({ length: 9 }, (_, i) =>
      P(cone(0.03, 0.4, 3), 'mauve', {
        at: [Math.sin(i * 2.4) * 0.22, 0.2 + (i % 3) * 0.1, Math.cos(i * 2.4) * 0.22],
        rot: [1.1 * Math.cos(i * 2.4), 0, -1.1 * Math.sin(i * 2.4)],
      }),
    ),
  ],
  star: () =>
    Array.from({ length: 5 }, (_, i) =>
      P(cone(0.12, 0.42, 4), 'crimson', {
        at: [Math.sin(i * 1.257) * 0.2, 0.05, Math.cos(i * 1.257) * 0.2],
        rot: [(PI / 2) * Math.cos(i * 1.257), 0, (-PI / 2) * Math.sin(i * 1.257)],
        scl: [1, 1, 1],
      }),
    ),
  plank: () => [
    P(box(0.3, 0.08, 1.9), 'wood', { at: [0, 0.06, 0], rot: [0.05, 0.3, 0] }),
    P(box(0.28, 0.08, 1.3), 'brown', { at: [0.4, 0.1, 0.2], rot: [0, -0.4, 0.1] }),
  ],
  drum: () => [
    P(cyl(0.36, 0.36, 0.95, 9), 'rust', { at: [0, 0.34, 0], rot: [0, 0.4, PI / 2] }),
    P(cyl(0.39, 0.39, 0.08, 9), 'iron', { at: [0.2, 0.34, 0.08], rot: [0, 0.4, PI / 2] }),
  ],
  pipe: () => [
    P(cyl(0.26, 0.26, 2.4, 9), 'rust', { at: [0, 0.26, 0], rot: [PI / 2, 0, 0.5] }),
    P(tor(0.28, 0.07, 10), 'iron', { at: [0, 0.26, 0.7] }),
  ],
  crate: () => [
    P(box(0.8, 0.7, 0.8), 'wood', { at: [0, 0.34, 0], rot: [0, 0.3, 0.06] }),
    P(box(0.86, 0.1, 0.86), 'brown', { at: [0, 0.34, 0], rot: [0, 0.3, 0.06] }),
  ],
  lampost: () => [
    P(cyl(0.07, 0.1, 1.9, 6), 'iron', { at: [0.15, 0.9, 0], rot: [0, 0, 0.2] }),
    P(box(0.3, 0.34, 0.3), 'yellow', { at: [-0.06, 1.9, 0], rot: [0, 0, 0.2], em: 1 }),
    P(box(0.4, 0.08, 0.4), 'iron', { at: [-0.1, 2.12, 0], rot: [0, 0, 0.2] }),
  ],
  tubeworm: () =>
    Array.from({ length: 6 }, (_, i) => {
      const a = i * 1.1,
        r = 0.12 + i * 0.06,
        h = 1.2 - i * 0.13;
      return [
        P(cyl(0.07, 0.08, h, 6), 'cream', { at: [Math.sin(a) * r, h / 2, Math.cos(a) * r], sway: 0.3 }),
        P(cone(0.13, 0.34, 6), 'red', { at: [Math.sin(a) * r, h + 0.1, Math.cos(a) * r], em: 0.3, sway: 0.3 }),
      ];
    }).flat(),
  ember: () => [
    P(ico(0.5, 1), 'r3a', { at: [0, 0.1, 0], scl: [1.1, 0.6, 1], flat: 1 }),
    P(ico(0.32, 0), 'orange', { at: [0.06, 0.28, 0.06], scl: [1, 0.5, 1], em: 0.9, flat: 1 }),
  ],
  bigbone: () => [
    P(cyl(0.13, 0.13, 1.4, 7), 'bone', { at: [0, 0.14, 0], rot: [PI / 2, 0, 0.7] }),
    ...[-0.7, 0.7].flatMap(z => [
      P(sph(0.2, 7, 5), 'bone', { at: [0.09, 0.18, z] }),
      P(sph(0.2, 7, 5), 'bone', { at: [-0.09, 0.14, z] }),
    ]),
  ],
  vert: () => [
    P(cyl(0.4, 0.4, 0.34, 9), 'bone', { at: [0, 0.4, 0], rot: [PI / 2, 0, 0] }),
    P(cone(0.16, 0.8, 4), 'bone', { at: [0, 1.0, 0] }),
    ...mir(s => [P(cone(0.13, 0.7, 4), 'bone', { at: [0.6 * s, 0.45, 0], rot: [0, 0, -1.4 * s] })]),
  ],
  fluff: () =>
    Array.from({ length: 5 }, (_, i) =>
      P(cyl(0.03, 0.05, 0.7, 4), i % 2 ? 'pink' : 'red', {
        at: [Math.sin(i * 1.3) * 0.2, 0.33, Math.cos(i * 1.3) * 0.2],
        rot: [Math.cos(i * 1.3) * 0.4, 0, -Math.sin(i * 1.3) * 0.4],
        sway: 1,
        em: 0.15,
      }),
    ),
  glowcap: () =>
    [
      [0, 0, 0.9],
      [0.34, 0.1, 0.55],
      [-0.24, 0.2, 0.65],
    ].flatMap(([x, z, h]) => [
      P(cyl(0.05, 0.08, h, 5), 'bone', { at: [x, h / 2, z] }),
      P(dome(0.27 * (h + 0.3), 9, 4, 0.5), 'cyan', { at: [x, h * 0.9, z], scl: [1, 0.7, 1], em: 0.85 }),
    ]),
  shard: () => [
    P(cone(0.3, 1.9, 5), 'violet', { at: [0, 0.85, 0], flat: 1, em: 0.35 }),
    P(cone(0.2, 1.2, 5), 'magenta', { at: [0.34, 0.5, 0.1], rot: [0, 0, -0.45], flat: 1, em: 0.5 }),
    P(cone(0.18, 1.0, 5), 'indigo', { at: [-0.3, 0.4, 0.14], rot: [0.2, 0, 0.5], flat: 1, em: 0.3 }),
  ],
  anem: () => [
    P(cyl(0.2, 0.26, 0.3, 8), 'magenta', { at: [0, 0.15, 0] }),
    ...Array.from({ length: 8 }, (_, i) =>
      P(cap(0.045, 0.42, 4), 'hostile', {
        at: [Math.sin(i * 0.785) * 0.18, 0.5, Math.cos(i * 0.785) * 0.18],
        rot: [Math.cos(i * 0.785) * 0.5, 0, -Math.sin(i * 0.785) * 0.5],
        sway: 1,
        em: 0.8,
      }),
    ),
  ],
  frond: () =>
    Array.from({ length: 6 }, (_, i) => {
      const a = i * 1.047,
        h = 1.1 + (i % 3) * 0.25;
      return F(
        [
          [-0.05, 0],
          [0.16, h * 0.5],
          [0.05, h],
          [-0.16, h * 0.55],
        ],
        0.05,
        i % 2 ? 'moss' : 'weed',
        { at: [Math.sin(a) * 0.12, 0, Math.cos(a) * 0.12], rot: [0.55, a, 0], sway: 0.12 },
      );
    }),
  bulb: () =>
    [
      [0, 0, 1.3],
      [0.36, 0.12, 0.8],
      [-0.26, 0.22, 1.0],
    ].flatMap(([x, z, h], i) => [
      P(cyl(0.035, 0.06, h, 5), 'weed', { at: [x, h / 2, z], sway: 0.06 }),
      P(sph(0.19 - i * 0.02, 9, 7), 'lime', { at: [x, h + 0.08, z], em: 0.85, sway: 0.06 }),
      P(cone(0.1, 0.2, 5), 'moss', { at: [x, h - 0.1, z], sway: 0.06 }),
    ]),
  block: () => [
    P(box(1.1, 0.6, 0.8), 'r7a', { at: [0, 0.26, 0], rot: [0.06, 0.4, 0.05], flat: 1 }),
    P(box(0.6, 0.5, 0.6), 'r7b', { at: [0.62, 0.2, 0.5], rot: [0, 1, 0.12], flat: 1 }),
    P(box(0.9, 0.08, 0.1), 'moss', { at: [-0.05, 0.58, 0.3], rot: [0.06, 0.4, 0.05] }),
  ],
  column: () => [
    P(box(0.86, 0.2, 0.86), 'r7b', { at: [0, 0.1, 0] }),
    P(cyl(0.3, 0.34, 1.7, 10), 'r7b', { at: [0, 1.0, 0], flat: 1 }),
    P(cyl(0.24, 0.3, 0.24, 7), 'r7a', { at: [0.04, 1.94, 0], rot: [0.2, 0, 0.14], flat: 1 }),
    P(cyl(0.3, 0.3, 1.1, 10), 'r7b', { at: [0.95, 0.28, 0.35], rot: [PI / 2, 0, 0.9], flat: 1 }),
  ],
  urn: () => [
    P(sph(0.36, 11, 8), 'slate', { at: [0, 0.4, 0], scl: [1, 1.1, 1] }),
    P(cyl(0.17, 0.2, 0.22, 9), 'slate', { at: [0, 0.82, 0] }),
    P(tor(0.2, 0.05, 11), 'brass', { at: [0, 0.93, 0], rot: [PI / 2, 0, 0] }),
    P(tor(0.36, 0.035, 13), 'rot', { at: [0, 0.46, 0], rot: [PI / 2, 0, 0] }),
  ],
  brazier: () => [
    P(cyl(0.1, 0.24, 0.9, 7), 'r7a', { at: [0, 0.45, 0], flat: 1 }),
    P(cyl(0.42, 0.22, 0.28, 9), 'brass', { at: [0, 1.0, 0] }),
    P(sph(0.25, 8, 6), 'orange', { at: [0, 1.2, 0], em: 1, scl: [1, 1.2, 1] }),
    P(sph(0.13, 7, 5), 'yellow', { at: [0, 1.44, 0], em: 1 }),
  ],
  quartz: () =>
    [
      [0, 0, 1.5, 0.2, 0, 0],
      [0.32, 0.1, 1.0, 0.15, -0.4, 0.2],
      [-0.3, 0.14, 1.1, 0.16, 0.38, 0.25],
      [0.06, 0.36, 0.7, 0.13, 0, 0.6],
      [-0.1, -0.3, 0.8, 0.12, 0.1, -0.5],
    ].map(([x, z, h, w, a, b], i) =>
      P(cone(w, h, 6), i % 3 === 1 ? 'white' : i % 3 ? 'cyan' : 'sky', {
        at: [x, h * 0.42, z],
        rot: [b, 0, a],
        flat: 1,
        em: i % 3 === 1 ? 0.2 : 0.42,
      }),
    ),
  geode: () => [
    P(dome(0.62, 10, 5, 0.55), 'r8a', { at: [0, 0.3, -0.06], rot: [PI * 0.78, 0, 0], flat: 1 }),
    ...[-0.24, 0, 0.24].flatMap((x, i) =>
      [0, 0.22].map((z, j) =>
        P(cone(0.09, 0.4 + ((i + j) % 2) * 0.16, 5), j ? 'pink' : 'magenta', {
          at: [x, 0.42, z - 0.05],
          rot: [0.4, 0, -x],
          flat: 1,
          em: 0.7,
        }),
      ),
    ),
  ],
  // ----- what is left of the drowned churches -----
  lancet: () => [
    ...mir(s => [
      P(
        tube(
          [
            [0.78 * s, -0.1, 0, 0.17],
            [0.76 * s, 1.5, 0, 0.14],
            [0.62 * s, 2.05, 0, 0.13],
            [0.34 * s, 2.55, 0, 0.12],
            [0, 2.95, 0, 0.12],
          ],
          5,
        ),
        'slate',
        { flat: 1 },
      ),
      P(box(0.46, 0.34, 0.5), 'slate', { at: [0.78 * s, 0.14, 0], flat: 1 }),
    ]),
    P(cyl(0.05, 0.06, 2.3, 5), 'slate', { at: [0, 1.15, 0], flat: 1 }),
    P(box(1.4, 0.09, 0.12), 'slate', { at: [0, 1.5, 0] }),
    P(cone(0.12, 0.5, 4), 'brass', { at: [0, 3.2, 0] }),
    ...(
      [
        [-0.36, 0.3, 1.1, 'crimson'],
        [0.36, 0.72, 0.7, 'violet'],
      ] as const
    ).map(([x, y, h, c]) => P(box(0.58, h, 0.05), c, { at: [x, y + h / 2, 0], em: 0.42 })),
    F(
      [
        [-0.6, 0],
        [-0.06, 0],
        [-0.06, 1.15],
        [-0.34, 0.85],
      ],
      0.05,
      'brass',
      { at: [0, 1.56, 0], rot: FWD, em: 0.5 },
    ),
    F(
      [
        [0.06, 0],
        [0.6, 0],
        [0.34, 0.85],
        [0.06, 1.15],
      ],
      0.05,
      'crimson',
      { at: [0, 1.56, 0], rot: FWD, em: 0.45 },
    ),
  ],
  grave: () => [
    P(box(0.9, 0.2, 0.55), 'slate', { at: [0, 0.08, 0], rot: [0, 0, 0.05], flat: 1 }),
    P(cyl(0.08, 0.1, 1.3, 6), 'iron', { at: [0, 0.8, 0], rot: [0.05, 0, 0.09] }),
    P(box(0.74, 0.12, 0.12), 'iron', { at: [-0.04, 1.2, 0.02], rot: [0, 0, 0.09] }),
    P(tor(0.15, 0.045, 10), 'iron', { at: [-0.07, 1.58, 0.03] }),
    P(tor(0.44, 0.08, 10, PI), 'iron', { at: [0.02, 0.72, 0.02], rot: [0, 0, PI + 0.09] }),
    ...mir(s => [P(cone(0.13, 0.3, 4), 'iron', { at: [0.02 + 0.44 * s, 0.8, 0.02], rot: [0, 0, 0.09] })]),
  ],
  candles: () => [
    P(cyl(0.5, 0.58, 0.1, 9), 'slate', { at: [0, 0.04, 0], flat: 1 }),
    ...[
      [0, 0, 1.1, 0.11],
      [0.3, 0.1, 0.7, 0.09],
      [-0.3, 0.14, 0.85, 0.1],
      [0.08, 0.36, 0.4, 0.09],
      [-0.14, -0.3, 0.6, 0.09],
    ].flatMap(([x, z, h, r]) => [
      P(cyl(r, r * 1.2, h, 7), 'wax', { at: [x, h / 2, z] }),
      P(cone(r * 0.55, 0.24, 5), 'orange', { at: [x, h + 0.12, z], em: 0.75, sway: 0.1 }),
    ]),
  ],
  railing: () => [
    ...[-0.9, -0.54, -0.18, 0.18, 0.54, 0.9].flatMap((x, i) => {
      const h = [1.5, 1.25, 1.3, 0.8, 1.3, 1.5][i],
        r = [0, 0, 0.05, -0.12, 0, 0][i];
      return [
        P(cyl(0.045, 0.05, h, 5), 'iron', { at: [x, h / 2, 0], rot: [0, 0, r] }),
        P(cone(0.1, 0.32, 4), 'iron', { at: [x - r * h * 0.5, h + 0.12, 0], rot: [0, 0, r] }),
      ];
    }),
    P(box(2, 0.08, 0.08), 'iron', { at: [0, 0.35, 0] }),
    P(box(2, 0.08, 0.08), 'iron', { at: [0, 1.02, 0], rot: [0, 0, 0.03] }),
  ],
  // large pieces that stand on pillars
  bigcoral: () => [
    P(ico(1.4, 1), 'r1a', { at: [0, 0.5, 0], scl: [1, 0.8, 1], flat: 1 }),
    ...(
      [
        [0, 1.7, 0, 1.0, 'rot'],
        [0.8, 1.3, 0.5, 0.7, 'mauve'],
        [-0.8, 1.2, 0.3, 0.8, 'slate'],
        [0.1, 1.2, -0.9, 0.7, 'crimson'],
      ] as const
    ).flatMap(([x, y, z, r, c]) => [
      P(cyl(0.1, 0.22, 1.0, 6), c, { at: [x, y - 0.4, z] }),
      P(cyl(r, 0.24, 0.24, 10), c, { at: [x, y + 0.2, z] }),
      P(cyl(r * 0.8, r * 0.8, 0.06, 10), 'wax', { at: [x, y + 0.34, z] }),
    ]),
  ],
  hull: () => [
    P(box(2.6, 1.7, 1.6), 'rust', { at: [0, 0.8, 0], rot: [0.08, 0.3, 0.12] }),
    P(box(2.7, 0.16, 1.7), 'iron', { at: [0, 1.3, 0], rot: [0.08, 0.3, 0.12] }),
    ...[-0.8, 0, 0.8].map(x =>
      P(cyl(0.2, 0.2, 0.1, 8), 'cyan', {
        at: [x * 0.95, 0.95 + x * 0.1, 0.86 - x * 0.3],
        rot: [PI / 2, 0.3, 0],
        em: 0.6,
      }),
    ),
    P(cyl(0.12, 0.16, 3.2, 6), 'iron', { at: [-0.6, 2.6, 0], rot: [0, 0, 0.25] }),
    P(box(1.4, 0.08, 0.08), 'iron', { at: [-0.9, 3.4, 0], rot: [0, 0.4, 0.25] }),
  ],
  chimney: () => [
    P(cyl(0.7, 1.5, 1.6, 8), 'r3a', { at: [0, 0.7, 0], flat: 1 }),
    P(cyl(0.45, 0.8, 1.5, 7), 'r3a', { at: [0.1, 2.0, 0], flat: 1 }),
    P(cyl(0.36, 0.36, 0.1, 7), 'orange', { at: [0.1, 2.76, 0], em: 1 }),
    P(cyl(0.3, 0.6, 1.4, 7), 'r3b', { at: [-0.9, 0.9, 0.5], flat: 1 }),
    P(cyl(0.24, 0.24, 0.1, 7), 'orange', { at: [-0.9, 1.62, 0.5], em: 1 }),
  ],
  skull: () => [
    P(sph(1.2, 11, 8), 'bone', { at: [0, 0.9, -0.4], scl: [1, 0.8, 1.1] }),
    P(cone(0.8, 2.4, 6), 'bone', { at: [0, 0.7, 1.4], rot: [PI / 2, 0, 0], scl: [1, 1, 0.6] }),
    ...mir(s => [
      P(sph(0.32, 8, 6), 'black', { at: [0.75 * s, 1.1, 0.35] }),
      P(sph(0.12, 6, 4), 'cyan', { at: [0.85 * s, 1.15, 0.52], em: 1 }),
    ]),
  ],
  spire: () => [
    P(cone(1.2, 4.0, 6), 'r5a', { at: [0, 1.6, 0], flat: 1 }),
    P(cone(0.5, 2.4, 5), 'violet', { at: [0.9, 1.0, 0.4], rot: [0, 0, -0.3], flat: 1, em: 0.4 }),
    P(cone(0.4, 1.8, 5), 'magenta', { at: [-0.8, 0.8, 0.6], rot: [0.2, 0, 0.35], flat: 1, em: 0.55 }),
  ],
  rib: () => [
    P(tor(2.6, 0.2, 14, PI * 0.62), 'bone', { at: [0, 0.2, 0], rot: [0, 0, 1.1] }),
    P(tor(2.6, 0.18, 14, PI * 0.6), 'bone', { at: [0, 0.15, 1.4], rot: [0, 0.1, 1.15] }),
    P(tor(2.5, 0.16, 14, PI * 0.55), 'bone', { at: [0, 0.1, 2.7], rot: [0, 0.2, 1.2] }),
  ],
  stump: () => [
    P(cyl(0.7, 1.15, 1.9, 9), 'r6a', { at: [0, 0.85, 0], flat: 1 }),
    P(cyl(0.6, 0.66, 0.1, 11), 'weed', { at: [0, 1.82, 0] }),
    ...[0, 1.3, 2.5, 3.8, 5.1].map((a, i) =>
      P(cone(0.3, 1.3, 5), 'r6a', {
        at: [Math.sin(a) * 1.05, 0.22, Math.cos(a) * 1.05],
        rot: [Math.cos(a) * 1.25, 0, -Math.sin(a) * 1.25],
        flat: 1,
      }),
    ),
    ...[
      [0.2, 0.1, 0.34],
      [-0.3, 0.2, 0.24],
      [0.05, -0.32, 0.22],
    ].flatMap(([x, z, q]) => [
      P(cyl(0.05, 0.07, 0.4, 5), 'cream', { at: [x, 2.0, z] }),
      P(dome(q, 10, 5, 0.5), 'lime', { at: [x, 2.16, z], em: 0.7 }),
    ]),
    ...[0.6, 2.2, 4.4].map((a, i) =>
      F(
        [
          [-0.2, 0],
          [0.2, 0],
          [0.1, -1.3],
          [-0.06, -0.7],
        ],
        0.05,
        'moss',
        { at: [Math.sin(a) * 0.85, 1.75, Math.cos(a) * 0.85], rot: [0, a, 0], sway: 0.04 },
      ),
    ),
  ],
  obelisk: () => [
    P(box(1.7, 0.4, 1.7), 'r7a', { at: [0, 0.2, 0], flat: 1 }),
    P(box(1.25, 0.3, 1.25), 'r7b', { at: [0, 0.52, 0], flat: 1 }),
    P(cyl(0.36, 0.62, 2.9, 4), 'r7b', { at: [0, 2.1, 0], rot: [0, PI / 4, 0.05], flat: 1 }),
    P(cone(0.52, 0.6, 4), 'brass', { at: [-0.08, 3.82, 0], rot: [0, PI / 4, 0.05] }),
    ...[1.2, 1.75, 2.3, 2.8].map((y, i) =>
      P(box(0.34 - i * 0.04, 0.1, 0.05), 'cyan', { at: [-0.02 - i * 0.02, y, 0.47 - i * 0.05], em: 1 }),
    ),
  ],
  prism: () =>
    (
      [
        [0, 0, 3.6, 0.55, 0, 0, 'sky'],
        [0.8, 0.2, 2.4, 0.4, -0.32, 0.1, 'cyan'],
        [-0.75, 0.3, 2.7, 0.42, 0.3, 0.14, 'r8b'],
        [0.2, 0.8, 1.7, 0.32, -0.05, 0.42, 'white'],
        [-0.2, -0.7, 2.0, 0.36, 0.06, -0.35, 'blue'],
      ] as const
    ).map(([x, z, h, w, a, b, c]) => P(cone(w, h, 6), c, { at: [x, h * 0.42, z], rot: [b, 0, a], flat: 1, em: 0.3 })),
  steeple: () => [
    P(box(1.9, 0.5, 1.9), 'r1a', { at: [0, 0.2, 0], flat: 1 }),
    P(box(1.35, 2.3, 1.35), 'slate', { at: [0, 1.5, 0], flat: 1 }),
    P(box(1.6, 0.18, 1.6), 'r1b', { at: [0, 2.7, 0], flat: 1 }),
    P(cone(0.95, 2.7, 4), 'r1a', { at: [0, 4.1, 0], rot: [0, PI / 4, 0], flat: 1 }),
    P(cyl(0.04, 0.05, 0.7, 5), 'brass', { at: [0, 5.6, 0] }),
    P(box(0.4, 0.08, 0.08), 'brass', { at: [0, 5.7, 0] }),
    ...mir(s => [
      ...mir(t => [
        P(box(0.3, 2.5, 0.3), 'r1b', { at: [0.72 * s, 1.5, 0.72 * t], flat: 1 }),
        P(cone(0.24, 0.9, 4), 'r1a', { at: [0.72 * s, 3.2, 0.72 * t], rot: [0, PI / 4, 0], flat: 1 }),
      ]),
    ]),
    F(
      [
        [-0.26, 0],
        [0.26, 0],
        [0.26, 0.85],
        [0, 1.35],
        [-0.26, 0.85],
      ],
      0.06,
      'orange',
      { at: [0, 1.0, 0.7], rot: FWD, em: 0.75 },
    ),
    P(cyl(0.03, 0.03, 1.3, 4), 'black', { at: [0, 1.65, 0.75] }),
    P(box(0.52, 0.05, 0.05), 'black', { at: [0, 1.6, 0.75] }),
  ],
  // ----- landmarks, in metres around their centre; collision for them is in map.js -----
  lm_arch: () => {
    const A: Knot[] = [
        [-5.6, -0.4, 0.4, 1.75],
        [-5.2, 1.6, 0.2, 1.35],
        [-3.9, 3.7, -0.1, 1.1],
        [-1.8, 4.9, -0.4, 0.95],
        [0.5, 5.2, -0.5, 0.9],
        [2.7, 4.6, -0.4, 1.0],
        [4.4, 3.0, -0.4, 1.2],
        [5.2, 1.3, -0.4, 1.4],
        [5.4, -0.4, -0.4, 1.8],
      ],
      disc = (x: number, y: number, z: number, r: number, c: RampId) => [
        P(cyl(0.1, 0.2, 0.7, 7), c, { at: [x, y + 0.1, z] }),
        P(cyl(r, 0.22, 0.2, 13), c, { at: [x, y + 0.5, z] }),
        P(cyl(r * 0.8, r * 0.8, 0.06, 13), 'wax', { at: [x, y + 0.62, z] }),
      ];
    return [
      P(tube(A, 9), 'r1a', { flat: 1 }),
      ...(
        [
          [-4.4, 3.6, 0.4, 1.0, 'rot'],
          [-2.4, 5.4, 0.1, 1.25, 'mauve'],
          [0.2, 5.8, -0.2, 0.95, 'slate'],
          [2.2, 5.3, 0.2, 1.15, 'crimson'],
          [4.4, 3.8, 0.3, 0.9, 'rot'],
          [-6.3, 0.9, 1.0, 1.0, 'crimson'],
          [6.2, 0.8, 0.9, 1.1, 'mauve'],
          [-1.0, 5.7, -0.9, 0.7, 'wax'],
        ] as const
      ).flatMap(([x, y, z, r, c]) => disc(x, y, z, r, c)),
      ...[-3.3, -2.2, -0.9, 0.4, 1.5, 2.9, 3.6].map((x, i) =>
        F(
          [
            [0, 0],
            [0.16, -0.5],
            [0.05, -1.2 - (i % 3) * 0.5],
            [-0.13, -0.6],
          ],
          0.05,
          i % 2 ? 'moss' : 'weed',
          {
            at: [x, 4.2 - Math.abs(x) * 0.28, 0.2 - (i % 2) * 0.7],
            rot: [0, i, 0],
            idle: [0.09, i],
            ax: Z,
            piv: [x, 4.4, 0],
          },
        ),
      ),
      ...[
        [-6.6, 0.3, -0.6],
        [-4.6, 0.2, 1.6],
        [6.6, 0.3, -1.2],
        [4.6, 0.2, 1.1],
      ].flatMap(([x, y, z], i) =>
        [0, 1, 2].map(j =>
          P(cyl(0.14, 0.17, 0.9 + j * 0.3, 8), 'wax', { at: [x + j * 0.26 - 0.26, y + 0.4, z + (j % 2) * 0.24] }),
        ),
      ),
      ...[
        [-6.6, -0.6],
        [-4.6, 1.6],
        [6.6, -1.2],
        [4.6, 1.1],
      ].flatMap(([x, z]) =>
        [0, 1, 2].map(j =>
          P(cyl(0.09, 0.09, 0.04, 8), 'orange', {
            at: [x + j * 0.26 - 0.26, 1.16 + j * 0.15, z + (j % 2) * 0.24],
            em: 1,
          }),
        ),
      ),
    ];
  },
  lm_kelp: () => {
    const L = [],
      roots = [0.4, 1.7, 2.9, 4.2, 5.4],
      S3 = [0, 2.09, 4.19];
    for (const a0 of S3) {
      const q: Knot[] = [];
      for (let i = 0; i <= 12; i++) {
        const u = i / 12,
          a = a0 + u * 4.4,
          w = 1.35 - u * 0.55;
        q.push([Math.sin(a) * w, u * 8.4 - 0.2, Math.cos(a) * w, 1.12 - u * 0.62]);
      }
      L.push(P(tube(q, 9), a0 ? 'weed' : 'moss', { flat: 1 }));
    }
    for (const a of roots)
      L.push(
        P(
          tube(
            [
              [Math.sin(a) * 1, 1.9, Math.cos(a) * 1, 0.62],
              [Math.sin(a) * 2.2, 1.1, Math.cos(a) * 2.2, 0.55],
              [Math.sin(a + 0.1) * 3.5, 0.45, Math.cos(a + 0.1) * 3.5, 0.45],
              [Math.sin(a + 0.2) * 4.9, -0.1, Math.cos(a + 0.2) * 4.9, 0.24],
            ],
            7,
          ),
          'r6b',
          { flat: 1 },
        ),
      );
    for (let i = 0; i < 13; i++) {
      const a = i * 2.4,
        y = 3.2 + i * 0.42,
        l = 3.9 - i * 0.14;
      L.push(
        F(
          [
            [-0.12, 0.4],
            [0.5, l * 0.4],
            [0.34, l * 0.8],
            [0, l],
            [-0.4, l * 0.7],
            [-0.44, l * 0.35],
          ],
          0.07,
          i % 3 ? 'moss' : 'weed',
          {
            at: [Math.sin(a) * 0.8, y, Math.cos(a) * 0.8],
            rot: [1.75 + (i % 3) * 0.12, a, 0],
            idle: [0.05, i],
            ax: X,
            piv: [Math.sin(a) * 0.8, y, Math.cos(a) * 0.8],
          },
        ),
      );
    }
    for (let i = 0; i < 11; i++) {
      const a = i * 2.4 + 0.8,
        y = 1.6 + i * 0.56,
        d = 1.75 - i * 0.06;
      L.push(
        P(cyl(0.03, 0.05, 0.5, 5), 'weed', {
          at: [Math.sin(a) * d * 0.85, y + 0.12, Math.cos(a) * d * 0.85],
          rot: [Math.cos(a), 0, -Math.sin(a)],
        }),
        P(sph(0.24, 9, 7), 'lime', { at: [Math.sin(a) * d * 1.08, y, Math.cos(a) * d * 1.08], em: 1 }),
      );
    }
    return L;
  },
  lm_temple: () => {
    const col = (x: number, z: number, h: number, whole: number) => [
      P(box(1.7, 0.3, 1.7), 'r7a', { at: [x, 0.15, z] }),
      P(cyl(0.52, 0.6, h, 12), 'r7b', { at: [x, 0.3 + h / 2, z], flat: 1 }),
      ...[0.6, h * 0.5, h - 0.1].map(y => P(tor(0.58, 0.07, 13), 'r7a', { at: [x, 0.3 + y, z], rot: [PI / 2, 0, 0] })),
      ...(whole
        ? [P(box(1.5, 0.34, 1.5), 'cream', { at: [x, h + 0.46, z] })]
        : [P(cyl(0.36, 0.5, 0.5, 6), 'r7a', { at: [x + 0.06, h + 0.4, z], rot: [0.3, 0, 0.24], flat: 1 })]),
    ];
    return [
      P(box(18.5, 0.1, 13), 'r7a', { at: [0, 0.0, -0.2] }),
      P(box(8.4, 0.12, 5.6), 'g7c', { at: [0, 0.03, 0.1] }),
      ...[-7.5, -4.5, 4.5, 7.5].flatMap((x, i) => [...col(x, -5, 4.3, 1), ...col(x, 4.6, [1.5, 3.3, 2.2, 1.1][i], 0)]),
      P(box(5.4, 0.7, 1.5), 'r7b', { at: [-6, 5.25, -5] }),
      P(box(5.4, 0.7, 1.5), 'r7b', { at: [6, 5.25, -5] }),
      P(box(5.6, 0.16, 1.7), 'cream', { at: [-6, 5.68, -5] }),
      P(box(5.6, 0.16, 1.7), 'cream', { at: [6, 5.68, -5] }),
      // the chancel arch and its rose window, high enough to walk under
      ...mir(k => [
        P(
          tube(
            [
              [4.5 * k, 4.7, -5, 0.42],
              [4.1 * k, 6.5, -5, 0.38],
              [2.7 * k, 8.3, -5, 0.34],
              [0, 9.8, -5, 0.34],
            ],
            6,
          ),
          'r7b',
          { flat: 1 },
        ),
        ...[4.5, 7.5].map(x => P(cone(0.6, 2, 4), 'r7a', { at: [x * k, 6.7, -5], rot: [0, PI / 4, 0], flat: 1 })),
      ]),
      P(cone(0.3, 1.3, 4), 'brass', { at: [0, 10.5, -5] }),
      P(tor(1.75, 0.2, 18), 'r7a', { at: [0, 7.3, -5] }),
      P(tor(0.55, 0.12, 12), 'r7a', { at: [0, 7.3, -4.95] }),
      P(cyl(0.48, 0.48, 0.08, 10), 'yellow', { at: [0, 7.3, -5], rot: [PI / 2, 0, 0], em: 0.8 }),
      ...Array.from({ length: 8 }, (_, i) => {
        const a = (i * PI) / 4;
        return [
          P(box(0.1, 1.2, 0.14), 'r7a', {
            at: [Math.sin(a + 0.39) * 1.1, 7.3 + Math.cos(a + 0.39) * 1.1, -4.95],
            rot: [0, 0, -a - 0.39],
          }),
          P(sph(0.36, 8, 5), i % 2 ? 'violet' : 'crimson', {
            at: [Math.sin(a) * 1.15, 7.3 + Math.cos(a) * 1.15, -5],
            scl: [1, 1, 0.2],
            em: 0.6,
          }),
        ];
      }).flat(),
      P(box(4.4, 0.7, 1.4), 'r7b', { at: [-0.6, 0.5, -6.2], rot: [0.1, 0.24, 0.1] }),
      ...[-7.6, -6.4, -5.2, 5.2, 6.4, 7.6].map(x => P(box(0.4, 0.4, 0.06), 'teal', { at: [x, 5.25, -4.22], em: 0.4 })),
      P(box(3.1, 0.7, 3.1), 'r7a', { at: [0, 0.35, -0.6], flat: 1 }),
      P(box(2.3, 0.4, 2.3), 'r7b', { at: [0, 0.9, -0.6], flat: 1 }), // a diver-king with a trident
      F(
        [
          [-0.8, 1.9],
          [0.8, 1.9],
          [0.62, 0.7],
          [0.95, -0.9],
          [-0.95, -0.9],
          [-0.62, 0.7],
        ],
        1.0,
        'teal',
        { at: [0, 2.0, -0.6], rot: FWD },
      ),
      P(sph(0.62, 13, 10), 'teal', { at: [0, 4.35, -0.6] }),
      P(tor(0.52, 0.1, 14), 'brass', { at: [0, 4.7, -0.6], rot: [PI / 2, 0, 0] }),
      ...[-0.4, -0.14, 0.14, 0.4].map(x =>
        P(cone(0.09, 0.42, 4), 'brass', { at: [x, 4.95, -0.28 - Math.abs(x) * 0.3] }),
      ),
      ...mir(s => [
        P(sph(0.12, 7, 5), 'cyan', { at: [0.22 * s, 4.4, -0.04], em: 1 }),
        P(sph(0.4, 9, 7), 'teal', { at: [0.95 * s, 3.6, -0.6] }),
        P(
          tube(
            [
              [0.95 * s, 3.6, -0.6, 0.26],
              [1.4 * s, 2.8, -0.3, 0.22],
              [1.5 * s, 2.5, 0.3, 0.2],
            ],
            7,
          ),
          'teal',
          {},
        ),
      ]),
      P(cone(0.4, 0.8, 6), 'teal', { at: [0, 3.85, -0.2], rot: [PI, 0, 0] }),
      P(cyl(0.07, 0.07, 5.6, 7), 'brass', { at: [1.55, 3.4, 0.35] }),
      ...[-0.34, 0, 0.34].map(x => P(cone(0.1, 1.0, 5), 'brass', { at: [1.55 + x, 6.5, 0.35], em: 0.3 })),
      P(box(0.86, 0.12, 0.12), 'brass', { at: [1.55, 6.05, 0.35] }),
      ...[
        [-2.7, 2.2],
        [2.7, 2.2],
      ].flatMap(([x, z]) => [
        P(cyl(0.16, 0.34, 1, 8), 'r7a', { at: [x, 0.5, z] }),
        P(cyl(0.52, 0.28, 0.3, 10), 'brass', { at: [x, 1.12, z] }),
        P(sph(0.34, 8, 6), 'orange', { at: [x, 1.38, z], em: 1 }),
        P(sph(0.18, 7, 5), 'yellow', { at: [x, 1.68, z], em: 1 }),
      ]),
    ];
  },
  lm_geode: () => {
    const L = [];
    const W = [
      [-6.2, 1.8, 2.6],
      [-6.4, -0.6, 3.8],
      [-5.0, -3.4, 4.8],
      [-2.6, -5.2, 5.6],
      [0, -6.0, 6.0],
      [2.6, -5.2, 5.6],
      [5.0, -3.4, 4.8],
      [6.4, -0.6, 3.8],
      [6.2, 1.8, 2.6],
    ];
    W.forEach(([x, z, h], i) => {
      L.push(
        P(ico(1.9, 0), i % 2 ? 'r8a' : 'navy', {
          at: [x * 1.06, h * 0.34, z * 1.06],
          scl: [1, h / 3.1, 0.95],
          flat: 1,
        }),
      );
      const a = Math.atan2(-x, -z + 0.8);
      for (let k = 0; k < 5; k++) {
        const y = 0.5 + k * h * 0.17,
          l = 1.7 + ((i * 3 + k) % 4) * 0.45,
          t = a + (((k * 7 + i) % 5) - 2) * 0.2;
        L.push(
          P(
            cone(0.3 + (k % 2) * 0.1, l, 6),
            (['sky', 'cyan', 'magenta', 'violet', 'white'] as const)[(i + k * 2) % 5]!,
            {
              at: [x * 0.84 + Math.sin(t) * l * 0.22, y + l * 0.16, z * 0.84 + Math.cos(t) * l * 0.22],
              rot: [1.05, t, 0],
              flat: 1,
              em: 0.42,
            },
          ),
        );
      }
    });
    for (const [x, z, h, w, c] of [
      [0, -2.7, 4.4, 0.72, 'sky'],
      [-1.3, -2.9, 2.9, 0.5, 'cyan'],
      [1.4, -3.0, 3.2, 0.52, 'violet'],
      [-0.6, -2.1, 1.7, 0.36, 'white'],
      [0.8, -2.1, 1.4, 0.32, 'magenta'],
    ] as const)
      L.push(P(cone(w, h, 6), c, { at: [x, h * 0.46, z], rot: [0.1, 0, -x * 0.16], flat: 1, em: 0.4 }));
    L.push(P(cyl(3.6, 3.9, 0.08, 18), 'r8b', { at: [0, 0.03, -0.6] }));
    for (let i = 0; i < 14; i++) {
      const a = i * 2.4,
        d = 2.6 + (i % 4) * 0.9;
      L.push(
        P(cone(0.12, 0.5, 5), i % 2 ? 'cyan' : 'magenta', {
          at: [Math.sin(a) * d, 0.2, Math.cos(a) * d + 0.6],
          rot: [0.2, 0, 0.3 * ((i % 3) - 1)],
          flat: 1,
          em: 0.7,
        }),
      );
    }
    return L;
  },
  lm_ship: () => {
    const ring = (x: number, w: number, y0: number, y1: number, k0 = 0.72): V3[] => [
      [x, y0, -w * k0],
      [x, (y0 + y1) / 2, -w * 0.95],
      [x, y1, -w],
      [x, y1, w],
      [x, (y0 + y1) / 2, w * 0.95],
      [x, y0, w * k0],
      [x, y0, -w * k0],
    ];
    const hull = (xs: number[], ws: number[], ys: number[]) => [
      P(loft(xs.map((x, i) => ring(x, ws[i]! * 0.94, -0.1, 1.15, 0.74))), 'rust', { flat: 1 }),
      P(loft(xs.map((x, i) => ring(x, ws[i]!, 1.15, 1.42, 1))), 'cream', { flat: 1 }),
      P(loft(xs.map((x, i) => ring(x, ws[i]! * 1.02, 1.42, ys[i]!, 1))), 'navy', { flat: 1 }),
      P(loft(xs.map((x, i) => ring(x, ws[i]! * 1.07, ys[i]!, ys[i]! + 0.16, 1))), 'iron', { flat: 1 }),
    ];
    const torn = (x: number, s: number, w: number) => [
      P(box(0.16, 2.4, w * 1.8), 'black', { at: [x - 0.7 * s, 1.35, 0] }),
      ...[0.6, 1.5, 2.3].map(y =>
        P(box(1.0, 0.1, w * 1.7), 'iron', { at: [x - 0.35 * s, y, 0], rot: [0, 0, 0.12 * s] }),
      ),
      ...[-1.8, -1.1, -0.4, 0.4, 1.1, 1.8].map((z, i) =>
        F(
          [
            [0, 0],
            [0.34, 0.1],
            [0.2, 0.95 + (i % 3) * 0.3],
            [-0.1, 0.5],
          ],
          0.07,
          i % 2 ? 'rust' : 'iron',
          { at: [x, 2.5, z], rot: [0, 0, -s * (0.7 + (i % 2) * 0.4)] },
        ),
      ),
      ...[-2, 2].flatMap(z =>
        [0.4, 1.2, 2].map((y, i) =>
          F(
            [
              [-0.3, 0],
              [0.3, 0],
              [0.1, 0.8],
            ],
            0.07,
            'rust',
            { at: [x, y, z * (w / 2.2)], rot: [0, 0, -s * (1.4 + i * 0.1)] },
          ),
        ),
      ),
      P(sph(0.13, 8, 6), 'yellow', { at: [x - 0.5 * s, 2.05, 0.7], em: 1 }),
    ];
    const stern = [
      ...hull([-9.6, -8.6, -4, 0], [1.3, 2.0, 2.2, 2.2], [3.0, 2.8, 2.6, 2.6]),
      P(box(8.8, 0.1, 4.1), 'wood', { at: [-4.4, 2.62, 0] }),
      ...torn(0, 1, 2.2),
      P(box(3.1, 1.3, 3.3), 'cream', { at: [-7, 3.3, 0] }),
      P(box(3.3, 0.12, 3.5), 'iron', { at: [-7, 4.0, 0] }),
      P(box(2.3, 1.15, 2.9), 'cream', { at: [-7, 4.6, 0] }),
      P(box(2.6, 0.14, 3.2), 'red', { at: [-7, 5.24, 0] }),
      ...[-0.72, 0, 0.72].map((x, i) =>
        P(box(0.5, 0.42, 0.06), i === 1 ? 'black' : 'yellow', { at: [-7 + x, 4.72, 1.47], em: i === 1 ? 0 : 1 }),
      ),
      ...[-1, -0.35, 0.35, 1].map((x, i) =>
        P(cyl(0.17, 0.17, 0.06, 10), i === 2 ? 'yellow' : 'black', {
          at: [-7 + x, 3.35, 1.68],
          rot: [PI / 2, 0, 0],
          em: i === 2 ? 1 : 0,
        }),
      ),
      P(cyl(0.42, 0.5, 1.5, 12), 'red', { at: [-7.7, 5.9, -0.3], rot: [0, 0, 0.12] }),
      P(cyl(0.45, 0.45, 0.3, 12), 'black', { at: [-7.8, 6.6, -0.3], rot: [0, 0, 0.12] }),
      P(cyl(0.03, 0.05, 2, 6), 'iron', { at: [-6.2, 6.2, 0.2] }),
      P(box(0.9, 0.05, 0.05), 'iron', { at: [-6.2, 6.7, 0.2] }),
      ...(
        [
          [-3.9, 0.0, 'orange'],
          [-2.6, 0.08, 'teal'],
          [-1.3, -0.14, 'blue'],
        ] as const
      ).flatMap(([x, r, c]) => [
        P(box(1.15, 1.15, 2.6), c, { at: [x, 3.25, 0], rot: [0, r, 0] }),
        ...[-0.9, -0.45, 0, 0.45, 0.9].map(z =>
          P(box(1.2, 1.0, 0.06), 'black', { at: [x + Math.sin(r) * z, 3.25, z], rot: [0, r, 0] }),
        ),
      ]),
      P(box(1.15, 1.15, 2.6), 'crimson', { at: [-3.2, 4.42, 0.1], rot: [0, 0.3, 0] }),
      ...[-8, -5.2, -4.2, -3.2, -2.2, -1.2, -0.3].flatMap(x =>
        [-2.1, 2.1].map(z => P(cyl(0.025, 0.025, 0.55, 5), 'cream', { at: [x, 2.95, z] })),
      ),
      ...[-2.1, 2.1].map(z => P(box(5.2, 0.035, 0.035), 'cream', { at: [-2.7, 3.22, z] })),
      ...[-6.5, -4.7, -2.2].map((x, i) =>
        F(
          [
            [-0.2, 0],
            [0.22, 0],
            [0.1, -1.3 - i * 0.3],
            [-0.08, -0.8],
          ],
          0.05,
          'green',
          { at: [x, 2.6, 2.3], rot: [0, PI / 2, 0], sway: 0.05 },
        ),
      ),
      P(tor(0.34, 0.1, 12), 'orange', { at: [-5.4, 2.1, 2.3] }),
    ];
    const bow = [
      ...hull([0, 4, 6.2, 7.9], [1.95, 1.8, 1.1, 0.12], [2.5, 2.7, 3.2, 3.9]),
      P(
        loft([
          [
            [0, 2.52, -1.9],
            [0, 2.52, 1.9],
          ],
          [
            [4, 2.72, -1.75],
            [4, 2.72, 1.75],
          ],
          [
            [6.2, 3.2, -1.05],
            [6.2, 3.2, 1.05],
          ],
          [
            [7.8, 3.85, -0.1],
            [7.8, 3.85, 0.1],
          ],
        ]),
        'wood',
        { flat: 1 },
      ),
      P(
        loft([
          [
            [0, 2.52, 1.9],
            [0, 2.52, -1.9],
          ],
          [
            [4, 2.72, 1.75],
            [4, 2.72, -1.75],
          ],
          [
            [6.2, 3.2, 1.05],
            [6.2, 3.2, -1.05],
          ],
          [
            [7.8, 3.85, 0.1],
            [7.8, 3.85, -0.1],
          ],
        ]),
        'wood',
        { flat: 1 },
      ),
      ...torn(0, -1, 1.9),
      P(cyl(0.14, 0.2, 4.4, 9), 'orange', { at: [2.4, 4.5, 0], rot: [0.2, 0, 0.3] }),
      P(box(3.4, 0.16, 0.16), 'orange', { at: [3.4, 6.5, 0.4], rot: [0, 0.5, -0.35] }),
      P(cyl(0.02, 0.02, 2.2, 5), 'black', { at: [4.7, 5.0, -0.4] }),
      P(tor(0.18, 0.05, 9, 4.4), 'steel', { at: [4.7, 3.8, -0.4] }),
      P(cyl(0.4, 0.4, 0.3, 12), 'iron', { at: [4.6, 3.0, 0] }),
      ...[0, 1, 2, 3, 4, 5].map(i =>
        P(tor(0.13, 0.045, 9), 'steel', {
          at: [6.7 - i * 0.02, 2.6 - i * 0.33, 0.9 + i * 0.03],
          rot: [0, i % 2 ? 1.5 : 0, 0],
        }),
      ),
      ...[1.4, 3.2].map((x, i) =>
        F(
          [
            [-0.2, 0],
            [0.22, 0],
            [0.1, -1.5],
            [-0.08, -0.8],
          ],
          0.05,
          'green',
          { at: [x, 2.5, 1.95], rot: [0, PI / 2, 0], sway: 0.05 },
        ),
      ),
    ];
    return [
      ...group(stern, [-3.4, 0, 0], [0, 0, 0.035]),
      ...group(bow, [3.6, -0.1, -0.4], [0.16, 0.22, 0.06]),
      ...(
        [
          [-1.3, 0.4, 1.9, 0.5, 'teal'],
          [1.7, 0.35, 2.4, -0.8, 'orange'],
        ] as const
      ).flatMap(([x, y, z, r, c]) => [P(box(1.1, 0.8, 1.5), c, { at: [x, y, z], rot: [0.1, r, 0.16] })]),
      ...[
        [-0.6, -1.2],
        [0.7, 0.4],
        [2, -2.6],
        [-1.8, -2.4],
      ].map(([x, z], i) =>
        P(box(1.2, 0.07, 0.5), i % 2 ? 'rust' : 'iron', { at: [x, 0.08, z], rot: [0.05, i * 1.3, 0.08] }),
      ),
    ];
  },
  lm_vent: () => {
    const cr = (a: number, h: number) => {
        const L: Knot[] = [];
        for (let i = 0; i <= 6; i++) {
          const u = i / 6,
            r = 3.75 - u * 2.35,
            b = a + Math.sin(i * 2.3 + a) * 0.16;
          L.push([Math.sin(b) * r, 0.1 + u * h, Math.cos(b) * r, 0.11 - u * 0.04]);
        }
        return P(tube(L, 5), i6(a) ? 'orange' : 'red', { em: 0.55 });
      },
      i6 = (a: number) => Math.floor(a * 3) % 2;
    return [
      ...(
        [
          [3.7, 4.5, 1.7, 0.5, 'r3a', 11],
          [2.75, 3.5, 1.7, 2.0, 'r3b', 10],
          [1.95, 2.6, 1.8, 3.6, 'r3a', 9],
          [1.3, 1.85, 1.6, 5.2, 'r3b', 9],
        ] as const
      ).map(([a, b, h, y, c, n], i) =>
        P(cyl(a, b, h, n), c, {
          at: [Math.sin(i * 2) * 0.14, y, Math.cos(i * 2) * 0.1],
          rot: [0, i * 0.5, 0],
          flat: 1,
        }),
      ),
      P(cyl(1.15, 1.3, 0.3, 10), 'black', { at: [0, 6.05, 0] }),
      P(cyl(1.0, 1.0, 0.1, 12), 'yellow', { at: [0, 6.2, 0], em: 1 }),
      ...[-0.9, -0.2, 0.5, 1.3, 2.4, -2.1].map(a => cr(a, 5.8)),
      P(tor(4.35, 0.22, 26), 'orange', { at: [0, 0.04, 0], rot: [PI / 2, 0, 0], scl: [1, 1, 0.4], em: 0.3 }),
      ...[
        [-3.4, 1.6, 1.0, 1.5],
        [3.2, 1.9, 0.9, 1.9],
        [-1.4, 3.1, 0.7, 1.3],
        [2.1, 3.0, 0.6, 1.0],
      ].flatMap(([x, z, r, h]) => [
        P(cyl(r * 0.55, r, h, 8), 'r3a', { at: [x, h / 2, z], flat: 1 }),
        P(cyl(r * 0.42, r * 0.42, 0.08, 8), 'orange', { at: [x, h + 0.02, z], em: 0.55 }),
      ]),
      ...[
        [-2.6, 1.5, 2.6],
        [2.4, 1.4, 2.7],
        [0.4, 1.45, 3.5],
        [-1.2, 3.0, 2.4],
        [1.5, 2.95, 2.1],
      ].flatMap(([x, y, z], j) =>
        [0, 1, 2, 3].flatMap(i => {
          const q = x + i * 0.2 - 0.3,
            h = 0.7 + ((i + j) % 3) * 0.25;
          return [
            P(cyl(0.06, 0.075, h, 6), 'cream', { at: [q, y + h / 2, z + (i % 2) * 0.16], sway: 0.02 }),
            P(cone(0.11, 0.3, 6), 'red', { at: [q, y + h + 0.1, z + (i % 2) * 0.16], em: 0.3 }),
          ];
        }),
      ),
    ];
  },
  lm_whale: () => {
    const H = (x: number) => 5.3 - Math.pow((x + 0.6) / 7.6, 2) * 2.0,
      W = (x: number) => 4.3 - Math.pow(Math.abs(x + 0.6) / 7.6, 2) * 1.7,
      L = [];
    for (let i = 0; i < 7; i++) {
      const x = -6.6 + i * 2.2;
      for (const s of [1, -1]) {
        const q: Knot[] = [];
        for (let k = 0; k <= 9; k++) {
          const a = ((k / 9) * PI) / 2;
          q.push([
            x + Math.sin(a) * 0.5 - (1 - Math.sin(a)) * 0.15,
            H(x) * Math.sin(a) - 0.15,
            s * W(x) * Math.pow(Math.cos(a), 0.8),
            0.3 - k * 0.013,
          ]);
        }
        L.push(P(tube(q, 7), 'bone', {}));
      }
    }
    for (let i = 0; i < 17; i++) {
      const x = -7.4 + i * 1.28,
        u = Math.max(0, x - 7.6),
        y = u ? Math.max(0.4, H(7.6) - u * 0.72) : H(x),
        k = u ? Math.max(0.4, 1 - u * 0.09) : 1;
      L.push(
        P(cyl(0.42 * k, 0.42 * k, 0.86, 9), i % 2 ? 'bone' : 'cream', {
          at: [x, y, 0],
          rot: [0, 0, PI / 2 + (u ? 0.55 : 0)],
        }),
        F(
          [
            [-0.3 * k, 0.2],
            [0.3 * k, 0.2],
            [0.12, 1.15 * k],
            [-0.2, 1.0 * k],
          ],
          0.16,
          'bone',
          { at: [x, y, 0], rot: [0, PI / 2, 0] },
        ),
        ...[1, -1].map(s =>
          P(cone(0.17 * k, 0.9 * k, 5), 'bone', { at: [x, y, s * 0.6 * k], rot: [(s * PI) / 2, 0, 0], flat: 1 }),
        ),
      );
    }
    const jaw = (s: number) =>
      tube(
        [
          [-8.4, 0.5, s * 1.7, 0.34],
          [-10.4, 0.25, s * 2.2, 0.3],
          [-13, 0.2, s * 1.7, 0.24],
          [-15, 0.25, s * 0.5, 0.16],
        ],
        7,
      );
    return [
      ...L,
      P(sph(1.75, 14, 10), 'bone', { at: [-9.1, 1.25, 0], scl: [1.15, 0.85, 1.1] }),
      P(
        tube(
          [
            [-8, 2.7, -1.5, 0.3],
            [-8.7, 3.0, -0.8, 0.42],
            [-8.9, 3.1, 0, 0.46],
            [-8.7, 3.0, 0.8, 0.42],
            [-8, 2.7, 1.5, 0.3],
          ],
          7,
        ),
        'cream',
        {},
      ),
      ...[1, -1].map(s =>
        P(
          tube(
            [
              [-8.2, 2.3, s * 1.5, 0.3],
              [-9.4, 2.5, s * 1.75, 0.34],
              [-10.6, 2.0, s * 1.55, 0.3],
              [-11.6, 1.7, s * 1.1, 0.2],
            ],
            7,
          ),
          'cream',
          {},
        ),
      ),
      P(
        loft(
          [
            [-9.4, 1.55, 2.6, 0.5],
            [-11.4, 1.2, 2.0, 0.6],
            [-13.4, 0.85, 1.5, 0.65],
            [-15.4, 0.25, 1.05, 0.75],
          ].map(([x, w, y, b]) => [
            [x, b, -w],
            [x, y * 0.8, -w * 0.8],
            [x, y, 0],
            [x, y * 0.8, w * 0.8],
            [x, b, w],
            [x, b, -w],
          ]),
        ),
        'bone',
        { flat: 1 },
      ),
      P(jaw(1), 'cream', {}),
      P(jaw(-1), 'cream', {}),
      ...[1, -1].flatMap(s => [
        P(sph(0.58, 11, 8), 'black', { at: [-9.6, 1.65, 1.55 * s] }),
        P(sph(0.2, 8, 6), 'cyan', { at: [-9.7, 1.7, 1.98 * s], em: 1 }),
      ]),
      ...[0, 1, 2].map(i =>
        P(box(1.6, 0.1, 0.12), 'silt', { at: [-12.2 + i * 0.1, 1.72 - i * 0.02, -0.5 + i * 0.5], rot: [0, 0, 0.28] }),
      ),
      ...[
        [-3, 1.2, 1.3],
        [1.6, -1.1, 1.6],
        [5, 1.4, 1.1],
        [-0.6, -2.2, 0.8],
      ].map(([x, z, r]) => P(cyl(r, r, 0.06, 14), 'teal', { at: [x, 0.03, z], scl: [1.3, 1, 0.8], em: 0.32 })),
      ...Array.from({ length: 22 }, (_, i) => {
        const x = -6 + ((i * 3.7) % 12),
          z = -2.6 + ((i * 2.3) % 5.2);
        return P(cone(0.07, 0.5 + (i % 3) * 0.2, 5), i % 3 ? 'cyan' : 'white', {
          at: [x, 0.28, z],
          em: 0.8,
          sway: 0.5,
        });
      }),
      ...[-4.4, 0, 4.4].map((x, i) =>
        F(
          [
            [-0.5, 0],
            [0.5, 0],
            [0.3, -1.4],
            [0.02, -0.9],
            [-0.25, -1.9],
          ],
          0.05,
          'crimson',
          { at: [x + 0.5, H(x) - 0.3, 0.3], sway: 0.02, idle: [0.08, i], ax: X, piv: [x, H(x), 0] },
        ),
      ),
    ];
  },
  lm_eye: () => {
    const ten = (x: number, z: number, h: number, dx: number, dz: number, w: number) => {
      const q: Knot[] = [];
      for (let i = 0; i <= 11; i++) {
        const u = i / 11;
        q.push([
          x + dx * u * u + Math.sin(u * 5) * 0.35 * w,
          Math.sin(Math.min(1, u * 1.25) * PI * 0.62) * h - 0.3,
          z + dz * u * u + Math.cos(u * 4) * 0.3 * w,
          0.62 * (1 - u * 0.86),
        ]);
      }
      return [
        P(tube(q, 8), 'r5b', { idle: [0.05, x], ax: Z, piv: [x, 0, z] }),
        ...q.slice(2, 10).map((p, i) =>
          P(sph(p[3] * 0.34, 7, 5), 'magenta', {
            at: [p[0], p[1], p[2] + p[3] * 0.85],
            em: 0.8,
            idle: [0.05, x],
            ax: Z,
            piv: [x, 0, z],
          }),
        ),
      ];
    };
    return [
      P(sph(3.5, 20, 13), 'r5a', { at: [0, 0.35, -0.4], scl: [1.12, 0.86, 0.95], flat: 1 }),
      ...[-2.4, -1.5, -0.6, 0.4, 1.4, 2.3].map((x, i) =>
        F(
          [
            [-0.7, 0],
            [0.6, 0],
            [0.2, 1.5 + (i % 2) * 0.7],
            [-0.5, 0.8],
          ],
          0.5,
          i % 2 ? 'violet' : 'r5b',
          { at: [x, 2.9 - Math.abs(x) * 0.42, -0.9], rot: [-0.35, 0, -x * 0.22], em: i % 2 ? 0.25 : 0 },
        ),
      ),
      ...[1, -1].flatMap(s =>
        [0, 1, 2].map(i =>
          F(
            [
              [0.4, -0.5],
              [0.5, 0.5],
              [-0.3, 1.1],
              [-0.6, -0.2],
            ],
            0.3,
            'r5b',
            { at: [s * (2.7 + i * 0.3), 1.7 - i * 0.55, 1.0 - i * 0.7], rot: [0, -0.6 * s, -0.7 * s] },
          ),
        ),
      ),
      P(tor(1.62, 0.34, 22), 'r5b', { at: [0, 1.75, 2.05], rot: [-0.55, 0, 0], scl: [1.12, 0.92, 1], flat: 1 }),
      P(sph(1.42, 18, 14), 'cream', { at: [0, 1.7, 1.75], em: 0.42 }),
      ...[-0.9, -0.45, 0, 0.45, 0.9].map((x, i) =>
        P(
          tube(
            [
              [x * 1.2, 0.75, 2.55, 0.035],
              [x * 0.9, 1.15, 2.95, 0.03],
              [x * 0.55, 1.5, 3.1, 0.015],
            ],
            4,
          ),
          'magenta',
          { em: 0.6 },
        ),
      ),
      ...ten(-6.4, 2.2, 5, -1.6, 1.4, 1),
      ...ten(6.2, 2.8, 4.4, 1.8, 1, -1),
      ...ten(-4.6, -5.4, 6, 1.4, -0.8, -1),
      ...ten(5, -5, 5.6, -1.2, 0.6, 1),
    ];
  },
  lm_iris: () => [
    P(sph(0.84, 18, 12), 'magenta', { at: [0, 2.55, 2.46], scl: [1, 1, 0.5], rot: [-0.87, 0, 0], em: 1 }),
    P(sph(0.58, 15, 10), 'yellow', { at: [0, 2.72, 2.6], scl: [1, 1, 0.5], rot: [-0.87, 0, 0], em: 1 }),
    P(sph(0.42, 12, 9), 'black', { at: [0, 2.86, 2.72], scl: [0.36, 1.2, 0.5], rot: [-0.87, 0, 0] }),
  ],
  lm_lids: () => {
    const o = (s: number): PartOpts => ({ piv: [0, 1.7, 1.75], ax: X, pose: [s, 0] });
    return [
      P(dome(1.62, 18, 7, 0.5), 'r5a', { at: [0, 1.7, 1.75], rot: [0, 0, 0], ...o(-1.5) }),
      P(dome(1.6, 18, 7, 0.5), 'r5b', { at: [0, 1.7, 1.75], rot: [PI, 0, 0], ...o(0.4) }),
    ];
  },
};
// lights that landmarks carry: x, y, z, radius, strength
export const LM_LIGHT: Record<string, [x: number, y: number, z: number, r: number, i: number][]> = {
  lm_arch: [
    [-4.6, 1.3, 1.8, 5, 0.9],
    [5, 1.3, 1.4, 5, 0.9],
  ],
  lm_kelp: [
    [0, 3.2, 2.8, 9, 1.1],
    [-3, 1.2, 1.6, 6, 0.7],
    [3, 1.2, 1.6, 6, 0.7],
  ],
  lm_temple: [
    [-2.7, 1.8, 2.8, 5.5, 0.7],
    [2.7, 1.8, 2.8, 5.5, 0.7],
    [0, 5.4, 0, 9, 0.9],
    [-6, 2, -3, 6, 0.6],
    [6, 2, -3, 6, 0.6],
  ],
  lm_geode: [
    [0, 2, 0.6, 10, 1.15],
    [-4, 2, -0.6, 7, 0.9],
    [4, 2, -0.6, 7, 0.9],
  ],
  lm_ship: [
    [-10.4, 4.6, 2.6, 7, 1.1],
    [-3.6, 1.6, 1.4, 6, 1.1],
    [4.6, 1.6, 1.2, 5, 0.8],
    [7.4, 5.4, 1.2, 7, 0.9],
  ],
  lm_vent: [
    [0, 1.6, 5, 9, 1.1],
    [-4.4, 1.4, 0.5, 7, 0.9],
    [4.4, 1.4, 0.5, 7, 0.9],
    [0, 6.6, 0.6, 9, 1.1],
  ],
  lm_whale: [
    [-3.4, 3.4, 3.4, 9, 1],
    [3, 3.4, 3.4, 9, 0.95],
    [8, 2.6, 2.4, 6.5, 0.8],
    [-12, 4.6, 2.6, 9, 1.3],
  ],
  lm_eye: [
    [-6.6, 2, 3.4, 5, 0.8],
    [6.6, 2, 4, 5, 0.8],
    [-4.4, 2.5, -4.4, 5, 0.6],
    [4.6, 2.5, -4, 5, 0.6],
  ],
};
// biome -> ramps for ground and rock, small props with weights, big props, lights they give off
export interface Dress {
  g: RampId[];
  r: RampId[];
  small: [prop: string, weight: number][];
  big: string[];
  n: number;
}
export const DRESS: Record<BiomeId, Dress> = {
  shelf: {
    g: ['g1a', 'g1b', 'g1c'],
    r: ['r1a', 'r1b'],
    small: [
      ['grave', 9],
      ['candles', 6],
      ['railing', 6],
      ['lancet', 4],
      ['kelp', 26],
      ['fan', 9],
      ['tubes', 10],
      ['brain', 6],
      ['staghorn', 9],
      ['rock', 12],
      ['urchin', 7],
      ['star', 5],
    ],
    big: ['bigcoral', 'steeple'],
    n: 330,
  },
  kelp: {
    g: ['g6a', 'g6b', 'g6c'],
    r: ['r6a', 'r6b'],
    small: [
      ['grave', 6],
      ['candles', 4],
      ['railing', 4],
      ['kelp', 36],
      ['frond', 22],
      ['bulb', 16],
      ['fan', 8],
      ['rock', 12],
      ['star', 3],
      ['urchin', 5],
    ],
    big: ['stump'],
    n: 400,
  },
  ruins: {
    g: ['g7a', 'g7b', 'g7c'],
    r: ['r7a', 'r7b'],
    small: [
      ['lancet', 12],
      ['candles', 10],
      ['railing', 9],
      ['grave', 8],
      ['block', 13],
      ['column', 14],
      ['urn', 10],
      ['brazier', 7],
      ['fan', 4],
      ['kelp', 5],
      ['staghorn', 3],
      ['star', 2],
    ],
    big: ['obelisk', 'steeple'],
    n: 270,
  },
  glass: {
    g: ['g8a', 'g8b', 'g8c'],
    r: ['r8a', 'r8b'],
    small: [
      ['lancet', 7],
      ['candles', 4],
      ['quartz', 30],
      ['geode', 12],
      ['glowcap', 8],
      ['rock', 14],
      ['fluff', 6],
    ],
    big: ['prism'],
    n: 280,
  },
  wreck: {
    g: ['g2a', 'g2b', 'g2c'],
    r: ['r2a', 'r2b'],
    small: [
      ['grave', 9],
      ['candles', 4],
      ['railing', 4],
      ['plank', 14],
      ['drum', 12],
      ['pipe', 9],
      ['crate', 12],
      ['lampost', 6],
      ['rock', 14],
      ['kelp', 8],
      ['star', 3],
    ],
    big: ['hull'],
    n: 260,
  },
  vents: {
    g: ['g3a', 'g3b', 'g3c'],
    r: ['r3a', 'r3b'],
    small: [
      ['railing', 5],
      ['candles', 4],
      ['tubeworm', 28],
      ['ember', 14],
      ['rock', 14],
      ['tubes', 8],
      ['glowcap', 6],
    ],
    big: ['chimney'],
    n: 290,
  },
  whale: {
    g: ['g4a', 'g4b', 'g4c'],
    r: ['r4a', 'r4b'],
    small: [
      ['grave', 7],
      ['candles', 6],
      ['bigbone', 14],
      ['vert', 12],
      ['fluff', 20],
      ['glowcap', 17],
      ['rock', 14],
      ['urchin', 6],
    ],
    big: ['skull', 'rib'],
    n: 270,
  },
  hadal: {
    g: ['g5a', 'g5b', 'g5c'],
    r: ['r5a', 'r5b'],
    small: [
      ['lancet', 7],
      ['candles', 5],
      ['railing', 5],
      ['shard', 16],
      ['anem', 24],
      ['glowcap', 17],
      ['rock', 12],
    ],
    big: ['spire'],
    n: 230,
  },
};
export const PROP_LIGHT: Partial<Record<string, [r: number, i: number]>> = {
  tubes: [2.4, 0.5],
  lampost: [6.5, 1.1],
  ember: [3.6, 0.8],
  glowcap: [4.2, 0.8],
  shard: [3.6, 0.7],
  anem: [3, 0.6],
  chimney: [7, 1.1],
  hull: [5, 0.6],
  skull: [5, 0.6],
  spire: [7, 0.9],
  bulb: [3.8, 0.75],
  stump: [5, 0.6],
  brazier: [6, 1.05],
  obelisk: [6, 0.7],
  lancet: [4, 0.75],
  candles: [4.4, 0.6],
  steeple: [6, 0.9],
  quartz: [3.2, 0.55],
  geode: [3, 0.6],
  prism: [7, 0.95],
};
export const EN_RAMP: Record<EnemyId | 'mound', RampId> = {
  skitter: 'red',
  dart: 'steel',
  mortar: 'copper',
  ray: 'mauve',
  spitter: 'pink',
  puffer: 'yellow',
  jelly: 'blue',
  diver: 'olive',
  lurker: 'green',
  boilworm: 'cream',
  snapper: 'orange',
  dragon: 'olive',
  watcher: 'r7b',
  helmsman: 'navy',
  geodeback: 'indigo',
  hagfish: 'mauve',
  chorister: 'white',
  shellback: 'silt',
  crab: 'rust',
  angler: 'navy',
  coil: 'teal',
  bell: 'silt',
  mantis: 'rust',
  coilseg: 'teal',
  bathyarch: 'magenta',
  gazer: 'magenta',
  mound: 'g1a',
};

// ---------- item icons (also shown in the world) ----------
/** A little fish, seen from its side: its nose is to the right. */
const fish = (body: RampId, band: RampId): Part[] => [
  P(sph(0.34, 10, 7), body, { at: [0.06, 0, 0], scl: [1.3, 0.8, 0.6], em: 0.4 }),
  ...[-0.12, 0.16].map(x => P(tor(0.23, 0.07, 10), band, { at: [x, 0, 0], rot: [0, PI / 2, 0], scl: [0.85, 1.12, 1] })),
  P(cone(0.3, 0.36, 4), band, { at: [-0.5, 0, 0], rot: [0, 0, -PI / 2], scl: [1, 1, 0.3], ax: Y, idle: [0.5, 0], piv: [-0.3, 0, 0] }),
  P(cone(0.14, 0.26, 4), band, { at: [0, 0.32, 0], scl: [1, 1, 0.35] }),
  ...mir(s => [P(sph(0.07, 5, 4), 'white', { at: [0.36, 0.06, 0.13 * s], em: 0.8 })]),
];
export const ITEM_MODELS: Record<ItemId, Model> = {
  bearings: () => [
    P(tor(0.4, 0.14, 14), 'brass'),
    ...[0, 1, 2, 3, 4, 5].map(i =>
      P(sph(0.12, 7, 5), 'steel', { at: [Math.sin(i * 1.047) * 0.4, Math.cos(i * 1.047) * 0.4, 0.12] }),
    ),
  ],
  flippers: () =>
    mir(s => [
      P(box(0.3, 0.8, 0.08), 'cyan', { at: [0.26 * s, -0.05, 0], rot: [0, 0, -0.2 * s] }),
      P(box(0.18, 0.3, 0.16), 'black', { at: [0.18 * s, 0.4, 0] }),
    ]),
  coral: () => [
    P(cone(0.18, 1.1, 5), 'pink', { rot: [0, 0, -0.7], flat: 1 }),
    P(cone(0.1, 0.5, 5), 'magenta', { at: [0.1, 0.2, 0], rot: [0, 0, 0.7], flat: 1 }),
    P(cyl(0.1, 0.1, 0.3, 6), 'wood', { at: [-0.38, -0.42, 0], rot: [0, 0, -0.7] }),
  ],
  barnacle: () =>
    [
      [0, 0, 0.32],
      [0.32, 0.24, 0.2],
      [-0.3, 0.22, 0.22],
      [0.05, -0.38, 0.2],
    ].flatMap(([x, y, r]) => [
      P(cone(r * 1.2, r * 1.6, 7), 'cream', { at: [x, y, 0], rot: [PI / 2, 0, 0] }),
      P(sph(r * 0.4, 6, 4), 'violet', { at: [x, y, r * 0.7] }),
    ]),
  poultice: () => [
    P(sph(0.42, 9, 7), 'green', { scl: [1, 0.9, 0.8] }),
    P(box(0.9, 0.16, 0.7), 'cream', {}),
    P(box(0.16, 0.9, 0.7), 'cream', {}),
    P(box(0.1, 0.4, 0.1), 'olive', { at: [0.1, 0.56, 0], rot: [0, 0, -0.4] }),
  ],
  rust: () => [
    P(ico(0.36, 0), 'rust', { at: [-0.1, -0.08, 0], flat: 1 }),
    P(ico(0.22, 0), 'orange', { at: [0.3, 0.22, 0.1], flat: 1 }),
    P(ico(0.16, 0), 'copper', { at: [0.28, -0.32, 0.1], flat: 1 }),
  ],
  doubloon: () => [
    P(cyl(0.46, 0.46, 0.12, 12), 'gold', { rot: [PI / 2, 0, 0], em: 0.3 }),
    P(box(0.12, 0.46, 0.18), 'brass', {}),
    P(box(0.36, 0.1, 0.18), 'brass', { at: [0, 0.08, 0] }),
  ],
  bulkhead: () => [
    P(dome(0.46, 10, 5, 0.5), 'steel', { at: [0, 0.05, 0] }),
    P(cyl(0.2, 0.2, 0.5, 8), 'iron', { at: [0, -0.24, 0] }),
  ],
  blastcap: () => [
    P(sph(0.36, 9, 7), 'black', { at: [0, -0.08, 0] }),
    P(cyl(0.1, 0.1, 0.2, 6), 'steel', { at: [0.14, 0.28, 0], rot: [0, 0, -0.4] }),
    P(sph(0.13, 6, 5), 'orange', { at: [0.28, 0.46, 0], em: 1 }),
    ...[0, 1, 2, 3].map(i =>
      P(cone(0.08, 0.2, 4), 'red', {
        at: [Math.sin(i * 1.57 + 0.4) * 0.38, -0.08 + Math.cos(i * 1.57 + 0.4) * 0.38, 0.05],
        rot: [0, 0, -(i * 1.57 + 0.4)],
      }),
    ),
  ],
  bell: () => [
    P(cyl(0.18, 0.42, 0.56, 10), 'brass', {}),
    P(tor(0.42, 0.06, 14), 'gold', { at: [0, -0.28, 0], rot: [PI / 2, 0, 0] }),
    P(sph(0.12, 6, 5), 'copper', { at: [0, -0.36, 0] }),
    P(tor(0.1, 0.04, 8), 'gold', { at: [0, 0.36, 0] }),
  ],
  knife: () => [
    P(box(0.2, 0.8, 0.06), 'steel', { at: [0.1, 0.14, 0], rot: [0, 0, -0.6] }),
    P(box(0.16, 0.4, 0.14), 'wood', { at: [-0.27, -0.36, 0], rot: [0, 0, -0.6] }),
    P(box(0.3, 0.08, 0.16), 'brass', { at: [-0.13, -0.18, 0], rot: [0, 0, -0.6] }),
  ],
  scales: () =>
    [
      [0, 0.3],
      [-0.24, 0.04],
      [0.24, 0.04],
      [0, -0.22],
    ].map(([x, y], i) =>
      P(cyl(0.27, 0.27, 0.08, 6), i % 2 ? 'teal' : 'cyan', {
        at: [x, y, i * 0.05],
        rot: [PI / 2 - 0.3, 0, 0],
        em: 0.1,
      }),
    ),
  eel: () => [
    P(cyl(0.3, 0.34, 0.66, 9), 'glass', { at: [0, -0.12, 0], em: 0.15 }),
    P(cyl(0.14, 0.14, 0.2, 7), 'wood', { at: [0, 0.34, 0] }),
    P(tor(0.17, 0.07, 10, 4.6), 'yellow', { at: [0, -0.12, 0.28], em: 1 }),
  ],
  harpoon: () => [
    P(cyl(0.05, 0.05, 1.1, 5), 'wood', { rot: [0, 0, -0.7] }),
    P(cone(0.18, 0.4, 4), 'steel', { at: [0.42, 0.5, 0], rot: [0, 0, -0.7] }),
    P(tor(0.2, 0.04, 9), 'cream', { at: [-0.24, -0.2, 0.06] }),
  ],
  leech: () => [
    P(cap(0.18, 0.3), 'crimson', { rot: [0, 0, 0.8], at: [-0.08, 0, 0] }),
    P(sph(0.25, 8, 6), 'red', { at: [0.2, 0.22, 0], em: 0.15 }),
    P(cone(0.09, 0.24, 5), 'crimson', { at: [-0.34, -0.3, 0], rot: [0, 0, 2.4] }),
  ],
  adrenal: () => [
    P(sph(0.3, 9, 7), 'orange', { at: [-0.12, -0.06, 0], em: 0.3 }),
    P(sph(0.24, 9, 7), 'yellow', { at: [0.2, 0.12, 0], em: 0.5 }),
    P(cyl(0.06, 0.06, 0.34, 6), 'pink', { at: [0, 0.42, 0], rot: [0, 0, 0.3] }),
  ],
  spare: () =>
    mir(s => [
      P(box(0.24, 0.7, 0.3), 'iron', { at: [0.18 * s, 0, 0], rot: [0, 0, 0.1 * s] }),
      P(box(0.18, 0.16, 0.2), 'brass', { at: [0.21 * s, 0.4, 0] }),
      P(box(0.26, 0.08, 0.32), 'red', { at: [0.17 * s, -0.2, 0] }),
    ]),
  roe: () =>
    [
      [0, 0],
      [0.28, 0.1],
      [-0.26, 0.14],
      [0.1, -0.28],
      [-0.18, -0.22],
      [0.04, 0.3],
    ].map(([x, y], i) => P(sph(0.18, 8, 6), i % 2 ? 'ice' : 'sky', { at: [x, y, (i % 3) * 0.08], em: 0.35 })),
  urchin: () => [
    P(sph(0.24, 8, 6), 'indigo'),
    ...Array.from({ length: 10 }, (_, i) =>
      P(cone(0.05, 0.5, 4), 'violet', {
        at: [Math.sin(i * 0.628) * 0.36, Math.cos(i * 0.628) * 0.36, 0],
        rot: [0, 0, -i * 0.628],
      }),
    ),
  ],
  chum: () => [
    P(cyl(0.38, 0.28, 0.56, 9), 'steel', { at: [0, -0.1, 0] }),
    P(sph(0.32, 8, 5), 'crimson', { at: [0, 0.16, 0], scl: [1, 0.5, 1] }),
    P(cone(0.12, 0.36, 5), 'sky', { at: [0.08, 0.36, 0.1], rot: [0, 0, -0.3] }),
    P(tor(0.4, 0.03, 10, PI), 'iron', { at: [0, 0.16, 0] }),
  ],
  net: () => [
    ...[-0.3, -0.1, 0.1, 0.3].flatMap(x => [
      P(box(0.05, 0.85, 0.05), 'cream', { at: [x, 0, 0] }),
      P(box(0.85, 0.05, 0.05), 'cream', { at: [0, x, 0.03] }),
    ]),
    ...[
      [-0.4, -0.4],
      [0.4, -0.4],
      [-0.4, 0.4],
      [0.4, 0.4],
    ].map(([x, y]) => P(sph(0.1, 6, 4), 'cyan', { at: [x, y, 0], em: 0.6 })),
  ],
  valve: () => [
    P(tor(0.36, 0.08, 14), 'red'),
    ...[0, 1.047, 2.094].map(a => P(box(0.7, 0.08, 0.08), 'red', { rot: [0, 0, a] })),
    P(sph(0.13, 7, 5), 'brass', { at: [0, 0, 0.06] }),
  ],
  chamber: () => [
    P(cap(0.28, 0.4, 10), 'iron', { rot: [0, 0, PI / 2] }),
    P(cyl(0.16, 0.16, 0.1, 9), 'cyan', { at: [0, 0, 0.28], rot: [PI / 2, 0, 0], em: 0.9 }),
    ...[-0.28, 0.28].map(x => P(cyl(0.31, 0.31, 0.08, 10), 'brass', { at: [x, 0, 0], rot: [0, 0, PI / 2] })),
  ],
  sponge: () => [
    P(box(0.8, 0.56, 0.4), 'crimson', { rot: [0, 0, 0.1] }),
    ...[
      [-0.2, 0.1],
      [0.16, 0.14],
      [0, -0.14],
      [0.28, -0.1],
      [-0.28, -0.12],
    ].map(([x, y]) => P(sph(0.07, 5, 4), 'black', { at: [x, y, 0.2] })),
    P(sph(0.1, 6, 4), 'red', { at: [0.1, -0.4, 0.1], em: 0.4 }),
  ],
  eye: () => [
    P(sph(0.42, 11, 8), 'cream', { em: 0.2 }),
    P(sph(0.24, 9, 7), 'magenta', { at: [0, 0, 0.24], em: 0.6 }),
    P(box(0.1, 0.34, 0.1), 'black', { at: [0, 0, 0.44] }),
  ],
  lung: () => [
    ...mir(s => [P(sph(0.24, 8, 7), 'pink', { at: [0.22 * s, -0.08, 0], scl: [0.9, 1.4, 0.8], em: 0.15 })]),
    P(cyl(0.06, 0.06, 0.5, 6), 'cream', { at: [0, 0.28, 0] }),
  ],
  conch: () => [
    P(cone(0.36, 0.8, 8), 'cream', { at: [0, 0.05, 0], rot: [0, 0, 2.4] }),
    P(tor(0.26, 0.1, 10), 'copper', { at: [0.1, 0.14, 0.05], rot: [0, 0.3, 0] }),
    P(sph(0.18, 7, 5), 'pink', { at: [0.14, 0.16, 0.12] }),
  ],
  pearl: () => [
    P(sph(0.38, 12, 9), 'white', { em: 0.55 }),
    P(tor(0.46, 0.04, 16), 'sky', { rot: [1.2, 0.3, 0], em: 0.4 }),
  ],
  smoker: () => [
    P(cyl(0.18, 0.42, 0.7, 7), 'black', { at: [0, -0.14, 0], flat: 1 }),
    P(cyl(0.15, 0.15, 0.08, 7), 'orange', { at: [0, 0.22, 0], em: 1 }),
    P(sph(0.16, 7, 5), 'silt', { at: [0.06, 0.42, 0] }),
    P(sph(0.11, 6, 5), 'silt', { at: [0.2, 0.56, 0] }),
  ],
  well: () => [
    P(sph(0.24, 9, 7), 'black'),
    P(tor(0.4, 0.06, 16), 'violet', { rot: [1.1, 0.3, 0], em: 0.7 }),
    P(tor(0.52, 0.03, 18), 'magenta', { rot: [1.1, 0.3, 0], em: 0.9 }),
  ],
  tooth: () => [
    P(cone(0.28, 1.0, 6), 'cream', { rot: [0, 0, 2.7], flat: 1 }),
    P(cyl(0.3, 0.24, 0.2, 7), 'crimson', { at: [-0.18, 0.42, 0], rot: [0, 0, -0.44] }),
  ],
  plate: () => [
    P(ico(0.48, 1), 'rust', { scl: [1, 0.9, 0.4], flat: 1 }),
    ...[
      [-0.16, 0.12],
      [0.2, 0.06],
      [0, -0.22],
    ].map(([x, y]) => P(cone(0.1, 0.2, 6), 'cream', { at: [x, y, 0.22], rot: [PI / 2, 0, 0] })),
  ],
  lure: () => [
    P(tor(0.34, 0.05, 10, PI * 1.1), 'indigo', { at: [-0.04, 0.1, 0] }),
    P(sph(0.2, 9, 7), 'yellow', { at: [0.3, -0.12, 0], em: 1 }),
  ],
  decoy: () => [
    P(sph(0.42, 12, 8), 'glass', { em: 0.25 }),
    P(sph(0.16, 7, 5), 'orange', { at: [0, 0.04, 0.32], em: 0.5 }),
    P(box(0.2, 0.2, 0.1), 'orange', { at: [0, -0.18, 0.34], em: 0.4 }),
    P(sph(0.09, 6, 4), 'white', { at: [-0.18, 0.24, 0.3], em: 1 }),
  ],
  ink: () => [
    P(sph(0.36, 9, 7), 'magenta', { at: [0, 0.1, 0], scl: [1, 1.1, 0.9], em: 0.45 }),
    P(cone(0.2, 0.4, 7), 'magenta', { at: [0, -0.34, 0], rot: [PI, 0, 0], em: 0.3 }),
    P(sph(0.13, 7, 5), 'black', { at: [0.12, 0.16, 0.28] }),
    ...[-0.26, 0.3].map(x => P(sph(0.09, 6, 4), 'black', { at: [x, -0.42, 0.1] })),
  ],
  pilot: () => fish('cyan', 'black'),
  gauge: () => [
    P(cyl(0.44, 0.44, 0.16, 14), 'copper', { rot: TUBE }),
    P(cyl(0.35, 0.35, 0.05, 14), 'black', { at: [0, 0, 0.09], rot: TUBE }),
    P(tor(0.28, 0.04, 10, PI), 'green', { at: [0, 0, 0.12], em: 0.6 }),
    P(box(0.06, 0.32, 0.05), 'red', { at: [0.08, 0.06, 0.15], rot: [0, 0, -0.7], em: 0.8 }),
    P(cyl(0.09, 0.09, 0.2, 7), 'copper', { at: [0, -0.5, 0] }),
  ],
  charge: () => [
    P(cyl(0.3, 0.3, 0.7, 10), 'iron', { rot: [0, 0, 0.5] }),
    P(cyl(0.32, 0.32, 0.12, 10), 'orange', { at: [-0.1, 0.18, 0], rot: [0, 0, 0.5], em: 0.4 }),
    P(cyl(0.32, 0.32, 0.12, 10), 'orange', { at: [0.1, -0.18, 0], rot: [0, 0, 0.5], em: 0.4 }),
    P(sph(0.1, 6, 5), 'red', { at: [-0.2, 0.38, 0], em: 1 }),
  ],
  tank: () => [
    ...[-0.18, 0.18].map(x => P(cap(0.17, 0.5, 9), 'yellow', { at: [x, -0.08, 0] })),
    P(box(0.62, 0.09, 0.3), 'iron', { at: [0, -0.1, 0.03] }),
    P(cyl(0.06, 0.06, 0.4, 6), 'steel', { at: [0, 0.42, 0], rot: [0, 0, PI / 2] }),
    P(sph(0.09, 6, 5), 'green', { at: [0, 0.46, 0.06], em: 0.9 }),
  ],
  frost: () => [
    P(cyl(0.2, 0.42, 0.4, 8), 'slate', { at: [0, -0.3, 0], flat: 1 }),
    ...[
      [0, 0.24, 0, 0.7],
      [-0.2, 0.06, 0.4, 0.5],
      [0.2, 0.08, -0.4, 0.5],
    ].map(([x, y, r, h]) => P(cone(0.13, h!, 5), 'ice', { at: [x!, y!, 0.04], rot: [0, 0, r!], flat: 1, em: 0.5 })),
  ],
  swell: () => [
    P(cyl(0.3, 0.34, 0.6, 9), 'glass', { at: [0, -0.14, 0], em: 0.1 }),
    P(cyl(0.12, 0.2, 0.22, 8), 'glass', { at: [0, 0.27, 0] }),
    P(cyl(0.11, 0.11, 0.14, 7), 'wood', { at: [0, 0.44, 0] }),
    P(tor(0.17, 0.07, 10, PI * 1.4), 'blue', { at: [0, -0.12, 0.3], em: 0.7 }),
  ],
  hush: () => [
    P(tor(0.4, 0.05, 14, PI), 'cyan', { at: [0, 0.06, 0], em: 0.8 }),
    P(tor(0.24, 0.05, 12, PI), 'cyan', { at: [0, 0.06, 0], em: 0.8 }),
    P(sph(0.1, 7, 5), 'white', { at: [0, 0.04, 0], em: 1 }),
    P(cyl(0.34, 0.2, 0.26, 9), 'iron', { at: [0, -0.22, 0] }),
  ],
  segment: () => [
    P(sph(0.36, 10, 7), 'teal', { scl: [1, 0.85, 0.8] }),
    P(tor(0.36, 0.08, 12), 'violet'),
    P(sph(0.1, 6, 5), 'yellow', { at: [0, 0.1, 0.3], em: 1 }),
  ],
  clapper: () => [
    P(cyl(0.08, 0.1, 0.7, 7), 'iron', { at: [0, 0.2, 0], rot: [0, 0, 0.35] }),
    P(sph(0.3, 10, 7), 'brass', { at: [0.14, -0.3, 0] }),
    P(tor(0.17, 0.06, 10), 'steel', { at: [-0.14, 0.6, 0] }),
    P(box(0.07, 0.34, 0.1), 'red', { at: [0.2, -0.3, 0.27], rot: [0, 0, 0.5], em: 1 }),
  ],
  compass: () => [
    P(cyl(0.48, 0.48, 0.14, 14), 'brass', { rot: TUBE }),
    P(cyl(0.38, 0.38, 0.05, 14), 'cream', { at: [0, 0, 0.08], rot: TUBE }),
    P(cone(0.1, 0.34, 4), 'red', { at: [0.1, 0.13, 0.14], rot: [0, 0, -0.65] }),
    P(cone(0.1, 0.34, 4), 'steel', { at: [-0.1, -0.13, 0.14], rot: [0, 0, PI - 0.65] }),
  ],
  shoal: () => [
    [-0.24, 0.26, 0.9],
    [0.26, 0.04, 1.1],
    [-0.2, -0.3, 0.8],
  ].flatMap(([x, y, k]) => [
    P(sph(0.2 * k, 8, 6), 'sky', { at: [x, y, 0], scl: [1.5, 0.75, 0.6] }),
    P(cone(0.16 * k, 0.24 * k, 4), 'cyan', { at: [x - 0.34 * k, y, 0], rot: [0, 0, -PI / 2] }),
    P(sph(0.04, 5, 4), 'black', { at: [x + 0.16 * k, y + 0.04, 0.12] }),
  ]),
  whistle: () => [
    P(sph(0.26, 9, 7), 'brass', { at: [0.3, -0.06, 0] }),
    P(cyl(0.08, 0.1, 0.8, 7), 'brass', { at: [-0.16, 0.16, 0], rot: [0, 0, 1.25] }),
    P(box(0.4, 0.2, 0.05), 'steel', { at: [-0.06, -0.12, 0] }),
    P(tor(0.12, 0.04, 8), 'red', { at: [-0.12, -0.34, 0] }),
  ],
  limpet: () => [
    P(cone(0.42, 0.42, 9), 'cream', { at: [0, 0.3, 0], flat: 1 }),
    P(cyl(0.44, 0.44, 0.1, 9), 'violet', { at: [0, 0.06, 0] }),
    P(cone(0.2, 0.62, 6), 'steel', { at: [0, -0.32, 0], rot: [PI, 0, 0], flat: 1 }),
  ],
  icepick: () => [
    P(cyl(0.06, 0.07, 1.0, 6), 'wood', { at: [-0.05, -0.1, 0], rot: [0, 0, -0.5] }),
    P(cone(0.12, 0.6, 4), 'sky', { at: [0.42, 0.18, 0], rot: [0, 0, -2.2], flat: 1 }),
    P(box(0.34, 0.16, 0.14), 'steel', { at: [0.12, 0.4, 0], rot: [0, 0, -0.5] }),
  ],
  cell: () => [
    P(cyl(0.3, 0.3, 0.7, 10), 'navy', { at: [0, -0.06, 0] }),
    ...[0.34, -0.44].map(y => P(cyl(0.34, 0.34, 0.12, 10), 'steel', { at: [0, y, 0] })),
    P(cyl(0.1, 0.1, 0.14, 7), 'brass', { at: [0, 0.48, 0] }),
    P(box(0.1, 0.32, 0.06), 'yellow', { at: [0.05, 0.08, 0.31], rot: [0, 0, -0.45], em: 1 }),
    P(box(0.1, 0.32, 0.06), 'yellow', { at: [-0.05, -0.16, 0.31], rot: [0, 0, -0.45], em: 1 }),
  ],
  spores: () => [
    P(cyl(0.12, 0.18, 0.5, 7), 'cream', { at: [0, -0.28, 0] }),
    P(dome(0.46, 10, 5, 0.5), 'rust', { at: [0, -0.06, 0] }),
    ...[
      [-0.4, 0.42],
      [0.1, 0.56],
      [0.46, 0.36],
    ].map(([x, y]) => P(sph(0.09, 6, 5), 'orange', { at: [x, y, 0.1], em: 0.8 })),
  ],
  wake: () => [
    P(tor(0.36, 0.15, 12, PI * 1.3), 'cyan', { at: [0, 0.02, 0], rot: [0, 0, -0.3] }),
    P(cone(0.16, 0.4, 5), 'white', { at: [-0.34, 0.24, 0], rot: [0, 0, 2.2], em: 0.5 }),
    P(box(1.0, 0.12, 0.24), 'blue', { at: [0, -0.42, 0] }),
  ],
  spear: () => [
    P(cone(0.13, 1.25, 6), 'cream', { at: [0.08, 0.1, 0], rot: [0, 0, -0.75], flat: 1 }),
    ...[-0.16, 0.02, 0.2].map(k => P(tor(0.1 - k * 0.14, 0.03, 8), 'violet', { at: [0.08 + k, 0.1 + k, 0], rot: [PI / 2, -0.75, 0] })),
    P(cyl(0.15, 0.17, 0.26, 7), 'brass', { at: [-0.38, -0.38, 0], rot: [0, 0, -0.75] }),
  ],
  mirror: () => [
    P(cyl(0.48, 0.48, 0.1, 6), 'violet', { rot: TUBE }),
    P(cyl(0.38, 0.38, 0.06, 6), 'white', { at: [0, 0, 0.05], rot: TUBE, em: 0.4 }),
    P(box(0.08, 0.5, 0.05), 'sky', { at: [0.06, 0.02, 0.1], rot: [0, 0, -0.6], em: 1 }),
  ],
  glass: () => [
    ...mir(s => [P(sph(0.24, 9, 7), 'red', { at: [0.23 * s, -0.12, 0], scl: [0.85, 1.55, 0.7], em: 0.3 })]),
    P(cyl(0.07, 0.07, 0.5, 6), 'white', { at: [0, 0.38, 0] }),
    P(box(0.05, 0.42, 0.06), 'black', { at: [0.24, -0.1, 0.17], rot: [0, 0, 0.5] }),
    P(box(0.05, 0.26, 0.06), 'black', { at: [0.18, -0.24, 0.17], rot: [0, 0, -0.7] }),
  ],
  siren: () => [
    P(cyl(0.16, 0.44, 0.62, 10), 'brass', { at: [0, 0.02, 0] }),
    P(tor(0.42, 0.07, 14), 'pink', { at: [0, -0.28, 0], rot: TUBE }),
    P(tor(0.13, 0.05, 8), 'steel', { at: [0, 0.44, 0] }),
    P(sph(0.13, 7, 5), 'red', { at: [0, -0.42, 0], em: 0.9 }),
  ],
  ballast: () => [
    P(ico(0.44, 1), 'iron', { at: [0, -0.16, 0], scl: [1, 0.85, 0.85], flat: 1 }),
    ...[0, 1, 2].map(i => P(tor(0.13, 0.045, 8), 'steel', { at: [0.05 * i, 0.26 + i * 0.16, 0], rot: [0, (i % 2) * 1.2, 0] })),
    P(box(0.3, 0.07, 0.05), 'pink', { at: [0, -0.16, 0.38], em: 0.8 }),
  ],
  watch: () => [
    P(cyl(0.44, 0.44, 0.14, 14), 'gold', { at: [0, -0.08, 0], rot: TUBE }),
    P(cyl(0.35, 0.35, 0.05, 14), 'cream', { at: [0, -0.08, 0.08], rot: TUBE }),
    P(box(0.05, 0.27, 0.04), 'black', { at: [0, 0.04, 0.13] }),
    P(box(0.2, 0.05, 0.04), 'black', { at: [0.08, -0.08, 0.13] }),
    P(tor(0.12, 0.05, 8), 'gold', { at: [0, 0.48, 0] }),
    P(box(0.05, 0.6, 0.04), 'red', { at: [-0.06, -0.1, 0.16], rot: [0, 0, 0.8], em: 0.7 }),
  ],
  ledger: () => [
    P(box(0.74, 0.9, 0.2), 'red', { em: 0.3, rot: [0, 0.25, 0.1] }),
    P(box(0.66, 0.82, 0.14), 'cream', { at: [0.07, 0, 0.0], rot: [0, 0.25, 0.1] }),
    P(cyl(0.17, 0.17, 0.05, 10), 'gold', { at: [0, 0.05, 0.14], rot: TUBE }),
    P(box(0.05, 0.34, 0.05), 'red', { at: [0.02, -0.24, 0.13], em: 0.8 }),
  ],
  heart: () => [
    ...mir(s => [P(sph(0.27, 9, 7), 'red', { em: 0.3, at: [0.17 * s, 0.1, 0] })]),
    P(cone(0.4, 0.62, 8), 'red', { em: 0.3, at: [0, -0.26, 0], rot: [PI, 0, 0], scl: [1, 1, 0.7] }),
    P(cyl(0.08, 0.1, 0.32, 6), 'pink', { at: [0.12, 0.42, 0], rot: [0, 0, -0.35] }),
    ...[-0.12, 0.02, 0.16].map(y => P(box(0.24, 0.05, 0.05), 'black', { at: [0, y, 0.27] })),
  ],
  tide: () => [
    P(cyl(0.34, 0.2, 0.42, 9), 'gold', { at: [0, 0.16, 0] }),
    P(cyl(0.29, 0.29, 0.04, 9), 'red', { at: [0, 0.38, 0], em: 1 }),
    P(cyl(0.06, 0.06, 0.3, 6), 'gold', { at: [0, -0.16, 0] }),
    P(cyl(0.26, 0.3, 0.1, 9), 'gold', { at: [0, -0.36, 0] }),
    P(cone(0.08, 0.3, 5), 'red', { at: [0.32, 0.12, 0.1], rot: [PI, 0, 0], em: 0.9 }),
  ],
  club: () => [
    P(cap(0.12, 0.6), 'rust', { at: [-0.16, -0.2, 0], rot: [0, 0, -0.7] }),
    P(ico(0.36, 1), 'bone', { at: [0.2, 0.24, 0], flat: 1 }),
    P(tor(0.3, 0.07, 12), 'red', { at: [0.12, 0.15, 0.05], rot: [0.3, 0.8, 0], em: 0.7 }),
    P(cone(0.1, 0.26, 4), 'white', { at: [0.42, 0.52, 0], rot: [0, 0, -0.7] }),
  ],
  crown: () => [
    P(cyl(0.42, 0.36, 0.24, 10), 'gold', { at: [0, -0.2, 0], em: 0.2 }),
    ...[0, 1, 2, 3, 4].map(i =>
      P(cone(0.11, 0.5, 5), 'gold', {
        at: [Math.sin((i - 2) * 0.6) * 0.4, 0.14, Math.cos((i - 2) * 0.6) * 0.3],
        em: 0.2,
      }),
    ),
    P(sph(0.09, 6, 5), 'magenta', { at: [0, -0.18, 0.4], em: 1 }),
  ],
};
/** Sonar's own icon: a radar screen, its sweep, and two things found on it. */
export const SONAR_ICON: Model = () => [
  P(tor(0.52, 0.06, 20), 'cyan', { em: 1 }),
  P(tor(0.27, 0.035, 14), 'cyan', { em: 0.6 }),
  P(box(0.07, 0.52, 0.07), 'white', { at: [0.17, 0.19, 0], rot: [0, 0, -0.74], em: 1 }),
  P(sph(0.09, 6, 5), 'white', { em: 1 }),
  P(sph(0.09, 6, 5), 'red', { at: [-0.24, 0.16, 0.1], em: 1 }),
  P(sph(0.09, 6, 5), 'red', { at: [0.12, -0.3, 0.1], em: 1 }),
];
/** A crab seen from the front, for Brood's icons. */
const CRAB_ICON = (x: number, y: number, k: number) => [
  P(sph(0.26 * k, 9, 7), 'teal', { at: [x, y, 0], scl: [1.35, 0.85, 1] }),
  ...mir(s => [
    P(sph(0.07 * k, 6, 5), 'white', { at: [x + 0.1 * s * k, y + 0.08 * k, 0.24 * k], em: 1 }),
    P(sph(0.13 * k, 7, 5), 'orange', { at: [x + 0.4 * s * k, y + 0.16 * k, 0.1], scl: [0.8, 1.2, 1] }),
    ...[0, 1].map(i => P(box(0.24 * k, 0.06 * k, 0.06), 'orange', { at: [x + 0.36 * s * k, y - (0.1 + i * 0.12) * k, 0], rot: [0, 0, -0.5 * s] })),
  ]),
];
// Ability icons, by class.
export const SKILL_MODELS: Record<ClassId, Model[]> = {
  riveter: [
    () => [
      P(cyl(0.12, 0.12, 0.7, 7), 'steel', { rot: [0, 0, -0.8] }),
      P(dome(0.24, 9, 4), 'brass', { at: [0.28, 0.26, 0], rot: [0, 0, -0.8] }),
    ],
    () => [
      P(cyl(0.1, 0.1, 0.8, 7), 'white', { rot: [0, 0, -0.8], em: 0.6 }),
      P(cone(0.24, 0.4, 7), 'yellow', { at: [0.36, 0.35, 0], rot: [0, 0, -0.8], em: 0.8 }),
      ...mir(s => [P(box(0.07, 0.4, 0.07), 'orange', { at: [-0.12 + 0.2 * s, -0.12 - 0.2 * s, 0], rot: [0, 0, -0.8], em: 0.7 })]),
    ],
    () => [
      P(tor(0.36, 0.09, 14, 4.4), 'cyan', { rot: [0, 0, 0.5], em: 0.6 }),
      P(cone(0.22, 0.34, 4), 'cyan', { at: [0.32, 0.14, 0], rot: [0, 0, 0.4], em: 0.8 }),
      P(sph(0.13, 8, 6), 'white', { em: 0.8 }),
    ],
    () => [
      P(tor(0.4, 0.09, 14), 'red', { em: 0.5 }),
      P(box(0.09, 0.42, 0.1), 'yellow', { at: [0.12, 0.12, 0.08], rot: [0, 0, -0.8], em: 1 }),
      P(sph(0.11, 6, 4), 'white', { em: 1 }),
    ],
  ],
  anchor: [
    () => [
      P(cyl(0.07, 0.07, 0.9, 6), 'steel'),
      P(tor(0.34, 0.08, 10, PI), 'steel', { at: [0, -0.1, 0], rot: [0, 0, PI] }),
      P(tor(0.12, 0.04, 8), 'brass', { at: [0, 0.5, 0] }),
    ],
    () => [
      P(cyl(0.06, 0.06, 0.8, 6), 'steel', { rot: [0, 0, -0.8] }),
      P(tor(0.26, 0.07, 9, PI), 'steel', { at: [-0.14, -0.14, 0], rot: [0, 0, 2.3] }),
      ...[0, 1, 2].map(i =>
        P(tor(0.08, 0.03, 7), 'brass', { at: [0.34 + i * 0.06, 0.3 + i * 0.1 - (i == 2 ? 0.1 : 0), 0] }),
      ),
    ],
    () => [
      P(cone(0.3, 0.44, 4), 'orange', { at: [0, 0.3, 0], em: 0.8 }),
      P(box(0.2, 0.44, 0.14), 'orange', { at: [0, -0.04, 0], em: 0.6 }),
      P(box(0.62, 0.12, 0.16), 'steel', { at: [0, -0.38, 0] }),
      ...mir(s => [P(box(0.07, 0.3, 0.06), 'yellow', { at: [0.34 * s, -0.04, 0], em: 1 })]),
    ],
    () => [
      P(tor(0.42, 0.07, 14, 4.6), 'cyan', { em: 0.5 }),
      P(tor(0.24, 0.06, 12, 4.6), 'sky', { rot: [0, 0, 2], em: 0.7 }),
      P(sph(0.1, 6, 5), 'white', { em: 1 }),
    ],
  ],
  mako: [
    () => [
      F(
        [
          [-0.1, -0.1],
          [0.34, -0.14],
          [0.58, 0.1],
          [0.3, 0.12],
          [-0.1, 0.08],
        ],
        0.12,
        'white',
        { at: [-0.12, -0.06, 0], rot: [0, -PI / 2, 0.6], em: 0.4 },
      ),
      P(cyl(0.06, 0.07, 0.34, 7), 'brown', { at: [-0.26, -0.24, 0], rot: [0, 0, -0.95] }),
      P(sph(0.07, 6, 5), 'red', { at: [0.34, -0.2, 0.1], em: 0.9 }),
      P(sph(0.05, 6, 5), 'red', { at: [0.2, -0.34, 0.1], em: 0.9 }),
    ],
    () => [
      P(cyl(0.045, 0.045, 0.74, 7), 'wood', { at: [-0.12, -0.12, 0], rot: [0, 0, -PI / 4] }),
      P(tor(0.2, 0.06, 12, 4.2), 'bone', { at: [0.2, 0.16, 0], rot: [0, 0, -1.4], em: 0.5 }),
      P(cone(0.09, 0.2, 5), 'bone', { at: [0.02, 0.24, 0], rot: [0, 0, 1.0], em: 0.5 }),
    ],
    () => [
      F(
        [
          [-0.3, -0.3],
          [0.3, -0.3],
          [0.12, 0.1],
          [0.2, 0.44],
          [-0.16, 0.12],
        ],
        0.14,
        'steel',
        { at: [0.14, 0, 0], rot: FWD },
      ),
      ...[-0.24, -0.06, 0.12].map((y, i) =>
        P(box(0.3, 0.07, 0.06), i === 1 ? 'white' : 'cyan', { at: [-0.32, y, 0], em: 0.9 }),
      ),
      P(box(0.8, 0.09, 0.1), 'cyan', { at: [0, -0.38, 0], em: 0.8 }),
    ],
    () => [
      ...[0.79, -0.79].map(a => P(box(0.15, 1.05, 0.1), 'red', { rot: [0, 0, a], em: 1 })),
      P(sph(0.13, 8, 6), 'gold', { at: [0, 0, 0.12], em: 0.9 }),
    ],
  ],
  brood: [
    () => [
      ...CRAB_ICON(0.14, 0.12, 0.85),
      ...[-0.2, 0, 0.2].map((d, i) => P(box(0.34, 0.06, 0.06), i === 1 ? 'white' : 'pink', { at: [-0.3 + d * 0.7, -0.3 - d * 0.7, 0], rot: [0, 0, 0.8], em: 0.9 })),
    ],
    () => [
      P(tor(0.42, 0.06, 14, 4.2), 'pink', { rot: [0, 0, 0.9], em: 0.9 }),
      P(cone(0.16, 0.3, 4), 'pink', { at: [0.28, 0.36, 0], rot: [0, 0, 0.6], em: 0.9 }),
      ...CRAB_ICON(0, -0.02, 0.62),
    ],
    () => [
      ...CRAB_ICON(-0.24, -0.26, 0.5),
      ...CRAB_ICON(0.24, -0.26, 0.5),
      P(dome(0.24, 10, 6, 0.5), 'teal', { at: [0, 0.08, 0], em: 0.2 }),
      ...[-0.14, 0.14].map(x => P(cone(0.05, 0.24, 5), 'cream', { at: [x, 0.36, 0], rot: [0, 0, -x * 3] })),
      ...[0.1, 0.28].map(y => P(box(0.26, 0.06, 0.06), 'pink', { at: [-0.42, y, 0], em: 0.9 })),
    ],
    () => [
      ...CRAB_ICON(0, -0.14, 1.25),
      ...[-0.24, 0, 0.24].map(x => P(cone(0.1, x ? 0.28 : 0.4, 4), 'gold', { at: [x, x ? 0.34 : 0.42, 0.1], rot: [0, 0, -x], em: 0.9 })),
    ],
  ],
  marlin: [
    () => [
      P(box(0.12, 0.86, 0.06), 'white', { at: [0.1, 0.12, 0], rot: [0, 0, -0.7], em: 0.4 }),
      P(box(0.3, 0.08, 0.12), 'violet', { at: [-0.18, -0.2, 0], rot: [0, 0, -0.7] }),
      P(box(0.09, 0.26, 0.09), 'navy', { at: [-0.3, -0.34, 0], rot: [0, 0, -0.7] }),
      P(tor(0.42, 0.03, 12, 1.8), 'violet', { rot: [0, 0, -0.5], em: 1 }),
    ],
    () => [
      P(tor(0.4, 0.07, 16, 2.6), 'violet', { em: 0.8 }),
      P(tor(0.4, 0.07, 16, 2.6), 'sky', { rot: [0, 0, PI], em: 0.8 }),
      P(cone(0.14, 0.28, 4), 'violet', { at: [-0.36, 0.2, 0], rot: [0, 0, 2.6], em: 0.8 }),
      P(cone(0.14, 0.28, 4), 'sky', { at: [0.36, -0.2, 0], rot: [0, 0, -0.5], em: 0.8 }),
      P(box(0.09, 0.6, 0.06), 'white', { rot: [0, 0, -0.7], em: 0.6 }),
    ],
    () => [
      P(cone(0.17, 0.7, 4), 'white', { at: [0.22, 0, 0], rot: [0, 0, -PI / 2], em: 0.6 }),
      P(ico(0.24, 0), 'iron', { at: [-0.02, 0, -0.2], scl: [0.6, 1.5, 1], flat: 1 }),
      ...[-0.18, 0, 0.18].map(y => P(box(0.42, 0.06, 0.06), 'violet', { at: [-0.36, y, 0], em: 0.9 })),
    ],
    () => [
      ...[
        [-0.7, 0],
        [0.7, 0],
        [0, 0.1],
      ].map(([a, x]) => P(box(0.07, 0.96, 0.06), a ? 'red' : 'white', { at: [x, 0, a * 0.1], rot: [0, 0, a], em: 1 })),
      P(ico(0.16, 0), 'violet', { at: [0, 0, 0.1], flat: 1, em: 1 }),
    ],
  ],
  flare: [
    () => [
      P(cyl(0.08, 0.1, 0.5, 8), 'brass', { at: [-0.26, -0.26, 0], rot: [0, 0, -0.8] }),
      P(cone(0.2, 0.7, 7), 'white', { at: [0.16, 0.16, 0], rot: [0, 0, 2.34], em: 1 }),
      P(cone(0.1, 0.4, 7), 'ice', { at: [0.02, 0.02, 0.12], rot: [0, 0, 2.34], em: 1 }),
    ],
    () => [
      P(cyl(0.09, 0.09, 0.66, 8), 'steel', { at: [-0.14, -0.16, 0], rot: [0, 0, -0.7] }),
      P(ico(0.2, 0), 'white', { at: [0.18, 0.2, 0.05], flat: 1, em: 1 }),
      ...[0, 1, 2, 3, 4].map(i =>
        P(box(0.05, 0.2, 0.05), 'ice', {
          at: [0.18 + Math.sin(i * 1.257) * 0.34, 0.2 + Math.cos(i * 1.257) * 0.34, 0],
          rot: [0, 0, -i * 1.257],
          em: 1,
        }),
      ),
    ],
    () => [
      P(cone(0.2, 0.5, 5), 'white', { at: [0.28, 0, 0], rot: [0, 0, -PI / 2], em: 1 }),
      ...[-0.2, 0, 0.2].map((y, i) => P(box(0.44, 0.08, 0.06), i === 1 ? 'white' : 'ice', { at: [-0.22, y, 0], em: 0.8 })),
    ],
    () => [
      P(sph(0.2, 10, 8), 'white', { em: 1 }),
      ...[0, 1, 2, 3, 4, 5, 6, 7].map(i =>
        P(cone(0.1, i % 2 ? 0.26 : 0.42, 5), i % 2 ? 'ice' : 'suitF', {
          at: [Math.sin(i * 0.785) * 0.4, Math.cos(i * 0.785) * 0.4, 0],
          rot: [0, 0, -i * 0.785],
          em: 0.9,
        }),
      ),
    ],
  ],
  plume: [
    () => [
      P(sph(0.32, 9, 7), 'toxic', { at: [0, -0.1, 0], em: 0.6 }),
      P(cyl(0.11, 0.11, 0.3, 7), 'glass', { at: [0, 0.28, 0] }),
      P(cyl(0.14, 0.14, 0.1, 7), 'wood', { at: [0, 0.46, 0] }),
    ],
    () => [
      ...[
        [0.24, 0.2, 0.5],
        [0.05, 0, 0.7],
        [-0.02, -0.22, 0.45],
      ].map(([x, y, w]) => P(box(w, 0.1, 0.08), 'glass', { at: [x - 0.1, y, 0], em: 0.7 })),
      P(cone(0.2, 0.34, 4), 'cyan', { at: [0.42, 0, 0], rot: [0, 0, -PI / 2], em: 0.8 }),
    ],
    () =>
      [
        [-0.2, -0.1, 0.26],
        [0.2, -0.06, 0.3],
        [0, 0.2, 0.28],
      ].map(([x, y, r]) => P(sph(r, 9, 7), 'toxic', { at: [x, y, 0], em: 0.3 })),
    () => [
      P(cone(0.2, 1.0, 5), 'lime', { flat: 1, em: 0.5 }),
      P(cone(0.14, 0.7, 5), 'toxic', { at: [0.24, -0.12, 0.1], rot: [0, 0, -0.5], flat: 1, em: 0.4 }),
      P(cone(0.14, 0.7, 5), 'ice', { at: [-0.24, -0.12, 0.1], rot: [0, 0, 0.5], flat: 1, em: 0.5 }),
    ],
  ],
};
// Difficulty badges.
export const DIFF_MODELS: Model[] = [
  () =>
    [0, 1, 2, 3, 4].map(i =>
      P(cone(0.2, 0.62, 5), 'orange', {
        at: [Math.sin(i * 1.257) * 0.26, Math.cos(i * 1.257) * 0.26, 0],
        rot: [0, 0, -i * 1.257],
        em: 0.1,
      }),
    ),
  () => [
    P(sph(0.34, 9, 7), 'steel', { at: [0.06, 0, 0], scl: [1.35, 0.85, 0.7] }),
    P(cone(0.3, 0.4, 4), 'blue', { at: [-0.5, 0, 0], rot: [0, 0, -PI / 2], scl: [1, 1, 0.4] }),
    P(cone(0.14, 0.34, 4), 'blue', { at: [0.02, 0.34, 0], rot: [0, 0, 0.5] }),
    P(sph(0.08, 6, 5), 'black', { at: [0.3, 0.08, 0.22] }),
    P(box(0.26, 0.05, 0.1), 'cream', { at: [0.42, -0.12, 0.14] }),
  ],
  () => [
    P(sph(0.42, 11, 8), 'bone', { at: [0, 0.1, 0] }),
    P(box(0.44, 0.28, 0.4), 'bone', { at: [0, -0.34, 0.08] }),
    ...mir(s => [P(sph(0.13, 8, 6), 'red', { at: [0.17 * s, 0.06, 0.34], em: 1 })]),
    ...[-0.13, 0, 0.13].map(x => P(box(0.05, 0.2, 0.06), 'black', { at: [x, -0.4, 0.28] })),
  ],
];
