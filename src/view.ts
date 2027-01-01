// Draws the simulation: poses models, turns events into effects, and drives the camera.
import type {
  BiomeId,
  ClassId,
  Crab,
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
  Thing,
  Vec3,
} from './types';
import { H } from './map';
import { BURN, WARN } from './vents';
import { DROP, FALL, FEAST, HUM, SWELL_WARN, pull, sheltered } from './perils';
import { MODELS, ITEM_MODELS, EN_RAMP, PROP_LIGHT, RI, build, type ModelId, type RampId } from './models';
import { FULL, KING_FORM, KING_T } from './brood';
import { aboard, guards } from './kits';
import { inked } from './decoys';
import { rgb, glyph, PPU, SWIM_K, setView, INK, ROLE, type Batch, type CopyOpts, type Renderer } from './render';
import { heavy, quick, slam, HEAVY_T, SLAM_T } from './swing';
import { makeLand, scatter, propGeo, type Land, type Prop, type PropLight } from './land';
import { ITEMS, TIERS, ELITES } from './data';
import { CULL_REACH, CULL_T, prey, TORCH_LONG } from './divers';
import { flight, lit, MELT_R } from './fire';
import { ZONE_R, CHARGE_TIME, TAU, TRIO, angDiff, clamp, type Sim } from './sim';

// Red is out to hurt you, white is you and your crew, cyan is there to be used, gold is loot and green heals. See INK.
const C = {
  red: rgb(INK.red),
  white: [1, 1, 1],
  soft: rgb(INK.soft),
  cyan: rgb(INK.cyan),
  gold: rgb(INK.gold),
  green: rgb(INK.green),
  hot: rgb('#fff3cf'),
  ice: rgb('#dbe6ee'),
  smoke: rgb('#3c4047'),
  dust: rgb('#85888c'),
  dark: rgb(INK.dark),
  ink: rgb('#5b52a8'),
  /** The cold edge of Flare's fire. */
  flame: rgb('#6fb4e6'),
} satisfies Record<string, RGB>;
/** The accent and role of each elite. */
export const ELR: Record<EliteId, [RampId, number]> = {
  boiling: ['orange', ROLE.elite],
  frigid: ['ice', ROLE.elite + 1],
  voltaic: ['yellow', ROLE.elite + 2],
  abyssal: ['hostile', ROLE.elite + 3],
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
  pod: ['lime', 0.5],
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
  riveter: [-3.8, 0.7, 0.35],
  anchor: [-0.36, -0.55, -0.08],
  plume: [-2.7, 0.2, 0.3],
  marlin: [0.62, 0.6, -0.15],
  brood: [1.5, 0.1, -0.35],
  mako: [-1.6, 0.6, 0.2],
  flare: [2.3, 0.65, -0.4],
};

/** Where crabs ride on Brood: right, up and forward of her. */
const PERCH: Vec3[] = [
  [0, 1.42, -0.42],
  [-0.42, 1.3, -0.02],
  [0.42, 1.3, -0.02],
  [0, 1.86, -0.08],
  [-0.26, 0.98, -0.62],
  [0.26, 0.98, -0.62],
  [-0.46, 0.8, -0.22],
  [0.46, 0.8, -0.22],
];

