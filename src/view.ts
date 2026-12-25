// Draws the simulation: poses models, turns events into effects, and drives the camera.
import type {
  BiomeId,
  ClassId,
  EliteId,
  Enemy,
  EventType,
  GameEvent,
  Ghost,
  ItemId,
  Player,
  Pt,
  RGB,
  ShotKind,
  Vec3,
} from './types';
import { H } from './map';
import { MODELS, ITEM_MODELS, EN_RAMP, RI, build, type ModelId, type RampId } from './models';
import { rgb, glyph, PPU, setView, type Batch, type CopyOpts, type Renderer } from './render';
import { makeLand, scatter, propGeo, type Land, type Prop, type PropLight } from './land';
import { ITEMS, TIERS, ELITES } from './data';
import { charges, CULL_REACH, prey } from './divers';
import { ZONE_R, CHARGE_TIME, TAU, TRIO, clamp, type Sim } from './sim';

const C = {
  fire: rgb('#ff9a3a'),
  hot: rgb('#fff0a8'),
  red: rgb('#ff3b4e'),
  ice: rgb('#a8ecff'),
  volt: rgb('#ffe95a'),
  cyan: rgb('#6ff2ee'),
  lime: rgb('#b9f04a'),
  white: [1, 1, 1],
  gold: rgb('#ffcf3a'),
  pink: rgb('#ff5ac0'),
  violet: rgb('#a472ff'),
  lav: rgb('#cdb8ff'),
  smoke: rgb('#3a4358'),
  dust: rgb('#8d8a80'),
  toxic: rgb('#ef5ad0'),
  green: rgb('#6be08a'),
  dark: rgb('#0a1020'),
  blood: rgb('#d8404a'),
} satisfies Record<string, RGB>;
/** An attack's color by name; red unless it says otherwise. */
const tint = (k: string): RGB => (C as Record<string, RGB>)[k] || C.red;
/** Ramp and outline of each elite. */
const ELR: Record<EliteId, [RampId, number]> = {
  boiling: ['orange', 5],
  frigid: ['ice', 6],
  voltaic: ['yellow', 7],
  abyssal: ['hostile', 8],
};
const SPIT: [RampId, number] = ['pink', 0.34];
/** Ramp and size of the round shots. */
const SHOT: Partial<Record<ShotKind, [RampId, number]>> = {
  spit: SPIT,
  volt: ['yellow', 0.3],
  lure: ['magenta', 0.34],
  bubble: ['hostile', 0.46],
  bolt: ['red', 0.4],
  deflect: ['violet', 0.36],
  ember: ['orange', 0.34],
  frost: ['ice', 0.32],
  spine: ['cyan', 0.2],
};
const TC = TIERS.map(t => rgb(t.color));
const R = Math.random,
  rr = (a: number, b: number) => a + (b - a) * R();
const q16 = (a: number) => (Math.round((a / TAU) * 16) / 16) * TAU,
  q32 = (a: number) => (Math.round((a / TAU) * 32) / 32) * TAU;

const ROCK: Record<BiomeId, RampId> = {
  shelf: 'r1a',
  kelp: 'r6a',
  ruins: 'r7a',
  glass: 'r8a',
  wreck: 'r2a',
  vents: 'r3b',
  whale: 'r4a',
  hadal: 'r5b',
};
/** The light inside a trench, by where it leads. */
const GATE: Record<BiomeId, RampId> = {
  wreck: 'teal',
  vents: 'orange',
  whale: 'blue',
  hadal: 'magenta',
  shelf: 'cyan',
  kelp: 'green',
  ruins: 'brass',
  glass: 'sky',
};

// Title screen places: x, z, facing. Anchor needs clear ground in front of him.
const LINEUP: Record<ClassId, Vec3> = {
  riveter: [-2.6, 0.1, 0.3],
  anchor: [-0.42, 0.1, -0.12],
  volt: [1.72, 0.1, -0.3],
  plume: [-1.6, -1.75, 0.2],
  marlin: [0.72, -1.75, -0.1],
  brood: [2.72, -1.6, -0.4],
  mako: [-0.42, -3.1, 0.05],
};

// A teammate's fight across the map stays quiet.
const FAR = new Set<EventType>([
  'steam',
  'magnet',
  'clamp',
  'brace',
  'bracepop',
  'heave',
  'gey',
  'geyser',
  'wire',
  'surge',
  'frenzy',
  'huddle',
  'lob',
  'shot',
  'hit',
  'kill',
  'blast',
  'dash',
  'swing',
  'punch',
  'windup',
  'throw',
  'recall',
  'catch',
  'flask',
  'gust',
  'dissolve',
  'arc',
  'zap',
  'hurt',
  'cut',
  'ripe',
  'vbolt',
  'spray',
  'shatter',
  'ballpop',
  'molt',
  'gut',
  'gaff',
  'throwhook',
  'hooked',
  'cloak',
  'mark',
  'cull',
  'riptide',
  'spend',
  'evis',
  'evisend',
  'primed',
  'ball',
  'link',
  'discharge',
  'sky',
  'hatch',
  'sling',
  'sic',
  'pop',
  'crash',
  'sfx',
  'clank',
  'detonate',
  'spawn',
]);
// Theirs to know, not yours to see.
const QUIET = new Set<EventType>(['level', 'item', 'ready', 'gold', 'poor', 'shield']);

// ---------- what is in the air ----------
interface Particle extends Pt {
  y: number;
  vx: number;
  vy: number;
  vz: number;
  t: number;
  life: number;
  /** Size in art pixels, at the start and the end. */
  s: number;
  s2: number;
  c: RGB;
  /** 1 adds light, 0 covers. */
  add: number;
  /** Shape, and a number that shape uses. */
  sh: number;
  k: number;
  /** Gravity, drag and opacity. */
  g: number;
  d: number;
  a: number;
  /** 1 draws it over everything. */
  nd: number;
  /** First digit of a damage number. */
  num?: boolean;
}
/** Particles thrown outward: speed v0 to v, upward u0 to u, colors picked from cs. */
type BurstOpts = Partial<Particle> & { v0?: number; v?: number; u0?: number; u?: number; cs?: RGB[] };
interface Chunk extends Pt {
  y: number;
  vx: number;
  vy: number;
  vz: number;
  /** Spin and angle. */
  w: number;
  a: number;
  s: number;
  r: number;
  t: number;
  life: number;
}
interface Flash extends Pt {
  y: number;
  r: number;
  c: RGB;
  i: number;
  t: number;
  life: number;
}
/** A flat shape on the floor. */
interface Decal extends Pt {
  sh: number;
  y: number;
  s: number;
  c: RGB;
  rot: number;
  /** Which way a sweep goes. */
  dir?: number;
  t: number;
  life: number;
}
interface Arc {
  seg: [Vec3, Vec3][];
  c: RGB;
  w: number;
  t: number;
  life: number;
}
interface Crystal extends Pt {
  s: number;
  rot: number;
  t: number;
  life: number;
}
/** Where the mouse points and who is under attack. */
export interface Aim {
  ax: number;
  az: number;
  show?: boolean;
  foe?: Enemy | null;
}
export interface MenuOpts {
  mode: 'title' | 'pick';
  keys: ClassId[];
  sel: number;
  /** Seconds since the pick changed. */
  since: number;
  look: Record<ClassId, [string, string]>;
  size: number;
  fx: number;
  fy: number;
}

export class View {
  r: Renderer;
  /** Batches by model, and the stage's props by name. */
  b: Record<string, Batch> = {};
  pb: Record<string, Batch> = {};
  p: Particle[] = [];
  ch: Chunk[] = [];
  fl: Flash[] = [];
  gfx: Decal[] = [];
  arcs: Arc[] = [];
  cry: Crystal[] = [];
  /** Marlin's after-images during his flurry. */
  ev: Ghost[] = [];
  nums = 0;
  t = 0;
  /** Seconds of hit stop left. */
  stop = 0;
  sfx: (e: GameEvent) => void = () => {};
  /** Enemies whose execute cue has already played, until Cull is spent. */
  cued = new WeakSet<Enemy>();
  numsOn = true;
  props: Prop[] = [];
  plights: PropLight[] = [];
  land!: Land;
  /** The event being drawn is a teammate's. */
  al = false;
  // camera lead, and how dark it is
  cox = 0;
  coz = 0;
  dk = 1;
  // the giant eye
  eye = 0;
  lid = 0;
  lookX = 0;
  lookY = 0;
  private _d: Pt = { x: 0, z: 0 };
  constructor(rend: Renderer) {
    this.r = rend;
  }
  /** The batch for a model, made on first use. Items are it_ and their id. */
  B(k: ModelId | `it_${ItemId}`, max = 48) {
    const model = () => (k.startsWith('it_') ? ITEM_MODELS[k.slice(3) as ItemId] : MODELS[k as ModelId]);
    return this.b[k] || (this.b[k] = this.r.batch(build(model()()), max, k === 'chunk'));
  }
  setStage(S: Sim) {
    const r = this.r;
    r.setLook(S.biome);
    const land = (this.land = makeLand(S.map));
    r.setLand(land.geo);
    r.landU.uG.value.set(land.g[0], land.g[1], land.g[2]);
    r.setWalls(S.map);
    const sc = scatter(S.map, land, [
      S.map.spawn,
      S.map.beacon,
      ...S.things.flatMap(t => (t.kind === 'trio' ? [t, ...TRIO.map(([x, z]) => ({ x: t.x + x, z: t.z + z }))] : [t])),
      ...(S.map.door ? [S.map.door] : []),
    ]);
    for (const k in this.pb) r.drop(this.pb[k]);
    this.pb = {};
    const cnt: Record<string, number> = {};
    for (const p of sc.props) cnt[p.k] = (cnt[p.k] || 0) + 1;
    for (const k in cnt) this.pb[k] = r.batch(propGeo(k), Math.min(240, cnt[k]));
    this.props = sc.props;
    this.plights = sc.lights;
    this.p.length = this.ch.length = this.gfx.length = this.fl.length = this.arcs.length = this.cry.length = 0;
    r.cam.x = S.p.x;
    r.cam.z = S.p.z;
    r.gasClean = false;
    r.gasV = -1;
  }

  // The walls moved: rebuild the ground without touching props or effects.
  reland(S: Sim) {
    const r = this.r;
    this.land = makeLand(S.map);
    r.setLand(this.land.geo);
    r.setWalls(S.map);
  }

  // ---------- effect helpers ----------
  part(x: number, y: number, z: number, o: Partial<Particle>) {
    if (this.p.length < 3600)
      this.p.push({
        x,
        y,
        z,
        vx: 0,
        vy: 0,
        vz: 0,
        t: 0,
        life: 0.5,
        s: 2,
        s2: 1,
        c: C.white,
        add: 0,
        sh: 0,
        g: 0,
        d: 2,
        a: 1,
        k: 0,
        nd: 0,
        ...o,
      });
  }
  burst(x: number, y: number, z: number, n: number, o: BurstOpts) {
    for (let i = 0; i < n; i++) {
      const a = R() * TAU,
        s = rr(o.v0 ?? 1, o.v ?? 5);
      this.part(x, y, z, {
        ...o,
        vx: Math.sin(a) * s,
        vz: Math.cos(a) * s,
        vy: rr(o.u0 ?? 0, o.u ?? 4),
        life: rr(0.5, 1) * (o.life || 0.5),
        c: o.cs ? o.cs[(R() * o.cs.length) | 0] : o.c || C.white,
      });
    }
  }
  flash(x: number, y: number, z: number, r: number, c: RGB, i = 1, life = 0.15) {
    if (this.fl.length < 60) this.fl.push({ x, y, z, r, c, i, t: 0, life });
  }
  g(sh: number, x: number, z: number, s: number, c: RGB, life: number, o: Partial<Decal> = {}) {
    if (this.gfx.length < 220) this.gfx.push({ sh, x, z, s, c, life, t: 0, rot: 0, y: 0.07, ...o });
  }
  arc(a: Vec3, b: Vec3, c: RGB, life = 0.16, w = 2) {
    const seg: Arc['seg'] = [];
    const n = Math.max(3, Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / 0.7));
    let p = a;
    for (let i = 1; i <= n; i++) {
      const t = i / n,
        j = i === n ? 0 : 0.38;
      const q: Vec3 = [
        a[0] + (b[0] - a[0]) * t + rr(-j, j),
        a[1] + (b[1] - a[1]) * t + rr(-j, j),
        a[2] + (b[2] - a[2]) * t + rr(-j, j),
      ];
      seg.push([p, q]);
      p = q;
    }
    if (this.arcs.length < 90) this.arcs.push({ seg, c, life, t: 0, w });
  }
  num(x: number, y: number, z: number, v: number, c: RGB, big?: boolean) {
    if (!this.numsOn || this.nums > 90) return;
    const t =
        v >= 10000
          ? Math.round(v / 1000) + 'k'
          : v >= 1000
            ? (v / 1000).toFixed(1) + 'k'
            : String(Math.max(1, Math.round(v))),
      S = big ? 14 : 7,
      w = (big ? 8 : 4) / PPU;
    const x0 = x + rr(-0.4, 0.4) - ((t.length - 1) * w) / 2,
      vy = big ? 4.4 : 3.2;
    this.nums++;
    [...t].forEach((ch, i) =>
      this.part(x0 + i * w, y, z, {
        s: S,
        s2: S,
        sh: 3,
        k: glyph(ch),
        c,
        vy,
        g: 5,
        d: 0,
        life: big ? 0.8 : 0.55,
        nd: 1,
        num: i === 0,
      }),
    );
  }
  debris(x: number, y: number, z: number, n: number, ramp: RampId, sc = 1, v = 5) {
    for (let i = 0; i < n && this.ch.length < 260; i++) {
      const a = R() * TAU,
        s = rr(1, v);
      this.ch.push({
        x,
        y: y + R() * 0.5,
        z,
        vx: Math.sin(a) * s,
        vz: Math.cos(a) * s,
        vy: rr(2, 7),
        w: rr(-12, 12),
        a: R() * 6,
        s: rr(0.4, 1.1) * sc,
        r: RI[ramp],
        t: 0,
        life: rr(0.7, 1.5),
      });
    }
  }
  shake(v: number) {
    if (this.al) return;
    this.r.shake = Math.min(9, Math.max(this.r.shake, v));
  }
  quake(x: number, z: number, v: number) {
    const d = Math.hypot(x - this.r.cam.x, z - this.r.cam.z);
    if (d < 16) this.shake(v * (1 - d / 20));
  }

  events(S: Sim) {
    const p = S.p,
      near = (e: Pt) => Math.hypot(e.x - this.r.cam.x, e.z - this.r.cam.z) < 22;
    const stop0 = this.stop;
    for (const e of S.events) {
      this.al = !!e.al;
      if (this.al && QUIET.has(e.t)) continue;
      const far = 'x' in e && e.x !== undefined && !near(e as Pt);
      if (!(S.mates && FAR.has(e.t) && far)) this.sfx(e);
      if (far) continue;
      switch (e.t) {
        case 'shot': {
          const mx = e.x + Math.sin(e.a) * 1.35 + Math.cos(e.a) * 0.25,
            mz = e.z + Math.cos(e.a) * 1.35 - Math.sin(e.a) * 0.25;
          if (e.kind === 'rivet') {
            this.part(mx, 1, mz, { s: 6, s2: 2, c: C.hot, add: 1, sh: 5, life: 0.06 });
            this.flash(mx, 1, mz, 4, C.fire, 0.7, 0.07);
            if (!e.al && R() < 0.6)
              this.part(e.x, 1.1, e.z, {
                vx: Math.cos(e.a) * rr(1, 3),
                vz: -Math.sin(e.a) * rr(1, 3),
                vy: rr(3, 5),
                g: 14,
                c: C.gold,
                s: 2,
                s2: 1,
                life: 0.5,
              });
            if (!e.al) this.r.shake = Math.max(this.r.shake, 0.8 * (e.spin || 0));
          }
          break;
        }
        case 'hit': {
          const col =
            e.kind === 'cut' && !e.crit
              ? C.lav
              : e.kind === 'gas'
                ? C.lime
                : e.kind === 'rust'
                  ? C.fire
                  : e.crit
                    ? C.gold
                    : C.white;
          if (!e.al) this.num(e.x, (e.y || 1) + 0.7, e.z, e.v, col, e.crit && e.v > 20);
          if (!e.dot) {
            this.burst(e.x, e.y, e.z, e.crit ? 7 : 3, {
              v: 7,
              u: 4,
              life: 0.28,
              cs: [C.hot, C.fire, C.white],
              add: 1,
              s: 2,
              s2: 1,
              g: 8,
            });
          }
          break;
        }
        case 'clank':
          this.burst(e.x, 1.2, e.z, 5, { v: 6, u: 5, life: 0.3, c: C.white, s: 2, g: 14 });
          break;
        case 'kill': {
          const el = e.elite && ELR[e.elite],
            ramp = el ? el[0] : EN_RAMP[e.type] || 'red',
            big = e.r > 1;
          this.debris(
            e.x,
            0.8,
            e.z,
            e.boss ? 46 : big ? 16 : 7,
            ramp,
            e.boss ? 1.8 : big ? 1.3 : 0.85,
            e.boss ? 11 : 5,
          );
          this.burst(e.x, 1, e.z, e.boss ? 90 : big ? 26 : 12, {
            v: e.boss ? 12 : 6,
            u: 5,
            life: 0.7,
            cs: [C.white, C.blood, C.pink],
            s: 3,
            s2: 1,
            g: -1,
            d: 3,
          });
          this.g(3, e.x, e.z, e.r * 5 + 1.5, C.white, 0.3);
          this.flash(e.x, 1, e.z, e.r * 5 + 2, C.white, 0.7, 0.16);
          if (e.boss) {
            this.shake(9);
            this.stop = 0.16;
            for (let i = 0; i < 5; i++)
              this.g(3, e.x + rr(-2, 2), e.z + rr(-2, 2), 9 + i * 3, i % 2 ? C.gold : C.white, 0.5 + i * 0.16);
            this.flash(e.x, 2, e.z, 22, C.hot, 1.6, 0.7);
          }
          break;
        }
        case 'blast': {
          const c = e.col === 'toxic' ? C.toxic : C.fire;
          this.g(12, e.x, e.z, e.r * 2.2, c, 0.22);
          this.g(3, e.x, e.z, e.r * 2.3, C.hot, 0.26);
          this.g(11, e.x, e.z, e.r * 2, C.dark, 0.8);
          this.flash(e.x, 1, e.z, e.r * 2.6, c, 1.2, 0.2);
          this.burst(e.x, 0.6, e.z, 8 + e.r * 4, {
            v: e.r * 3.4,
            u: 5,
            life: 0.45,
            cs: [C.hot, c, C.white],
            add: 1,
            s: 4,
            s2: 1,
            d: 4,
          });
          this.burst(e.x, 0.5, e.z, 5 + e.r * 2, {
            v: e.r * 1.3,
            u: 2.4,
            life: 1,
            c: C.smoke,
            s: 7,
            s2: 2,
            sh: 1,
            a: 0.8,
            d: 3,
            g: -1,
          });
          this.quake(e.x, e.z, 1.6 + e.r * 0.6);
          break;
        }
        case 'detonate':
          this.shake(4);
          this.g(3, e.x, e.z, 5, C.fire, 0.2);
          break;
        case 'dash':
          if (e.kind === 'skewer') {
            this.g(3, e.x, e.z, 3, C.lav, 0.2);
            break;
          }
          for (let i = 0; i < 12; i++)
            this.part(e.x + rr(-0.4, 0.4), rr(0.2, 1.3), e.z + rr(-0.4, 0.4), {
              vx: p.vx * -0.1,
              vz: p.vz * -0.1,
              c: C.cyan,
              add: 1,
              s: 3,
              s2: 1,
              life: 0.4,
            });
          this.g(3, e.x, e.z, 3.5, C.cyan, 0.25);
          break;
        case 'vbolt': {
          const c = e.dud ? C.cyan : C.volt;
          this.arc(e.a, e.b, c, 0.1, e.soft || e.dud ? 2 : 3);
          if (!e.dud) {
            this.arc(e.a, e.b, C.white, 0.06, 1);
            this.burst(e.b[0], 1, e.b[2], 3, { v: 6, u: 4, life: 0.22, cs: [C.volt, C.white], add: 1, s: 3 });
            this.flash(e.b[0], 1, e.b[2], 4, C.volt, 0.8, 0.1);
          }
          this.flash(e.a[0], 1, e.a[2], 3, C.volt, 0.6, 0.08);
          break;
        }
        case 'discharge':
          this.g(3, e.x, e.z, 7, C.volt, 0.3);
          this.flash(e.x, 1, e.z, 12, C.volt, 1.6, 0.25);
          this.shake(2 + Math.min(5, e.n));
          if (!this.al) this.stop = Math.max(this.stop, 0.05);
          break;
        case 'link':
          if (e.soft) {
            this.arc(e.a, e.b, R() < 0.3 ? C.white : C.cyan, 0.1, 2);
            break;
          }
          for (let i = 0; i < 3; i++)
            this.arc(e.a, e.b, i === 1 ? C.white : i ? C.cyan : C.volt, 0.16 + i * 0.07, i ? 2 : 5);
          this.flash((e.a[0] + e.b[0]) / 2, 1, (e.a[2] + e.b[2]) / 2, 6, C.volt, 1, 0.2);
          break;
        case 'sky':
          this.arc([e.x + rr(-1.5, 1.5), 9, e.z], [e.x, 0.2, e.z], C.volt, 0.2, 5);
          this.arc([e.x, 9, e.z], [e.x, 0.2, e.z], C.white, 0.12, 2);
          this.g(3, e.x, e.z, 4.4, C.volt, 0.22);
          this.flash(e.x, 1, e.z, 8, C.volt, 1.3, 0.16);
          this.burst(e.x, 0.2, e.z, 9, { v: 7, u: 5, life: 0.35, cs: [C.volt, C.white], add: 1, s: 3, g: 10 });
          this.quake(e.x, e.z, 2);
          break;
        case 'storm':
          this.shake(4);
          for (let i = 0; i < 3; i++) this.g(3, e.x, e.z, 7 + i * 6, C.volt, 0.3 + i * 0.12);
          this.flash(e.x, 2, e.z, 16, C.volt, 1.6, 0.5);
          break;
        case 'hatch':
          this.burst(e.x, 0.4, e.z, 9, { v: 3, u: 4, life: 0.4, cs: [C.pink, C.white], s: 3, s2: 1, g: 9 });
          this.g(3, e.x, e.z, 2.4, C.pink, 0.22);
          break;
        case 'sling':
          this.burst(e.x + Math.sin(e.a) * 0.8, 1, e.z + Math.cos(e.a) * 0.8, 3, {
            v: 3,
            u: 2,
            life: 0.2,
            c: C.violet,
            s: 3,
          });
          break;
        case 'sic':
          this.g(3, e.x, e.z, 4.5, C.pink, 0.35);
          this.g(3, e.x, e.z, 2.4, C.white, 0.25);
          break;
        case 'pop':
          this.burst(e.x, 0.5, e.z, 10, { v: 8, u: 6, life: 0.5, cs: [C.pink, C.hot], add: 1, s: 4, s2: 1 });
          this.debris(e.x, 0.3, e.z, 4, 'teal', 0.7, 6);
          break;
        case 'crash':
          this.g(3, e.x, e.z, e.r * 2.6, C.white, 0.2);
          this.burst(e.x, 0.7, e.z, 9 + e.r * 4, {
            v: 7,
            u: 4,
            life: 0.4,
            cs: [C.ice, C.white, C.dust],
            s: 4,
            s2: 1,
            d: 4,
          });
          if (e.wall) {
            this.debris(e.x, 0.7, e.z, 6, this.rockRamp(S), 0.8, 5);
            this.g(11, e.x, e.z, 3.4, C.dark, 0.8);
          }
          this.quake(e.x, e.z, 1 + e.r * 1.2);
          break;
        case 'gut':
          this.g(4, e.x, e.z, 6.6, C.pink, 0.15, { rot: e.a, y: 1, dir: e.dir });
          if (e.n) this.shake(1.2);
          break;
        case 'gaff': {
          const A: Vec3 = [e.a.x, 1, e.a.z],
            B2: Vec3 = [e.b.x, 1, e.b.z];
          this.arcs.push(
            { seg: [[A, B2]], c: C.white, life: 0.16, t: 0, w: 5 },
            { seg: [[A, B2]], c: C.red, life: 0.24, t: 0, w: 2 },
          );
          this.burst(e.b.x, 1, e.b.z, 7, { v: 6, u: 3, life: 0.25, cs: [C.white, C.red], add: 1, s: 3 });
          this.shake(2);
          break;
        }
        case 'throwhook':
          this.shake(2);
          this.g(3, e.x, e.z, 3, C.white, 0.15);
          break;
        case 'hooked':
          this.stop = this.al ? this.stop : Math.max(this.stop, 0.07);
          this.shake(4);
          this.g(3, e.x, e.z, 4.5, C.red, 0.22);
          this.flash(e.x, 1, e.z, 6, C.white, 1.2, 0.14);
          this.burst(e.x, 1, e.z, 14, { v: 7, u: 4, life: 0.4, cs: [C.red, C.white], s: 4, g: 8 });
          break;
        case 'quake':
          this.reland(S);
          this.shake(14);
          this.g(3, e.x, e.z, 12, C.white, 0.5);
          this.g(11, e.x, e.z, 8, C.dark, 3);
          this.debris(e.x, 0.8, e.z, 26, this.rockRamp(S), 1.2, 9);
          this.burst(e.x, 0.6, e.z, 40, { v: 8, u: 5, life: 1, cs: [C.smoke, C.white], s: 7, s2: 14, k: 0.6 });
          break;
        case 'steam':
          for (let i = 0; i < 60; i++) {
            const a = R() * TAU,
              s = rr(8, 17);
            this.part(e.x + Math.sin(a) * 0.5, rr(0.2, 1.6), e.z + Math.cos(a) * 0.5, {
              vx: Math.sin(a) * s,
              vz: Math.cos(a) * s,
              vy: rr(0, 2),
              d: 3.4,
              c: i % 3 ? C.white : C.ice,
              s: rr(5, 9),
              s2: 13,
              sh: 2,
              k: 0.55,
              life: rr(0.4, 0.8),
              a: 0.75,
            });
          }
          this.g(3, e.x, e.z, 10, C.white, 0.3);
          this.flash(e.x, 1, e.z, 9, C.ice, 1.2, 0.25);
          this.shake(4);
          break;
        case 'magnet':
          this.g(3, e.x, e.z, 3, C.red, 0.2);
          this.flash(e.x, 1, e.z, 6, C.red, 1, 0.2);
          break;
        case 'clamp':
          this.g(3, e.x, e.z, 9.5, C.fire, 0.26);
          this.g(12, e.x, e.z, 8, C.red, 0.2);
          this.burst(e.x, 0.8, e.z, 30, { v: 9, u: 4, life: 0.4, cs: [C.hot, C.fire, C.white], add: 1, s: 4, s2: 1 });
          this.flash(e.x, 1, e.z, 10, C.fire, 1.5, 0.2);
          this.quake(e.x, e.z, 5);
          break;
        case 'brace':
          this.g(3, e.x, e.z, 4.4, C.ice, 0.3);
          this.flash(e.x, 1, e.z, 5, C.ice, 0.9, 0.25);
          break;
        case 'bracepop':
          this.g(3, e.x, e.z, 10.5, C.white, 0.3);
          this.g(12, e.x, e.z, 9, C.red, 0.22);
          this.g(11, e.x, e.z, 8, C.dark, 1);
          this.burst(e.x, 0.6, e.z, 24 + e.k * 40, {
            v0: 4,
            v: 11 + e.k * 6,
            u: 4,
            life: 0.5,
            cs: [C.ice, C.white, C.red],
            s: 5,
            s2: 1,
            add: 1,
          });
          this.flash(e.x, 1, e.z, 9 + e.k * 5, C.ice, 1.3, 0.25);
          this.quake(e.x, e.z, 4 + e.k * 5);
          break;
        case 'heave':
          this.g(3, e.x, e.z, 3.6, C.fire, 0.25);
          this.burst(e.x, 0.4, e.z, 14, { v: 4, u: 5, life: 0.5, cs: [C.fire, C.hot], add: 1, s: 4, s2: 1 });
          break;
        case 'gey':
          this.g(4, e.x, e.z, 6.4, C.lime, 0.6);
          break;
        case 'geyser':
          for (let i = 0; i < 70; i++) {
            const a = R() * TAU,
              d = Math.sqrt(R()) * 1.6;
            this.part(e.x + Math.sin(a) * d, rr(0, 0.5), e.z + Math.cos(a) * d, {
              vx: Math.sin(a) * rr(0, 4),
              vz: Math.cos(a) * rr(0, 4),
              vy: rr(5, 15),
              g: 16,
              d: 0.6,
              c: i % 4 ? C.lime : C.hot,
              s: rr(5, 10),
              s2: 3,
              sh: i % 3 ? 2 : 0,
              k: 0.55,
              life: rr(0.6, 1.2),
              a: 0.9,
            });
          }
          this.g(3, e.x, e.z, 8, C.lime, 0.3);
          this.g(11, e.x, e.z, 6, C.dark, 1.2);
          this.debris(e.x, 0.3, e.z, 9, this.rockRamp(S), 0.8, 6);
          this.flash(e.x, 1.5, e.z, 11, C.lime, 1.5, 0.35);
          this.quake(e.x, e.z, 6);
          break;
        case 'wire':
          this.arc([e.a.x, 0.6, e.a.z], [e.b.x, 0.6, e.b.z], C.white, 0.3, 5);
          this.flash(e.a.x, 1, e.a.z, 5, C.volt, 1.1, 0.2);
          this.flash(e.b.x, 1, e.b.z, 5, C.volt, 1.1, 0.2);
          break;
        case 'surge':
          this.g(3, e.x, e.z, 5.5, C.cyan, 0.3);
          this.flash(e.x, 1, e.z, 8, C.cyan, 1.3, 0.3);
          break;
        case 'frenzy':
          this.g(3, e.x, e.z, 7, C.red, 0.35);
          this.burst(e.x, 0.5, e.z, 26, { v: 6, u: 5, life: 0.6, cs: [C.red, C.fire, C.pink], s: 4, s2: 1, add: 1 });
          this.flash(e.x, 1, e.z, 7, C.red, 1.1, 0.3);
          break;
        case 'huddle':
          this.g(4, e.x, e.z, 7, C.cyan, 0.35);
          this.g(3, e.x, e.z, 3.6, C.white, 0.25);
          break;
        case 'lob':
          this.flash(e.x, 1, e.z, 4, C.red, 0.8, 0.12);
          break;
        case 'cloak':
          this.g(3, e.x, e.z, 4.6, C.cyan, 0.34);
          this.burst(e.x, 0.8, e.z, 18, {
            v: 3,
            u: 3,
            life: 0.7,
            cs: [C.cyan, C.ice],
            s: 6,
            s2: 2,
            sh: 1,
            a: 0.7,
            d: 3,
          });
          this.flash(e.x, 1, e.z, 6, C.cyan, 0.9, 0.3);
          break;
        case 'mark':
          for (const a of [0.785, -0.785])
            this.arcs.push({
              seg: [
                [
                  [e.x - Math.sin(a) * 3.4, 0.1, e.z - Math.cos(a) * 3.4],
                  [e.x + Math.sin(a) * 3.4, 0.1, e.z + Math.cos(a) * 3.4],
                ],
              ],
              c: C.red,
              life: 0.4,
              t: 0,
              w: 5,
            });
          this.g(3, e.x, e.z, 6.8, C.red, 0.34);
          break;
        case 'cull':
          for (const a of [0.785, -0.785])
            for (const w of [9, 4])
              this.arcs.push({
                seg: [
                  [
                    [e.x - Math.sin(a) * 3.8, w > 5 ? 0.1 : 0.6, e.z - Math.cos(a) * 3.8],
                    [e.x + Math.sin(a) * 3.8, w > 5 ? 0.1 : 0.6, e.z + Math.cos(a) * 3.8],
                  ],
                ],
                c: w > 5 ? C.red : C.white,
                life: w > 5 ? 0.4 : 0.2,
                t: 0,
                w,
              });
          this.g(11, e.x, e.z, 7, C.dark, 0.9);
          this.flash(e.x, 1, e.z, 11, C.red, 1.6, 0.24);
          this.burst(e.x, 0.3, e.z, 30, { v0: 3, v: 10, u: 5, life: 0.5, cs: [C.red, C.pink, C.white], add: 1, s: 4 });
          this.shake(6);
          if (!this.al) this.stop = Math.max(this.stop, 0.07);
          break;
        case 'bounty':
          this.stop = this.al ? this.stop : Math.max(this.stop, 0.12);
          for (let i = 0; i < 3; i++) this.g(3, e.x, e.z, 6 + i * 4, i % 2 ? C.white : C.gold, 0.35 + i * 0.12);
          this.burst(e.x, 0.8, e.z, 34, { v: 6, u: 10, life: 0.9, cs: [C.gold, C.hot], add: 1, s: 4, g: 14 });
          this.flash(e.x, 1, e.z, 13, C.gold, 1.6, 0.4);
          break;
        case 'spray':
          this.g(3, e.x, e.z, 12, C.hot, 0.3);
          for (let i = 0; i < 20; i++) {
            const a = (i / 20) * TAU;
            this.part(e.x, 1, e.z, {
              vx: Math.sin(a) * 18,
              vz: Math.cos(a) * 18,
              d: 1,
              c: i % 2 ? C.hot : C.white,
              add: 1,
              s: 4,
              s2: 2,
              life: 0.32,
            });
          }
          this.flash(e.x, 1, e.z, 11, C.hot, 1.5, 0.2);
          if (!this.al) this.stop = Math.max(this.stop, 0.06);
          this.shake(5);
          break;
        case 'shatter':
          this.g(3, e.x, e.z, 6, C.white, 0.24);
          this.burst(e.x, 0.8, e.z, 26, { v: 11, u: 6, life: 0.6, cs: [C.ice, C.lime, C.white], s: 5, s2: 1, g: 14 });
          this.flash(e.x, 1, e.z, 9, C.ice, 1.5, 0.2);
          if (!this.al) this.stop = Math.max(this.stop, 0.08);
          this.shake(5);
          break;
        case 'ballpop':
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * TAU;
            this.arc(
              [e.x, 1.2, e.z],
              [e.x + Math.sin(a) * 5, 0.3, e.z + Math.cos(a) * 5],
              i % 2 ? C.white : C.volt,
              0.3,
              4,
            );
          }
          this.g(3, e.x, e.z, 10, C.volt, 0.35);
          this.g(3, e.x, e.z, 6, C.white, 0.25);
          this.flash(e.x, 1, e.z, 14, C.volt, 1.8, 0.3);
          if (!this.al) this.stop = Math.max(this.stop, 0.09);
          this.shake(7);
          break;
        case 'molt':
          this.g(3, e.x, e.z, 3.4, C.pink, 0.3);
          this.burst(e.x, 0.5, e.z, 12, { v: 4, u: 5, life: 0.5, cs: [C.pink, C.white], add: 1, s: 4, g: 8 });
          break;
        case 'riptide':
          for (let i = 0; i < 4; i++)
            this.g(4, e.x, e.z, 8.6 - (i > 1 ? 0.8 : 0), i % 2 ? C.white : C.lav, 0.2 + i * 0.06, {
              rot: i * 1.57,
              y: 0.9,
              dir: 1,
            });
          this.g(3, e.x, e.z, 7.6, C.cyan, 0.26);
          for (let i = 0; i < 26; i++) {
            const a = R() * TAU;
            this.part(e.x + Math.sin(a) * 1.6, rr(0.4, 1.4), e.z + Math.cos(a) * 1.6, {
              vx: Math.cos(a) * 11 + Math.sin(a) * 4,
              vz: -Math.sin(a) * 11 + Math.cos(a) * 4,
              c: i % 3 ? C.ice : C.lav,
              s: 4,
              s2: 1,
              life: 0.32,
              d: 3,
            });
          }
          this.shake(2.5);
          break;
        case 'spend': {
          for (let i = 0; i < 2; i++) {
            const a = 0.8 + i * 1.57 + rr(-0.2, 0.2),
              d = 1.7 + (e.r || 0);
            this.arcs.push({
              seg: [
                [
                  [e.x - Math.sin(a) * d, 1.2 - 0.7, e.z - Math.cos(a) * d],
                  [e.x + Math.sin(a) * d, 1.7, e.z + Math.cos(a) * d],
                ],
              ],
              c: i ? C.white : C.red,
              life: 0.2,
              t: 0,
              w: 4,
            });
          }
          this.flash(e.x, 1, e.z, 6, C.red, 1.2, 0.14);
          this.burst(e.x, 1, e.z, 10, { v: 8, u: 4, life: 0.3, cs: [C.red, C.white], add: 1, s: 3 });
          if (!this.al) this.stop = Math.max(this.stop, 0.045);
          this.shake(3);
          break;
        }
        case 'evis': {
          const A: Vec3 = [e.a.x, rr(0.5, 1.5), e.a.z],
            B2: Vec3 = [e.b.x, rr(0.5, 1.5), e.b.z];
          this.arcs.push(
            { seg: [[A, B2]], c: e.k % 3 ? C.lav : C.red, life: 0.26, t: 0, w: 5 },
            { seg: [[A, B2]], c: C.white, life: 0.12, t: 0, w: 2 },
          );
          this.ev.push({ x: e.b.x, z: e.b.z, rot: Math.atan2(e.b.x - e.a.x, e.b.z - e.a.z), t: 0 });
          this.flash(e.x, 1, e.z, 5, C.violet, 1, 0.1);
          this.burst(e.x, 1, e.z, 6, { v: 7, u: 3, life: 0.25, cs: [C.lav, C.white], add: 1, s: 3 });
          this.shake(1.8);
          break;
        }
        case 'evisend':
          for (let i = 0; i < 3; i++) this.g(3, e.x, e.z, 5 + i * 4, i % 2 ? C.white : C.red, 0.24 + i * 0.1);
          this.flash(e.x, 1, e.z, 11, C.red, 1.6, 0.25);
          if (!this.al) this.stop = Math.max(this.stop, 0.1);
          this.shake(6);
          break;
        case 'primed':
          this.g(3, e.x, e.z, e.r * 3 + 4, C.volt, 0.5);
          this.flash(e.x, 1, e.z, 5, C.white, 1, 0.12);
          break;
        case 'ball':
          this.g(3, e.x, e.z, 5, C.volt, 0.3);
          this.flash(e.x, 1, e.z, 9, C.cyan, 1.4, 0.25);
          this.shake(2.5);
          break;
        case 'ripe':
          this.g(3, e.x, e.z, e.r * 3 + 2.4, C.lav, 0.3);
          break;
        case 'cut':
          if (e.end) {
            this.g(4, e.x, e.z, 8.6, C.white, 0.2, { rot: e.a, y: 0.95, dir: e.dir });
            if (e.n) this.shake(2.4);
          }
          this.g(4, e.x, e.z, e.end ? 8 : 7, C.lav, 0.17, { rot: e.a, y: 1, dir: e.dir });
          if (e.n) this.shake(1.2);
          break;
        case 'slice': {
          const A: Vec3 = [e.a.x, 0.9, e.a.z],
            B: Vec3 = [e.b.x, 0.9, e.b.z];
          this.arcs.push({ seg: [[A, B]], c: C.violet, life: e.big ? 0.3 : 0.2, t: 0, w: e.big ? 5 : 3 });
          const n = Math.ceil(Math.hypot(A[0] - B[0], A[2] - B[2]) * (e.big ? 3 : 2));
          for (let i = 0; i <= n; i++) {
            const u = i / n;
            this.part(
              A[0] + (B[0] - A[0]) * u + rr(-0.2, 0.2),
              rr(0.5, 1.3),
              A[2] + (B[2] - A[2]) * u + rr(-0.2, 0.2),
              {
                vx: rr(-1.5, 1.5),
                vz: rr(-1.5, 1.5),
                vy: rr(0, 2),
                c: i % 3 ? C.lav : C.white,
                add: 1,
                s: 4,
                s2: 1,
                life: rr(0.2, 0.5),
                d: 3,
              },
            );
          }
          this.flash(e.x, 1, e.z, e.big ? 6 : 4, C.violet, 0.9, 0.16);
          if (e.n) {
            this.stop = Math.max(this.stop, e.big ? 0.05 : 0.03);
            this.shake(e.big ? 4 : 2.5);
          }
          break;
        }
        case 'deflect':
          this.part(e.x, 1, e.z, { s: 9, s2: 2, sh: 5, c: C.white, add: 1, life: 0.14 });
          this.burst(e.x, 1, e.z, 4, { v: 6, u: 3, life: 0.25, c: C.lav, add: 1, s: 2 });
          this.shake(1);
          break;
        case 'tide':
          for (let i = 0; i < 3; i++) this.g(3, e.x, e.z, 5 + i * 4, i % 2 ? C.red : C.violet, 0.3 + i * 0.14);
          this.flash(e.x, 1, e.z, 10, C.violet, 1.5, 0.4);
          this.shake(4);
          break;
        case 'overclock':
          this.g(3, e.x, e.z, 7, C.fire, 0.4);
          this.flash(e.x, 1, e.z, 8, C.fire, 1.4, 0.4);
          this.shake(3);
          this.burst(e.x, 1, e.z, 26, { v: 7, u: 6, cs: [C.hot, C.fire], add: 1, s: 3 });
          break;
        case 'swing':
          this.g(4, e.x, e.z, 7.6, C.ice, 0.24, { rot: e.a, y: 1, dir: e.dir });
          break;
        case 'punch':
          this.g(4, e.x + Math.cos(e.a) * 0.2 * e.side, e.z - Math.sin(e.a) * 0.2 * e.side, 4.7, C.gold, 0.11, {
            rot: e.a,
            y: 1,
            dir: e.side,
          });
          break;
        case 'thud':
          this.shake(1.5 + Math.min(3, e.n * 0.6));
          this.stop = Math.max(this.stop, 0.035);
          break;
        case 'slam': {
          const c = e.foe ? C.red : C.cyan;
          this.g(11, e.x, e.z, e.r * 2.4, C.dark, 1.1);
          this.g(3, e.x, e.z, e.r * 2.5, e.foe ? C.fire : C.white, 0.32);
          this.g(12, e.x, e.z, e.r * 2, c, 0.2);
          this.burst(e.x, 0.2, e.z, 14 + e.r * 4, {
            v0: 3,
            v: e.r * 3,
            u: 3,
            life: 0.6,
            c: C.dust,
            s: 5,
            s2: 2,
            sh: 1,
            a: 0.9,
            d: 4,
          });
          this.debris(e.x, 0.2, e.z, 5 + e.r, this.rockRamp(S), 0.7, 5);
          this.quake(e.x, e.z, e.big ? 8 : 4.5);
          if (!e.foe) this.stop = Math.max(this.stop, 0.05);
          this.flash(e.x, 1, e.z, e.r * 2.2, c, 0.8, 0.15);
          break;
        }
        case 'armslam':
          for (let i = 1; i < 9; i++) {
            const d = (i / 8) * e.len,
              x = e.x + Math.sin(e.rot) * d,
              z = e.z + Math.cos(e.rot) * d;
            this.burst(x, 0.2, z, 4, { v: 5, u: 3, life: 0.5, c: C.dust, s: 5, s2: 2, sh: 1, d: 4 });
          }
          this.shake(6);
          break;
        case 'throw':
        case 'recall':
        case 'catch':
          this.burst(e.x, 1, e.z, 6, { v: 4, u: 2, life: 0.25, c: C.ice, s: 2 });
          if (e.t === 'catch') this.shake(1.5);
          break;
        case 'maelstrom':
          this.shake(3);
          this.flash(e.x, 1, e.z, 11, C.cyan, 1, 0.4);
          break;
        case 'flask':
          this.g(3, e.x, e.z, 4.3, C.lime, 0.22);
          this.flash(e.x, 0.8, e.z, 4.6, C.lime, 0.7, 0.18);
          this.burst(e.x, 0.4, e.z, 9, { v: 6, u: 5, life: 0.4, cs: [C.lime, C.ice, C.white], s: 2, g: 12 });
          break;
        case 'gust': {
          for (let i = 0; i < 46; i++) {
            const a = e.a + rr(-0.7, 0.7),
              s = rr(9, 22);
            this.part(e.x + Math.sin(a) * 0.6, rr(0.3, 1.5), e.z + Math.cos(a) * 0.6, {
              vx: Math.sin(a) * s,
              vz: Math.cos(a) * s,
              c: i % 3 ? C.ice : C.lime,
              s: 3,
              s2: 1,
              life: 0.42,
              d: 2.6,
              a: 0.8,
            });
          }
          for (let i = 0; i < 3; i++)
            this.g(4, e.x, e.z, 7 + i * 4.5, C.ice, 0.26 + i * 0.07, { rot: e.a, y: 0.8, dir: i % 2 ? 1 : -1 });
          this.shake(2.5);
          break;
        }
        case 'dissolve':
        case 'reform':
          this.burst(e.x, 1, e.z, 22, { v: 5, u: 3, life: 0.6, cs: [C.lime, C.green], s: 4, s2: 1, sh: 1, d: 3 });
          this.flash(e.x, 1, e.z, 7, C.lime, 1, 0.3);
          break;
        case 'leak':
          this.flash(e.x, 1, e.z, 4, C.lime, 0.7, 0.3);
          break;
        case 'congeal': {
          const st = Math.max(1, Math.ceil(e.spots.length / 130));
          e.spots.forEach((s, i) => {
            if (i % st) return;
            this.cry.push({
              x: s[0] + rr(-0.3, 0.3),
              z: s[1] + rr(-0.3, 0.3),
              s: 0.7 + Math.min(1.2, s[2]) * 0.85 * rr(0.7, 1.15),
              rot: R() * 6.28,
              t: -Math.hypot(s[0] - p.x, s[1] - p.z) * 0.012,
              life: 2.6 + R() * 0.25,
            });
            if (i % 6 === 0) this.flash(s[0], 0.8, s[1], 4, C.lime, 0.8, 0.5);
          });
          this.shake(5);
          this.stop = 0.06;
          this.g(3, p.x, p.z, 24, C.lime, 0.5);
          break;
        }
        case 'arc':
          this.arc(e.a, e.b, C.volt);
          this.flash(e.b[0], 1, e.b[2], 3.5, C.volt, 0.8, 0.12);
          break;
        case 'beam':
          this.arcs.push({ seg: [[e.a, e.b]], c: C.gold, life: 0.14, t: 0, w: 3 });
          this.flash(e.b[0], 1, e.b[2], 3, C.gold, 0.7, 0.12);
          break;
        case 'zap':
        case 'conch': {
          const c = e.t === 'zap' ? C.volt : C.cyan;
          this.g(3, e.x, e.z, e.r * 2.2, c, 0.34);
          this.g(3, e.x, e.z, e.r * 1.4, C.white, 0.24);
          this.flash(e.x, 1, e.z, e.r * 2, c, 1, 0.2);
          if (e.t === 'zap')
            for (let i = 0; i < 7; i++) {
              const a = (i / 7) * TAU;
              this.arc([e.x, 1, e.z], [e.x + Math.sin(a) * e.r, 0.4, e.z + Math.cos(a) * e.r], C.volt, 0.2);
            }
          this.quake(e.x, e.z, 3);
          break;
        }
        case 'implode':
          for (let i = 0; i < 40; i++) {
            const a = R() * TAU,
              d = rr(0.5, 1) * e.r;
            this.part(e.x + Math.sin(a) * d, rr(0.2, 1.4), e.z + Math.cos(a) * d, {
              vx: -Math.sin(a) * d * 3.4,
              vz: -Math.cos(a) * d * 3.4,
              c: i % 2 ? C.violet : C.pink,
              add: 1,
              s: 3,
              s2: 1,
              life: 0.32,
              d: 0,
            });
          }
          this.g(3, e.x, e.z, e.r * 1.2, C.violet, 0.3);
          break;
        case 'net':
          this.g(9, e.x, e.z, e.r * 2, C.cyan, 1.2);
          break;
        case 'hurt':
          this.shake(e.big ? 7 : 3.5);
          this.burst(e.x, 1, e.z, 9, { v: 6, u: 4, life: 0.4, c: C.red, s: 3, s2: 1, g: 10 });
          if (e.big) this.stop = 0.05;
          break;
        case 'block':
          this.num(e.x, 2.2, e.z, 0, C.ice);
          this.burst(e.x, 1, e.z, 8, { v: 5, u: 3, c: C.ice, s: 2, life: 0.3 });
          break;
        case 'heal':
          this.burst(e.x, 0.6, e.z, 5, { v: 1, u: 4, life: 0.7, c: C.green, s: 5, s2: 5, sh: 6, d: 1 });
          break;
        case 'down':
          this.al = false;
          this.shake(e.who === S.me ? 8 : 3);
          this.g(3, e.x, e.z, 8, C.red, 0.5);
          this.burst(e.x, 0.8, e.z, 30, {
            v: 5,
            u: 6,
            life: 1.4,
            cs: [C.ice, C.white, C.red],
            s: 4,
            sh: 2,
            k: 0.5,
            g: -2,
            d: 2,
          });
          this.flash(e.x, 1, e.z, 9, C.red, 1.4, 0.5);
          break;
        case 'raised':
          for (let i = 0; i < 3; i++) this.g(3, e.x, e.z, 4 + i * 3, i ? C.green : C.white, 0.35 + i * 0.14);
          this.burst(e.x, 0.4, e.z, 26, { v: 3, u: 8, life: 0.8, cs: [C.green, C.white], add: 1, s: 4, sh: 6 });
          this.flash(e.x, 1, e.z, 9, C.green, 1.5, 0.5);
          break;
        case 'gone':
          this.burst(e.x, 0.5, e.z, 24, { v: 2, u: 5, life: 1.6, c: C.ice, s: 5, sh: 2, k: 0.5, g: -3 });
          break;
        case 'level':
          for (let i = 0; i < 3; i++) this.g(3, e.x, e.z, 5 + i * 3, C.gold, 0.4 + i * 0.15);
          this.burst(e.x, 0.3, e.z, 26, { v: 2.5, u: 9, life: 0.9, cs: [C.gold, C.hot], add: 1, s: 3 });
          this.flash(e.x, 1, e.z, 9, C.gold, 1.2, 0.5);
          break;
        case 'shield':
          this.g(3, e.x, e.z, 5, C.gold, 0.4);
          break;
        case 'revive':
          this.shake(8);
          this.flash(e.x, 1, e.z, 16, C.white, 2, 0.6);
          for (let i = 0; i < 4; i++) this.g(3, e.x, e.z, 6 + i * 5, C.pink, 0.4 + i * 0.15);
          break;
        case 'died':
          this.shake(9);
          this.stop = 0.3;
          this.debris(e.x, 1, e.z, 22, 'brass', 1, 7);
          this.burst(e.x, 1, e.z, 60, {
            v: 6,
            u: 7,
            life: 2,
            cs: [C.ice, C.white],
            s: 5,
            s2: 3,
            sh: 2,
            k: 0.5,
            g: -3,
            d: 2,
          });
          break;
        case 'spawn':
          this.burst(e.x, 0.1, e.z, e.boss ? 60 : 9, {
            v: e.boss ? 7 : 2.6,
            u: 3,
            life: 0.8,
            c: C.dust,
            s: 5,
            s2: 2,
            sh: 1,
            d: 3,
          });
          this.g(3, e.x, e.z, e.r * 4 + 1, e.elite ? rgb(ELITES[e.elite].color) : C.red, 0.5);
          if (e.boss) this.shake(8);
          break;
        case 'strike': {
          const z = e.z;
          if (z.shape === 'circle' && z.dmg) {
            const c = tint(z.col);
            this.g(12, z.x, z.z, z.r * 2, c, 0.18);
            this.g(3, z.x, z.z, z.r * 2.2, c, 0.25);
            this.burst(z.x, 0.3, z.z, 6 + z.r * 3, { v: z.r * 2.4, u: 4, life: 0.4, cs: [c, C.white], add: 1, s: 3 });
            if (z.col === 'volt')
              for (let i = 0; i < 6; i++) {
                const a = (i / 6) * TAU;
                this.arc([z.x, 1.2, z.z], [z.x + Math.sin(a) * z.r, 0.2, z.z + Math.cos(a) * z.r], C.volt, 0.2);
              }
            this.quake(z.x, z.z, 1.5 + z.r * 0.5);
          }
          break;
        }
        case 'burst':
          this.burst(e.x, 0.1, e.z, 22, { v0: 2, v: 6, u: 6, life: 0.8, c: C.dust, s: 6, s2: 2, sh: 1, d: 3, g: 6 });
          this.debris(e.x, 0.1, e.z, 6, this.rockRamp(S), 0.7, 4);
          this.quake(e.x, e.z, 3);
          break;
        case 'dust':
          this.part(e.x + rr(-0.3, 0.3), 0.15, e.z + rr(-0.3, 0.3), {
            vy: 1.4,
            c: C.dust,
            s: 5,
            s2: 2,
            sh: 1,
            life: 0.6,
          });
          break;
        case 'poof': {
          const c =
            e.kind === 'rivet'
              ? C.hot
              : e.kind === 'spit' || e.kind === 'lure'
                ? C.pink
                : e.kind === 'volt'
                  ? C.volt
                  : C.white;
          this.burst(e.x, 1, e.z, e.kind === 'rivet' ? 2 : 5, { v: 4, u: 3, life: 0.22, c, add: 1, s: 2, s2: 1 });
          break;
        }
        case 'freeze':
          this.burst(e.x, 1, e.z, 12, { v: 4, u: 4, life: 0.5, cs: [C.ice, C.white], s: 3, g: 10 });
          break;
        case 'rust':
          this.burst(e.x, 1, e.z, 3, { v: 2, u: 3, life: 0.5, c: C.fire, s: 2, g: 8 });
          break;
        case 'execute':
          this.g(3, e.x, e.z, 5, C.red, 0.3);
          break;
        case 'open':
          this.burst(e.x, 0.8, e.z, 20, { v: 3, u: 7, life: 0.7, cs: [C.gold, C.hot, C.cyan], add: 1, s: 3, g: 8 });
          this.flash(e.x, 1.2, e.z, 7, C.hot, 1, 0.4);
          if (e.kind === 'barrel') this.debris(e.x, 0.4, e.z, 8, 'wood', 0.8, 4);
          break;
        case 'win':
          this.burst(e.x, 0.8, e.z, 24, { v: 4, u: 7, life: 0.7, cs: [C.pink, C.white], add: 1, s: 3 });
          break;
        case 'lose':
          this.burst(e.x, 0.8, e.z, 9, { v: 1.4, u: 3, life: 0.9, c: C.ice, s: 4, sh: 2, k: 0.5, g: -2 });
          break;
        case 'altar':
          this.shake(5);
          this.flash(e.x, 1, e.z, 12, C.red, 1.4, 0.8);
          for (let i = 0; i < 3; i++) this.g(3, e.x, e.z, 6 + i * 4, C.red, 0.5 + i * 0.2);
          break;
        case 'beacon':
        case 'overcharge':
        case 'charged': {
          const c = e.t === 'charged' ? C.gold : e.t === 'beacon' ? C.cyan : C.red;
          this.shake(8);
          this.flash(e.x, 2, e.z, 24, c, 1.6, 1);
          for (let i = 0; i < 5; i++) this.g(3, e.x, e.z, 6 + i * 6, c, 0.5 + i * 0.22);
          break;
        }
        case 'phase':
          this.shake(9);
          this.stop = 0.12;
          for (let i = 0; i < 5; i++) this.g(3, e.x, e.z, 8 + i * 7, C.pink, 0.5 + i * 0.18);
          this.flash(e.x, 2, e.z, 24, C.pink, 1.6, 0.8);
          break;
        case 'drop':
          this.flash(e.x, 1, e.z, 6, TC[e.tier], 1, 0.5);
          break;
        case 'found':
          this.g(3, e.x, e.z, 4, C.cyan, 0.7);
          break;
        case 'refund':
          this.g(3, e.x, e.z, 4, C.red, 0.3);
          break;
      }
    }
    this.al = false;
    if (S.mates) this.stop = Math.min(this.stop, Math.max(stop0, 0.05));
    S.events.length = 0;
  }
  rockRamp(S: Sim) {
    return ROCK[S.biome];
  }

  // ---------- per-frame drawing ----------
  stepFx(dt: number) {
    const r = this.r;
    let k = 0;
    this.nums = 0;
    for (const p of this.p) {
      p.t += dt;
      if (p.t >= p.life) continue;
      if (p.num) this.nums++;
      const d = Math.exp(-p.d * dt);
      p.vx *= d;
      p.vz *= d;
      p.vy = p.vy * (p.d ? Math.exp(-p.d * 0.5 * dt) : 1) - p.g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < 0.06) {
        p.y = 0.06;
        p.vy *= -0.4;
      }
      const u = p.t / p.life;
      r.parts.put(
        p.x,
        p.y,
        p.z,
        Math.max(1, Math.round(p.s + (p.s2 - p.s) * u)),
        p.add,
        p.sh,
        p.k,
        p.nd,
        p.c[0],
        p.c[1],
        p.c[2],
        p.sh === 3 ? 1 : p.a * (u > 0.75 ? (1 - u) * 4 : 1),
      );
      this.p[k++] = p;
    }
    this.p.length = k;
    k = 0;
    const cb = this.B('chunk', 280);
    for (const c of this.ch) {
      c.t += dt;
      if (c.t > c.life) continue;
      c.vy -= 20 * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.z += c.vz * dt;
      c.a += c.w * dt;
      if (c.y < 0.1) {
        c.y = 0.1;
        c.vy = Math.abs(c.vy) * 0.35;
        c.vx *= 0.6;
        c.vz *= 0.6;
        c.w *= 0.5;
      }
      const u = 1 - c.t / c.life;
      cb.add(c.x, c.y, c.z, 0, { s: c.s * Math.min(1, u * 3), walk: Math.round(c.a * 3) / 3, acc: c.r, id: 0 });
      this.ch[k++] = c;
    }
    this.ch.length = k;
    k = 0;
    for (const f of this.fl) {
      f.t += dt;
      if (f.t > f.life) continue;
      r.light(f.x, f.y, f.z, f.r, f.c, f.i * (1 - f.t / f.life));
      this.fl[k++] = f;
    }
    this.fl.length = k;
    k = 0;
    for (const g of this.gfx) {
      g.t += dt;
      const u = g.t / g.life;
      if (u >= 1) continue;
      const s = g.sh === 3 ? g.s * (0.25 + 0.75 * Math.sqrt(u)) : g.s;
      let pr = g.sh === 4 ? u : g.sh === 12 || g.sh === 9 ? 1 - u : u;
      r.ground.put(g.x, g.y, g.z, g.rot, s, s, pr, g.sh, g.c[0], g.c[1], g.c[2], g.sh === 4 ? (g.dir ?? NaN) : 1);
      this.gfx[k++] = g;
    }
    this.gfx.length = k;
    k = 0;
    for (const a of this.arcs) {
      a.t += dt;
      if (a.t > a.life) continue;
      const u = 1 - a.t / a.life;
      for (const [p, q] of a.seg) {
        r.beams.put(p[0], p[1], p[2], a.w + 1, q[0], q[1], q[2], 0, a.c[0], a.c[1], a.c[2], u > 0.4 ? 1 : 0.6);
        if (u > 0.35) r.beams.put(p[0], p[1], p[2], 1, q[0], q[1], q[2], 0, 1, 1, 1, 1);
      }
      this.arcs[k++] = a;
    }
    this.arcs.length = k;
    k = 0;
    const cy = this.B('crystal', 200);
    for (const c of this.cry) {
      c.t += dt;
      if (c.t > c.life) {
        this.burst(c.x, 0.5, c.z, 5, { v: 4, u: 4, life: 0.45, cs: [C.lime, C.ice, C.white], s: 3, s2: 1, g: 10 });
        continue;
      }
      if (c.t > 0) {
        const g = Math.min(1, c.t / 0.16);
        cy.add(c.x, 0, c.z, c.rot, {
          s: c.s * (g < 1 ? g * 1.15 : 1),
          id: 1,
          flash: c.t < 0.06 || c.life - c.t < 0.05 ? 1 : 0,
        });
      }
      this.cry[k++] = c;
    }
    this.cry.length = k;
    if (this.cry.length)
      for (let i = 0; i < this.cry.length; i += 9) r.light(this.cry[i].x, 0.8, this.cry[i].z, 3.2, C.lime, 0.5);
  }
  setting(S: Sim, dt: number) {
    // props, their lights, drifting snow
    const r = this.r,
      cx = r.cam.x,
      cz = r.cam.z,
      hw = r.aw / PPU / 2 + 3.5,
      hh = r.ah / PPU / (2 * Math.max(0.3, -r.L.uF.value.y)) + 4;
    this.landmark(S, dt);
    this.areas(S);
    for (const p of this.props)
      if (!p.big && Math.abs(p.x - cx) < hw && p.z > cz - hh && p.z < cz + hh + 3) {
        this.pb[p.k].add(p.x, p.y, p.z, p.rot, { s: p.s, seed: p.seed, id: 1 });
      }
    for (const l of this.plights) r.light(l.x, l.y, l.z, l.r, l.c, l.i * (0.9 + 0.1 * Math.sin(this.t * 3 + l.x)));
    const W = r.aw / PPU + 4,
      Hh = r.ah / PPU / 0.82 + 6,
      n = Math.round(30 + 90 * r.look.snow);
    for (let i = 0; i < n; i++) {
      const a = (i * 0.754877) % 1,
        b = (i * 0.56984) % 1,
        y = 5 - ((this.t * (0.25 + a * 0.4) + b * 7) % 5.2);
      const x = ((((a * W * 7 + this.t * 0.3 + Math.sin(this.t * 0.7 + i) * 0.3 - cx) % W) + W) % W) - W / 2 + cx,
        z = ((((b * Hh * 5 - cz) % Hh) + Hh) % Hh) - Hh / 2 + cz;
      r.parts.put(x, y, z, i % 7 === 0 ? 2 : 1, 0, 0, 0, 0, 0.62, 0.74, 0.8, 0.28 + a * 0.4);
    }
    if (['vents', 'shelf', 'kelp', 'ruins'].includes(S.biome))
      if (R() < dt * 9) {
        const p = this.props[(R() * this.props.length) | 0];
        if (p && Math.abs(p.x - cx) < 16 && Math.abs(p.z - cz) < 12)
          this.part(p.x, 0.8, p.z, {
            vy: 2.4,
            vx: rr(-0.3, 0.3),
            g: -0.6,
            d: 0.4,
            c: C.ice,
            s: 3 + ((R() * 3) | 0),
            s2: 5,
            sh: 2,
            k: 0.55,
            life: 1.6,
            a: 0.75,
          });
      }
  }
  // The stage's giant: always drawn, and alive in its own way.
  landmark(S: Sim, dt: number) {
    const r = this.r,
      L = S.map.lm;
    if (!L) return;
    const p = S.p,
      near = Math.hypot(p.x - L.x, p.z - L.z);
    if (L.k === 'lm_eye') {
      // sleeps until someone comes close, then watches them
      const want = near < 15 ? 1 : 0;
      this.eye = this.eye + (want - this.eye) * (1 - Math.exp(-(want ? 2.2 : 1.1) * dt));
      const t = this.t % 5.3,
        blink = t < 0.16 ? 1 - Math.sin((t / 0.16) * Math.PI) : 1;
      const a = Math.atan2(p.x - L.x, p.z - L.z - 2),
        k = Math.min(1, near / 7);
      this.lookX = this.lookX + (Math.sin(a) * k * 0.55 - this.lookX) * (1 - Math.exp(-5 * dt));
      this.lookY = this.lookY + ((Math.cos(a) * k > 0 ? -0.3 : 0.28) * k - this.lookY) * (1 - Math.exp(-5 * dt));
      this.lid = this.eye * blink;
      if (this.lid > 0.3) r.light(L.x, 2.4 * L.s, L.z + 4.4 * L.s, 8 * L.s, C.pink, 1.1 * this.lid);
    }
    if (L.k === 'lm_vent') {
      const t = this.t % 11,
        on = t < 3.2 ? Math.sin((t / 3.2) * Math.PI) : 0;
      if (near < 26) {
        for (let i = dt * (14 + on * 120); i > 0; i--)
          if (R() < i) {
            const hot = R() < 0.3 + on * 0.4;
            this.part(L.x + rr(-0.6, 0.6), 6.2, L.z + rr(-0.5, 0.5), {
              vy: rr(2, 4) + on * 6,
              vx: rr(-0.8, 0.8) * (1 + on * 2.4),
              vz: rr(-0.6, 0.6) * (1 + on * 2),
              g: hot ? 3.5 * on : -0.6,
              d: 0.4,
              c: hot ? C.fire : C.smoke,
              s: 3 + ((R() * (hot ? 3 : 6)) | 0),
              s2: hot ? 1 : 10,
              sh: hot ? 0 : 2,
              k: 0.55,
              life: rr(1, 2.2),
              a: hot ? 1 : 0.55,
            });
          }
      }
      if (on) r.light(L.x, 6, L.z + 2, 13, C.fire, 1.5 * on);
    }
    for (const q of this.props)
      if (q.big) {
        const iris = q.k === 'lm_iris';
        if (iris && this.lid < 0.45) continue;
        this.pb[q.k].add(
          q.x + (iris ? this.lookX * q.s : 0),
          q.y + (iris ? this.lookY * 0.64 * q.s : 0),
          q.z - (iris ? this.lookY * 0.77 * q.s : 0),
          0,
          { s: q.s, id: 1, pa: q.k === 'lm_lids' ? this.lid : 0 },
        );
      }
  }
  // Currents you can see, and the pool in a warm spring.
  areas(S: Sim) {
    const r = this.r,
      M = S.map,
      cx = r.cam.x,
      cz = r.cam.z;
    if (S.arena) return;
    const D = this._d;
    for (const c of M.currents || []) {
      const mx = (c.a.x + c.b.x) / 2,
        mz = (c.a.z + c.b.z) / 2;
      if (Math.hypot(mx - cx, mz - cz) > c.l / 2 + 24) continue;
      const n = Math.round(c.l * c.w * 0.5),
        t = S.stageTime;
      for (let i = 0; i < n; i++) {
        const sp = 7 + (i % 5) * 1.3,
          side = (((i * 0.618) % 1) - 0.5) * 2 * (c.w - 0.3),
          dir = t % 90 < 45 ? 1 : -1,
          u = (((i * 1.93 + dir * t * sp) % c.l) + c.l) % c.l,
          x = c.a.x + c.X * u + c.Z * side,
          z = c.a.z + c.Z * u - c.X * side;
        if (Math.abs(x - cx) > 22 || Math.abs(z - cz) > 17) continue;
        const k = M.currentAt(x, z, t, D);
        if (k < 0.1 || M.blocked(x, z)) continue;
        const y = 0.15 + (i % 4) * 0.35,
          l = 0.5 + k * 0.9;
        r.beams.put(x - D.x * l * 1.5, y, z - D.z * l * 1.5, i % 3 ? 1 : 2, x, y, z, 0, 0.72, 0.97, 1, 0.4 + 0.5 * k);
      }
    }
    for (const s of M.sites || []) {
      if (Math.abs(s.x - cx) > 22 || Math.abs(s.z - cz) > 18) continue;
      if (s.kind === 'spring') {
        const q = 6 + Math.sin(this.t * 2) * 0.15;
        r.ground.put(s.x, 0.07, s.z, 0, q, q, 0, 10, 1, 0.75, 0.35, 0.9);
        r.ground.put(s.x, 0.06, s.z, this.t * 0.3, 4.4, 4.4, 0, 4, 1, 0.6, 0.25, 0.35);
        r.light(s.x, 1.2, s.z, 9, C.fire, 1.1);
        if (R() < 0.5) {
          const a = R() * TAU,
            d = R() * 2.6;
          this.part(s.x + Math.sin(a) * d, 0.1, s.z + Math.cos(a) * d, {
            vy: rr(1.5, 3),
            g: -0.5,
            d: 0.3,
            c: R() < 0.4 ? C.gold : C.ice,
            s: 3,
            s2: 5,
            sh: 2,
            k: 0.5,
            life: rr(0.8, 1.6),
            a: 0.7,
          });
        }
      } else if (s.kind === 'market' && !s.shut) r.light(s.x, 2.4, s.z, 8, C.gold, 0.8);
      else if (s.kind === 'garden') r.light(s.x, 1.8, s.z, 8, C.pink, 0.7);
      else if (s.kind === 'nest') r.light(s.x, 1.8, s.z, 8, C.red, 0.8);
      else if (s.kind === 'vault') r.light(s.x, 2, s.z, 8, C.green, 0.8);
    }
    if (M.door && S.quakeT < 12 && S.quakeT > 0 && R() < 0.35)
      this.part(M.door.x + rr(-3, 3), 2.2, M.door.z + rr(-3, 3), {
        vy: rr(0, 2),
        c: C.smoke,
        s: 6,
        s2: 12,
        k: 0.5,
        life: 1,
        a: 0.7,
      });
  }
  gasBits(S: Sim, dt: number) {
    const g = S.gas;
    if (!g.b) return;
    for (let i = 0; i < 20; i++) {
      const x = g.b[0] + R() * (g.b[1] - g.b[0]),
        z = g.b[2] + R() * (g.b[3] - g.b[2]),
        wx = x / 2 - H,
        wz = z / 2 - H;
      if (Math.abs(wx - this.r.cam.x) > 17) continue;
      const a = g.at(0, wx, wz),
        b = g.at(1, wx, wz);
      if (a + b > 0.22 && R() < 0.26)
        this.part(wx, 0.3, wz, {
          vy: rr(1.2, 2.6),
          vx: rr(-0.4, 0.4),
          g: -0.5,
          d: 0.3,
          c: b > a ? C.pink : C.lime,
          s: 2 + ((R() * 3) | 0),
          s2: 4,
          sh: R() < 0.6 ? 2 : 0,
          k: 0.5,
          life: rr(0.6, 1.2),
          a: 0.9,
        });
    }
  }

  // Everyone on the team, then markers: a colored ring and health bar for mates, a rescue ring for anyone down.
  crew(S: Sim, dt: number) {
    const r = this.r;
    for (const p of S.team) {
      const me = p === S.me,
        c = rgb(p.c.look[0]);
      if (p.down) {
        const u = p.rev,
          bl = Math.floor(this.t * 4) % 2;
        this.B(p.cls, 40).add(p.x, 0, p.z, q32(p.rot), {
          s: 1,
          id: me ? 4 : 2,
          rise: 0.44,
          hide: p.cls === 'anchor' ? 1 : 0,
          acc: RI.steel,
        });
        r.ground.put(p.x, 0.08, p.z, 0, 4.6, 4.6, 0, 10, 1, bl ? 0.24 : 0.5, 0.32, 1);
        if (u > 0) r.ground.put(p.x, 0.09, p.z, 0, 4.5, 4.5, u, 0, 0.42, 0.95, 0.55, 0.9);
        r.beams.put(p.x, 0.4, p.z, 3, p.x, 5, p.z, 0, 1, 0.25, 0.35, 0.35 + 0.2 * bl);
        r.light(p.x, 1, p.z, 6, u > 0 ? C.green : C.red, 0.8);
        for (let i = 0; i < 2; i++)
          r.parts.put(
            p.x,
            2.7 + Math.sin(this.t * 4) * 0.1,
            p.z,
            i ? 9 : 11,
            0,
            6,
            0,
            1,
            ...(i ? (u > 0 ? C.green : bl ? C.white : C.red) : C.dark),
            1,
          );
        if (R() < 0.1) this.part(p.x + rr(-0.3, 0.3), 1, p.z, { vy: 2, c: C.ice, s: 4, sh: 2, k: 0.5, life: 1, g: -1 });
        continue;
      }
      if (p.dead) continue;
      S.as(p, () => this.actor(S, dt));
      if (me) continue;
      if (Math.abs(p.x - r.cam.x) > 20 || Math.abs(p.z - r.cam.z) > 16) continue;
      r.ground.put(p.x, 0.07, p.z, 0, 1.9, 1.9, 0, 10, c[0], c[1], c[2], 0.85);
      r.light(p.x, 1.6, p.z, 5.5, [0.8, 0.9, 0.85], 0.45);
      const h = p.cls === 'anchor' ? 2.8 : 2.55,
        w = 0.6,
        f = clamp(p.hp / p.maxHp, 0, 1);
      if (!(p.mist > 0)) {
        r.beams.put(p.x - w - 0.06, h, p.z, 4, p.x + w + 0.06, h, p.z, 0, 0.03, 0.05, 0.1, 1);
        r.beams.put(p.x - w, h, p.z, 2, p.x - w + 2 * w * f, h, p.z, 0, ...(f < 0.35 ? C.red : C.green), 1);
      }
    }
  }
  actor(S: Sim, dt: number) {
    const p = S.p,
      r = this.r;
    if (p.dead) return;
    const o: CopyOpts = {
      s: 1,
      id: p === S.me ? 4 : 2, // 4 marks you, so your silhouette stands out
      walk: p.walk * 1.35,
      mv: clamp(p.moving / 5, 0, 1),
      flash: p.flash > 0.08 ? 1 : 0,
      acc: RI.steel,
    };
    let y = 0;
    if (p.mist > 0) {
      return;
    }
    if (p.veil > 0) {
      o.ramp = Math.floor(this.t * 12) % 3 ? RI.ice : RI.cyan;
      if (Math.floor(this.t * 30) % 2) return;
      if (R() < 0.5)
        this.part(p.x + rr(-0.4, 0.4), rr(0.2, 1.6), p.z + rr(-0.4, 0.4), {
          vy: 1,
          c: C.cyan,
          s: 5,
          s2: 2,
          sh: 2,
          k: 0.5,
          life: 0.5,
        });
    } else if (p.inv > 0.4 && Math.floor(this.t * 16) % 2 && !p.dash) return;
    if (p.cull) return;
    if (p.storm > 0) y = 0.55 + 0.1 * Math.sin(this.t * 5);
    if (p.cls === 'anchor') {
      o.hide = p.weapon ? 1 : 0;
      const st = Math.max(0, p.swingT);
      if (p.weapon) o.pa = p.pose[0];
      else if (p.queued || st > 0) {
        const c = (p.combo + 2) % 3;
        if (c < 2) {
          const u = 1 - st / 0.44,
            w = u < 0.32 ? -u / 0.32 : -1 + 2 * Math.min(1, (u - 0.32) / 0.3);
          o.pa = (c === 0 ? 1 : -1) * w * -1.05 * (u > 0.75 ? (1 - u) * 4 : 1);
        } else {
          const u = 1 - st / 0.7;
          o.pa = u < 0.4 ? (u / 0.4) * 4.19 : 0;
          y = u < 0.4 ? Math.sin((u / 0.4) * Math.PI) * 1.3 : 0;
        }
      }
      if (p.pool) o.pa = (this.t * 9) % 4.19;
    } else if (p.cls === 'marlin') {
      const u = 1 - Math.max(0, p.swingT) / 0.27;
      o.pa =
        p.parry > 0
          ? 0.5
          : p.dash
            ? -0.2
            : p.swingT > 0
              ? (p.swingDir || 1) * (0.95 - 1.9 * Math.min(1, u * 2)) * (u > 0.6 ? (1 - u) * 2.5 : 1)
              : -0.12;
      this.ghosts(p, o, dt);
      if (p.evis) {
        r.light(p.x, 1.5, p.z, 9, C.violet, 0.7);
        return;
      }
    } else {
      o.pa = p.gaff ? 0.8 + 0.05 * Math.sin(this.t * 40) : p.pose[0];
      o.pb = p.pose[1] * (p.cls === 'mako' ? 1.5 : 1);
    }
    if (p.dash && p.cls !== 'marlin') {
      this.part(p.x, 0.9, p.z, { c: C.cyan, s: 9, s2: 3, sh: 1, life: 0.22, a: 0.5 });
    }
    this.gear(S, p, dt);
    this.B(p.cls, 40).add(p.x, y, p.z, q32(p.cls === 'marlin' && p.parry > 0 ? this.t * 30 : p.rot), o);
    if (p.over > 0) {
      r.light(p.x, 1, p.z, 5, C.fire, 0.7);
      if (R() < 0.5)
        this.part(p.x + rr(-0.3, 0.3), 1, p.z + rr(-0.3, 0.3), { vy: 3, c: C.fire, add: 1, s: 3, life: 0.4 });
    }
    if (p.shield > 0) r.ground.put(p.x, 0.9, p.z, 0, 2.6, 2.6, 0, 10, 1, 0.85, 0.35, 1);
    if (S.n('lure')) {
      const x = p.x + Math.sin(p.lureA) * 1.6,
        z = p.z + Math.cos(p.lureA) * 1.6;
      this.B('it_lure', 24).add(x, 1.7, z, p.lureA, { s: 0.9, id: 2 });
      r.light(x, 1.7, z, 4, C.gold, 0.7);
    }
    if (S.n('segment') && p.coil >= 1 && R() < 0.25)
      this.arc(
        [p.x + rr(-0.6, 0.6), rr(0.2, 1.8), p.z + rr(-0.6, 0.6)],
        [p.x + rr(-0.6, 0.6), rr(0.2, 1.8), p.z + rr(-0.6, 0.6)],
        C.volt,
        0.08,
        1,
      );
    const w = p.weapon;
    if (w) {
      this.B('weapon', 8).add(
        w.x,
        w.state === 'out' ? 0.35 : w.y,
        w.z,
        w.state === 'out' ? w.r0 || 0 : (w.r0 = (this.t * 18) % TAU),
        { id: 2 },
      );
      const n = 12;
      for (let i = 0; i < n; i++) {
        const a = i / n,
          b = (i + 0.55) / n,
          sag = (v: number) => 0.9 - Math.sin(v * Math.PI) * 0.7;
        r.beams.put(
          p.x + (w.x - p.x) * a,
          sag(a),
          p.z + (w.z - p.z) * a,
          2,
          p.x + (w.x - p.x) * b,
          sag(b),
          p.z + (w.z - p.z) * b,
          0,
          0.72,
          0.78,
          0.86,
          1,
        );
      }
    }
    if (p.pool) {
      r.ground.put(p.pool.x, 0.12, p.pool.z, 0, 15, 15, Math.min(1, p.pool.t * 4), 8, 0.25, 0.8, 0.85, 1);
      r.light(p.pool.x, 1, p.pool.z, 9, C.cyan, 0.7);
      if (R() < 0.8) {
        const a = R() * TAU,
          d = rr(3, 7);
        this.part(p.pool.x + Math.sin(a) * d, 0.3, p.pool.z + Math.cos(a) * d, {
          vx: -Math.sin(a) * d * 1.3 - Math.cos(a) * 5,
          vz: -Math.cos(a) * d * 1.3 + Math.sin(a) * 5,
          d: 1,
          c: C.ice,
          s: 3,
          s2: 1,
          life: 0.6,
        });
      }
    }
  }
  // What a diver has running: mines, wires, stances, crabs, hooks.
  gear(S: Sim, p: Player, dt: number) {
    const r = this.r;
    if (p.mag) {
      const m = p.mag,
        u = Math.min(1, m.t / m.T),
        x = m.x0 + (m.x - m.x0) * u,
        z = m.z0 + (m.z - m.z0) * u,
        y = 0.5 + Math.sin(u * Math.PI) * 2;
      this.B('shot', 420).add(x, y, z, 0, {
        s: 1.3,
        acc: m.on && Math.floor(this.t * 14) % 2 ? RI.white : RI.red,
        id: 2,
      });
      r.light(x, 1, z, 8, C.red, 0.9);
      if (m.on) {
        const k = (m.t - m.T) / 0.8;
        r.ground.put(m.x, 0.08, m.z, 0, 8.8, 8.8, 0, 10, 1, 0.3, 0.3, 0.8);
        r.ground.put(m.x, 0.09, m.z, 0, 12 * (1 - k) + 1, 12 * (1 - k) + 1, 0, 10, 1, 0.7, 0.3, 0.9);
      }
    }
    if (p.gey) {
      const g = p.gey,
        k = 1 - g.t / 0.6;
      r.ground.put(g.x, 0.08, g.z, 0, 6.4, 6.4, 0, 10, 0.72, 0.94, 0.3, 1);
      r.ground.put(g.x, 0.09, g.z, 0, 6.4 * k, 6.4 * k, 0, 10, 1, 1, 0.7, 1);
      r.light(g.x, 0.6, g.z, 7, C.lime, 0.4 + k);
      if (R() < 0.7)
        this.part(g.x + rr(-1.4, 1.4), 0.1, g.z + rr(-1.4, 1.4), {
          vy: rr(2, 5),
          c: C.lime,
          s: 4,
          s2: 6,
          sh: 2,
          k: 0.5,
          life: 0.4,
          a: 0.8,
        });
    }
    if (p.wire) {
      const w = p.wire,
        f = w.t < 1 && Math.floor(this.t * 12) % 2;
      for (const q of [w.a, w.b]) {
        r.beams.put(q.x, 0, q.z, 4, q.x, 1.2, q.z, 0, 0.35, 0.4, 0.5, 1);
        r.light(q.x, 1.2, q.z, 5, C.volt, 0.8);
        r.parts.put(q.x, 1.3, q.z, 5, 0, 1, 0, 1, ...C.volt, 1);
      }
      if (!f) {
        r.beams.put(w.a.x, 0.7, w.a.z, 2, w.b.x, 0.7, w.b.z, 0, ...C.cyan, 0.8);
        if (R() < 0.6) this.arc([w.a.x, 0.7, w.a.z], [w.b.x, 0.7, w.b.z], R() < 0.5 ? C.white : C.volt, 0.07, 2);
      }
    }
    if (p.cross && p.cross.t > 0) {
      const c = p.cross;
      c.t -= dt;
      for (let i = 0; i < 3; i++)
        this.part(c.x + rr(-0.6, 0.6), rr(0.6, 1.2), c.z + rr(-0.6, 0.6), {
          c: i ? C.violet : C.white,
          add: 1,
          s: 6,
          s2: 1,
          sh: 1,
          life: 0.2,
        });
      r.ground.put(c.x, 0.1, c.z, this.t * 16, 2.6, 2.6, 0, 10, ...C.lav, 1);
      r.light(c.x, 1, c.z, 5, C.violet, 1);
    }
    if (p.brace > 0) {
      r.ground.put(p.x, 0.9, p.z, 0, 3.4, 3.4, 0, 10, 0.65, 0.92, 1, 1);
      r.ground.put(
        p.x,
        0.08,
        p.z,
        0,
        9.2,
        9.2,
        0,
        10,
        1,
        0.35,
        0.3,
        0.35 + 0.5 * Math.min(1, ((p.soak || 0) / p.maxHp) * 2.5),
      );
      r.light(p.x, 1.4, p.z, 5, C.ice, 0.8);
    }
    if (p.heave > 0 && R() < 0.6)
      this.part(p.x + rr(-0.4, 0.4), rr(0.2, 1.4), p.z + rr(-0.4, 0.4), {
        vy: 1.5,
        c: C.fire,
        add: 1,
        s: 5,
        s2: 1,
        life: 0.3,
      });
    if (p.steam > 0)
      this.part(p.x + rr(-0.3, 0.3), rr(0.3, 1), p.z + rr(-0.3, 0.3), {
        c: C.white,
        s: 5,
        s2: 10,
        sh: 2,
        k: 0.55,
        life: 0.45,
        a: 0.5,
      });
    if (p.frenzy > 0)
      for (const c of p.crabs || [])
        if (R() < 0.3) this.part(c.x, 0.5, c.z, { vy: 1.6, c: C.red, add: 1, s: 4, s2: 1, life: 0.3 });
    if (p.huddle > 0) r.ground.put(p.x, 0.08, p.z, 0, 3.6, 3.6, 0, 10, ...C.cyan, 0.8);
    if (p.cls === 'volt') {
      if (R() < 0.1)
        this.arc(
          [p.x + rr(-0.5, 0.5), rr(0.3, 1.7), p.z + rr(-0.5, 0.5)],
          [p.x + rr(-0.6, 0.6), rr(0.3, 1.7), p.z + rr(-0.6, 0.6)],
          C.volt,
          0.07,
          1,
        );
      if (p.dash) {
        this.part(p.x, 1, p.z, { c: C.volt, add: 1, s: 12, s2: 2, sh: 1, life: 0.25 });
      }
      if (p.surge > 0 && R() < 0.5)
        this.arc(
          [p.x + rr(-0.7, 0.7), rr(0.3, 1.8), p.z + rr(-0.7, 0.7)],
          [p.x + rr(-0.7, 0.7), rr(0.3, 1.8), p.z + rr(-0.7, 0.7)],
          C.cyan,
          0.08,
          2,
        );
      for (const b of p.balls || []) {
        const k = Math.min(1, b.t * 5) * (1 + 0.08 * Math.sin(this.t * 31));
        this.B('shot', 420).add(b.x, 1.1, b.z, 0, { s: 1.5 * k, acc: RI.cyan, id: 2 });
        r.light(b.x, 1.2, b.z, 11, C.volt, 1.1);
        r.ground.put(b.x, 0.06, b.z, 0, 7.8, 7.8, 0, 10, 1, 0.9, 0.35, 0.5);
        if (p === S.me && p.ch[2] > 0) r.ground.put(b.x, 0.1, b.z, 0, 10, 10, 0, 10, 1, 1, 1, 1);
        for (let i = 0; i < 2; i++) {
          const a = R() * TAU,
            d = rr(1, 2.4);
          this.arc(
            [b.x, 1.1, b.z],
            [b.x + Math.sin(a) * d, rr(0.1, 1.8), b.z + Math.cos(a) * d],
            i ? C.white : C.volt,
            0.07,
            2,
          );
        }
      }
      if (p.storm > 0) {
        r.light(p.x, 3, p.z, 14, C.volt, 0.5 + 0.3 * Math.sin(this.t * 23));
        r.ground.put(p.x, 0.06, p.z, 0, p.stR * 2, p.stR * 2, 0, 10, 1, 0.9, 0.35, 0.9);
        for (let i = 0; i < 6; i++) {
          const a = R() * TAU,
            d = Math.sqrt(R()) * p.stR;
          this.part(p.x + Math.sin(a) * d, rr(5, 6.5), p.z + Math.cos(a) * d, {
            c: C.smoke,
            s: 14,
            s2: 8,
            sh: 1,
            life: 0.5,
            a: 0.3,
            g: 0,
          });
        }
      }
    } else if (p.cls === 'mako') {
      const h = p.hook;
      if (h) {
        const a = Math.atan2(h.x - p.x, h.z - p.z),
          n = 10;
        for (let i = 0; i < n; i++) {
          const u = i / n,
            v = (i + 0.6) / n;
          r.beams.put(
            p.x + (h.x - p.x) * u,
            1,
            p.z + (h.z - p.z) * u,
            3,
            p.x + (h.x - p.x) * v,
            1,
            p.z + (h.z - p.z) * v,
            0,
            0.85,
            0.8,
            0.68,
            1,
          );
        }
        this.B('gaffhook', 8).add(h.x, 1, h.z, a, { s: 1.1, id: 2 });
        r.light(h.x, 1, h.z, 5, C.white, 0.8);
      }
      if (p.gaff && p.gaff.t > 0.22) {
        const u = Math.min(1, (p.gaff.t - 0.22) / 0.7),
          L = 5 + 7.5 * u,
          X = Math.sin(p.aim),
          Z = Math.cos(p.aim),
          c = u >= 1 ? C.gold : C.red;
        if (p === S.me) {
          r.beams.put(p.x + X, 0.1, p.z + Z, 2, p.x + X * L, 0.1, p.z + Z * L, 0, c[0], c[1], c[2], 0.8);
          r.ground.put(p.x + X * L, 0.1, p.z + Z * L, 0, 1.6, 1.6, 0, 10, c[0], c[1], c[2], 1);
        }
        r.light(p.x + X, 1.3, p.z + Z, 3 + 3 * u, c, 0.9);
      }
      const g = p.echo;
      if (g) {
        if (Math.floor(this.t * 24) % 2)
          this.B('mako', 40).add(g.x, 0, g.z, q32(g.a), { s: 1, id: 2, ramp: RI.cyan, flash: 0.2 });
        r.light(g.x, 1, g.z, 5, C.cyan, 0.9);
        if (g.t > 0) r.ground.put(g.x, 0.07, g.z, 0, 2.6, 2.6, 0, 10, ...C.cyan, 0.9);
        else this.part(g.x, 1, g.z, { c: C.cyan, s: 12, s2: 3, sh: 1, life: 0.3, a: 0.6 });
      }
    } else if (p.cls === 'brood') {
      for (const c of p.crabs || []) {
        const g = Math.min(1, c.age * 4);
        if (Math.abs(c.x - r.cam.x) > 19 || Math.abs(c.z - r.cam.z) > 16) continue;
        this.B('crabling', 40).add(c.x, c.y, c.z, q16(c.rot), {
          s: (c.big ? 1.25 : 0.8) * g,
          id: 2,
          walk: c.walk,
          mv: Math.min(1, Math.hypot(c.vx, c.vz) / 3),
          pa: c.bite,
        });
      }
      if (p.focus && !p.focus.dead && p === S.me)
        r.ground.put(
          p.focus.x,
          0.08,
          p.focus.z,
          0,
          p.focus.r * 3 + 1,
          p.focus.r * 3 + 1,
          0,
          10,
          C.pink[0],
          C.pink[1],
          C.pink[2],
          0.9,
        );
    }
  }
  // After-images, parry guard and the Red tide glow.
  ghosts(p: Player, o: CopyOpts, dt: number) {
    const r = this.r,
      G = p.gh || (p.gh = []);
    if (this.ev.length) {
      for (const g of this.ev) {
        g.t += dt;
        if (g.t < 0.16)
          this.B(p.cls, 40).add(g.x, 0, g.z, q32(g.rot), {
            s: 1,
            id: 2,
            pa: 0.3,
            ramp: g.t < 0.05 ? RI.white : RI.violet,
            flash: g.t < 0.05 ? 1 : 0.3,
          });
      }
      this.ev = this.ev.filter(g => g.t < 0.16);
    }
    for (const g of G) g.t += dt;
    while (G.length && G[0].t > 0.24) G.shift();
    const l = G[G.length - 1];
    if (
      (p.dash || (p.links > 0 && p.moving > 3)) &&
      (!l || Math.hypot(l.x - p.x, l.z - p.z) > (p.dash ? 0.75 : 0.9)) &&
      G.length < 12
    ) {
      if (p.dash && l && Math.hypot(l.x - p.x, l.z - p.z) < 6) {
        const n = Math.min(3, Math.floor(Math.hypot(l.x - p.x, l.z - p.z) / 0.9));
        for (let i = 1; i < n; i++)
          G.push({ x: l.x + ((p.x - l.x) * i) / n, z: l.z + ((p.z - l.z) * i) / n, rot: p.rot, pa: o.pa, t: 0 });
      }
      G.push({ x: p.x, z: p.z, rot: p.rot, pa: o.pa, t: 0 });
    }
    G.forEach((g, i) => {
      if (Math.floor(g.t * 60 + i) % 2 && g.t > 0.1) return;
      this.B(p.cls, 40).add(g.x, 0, g.z, q32(g.rot), {
        s: 1 - g.t * 0.9,
        id: 0,
        pa: g.pa,
        ramp: g.t < 0.08 ? RI.ice : p.links > 0 ? RI.crimson : RI.violet,
        flash: 0.5,
      });
    });
    if (p.parry > 0) {
      r.ground.put(p.x, 0.9, p.z, 0, 3.8, 3.8, 0, 10, 0.8, 0.72, 1, 1);
      r.ground.put(p.x, 0.5, p.z, this.t * 14, 3.4, 3.4, 0.55, 4, 0.8, 0.72, 1, 1);
      r.light(p.x, 1, p.z, 4.5, C.violet, 0.9);
    }
  }
  // Mako's cue: Cull is ready and an enemy it would kill is in reach. Once for each, and again after Cull is spent.
  // Kept out of the simulation, which has to play the same with or without it.
  preyCue(S: Sim) {
    const m = S.me;
    if (m.cls !== 'mako' || m.dead) return;
    if (!(m.ch[3] > 0) || m.cull) {
      this.cued = new WeakSet();
      return;
    }
    for (const e of S.enemies) {
      if (e.dead || e.hidden || e.spawnT > 0 || this.cued.has(e) || !prey(e)) continue;
      if (Math.hypot(e.x - m.x, e.z - m.z) > CULL_REACH) continue;
      this.cued.add(e);
      this.sfx({ t: 'prey', x: e.x, z: e.z });
    }
  }
  foes(S: Sim, dt: number) {
    if (S.me.cls === 'mako')
      for (const g of S.spoils) {
        const u = (g.t - S.time) / 2;
        if (u <= 0) continue;
        const w = 0.7;
        for (const [q, c] of [
          [6, C.dark],
          [3, Math.floor(this.t * 10) % 2 ? C.white : C.gold],
        ] as [number, RGB][]) {
          this.r.beams.put(g.x - w, 0.3, g.z - w, q, g.x + w, 0.3, g.z + w, 0, ...c, 1);
          this.r.beams.put(g.x + w, 0.3, g.z - w, q, g.x - w, 0.3, g.z + w, 0, ...c, 1);
        }
        this.r.ground.put(g.x, 0.09, g.z, 0, 2 + 3 * u, 2 + 3 * u, 0, 10, ...C.gold, 1);
      }
    const r = this.r,
      p = S.p;
    for (const e of S.enemies) {
      if (e.dead) continue;
      if (Math.abs(e.x - r.cam.x) > r.aw / PPU / 2 + 5 || Math.abs(e.z - r.cam.z) > r.ah / PPU / 1.6 + 8) continue;
      if (e.hidden) {
        if (e.type === 'lurker')
          this.B('mound', 8).add(e.x, 0, e.z, 0, {
            s: 1 + 0.12 * Math.sin(this.t * 20),
            acc: RI[this.rockRamp(S)],
            ramp: RI[this.rockRamp(S)],
            id: 3,
          });
        continue;
      }
      const own = e.owner || e,
        el = own.elite && ELR[own.elite],
        fz = own.frozen > 0;
      let s = e.scale || 1;
      if (e.type === 'puffer') s *= 1 + 0.5 * e.pose[0];
      if (e.type === 'jelly') s *= 1 + 0.12 * Math.sin(this.t * 4 + e.seed * 9) + 0.2 * e.pose[0];
      if (e.type === 'coilseg' && e.tail) s *= 0.8;
      if (own.stun > 0) s *= 1 + 0.05 * Math.sin(this.t * 40);
      const y =
        (e.y || 0) + (e.def.fly && !e.part && e.type !== 'coil' ? Math.sin(this.t * 2.4 + e.seed * 9) * 0.12 : 0);
      const o = {
        s,
        id: e.boss || e.part ? (el ? el[1] : 15) : el ? el[1] : 3,
        acc: RI[el ? el[0] : EN_RAMP[e.type]],
        ramp: fz ? RI.ice : -1,
        walk: e.walk,
        mv: clamp(e.speed / 3, 0, 1),
        seed: e.seed,
        pa: e.pose[0],
        pb: e.pose[1],
        flash:
          own.flash > 0 && (e === own || e.flash > 0)
            ? e.boss || e.part
              ? Math.floor(this.t * 22) % 2
                ? 0.5
                : 0
              : 1
            : e.type === 'puffer' && e.state === 'swell' && Math.floor(e.st * 14) % 2
              ? 1
              : 0,
        rise: (Math.max(0, e.spawnT) / 0.9) * (e.boss ? 1.4 : 1),
      };
      this.B(e.type, e.type === 'coilseg' ? 80 : 44).add(e.x, y, e.z, q16(e.rot), o);
      if (S.me.cls === 'mako' && prey(e) && e.spawnT <= 0) {
        const h =
            (e.type === 'bathyarch' ? 6.6 : e.boss ? 4.6 : e.type === 'shellback' ? 4 : 3) * (e.boss ? 1 : s) +
            y +
            0.1 * Math.sin(this.t * 9),
          w = e.boss ? 0.6 : 0.38;
        for (const [k, c] of [
          [5, C.dark],
          [3, Math.floor(this.t * 8) % 2 ? C.white : C.red],
        ] as [number, RGB][]) {
          r.beams.put(e.x - w, h - w, e.z, k, e.x + w, h + w, e.z, 0, ...c, 1);
          r.beams.put(e.x + w, h - w, e.z, k, e.x - w, h + w, e.z, 0, ...c, 1);
        }
        r.ground.put(e.x, 0.08, e.z, 0, e.r * 3.4 + 1.4, e.r * 3.4 + 1.4, 0, 10, ...C.red, 1);
      }
      if (e.wd && !e.owner && S.wounds(e)) {
        const h =
            (e.type === 'bathyarch' ? 6.4 : e.boss ? 4.4 : e.type === 'shellback' ? 3.3 : 2.3) * (e.boss ? 1 : s) + y,
          sz = e.boss ? 13 : 9,
          bl = Math.floor(this.t * 9) % 2;
        r.parts.put(e.x, h, e.z, sz + 3, 0, 5, 0, 1, 0.03, 0.04, 0.09, 1);
        r.parts.put(e.x, h, e.z, sz, 0, 5, 0, 1, ...(bl ? C.white : C.red), 1);
        r.ground.put(e.x, 0.08, e.z, 0, e.r * 3 + 1.4, e.r * 3 + 1.4, 0, 10, ...C.red, 1);
      }
      if (e.vc && !e.owner && charges(S, e)) {
        const n = e.vc,
          hot = e.fuse > 0;
        if (hot) {
          const u = 1 - Math.max(0, e.fuse - S.time) / 0.9;
          r.ground.put(e.x, 0.07, e.z, 0, 7.4, 7.4, u, 0, 1, 0.92, 0.35, 0.8);
        }
        r.light(e.x, 1, e.z, 2 + n * 0.4, C.volt, 0.2 + n * 0.07);
        if (R() < n * 0.035) {
          const w = e.r + 0.3;
          this.arc(
            [e.x + rr(-w, w), rr(0.2, 1.8), e.z + rr(-w, w)],
            [e.x + rr(-w, w), rr(0.2, 1.8), e.z + rr(-w, w)],
            hot ? C.white : C.volt,
            0.08,
            1,
          );
        }
        if (hot) r.ground.put(e.x, 0.08, e.z, 0, e.r * 3 + 1, e.r * 3 + 1, 0, 10, 1, 0.92, 0.35, 0.9);
      }
      if (e.rivets > 11 && S.me.cls === 'riveter') {
        r.ground.put(
          e.x,
          0.08,
          e.z,
          0,
          e.r * 3 + 1.3,
          e.r * 3 + 1.3,
          0,
          10,
          ...(Math.floor(this.t * 9) % 2 ? C.white : C.hot),
          1,
        );
        r.light(e.x, 1, e.z, 4, C.hot, 0.8);
      }
      if (e.rivets > 0) {
        const k = Math.min(9, Math.ceil(e.rivets / 2));
        const bl = e.rivets > 11 && Math.floor(this.t * 9) % 2;
        for (let i = 0; i < k; i++) {
          const a = i * 2.4 + 1,
            d = e.r * 0.78;
          this.B('rivetstuck', 160).add(
            e.x + Math.sin(a) * d,
            0.5 + (i % 3) * 0.36 * e.r * 1.4,
            e.z + Math.cos(a) * d,
            a,
            { s: 1.5, acc: bl ? RI.white : RI.orange, id: 3 },
          );
        }
      }
      if (e.toxin > 3 && R() < 0.1)
        this.part(e.x + rr(-0.4, 0.4), 1.3, e.z, { vy: 1.6, c: C.lime, s: 3, sh: 2, k: 0.4, life: 0.6 });
      if (el && R() < 0.16)
        this.part(e.x + rr(-e.r, e.r), rr(0.3, 1.6), e.z + rr(-e.r, e.r), {
          vy: 1.8,
          c: rgb(ELITES[own.elite!].color),
          add: 1,
          s: 2,
          life: 0.5,
        });
      if (el && e === own) {
        const c = rgb(ELITES[own.elite!].color),
          pu = 0.5 + 0.5 * Math.sin(this.t * 5 + e.seed * 9);
        r.light(e.x, 1, e.z, 6, c, 0.9);
        r.ground.put(e.x, 0.07, e.z, 0, e.r * 3.6 + 1 + pu * 0.3, e.r * 3.6 + 1 + pu * 0.3, 0, 10, c[0], c[1], c[2], 1);
        if (!e.hidden) {
          const h = (e.type === 'shellback' ? 3.7 : 2.7) * s + 0.12 * pu;
          r.parts.put(e.x, h, e.z, 9, 0, 5, 0, 1, 0.03, 0.04, 0.09, 1);
          r.parts.put(e.x, h, e.z, 7, 0, 5, 0, 1, c[0], c[1], c[2], 1);
          r.parts.put(e.x, h, e.z, 3, 0, 5, 0, 1, 1, 1, 1, 1);
        }
      }
      if (e.stun > 0 || (e.boss && e.state === 'dazed'))
        for (let i = 0; i < 3; i++) {
          const a = this.t * 5 + i * 2.09;
          r.parts.put(
            e.x + Math.sin(a) * e.r * 0.8,
            1.9 * (e.boss ? 1.6 : 1),
            e.z + Math.cos(a) * e.r * 0.8,
            3,
            0,
            5,
            0,
            0,
            1,
            0.9,
            0.4,
            1,
          );
        }
      if (e.root > 0) r.ground.put(e.x, 0.1, e.z, 0, e.r * 3, e.r * 3, 1, 9, 0.4, 0.95, 0.93, 1);
      if (e.type === 'jelly') r.light(e.x, 1.2, e.z, 4.5, C.cyan, 0.5 + e.pose[0]);
      if (e.type === 'angler') r.light(e.x + Math.sin(e.rot) * 2.2, 2.5, e.z + Math.cos(e.rot) * 2.2, 8, C.gold, 1.1);
      if (e.type === 'diver') r.light(e.x + Math.sin(e.rot) * 0.5, 1.4, e.z + Math.cos(e.rot) * 0.5, 2.6, C.red, 0.6);
      if (e.type === 'chorister') {
        r.light(e.x, 1.9, e.z, 4.5, C.gold, 0.6);
        for (const f of e.links || [])
          if (!f.dead) r.beams.put(e.x, 1.8, e.z, 1, f.x, 1, f.z, 0, 1, 0.9, 0.5, 0.6 + 0.3 * Math.sin(this.t * 12));
      }
      if (e.type === 'coil' || (e.part && e.i % 4 === 0))
        r.light(e.x, 1.2, e.z, 4, C.volt, e.state === 'rush' ? 1 : 0.45);
      if (e.type === 'bathyarch') {
        r.light(e.x, 3, e.z + 2, 11, C.pink, 0.9);
        this.arms(e);
      }
      if (!e.boss && !e.part && e.hp < e.maxHp && e.spawnT <= 0) {
        const w = 0.55 * Math.max(1, e.r),
          h = (e.type === 'shellback' ? 2.9 : 2.1) * s,
          f = clamp(e.hp / e.maxHp, 0, 1);
        r.beams.put(e.x - w - 0.06, h, e.z, 4, e.x + w + 0.06, h, e.z, 0, 0.04, 0.05, 0.1, 1);
        r.beams.put(e.x - w, h, e.z, 2, e.x - w + 2 * w * f, h, e.z, 0, el ? 1 : 0.95, el ? 0.75 : 0.3, 0.32, 1);
      }
    }
  }
  arms(e: Enemy) {
    const T = this.B('tent', 140),
      acc = RI.violet;
    for (const a of e.arms || []) {
      const u = a.t / a.dl,
        dx = Math.sin(a.rot),
        dz = Math.cos(a.rot),
        up = u < 1 ? Math.min(1, u * 1.6) : 0,
        post = u >= 1 ? Math.min(1, (a.t - a.dl) / 0.55) : 0;
      for (let i = 0; i < 15; i++) {
        const k = i / 14,
          d = 2 + k * (u < 1 ? 5 + 3 * u : a.len - 2) * (1 - post * 0.5),
          y = u < 1 ? 0.5 + Math.sin(k * 1.7) * 6.5 * up : 0.45 * (1 - post) - post * 2;
        T.add(a.x + dx * d, y, a.z + dz * d, a.rot, {
          s: 1.45 - k * 1.0,
          acc,
          id: 15,
          flash: e.flash > 0 && Math.floor(this.t * 22) % 2 ? 0.5 : 0,
        });
      }
    }
  }
  shots(S: Sim) {
    const r = this.r;
    let li = 0;
    for (const s of S.shots) {
      if (Math.abs(s.x - r.cam.x) > 19 || Math.abs(s.z - r.cam.z) > 16) continue;
      switch (s.kind) {
        case 'rivet': {
          const k = 0.75;
          r.beams.put(s.x - Math.sin(s.a) * k, 1, s.z - Math.cos(s.a) * k, 3, s.x, 1, s.z, 0, 1, 0.62, 0.2, 1);
          r.beams.put(s.x - Math.sin(s.a) * 0.4, 1, s.z - Math.cos(s.a) * 0.4, 1, s.x, 1, s.z, 0, 1, 1, 0.8, 1);
          if (li++ % 3 === 0) r.light(s.x, 1, s.z, 2.4, C.fire, 0.45);
          break;
        }
        case 'urchinshot':
          this.B('it_urchin', 24).add(s.x, 0.9, s.z, this.t * 11, { s: 0.6, id: 2 });
          break;
        case 'wave':
          r.ground.put(s.x - Math.sin(s.a) * 1.5, 0.9, s.z - Math.cos(s.a) * 1.5, s.a, 5, 5, 0.62, 4, 0.8, 0.72, 1, 1);
          r.light(s.x, 1, s.z, 4, C.violet, 0.8);
          break;
        case 'harpoon':
          this.B('bolt', 40).add(s.x, 1, s.z, s.a, { s: 0.8, acc: RI.gold, id: 2 });
          if (R() < 0.6) this.part(s.x, 1, s.z, { c: C.gold, add: 1, s: 3, life: 0.3 });
          break;
        case 'bolt':
          this.B('bolt', 40).add(s.x, 1, s.z, s.a, { acc: RI.red, id: 15 });
          r.light(s.x, 1, s.z, 4, C.red, 0.8);
          break;
        case 'piranha':
          this.B('fish', 60).add(s.x, 0.9, s.z, s.a, { acc: RI.sky, id: 2, seed: s.age });
          break;
        case 'flask':
          this.B('flaskp', 20).add(s.x, s.y, s.z, this.t * 12, { id: 2 });
          r.light(s.x, s.y, s.z, 3, C.lime, 0.7);
          if (R() < 0.7) this.part(s.x, s.y, s.z, { c: C.lime, s: 3, s2: 1, life: 0.3 });
          break;
        default: {
          const k = SHOT[s.kind] || SPIT,
            pu = 1 + 0.14 * Math.sin(this.t * 18 + s.x);
          this.B('shot', 420).add(s.x, 0.95, s.z, 0, { s: k[1] * 2 * pu, acc: RI[k[0]], id: s.team === 'e' ? 15 : 2 });
          if (li++ < 14 && s.team === 'e')
            r.light(
              s.x,
              1,
              s.z,
              2.3,
              s.kind === 'volt' ? C.volt : s.kind === 'ember' ? C.fire : s.kind === 'frost' ? C.ice : C.pink,
              0.5,
            );
        }
      }
    }
  }
  zones(S: Sim) {
    const g = this.r.ground;
    for (const z of S.zones) {
      const c = tint(z.col),
        pr = clamp(z.t / z.dur, 0, 1);
      if (z.shape === 'circle') {
        if (z.fired && z.linger) {
          const f = Math.min(1, (z.linger - z.lt) * 1.5);
          g.put(z.x, 0.1, z.z, 0, z.r * 2.2, z.r * 2.2, f, z.col === 'volt' ? 6 : 5, 1, 1, 1, 1);
          if (R() < 0.08) this.r.light(z.x, 0.5, z.z, z.r * 2.6, c, 0.8);
        } else if (z.dur > 0.05) g.put(z.x, 0.06, z.z, 0, z.r * 2, z.r * 2, pr, 0, c[0], c[1], c[2], 1);
      } else if (z.shape === 'line') {
        if (z.fired && z.linger) {
          g.put(z.x, 1, z.z, z.rot, z.w, z.len, 1, 107, c[0], c[1], c[2], 1);
          for (let i = 1; i < 4; i++)
            this.r.light(z.x + Math.sin(z.rot) * i * 5, 1, z.z + Math.cos(z.rot) * i * 5, 4.5, C.pink, 0.7);
        } else {
          const x = z.track && !z.track.dead ? z.track.x : z.x,
            zz = z.track && !z.track.dead ? z.track.z : z.z;
          g.put(
            x,
            0.07,
            zz,
            z.track ? (z.track.la ?? z.rot) : z.rot,
            z.w,
            z.len,
            pr,
            z.thin ? 101 : 100,
            C.red[0],
            C.red[1],
            C.red[2],
            1,
          );
        }
      }
    }
  }
  stuff(S: Sim) {
    const r = this.r,
      B = S.beacon;
    for (const t of S.things) {
      if (Math.abs(t.x - r.cam.x) > 20 || Math.abs(t.z - r.cam.z) > 18) continue;
      if (t.used && t.kind === 'barrel') continue;
      const near = S.nearThing === t && !t.used;
      const id = near ? 10 : 9;
      t.op = (t.op || 0) + ((t.used ? 1 : 0) - (t.op || 0)) * 0.2;
      const rot =
        t.kind === 'trio' || t.kind === 'beacon' || t.kind === 'gate'
          ? 0
          : t.kind === 'chest' || t.kind === 'big'
            ? (t.rot % 1.2) - 0.6
            : t.rot * 0.3;
      const o: CopyOpts = { id, pa: t.op, hide: t.used ? 1 : 0, seed: t.id % 7 };
      if (t.kind === 'gate') {
        o.acc = t.dest === 'surface' ? RI.sky : RI[GATE[t.biome!]];
        r.light(t.x, 1.6, t.z + 1, 8, t.dest === 'surface' ? C.ice : C.violet, 1);
      }
      this.B(t.kind, 24).add(t.x, 0, t.z, rot, o);
      if (t.kind === 'trio' && !t.used)
        for (let i = 0; i < 3; i++) {
          const sel = near && S.trioSlot(t) === i;
          this.B(`it_${t.items![i]}`, 24).add(
            t.x + TRIO[i][0],
            1.15 + (sel ? 0.25 : 0) + Math.sin(this.t * 2 + i) * 0.05,
            t.z + TRIO[i][1],
            sel ? this.t * 2 : Math.sin(this.t + i) * 0.4,
            { s: sel ? 1.15 : 0.85, id: sel ? 10 : 11 + ITEMS[t.items![i]].t },
          );
          if (sel) {
            r.ground.put(t.x + TRIO[i][0], 0.16, t.z + TRIO[i][1], this.t, 2, 2, 0, 10, 1, 0.85, 0.35, 1);
            r.light(t.x + TRIO[i][0], 1.4, t.z + TRIO[i][1] + 0.4, 4, C.gold, 1);
          }
        }
      if (t.kind === 'swap' && !t.used)
        this.B(`it_${t.item!}`, 24).add(t.x, 1.55, t.z, Math.sin(this.t) * 0.5, { s: 0.8, id: 11 + ITEMS[t.item!].t });
      if (!t.used) {
        if (t.kind === 'chest') r.light(t.x, 1, t.z + 0.6, 3, C.cyan, 0.55);
        if (t.kind === 'big') r.light(t.x, 1, t.z + 0.8, 4, C.green, 0.7);
        if (t.kind === 'legend') r.light(t.x, 1.4, t.z, 7, C.red, 1);
        if (t.kind === 'trio') r.light(t.x, 1.2, t.z + 0.6, 4, C.cyan, 0.6);
        if (t.kind === 'clam') r.light(t.x, 0.9, t.z, 3.4, C.pink, 0.6);
        if (t.kind === 'altar') r.light(t.x, 1.2, t.z, 4.5, C.red, 0.8);
        if (t.kind === 'vent') {
          r.light(t.x, 1, t.z, 5, C.fire, 0.8);
          if (R() < 0.3)
            this.part(t.x + rr(-0.2, 0.2), 0.6, t.z, {
              vy: 2,
              g: -0.5,
              d: 0.4,
              c: C.ice,
              s: 3,
              s2: 6,
              sh: 2,
              k: 0.5,
              life: 1.2,
              a: 0.7,
            });
        }
      }
      if (t.kind === 'beacon') {
        const on = B.state !== 'idle',
          c = B.state === 'over' ? C.red : B.state === 'done' ? C.gold : C.cyan;
        r.light(t.x, 2.4, t.z, on ? 13 : 8, c, on ? 1.1 : 0.8);
        const w = on ? 5 : 2;
        r.beams.put(t.x, 2.6, t.z, w + 2, t.x, 14, t.z, 0, c[0], c[1], c[2], 0.28);
        r.beams.put(t.x, 2.6, t.z, on ? 3 : 1, t.x, 14, t.z, 0, 1, 1, 1, 0.5);
      }
    }
    for (const q of S.picks) {
      if (Math.abs(q.x - r.cam.x) > 19 || Math.abs(q.z - r.cam.z) > 16) continue;
      if (q.kind === 'gold') this.B('coin', 260).add(q.x, q.y, q.z, this.t * 6 + q.x, { id: 0 });
      else {
        const t = ITEMS[q.id].t,
          c = TC[t];
        this.B(`it_${q.id}`, 24).add(q.x, q.y + 0.35 + Math.sin(this.t * 3) * 0.08, q.z, this.t * 2.2, {
          s: 1.05,
          id: 11 + t,
        });
        r.light(q.x, 1, q.z, 4.5, c, 0.9);
        r.beams.put(q.x, 0.2, q.z, 3, q.x, 3.6 + t, q.z, 0, c[0], c[1], c[2], 0.4);
        r.beams.put(q.x, 0.2, q.z, 1, q.x, 3.2 + t, q.z, 0, 1, 1, 1, 0.5);
        r.ground.put(q.x, 0.06, q.z, 0, 1.5, 1.5, 0, 10, c[0], c[1], c[2], 1);
      }
    }
    const Z = r.L.uZone.value,
      M = S.map.beacon;
    if (B.state === 'charging' && !S.arena) Z.set(M.x, M.z, ZONE_R, B.charge / CHARGE_TIME);
    else if (B.state === 'over') Z.set(M.x, M.z, ZONE_R, B.over / 20 || 0.001);
    else Z.w = 0;
    const so = S.sonar;
    if (so) r.L.uRing.value.set(so.x, so.z, so.r, 1);
    else r.L.uRing.value.w = 0;
  }
  finish() {
    for (const k in this.b) this.b[k].flush();
    for (const k in this.pb) this.pb[k].flush();
  }

  // Where you clicked, and who you are attacking (MOBA controls).
  clicked(x: number, z: number, foe?: boolean) {
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * 6.283;
      this.part(x + Math.sin(a) * 0.95, 0.15, z + Math.cos(a) * 0.95, {
        vx: -Math.sin(a) * 2.6,
        vz: -Math.cos(a) * 2.6,
        vy: 0,
        g: 0,
        d: 0,
        c: foe ? C.red : C.lime,
        s: 4,
        s2: 1,
        k: 1,
        life: 0.32,
        add: 1,
      });
    }
  }
  frame(S: Sim, dt: number, aim: Aim) {
    setView(16, 55);
    this.t += dt;
    const r = this.r,
      p = S.p,
      L = r.L,
      k = 1 - Math.exp(-7 * dt);
    const ox = clamp((aim.ax - p.x) * 0.16, -3, 3),
      oz = clamp((aim.az - p.z) * 0.16, -2.6, 2.6);
    if (!p.dead || p.down) {
      this.cox = this.cox + (ox - this.cox) * k;
      this.coz = this.coz + (oz - this.coz) * k;
      r.cam.x = p.x + this.cox;
      r.cam.z = p.z + this.coz - 0.3;
    }
    this.events(S);
    r.push(p.x, p.z, 1);
    this.setting(S, dt);
    this.stuff(S);
    this.zones(S);
    this.preyCue(S);
    this.foes(S, dt);
    this.shots(S);
    this.crew(S, dt);
    this.gasBits(S, dt);
    this.stepFx(dt);
    const dk = S.mods.includes('dark') ? 0.62 : 1,
      press = Math.min(1, (S.C - 1) / 9),
      black = S.dark > 0 ? 0.35 : 1;
    this.dk += (black - this.dk) * (1 - Math.exp(-3 * dt));
    L.uDark.value = (S.mods.includes('dark') ? 0.3 : r.look.dark || 1) * (1 - press * 0.38) * this.dk;
    L.uLamp.value.set(
      p.x + Math.sin(p.rot) * 0.7,
      1.6,
      p.z + Math.cos(p.rot) * 0.7,
      p.dead && !p.down ? 0 : r.look.lamp * dk * (1 - press * 0.22),
    );
    L.uAim.value.set(Math.sin(p.aim), Math.cos(p.aim), 1, 0);
    L.uPress.value = 0.5 + press * 0.9;
    if (aim.foe && !aim.foe.dead && !p.dead)
      r.ground.put(aim.foe.x, 0.08, aim.foe.z, 0, aim.foe.r * 2 + 1.1, aim.foe.r * 2 + 1.1, 0, 10, ...C.red, 0.9);
    if (!p.dead && aim.show) {
      const f = p.cls !== 'riveter';
      r.parts.put(aim.ax, 0.8, aim.az, 9, 0, 6, 0, 1, 0.03, 0.05, 0.1, 1);
      r.parts.put(aim.ax, 0.8, aim.az, 7, 0, 6, 0, 1, 1, f ? 1 : 0.8, f ? 0.8 : 0.4, 1);
    }
    r.setGas(S.gas);
    this.finish();
    r.render(this.t, dt);
  }
  // Menus. mode 'title' lines every diver up; 'pick' is a close-up of one. fx, fy: where their feet stand on screen (0-1).
  menu(S: Sim, dt: number, o: MenuOpts) {
    this.t += dt;
    const r = this.r,
      L = r.L,
      c = S.map.spawn,
      title = o.mode === 'title',
      deg = title ? 27 : 20;
    setView(Math.max(24, Math.round(r.ah * o.size)), deg);
    const sin = Math.sin((deg * Math.PI) / 180),
      Wu = r.aw / PPU,
      Hu = r.ah / PPU;
    r.cam.x = c.x - (o.fx - 0.5) * Wu;
    r.cam.z = c.z + ((0.5 - o.fy) * Hu) / sin;
    r.push(0, 0, 0);
    this.setting(S, dt);
    const put = (k: ClassId, x: number, z: number, s: number, on: boolean, i: number, face = 0) => {
      const A = o.look[k],
        hop = on ? Math.max(0, 0.26 - o.since) * 4 : 0,
        sway = Math.sin(this.t * 1.1 + i);
      this.B(k, 40).add(x, Math.sin(Math.min(1, hop) * Math.PI) * 0.35, z, (title ? face : -0.38) + sway * 0.07, {
        s: s * (1 + 0.012 * Math.sin(this.t * 2.2 + i)),
        id: 2,
        walk: 0,
        mv: 0,
        pa: k === 'anchor' ? 0.12 : 0,
        flash: on && o.since < 0.07 ? 1 : 0,
      });
      {
        const q = title ? 0.5 : 1;
        r.light(x - 1.9, 1.7, z + 1.5, title ? 3 : 4.6, rgb(A[0]), 1.5 * q);
        r.light(x + 1.8, 0.7, z + 0.7, title ? 2.8 : 4.2, rgb(A[1]), 1.5 * q);
        r.light(x, 3.4, z + 1.8, title ? 3.6 : 5, [1, 0.97, 0.88], 0.55 * q);
      }
    };
    if (title)
      o.keys.forEach((k, i) => {
        const [x, z, a] = LINEUP[k];
        put(k, c.x + x, c.z + z, 1, true, i, a);
      });
    else {
      const k = o.keys[o.sel],
        A = o.look[k],
        ca = rgb(A[0]);
      put(k, c.x, c.z, 1, true, 0);
      r.ground.put(c.x, 0.05, c.z, 0, 3, 3, 0, 10, ca[0], ca[1], ca[2], 0.9);
      if (o.since < dt * 1.5) {
        this.g(3, c.x, c.z, 4.4, ca, 0.45);
        this.burst(c.x, 0.15, c.z, 26, {
          v0: 1,
          v: 3.4,
          u: 1.6,
          life: 0.8,
          c: C.dust,
          s: 7,
          s2: 2,
          sh: 1,
          a: 0.7,
          d: 3,
        });
        S.gas.clear(0);
      }
      if (k === 'plume') {
        if (R() < dt * 7) {
          const a = R() * TAU;
          S.gas.add(0, c.x + Math.sin(a) * 1.5, c.z - 0.5 + Math.cos(a) * 1.1, 0.9, 0.42);
        }
      } else if (R() < dt * (k === 'riveter' ? 5 : 3))
        this.part(c.x + rr(-1.3, 1.3), rr(0.1, 1.2), c.z + rr(-0.8, 0.8), {
          vy: rr(0.3, 0.9),
          c: k === 'riveter' ? C.fire : C.ice,
          add: 1,
          s: 4,
          s2: 1,
          life: 1.3,
          d: 0.3,
          g: -0.1,
        });
    }
    S.gas.step(dt);
    this.gasBits(S, dt);
    this.stepFx(dt);
    L.uDark.value = title ? 0.9 : 0.62;
    L.uLamp.value.w = 0;
    L.uZone.value.w = 0;
    L.uRing.value.w = 0;
    L.uPress.value = 0.7;
    r.setGas(S.gas);
    this.finish();
    r.render(this.t, dt);
  }
}