// A teammate's fight across the map stays quiet.
const FAR = new Set<EventType>([
  'heave',
  'overclock',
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
  'shatter',
  'molt',
  'gut',
  'gaff',
  'throwhook',
  'hooked',
  'mark',
  'cull',
  'riptide',
  'spend',
  'evis',
  'evisend',
  'hatch',
  'sling',
  'latch',
  'crack',
  'callhome',
  'rip',
  'claw',
  'crown',
  'kingup',
  'kingdown',
  'crash',
  'sfx',
  'clank',
  'spawn',
  'torch',
  'ignite',
  'fizzle',
  'flare',
  'meltdown',
  'burnout',
]);
// Theirs to know, not yours to see.
/** How high the padlock hangs, clear of whatever is under it. */
const LOCK_Y: Partial<Record<Thing['kind'], number>> = { big: 2.4, legend: 2.6, trio: 2.6, idol: 4.4, swap: 2.6, locker: 3 };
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
  /** The last footfall drawn for each heavy walker. */
  steps = new WeakMap<Player, number>();
  /** Where each pilot fish swims, and what it is off to bite. */
  fish = new WeakMap<Player, Pt & { a: number; to?: Pt & { t: number } }>();
  /** Depth charges in the air, or lying there about to blow. */
  lobs: { a: Pt; b: Pt; r: number; t: number }[] = [];
  /** A Geodeback's, for the moment they stand. */
  spikes: (Pt & { r: number; t: number; a: number })[] = [];
  /** How each diver last held a weapon, so a swing settles instead of snapping back. stab: seconds since Mako's stab. */
  held = new WeakMap<Player, { pa: number; pb: number; pitch: number; stab: number }>();
  /** Marlin's headfirst swim: which way, where the stroke is, how flat he lies, and seconds since the dash ended. */
  swims = new WeakMap<Player, { rot: number; ph: number; up: number; since: number }>();
  /** How far each diver is into a move that is only drawn: seconds since Undertow, a roll and Cull's landing, and how
   * high Brood's crabs have lifted her, 0 to 1. */
  moves = new WeakMap<Player, { gust: number; roll: number; land: number; duck: number; rot: number }>();
  /** Where each of Brood's crabs was last drawn, so that it climbs from place to place instead of jumping. */
  perch = new WeakMap<Crab, Vec3>();
  /** Undertow's waves on their way out. gas: how much of the crest is Plume's gas. */
  waves: (Pt & { a: number; t: number; gas: number })[] = [];
  /** How a struck enemy rocks: seconds since the hit, and which way it was shoved. */
  rock = new WeakMap<Enemy, { t: number; x: number; z: number; was: number }>();
  /** Counts drawn frames, for what must keep moving during hit stop. */
  fr = 0;
  /** How long since each Anchor last used the anchor. */
  rest = new WeakMap<Player, number>();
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
  /** Pulled toward the great eye, to keep it in the picture. */
  lean = 0;
  dk = 1;
  // the giant eye
  eye = 0;
  lid = 0;
  eyeHit = 0;
  lookX = 0;
  lookY = 0;
  /** The last sonar, and how long ago it went out. */
  ping: (Pt & { t: number }) | null = null;
  private _d: Pt = { x: 0, z: 0 };
  constructor(rend: Renderer) {
    this.r = rend;
  }
  /** The batch for a model, made on first use. Items are it_ and their id. */
  B(k: ModelId | `it_${ItemId}`, max = 48) {
    const model = () => (k.startsWith('it_') ? ITEM_MODELS[k.slice(3) as ItemId] : MODELS[k as ModelId]);
    return this.b[k] || (this.b[k] = this.r.batch(build(model()()), max, k === 'chunk'));
  }
  /** dress: props placed by hand, for the menus. They take the place of the steeples. */
  setStage(S: Sim, dress?: Prop[]) {
    const r = this.r;
    r.setLook(S.biome);
    const land = (this.land = makeLand(S.map));
    r.setLand(land);
    r.landU.uG.value = land.g;
    r.setWalls(S.map);
    const sc = scatter(S.map, land, [
      S.map.spawn,
      S.map.beacon,
      ...S.things.flatMap(t => (t.kind === 'trio' ? [t, ...TRIO.map(([x, z]) => ({ x: t.x + x, z: t.z + z }))] : [t])),
      ...(S.map.door ? [S.map.door] : []),
      ...S.map.vents,
      ...(S.peril?.spots ?? []),
    ]);
    if (dress) {
      sc.props = [...sc.props.filter(p => p.k !== 'steeple'), ...dress];
      sc.lights = [];
      for (const p of dress) {
        const l = PROP_LIGHT[p.k];
        if (l) sc.lights.push({ x: p.x, y: 1.1 * p.s, z: p.z + 0.5, r: l[0], c: C.white, i: l[1] });
      }
    }
    for (const k in this.pb) r.drop(this.pb[k]);
    this.pb = {};
    const cnt: Record<string, number> = {};
    for (const p of sc.props) cnt[p.k] = (cnt[p.k] || 0) + 1;
    for (const k in cnt) this.pb[k] = r.batch(propGeo(k), Math.min(240, cnt[k]));
    this.props = sc.props;
    this.plights = sc.lights;
    this.p.length = this.ch.length = this.gfx.length = this.fl.length = this.arcs.length = this.cry.length = 0;
    // no sonar carries over from the last stage
    this.ping = null;
    r.cam.x = S.p.x;
    r.cam.z = S.p.z;
    r.gasClean = false;
    r.gasV = -1;
  }

  // The walls moved: rebuild the ground without touching props or effects.
  reland(S: Sim) {
    const r = this.r;
    this.land = makeLand(S.map);
    r.setLand(this.land);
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
  stabbed(p: Player) {
    const h = this.held.get(p);
    if (h) h.stab = 0;
  }
  /** Hit stop, for your own blows only. */
  hold(t: number) {
    if (!this.al) this.stop = Math.max(this.stop, t);
  }
  /** Shove the camera along a blow. */
  kick(a: number, v: number) {
    if (this.al) return;
    this.r.kick.x = Math.sin(a) * v;
    this.r.kick.z = Math.cos(a) * v;
  }
  quake(x: number, z: number, v: number) {
    const d = Math.hypot(x - this.r.cam.x, z - this.r.cam.z);
    if (d < 16) this.shake(v * (1 - d / 20));
  }

  events(S: Sim) {
    const p = S.p,
      near = (e: Pt) => Math.hypot(e.x - this.r.cam.x, e.z - this.r.cam.z) < 22 * this.r.wide;
    const stop0 = this.stop;
    for (const e of S.events) {
      this.al = !!e.al;
      if (this.al && QUIET.has(e.t)) continue;
      const far = 'x' in e && e.x !== undefined && !near(e as Pt);
      if (!(S.mates && FAR.has(e.t) && far)) this.sfx(e);
      if (far) continue;
      switch (e.t) {
        case 'hit': {
          const col =
            e.kind === 'cut' && !e.crit
              ? C.soft
              : e.kind === 'gas'
                ? C.green
                : e.kind === 'rust'
                  ? C.soft
                  : e.kind === 'back' && !e.crit
                    ? C.white
                    : e.crit
                      ? C.hot
                      : C.white;
          if (!e.al) this.num(e.x, (e.y || 1) + 0.7, e.z, e.v, col, e.crit && e.v > 20);
          if (!e.dot) {
            this.burst(e.x, e.y, e.z, e.crit ? 7 : 3, {
              v: 7,
              u: 4,
              life: 0.28,
              cs: [C.hot, C.soft, C.white],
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
            cs: [C.white, C.red, C.red],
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
              this.g(3, e.x + rr(-2, 2), e.z + rr(-2, 2), 9 + i * 3, i % 2 ? C.white : C.white, 0.5 + i * 0.16);
            this.flash(e.x, 2, e.z, 22, C.hot, 1.6, 0.7);
          }
          break;
        }
        case 'blast': {
          const c = e.col === 'toxic' ? C.red : C.white;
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
        case 'dash':
          if (e.kind === 'skewer') {
            this.g(3, e.x, e.z, 3, C.soft, 0.2);
            if (p.dash) this.kick(Math.atan2(p.dash.x, p.dash.z), 0.22);
            break;
          }
          for (let i = 0; i < 12; i++)
            this.part(e.x + rr(-0.4, 0.4), rr(0.2, 1.3), e.z + rr(-0.4, 0.4), {
              vx: p.vx * -0.1,
              vz: p.vz * -0.1,
              c: C.soft,
              add: 1,
              s: 3,
              s2: 1,
              life: 0.4,
            });
          this.g(3, e.x, e.z, 3.5, C.soft, 0.25);
          break;
        case 'hatch':
          this.burst(e.x, 0.4, e.z, 9, { v: 3, u: 4, life: 0.4, cs: [C.white, C.white], s: 3, s2: 1, g: 9 });
          this.g(3, e.x, e.z, 2.4, C.white, 0.22);
          break;
        case 'shot': {
          if (e.kind !== 'rivet' && e.kind !== 'breach') break;
          const big = e.kind === 'breach',
            x = e.x + Math.sin(e.a) * 1.5 + Math.cos(e.a) * 0.2,
            z = e.z + Math.cos(e.a) * 1.5 - Math.sin(e.a) * 0.2;
          this.burst(x, 0.95, z, big ? 14 : 2, { v: big ? 7 : 3, u: 2, life: 0.18, cs: [C.white, C.hot], add: 1, s: big ? 5 : 4, s2: 1 });
          this.r.light(x, 1, z, big ? 7 : 3.5, C.white, big ? 1 : 0.5);
          if (big) this.g(3, x, z, 3, C.white, 0.18);
          break;
        }
        case 'overclock':
          this.g(3, e.x, e.z, 5, C.white, 0.35);
          this.burst(e.x, 0.8, e.z, 18, { v: 5, u: 5, life: 0.5, cs: [C.white, C.hot], add: 1, s: 4, s2: 1 });
          break;
        case 'sling':
          this.burst(e.x + Math.sin(e.a) * 0.8, 1, e.z + Math.cos(e.a) * 0.8, 3, {
            v: 3,
            u: 2,
            life: 0.2,
            c: C.soft,
            s: 3,
          });
          break;
        case 'latch':
          this.burst(e.x, 0.8, e.z, 5, { v: 3, u: 3, life: 0.25, cs: [C.white, C.soft], s: 3, s2: 1, g: 8 });
          break;
        case 'crack':
          // the old shell bursts off it, in pieces
          this.burst(e.x, 1.3, e.z, 16, { v0: 3, v: 8, u0: 2, u: 7, life: 0.9, cs: [C.white, C.white, C.soft], s: 6, s2: 3, g: 16, d: 1 });
          this.burst(e.x, 1.3, e.z, 14, { v0: 5, v: 11, u: 3, life: 0.4, c: C.white, add: 1, s: 3, s2: 1, d: 3 });
          this.g(3, e.x, e.z, 4.6, C.white, 0.22);
          this.flash(e.x, 1.2, e.z, 5, C.white, 1, 0.12);
          if (p === S.me) {
            this.stop = Math.max(this.stop, 0.06);
            this.shake(3.5);
          }
          break;
        case 'callhome':
          // a ring drawn in, not thrown out
          for (let i = 0; i < 18; i++) {
            const a = (i / 18) * TAU;
            this.part(e.x + Math.sin(a) * 4, 0.3, e.z + Math.cos(a) * 4, { vx: -Math.sin(a) * 11, vz: -Math.cos(a) * 11, d: 0, c: C.white, add: 1, s: 3, s2: 1, life: 0.3 });
          }
          this.g(3, e.x, e.z, 3, C.white, 0.25);
          break;
        case 'rip': {
          // toward her, and bigger the fuller the crab was
          const a = Math.atan2(p.x - e.x, p.z - e.z);
          this.burst(e.x, 0.9, e.z, 5 + 12 * e.k, { v: 4 + 4 * e.k, u: 4, life: 0.4, cs: [C.white, C.hot], add: 1, s: 3 + 2 * e.k, s2: 1, g: 9 });
          for (const u of [-0.4, 0, 0.4]) {
            const X = Math.sin(a + u),
              Z = Math.cos(a + u),
              l = 1 + 1.6 * e.k;
            this.arcs.push({ seg: [[[e.x - X * 0.4, 0.9, e.z - Z * 0.4], [e.x + X * l, 0.7, e.z + Z * l]]], c: C.white, life: 0.1, t: 0, w: 1 + 1.6 * e.k });
          }
          if (e.k >= 1) {
            this.g(3, e.x, e.z, 3.4, C.white, 0.2);
            this.shake(1.5);
          }
          break;
        }
        case 'claw':
          this.g(4, e.x, e.z, 6.6, e.n ? C.white : C.soft, 0.16, { rot: e.a, y: 0.9, dir: 1 });
          if (e.n) this.kick(e.a, 0.12);
          break;
        case 'crown':
          this.g(3, e.x, e.z, 6, C.white, 0.45);
          this.burst(e.x, 0.2, e.z, 16, { v0: 2, v: 5, u: 1.5, life: 0.5, c: C.dust, s: 6, s2: 2, sh: 1, d: 4 });
          break;
        case 'kingup':
          this.g(3, e.x, e.z, 8 + 3 * e.s, C.white, 0.4);
          this.g(11, e.x, e.z, 5 + e.s, C.dark, 2);
          this.flash(e.x, 1, e.z, 10, C.white, 1.1, 0.25);
          this.shake(4 + 3 * e.s);
          this.debris(e.x, 0.5, e.z, 14, this.rockRamp(S), 1, 8);
          this.burst(e.x, 0.6, e.z, 24, { v: 8, u: 5, life: 0.6, cs: [C.dust, C.white], s: 6, s2: 2, d: 3 });
          break;
        case 'kingdown':
          this.g(3, e.x, e.z, 5 + 2 * e.s, C.white, 0.3);
          this.burst(e.x, 1.2, e.z, 26, { v: 7, u: 6, life: 0.6, cs: [C.white, C.soft], s: 4, s2: 1, g: 10 });
          this.debris(e.x, 1, e.z, 10, 'teal', 0.9, 7);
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
          {
            // a short, thin swipe from one side to the other
            const X = Math.sin(e.a),
              Z = Math.cos(e.a),
              at = (f: number, s: number): Vec3 => [e.x + X * f + Z * s * e.dir, 1, e.z + Z * f - X * s * e.dir],
              seg: [Vec3, Vec3][] = [
                [at(1, 0.75), at(2.2, 0.4)],
                [at(2.2, 0.4), at(2.8, -0.35)],
              ];
            this.arcs.push({ seg, c: C.white, life: 0.12, t: 0, w: 4 }, { seg, c: C.white, life: 0.08, t: 0, w: 2 });
          }
          if (e.n) {
            this.hold(0.018);
            this.kick(e.a, 0.05);
          }
          break;
        case 'gaff': {
          for (const q of S.team) if (q.cls === 'mako' && Math.hypot(q.x - e.x, q.z - e.z) < 0.6) this.stabbed(q);
          const l0 = Math.hypot(e.b.x - e.a.x, e.b.z - e.a.z) || 1,
            A: Vec3 = [e.a.x + ((e.b.x - e.a.x) / l0) * 1.3, 1, e.a.z + ((e.b.z - e.a.z) / l0) * 1.3],
            B2: Vec3 = [e.b.x, 1, e.b.z];
          this.arcs.push(
            { seg: [[A, B2]], c: C.white, life: 0.18, t: 0, w: 8 },
            { seg: [[A, B2]], c: C.soft, life: 0.26, t: 0, w: 3 },
          );
          // both edges of what it reaches
          const l = Math.hypot(B2[0] - A[0], B2[2] - A[2]) || 1,
            X = (B2[0] - A[0]) / l,
            Z = (B2[2] - A[2]) / l;
          for (const s of [-1.35, 1.35])
            this.arcs.push({
              seg: [
                [
                  [A[0] + Z * s * 0.6, 1, A[2] - X * s * 0.6],
                  [B2[0] - X * 0.6 + Z * s, 1, B2[2] - Z * 0.6 - X * s],
                ],
              ],
              c: C.soft,
              life: 0.2,
              t: 0,
              w: 3,
            });
          this.burst(e.b.x, 1, e.b.z, 14, { v: 6, u: 3, life: 0.25, cs: [C.white, C.soft], add: 1, s: 3 });
          this.kick(Math.atan2(X, Z), e.n ? 0.28 : 0.12);
          if (e.n) {
            this.hold(0.05 + 0.008 * Math.min(4, e.n));
            this.shake(2.5);
          }
          break;
        }
        case 'throwhook':
          this.shake(2);
          this.g(3, e.x, e.z, 3, C.white, 0.15);
          break;
        case 'hooked':
          this.stop = this.al ? this.stop : Math.max(this.stop, 0.07);
          this.shake(4);
          this.g(3, e.x, e.z, 4.5, C.soft, 0.22);
          this.flash(e.x, 1, e.z, 6, C.white, 1.2, 0.14);
          this.burst(e.x, 1, e.z, 14, { v: 7, u: 4, life: 0.4, cs: [C.soft, C.white], s: 4, g: 8 });
          break;
        case 'quake':
          this.reland(S);
          this.shake(14);
          this.g(3, e.x, e.z, 12, C.white, 0.5);
          this.g(11, e.x, e.z, 8, C.dark, 3);
          this.debris(e.x, 0.8, e.z, 26, this.rockRamp(S), 1.2, 9);
          this.burst(e.x, 0.6, e.z, 40, { v: 8, u: 5, life: 1, cs: [C.smoke, C.white], s: 7, s2: 14, k: 0.6 });
          break;
        case 'erupt':
          this.shake(9);
          this.quake(e.x, e.z, 8);
          this.g(3, e.x, e.z, e.r * 2.2, C.white, 0.4);
          this.flash(e.x, 3, e.z, e.r * 2.4, C.hot, 1.6, 0.35);
          this.debris(e.x, e.r > 9 ? 5 : 0.5, e.z, 30, this.rockRamp(S), 1.1, 10);
          this.burst(e.x, 0.6, e.z, 40, { v: 9, u: 7, life: 1.1, cs: [C.smoke, C.red, C.hot], s: 7, s2: 13, k: 0.6 });
          break;
        case 'peril':
          this.peril(S, e);
          break;
        case 'snap':
          this.shake(3);
          this.flash(e.x + Math.sin(e.a), 1, e.z + Math.cos(e.a), 5, C.white, 1.4, 0.12);
          for (let i = 0; i < 34; i++) {
            const d = rr(0.6, 2),
              o = rr(-1, 1) * 1.1,
              v = rr(9, 20);
            this.part(e.x + Math.sin(e.a) * d + Math.cos(e.a) * o, rr(0.4, 1.3), e.z + Math.cos(e.a) * d - Math.sin(e.a) * o, {
              vx: Math.sin(e.a) * v,
              vz: Math.cos(e.a) * v,
              vy: rr(0, 1.5),
              d: 3,
              c: i % 3 ? C.white : C.soft,
              s: 4,
              s2: 9,
              sh: 2,
              k: 0.35,
              life: rr(0.25, 0.5),
            });
          }
          break;
        case 'spike':
          // up at once, and gone as fast
          this.spikes.push({ x: e.x, z: e.z, r: e.r, t: 0, a: R() * TAU });
          this.debris(e.x, 0.2, e.z, 3, 'r8b', 0.5, 4);
          this.burst(e.x, 0.3, e.z, 5, { v: 3, u: 5, life: 0.35, cs: [C.white, C.ice], add: 1, s: 3, g: 9 });
          break;
        case 'split':
          this.shake(3);
          this.debris(e.x, 0.8, e.z, 16, 'sky', 0.8, 7);
          this.burst(e.x, 0.8, e.z, 14, { v: 6, u: 5, life: 0.5, cs: [C.white, C.ice], add: 1, s: 4, g: 8 });
          break;
        case 'grip':
          this.burst(e.x, 0.8, e.z, e.off ? 12 : 8, { v: e.off ? 5 : 3, u: 3, life: 0.4, cs: e.off ? [C.white, C.soft] : [C.red, C.soft], s: 4, g: 8 });
          break;
        case 'heave':
          this.g(3, e.x, e.z, 3.6, C.soft, 0.25);
          this.burst(e.x, 0.4, e.z, 14, { v: 4, u: 5, life: 0.5, cs: [C.soft, C.hot], add: 1, s: 4, s2: 1 });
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
              c: C.soft,
              life: 0.4,
              t: 0,
              w: 5,
            });
          this.g(3, e.x, e.z, 6.8, C.soft, 0.34);
          break;
        case 'cull':
          for (const q of S.team) if (q.cls === 'mako' && Math.hypot(q.x - e.x, q.z - e.z) < 1) this.move(q).land = 0;
          // the splash stands up around the blade
          for (let i = 0; i < 18; i++) {
            const a = (i / 18) * TAU;
            this.part(e.x + Math.sin(a) * 1.4, 0.2, e.z + Math.cos(a) * 1.4, {
              vx: Math.sin(a) * rr(2, 4),
              vz: Math.cos(a) * rr(2, 4),
              vy: rr(5, 10),
              g: 20,
              d: 0.6,
              c: i % 3 ? C.ice : C.white,
              s: 5,
              s2: 1,
              life: rr(0.4, 0.7),
            });
          }
          // the cross opens around Mako instead of covering the landing
          for (const a of [0.785, -0.785])
            for (const w of [8, 4]) {
              const X = Math.sin(a),
                Z = Math.cos(a),
                y = w > 5 ? 0.1 : 0.5;
              this.arcs.push({
                seg: [-1, 1].map((q): [Vec3, Vec3] => [
                  [e.x + X * 1.5 * q, y, e.z + Z * 1.5 * q],
                  [e.x + X * 3.8 * q, y, e.z + Z * 3.8 * q],
                ]),
                c: w > 5 ? C.soft : C.white,
                life: w > 5 ? 0.34 : 0.16,
                t: 0,
                w,
              });
            }
          this.g(11, e.x, e.z, 7, C.dark, 0.9);
          this.flash(e.x, 1, e.z, 11, C.soft, 1.6, 0.24);
          this.burst(e.x, 0.3, e.z, 30, { v0: 3, v: 10, u: 5, life: 0.5, cs: [C.soft, C.white, C.white], add: 1, s: 4 });
          this.shake(6);
          if (!this.al) this.stop = Math.max(this.stop, 0.07);
          break;
        case 'bounty':
          this.stop = this.al ? this.stop : Math.max(this.stop, 0.12);
          for (let i = 0; i < 3; i++) this.g(3, e.x, e.z, 6 + i * 4, i % 2 ? C.white : C.gold, 0.35 + i * 0.12);
          this.burst(e.x, 0.8, e.z, 34, { v: 6, u: 10, life: 0.9, cs: [C.gold, C.hot], add: 1, s: 4, g: 14 });
          this.flash(e.x, 1, e.z, 13, C.gold, 1.6, 0.4);
          break;
        case 'shatter':
          this.g(3, e.x, e.z, 6, C.white, 0.24);
          this.burst(e.x, 0.8, e.z, 26, { v: 11, u: 6, life: 0.6, cs: [C.ice, C.green, C.white], s: 5, s2: 1, g: 14 });
          this.flash(e.x, 1, e.z, 9, C.ice, 1.5, 0.2);
          if (!this.al) this.stop = Math.max(this.stop, 0.08);
          this.shake(5);
          break;
        case 'torch': {
          // what the jet throws off as it lands
          const X = Math.sin(e.a),
            Z = Math.cos(e.a),
            l = this.reach(S, e, e.a) * rr(0.7, 1);
          for (let i = 0; i < 3; i++)
            this.part(e.x + X * l, 0.9, e.z + Z * l, {
              vx: X * rr(-2, 5) + rr(-4, 4),
              vz: Z * rr(-2, 5) + rr(-4, 4),
              vy: rr(1, 5),
              c: i ? C.hot : C.white,
              add: 1,
              s: 3,
              g: 9,
              life: rr(0.2, 0.4),
            });
          this.part(e.x + X * l, 0.9, e.z + Z * l, { vx: X * 2, vz: Z * 2, vy: 2.4, c: C.ice, s: 3, s2: 5, sh: 2, k: 0.5, life: 0.7 });
          this.flash(e.x + X * 2.6, 1, e.z + Z * 2.6, 5, C.hot, 0.8, 0.13);
          break;
        }
        case 'ignite':
          if (e.from) this.leap(e.from, e, 5);
          this.g(3, e.x, e.z, e.r * 3 + 1.6, C.hot, 0.25);
          this.flash(e.x, 1, e.z, e.r * 3 + 3, C.white, 1, 0.16);
          for (let i = 0; i < 5; i++) {
            const a = (i / 5) * TAU + R();
            this.part(e.x + Math.sin(a) * e.r, 0.8, e.z + Math.cos(a) * e.r, {
              vx: Math.sin(a) * 3.5,
              vz: Math.cos(a) * 3.5,
              vy: 2,
              c: C.flame,
              s: 15,
              s2: 5,
              sh: 7,
              k: R(),
              life: 0.32,
            });
          }
          break;
        case 'meltdown':
          this.g(3, e.x, e.z, MELT_R * 2.6, C.white, 0.4);
          this.g(12, e.x, e.z, MELT_R * 2, C.hot, 0.25);
          this.flash(e.x, 1, e.z, 14, C.white, 1.5, 0.35);
          this.shake(4);
          for (let i = 0; i < 16; i++) {
            const a = (i / 16) * TAU;
            this.part(e.x + Math.sin(a), 0.7, e.z + Math.cos(a), {
              vx: Math.sin(a) * 11,
              vz: Math.cos(a) * 11,
              vy: 1.5,
              d: 3,
              c: C.flame,
              s: 25,
              s2: 7,
              sh: 7,
              k: R(),
              life: rr(0.35, 0.5),
            });
          }
          break;
        case 'burnout':
          this.g(3, e.x, e.z, 4, C.soft, 0.5);
          this.burst(e.x, 1, e.z, 22, { v0: 0.4, v: 2.4, u0: 1, u: 4, life: 1.3, c: C.smoke, s: 7, s2: 12, sh: 1, a: 0.7 });
          break;
        case 'fizzle':
          this.burst(e.x, 1, e.z, 7, { v0: 0.2, v: 1, u0: 1, u: 2.4, life: 0.9, c: C.smoke, s: 5, s2: 8, sh: 1, a: 0.7 });
          break;
        case 'flare':
          this.g(3, e.x, e.z, 5, C.white, 0.3);
          this.flash(e.x, 1, e.z, 8, C.white, 1.3, 0.25);
          this.burst(e.x, 0.6, e.z, 16, { v: 7, u: 6, life: 0.5, cs: [C.white, C.hot], add: 1, s: 3, g: 8 });
          break;
        case 'molt':
          this.g(3, e.x, e.z, 3.4, C.white, 0.3);
          this.burst(e.x, 0.5, e.z, 12, { v: 4, u: 5, life: 0.5, cs: [C.white, C.white], add: 1, s: 4, g: 8 });
          break;
        case 'riptide':
          for (let i = 0; i < 4; i++)
            this.g(4, e.x, e.z, 8.6 - (i > 1 ? 0.8 : 0), i % 2 ? C.white : C.soft, 0.2 + i * 0.06, {
              rot: i * 1.57,
              y: 0.9,
              dir: 1,
            });
          this.g(3, e.x, e.z, 7.6, C.soft, 0.26);
          for (let i = 0; i < 26; i++) {
            const a = R() * TAU;
            this.part(e.x + Math.sin(a) * 1.6, rr(0.4, 1.4), e.z + Math.cos(a) * 1.6, {
              vx: Math.cos(a) * 11 + Math.sin(a) * 4,
              vz: -Math.sin(a) * 11 + Math.cos(a) * 4,
              c: i % 3 ? C.ice : C.soft,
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
              c: i ? C.white : C.soft,
              life: 0.2,
              t: 0,
              w: 4,
            });
          }
          this.flash(e.x, 1, e.z, 6, C.soft, 1.2, 0.14);
          this.burst(e.x, 1, e.z, 10, { v: 8, u: 4, life: 0.3, cs: [C.soft, C.white], add: 1, s: 3 });
          if (!this.al) this.stop = Math.max(this.stop, 0.045);
          this.shake(3);
          break;
        }
        case 'evis': {
          const A: Vec3 = [e.a.x, rr(0.5, 1.5), e.a.z],
            B2: Vec3 = [e.b.x, rr(0.5, 1.5), e.b.z];
          this.arcs.push(
            { seg: [[A, B2]], c: e.k % 3 ? C.soft : C.soft, life: 0.26, t: 0, w: 5 },
            { seg: [[A, B2]], c: C.white, life: 0.12, t: 0, w: 2 },
          );
          this.ev.push({ x: e.b.x, z: e.b.z, from: e.a, rot: Math.atan2(e.b.x - e.a.x, e.b.z - e.a.z), t: 0 });
          this.flash(e.x, 1, e.z, 5, C.soft, 1, 0.1);
          this.burst(e.x, 1, e.z, 6, { v: 7, u: 3, life: 0.25, cs: [C.soft, C.white], add: 1, s: 3 });
          this.shake(1.8);
          break;
        }
        case 'evisend':
          for (let i = 0; i < 3; i++) this.g(3, e.x, e.z, 5 + i * 4, i % 2 ? C.white : C.soft, 0.24 + i * 0.1);
          this.flash(e.x, 1, e.z, 11, C.soft, 1.6, 0.25);
          if (!this.al) this.stop = Math.max(this.stop, 0.1);
          this.shake(6);
          break;
        case 'ripe':
          this.g(3, e.x, e.z, e.r * 3 + 2.4, C.soft, 0.3);
          break;
        case 'cut':
          if (e.end) {
            this.g(4, e.x, e.z, 8.6, C.white, 0.2, { rot: e.a, y: 0.95, dir: -e.dir });
            if (e.n) this.shake(2.6);
          }
          if (e.n) {
            this.hold(e.end ? 0.07 : 0.03);
            this.kick(e.a, e.end ? 0.26 : 0.1);
          }
          break;
        case 'slice': {
          const A: Vec3 = [e.a.x, 0.9, e.a.z],
            B: Vec3 = [e.b.x, 0.9, e.b.z];
          this.arcs.push({ seg: [[A, B]], c: C.soft, life: e.big ? 0.3 : 0.2, t: 0, w: e.big ? 5 : 3 });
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
                c: i % 3 ? C.soft : C.white,
                add: 1,
                s: 4,
                s2: 1,
                life: rr(0.2, 0.5),
                d: 3,
              },
            );
          }
          this.flash(e.x, 1, e.z, e.big ? 6 : 4, C.soft, 0.9, 0.16);
          if (e.n) {
            this.stop = Math.max(this.stop, e.big ? 0.05 : 0.03);
            this.shake(e.big ? 4 : 2.5);
          }
          break;
        }
        case 'deflect':
          this.part(e.x, 1, e.z, { s: 9, s2: 2, sh: 5, c: C.white, add: 1, life: 0.14 });
          this.burst(e.x, 1, e.z, 4, { v: 6, u: 3, life: 0.25, c: C.soft, add: 1, s: 2 });
          this.shake(1);
          break;
        case 'tide':
          for (let i = 0; i < 3; i++) this.g(3, e.x, e.z, 5 + i * 4, i % 2 ? C.soft : C.soft, 0.3 + i * 0.14);
          this.flash(e.x, 1, e.z, 10, C.soft, 1.5, 0.4);
          this.shake(4);
          break;
        case 'punch':
          this.g(4, e.x + Math.cos(e.a) * 0.2 * e.side, e.z - Math.sin(e.a) * 0.2 * e.side, 4.7, C.white, 0.11, {
            rot: e.a,
            y: 1,
            dir: e.side,
          });
          break;
        case 'thud':
          this.shake(2 + Math.min(3, e.n * 0.6));
          this.hold(0.06 + 0.008 * Math.min(4, e.n));
          this.kick(e.a, 0.26);
          break;
        case 'slam': {
          const c = e.foe ? C.red : C.soft;
          this.g(11, e.x, e.z, e.r * 2.4, C.dark, 1.1);
          this.g(3, e.x, e.z, e.r * 2.5, e.foe ? C.red : C.white, 0.32);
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
          if (!e.foe) this.hold(e.n ? 0.12 : 0.05);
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
          this.flash(e.x, 1, e.z, 11, C.soft, 1, 0.4);
          break;
        case 'flask':
          this.g(3, e.x, e.z, 4.3, C.green, 0.22);
          this.flash(e.x, 0.8, e.z, 4.6, C.green, 0.7, 0.18);
          this.burst(e.x, 0.4, e.z, 9, { v: 6, u: 5, life: 0.4, cs: [C.green, C.ice, C.white], s: 2, g: 12 });
          break;
        case 'gust': {
          // what gas the wave picks up on its way
          let gas = 0;
          for (const d of [1.5, 3, 4.5, 6])
            for (const s of [-0.45, 0, 0.45])
              gas = Math.max(gas, S.gas.at(0, e.x + Math.sin(e.a + s) * d, e.z + Math.cos(e.a + s) * d));
          gas = Math.min(1, gas * 2);
          for (let i = 0; i < 24; i++) {
            const a = e.a + rr(-0.7, 0.7),
              s = rr(9, 22);
            this.part(e.x + Math.sin(a) * 0.6, rr(0.3, 1.5), e.z + Math.cos(a) * 0.6, {
              vx: Math.sin(a) * s,
              vz: Math.cos(a) * s,
              c: R() < gas ? C.green : C.ice,
              s: 3,
              s2: 1,
              life: 0.42,
              d: 2.6,
              a: 0.8,
            });
          }
          this.waves.push({ x: e.x, z: e.z, a: e.a, t: 0, gas });
          for (const q of S.team)
            if (q.cls === 'plume' && Math.hypot(q.x - e.x, q.z - e.z) < 0.6) this.move(q).gust = 0;
          this.kick(e.a, 0.2);
          this.shake(2.5);
          break;
        }
        case 'dissolve':
        case 'reform':
          this.burst(e.x, 1, e.z, 22, { v: 5, u: 3, life: 0.6, cs: [C.green, C.green], s: 4, s2: 1, sh: 1, d: 3 });
          this.flash(e.x, 1, e.z, 7, C.green, 1, 0.3);
          break;
        case 'leak':
          this.flash(e.x, 1, e.z, 4, C.green, 0.7, 0.3);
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
            if (i % 6 === 0) this.flash(s[0], 0.8, s[1], 4, C.green, 0.8, 0.5);
          });
          this.shake(5);
          this.stop = 0.06;
          this.g(3, p.x, p.z, 24, C.green, 0.5);
          break;
        }
        case 'arc':
          this.arc(e.a, e.b, C.white);
          this.flash(e.b[0], 1, e.b[2], 3.5, C.white, 0.8, 0.12);
          break;
        case 'beam':
          this.arcs.push({ seg: [[e.a, e.b]], c: C.white, life: 0.14, t: 0, w: 3 });
          this.flash(e.b[0], 1, e.b[2], 3, C.white, 0.7, 0.12);
          break;
        case 'zap':
        case 'conch': {
          const c = e.t === 'zap' ? C.white : C.soft;
          this.g(3, e.x, e.z, e.r * 2.2, c, 0.34);
          this.g(3, e.x, e.z, e.r * 1.4, C.white, 0.24);
          this.flash(e.x, 1, e.z, e.r * 2, c, 1, 0.2);
          if (e.t === 'zap')
            for (let i = 0; i < 7; i++) {
              const a = (i / 7) * TAU;
              this.arc([e.x, 1, e.z], [e.x + Math.sin(a) * e.r, 0.4, e.z + Math.cos(a) * e.r], C.white, 0.2);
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
              c: i % 2 ? C.soft : C.white,
              add: 1,
              s: 3,
              s2: 1,
              life: 0.32,
              d: 0,
            });
          }
          this.g(3, e.x, e.z, e.r * 1.2, C.soft, 0.3);
          break;
        case 'charge':
          this.g(3, e.from.x, e.from.z, 2, C.white, 0.2);
          this.lobs.push({ a: e.from, b: e, t: 0, r: e.r });
          break;
        case 'seep':
          for (let i = 0; i < 3; i++) this.g(3, e.x, e.z, e.r * (1 + i * 0.5), i % 2 ? C.white : C.ice, 0.3 + i * 0.14);
          this.flash(e.x, 1, e.z, e.r * 2, C.ice, 1.2, 0.4);
          this.burst(e.x, 0.5, e.z, 40, { v: 13, u: 3, life: 0.7, cs: [C.ice, C.white], add: 1, s: 4 });
          this.shake(3);
          break;
        case 'swell':
          for (let i = 0; i < 48; i++) {
            const a = (i / 48) * TAU;
            this.part(e.x + Math.sin(a), rr(0.2, 0.9), e.z + Math.cos(a), {
              vx: Math.sin(a) * 26,
              vz: Math.cos(a) * 26,
              vy: rr(1, 4),
              g: 8,
              c: i % 2 ? C.ice : C.white,
              s: 7,
              s2: 2,
              d: 2.4,
              life: 0.6,
            });
          }
          for (let i = 0; i < 2; i++) this.g(3, e.x, e.z, e.r * (1.5 + i * 0.7), C.ice, 0.3 + i * 0.1);
          this.shake(4);
          break;
        case 'hush':
          // softer than the sonar, and it wakes nothing
          for (let i = 0; i < 4; i++) this.g(3, e.x, e.z, 10 + i * 9, C.cyan, 0.5 + i * 0.25);
          break;
        case 'ink':
          for (let i = 0; i < 36; i++)
            this.part(e.x, rr(0.1, 0.9), e.z, {
              vx: rr(-6, 6),
              vz: rr(-6, 6),
              vy: rr(-0.5, 2),
              d: 2.6,
              c: i % 3 ? C.dark : C.ink,
              s: 9,
              s2: 14,
              sh: 1,
              a: 0.85,
              life: rr(0.8, 1.6),
            });
          this.flash(e.x, 1, e.z, 6, C.ink, 1, 0.3);
          break;
        case 'bite': {
          const f = this.fish.get(e.who);
          if (f) f.to = { x: e.x, z: e.z, t: 0 };
          break;
        }
        case 'net':
          this.g(9, e.x, e.z, e.r * 2, C.soft, 1.2);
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
          for (let i = 0; i < 3; i++) this.g(3, e.x, e.z, 5 + i * 3, C.white, 0.4 + i * 0.15);
          this.burst(e.x, 0.3, e.z, 26, { v: 2.5, u: 9, life: 0.9, cs: [C.white, C.hot], add: 1, s: 3 });
          this.flash(e.x, 1, e.z, 9, C.white, 1.2, 0.5);
          break;
        case 'shield':
          this.g(3, e.x, e.z, 5, C.white, 0.4);
          break;
        case 'revive':
          this.shake(8);
          this.flash(e.x, 1, e.z, 16, C.white, 2, 0.6);
          for (let i = 0; i < 4; i++) this.g(3, e.x, e.z, 6 + i * 5, C.white, 0.4 + i * 0.15);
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
          this.g(3, e.x, e.z, e.r * 4 + 1, C.red, 0.5);
          if (e.boss) this.shake(8);
          break;
        case 'strike': {
          const z = e.z;
          if (z.shape === 'circle' && z.dmg) {
            const c = z.team === 'e' ? C.red : C.white;
            this.g(12, z.x, z.z, z.r * 2, c, 0.18);
            this.g(3, z.x, z.z, z.r * 2.2, c, 0.25);
            this.burst(z.x, 0.3, z.z, 6 + z.r * 3, { v: z.r * 2.4, u: 4, life: 0.4, cs: [c, C.white], add: 1, s: 3 });
            if (z.col === 'volt')
              for (let i = 0; i < 6; i++) {
                const a = (i / 6) * TAU;
                this.arc([z.x, 1.2, z.z], [z.x + Math.sin(a) * z.r, 0.2, z.z + Math.cos(a) * z.r], C.red, 0.2);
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
            e.kind === 'hook'
              ? C.hot
              : e.kind === 'spit' || e.kind === 'lure'
                ? C.red
                : e.kind === 'volt'
                  ? C.red
                  : C.white;
          this.burst(e.x, 1, e.z, e.kind === 'hook' || e.kind === 'rivet' ? 2 : 5, { v: 4, u: 3, life: 0.22, c, add: 1, s: 2, s2: 1 });
          break;
        }
        case 'freeze':
          this.burst(e.x, 1, e.z, 12, { v: 4, u: 4, life: 0.5, cs: [C.ice, C.white], s: 3, g: 10 });
          break;
        case 'rust':
          this.burst(e.x, 1, e.z, 3, { v: 2, u: 3, life: 0.5, c: C.soft, s: 2, g: 8 });
          break;
        case 'execute':
          this.g(3, e.x, e.z, 5, C.soft, 0.3);
          break;
        case 'open':
          this.burst(e.x, 0.8, e.z, 20, { v: 3, u: 7, life: 0.7, cs: [C.gold, C.hot, C.cyan], add: 1, s: 3, g: 8 });
          this.flash(e.x, 1.2, e.z, 7, C.hot, 1, 0.4);
          if (e.kind === 'barrel') this.debris(e.x, 0.4, e.z, 8, 'wood', 0.8, 4);
          break;
        case 'win':
          this.burst(e.x, 0.8, e.z, 24, { v: 4, u: 7, life: 0.7, cs: [C.white, C.white], add: 1, s: 3 });
          break;
        case 'lose':
          this.burst(e.x, 0.8, e.z, 9, { v: 1.4, u: 3, life: 0.9, c: C.ice, s: 4, sh: 2, k: 0.5, g: -2 });
          break;
        case 'curse':
          this.shake(4);
          this.flash(e.x, 1.4, e.z, 10, TC[4]!, 1.5, 0.7);
          for (let i = 0; i < 3; i++) this.g(3, e.x, e.z, 4 + i * 3, TC[4]!, 0.4 + i * 0.18);
          this.burst(e.x, 1.4, e.z, 26, { v: 3, u: 5, life: 1, cs: [TC[4]!, C.white], add: 1, s: 4 });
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
          for (let i = 0; i < 5; i++) this.g(3, e.x, e.z, 8 + i * 7, C.red, 0.5 + i * 0.18);
          this.flash(e.x, 2, e.z, 24, C.red, 1.6, 0.8);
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
    if (S.mates) this.stop = Math.min(this.stop, Math.max(stop0, 0.09));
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
      cb.add(c.x, c.y, c.z, 0, { s: c.s * Math.min(1, u * 3), walk: Math.round(c.a * 3) / 3, acc: c.r, id: ROLE.none });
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
    this.surge(dt);
    k = 0;
    const cy = this.B('crystal', 200);
    for (const c of this.cry) {
      c.t += dt;
      if (c.t > c.life) {
        this.burst(c.x, 0.5, c.z, 5, { v: 4, u: 4, life: 0.45, cs: [C.green, C.ice, C.white], s: 3, s2: 1, g: 10 });
        continue;
      }
      if (c.t > 0) {
        const g = Math.min(1, c.t / 0.16);
        cy.add(c.x, 0, c.z, c.rot, {
          s: c.s * (g < 1 ? g * 1.15 : 1),
          id: ROLE.heal,
          flash: c.t < 0.06 || c.life - c.t < 0.05 ? 1 : 0,
        });
      }
      this.cry[k++] = c;
    }
    this.cry.length = k;
    if (this.cry.length)
      for (let i = 0; i < this.cry.length; i += 9) r.light(this.cry[i].x, 0.8, this.cry[i].z, 3.2, C.green, 0.5);
  }
  setting(S: Sim, dt: number) {
    // props, their lights, drifting snow
    const r = this.r,
      cx = r.cam.x,
      cz = r.cam.z,
      hw = r.aw / PPU / 2 + 3.5,
      hh = r.ah / PPU / (2 * Math.max(0.3, -r.L.uF.value[1])) + 4;
    this.landmark(S, dt);
    this.areas(S, dt);
    for (const p of this.props)
      if (!p.big && Math.abs(p.x - cx) < hw && p.z > cz - hh && p.z < cz + hh + 3) {
        this.pb[p.k].add(p.x, p.y, p.z, p.rot, { s: p.s, seed: p.seed, id: ROLE.prop });
      }
    for (const l of this.plights) r.light(l.x, l.y, l.z, l.r, l.c, l.i * (0.9 + 0.1 * Math.sin(this.t * 3 + l.x)));
    // the snow fills a box the size of the view with no zoom, and repeats past it
    const W = (Math.ceil(r.W / r.P0) + 3) / PPU + 4,
      Hh = (Math.ceil(r.Hh / r.P0) + 3) / PPU / 0.82 + 6,
      n = Math.round(30 + 90 * r.look.snow);
    for (let i = 0; i < n; i++) {
      const a = (i * 0.754877) % 1,
        b = (i * 0.56984) % 1,
        y = 5 - ((this.t * (0.25 + a * 0.4) + b * 7) % 5.2);
      const x = ((((a * W * 7 + this.t * 0.3 + Math.sin(this.t * 0.7 + i) * 0.3 - cx) % W) + W) % W) - W / 2 + cx,
        z = ((((b * Hh * 5 - cz) % Hh) + Hh) % Hh) - Hh / 2 + cz;
      const more = r.wide > 1 ? 1 : 0;
      for (let j = -more; j <= more; j++)
        for (let k = -more; k <= more; k++)
          if (Math.abs(x + j * W - cx) < (W / 2) * r.wide && Math.abs(z + k * Hh - cz) < (Hh / 2) * r.wide)
            r.parts.put(x + j * W, y, z + k * Hh, i % 7 === 0 ? 2 : 1, 0, 0, 0, 0, 0.6, 0.62, 0.65, 0.2 + a * 0.35);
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
      near = Math.hypot(p.x - L.x, p.z - L.z),
      foe = L.k === 'lm_eye' && S.enemies.find(e => e.type === 'gazer' && !e.dead);
    if (L.k === 'lm_eye') {
      // sleeps until someone comes close, then watches them. When it is the boss, its lids are its guard.
      const slain = S.map.lair && S.beacon.state === 'done',
        want = foe ? (foe.shut ? 0 : 1) : near < 15 && !slain ? 1 : 0;
      this.eyeHit = foe && foe.flash > 0 && Math.floor(this.t * 22) % 2 ? 0.5 : 0;
      this.eye = this.eye + (want - this.eye) * (1 - Math.exp(-(foe ? 9 : want ? 2.2 : 1.1) * dt));
      const t = this.t % 5.3,
        blink = t < 0.16 && !foe ? 1 - Math.sin((t / 0.16) * Math.PI) : 1;
      const a = Math.atan2(p.x - L.x, p.z - L.z - 2),
        k = Math.min(1, near / 7);
      this.lookX = this.lookX + (Math.sin(a) * k * 0.55 - this.lookX) * (1 - Math.exp(-5 * dt));
      this.lookY = this.lookY + ((Math.cos(a) * k > 0 ? -0.3 : 0.28) * k - this.lookY) * (1 - Math.exp(-5 * dt));
      this.lid = this.eye * blink;
      if (this.lid > 0.3) r.light(L.x, 2.4 * L.s, L.z + 4.4 * L.s, 8 * L.s, C.red, 1.1 * this.lid);
    }
    if (L.k === 'lm_vent') {
      const t = this.t % 11,
        on = t < 3.2 && !S.heat?.at ? Math.sin((t / 3.2) * Math.PI) : 0;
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
              c: hot ? C.soft : C.smoke,
              s: 3 + ((R() * (hot ? 3 : 6)) | 0),
              s2: hot ? 1 : 10,
              sh: hot ? 0 : 2,
              k: 0.55,
              life: rr(1, 2.2),
              a: hot ? 1 : 0.55,
            });
          }
      }
      if (on && !S.heat?.at) r.light(L.x, 6, L.z + 2, 13, C.soft, 1.5 * on);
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
          { s: q.s, id: foe ? ROLE.boss : ROLE.prop, pa: q.k === 'lm_lids' ? this.lid : 0, flash: L.k === 'lm_eye' ? this.eyeHit : 0 },
        );
      }
  }
  // Currents you can see, and the pool in a warm spring.
  areas(S: Sim, dt: number) {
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
        if (Math.abs(x - cx) > 22 * r.wide || Math.abs(z - cz) > 17 * r.wide) continue;
        const k = M.currentAt(x, z, t, D);
        if (k < 0.1 || M.blocked(x, z)) continue;
        const y = 0.15 + (i % 4) * 0.35,
          l = 0.5 + k * 0.9;
        r.beams.put(x - D.x * l * 1.5, y, z - D.z * l * 1.5, i % 3 ? 1 : 2, x, y, z, 0, 0.62, 0.67, 0.72, 0.3 + 0.4 * k);
      }
    }
    for (const s of M.sites || []) {
      if (Math.abs(s.x - cx) > 22 * r.wide || Math.abs(s.z - cz) > 18 * r.wide) continue;
      if (s.kind === 'spring') {
        r.field(s.x, s.z, 3 + Math.sin(this.t * 2) * 0.08, C.green, 0.55, 1, 1);
        r.light(s.x, 1.2, s.z, 9, C.green, 1.1);
        if (R() < 0.5) {
          const a = R() * TAU,
            d = R() * 2.6;
          this.part(s.x + Math.sin(a) * d, 0.1, s.z + Math.cos(a) * d, {
            vy: rr(1.5, 3),
            g: -0.5,
            d: 0.3,
            c: R() < 0.4 ? C.green : C.ice,
            s: 3,
            s2: 5,
            sh: 2,
            k: 0.5,
            life: rr(0.8, 1.6),
            a: 0.7,
          });
        }
      } else if (s.kind === 'market' && !s.shut) r.light(s.x, 2.4, s.z, 8, C.gold, 0.8);
      else if (s.kind === 'garden') r.light(s.x, 1.8, s.z, 8, C.cyan, 0.7);
      else if (s.kind === 'nest') r.light(s.x, 1.8, s.z, 8, C.red, 0.8);
      else if (s.kind === 'vault') r.light(s.x, 2, s.z, 8, C.gold, 0.8);
    }
    this.vents(S);
    this.perils(S, dt);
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
  /** The vents of the Vent Gardens: a wisp of smoke at rest, a shudder before, and then a pillar of smoke and sparks. */
  vents(S: Sim) {
    const r = this.r,
      h = S.heat;
    for (const v of S.map.vents) {
      const big = v.r > 9,
        on = h?.at === v,
        hot = on && h!.t > WARN,
        top = big ? 6.2 : 0.3;
      if (Math.abs(v.x - r.cam.x) > 22 + v.r || Math.abs(v.z - r.cam.z) > 18 + v.r) continue;
      if (!on) {
        if (!big && R() < 0.12)
          this.part(v.x + rr(-0.3, 0.3), 0.3, v.z + rr(-0.3, 0.3), { vy: rr(0.8, 1.6), g: -0.5, d: 0.4, c: C.smoke, s: 3, s2: 9, sh: 2, k: 0.5, life: rr(1, 2), a: 0.5 });
        continue;
      }
      if (!hot) {
        // pebbles jump, harder and harder
        const k = h!.t / WARN;
        this.shake(0.6 + 2.2 * k);
        for (let i = 0; i < 3; i++) {
          const a = R() * TAU,
            d = Math.sqrt(R()) * v.r;
          this.part(v.x + Math.sin(a) * d, 0.1, v.z + Math.cos(a) * d, { vy: rr(1, 2 + 3 * k), g: 9, d: 0.2, c: R() < 0.3 ? C.soft : C.dust, s: 3, s2: 2, sh: 1, life: 0.5 });
        }
        r.light(v.x, top + 0.8, v.z, 6 + 6 * k, C.red, 0.5 + k);
        continue;
      }
      const left = Math.min(1, (WARN + BURN - h!.t) / 2);
      r.light(v.x, top + 1, v.z, v.r * 1.6, C.red, 1.6 * left);
      for (let i = 0; i < 5 * left; i++) {
        const spark = R() < 0.5,
          a = R() * TAU;
        this.part(v.x + rr(-0.5, 0.5), top, v.z + rr(-0.5, 0.5), {
          vy: spark ? rr(6, 11) : rr(3, 6),
          vx: Math.sin(a) * rr(0.3, spark ? 4 : 1),
          vz: Math.cos(a) * rr(0.3, spark ? 4 : 1),
          g: spark ? 9 : -0.4,
          d: 0.5,
          c: spark ? (R() < 0.5 ? C.red : C.hot) : C.smoke,
          add: spark ? 1 : 0,
          s: spark ? 4 : 7,
          s2: spark ? 1 : 15,
          sh: spark ? 0 : 2,
          k: 0.55,
          life: spark ? rr(0.7, 1.4) : rr(0.8, 1.6),
          a: spark ? 1 : 0.6,
        });
      }
      // flames lick up all over the hot ground, so its edge is easy to see
      for (let i = 0; i < 4 * left; i++) {
        const a = R() * TAU,
          d = (R() < 0.4 ? 0.97 : Math.sqrt(R())) * v.r;
        this.part(v.x + Math.sin(a) * d, 0.1, v.z + Math.cos(a) * d, { vy: rr(1, 2.6), g: -0.5, d: 0.3, c: R() < 0.7 ? C.red : C.hot, add: 1, s: 4, s2: 1, life: rr(0.3, 0.7) });
      }
    }
  }
  /** What the place itself does: see perils.ts. */
  perils(S: Sim, dt: number) {
    const P = S.peril,
      r = this.r;
    if (!P) return;
    if (S.biome === 'shelf' && P.t >= 0) {
      // the whole sea leans one way: specks first, then long streaks along the floor
      const k = pull(P),
        w = P.t < SWELL_WARN ? 0.25 + (0.35 * P.t) / SWELL_WARN : 0.4 + k,
        X = Math.sin(P.a),
        Z = Math.cos(P.a);
      if (k > 0) this.shake(1.2 * k);
      for (let i = 0; i < 9 * w; i++) {
        const x = r.cam.x + rr(-17, 17) * r.wide,
          z = r.cam.z + rr(-13, 13) * r.wide;
        if (S.map.blocked(x, z) || sheltered(S, { x, z }, P.a)) continue;
        const v = rr(7, 10) * (0.5 + 1.3 * k);
        this.part(x, rr(0.1, 1.4), z, { vx: X * v, vz: Z * v, vy: rr(-0.2, 0.4), d: 0.3, c: i % 3 ? C.dust : C.soft, s: 3, s2: 2 + 5 * k, sh: 2, k: 0.5, life: rr(0.3, 0.7), a: 0.8 });
      }
      if (k > 0.05)
        for (let i = 0; i < 70 * r.wide; i++) {
          // fixed to the sea, not to the camera, and broken by whatever stands in the way
          const W = 42 * r.wide,
            wrap = (q: number) => (((q % W) + W) % W) - W / 2,
            n = (i * 0.618) % 1,
            u = wrap(i * 17.3 + this.t * (13 + 9 * n) - r.cam.x * X - r.cam.z * Z),
            v = wrap(i * 7.77 - r.cam.x * Z + r.cam.z * X),
            x = r.cam.x + X * u + Z * v,
            z = r.cam.z + Z * u - X * v,
            l = (1.2 + 2.4 * n) * k;
          if (S.map.blocked(x, z) || sheltered(S, { x, z }, P.a)) continue;
          r.beams.put(x, 0.15 + n, z, i % 5 ? 1 : 2, x + X * l, 0.15 + n, z + Z * l, 0, ...(i % 5 ? C.soft : C.white), 0.35 + 0.5 * k);
        }
    }
    for (const s of P.spots) {
      if (Math.abs(s.x - r.cam.x) > 24 * r.wide || Math.abs(s.z - r.cam.z) > 20 * r.wide) continue;
      switch (S.biome) {
        case 'kelp': {
          const u = Math.min(1, s.t * 4, s.left ? s.left * 1.5 : 1),
            at = this.B('weedbed', 90);
          r.field(s.x, s.z, s.r, s.left ? C.red : C.soft, 0.3 * u, 0, 1);
          for (let i = 0; i < 4; i++) {
            const a = s.a + i * 1.571;
            at.add(s.x + Math.sin(a) * s.r * 0.45, 0, s.z + Math.cos(a) * s.r * 0.45, a, { s: s.r * 0.62 * u, id: s.left ? ROLE.foe : ROLE.prop, seed: s.a + i });
          }
          break;
        }
        case 'ruins': {
          // leans, hangs there for a moment, and comes down at once
          const u = s.on === 1 ? Math.min(1, s.t / FALL) : s.on === 3 ? 1 : 0,
            settle = s.on === 3 && s.t < 0.5 ? 0.03 * Math.exp(-s.t * 9) * Math.abs(Math.sin(s.t * 22)) : 0;
          this.B('toppler', 12).add(s.x, 0, s.z, s.a, { pa: 0.05 * Math.min(1, u * 3) + 0.95 * u ** 5 - settle, id: ROLE.prop });
          if (s.on === 1 ? R() < 0.7 : !s.on && R() < 0.04)
            this.part(s.x + rr(-0.5, 0.5), rr(0.4, 5) * (1 - u ** 5), s.z + 0.5, { vy: 0, vx: rr(-0.5, 0.5), g: 9, c: C.dust, s: 3, s2: 2, sh: 1, life: 0.7 });
          break;
        }
        case 'wreck': {
          if (s.on === 3) break;
          const lit = s.on === 1 && Math.floor(s.t * (6 + 14 * s.t)) % 2;
          this.B('seamine', 16).add(s.x, 0, s.z, s.a, { s: 1 + (s.on ? 0.12 * s.t : 0), id: s.on ? ROLE.foe : ROLE.prop, flash: lit ? 1 : 0 });
          r.light(s.x, 1.4, s.z + 0.4, s.on ? 6 : 2.6, C.red, s.on ? (lit ? 1.6 : 0.5) : 0.35 + 0.2 * Math.sin(this.t * 2.5 + s.a * 9));
          break;
        }
        case 'glass': {
          const on = s.on === 1 || s.on === 2,
            k = s.on === 2 ? 1 : s.on === 1 ? s.t / HUM : 0,
            X = s.x + Math.sin(s.a) * s.len,
            Z = s.z + Math.cos(s.a) * s.len;
          this.B('chime', 12).add(s.x, 0, s.z, s.a, { id: on ? ROLE.foe : ROLE.prop, lx: on ? 0.02 * Math.sin(this.t * 70) : 0, flash: s.on === 1 && s.t < 0.12 ? 1 : 0 });
          r.light(s.x, 2, s.z + 0.3, 4 + 5 * k, on ? C.red : C.ice, 0.5 + 0.9 * k);
          if (on && R() < 0.3 + k * 0.5) {
            const u = R();
            this.part(s.x + (X - s.x) * u, 1, s.z + (Z - s.z) * u, { vx: rr(-1, 1), vz: rr(-1, 1), vy: rr(0.5, 2), c: R() < 0.5 ? C.red : C.hot, add: 1, s: 3, s2: 1, life: 0.4 });
          }
          if (s.on === 2) {
            // knots of light run along it
            for (let i = 0; i < 2; i++) {
              const u = (this.t * 1.4 + i * 0.5) % 1;
              this.part(s.x + (X - s.x) * u, 1, s.z + (Z - s.z) * u, { c: C.white, add: 1, s: 7, s2: 2, life: 0.1 });
            }
            r.light(X, 1, Z, 5, C.red, 1.2);
          }
          break;
        }
        case 'whale': {
          if (s.on === 1) {
            const h = Math.max(0, DROP - s.t) * 15;
            if (h < 11) this.B('carrion', 6).add(s.x, h, s.z, s.x + h * 0.06, { s: 1.35, id: ROLE.foe });
            r.ground.put(s.x, 0.08, s.z, 0, 5.4, 5.4, Math.min(1, s.t / DROP), 12, ...C.dark, 1);
          } else {
            const left = s.on === 3 ? 0 : Math.min(1, FEAST - s.t);
            this.B('carrion', 6).add(s.x, 0, s.z, s.x, { s: 1.35 * (0.6 + 0.4 * left), squash: 0.5 * Math.exp(-s.t * 7), id: ROLE.prop });
            if (left > 0) {
              r.field(s.x, s.z, s.r, C.green, 0.3 * left, 0, 1);
              r.light(s.x, 1, s.z + 0.5, 5, C.green, 0.5 * left);
              if (R() < dt * 16) {
                const a = R() * TAU,
                  d = Math.sqrt(R()) * s.r;
                this.part(s.x + Math.sin(a) * d, 0.2, s.z + Math.cos(a) * d, { vy: rr(0.8, 1.8), c: C.green, s: 3, sh: 2, k: 0.4, life: 1 });
              }
            }
          }
        }
      }
    }
  }
  private peril(S: Sim, e: Extract<GameEvent, { t: 'peril' }>) {
    const { x, z, a = 0, r: n = 0 } = e;
    switch (e.k) {
      case 'bump':
        this.g(3, x, z, 3, C.white, 0.2);
        this.burst(x, 0.8, z, 10, { v: 4, u: 3, life: 0.4, cs: [C.white, C.dust], s: 4, g: 9 });
        break;
      case 'crack':
        this.shake(2);
        this.debris(x, 1.5, z, 6, this.rockRamp(S), 0.5, 3);
        break;
      case 'crash':
        this.shake(8);
        for (let d = 0.5; d < n; d += 0.8) {
          const X = x + Math.sin(a) * d,
            Z = z + Math.cos(a) * d;
          this.debris(X, 0.4, Z, 2, this.rockRamp(S), 0.8, 5);
          this.burst(X, 0.2, Z, 4, { v0: 1, v: 5, u: 2, life: 0.8, cs: [C.dust, C.smoke], s: 6, s2: 12, k: 0.55 });
        }
        break;
      case 'boom':
        this.shake(9);
        this.g(3, x, z, n * 2.3, C.white, 0.35);
        this.g(12, x, z, n * 2.1, C.red, 0.25);
        this.flash(x, 1.5, z, n * 2.6, C.hot, 1.8, 0.25);
        this.debris(x, 0.6, z, 14, 'iron', 0.8, 9);
        this.burst(x, 0.6, z, 34, { v: 9, u: 6, life: 0.9, cs: [C.smoke, C.red, C.hot], s: 7, s2: 13, k: 0.6 });
        break;
      case 'sing':
        this.shake(2.5);
        this.flash(x, 1.5, z, 7, C.white, 1.2, 0.2);
        break;
      case 'thud':
        this.shake(8);
        this.quake(x, z, 5);
        this.g(3, x, z, n * 2.4, C.white, 0.35);
        this.burst(x, 0.3, z, 34, { v0: 2, v: 9, u: 4, life: 0.9, cs: [C.dust, C.soft, C.smoke], s: 6, s2: 12, k: 0.55 });
    }
  }
  gasBits(S: Sim, dt: number) {
    const g = S.gas;
    if (!g.b) return;
    for (let i = 0; i < 20; i++) {
      const x = g.b[0] + R() * (g.b[1] - g.b[0]),
        z = g.b[2] + R() * (g.b[3] - g.b[2]),
        wx = x / 2 - H,
        wz = z / 2 - H;
      if (Math.abs(wx - this.r.cam.x) > 17 * this.r.wide) continue;
      const a = g.at(0, wx, wz),
        b = g.at(1, wx, wz);
      if (a + b > 0.22 && R() < 0.26)
        this.part(wx, 0.3, wz, {
          vy: rr(1.2, 2.6),
          vx: rr(-0.4, 0.4),
          g: -0.5,
          d: 0.3,
          c: b > 0.1 && (b > a || R() < 0.6) ? C.red : C.green,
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
          id: me ? ROLE.me : ROLE.crew,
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
      if (me) {
        if (!(p.mist > 0) && !p.cull) r.ground.put(p.x, 0.07, p.z, 0, 1.7, 1.7, 0, 10, 1, 1, 1, 0.8);
        continue;
      }
      if (Math.abs(p.x - r.cam.x) > 20 * r.wide || Math.abs(p.z - r.cam.z) > 16 * r.wide) continue;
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
      id: p === S.me ? ROLE.me : ROLE.crew,
      walk: p.walk * 1.35,
      mv: clamp(p.moving / 5, 0, 1),
      flash: p.flash > 0.08 ? 1 : 0,
      acc: RI.steel,
    };
    let y = 0,
      // of the body: turned with the swing, thrown back or forward, and a step into it
      twist = 0,
      lean = 0,
      reachOut = 0,
      // which way the body faces
      face = p.rot,
      H1 = this.held.get(p);
    if (!H1) this.held.set(p, (H1 = { pa: 0, pb: 0, pitch: 0, stab: 9 }));
    // the trail, drawn from where the weapon is
    const sweep = (u: number, dir: number, size: number, c: RGB) => {
      if (u > 0 && u < 1.5) r.ground.put(p.x, 1, p.z, p.aim, size, size, u / 1.5, 4, c[0], c[1], c[2], -dir);
    };
    if (p.mist > 0) {
      return;
    }
    if (p.inv > 0.4 && Math.floor(this.t * 16) % 2 && !p.dash) return;
    if (p.cull) {
      this.breach(p, o);
      return;
    }
    const mv = this.move(p);
    mv.gust += dt;
    mv.land += dt;
    if (p.cls === 'anchor') {
      const busy = p.weapon || p.queued || p.swingT > 0 || p.pool,
        rest = busy ? 0 : (this.rest.get(p) ?? 1) + dt;
      this.rest.set(p, rest);
      // held a moment after a swing, then heaved up onto the shoulder
      o.hide = p.weapon ? 1 : rest < 0.12 ? 2 : 0;
      o.pb = Math.max(0, 1 - (rest - 0.12) / 0.2) ** 2;
      const st = Math.max(0, p.swingT);
      if (p.weapon) o.pa = p.pose[0];
      else if (p.queued || st > 0) {
        const c = (p.combo + 2) % 3;
        if (c < 2) {
          const q = heavy(1 - st / HEAVY_T),
            side = c === 0 ? 1 : -1;
          o.pa = side * q.w * 0.78;
          twist = side * q.w * 0.42;
          lean = q.lean;
          sweep(q.trail, side, 7.8, C.ice);
        } else {
          const q = slam(1 - st / SLAM_T);
          o.hide = 3;
          o.pb = q.pitch;
          lean = q.lean * 1.5;
          y = q.hop * 0.75;
          if (q.falling) {
            // the anchor's head, from where it was a frame ago
            const X = Math.sin(p.rot),
              Z = Math.cos(p.rot),
              tip = (a: number): Vec3 => [
                p.x + X * (0.35 + 2.5 * Math.cos(a)),
                Math.max(0.1, y + 1.15 + 2.5 * Math.sin(a)),
                p.z + Z * (0.35 + 2.5 * Math.cos(a)),
              ],
              seg: [Vec3, Vec3][] = [],
              from = Math.min(2.2, H1.pitch);
            for (let i = 0; i < 4; i++)
              seg.push([tip(from + ((q.pitch - from) * i) / 4), tip(from + ((q.pitch - from) * (i + 1)) / 4)]);
            if (from > q.pitch) this.arcs.push({ seg, c: C.ice, life: 0.13, t: 0, w: 7 });
          }
          H1.pitch = q.pitch;
        }
      } else o.pa = o.hide === 2 ? H1.pa : 0;
      if (p.pool) o.pa = (this.t * 9) % 4.19;
    } else if (p.cls === 'marlin') {
      const on = p.swingT > 0,
        end = p.combo === 0,
        q = quick(1 - Math.max(0, p.swingT) / (end ? 0.34 : 0.25)),
        side = p.swingDir || 1;
      face = this.swim(p, o, dt);
      if (on) sweep(q.trail, side, end ? 8.2 : 7, C.soft);
      o.pa =
        p.parry > 0
          ? 0.5
          : p.dash
            ? -0.2
            : on
              ? side * q.w * (end ? 0.95 : 0.8)
              : H1.pa + (-0.12 - H1.pa) * (1 - Math.exp(-11 * dt));
      // laid out along the dash, the blade still goes where the cut does
      if (on && o.swim) o.pa += angDiff(p.aim, face) / 1.5;
      if (on && !o.swim && !(p.parry > 0)) {
        twist = side * q.w * (end ? 0.6 : 0.35);
        lean = q.lean * (end ? 1 : 0.6);
      }
      this.ghosts(p, o, face, dt);
      if (p.evis) {
        r.light(p.x, 1.5, p.z, 9, C.soft, 0.7);
        return;
      }
    } else {
      o.pa = p.gaff ? 0.8 + 0.05 * Math.sin(this.t * 40) : p.pose[0];
      o.pb = p.pose[1];
      if (p.cls === 'mako') {
        // the knife goes back and forth, each cut starting where the last one ended
        if (p.swingT > 0) {
          const q = quick(1 - p.swingT / 0.22),
            side = p.side ? 1 : -1;
          o.pb = side * q.w * 0.75;
          twist = side * q.w * 0.22;
          lean = q.lean * 0.4;
        } else o.pb = H1.pb * Math.exp(-11 * dt);
        H1.stab += dt;
        if (H1.stab < 0.3 && !p.gaff) {
          // driven straight out with the whole body behind it, then drawn back
          const k = 1 - (H1.stab / 0.3) ** 2;
          o.pa = -0.08 * k;
          lean = 1.5 * k;
          reachOut = 0.5 * k;
        } else if (p.gaff) lean = -0.8 * Math.min(1, p.gaff.t * 8);
      }
    }
    if (p.over > 0) {
      r.light(p.x, 1, p.z, 5, C.white, 0.5);
      if (R() < 0.4) this.part(p.x + rr(-0.4, 0.4), rr(0.8, 1.5), p.z, { vy: 2, c: C.white, add: 1, s: 3, s2: 1, life: 0.4 });
    }
    if (p.cls === 'riveter') face = this.roll(p, o, p === S.me, dt);
    else if (p.cls === 'plume' && mv.gust < 0.45) {
      // braced low, thrown back by the blast, then up again
      const k = Math.min(1, mv.gust / 0.03) * (1 - clamp((mv.gust - 0.14) / 0.31, 0, 1) ** 2);
      o.fold = [-0.16 * k, 0.85 * k, 0.3 * k, 0];
      o.pb = 0.12 * k;
      o.mv = (o.mv || 0) * (1 - k);
      lean = -1.1 * k;
      reachOut = -0.12 * k;
    } else if (p.cls === 'brood') {
      // sat on the backs of her crabs while they carry her
      mv.duck = clamp(mv.duck + (p.dash && aboard(p) ? dt / 0.07 : -dt / 0.13), 0, 1);
      const k = mv.duck * mv.duck * (3 - 2 * mv.duck);
      if (k > 0) {
        o.fold = [-0.12 * k, 1.35 * k, 0.25 * k, 0.4 * k];
        o.mv = (o.mv || 0) * (1 - k);
        y += k * (0.72 + 0.07 * Math.sin(this.t * 60));
        lean = 0.7 * k;
      }
      // thrown from the shoulder, or the whole body behind the claw
      const c = p.pose[1];
      if (c > 0.05) {
        twist = 0.9 * c - 0.35;
        lean = 1.2 * c;
        reachOut = 0.3 * c;
      } else if (p.pose[0] > 0.05) {
        twist = -0.35 * p.pose[0];
        lean = 0.6 * p.pose[0];
      }
    } else if (p.cls === 'mako' && mv.land < 0.34) {
      // down on the gaff, then up off it
      const u = clamp((mv.land - 0.08) / 0.26, 0, 1),
        k = 1 - u * u * (3 - 2 * u);
      o.fold = [0.35 * k, 1.1 * k, 0.75 * k, 0];
      o.pa = 0;
      o.mv = (o.mv || 0) * (1 - k);
    }
    if (p.cls === 'mako' || p.cls === 'flare') {
      // turned along the dash, then back to where they aim. duck is how far into that turn
      if (p.dash) mv.rot = Math.atan2(p.dash.x, p.dash.z);
      mv.duck = clamp(mv.duck + (p.dash ? dt / 0.04 : -dt / 0.13), 0, 1);
      face = p.rot + angDiff(mv.rot, p.rot) * mv.duck;
    }
    if (p.dash && p.cls !== 'marlin' && p.cls !== 'riveter') {
      this.part(p.x, 0.9, p.z, { c: C.soft, s: 9, s2: 3, sh: 1, life: 0.22, a: 0.5 });
    }
    if (p.cls === 'anchor') {
      // every step lands
      const step = Math.floor((p.walk * 1.35) / Math.PI);
      if (step !== this.steps.get(p)) {
        this.steps.set(p, step);
        if (p.moving > 3 && !p.dash) {
          for (let i = 0; i < 5; i++)
            this.part(p.x + rr(-0.4, 0.4), 0.15, p.z + rr(-0.2, 0.3), {
              vx: rr(-1.4, 1.4),
              vz: rr(-1.4, 1.4),
              vy: rr(0.3, 1),
              c: C.dust,
              s: 6,
              s2: 2,
              sh: 1,
              a: 0.6,
              d: 3,
              life: 0.45,
            });
          if (p === S.me) this.r.shake = Math.max(this.r.shake, 0.7);
        }
      }
    }
    this.gear(S, p, dt);
    H1.pa = o.pa || 0;
    H1.pb = o.pb || 0;
    const fx = Math.sin(face),
      fz = Math.cos(face),
      step = lean * 0.2 + reachOut;
    o.lx = fx * lean * 0.17;
    o.lz = fz * lean * 0.17;
    o.squash = (o.squash || 0) + Math.abs(lean) * 0.05;
    this.B(p.cls, 40).add(
      p.x + fx * step,
      y,
      p.z + fz * step,
      q32(p.cls === 'marlin' && p.parry > 0 && !p.dash ? this.t * 30 : face + twist),
      o,
    );
    if (p.shield > 0) r.ground.put(p.x, 0.9, p.z, 0, 2.6, 2.6, 0, 10, 1, 1, 1, 1);
    if (S.n('lure')) {
      const x = p.x + Math.sin(p.lureA) * 1.6,
        z = p.z + Math.cos(p.lureA) * 1.6;
      this.B('it_lure', 24).add(x, 1.7, z, p.lureA, { s: 0.9, id: ROLE.crew });
      r.light(x, 1.7, z, 4, C.white, 0.7);
    }
    if (S.n('pilot')) this.pilot(p, dt);
    // hidden: a cloud that goes where you go
    if (S.decoys.length && inked(S, p) && R() < 0.6)
      this.part(p.x + rr(-0.9, 0.9), rr(0, 0.6), p.z + rr(-0.6, 0.6), { vy: 0.3, c: R() < 0.5 ? C.ink : C.dark, s: 5, s2: 9, sh: 1, a: 0.6, life: 0.7 });
    if (S.n('segment') && p.coil >= 1 && R() < 0.25)
      this.arc(
        [p.x + rr(-0.6, 0.6), rr(0.2, 1.8), p.z + rr(-0.6, 0.6)],
        [p.x + rr(-0.6, 0.6), rr(0.2, 1.8), p.z + rr(-0.6, 0.6)],
        C.white,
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
        { id: ROLE.crew },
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
      r.ground.put(p.pool.x, 0.12, p.pool.z, 0, 15, 15, Math.min(1, p.pool.t * 4), 8, 0.8, 0.85, 0.9, 1);
      r.light(p.pool.x, 1, p.pool.z, 9, C.soft, 0.7);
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
  // What a diver has running: stances, crabs, hooks.
  gear(S: Sim, p: Player, dt: number) {
    const r = this.r;
    if (p.heave > 0 && R() < 0.6)
      this.part(p.x + rr(-0.4, 0.4), rr(0.2, 1.4), p.z + rr(-0.4, 0.4), {
        vy: 1.5,
        c: C.soft,
        add: 1,
        s: 5,
        s2: 1,
        life: 0.3,
      });
    if (p.cls === 'flare' && p.pose[0] > 0.3 && !p.dash) {
      const X = Math.sin(p.aim),
        Z = Math.cos(p.aim),
        x = p.x + X * 1.2 + Z * 0.3,
        z = p.z + Z * 1.2 - X * 0.3,
        l = Math.max(0.6, this.reach(S, p, p.aim) - 0.9);
      r.ground.put(x, 1, z, p.aim, 2.5, l, 1, 108, ...C.flame, 1);
      r.parts.put(x, 1, z, 7 + (this.fr % 2) * 2, 0, 5, 0, 1, ...C.white, 1);
    }
    if (p.melt > 0) {
      const low = Math.min(1, 0.3 + p.melt * 3),
        f = 0.8 + 0.2 * Math.sin(this.t * 27);
      // a blaze at the diver's back, and tongues in a ring round everything in reach
      this.flame(p.x, 0.25, p.z - 0.6, 71, (0.85 + 0.15 * f) * low, 0.37, C.flame, 8);
      for (const u of [-1, 1]) this.flame(p.x + u * 1.05, 0, p.z - 0.1, 25, (0.6 + 0.3 * Math.sin(this.t * 8 + u)) * low, 0.5 + u * 0.2, C.flame);
      for (let i = 0; i < 11; i++) {
        const a = (i / 11) * TAU - this.t * 0.7;
        this.flame(p.x + Math.sin(a) * MELT_R, 0, p.z + Math.cos(a) * MELT_R, 15, (0.55 + 0.3 * Math.sin(this.t * 5 + i * 1.7)) * low, i * 0.09, C.flame);
      }
      r.light(p.x, 1.4, p.z, MELT_R + 5, C.hot, 1.1 * low * f);
      r.ground.put(p.x, 0.08, p.z, 0, MELT_R * 2, MELT_R * 2, 0, 10, ...C.hot, 0.8 * low);
      if (R() < dt * 26) {
        const a = R() * TAU,
          d = Math.sqrt(R()) * MELT_R;
        this.part(p.x + Math.sin(a) * d, 0.2, p.z + Math.cos(a) * d, { vy: rr(2, 4), c: C.ice, s: 3, s2: 5, sh: 2, k: 0.5, life: 1, a: 0.8, g: -1 });
      }
    }
    if (p.cls === 'mako') {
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
        this.B('gaffhook', 8).add(h.x, 1, h.z, a, { s: 1.1, id: ROLE.crew });
        r.light(h.x, 1, h.z, 5, C.white, 0.8);
      }
      if (p.gaff && p.gaff.t > 0.22) {
        const u = Math.min(1, (p.gaff.t - 0.22) / 0.7),
          L = 5 + 7.5 * u,
          X = Math.sin(p.aim),
          Z = Math.cos(p.aim),
          c = u >= 1 ? C.white : C.soft;
        if (p === S.me) {
          r.beams.put(p.x + X, 0.1, p.z + Z, 2, p.x + X * L, 0.1, p.z + Z * L, 0, c[0], c[1], c[2], 0.8);
          r.ground.put(p.x + X * L, 0.1, p.z + Z * L, 0, 1.6, 1.6, 0, 10, c[0], c[1], c[2], 1);
        }
        r.light(p.x + X, 1.3, p.z + Z, 3 + 3 * u, c, 0.9);
      }
      const g = p.echo;
      if (g) {
        if (Math.floor(this.t * 24) % 2)
          this.B('mako', 40).add(g.x, 0, g.z, q32(g.a), { s: 1, id: ROLE.crew, ramp: RI.cyan, flash: 0.2 });
        r.light(g.x, 1, g.z, 5, C.soft, 0.9);
        if (g.t > 0) r.ground.put(g.x, 0.07, g.z, 0, 2.6, 2.6, 0, 10, ...C.soft, 0.9);
        else this.part(g.x, 1, g.z, { c: C.soft, s: 12, s2: 3, sh: 1, life: 0.3, a: 0.6 });
      }
    } else if (p.cls === 'brood') {
      this.clutch(p, dt);
    }
  }
  /** Brood's crabs, wherever they are, and the king they make. */
  clutch(p: Player, dt: number) {
    const r = this.r,
      K = p.king,
      up = this.move(p).duck,
      size = K ? 1.1 + 0.6 * K.s : 1,
      // 0 to 1: the heap standing up as the king
      risen = K ? clamp((K.t - KING_FORM * 0.55) / (KING_FORM * 0.45), 0, 1) : 0;
    p.crabs?.forEach((c, n) => {
      const g = Math.min(1, c.age * 4),
        full = c.at === 'on' && c.meal >= FULL;
      let x = c.x,
        y = c.y,
        z = c.z,
        rot = c.rot,
        // how fast it gets from where it was drawn to there
        k = 40,
        s = (c.big ? 0.95 : 0.68) * g,
        busy = 0;
      if (c.at === 'home') {
        const [X, Y, Z] = PERCH[n % PERCH.length]!,
          a = (n / Math.max(1, p.crabs!.length)) * TAU,
          sn = Math.sin(p.rot),
          cs = Math.cos(p.rot),
          way = p.dash ? Math.atan2(p.dash.x, p.dash.z) : p.rot;
        x = p.x + (X * cs + Z * sn) * (1 - up) + Math.sin(a) * 0.55 * up;
        z = p.z + (Z * cs - X * sn) * (1 - up) + Math.cos(a) * 0.45 * up;
        y = Y * (1 - up);
        // crabs run sideways
        rot = p.dash ? way + Math.PI / 2 : p.rot + (Z < 0 ? Math.PI : 0) + X;
        s *= 0.72 + 0.28 * up;
        k = p.dash ? 60 : 26;
        busy = up;
      } else if (c.at === 'on') {
        const e = c.e!,
          fed = Math.min(1, c.meal / FULL);
        y = (e.def.fly ? 0.75 : 0.35) * (e.scale || 1) + (n % 3) * 0.2 + (e.y || 0) + 0.1 * c.bite;
        s *= 1 + 0.45 * fed;
        k = 30;
      } else if (c.at === 'fly') rot = this.t * 26 + n;
      else if (c.at === 'back') {
        y = 0.12 + Math.abs(Math.sin(c.t * 24 + n)) * 0.3;
        rot += Math.PI / 2;
        busy = 1;
        if (R() < dt * 50) this.part(x, 0.2, z, { c: C.dust, s: 6, s2: 2, sh: 1, a: 0.7, life: 0.35 });
        r.beams.put(x - Math.sin(c.rot) * Math.min(1.6, c.t * 20), 0.4, z - Math.cos(c.rot) * Math.min(1.6, c.t * 20), 1, x, 0.4, z, 3, ...C.soft, 0.6);
      } else if (c.at === 'king' && K) {
        // up the heap in a spiral, then clinging to the shell
        const a = n * 2.4 + K.rot,
          top = n < 2,
          d = (top ? 0.35 : 1.0) * size;
        x = K.x + Math.sin(a) * d;
        z = K.z + Math.cos(a) * d - 0.1;
        y = ((top ? 1.32 : 0.8) - 0.55 * (1 - risen) * (top ? 0.4 : 1)) * size;
        rot = a;
        k = K.t < KING_FORM ? 13 : 40;
        s *= 0.95;
        busy = K.t < KING_FORM ? 1 : 0;
      }
      let w = this.perch.get(c);
      if (!w) this.perch.set(c, (w = [x, y, z]));
      const f = Math.hypot(w[0] - x, w[2] - z) > 14 ? 1 : 1 - Math.exp(-k * dt);
      w[0] += (x - w[0]) * f;
      w[1] += (y - w[1]) * f;
      w[2] += (z - w[2]) * f;
      if (Math.abs(w[0] - r.cam.x) > 19 * r.wide || Math.abs(w[2] - r.cam.z) > 16 * r.wide) return;
      const blink = full && Math.floor(this.t * 7 + n * 0.3) % 2;
      this.B('crabling', 80).add(w[0], w[1], w[2], q16(rot), {
        s,
        id: ROLE.crew,
        hide: c.big ? 1 : 0,
        walk: c.walk + busy * this.t * 34,
        mv: c.at === 'walk' || busy ? 1 : c.at === 'on' ? 0.4 : 0.1,
        pa: Math.max(c.bite, c.at === 'fly' ? 1 : 0, c.at === 'down' ? 0.5 + 0.5 * Math.sin(this.t * 9 + n) : 0),
        flash: blink ? 0.7 : 0,
      });
      if (full) r.light(w[0], w[1] + 0.3, w[2], 2.6, C.white, blink ? 0.7 : 0.3);
    });
    // a mark circling her feet for each shell that will take a blow
    for (let i = 0, g = guards(p); i < g; i++) {
      const a = (i / g) * TAU + this.t * 0.9;
      r.parts.put(p.x + Math.sin(a) * 1.15, 0.15, p.z + Math.cos(a) * 1.15, 7, 0, 5, 0, 1, ...C.dark, 1);
      r.parts.put(p.x + Math.sin(a) * 1.15, 0.15, p.z + Math.cos(a) * 1.15, 5, 0, 5, 0, 1, ...C.white, 1);
    }
    if (!K) return;
    r.ground.put(K.x, 0.08, K.z, 0, 2.6 * size, 2.6 * size, 0, 10, ...C.soft, 0.8);
    if (!risen) return;
    const late = KING_T + KING_FORM - K.t,
      // claws up, then down hard
      lift = K.hit > 0 ? Math.min(1, (0.2 - K.hit) / 0.09) * Math.min(1, K.hit / 0.04) : 0;
    this.B('king', 4).add(K.x, 0.12 * lift, K.z, q32(K.rot), {
      s: size * (0.35 + 0.65 * risen),
      id: ROLE.crew,
      walk: K.walk,
      mv: K.hit > 0 ? 0 : 1,
      pa: lift,
      squash: K.t < KING_FORM + 0.25 ? 0.25 * Math.sin((K.t - KING_FORM) * 25) : 0,
      lx: -Math.sin(K.rot) * 0.15 * lift,
      lz: -Math.cos(K.rot) * 0.15 * lift,
      flash: late < 1.2 && Math.floor(late * 8) % 2 ? 0.5 : 0,
    });
    r.light(K.x, 1.8, K.z, 6, C.white, 0.6);
  }
  move(p: Player) {
    let m = this.moves.get(p);
    if (!m) this.moves.set(p, (m = { gust: 9, roll: 9, land: 9, duck: 0, rot: 0 }));
    return m;
  }
  // Undertow: the wave leaves the horn, spreads, and sinks where the gust ends.
  surge(dt: number) {
    this.waves = this.waves.filter(w => (w.t += dt) < 0.42);
    for (const w of this.waves) {
      const u = Math.min(1, w.t / 0.3),
        s = 1.2 + 6.6 * (1 - (1 - u) ** 1.7),
        rise = 0.62 * clamp((w.t - 0.22) / 0.2, 0, 1),
        X = Math.sin(w.a),
        Z = Math.cos(w.a),
        o: CopyOpts = { s, id: ROLE.none, rise };
      this.B('breaker', 8).add(w.x, 0, w.z, w.a, { ...o, ramp: RI.ice });
      this.B('foam', 8).add(w.x, 0, w.z, w.a, {
        ...o,
        id: w.gas > 0.12 ? ROLE.heal : ROLE.none,
        ramp: w.gas > 0.12 ? RI.toxic : RI.white,
      });
      this.r.light(w.x + X * s, 1, w.z + Z * s, 5, w.gas > 0.12 ? C.green : C.ice, 0.7);
      // spray off the lip
      if (R() < dt * 120)
        for (let i = 0; i < 3; i++) {
          const a = w.a + rr(-0.6, 0.6);
          this.part(w.x + Math.sin(a) * s * 1.05, s * 0.16, w.z + Math.cos(a) * s * 1.05, {
            vx: Math.sin(a) * 7,
            vz: Math.cos(a) * 7,
            vy: rr(1, 3.5),
            g: 12,
            c: R() < w.gas ? C.green : C.white,
            s: 4,
            s2: 1,
            life: 0.35,
          });
        }
    }
  }
  // Cull: Mako breaches like a shark, nose up out of the jump, over the top and down on the point of the gaff.
  breach(p: Player, o: CopyOpts) {
    const c = p.cull!,
      far = Math.hypot(c.x - p.x, c.z - p.z),
      face = far > 0.3 ? Math.atan2(c.x - p.x, c.z - p.z) : p.rot,
      now = clamp(1 - c.t / CULL_T, 0, 1),
      top = 2.2 + far * 0.12,
      at = (u: number): Vec3 => [p.x + (c.x - p.x) * u, 4 * top * u * (1 - u), p.z + (c.z - p.z) * u],
      pose = (u: number): CopyOpts => ({
        ...o,
        mv: 0,
        pa: 0,
        pb: 0,
        // the back arches on the way up and closes on the way down
        fold: [-0.75 + 2.2 * u * u * (3 - 2 * u), 0.5 * u, -0.45 + 0.9 * u, 0],
      });
    this.B('mako', 40).add(...at(now), q32(face), pose(now));
    for (let i = 1; i < 4; i++) {
      const u = now - i * 0.13;
      if (u > 0)
        this.B('mako', 40).add(...at(u), q32(face), {
          ...pose(u),
          s: 1 - i * 0.05,
          id: ROLE.none,
          ramp: RI.ice,
          flash: 0.5,
        });
    }
    const q = at(now);
    for (let i = 0; i < 2; i++)
      this.part(q[0] + rr(-0.3, 0.3), q[1] + rr(0.3, 1), q[2] + rr(-0.3, 0.3), {
        vy: rr(-1, 1),
        c: i ? C.soft : C.white,
        g: 9,
        s: 4,
        s2: 1,
        life: 0.35,
      });
  }
  // Riveter's roll: head down, once over along the way he is going, and up with the gun already on target. Returns the way
  // the body faces.
  roll(p: Player, o: CopyOpts, me: boolean, dt: number) {
    const m = this.move(p),
      T = 0.22;
    if (p.dash) {
      if (m.roll > T) m.rot = Math.atan2(p.dash.x, p.dash.z);
      m.roll = clamp(T - p.dash.t, 0, T);
    } else {
      if (m.roll <= T) {
        // the boots come down
        m.roll = T;
        for (let i = 0; i < 9; i++)
          this.part(p.x + rr(-0.4, 0.4), 0.15, p.z + rr(-0.3, 0.3), {
            vx: rr(-2.5, 2.5),
            vz: rr(-2.5, 2.5),
            vy: rr(0.3, 1.5),
            c: C.dust,
            s: 6,
            s2: 2,
            sh: 1,
            a: 0.7,
            d: 3,
            life: 0.45,
          });
        if (me) this.shake(1.6);
      }
      m.roll += dt;
    }
    if (m.roll > T + 0.16) return p.rot;
    const u = m.roll / T,
      over = clamp(u, 0, 1),
      // tucked by a sixth of the way, opening from three quarters on
      tuck = Math.min(1, u / 0.16) * (1 - clamp((u - 0.72) / 0.28, 0, 1) * 0.55) * (1 - clamp((u - 1) / 0.7, 0, 1)),
      turn = clamp((u - 0.7) / 0.3, 0, 1);
    o.fold = [u < 1 ? TAU * (over * 0.75 + 0.25 * over * over * (3 - 2 * over)) : 0, 1.9 * tuck, 1.15 * tuck, tuck];
    o.mv = (o.mv || 0) * (1 - tuck);
    o.pa = 0;
    if (p.dash && R() < dt * 50)
      this.part(p.x + rr(-0.3, 0.3), 0.15, p.z + rr(-0.3, 0.3), {
        vy: rr(0.3, 1),
        c: C.dust,
        s: 6,
        s2: 2,
        sh: 1,
        a: 0.6,
        d: 3,
        life: 0.4,
      });
    return m.rot + angDiff(p.rot, m.rot) * turn;
  }
  // Skewer: Marlin goes flat in a frame or two and kicks along the line of the dash, then glides a moment and finds his feet.
  // Returns the way he faces. Drawing only: he can already walk and cut while he glides.
  swim(p: Player, o: CopyOpts, dt: number) {
    let w = this.swims.get(p);
    if (!w) this.swims.set(p, (w = { rot: p.rot, ph: 0, up: 0, since: 9 }));
    const d = p.dash;
    if (d && d.s) {
      // the first kick starts from the same place each time, and a chained one carries on
      if (w.since > 0.3) w.ph = 0;
      w.rot = Math.atan2(d.x, d.z);
      w.since = 0;
      w.up = Math.min(1, w.up + dt / 0.035);
      w.ph += dt * 44;
      if (R() < dt * 60) this.wake(p, w.rot);
    } else {
      w.since += dt * (p.parry > 0 ? 3 : 1);
      if (w.since > 0.3 || p.evis) return p.rot;
      const u = clamp((w.since - 0.07) / 0.23, 0, 1);
      w.up = 1 - u * u * (3 - 2 * u);
      w.ph += dt * (30 - 16 * u);
      w.rot += angDiff(p.rot, w.rot) * u;
    }
    o.mv = (o.mv || 0) * (1 - w.up);
    o.pb = -0.6 * w.up; // the free arm trails
    // Riptide in the middle of a dash: he corkscrews
    o.swim = [w.up, w.ph, w.up, d && p.parry > 0 ? this.t * 30 : 0];
    return w.rot;
  }
  // Bubbles thrown off the body and left hanging in the dash's wake.
  wake(p: Player, a: number) {
    const X = Math.sin(a),
      Z = Math.cos(a);
    for (let i = 0; i < 3; i++) {
      const back = rr(0, 1.6),
        side = rr(-1, 1);
      this.part(p.x - X * back + Z * side * 0.4, rr(0.5, 1.3), p.z - Z * back - X * side * 0.4, {
        vx: X * 5 + Z * side * 3,
        vz: Z * 5 - X * side * 3,
        vy: rr(0.2, 1),
        c: i ? C.soft : C.white,
        s: 4,
        s2: 1,
        sh: 1,
        a: 0.7,
        d: 4,
        life: rr(0.25, 0.5),
      });
    }
  }
  // After-images, parry guard and the Red tide glow.
  ghosts(p: Player, o: CopyOpts, face: number, dt: number) {
    const r = this.r,
      G = p.gh || (p.gh = []);
    if (this.ev.length) {
      for (const g of this.ev) {
        g.t += dt;
        // darts through on the same stroke as a Skewer
        const u = 1 - (1 - Math.min(1, g.t / 0.1)) ** 2,
          A = g.from || g;
        if (g.t < 0.16)
          this.B(p.cls, 40).add(A.x + (g.x - A.x) * u, 0, A.z + (g.z - A.z) * u, q32(g.rot), {
            s: 1,
            swim: [1, g.t * 44, 1, 0],
            id: ROLE.crew,
            pa: 0.3,
            ramp: g.t < 0.05 ? RI.white : RI.violet,
            flash: g.t < 0.05 ? 1 : 0.3,
          });
      }
      this.ev = this.ev.filter(g => g.t < 0.16);
    }
    for (const g of G) g.t += dt;
    while (G.length && G[0].t > 0.24) G.shift();
    const l = G[G.length - 1],
      // the after-images of a dash all lie on one long wave, so together they draw the path he swam
      left = (x: number, z: number): Ghost => ({
        x,
        z,
        rot: face,
        pa: o.pa,
        swim: o.swim && [o.swim[0], SWIM_K * (x * Math.sin(face) + z * Math.cos(face)), o.swim[2], o.swim[3]],
        t: 0,
      });
    if (
      (p.dash || (p.links > 0 && p.moving > 3)) &&
      (!l || Math.hypot(l.x - p.x, l.z - p.z) > (p.dash ? 0.75 : 0.9)) &&
      G.length < 12
    ) {
      if (p.dash && l && Math.hypot(l.x - p.x, l.z - p.z) < 6) {
        const n = Math.min(3, Math.floor(Math.hypot(l.x - p.x, l.z - p.z) / 0.9));
        for (let i = 1; i < n; i++)
          G.push(left(l.x + ((p.x - l.x) * i) / n, l.z + ((p.z - l.z) * i) / n));
      }
      G.push(left(p.x, p.z));
    }
    G.forEach((g, i) => {
      if (Math.floor(g.t * 60 + i) % 2 && g.t > 0.1) return;
      if (o.swim && Math.hypot(g.x - p.x, g.z - p.z) < 1.1) return; // he is in another part of the stroke: they would tangle
      this.B(p.cls, 40).add(g.x, 0, g.z, q32(g.rot), {
        s: 1 - g.t * 0.9,
        id: ROLE.none,
        pa: g.pa,
        swim: g.swim,
        ramp: g.t < 0.08 ? RI.ice : p.links > 0 ? RI.crimson : RI.violet,
        flash: 0.5,
      });
    });
    if (p.parry > 0) {
      r.ground.put(p.x, 0.9, p.z, 0, 3.8, 3.8, 0, 10, 1, 1, 1, 1);
      r.ground.put(p.x, 0.5, p.z, this.t * 14, 3.4, 3.4, 0.55, 4, 1, 1, 1, 1);
      r.light(p.x, 1, p.z, 4.5, C.soft, 0.9);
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
      if (e.type === 'gazer') this.arms(e); // they reach well past the eye
      if (Math.abs(e.x - r.cam.x) > r.aw / PPU / 2 + 5 || Math.abs(e.z - r.cam.z) > r.ah / PPU / 1.6 + 8) continue;
      if (e.mark > 0 && !e.owner)
        r.field(e.x, e.z, e.r * 1.5 + 0.5, C.red, 0.6 * Math.min(1, e.mark), 1, 0.5);
      if (e.hidden) {
        if (e.type === 'lurker')
          this.B('mound', 8).add(e.x, 0, e.z, 0, {
            s: 1 + 0.12 * Math.sin(this.t * 20),
            acc: RI[this.rockRamp(S)],
            ramp: RI[this.rockRamp(S)],
            id: ROLE.foe,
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
      else if (own.panic! > 0) s *= 1 + 0.07 * Math.sin(this.t * 34 + e.seed * 9);
      const y =
        (e.y || 0) + (e.def.fly && !e.part && e.type !== 'coil' ? Math.sin(this.t * 2.4 + e.seed * 9) * 0.12 : 0);
      // rocked back by the blow, shuddering while time is stopped
      let R1 = this.rock.get(e);
      if (!R1) this.rock.set(e, (R1 = { t: 9, x: 0, z: 0, was: 0 }));
      if (e.flash > R1.was && !e.def.heavy) {
        const l = Math.hypot(e.kx, e.kz),
          d = Math.hypot(e.x - p.x, e.z - p.z) || 1;
        // no knockback to go by: a tick of damage, which only gets a nudge
        R1.x = l > 1.5 ? e.kx / l : ((e.x - p.x) / d) * 0.3;
        R1.z = l > 1.5 ? e.kz / l : ((e.z - p.z) / d) * 0.3;
        R1.t = 0;
      } else R1.t += dt;
      R1.was = e.flash;
      const rk = R1.t < 0.35 ? Math.exp(-R1.t * 11) * Math.cos(R1.t * 17) : 0,
        jit = this.stop > 0 && R1.t < 0.06 ? (this.fr % 4 < 2 ? 0.09 : -0.09) : 0;
      const o: CopyOpts = {
        lx: R1.x * rk * 0.34,
        lz: R1.z * rk * 0.34,
        squash: Math.hypot(R1.x, R1.z) * rk * 0.14,
        s,
        id: el ? el[1] : e.boss || e.part ? ROLE.boss : ROLE.foe,
        acc: RI[el ? el[0] : EN_RAMP[e.type]],
        // frozen solid, or charred until it can catch again
        ramp: fz ? RI.ice : own.ash > 0 ? RI.char : e.type === 'watcher' && e.n ? RI.r7a : -1,
        walk: e.walk,
        mv: clamp(e.speed / 3, 0, 1),
        seed: e.seed,
        pa: e.pose[0],
        pb: e.pose[1],
        // a boss past half health splits open and shows what is inside
        hide: (own.boss && own.hp < own.maxHp * 0.5) || (e.type === 'helmsman' && e.n) ? 1 : 0,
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
      if (e.type !== 'gazer') this.B(e.type, e.type === 'coilseg' ? 80 : 150).add(e.x + jit, y, e.z, q16(e.rot), o);
      if (S.me.cls === 'mako' && prey(e) && e.spawnT <= 0) {
        const h =
            (e.type === 'bathyarch' || e.type === 'gazer' ? 6.6 : e.boss ? 4.6 : e.type === 'shellback' ? 4 : 3) *
              (e.boss ? 1 : s) +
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
            (e.type === 'bathyarch' || e.type === 'gazer' ? 6.4 : e.boss ? 4.4 : e.type === 'shellback' ? 3.3 : 2.3) *
              (e.boss ? 1 : s) +
            y,
          sz = e.boss ? 13 : 9,
          bl = Math.floor(this.t * 9) % 2;
        r.parts.put(e.x, h, e.z, sz + 3, 0, 5, 0, 1, 0.03, 0.04, 0.09, 1);
        r.parts.put(e.x, h, e.z, sz, 0, 5, 0, 1, ...(bl ? C.white : C.red), 1);
        r.ground.put(e.x, 0.08, e.z, 0, e.r * 3 + 1.4, e.r * 3 + 1.4, 0, 10, ...C.red, 1);
      }
      if (e.toxin > 3 && R() < 0.1)
        this.part(e.x + rr(-0.4, 0.4), 1.3, e.z, { vy: 1.6, c: C.green, s: 3, sh: 2, k: 0.4, life: 0.6 });
      if (own.panic! > 0 && e === own && R() < dt * 26) {
        // beads of sweat fly off it, left and right, as it bolts
        const u = R() < 0.5 ? -1 : 1;
        this.part(e.x, 1.7 * s, e.z, { vx: u * rr(2, 4), vz: rr(-1, 1), vy: rr(3, 5), c: C.white, s: 3, g: 12, life: 0.4 });
      }
      if (own.burn > 0) this.flames(S, e, dt);
      else if (own.heat > 0.1 && own.lick && e === own) {
        // the fire next door reaches over, more often the closer it is to catching
        if (R() < dt * (3 + 14 * e.heat)) this.leap(own.lick, e, 1);
        this.flame(e.x, 0.2, e.z, 11, 0.2 + 0.5 * e.heat, e.seed, C.flame);
      } else if (own.ash > 0) {
        if (R() < dt * 5) this.part(e.x + rr(-e.r, e.r), 1, e.z, { vy: rr(0.8, 1.6), c: C.smoke, s: 4, s2: 8, sh: 1, a: 0.6, life: 1 });
        if (R() < dt * 3 * own.ash) this.part(e.x + rr(-e.r, e.r), rr(0.5, 1), e.z + e.r * 0.6, { vy: 0.6, c: C.hot, add: 1, s: 2, life: 0.4 });
      }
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
            1,
            1,
            1,
          );
        }
      if (e.root > 0) r.ground.put(e.x, 0.1, e.z, 0, e.r * 3, e.r * 3, 1, 9, 0.8, 0.86, 0.92, 1);
      if (e.boss && e.shielded > 0) r.ground.put(e.x, 0.9, e.z, 0, e.r * 3.4, e.r * 3.4, 0, 10, 1, 1, 1, 1);
      if (e.type === 'bell') r.light(e.x, 1, e.z, 7, C.red, 0.7 + 0.4 * Math.abs(e.pose[0]));
      if (e.type === 'crab' || e.type === 'mantis') r.light(e.x + Math.sin(e.rot), 2, e.z + Math.cos(e.rot), 5, C.red, 0.5);
      if (e.type === 'jelly') r.light(e.x, 1.2, e.z, 4.5, C.red, 0.5 + e.pose[0]);
      if (e.type === 'angler')
        r.field(e.x + Math.sin(e.rot) * 2.2, e.z + Math.cos(e.rot) * 2.2, 1.6, C.red, 0.5, 1, 0);
      if (e.type === 'angler') r.light(e.x + Math.sin(e.rot) * 2.2, 2.5, e.z + Math.cos(e.rot) * 2.2, 8, C.red, 1.1);
      if (e.type === 'diver') r.light(e.x + Math.sin(e.rot) * 0.5, 1.4, e.z + Math.cos(e.rot) * 0.5, 2.6, C.red, 0.6);
      if (e.type === 'chorister') {
        r.light(e.x, 1.9, e.z, 4.5, C.red, 0.6);
        for (const f of e.links || [])
          if (!f.dead) r.beams.put(e.x, 1.8, e.z, 1, f.x, 1, f.z, 0, ...C.red, 0.6 + 0.3 * Math.sin(this.t * 12));
      }
      if (e.type === 'coil' || (e.part && e.i % 4 === 0))
        r.light(e.x, 1.2, e.z, 4, C.red, e.state === 'rush' ? 1 : 0.45);
      if (e.type === 'bathyarch') {
        r.light(e.x, 3, e.z + 2, 11, C.red, 0.9);
        this.arms(e);
      }
      if (!e.boss && !e.part && e.hp < e.maxHp && e.spawnT <= 0) {
        const w = 0.55 * Math.max(1, e.r),
          h = (e.type === 'shellback' ? 2.9 : 2.1) * s,
          f = clamp(e.hp / e.maxHp, 0, 1);
        r.beams.put(e.x - w - 0.06, h, e.z, 4, e.x + w + 0.06, h, e.z, 0, 0.04, 0.05, 0.1, 1);
        r.beams.put(e.x - w, h, e.z, 2, e.x - w + 2 * w * f, h, e.z, 0, ...C.red, 1);
      }
    }
  }
  /** Fire standing on a spot: one tongue of it, or with sh 8 a whole blaze. size in art pixels, k how fiercely it burns, seed tells one from another. */
  flame(x: number, y: number, z: number, size: number, k: number, seed: number, c: RGB, sh = 7) {
    this.r.parts.put(x, y, z, size, 0, sh, seed, 0, c[0], c[1], c[2], clamp(k, 0, 1));
  }
  /** Fire jumps from one body to another, in an arc. */
  leap(a: Pt, b: Pt, n: number) {
    const T = 0.24;
    for (let i = 0; i < n; i++) {
      const life = T * (1 + i * 0.16),
        dx = b.x - a.x,
        dz = b.z - a.z;
      this.part(a.x, 1.1, a.z, { vx: dx / life, vz: dz / life, vy: 9 * life, g: 18, d: 0, c: C.flame, s: 13 - i, s2: 9, sh: 7, k: R(), life });
      this.part(a.x, 1.1, a.z, { vx: dx / life + rr(-1, 1), vz: dz / life + rr(-1, 1), vy: 9 * life, g: 18, d: 0, c: C.white, add: 1, s: 2, life: life * 1.1 });
    }
  }
  /** How far the torch gets before a wall stops it. */
  reach(S: Sim, p: Pt, a: number) {
    let l = 1;
    while (l < TORCH_LONG && !S.map.blocked(p.x + Math.sin(a) * l, p.z + Math.cos(a) * l)) l += 0.3;
    return Math.min(l, TORCH_LONG);
  }
  /** An enemy on fire: a blaze behind the body and licks at its sides, taller the hotter it burns. */
  flames(S: Sim, e: Enemy, dt: number) {
    const own = e.owner || e,
      heat = own.burnN / 5,
      // it never hides the diver you are steering
      room = clamp((Math.hypot(e.x - S.me.x, e.z - S.me.z) - e.r) / 2.4, 0.35, 1),
      low = Math.min(1, 0.35 + own.burn / 1.5),
      // Plume's gas colors a fire inside it, like salts in a flame. That is all it does.
      c = S.gas.total > 0 && S.gas.at(0, e.x, e.z) > 0.06 ? C.green : C.flame,
      size = 2 * Math.round((e.r * 1.25 + 0.55 + 0.25 * heat) * PPU) + 1,
      k = low * room;
    this.flame(e.x, 0.35, e.z - e.r * 0.55, size, k * (0.45 + 0.55 * heat), e.seed, c, 8);
    for (const u of [-1, 1])
      this.flame(e.x + u * e.r * 0.9, 0, e.z + e.r * 0.5, 2 * Math.round((5 + 3 * heat) * Math.min(2.2, 0.6 + e.r * 0.8)) + 1, k * (0.6 + 0.3 * Math.sin(this.t * 7 + e.seed * 30 + u * 2)), e.seed + u * 0.23, c);
    if (R() < dt * (4 + 6 * heat))
      this.part(e.x + rr(-e.r, e.r), 1.4 * (e.scale || 1), e.z, { vy: rr(2, 3.4), c: C.ice, s: 3, s2: 4, sh: 2, k: 0.5, life: 0.8, a: 0.8, g: -1 });
    if (R() < dt * (3 + 8 * heat))
      this.part(e.x + rr(-e.r, e.r), 1.2, e.z, { vx: rr(-1.5, 1.5), vy: rr(3, 5), vz: rr(-1.5, 1.5), c: C.hot, add: 1, s: 2, life: 0.45 });
    const f = 0.8 + 0.2 * Math.sin(this.t * 23 + e.seed * 40);
    this.r.light(e.x, 1.2, e.z, e.r + 2.4 + 1.4 * heat, C.hot, (0.4 + 0.2 * heat) * low * f);
  }
  /** Flares in the air, lying about, and stuck to things. */
  flares(S: Sim, dt: number) {
    for (const f of S.fire.flares) {
      const u = flight(f),
        x = f.x0 + (f.x - f.x0) * u,
        z = f.z0 + (f.z - f.z0) * u,
        y = lit(f) ? (f.e ? 1.5 : 0.25) : 1 + Math.sin(u * Math.PI) * 1.4,
        k = Math.min(1, 6.25 - f.t) * (0.8 + 0.2 * Math.sin(this.t * 31 + f.x0));
      this.r.light(x, y + 0.4, z, 6.5, C.white, 1.1 * k);
      this.flame(x, y - 0.1, z, 21, 0.85 * k, f.x0 % 1, C.flame);
      this.r.parts.put(x, y, z, 9 + (this.fr % 4 < 2 ? 4 : 0), 0, 6, 0, 1, ...C.white, 1);
      this.r.parts.put(x, y, z, 7, 0, 5, 0, 1, ...C.white, 1);
      if (lit(f)) this.r.ground.put(x, 0.09, z, 0, 3.6, 3.6, 0, 10, ...C.white, 0.7 * k);
      if (R() < dt * 30)
        this.part(x, y, z, { vx: rr(-3, 3), vz: rr(-3, 3), vy: rr(2, 5), c: C.white, add: 1, s: 3, g: 6, life: 0.4 });
      if (R() < dt * 9) this.part(x, y, z, { vy: 2.6, c: C.ice, s: 3, s2: 5, sh: 2, k: 0.5, life: 0.9, g: -1 });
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
      if (a.up) {
        const h = 5.5 * Math.sin(Math.PI * Math.sqrt(post));
        for (let i = 0; i < 9 && h > 0.1; i++) {
          const k = i / 8;
          T.add(a.x + Math.sin(k * 4 + a.x) * 0.5 * k, h * k - 0.3, a.z, 0, { s: 1.5 - k, acc, id: ROLE.boss });
        }
        continue;
      }
      for (let i = 0; i < 15; i++) {
        const k = i / 14,
          d = 2 + k * (u < 1 ? 5 + 3 * u : a.len - 2) * (1 - post * 0.5),
          y = u < 1 ? 0.5 + Math.sin(k * 1.7) * 6.5 * up : 0.45 * (1 - post) - post * 2;
        T.add(a.x + dx * d, y, a.z + dz * d, a.rot, {
          s: 1.45 - k * 1.0,
          acc,
          id: ROLE.boss,
          flash: e.flash > 0 && Math.floor(this.t * 22) % 2 ? 0.5 : 0,
        });
      }
    }
  }
  shots(S: Sim) {
    const r = this.r;
    let li = 0;
    for (const s of S.shots) {
      if (Math.abs(s.x - r.cam.x) > 19 * r.wide || Math.abs(s.z - r.cam.z) > 16 * r.wide) continue;
      switch (s.kind) {
        case 'rivet':
        case 'breach': {
          const big = s.kind === 'breach',
            l = Math.min(big ? 2.6 : 0.9, s.age * s.spd);
          r.beams.put(s.x - Math.sin(s.a) * l, 0.95, s.z - Math.cos(s.a) * l, big ? 5 : 2, s.x, 0.95, s.z, 0, 1, 1, 1, 1);
          if (big) {
            r.light(s.x, 1, s.z, 5, C.white, 0.9);
            this.part(s.x, 0.95, s.z, { c: C.soft, s: 6, s2: 2, sh: 1, life: 0.3, a: 0.6 });
          }
          break;
        }
        case 'wave':
          r.ground.put(s.x - Math.sin(s.a) * 1.5, 0.9, s.z - Math.cos(s.a) * 1.5, s.a, 5, 5, 0.62, 4, 1, 1, 1, 1);
          r.light(s.x, 1, s.z, 4, C.soft, 0.8);
          break;
        case 'harpoon':
          this.B('bolt', 40).add(s.x, 1, s.z, s.a, { s: 0.8, acc: RI.white, id: ROLE.crew });
          if (R() < 0.6) this.part(s.x, 1, s.z, { c: C.white, add: 1, s: 3, life: 0.3 });
          break;
        case 'bolt':
          this.B('bolt', 40).add(s.x, 1, s.z, s.a, { acc: RI.red, id: ROLE.shot });
          r.light(s.x, 1, s.z, 4, C.red, 0.8);
          break;
        case 'wheel':
          this.B('wheel', 24).add(s.x, 0.95, s.z, s.age * 15, { id: ROLE.shot });
          r.light(s.x, 1, s.z, 4, C.red, 0.7);
          if (R() < 0.5) this.part(s.x, 0.9, s.z, { c: C.soft, s: 4, s2: 2, sh: 1, life: 0.3, a: 0.6 });
          break;
        case 'piranha':
          this.B('fish', 60).add(s.x, 0.9, s.z, s.a, { acc: RI.sky, id: ROLE.crew, seed: s.age });
          break;
        case 'flask':
          this.B('flaskp', 20).add(s.x, s.y, s.z, this.t * 12, { id: ROLE.heal });
          r.light(s.x, s.y, s.z, 3, C.green, 0.7);
          if (R() < 0.7) this.part(s.x, s.y, s.z, { c: C.green, s: 3, s2: 1, life: 0.3 });
          break;
        default: {
          const k = SHOT[s.kind] || SPIT,
            pu = 1 + 0.14 * Math.sin(this.t * 18 + s.x);
          this.B('shot', 420).add(s.x, s.lob ? s.y : 0.95, s.z, 0, { s: k[1] * 2 * pu, acc: RI[k[0]], id: s.team === 'e' ? ROLE.shot : ROLE.crew });
          if (li++ < 14 && s.team === 'e')
            r.light(
              s.x,
              1,
              s.z,
              2.3,
              s.kind === 'volt' ? C.red : s.kind === 'ember' ? C.red : s.kind === 'frost' ? C.red : C.red,
              0.5,
            );
        }
      }
    }
  }
  // Attacks about to land: the floor floods red until they do.
  zones(S: Sim) {
    const r = this.r,
      g = r.ground;
    for (const z of S.zones) {
      const c = z.team === 'e' ? C.red : C.white,
        pr = clamp(z.t / z.dur, 0, 1),
        k = 0.5 + 0.3 * pr;
      if (z.shape === 'circle') {
        if (z.fired && z.linger) {
          const f = Math.min(1, (z.linger - z.lt) * 1.5);
          g.put(z.x, 0.1, z.z, 0, z.r * 2.2, z.r * 2.2, f, 5, c[0], c[1], c[2], 1);
          r.field(z.x, z.z, z.r, c, 0.6 * f, 1, 3);
        } else if (z.dur > 0.05) r.field(z.x, z.z, z.r, c, k, pr, 3 + pr);
      } else if (z.shape === 'line') {
        if (z.fired && z.linger) {
          if (z.col !== 'steam') g.put(z.x, 1, z.z, z.rot, z.w, z.len, 1, 107, c[0], c[1], c[2], 1);
          else
            for (let i = 0; i < 9; i++) {
              // boiling water: dense where it leaves the mouth, billowing where it ends
              const u = R(),
                d = 0.6 + u * (z.len - 0.6),
                off = rr(-0.5, 0.5) * z.w * (0.25 + 0.75 * u),
                X = Math.sin(z.rot),
                Z = Math.cos(z.rot);
              this.part(z.x + X * d + Z * off, 1.2 - 0.6 * u, z.z + Z * d - X * off, {
                vx: X * 9,
                vz: Z * 9,
                vy: rr(0, 1.4),
                d: 2,
                c: i % 3 ? C.white : C.soft,
                s: 4 + 4 * u,
                s2: 6 + 9 * u,
                k: 0.25 + 0.4 * u,
                life: rr(0.12, 0.3),
                a: 0.95,
              });
            }
          r.field(z.x, z.z, z.w * 0.9, c, 0.6, 1, 3, z.rot, z.len);
          for (let i = 1; i < 4; i++)
            if (i * 5 < z.len + 3) r.light(z.x + Math.sin(z.rot) * i * 5, 1, z.z + Math.cos(z.rot) * i * 5, 4.5, c, 0.7);
        } else {
          const at = z.track && !z.track.dead ? z.track : z,
            rot = z.track?.la ?? z.rot;
          if (z.thin) g.put(at.x, 0.07, at.z, rot, z.w, z.len, pr, 101, c[0], c[1], c[2], 1);
          else r.field(at.x, at.z, z.w / 2, c, k, pr, 3 + pr, rot, z.len);
        }
      }
    }
  }
  /** The pilot fish: at your shoulder, and off to bite when you use your right-click skill. */
  private pilot(p: Player, dt: number) {
    let f = this.fish.get(p);
    if (!f || Math.hypot(f.x - p.x, f.z - p.z) > 25) this.fish.set(p, (f = { x: p.x, z: p.z, a: 0 }));
    const a = p.rot + 2.3 + Math.sin(this.t * 0.9) * 0.5,
      b = f.to,
      home = { x: p.x + Math.sin(a) * 1.7, z: p.z + Math.cos(a) * 1.7 },
      go = b ?? home,
      dx = go.x - f.x,
      dz = go.z - f.z,
      k = 1 - Math.exp(-(b ? 16 : 5) * dt);
    f.x += dx * k;
    f.z += dz * k;
    f.a = Math.hypot(dx, dz) > 0.5 ? Math.atan2(dx, dz) : p.rot;
    if (b && (b.t += dt) > 0.3) {
      f.to = undefined;
      this.burst(f.x, 1, f.z, 8, { v: 5, u: 3, life: 0.3, cs: [C.white, C.cyan], add: 1, s: 3 });
    }
    this.B('it_pilot', 24).add(f.x, 1.3 + Math.sin(this.t * 2.4) * 0.12, f.z, f.a - Math.PI / 2, { s: 1.2, id: ROLE.crew });
  }
  stuff(S: Sim, dt: number) {
    const r = this.r,
      B = S.beacon;
    for (const d of S.decoys)
      if (d.kind === 'bubble') {
        const u = Math.min(1, d.t * 4); // swells before it pops
        this.B('it_decoy', 24).add(d.p.x, 1.1 + Math.sin(this.t * 4) * 0.1, d.p.z, Math.sin(this.t * 2) * 0.4, { s: 2.6 - 0.6 * u, id: ROLE.crew });
        r.light(d.p.x, 1.2, d.p.z, 5, C.cyan, 0.8);
      }
    this.spikes = this.spikes.filter(q => (q.t += dt) < 0.5);
    for (const q of this.spikes) {
      const u = Math.min(1, q.t / 0.06) * Math.min(1, (0.5 - q.t) / 0.25);
      for (let i = 0; i < 3; i++)
        this.B('spike', 90).add(q.x + Math.sin(q.a + i * 2.1) * q.r * 0.45, -1.2 * (1 - u), q.z + Math.cos(q.a + i * 2.1) * q.r * 0.45, q.a + i, { s: q.r * (1.1 - 0.15 * i), id: ROLE.shot });
    }
    this.lobs = this.lobs.filter(q => (q.t += dt) < 0.8);
    for (const q of this.lobs) {
      const u = Math.min(1, q.t / 0.4),
        x = q.a.x + (q.b.x - q.a.x) * u,
        z = q.a.z + (q.b.z - q.a.z) * u;
      this.B('it_charge', 24).add(x, 0.4 + Math.sin(u * Math.PI) * 2.2, z, this.t * 9, { s: 1.1, id: ROLE.crew, flash: u === 1 && Math.floor(q.t * 16) % 2 ? 1 : 0 });
      r.field(q.b.x, q.b.z, q.r, C.white, 0.3, q.t / 0.8, 2);
    }
    for (const t of S.things) {
      if (Math.abs(t.x - r.cam.x) > 20 * r.wide || Math.abs(t.z - r.cam.z) > 18 * r.wide) continue;
      if (t.used && t.kind === 'barrel') continue;
      const near = S.nearThing === t && !t.used,
        shut = !t.used && S.shut(t);
      const id = t.used || (shut && !near) ? ROLE.prop : near ? ROLE.near : ROLE.thing;
      t.op = (t.op || 0) + ((t.used ? 1 : 0) - (t.op || 0)) * 0.2;
      const rot =
        t.kind === 'trio' || t.kind === 'beacon' || t.kind === 'gate'
          ? 0
          : t.kind === 'chest' || t.kind === 'big'
            ? (t.rot % 1.2) - 0.6
            : t.rot * 0.3;
      const o: CopyOpts = { id, pa: t.op, hide: t.used || shut ? 1 : 0, seed: t.id % 7 };
      if (t.kind === 'gate') {
        o.acc = t.dest === 'surface' ? RI.sky : RI[GATE[t.biome!]];
        r.light(t.x, 1.6, t.z + 1, 8, t.dest === 'surface' ? C.cyan : C.cyan, 1);
      }
      this.B(t.kind, 24).add(t.x, 0, t.z, rot, o);
      // barrels only lose their glow: there are too many for a padlock each
      if (shut && t.kind !== 'barrel') this.B('lock', 24).add(t.x, LOCK_Y[t.kind] ?? 2, t.z, Math.sin(this.t * 1.5) * 0.2, { id: ROLE.gold });
      if (t.kind === 'trio' && !t.used)
        for (let i = 0; i < 3; i++) {
          const sel = near && !shut && S.trioSlot(t) === i;
          this.B(`it_${t.items![i]}`, 24).add(
            t.x + TRIO[i][0],
            1.15 + (sel ? 0.25 : 0) + Math.sin(this.t * 2 + i) * 0.05,
            t.z + TRIO[i][1],
            sel ? this.t * 2 : Math.sin(this.t + i) * 0.4,
            { s: sel ? 1.15 : 0.85, id: sel ? ROLE.near : shut ? ROLE.prop : ROLE.tier + ITEMS[t.items![i]].t },
          );
          if (sel) {
            r.ground.put(t.x + TRIO[i][0], 0.16, t.z + TRIO[i][1], this.t, 2, 2, 0, 10, 1, 0.85, 0.35, 1);
            r.light(t.x + TRIO[i][0], 1.4, t.z + TRIO[i][1] + 0.4, 4, C.gold, 1);
          }
        }
      if ((t.kind === 'swap' || t.kind === 'idol' || t.kind === 'locker') && !t.used)
        this.B(`it_${t.item!}`, 24).add(t.x, t.kind === 'idol' ? 3.35 + Math.sin(this.t * 1.5) * 0.08 : t.kind === 'locker' ? 2.15 : 1.55, t.z, Math.sin(this.t) * 0.5, { s: 0.8, id: shut ? ROLE.prop : ROLE.tier + ITEMS[t.item!].t });
      if (!t.used && !shut) {
        if (t.kind === 'chest') r.light(t.x, 1, t.z + 0.6, 3, C.cyan, 0.55);
        if (t.kind === 'big') r.light(t.x, 1, t.z + 0.8, 4, C.cyan, 0.7);
        if (t.kind === 'legend') r.light(t.x, 1.4, t.z, 7, C.cyan, 1);
        if (t.kind === 'trio') r.light(t.x, 1.2, t.z + 0.6, 4, C.cyan, 0.6);
        if (t.kind === 'clam') r.light(t.x, 0.9, t.z, 3.4, C.cyan, 0.6);
        if (t.kind === 'locker') r.light(t.x, 1.4, t.z + 0.8, 4, TC[5]!, 0.7);
        if (t.kind === 'idol') r.light(t.x, 1.6, t.z + 0.8, 5, TC[4]!, 0.9);
        if (t.kind === 'altar') r.light(t.x, 1.2, t.z, 4.5, C.cyan, 0.8);
        if (t.kind === 'vent') {
          r.light(t.x, 1, t.z, 5, C.soft, 0.8);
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
      if (Math.abs(q.x - r.cam.x) > 19 * r.wide || Math.abs(q.z - r.cam.z) > 16 * r.wide) continue;
      if (q.kind === 'gold') this.B('coin', 260).add(q.x, q.y, q.z, this.t * 6 + q.x, { id: ROLE.gold });
      else {
        const t = ITEMS[q.id].t,
          c = TC[t];
        this.B(`it_${q.id}`, 24).add(q.x, q.y + 0.35 + Math.sin(this.t * 3) * 0.08, q.z, this.t * 2.2, {
          s: 1.05,
          id: ROLE.tier + t,
        });
        r.light(q.x, 1, q.z, 4.5, c, 0.9);
        r.beams.put(q.x, 0.2, q.z, 3, q.x, 3.6 + t, q.z, 0, c[0], c[1], c[2], 0.4);
        r.beams.put(q.x, 0.2, q.z, 1, q.x, 3.2 + t, q.z, 0, 1, 1, 1, 0.5);
        r.field(q.x, q.z, 1.1, c, 0.6, 1, 1);
      }
    }
    const M = S.map.beacon;
    if (B.state === 'charging' && !S.arena) r.field(M.x, M.z, ZONE_R, C.cyan, 0.5, B.charge / CHARGE_TIME, 2);
    else if (B.state === 'over') r.field(M.x, M.z, ZONE_R, C.red, 0.42, B.over / 20, 2);
    // The simulation forgets the sonar once its front has gone by; what it drew takes longer to fade.
    if (S.sonar) this.ping = { x: S.sonar.x, z: S.sonar.z, t: S.sonar.r / 34 };
    else if (this.ping && (this.ping.t += dt) > 4.6) this.ping = null;
    const q = this.ping;
    r.L.uRing.value = q ? [q.x, q.z, q.t, 1] : [0, 0, 0, 0];
  }
  finish() {
    for (const k in this.b) this.b[k].flush();
    for (const k in this.pb) this.pb[k].flush();
  }

  frame(S: Sim, dt: number, aim: Aim) {
    setView(16, 55);
    this.fr++;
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
      // zoomed in there is less room to look ahead before the diver leaves the picture
      const room = Math.min(1, r.P0 / r.P);
      r.cam.x = p.x + this.cox * room;
      const lair = S.beacon.state === 'charging' && S.map.lair,
        pull = lair ? 5 * clamp((24 - Math.hypot(p.x - lair.x, p.z - lair.z)) / 6, 0, 1) : 0;
      this.lean += (pull - this.lean) * (1 - Math.exp(-2.5 * dt));
      r.cam.z = p.z - 0.3 + (this.coz - this.lean) * room;
    }
    this.events(S);
    r.push(p.x, p.z, 1);
    this.setting(S, dt);
    this.stuff(S, dt);
    this.zones(S);
    this.preyCue(S);
    this.foes(S, dt);
    this.shots(S);
    this.flares(S, dt);
    this.crew(S, dt);
    this.gasBits(S, dt);
    this.stepFx(dt);
    const dk = S.mods.includes('dark') ? 0.62 : 1,
      press = Math.min(1, (S.C - 1) / 9),
      black = S.dark > 0 ? 0.35 : 1;
    this.dk += (black - this.dk) * (1 - Math.exp(-3 * dt));
    L.uDark.value = (S.mods.includes('dark') ? 0.3 : r.look.dark || 1) * (1 - press * 0.38) * this.dk;
    L.uLamp.value = [
      p.x + Math.sin(p.rot) * 0.7,
      1.6,
      p.z + Math.cos(p.rot) * 0.7,
      p.dead && !p.down ? 0 : r.look.lamp * dk * (1 - press * 0.22),
    ];
    L.uAim.value = [Math.sin(p.aim), Math.cos(p.aim), 1, 0];
    L.uPress.value = 0.85 + press * 0.75;
    if (!p.dead && aim.show) {
      r.parts.put(aim.ax, 0.8, aim.az, 9, 0, 6, 0, 1, 0.03, 0.05, 0.1, 1);
      r.parts.put(aim.ax, 0.8, aim.az, 7, 0, 6, 0, 1, 1, 1, 0.8, 1);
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
      const hop = on ? Math.max(0, 0.26 - o.since) * 4 : 0,
        sway = Math.sin(this.t * 1.1 + i);
      this.B(k, 40).add(x, Math.sin(Math.min(1, hop) * Math.PI) * 0.35, z, (title ? face : -0.38) + sway * 0.07, {
        s: s * (1 + 0.012 * Math.sin(this.t * 2.2 + i)),
        id: ROLE.me,
        walk: 0,
        mv: 0,
        flash: on && o.since < 0.07 ? 1 : 0,
      });
      {
        const q = title ? 0.32 : 0.55;
        r.light(x - 1.9, 1.7, z + 1.5, title ? 3 : 4.6, C.white, q);
        r.light(x + 1.8, 0.7, z + 0.7, title ? 2.8 : 4.2, C.white, q * 0.6);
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
      if (k === 'flare' && R() < dt * 16)
        this.part(c.x + rr(-0.6, 0.6), rr(1.5, 2.2), c.z - 0.4, { vx: rr(-0.4, 0.4), vy: rr(0.8, 2), c: R() < 0.5 ? C.white : C.hot, add: 1, s: 3, s2: 1, life: 0.9, d: 0.4 });
      if (k === 'plume') {
        if (R() < dt * 7) {
          const a = R() * TAU;
          S.gas.add(0, c.x + Math.sin(a) * 1.5, c.z - 0.5 + Math.cos(a) * 1.1, 0.9, 0.42);
        }
      } else if (R() < dt * 3)
        this.part(c.x + rr(-1.3, 1.3), rr(0.1, 1.2), c.z + rr(-0.8, 0.8), {
          vy: rr(0.3, 0.9),
          c: C.ice,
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
    L.uDark.value = title ? 1.05 : 0.8;
    L.uLamp.value[3] = 0;
    L.uRing.value[3] = 0;
    L.uPress.value = 1;
    r.setGas(S.gas);
    this.finish();
    r.render(this.t, dt);
  }
}
