// The game itself: movement, combat, items, the director, the beacon event. Knows nothing about graphics; it emits events the view draws.
import type {
  Attacker,
  Beacon,
  BiomeId,
  BlastOpts,
  BossId,
  Brain,
  Card,
  Chain,
  ClassId,
  DiffDef,
  DiffId,
  Director,
  Horde,
  EliteId,
  EmitArgs,
  Enemy,
  EnemyId,
  EventOf,
  EventType,
  Flag,
  GameEvent,
  Grave,
  HitOpts,
  Input,
  ItemId,
  ModId,
  ModStat,
  Pickup,
  Player,
  Pt,
  Rng,
  Shot,
  ShotKind,
  ShotSpec,
  Site,
  Spoil,
  Thing,
  ThingKind,
  Zone,
  ZoneSpec,
} from './types';
import { crack, hatch } from './brood';
import {
  CLASSES,
  ENEMIES,
  ELITES,
  ITEMS,
  MODS,
  DIFFS,
  STAGE_BOSSES,
  CLAM,
  LEFTOVER_XP,
  ODDS,
  PRICE_GROWTH,
  PRICES,
  TROPHY,
  type Odds,
  byTier,
  PRESSURE,
  STARTS,
  MIDDLE,
  keysOf,
} from './data';
import { GameMap, rng, under, N, H } from './map';
import { Gas } from './gas';
import { AI, shakeOff, spawnExtras } from './enemies';
import { SKILLS } from './skills';
import { bubble, fooled, ink, stepDecoys, type Decoy } from './decoys';
import { newHeat, stepVents, type Heat } from './vents';
import { disturb, newPeril, stepPeril, type Peril } from './perils';
import { useGear } from './gear';
import { dazzle, newFire, sparks, stepFire, stepPanic, type Fire } from './fire';
import { NAMES, stepKit, clearKit, shelled } from './kits';
import { think, pickName } from './allies';

export const TAU = Math.PI * 2;
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const angDiff = (a: number, b: number) => {
  let d = (a - b) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
};
// scratch for keeping bodies apart
const BODIES: Enemy[] = [],
  SPOTS: number[] = [];
const hyper = (a: number, n: number) => 1 - 1 / (1 + a * n);
const MATE_DMG = 0.75;
export const BLEED = 28,
  REVIVE = 2.6;
export const CHARGE_TIME = 70,
  ZONE_R = 13;
/** Sonar: seconds between pings, how far off enemies hear one, how long they stay marked, and how much more a marked one is hurt. */
export const SONAR_CD = 9,
  EARSHOT = 36,
  MARK_T = 7,
  MARK_HURT = 1.2;

export const TRIO = [
  [0, -1.55],
  [-1.5, 1],
  [1.5, 1],
] as const; // where a salvage pod's three items stand
/** How a run is set up. */
export interface SimOptions {
  cls?: ClassId;
  diff?: DiffId;
  seed?: number;
  start?: BiomeId | null;
  crew?: ClassId[];
}
type GateSpec = { dest: 'surface'; mods: ModId[] } | { dest: 'next' | 'deeper'; biome: BiomeId; mods: ModId[] };
type SpawnOpts = {
  elite?: EliteId | null;
  reward?: number;
  quiet?: Flag;
  hpMul?: number;
  spawnT?: number;
  event?: boolean;
  /** One of a horde: smaller, weaker and worth less. */
  kin?: boolean;
};
const newBrain = (ph: number, tr: number[]): Brain => ({
  ph,
  tr,
  map: null,
  mode: 'with',
  wait: 0,
  stops: 0,
  dest: null,
  last: null,
  T: null,
  t: 0,
  hide: false,
  gather: 0,
  react: 0,
  help: 0,
  way: null,
  wayT: 0,
  wayF: null,
  flow: null,
  sx: 0,
  sz: 0,
  px: null,
  still: 0,
  ang: 0,
  gap: 0,
  swap: 0,
  walk: false,
  pause: 0,
  gl: 0,
  glT: 0,
  grip: 0,
  dir: 0,
  markT: 0,
  mood: '',
});
export class Sim {
  R: Rng;
  diff: DiffDef;
  events: GameEvent[];
  time: number;
  pressTime: number;
  stage: number;
  loop: number;
  kills: number;
  over: 'dead' | 'won' | null;
  killer?: string;
  goldTotal: number;
  dmgTotal: number;
  dt = 0;
  order: BiomeId[];
  seenBiomes: BiomeId[] = [];
  /** You; and whoever is acting right now, which hits, items and skills all read. */
  me: Player;
  p: Player;
  team: Player[];
  mates: number;
  gasOwner: Player;
  // the stage: filled in by loadStage
  biome!: BiomeId;
  mods!: ModId[];
  arena!: boolean;
  map!: GameMap;
  gas!: Gas;
  enemies!: Enemy[];
  shots!: Shot[];
  zones!: Zone[];
  /** Flare's: what is alight, and the flares lying about. */
  fire!: Fire;
  picks!: Pickup[];
  things!: Thing[];
  delayed!: { t: number; fn: () => void; st: number; own: Player }[];
  graves!: Grave[];
  spoils!: Spoil[];
  quakeT!: number;
  stageTime!: number;
  priceC!: number;
  beacon!: Beacon;
  nextId = 1;
  flowT!: number;
  dark!: number;
  sonar!: (Pt & { r: number }) | null;
  sonarCd!: number;
  /** Pings still ringing in the deep. Each one makes the next swarm bigger. */
  loud!: number;
  /** What is coming to the last ping. */
  swarm!: Director | null;
  /** The horde climbing out now, and seconds until the next. */
  horde!: Horde | null;
  hordeT!: number;
  reveal!: Uint8Array;
  revealT!: number;
  dirs!: Director[];
  beaconDir!: Director | null;
  eliteT!: number;
  lastBoss?: BossId;
  nearThing: Thing | null = null;
  decoys: Decoy[] = [];
  /** Eruptions, where there are any. */
  heat: Heat | null = null;
  peril: Peril | null = null;
  /** How far from the beacon its ring reaches. */
  get ring() {
    return ZONE_R;
  }
  private _cur?: Pt;
  // kept here by main.ts for the length of a run
  /** The Bathyarch has been beaten. */
  beat?: boolean;
  metEl?: Partial<Record<EliteId, Flag>>;
  endT?: number;
  constructor({
    cls = 'anchor',
    diff = 'open',
    seed = (Math.random() * 1e9) | 0,
    start = null,
    crew = [],
  }: SimOptions = {}) {
    this.R = rng(seed);
    this.diff = DIFFS.find(d => d.id === diff)!;
    this.events = [];
    this.time = 0;
    this.pressTime = 0;
    this.stage = 0;
    this.loop = 0;
    this.kills = 0;
    this.over = null;
    this.goldTotal = 0;
    this.dmgTotal = 0;
    this.order = MIDDLE;
    this.p = this.me = this.makePlayer(cls);
    this.team = [this.me];
    this.calc();
    this.me.hp = this.me.maxHp;
    for (const k of crew.filter(k => CLASSES[k]).slice(0, 3)) {
      const b = this.makePlayer(k);
      b.brain = newBrain(this.R(), [this.R(), this.R(), this.R()]);
      b.name = pickName(
        this.R,
        this.team.map(q => q.name),
      );
      b.I = { mx: 0, mz: 0, ax: 0, az: 0 };
      this.team.push(b);
      this.as(b, () => {
        this.calc();
        b.hp = b.maxHp;
      });
    }
    this.mates = this.team.length - 1;
    this.gasOwner = this.team.find(q => q.cls === 'plume') || this.me;
    this.loadStage(start || this.R.pick(STARTS), []);
  }
  makePlayer(cls: ClassId): Player {
    const c = CLASSES[cls];
    return {
      cls,
      c,
      x: 0,
      z: 0,
      vx: 0,
      vz: 0,
      r: 0.48,
      rot: 0,
      aim: 0,
      hp: c.hp,
      maxHp: c.hp,
      shield: 0,
      level: 1,
      xp: 0,
      gold: 0,
      items: {},
      itemOrder: [],
      cd: [0, 0, 0, 0],
      ch: [1, 1, cls === 'riveter' ? 2 : 1, 1],
      maxCh: [1, 1, cls === 'riveter' ? 2 : 1, 1],
      inv: 0,
      sinceHurt: 99,
      shot: 0,
      combo: 0,
      swingT: 0,
      buffs: { adrenal: { n: 0, t: 0 }, valve: { n: 0, t: 0 } },
      dash: null,
      pose: [0, 0, 0],
      flash: 0,
      slow: 0,
      walk: 0,
      conch: 0,
      coil: 0,
      tolls: 0,
      clubT: 0,
      whistleT: 0,
      spearT: 0,
      wakeN: 0,
      wakeT: 0,
      bubbleT: 0,
      inkT: 0,
      depth: 0,
      gear: null,
      gearT: 0,
      still: 0,
      lureT: 0,
      lureA: 0,
      moving: 0,
      weapon: null,
      pool: null,
      dead: false,
      down: false,
      downT: 0,
      rev: 0,
      helped: false,
      s: { dmg: 0, as: 1, spd: 0, crit: 0, armor: 0, flat: 0, regen: 0, block: 0, cdr: 1 },
      dealt: 0,
      flow: new Int16Array(0),
      flowed: { at: 0, of: 0, old: false },
      noheal: 0,
      gasT: 0,
      comboT: 0,
      swingDir: 0,
      side: false,
      queued: null,
      hurry: 1,
      steady: 0,
      hot: 0,
      over: 0,
      heave: 0,
      melt: 0,
      meltAt: 0,
      fist: false,
      mist: 0,
      mt: 0,
      parry: 0,
      links: 0,
      linkT: 0,
      linkCd: 0,
      resets: 0,
      evis: 0,
      king: null,
      grey: 0,
      gaff: null,
      hook: null,
      echo: null,
      cull: null,
      name: undefined,
      brain: undefined,
      I: undefined,
      fx: undefined,
      fz: undefined,
      gh: undefined,
      hover: undefined,
      crabs: undefined,
    };
  }
  // Run something as another player: hits, items and skills all read this.p.
  as<T>(q: Player, fn: () => T): T {
    const o = this.p;
    this.p = q;
    try {
      return fn();
    } finally {
      this.p = o;
    }
  }
  get playerFlow() {
    return this.flowTo(this.p);
  }
  /** The way to a diver, from where they stood at the last look. Only worked out once someone asks. */
  flowTo(q: Player) {
    const f = q.flowed;
    if (f.of !== f.at) {
      this.map.flow((f.at % N) + 0.5 - H, Math.floor(f.at / N) + 0.5 - H, q.flow);
      f.of = f.at;
    }
    return q.flow;
  }
  alive() {
    return this.team.filter(q => !q.dead);
  }
  emit<K extends EventType>(t: K, ...[data]: EmitArgs<K>) {
    const d = { ...data, t } as EventOf<K>;
    if (this.p !== this.me) d.al = 1;
    this.events.push(d as GameEvent);
    if (this.events.length > 900) this.events.splice(0, 400);
  }
  n(id: ItemId) {
    return this.p.items[id] || 0;
  }
  roll(ch: number) {
    let k = 1 + this.n('pearl');
    while (k--) if (this.R() < ch) return true;
    return false;
  }

  // ---------- pressure ----------
  // Crew scaling follows Risk of Rain 2: a higher start (0.3 a head), time that bites a little harder (players^0.2),
  // spawn budget times (players + 1) / 2, and bosses with health times the players alive when they appear.
  get players() {
    return this.team ? this.team.length : 1;
  }
  get playerFactor() {
    return 1 + 0.3 * (this.players - 1);
  }
  get C() {
    return (
      (this.playerFactor + (this.diff.d * Math.pow(this.players, 0.2) * this.pressTime) / 60) *
      Math.pow(1.2, this.stage)
    );
  }
  get enemyLevel() {
    return 1 + (this.C - this.playerFactor) / 0.33;
  }
  get pressureName() {
    let r = PRESSURE[0];
    for (const p of PRESSURE) if (this.C >= p[0]) r = p;
    return r[1];
  }
  mod(k: ModStat, d = 1) {
    let v = d;
    for (const m of this.mods) {
      const q = MODS[m][k];
      if (q !== undefined) v = d === 0 ? v + q : v * q;
    }
    return v;
  }

  // ---------- stages ----------
  loadStage(biome: BiomeId, mods: ModId[]) {
    this.biome = biome;
    this.mods = mods;
    const arena = biome === 'hadal';
    this.arena = arena;
    this.map = new GameMap((this.R() * 1e9) | 0, biome, arena, arena && this.loop % 2 === 1);
    this.gas = new Gas(this.map);
    this.enemies = [];
    this.shots = [];
    this.zones = [];
    this.decoys = [];
    this.fire = newFire();
    this.picks = [];
    this.things = [];
    this.delayed = [];
    this.graves = [];
    this.spoils = [];
    this.quakeT = this.map.door ? this.R.range(60, 100) : 0;
    this.stageTime = 0;
    this.priceC = this.C;
    this.beacon = { state: 'idle', charge: 0, over: 0, overN: 0, t: 0 };
    this.flowT = 0;
    this.dark = 0;
    this.sonar = null;
    this.sonarCd = 0;
    this.loud = 0;
    this.swarm = null;
    this.reveal = new Uint8Array(N * N);
    this.revealT = 0;
    const p = this.me;
    this.p = p;
    this.team.forEach((p, i) => {
      const q = i
        ? this.map.freeNear(this.map.spawn.x + Math.sin(i * 2.1) * 2.2, this.map.spawn.z + Math.cos(i * 2.1) * 2.2, 0.3)
        : this.map.spawn;
      p.x = q.x;
      p.z = q.z;
      if (p.dead) {
        p.dead = p.down = false;
        p.hp = p.maxHp * 0.6;
      }
      p.rev = 0;
      p.vx = p.vz = 0;
      p.dash = null;
      p.weapon = null;
      p.pool = null;
      p.inv = 1.5;
      p.fx = p.x;
      p.fz = p.z;
      p.queued = null;
      p.mist = 0;
      p.parry = 0;
      p.links = p.linkT = p.evis = 0;
      p.gaff = p.hook = p.echo = p.cull = null;
      clearKit(p);
      if (p.crabs)
        for (const c of p.crabs) {
          c.x = p.x;
          c.z = p.z;
        }
      p.swingT = 0;
      p.flow = this.map.flow(p.x, p.z);
      const at = this.map.idx(p.x, p.z);
      p.flowed = { at, of: at, old: false };
      if (p.brain) p.brain.T = null;
    });

    this.heat = newHeat(this);
    this.placeThings();
    this.peril = newPeril(this);
    // Directors: one quick, one slow, plus a starting population.
    const k = (this.mod('spawn') * this.diff.spawn * (this.players + 1)) / 2;
    this.horde = null;
    this.hordeT = this.R.range(40, 55) + (this.stage ? 0 : 25);
    this.dirs = [
      { m: 1.3 * k, cr: 10, t: 3, lo: 3.2, hi: 6, w: null },
      { m: 1.15 * k, cr: 0, t: 12, lo: 13, hi: 20, w: null },
    ];
    this.eliteT = this.stage ? 14 : 40;
    this.beaconDir = null;
    if (!arena) {
      let budget = (46 + 22 * this.stage) * this.playerFactor;
      let guard = 0;
      while (budget > 0 && guard++ < 14) {
        const s = this.map.randFloor(this.R, 1.5);
        if (Math.hypot(s.x - p.x, s.z - p.z) < 20) continue;
        const c = this.pickCard(budget, true);
        if (!c) break;
        const cnt = Math.min(4, Math.max(1, Math.floor(budget / c.cost)));
        for (let i = 0; i < cnt && budget > 0; i++) {
          const q = this.map.freeNear(s.x + this.R.range(-2, 2), s.z + this.R.range(-2, 2), 0.3);
          this.spawn(c.id, q.x, q.z, { reward: 0.34, quiet: 1 });
          budget -= c.cost;
        }
      }
    }
    // the ones who live here are here from the start
    for (const v of this.map.vents.slice(0, 3)) {
      const q = this.map.freeNear(v.x + this.R.range(-5, 5), v.z + this.R.range(4, 5.5), 0.6);
      if (Math.hypot(q.x - p.x, q.z - p.z) > 16) this.spawn('boilworm', q.x, q.z, { reward: 0.34, quiet: 1 });
    }
    const here = keysOf(ENEMIES).find(k => ENEMIES[k].home === biome);
    if (here && !arena && biome !== 'vents')
      for (let i = 0, n = 0; i < 40 && n < 3; i++) {
        const q = this.map.randFloor(this.R, 1.5);
        if (Math.hypot(q.x - p.x, q.z - p.z) < 20) continue;
        n++;
        this.spawn(here, q.x, q.z, { reward: 0.34, quiet: 1 });
      }
    this.emit('stage', { biome, mods });
  }
  // ---------- side areas, currents and the sealed cave ----------
  fillSites(T: Thing[], price: (b: number) => number, byTier: (t: number) => ItemId[]) {
    const R = this.R,
      M = this.map,
      put = (s: Site, a: number, d: number, kind: ThingKind, o: Partial<Thing> = {}) => {
        const q = M.freeNear(s.x + Math.sin(a) * d, s.z + Math.cos(a) * d, 0.7),
          t: Thing = {
            id: ++this.nextId,
            kind,
            x: q.x,
            z: q.z,
            r: 0.8,
            used: false,
            seen: false,
            rot: R() * TAU,
            sealed: !!s.shut,
            ...o,
          };
        T.push(t);
        return t;
      };
    for (const s of M.sites || []) {
      s.met = false;
      if (s.kind === 'vault') {
        put(s, 0, 0, 'big', { cost: 0 });
        if (!s.shut) this.guard(s);
      }
      if (s.kind === 'market')
        for (let i = 0; i < 3; i++) put(s, (i * TAU) / 3 + 0.5, 2.7, 'swap', { item: R.pick(byTier(i ? 0 : 1)) });
      if (s.kind === 'garden')
        for (let i = 0; i < 3; i++) put(s, (i * TAU) / 3 + 0.5, 2.6, 'clam', { cost: price(PRICES.clam * 0.65), tries: 0 });
      if (s.kind === 'nest') {
        put(s, 0, 0, 'big', { cost: price(PRICES.big / 2) });
        for (let i = 0; i < Math.round((4 + Math.min(4, this.stage)) * this.playerFactor); i++)
          this.spawnIn(s, i ? 'skitter' : 'spitter', i ? null : 'boiling');
      }
    }
  }
  spawnIn(s: Site, type: EnemyId, elite: EliteId | null) {
    const q = this.map.freeNear(s.x + this.R.range(-3, 3), s.z + this.R.range(-3, 3), 0.3);
    return this.spawn(type, q.x, q.z, { elite, reward: 0.5, quiet: 1 });
  }
  guard(s: Site) {
    const pool: EnemyId[] = ['skitter', 'dart', ...(this.C > 1.6 ? (['puffer', 'spitter'] as const) : [])];
    for (let i = 0; i < 3 + this.mates; i++)
      this.spawnIn(s, this.R.pick(pool), i ? null : this.R.pick(['boiling', 'frigid', 'voltaic']));
  }
  // The rock over the sealed cave gives way.
  quake() {
    const M = this.map,
      d = M.door;
    if (!d) return;
    // until the next look, the old ways are the ones they know
    for (const q of this.team) {
      this.flowTo(q);
      q.flowed.old = true;
    }
    M.openDoor();
    this.gas.rewall();
    const s = d.site;
    for (const t of this.things)
      if (t.sealed) {
        t.sealed = false;
        t.seen = true;
      }
    this.guard(s);
    this.emit('quake', { x: d.x, z: d.z });
  }
  stepArea(dt: number) {
    const M = this.map,
      D = this._cur || (this._cur = { x: 0, z: 0 });
    if (this.quakeT > 0 && (this.quakeT -= dt) <= 0) {
      if (this.enemies.some(e => e.boss)) this.quakeT = 8;
      else this.quake();
    }
    if (M.currents.length) {
      const go = (o: Pt, k: number) => {
        if (M.currentAt(o.x, o.z, this.stageTime, D) > 0) {
          o.x += D.x * k * dt;
          o.z += D.z * k * dt;
          return true;
        }
        return false;
      };
      for (const p of this.team) if (!p.dead && !(p.dash && p.dash.ghost) && go(p, 4.2)) M.collide(p, p.r);
      for (const e of this.enemies)
        if (!e.dead && !e.hidden && !e.owner && !e.boss && !e.def.heavy && go(e, 2.6)) M.collide(e, e.r);
    }
    stepVents(this, dt);
    stepPeril(this, dt);
    for (const s of M.sites || []) {
      if (s.shut) continue;
      for (const p of this.team) {
        if (p.dead) continue;
        if (p === this.me && !s.met && under(p.x - s.x, p.z - s.z, s.r + 0.5)) {
          s.met = true;
          this.emit('site', { kind: s.kind, x: s.x, z: s.z });
        }
        if (s.kind === 'spring' && p.hp < p.maxHp && under(p.x - s.x, p.z - s.z, 3)) this.as(p, () => this.heal(p.maxHp * 0.05 * dt, true));
      }
    }
  }
  placeThings() {
    const M = this.map,
      R = this.R,
      T = this.things,
      add = (kind: ThingKind, o: Partial<Thing> = {}) => {
        for (let i = 0; i < 80; i++) {
          const s = M.randFloor(R, kind === 'trio' ? 2.3 : 1.4);
          if (
            Math.hypot(s.x - M.spawn.x, s.z - M.spawn.z) < 4 ||
            Math.hypot(s.x - M.beacon.x, s.z - M.beacon.z) < 5 ||
            M.vents.some(v => under(v.x - s.x, v.z - s.z, 2.5)) ||
            T.some(t => Math.hypot(t.x - s.x, t.z - s.z) < 5.2)
          )
            continue;
          const t: Thing = {
            id: ++this.nextId,
            kind,
            x: s.x,
            z: s.z,
            r: 0.8,
            used: false,
            seen: false,
            rot: R() * TAU,
            ...o,
          };
          T.push(t);
          return t;
        }
        return null;
      };
    T.push({ id: 1, kind: 'beacon', x: M.beacon.x, z: M.beacon.z, r: 1.3, used: false, seen: this.arena, rot: 0 });
    const loot = this.mod('loot'),
      price = (b: number) => Math.max(1, Math.round(b * Math.pow(this.priceC, PRICE_GROWTH) * this.mod('price')));
    let cr = this.arena ? 95 : Math.round((92 + 12 * Math.min(this.stage, 6)) * loot);
    if (!this.arena) this.fillSites(T, price, byTier);
    if (M.loneClam) add('clam', { cost: price(PRICES.clam), tries: 0 });
    const cards: [kind: ThingKind, cost: number, weight: number][] = [
      ['chest', 15, 50],
      ['trio', 20, 15],
      ['big', 30, 9],
      ['clam', 18, 7],
      ['altar', 18, 6],
      ['swap', 14, 6],
      ['barrel', 2, 26],
      ['vent', 6, 5],
    ];
    let g = 0;
    while (cr > 1 && g++ < 90) {
      let tot = 0;
      for (const c of cards) if (c[1] <= cr) tot += c[2];
      let r = R() * tot,
        c = cards.find(c => c[1] <= cr && (r -= c[2]) <= 0) || cards[6];
      const k = c[0];
      cr -= c[1];
      if (k === 'chest') add(k, { cost: price(PRICES.chest) });
      else if (k === 'big') add(k, { cost: price(PRICES.big) });
      else if (k === 'clam') add(k, { cost: price(PRICES.clam), tries: 0 });
      else if (k === 'barrel') add(k, { r: 0.5 });
      else if (k === 'vent') add(k, { cost: price(PRICES.vent) });
      else if (k === 'trio') {
        const rel = R() >= 0.8,
          b = add(k, { r: 1.7, cost: price(PRICES.trio[rel ? 1 : 0]) });
        if (b) {
          b.items = [0, 1, 2].map(() => R.pick(byTier(rel ? 1 : 0)));
          b.items[1 + ((R() * 2) | 0)] = R.pick(byTier(rel ? 1 : R() < 0.2 ? 1 : 0));
        }
      } else if (k === 'swap') add(k, { item: R.pick(byTier(R() < 0.3 ? 1 : 0)) });
      else add(k);
    }
    // One cursed relic a stage, and never one you already carry.
    const cursed = byTier(4).filter(i => !this.me.items[i]);
    if (!this.arena && cursed.length) add('idol', { item: R.pick(cursed) });
    if (!this.arena) add('locker', { item: R.pick(byTier(5).filter(i => i !== this.me.gear)), cost: price(PRICES.locker) });
    if (this.mod('legend', 0)) add('legend', { cost: price(PRICES.legend) });
    if (this.arena) add('legend', { cost: price(PRICES.legend) });
  }

  // ---------- stats ----------
  calc() {
    const p = this.p,
      c = p.c,
      l = p.level - 1,
      n = (i: ItemId) => this.n(i),
      S = p.s;
    const grow = 1 + 0.3 * l;
    const old = p.maxHp;
    p.maxHp = Math.round((c.hp + 28 * n('bulkhead')) * grow * (n('glass') ? 0.5 : 1));
    if (p.maxHp > old && !p.dead) p.hp += p.maxHp - old;
    p.hp = Math.min(p.hp, p.maxHp);
    const ad = p.buffs.adrenal.n * 0.14,
      va = p.buffs.valve.n * 0.13,
      wh = p.whistleT > 0 ? 0.2 * n('whistle') : 0;
    S.dmg = c.dmg * (1 + 0.2 * l) * (1 + 0.4 * n('crown')) * (1 + 0.05 * n('gauge') * p.depth) * (n('glass') ? 2 : 1) * (p.brain ? MATE_DMG : 1);
    S.as = 1 + 0.13 * n('bearings') + ad + va + wh;
    S.spd = c.spd * (1 + 0.12 * n('flippers') + ad + wh) * this.modSafe('swift');
    S.crit = 0.01 + 0.09 * n('coral') + (n('valve') ? 0.05 : 0) + (n('cell') ? 0.08 : 0) + (n('mirror') ? 0.1 : 0);
    S.armor = c.armor + 20 * n('sponge');
    S.flat = 4 * n('barnacle') * (1 + 0.14 * l);
    S.regen = 1 + 0.2 * l;
    S.block = hyper(0.115, n('scales'));
    S.cdr = Math.pow(0.82, n('chamber')) * (n('watch') ? 0.5 : 1);
    p.maxCh[1] = 1 + n('spare');
    p.maxCh[2] = n('ballast') ? 0 : p.cls === 'riveter' ? 2 : 1;
  }
  modSafe(k: ModStat) {
    return this.mods ? this.mod(k) : 1;
  }
  xpNeed(l: number) {
    return Math.round(26 * Math.pow(1.52, l - 1));
  }
  // Marlin's openings: a finisher leaves an enemy open for four seconds; the next strike spends it.
  wounds(e: Enemy) {
    return e.wd && e.wdT > this.time ? 1 : 0;
  }
  wound(e: Enemy) {
    const r = e.owner || e;
    if (r.dead) return;
    if (this.p === this.me) r.sMe = this.time + 4;
    if (!this.wounds(r)) this.emit('ripe', { x: r.x, z: r.z, r: r.r });
    r.wd = 1;
    r.wdT = this.time + 4;
  }
  // Spots where something died in the last moment, touched by a dash from a to b. Each counts once.
  claimGraves(a: Pt, b: Pt, w: number) {
    const dx = b.x - a.x,
      dz = b.z - a.z,
      l = dx * dx + dz * dz || 1,
      hit = (g: Grave) => {
        const t = Math.max(0, Math.min(1, ((g.x - a.x) * dx + (g.z - a.z) * dz) / l));
        return g.t > this.time && Math.hypot(g.x - a.x - dx * t, g.z - a.z - dz * t) < g.r + w;
      },
      n = this.graves.filter(hit).length;
    if (n) this.graves = this.graves.filter(g => !hit(g));
    return n;
  }
  // A bot leaves alone the stacks you are building when you both play the same diver.
  yours(e: Enemy) {
    return this.p !== this.me && this.p.cls === this.me.cls && !this.me.dead && e.sMe > this.time;
  }
  skewerReset() {
    const p = this.p;
    p.ch[2] = p.maxCh[2];
    p.cd[2] = 0;
    p.links = 0;
    p.linkT = 0;
    p.resets = (p.resets || 0) + 1;
    this.heal(p.maxHp * 0.01 + 1, true);
    this.emit('refund', { x: p.x, z: p.z });
  }
  gainXp(v: number) {
    const p = this.p;
    p.xp += v;
    while (p.xp >= this.xpNeed(p.level)) {
      p.xp -= this.xpNeed(p.level);
      p.level++;
      this.calc();
      if (!p.dead && !this.n('heart')) p.hp = Math.min(p.maxHp, p.hp + p.maxHp * 0.2);
      this.emit('level', { x: p.x, z: p.z });
    }
  }
  give(id: ItemId, solo?: boolean) {
    const p = this.p;
    if (p === this.me && !solo && ITEMS[id].t < 4)
      for (const b of this.team)
        if (b !== p)
          this.as(b, () =>
            this.give(
              this.R.pick(
                byTier(ITEMS[id].t)
                  .filter(i => i !== 'doubloon' && i !== 'crown' && i !== 'whistle')
                  .concat(ITEMS[id].t === 3 ? ['plate'] : []),
              ),
            ),
          );
    this.addItem(id);
  }
  addItem(id: ItemId) {
    const p = this.p,
      had = p.items[id] || 0;
    if (!had) p.itemOrder.push(id);
    p.items[id] = had + 1;
    this.calc();
    this.emit('item', { id });
  }
  /** Lose one copy. Stats are left to the caller. */
  takeItem(id: ItemId) {
    const p = this.p,
      left = this.n(id) - 1;
    if (left > 0) p.items[id] = left;
    else {
      delete p.items[id];
      p.itemOrder = p.itemOrder.filter(i => i !== id);
    }
  }
  /** With a Borrowed Heart only what a kill gives (`fed`) counts. */
  heal(v: number, quiet?: boolean, fed?: boolean) {
    const p = this.p;
    if (p.dead || v <= 0 || (!fed && this.n('heart'))) return;
    const a = Math.min(v, p.maxHp - p.hp);
    p.hp += a;
    if (a >= 1 && !quiet) this.emit('heal', { x: p.x, z: p.z, v: a });
  }

  // ---------- damage ----------
  hurt(raw: number, src?: Attacker | null, o: { dot?: Flag; by?: string } = {}) {
    const p = this.p;
    if (p.dead || this.over) return false;
    if (p.inv > 0) return false;
    const S = p.s;
    if (S.block && this.R() < S.block) {
      this.emit('block', { x: p.x, z: p.z });
      return false;
    }
    if (!o.dot && crack(this, p)) return false;
    let d = (raw * this.diff.hurt * 100) / (100 + S.armor);
    if (!o.dot) d = Math.max(1, d - S.flat);
    if (p.cls === 'anchor' && p.pool) d *= 0.7;
    if (this.braced(p)) d *= 0.4;
    if (src) d *= dazzle(this, src);
    if (!o.dot && this.n('ledger')) p.gold -= Math.floor(p.gold * 0.15);
    d *= 1 - shelled(p);
    const full = p.hp > p.maxHp * 0.9;
    if (p.shield > 0) {
      const a = Math.min(p.shield, d);
      p.shield -= a;
      d -= a;
    }
    if (full) d = Math.min(d, p.maxHp * 0.88);
    if (p.cls === 'mako') p.grey = Math.min(p.maxHp * 0.4, (p.grey || 0) + d * 0.5);
    p.hp -= d;
    p.flash = 0.16;
    if (!o.dot) {
      p.sinceHurt = 0;
      p.steady = 0;
      p.inv = Math.max(p.inv, 0.12);
      this.emit('hurt', { x: p.x, z: p.z, v: d, big: d > p.maxHp * 0.2 });
    } else {
      p.sinceHurt = Math.min(p.sinceHurt, 2);
      this.emit('hurtdot', { v: d });
    }
    if (src && src.elite === 'frigid' && !o.dot) p.slow = Math.max(p.slow, 1.6);
    if (src && src.elite === 'abyssal' && !o.dot) p.noheal = 4;
    const u = this.n('urchin');
    if (u && !o.dot) {
      const k = 5 + 5 * u;
      for (let i = 0; i < k; i++)
        this.shoot({
          x: p.x,
          z: p.z,
          a: (i / k) * TAU,
          spd: 15,
          dmg: S.dmg * 2.2,
          r: 0.3,
          life: 0.55,
          kind: 'spine',
          proc: 0.3,
          chain: { urchin: 1 },
        });
    }
    if (p.hp > 0) ink(this, p);
    if (p.hp <= 0) {
      if (this.n('lung')) {
        this.takeItem('lung');
        p.hp = p.maxHp;
        p.inv = 3;
        this.emit('revive', { x: p.x, z: p.z });
        this.blast(p.x, p.z, 8, S.dmg * 8, { proc: 0 });
      } else {
        p.hp = 0;
        p.dead = true;
        p.weapon = p.dash = p.pool = p.queued = null;
        p.gaff = p.hook = p.echo = p.cull = null;
        clearKit(p);
        p.grey = 0;
        p.evis = p.links = p.linkT = p.parry = p.mist = p.swingT = 0;
        const alone = !this.alive().length,
          by = src
            ? (src.elite ? ELITES[src.elite].name + ' ' : '') + (ENEMIES[src.type]?.name || 'The deep')
            : o.by || 'The deep';
        if (p === this.me || alone) this.killer = by;
        if (alone) {
          this.over = 'dead';
          this.emit('died', { x: this.me.x, z: this.me.z });
        } else {
          p.down = true;
          p.downT = BLEED;
          p.rev = 0;
          this.emit('down', { x: p.x, z: p.z, who: p });
        }
      }
    }
    return true;
  }
  /** Standing still under a Dead Man's Ballast. */
  braced(p: Player) {
    return !!p.items.ballast && p.still > 0.35;
  }
  // Knocked-down divers: anyone alive standing close brings them back.
  stepDown(dt: number) {
    for (const p of this.team) {
      if (!p.down) continue;
      const h = this.team.filter(q => !q.dead && Math.hypot(q.x - p.x, q.z - p.z) < 2.3).length;
      if (h) {
        p.rev += (dt / REVIVE) * (1 + (h - 1) * 0.4);
        p.helped = true;
      } else {
        p.rev = Math.max(0, p.rev - dt * 0.25);
        p.helped = false;
        p.downT -= dt;
      }
      if (p.rev >= 1) {
        p.dead = p.down = false;
        p.rev = 0;
        p.hp = p.maxHp * 0.45;
        p.inv = 2;
        this.as(p, () => this.blast(p.x, p.z, 4, p.s.dmg * 2, { proc: 0, stun: 0.8, quiet: 1 }));
        this.emit('raised', { x: p.x, z: p.z, who: p });
      } else if (p.downT <= 0) {
        p.down = false;
        if (p === this.me) {
          this.over = 'dead';
          this.emit('died', { x: p.x, z: p.z });
          return;
        }
        this.emit('gone', { x: p.x, z: p.z, who: p });
      }
    }
  }
  // Hit an enemy. o: proc (item trigger multiplier), chain (items already used in this chain), nocrit, dir, stun
  hit(e: Enemy, dmg: number, o: HitOpts = {}): number {
    if (e.owner) {
      const own = e.owner;
      e.flash = 0.1;
      if (own.dead) return 0;
      return this.hit(own, dmg, { ...o, at: e });
    }
    if (e.dead || (e.spawnT > 0 && !e.boss) || e.hidden) return 0;
    if (e.shut) {
      if (!o.dot) this.emit('clank', { x: e.x, z: e.z + e.r * 0.8 });
      return 0;
    }
    const p = this.p,
      S = p.s,
      proc = o.proc ?? 1;
    let d = dmg;
    const at = o.at || e;
    if (e.hp > e.maxHp * 0.9 && this.n('bell') && !o.dot) d *= 1 + 0.6 * this.n('bell');
    const from = o.from || p,
      dist = Math.hypot(at.x - from.x, at.z - from.z);
    if (dist < 5.5 && this.n('knife')) d *= 1 + 0.18 * this.n('knife');
    let k: number;
    if ((k = this.n('compass')) && (e.boss || e.elite)) d *= 1 + 0.14 * k;
    if ((k = this.n('icepick')) && (e.frozen > 0 || e.stun > 0 || e.root > 0 || e.chill > 0)) d *= 1 + 0.6 * k;
    if ((k = this.n('shoal')) && !o.dot) d *= 1 + 0.05 * k * this.crowd(e, 4, 5, e);
    if (this.n('tide') && !o.dot) d *= 1 + 0.04 * this.crowd(p, 10, 20);
    if (this.braced(p)) d *= 1.4;
    if ((k = this.n('limpet')) && proc > 0) {
      d *= 1 + 0.04 * Math.min(15 * k, e.limpet || 0);
      e.limpet = (e.limpet || 0) + 1;
    }
    if (!o.dot && proc > 0 && p.clubT <= 0 && this.n('club')) {
      p.clubT = 5;
      d += S.dmg * 5 * this.n('club');
      this.emit('slam', { x: at.x, z: at.z, r: 1.6 });
    }
    if (e.boss && this.n('tooth')) d *= 1 + 0.2 * this.n('tooth');
    if (e.mark > 0) d *= MARK_HURT;
    // Flare's fire gets nothing from Plume's toxin: the two never need each other
    if (e.toxin && o.kind !== 'burn') d *= 1 + Math.min(e.toxin, 20) * 0.02;
    if (e.shielded > 0) d *= 0.5;
    if (
      e.type === 'shellback' &&
      o.dir !== undefined &&
      e.stun <= 0 &&
      e.frozen <= 0 &&
      Math.abs(angDiff(o.dir + Math.PI, e.rot)) < 1.05
    ) {
      d *= 0.3;
      this.emit('clank', { x: at.x, z: at.z });
    }
    let crit = false;
    if (!o.nocrit && S.crit > 0 && this.roll(S.crit)) {
      crit = true;
      d *= this.n('mirror') ? 2 + this.n('mirror') : 2;
      const v = this.n('valve');
      if (v) {
        const b = p.buffs.valve;
        b.n = Math.min(1 + 2 * v, b.n + 1);
        b.t = 3;
        this.calc();
      }
    }
    e.hp -= d;
    p.dealt = (p.dealt || 0) + Math.min(d, Math.max(0, e.hp + d));
    if (p === this.me) this.dmgTotal += d;
    // fire is bright enough without the enemy blinking under it
    if (o.kind !== 'burn') e.flash = 0.09;
    e.awake = true;
    {
      let v = d,
        show = true;
      if (o.kind === 'gas') {
        e.gv = (e.gv || 0) + d;
        e.gn = (e.gn || 0) + 1;
        if (e.gn % 3) show = false;
        else {
          v = e.gv;
          e.gv = 0;
        }
      } else if (o.kind === 'burn') {
        // one number for the torch and the fire together, each time the fire hurts
        e.burnV += d;
        if (!o.dot) show = false;
        else {
          v = e.burnV;
          e.burnV = 0;
        }
      }
      if (show)
        this.emit('hit', {
          x: at.x,
          z: at.z,
          v,
          crit,
          dot: o.dot,
          y: (e.def.fly ? 1.5 : 1) * (e.scale || 1),
          kind: o.kind,
        });
    }
    if (o.kb && !e.def.heavy) {
      e.kx += Math.sin(o.dir || 0) * o.kb;
      e.kz += Math.cos(o.dir || 0) * o.kb;
    }
    if (o.stun) {
      if (!e.boss) e.stun = Math.max(e.stun, o.stun);
    }
    if (proc > 0) this.onHit(e, at, d, proc, o.chain || {});
    if (crit && proc > 0 && (k = this.n('cell')) && !o.chain?.cell)
      this.arc(at, d * 1.2, 1 + 2 * k, 7, { ...o.chain, cell: 1 });
    const tooth = this.n('tooth');
    if (!e.boss && tooth && e.hp > 0 && e.hp < e.maxHp * hyper(0.15, tooth)) {
      e.hp = 0;
      this.emit('execute', { x: e.x, z: e.z });
    }
    if (e.hp <= 0 && !e.dead) this.kill(e);
    return d;
  }
  /** How many enemies are within r of a spot, counting up to max. */
  crowd(q: Pt, r: number, max: number, not?: Enemy) {
    let c = 0;
    for (const f of this.enemies)
      if (f !== not && !f.dead && !f.hidden && !f.owner && under(f.x - q.x, f.z - q.z, r) && ++c >= max) break;
    return c;
  }
  corrode(e: Enemy, at: Pt) {
    e.dots.push({ dps: this.p.s.dmg * 0.8, t: 3, own: this.p });
    this.emit('rust', { x: at.x, z: at.z });
  }
  onHit(e: Enemy, at: Enemy, d: number, proc: number, chain: Chain) {
    const p = this.p,
      S = p.s,
      n = (i: ItemId) => this.n(i),
      use = (k: ItemId): Chain => ({ ...chain, [k]: 1 });
    let k: number;
    if (n('leech')) this.heal(2 * n('leech') * proc, true);
    if ((k = n('rust')) && this.roll(0.12 * k * proc)) this.corrode(e, at);
    if (n('spores') && this.roll(0.2 * proc)) this.corrode(e, at);
    if (n('icepick') && this.roll(0.1 * proc)) e.chill = Math.max(e.chill, 3);
    if ((k = n('roe')) && !chain.roe && this.roll(hyper(0.11, k) * proc)) {
      if (e.boss) e.chill = 2;
      else e.frozen = Math.max(e.frozen, 1.4);
      this.emit('freeze', { x: at.x, z: at.z });
    }
    if ((k = n('eel')) && !chain.eel && this.roll(0.25 * proc)) this.arc(at, d * 1.5, 1 + 2 * k, 7.5, use('eel'));
    if ((k = n('harpoon')) && !chain.harpoon && this.roll(0.15 * proc))
      this.shoot({
        x: p.x,
        z: p.z,
        a: this.R() * TAU,
        spd: 17,
        dmg: d * 2.6 * k,
        r: 0.5,
        life: 3,
        kind: 'harpoon',
        proc: 0.8,
        homing: 9,
        target: e,
        chain: use('harpoon'),
        yank: 1,
      });
    if ((k = n('eye')) && !chain.eye && this.roll(0.08 * proc)) {
      const x = at.x,
        z = at.z,
        c = use('eye');
      this.emit('implode', { x, z, r: 6 });
      for (const f of this.enemies)
        if (!f.def.heavy && Math.hypot(f.x - x, f.z - z) < 6.5) {
          f.kx += (x - f.x) * 4.2;
          f.kz += (z - f.z) * 4.2;
        }
      this.gas.swirl(x, z, 6, 2, 9);
      this.after(0.32, () => this.blast(x, z, 4, S.dmg * 3.2 * k, { proc: 0.4, chain: c }));
    }
    if ((k = n('conch')) && !chain.conch) {
      p.conch += proc;
      if (p.conch >= 10) {
        p.conch = 0;
        this.emit('conch', { x: at.x, z: at.z, r: 5.5 });
        this.blast(at.x, at.z, 5.5, S.dmg * 4.5 * k, { proc: 0.3, chain: use('conch'), quiet: 1 });
      }
    }
    if ((k = n('clapper')) && !chain.clapper && ++p.tolls >= 12) {
      p.tolls = 0;
      this.emit('sfx', { k: 'toll', x: at.x, z: at.z });
      this.blast(at.x, at.z, 5, S.dmg * 3 * k, { proc: 0.4, chain: use('clapper'), stun: 0.6 });
    }
    if ((k = n('segment')) && !chain.segment && p.coil >= 1) {
      p.coil = 0;
      this.emit('zap', { x: at.x, z: at.z, r: 4.5 });
      this.blast(at.x, at.z, 4.5, S.dmg * (1 + 4 * k), { proc: 0.5, chain: use('segment'), quiet: 1 });
    }
  }
  arc(from: Enemy, dmg: number, count: number, range: number, chain: Chain, proc = 0.25) {
    const seen = new Set([from.owner || from]);
    let c = from;
    for (let i = 0; i < count; i++) {
      let b: Enemy | null = null,
        bd = range;
      for (const f of this.enemies) {
        const root = f.owner || f;
        if (f.dead || seen.has(root) || f.hidden || f.spawnT > 0) continue;
        const d = Math.hypot(f.x - c.x, f.z - c.z);
        if (d < bd) {
          bd = d;
          b = f;
        }
      }
      if (!b) break;
      seen.add(b.owner || b);
      this.emit('arc', { a: [c.x, 1, c.z], b: [b.x, 1, b.z] });
      this.hit(b, dmg, { proc, chain, kind: 'arc' });
      c = b;
    }
  }
  // Area damage; multi-part bosses take it once.
  blast(x: number, z: number, r: number, dmg: number, o: BlastOpts = {}) {
    const seen = new Set<Enemy>();
    let c = 0;
    for (const e of [...this.enemies]) {
      const root = e.owner || e;
      if (e.dead || seen.has(root)) continue;
      if (under(e.x - x, e.z - z, r + e.r)) {
        seen.add(root);
        if (this.hit(e, dmg, { ...o, dir: Math.atan2(e.x - x, e.z - z) })) c++;
      }
    }
    if (!o.quiet) this.emit('blast', { x, z, r, col: o.col });
    this.gas.burst(x, z, r * 1.4, 7);
    disturb(this, x, z, r);
    return c;
  }
  dirTo(e: Pt, t: Pt) {
    return Math.atan2(t.x - e.x, t.z - e.z);
  }
  kill(e: Enemy) {
    if (e.boss && e.elite === 'abyssal' && !e.twice) {
      // up again, with nothing left to lose
      e.twice = 1;
      e.hp = e.maxHp * 0.35;
      this.emit('phase', { x: e.x, z: e.z, n: 3, who: e.type, twice: 1 });
      for (let i = 0; i < 24; i++) this.enemyShot(e, (i / 24) * TAU, 5, 0.5, 'lure');
      return;
    }
    e.dead = true;
    e.hp = 0;
    this.kills++;
    const p = this.p,
      S = p.s,
      n = (i: ItemId) => this.n(i),
      rew = e.value * e.reward;
    const gold =
      ((2 * this.C * rew * (1 + 0.12 * n('doubloon') + 0.8 * n('ledger')) * this.mod('gold') * 0.46) / this.players) *
      (1 + 0.5 * this.mates);
    if ((e.elite || e.boss) && !(e.bounty > 1) && this.team.some(q => q.cls === 'mako'))
      this.spoils.push({ x: e.x, z: e.z, r: e.r, paid: gold, t: this.time + 2 });
    this.dropGold(e.x, e.z, gold * (e.bounty || 1));
    {
      const x = (this.C * rew * 1.2) / (1 + 0.8 * this.mates) + 0.3 / (1 + this.mates);
      for (const q of this.team) this.as(q, () => this.gainXp(x));
    }
    this.emit('kill', { x: e.x, z: e.z, type: e.type, elite: e.elite, r: e.r, boss: e.boss, scale: e.scale });
    for (const s of this.enemies)
      if (s.owner === e) {
        s.dead = true;
        this.emit('kill', { x: s.x, z: s.z, type: s.type, r: s.r });
      }
    let k: number;
    if ((k = n('blastcap')) && !e.capped)
      this.after(0.12, () => this.blast(e.x, e.z, 3 + 0.35 * k, S.dmg * (0.6 + 1.1 * k), { proc: 0, col: 'fire' }));
    if ((k = n('adrenal'))) {
      const b = p.buffs.adrenal;
      b.n = Math.min(2 + 2 * k, b.n + 1);
      b.t = 4;
      this.calc();
    }
    if (n('heart')) this.heal(p.maxHp * 0.03, true, true);
    if ((k = n('spores')) && e.dots.length) {
      const r = 3.5 + 1.5 * k;
      for (const f of this.enemies)
        if (!f.dead && !f.hidden && !f.owner && f.spawnT <= 0 && !f.dots.length && Math.hypot(f.x - e.x, f.z - e.z) < r)
          this.corrode(f, f);
    }
    if ((k = n('wake'))) {
      p.wakeT = 3;
      if (++p.wakeN >= 8) {
        p.wakeN = 0;
        const v = 2 + 4 * k;
        this.after(0.1, () => {
          this.emit('conch', { x: p.x, z: p.z, r: 8 });
          this.blast(p.x, p.z, 8, p.s.dmg * v, { proc: 0, quiet: 1 });
        });
      }
    }
    if ((k = n('chum')))
      for (let i = 0; i < 1 + k; i++)
        if (this.shots.length < 160)
          this.shoot({
            x: e.x,
            z: e.z,
            a: this.R() * TAU,
            spd: 9,
            dmg: S.dmg * 1.7,
            r: 0.4,
            life: 3.2,
            kind: 'piranha',
            proc: 0.4,
            homing: 6,
            chain: { chum: 1 },
          });
    if ((k = n('smoker')))
      for (let i = 0; i < 1 + 2 * k; i++)
        this.after(0.35 + i * 0.45, () => this.blast(e.x, e.z, 3, S.dmg * 2.2, { proc: 0.3, col: 'fire' }));
    if (e.burn > 0) sparks(this, e);
    if (this.gasOwner.cls === 'plume' && e.toxin > 1) {
      this.gas.add(0, e.x, e.z, 1.9, 0.75);
      this.emit('leak', { x: e.x, z: e.z });
    }
    let paid = false;
    if (e.cutT > this.time && e.cutBy && !e.cutBy.dead) {
      paid = true;
      this.as(e.cutBy, () => this.skewerReset());
    }
    if (!paid) {
      this.graves = this.graves.filter(g => g.t > this.time);
      this.graves.push({ x: e.x, z: e.z, r: e.r, t: this.time + 0.75 });
    } // a Skewer through the spot in time still counts
    // cracks in two, once
    if (e.type === 'geodeback' && !e.sub)
      for (const u of [-1, 1]) {
        const q = this.map.freeNear(e.x + u * 0.9, e.z, 0.3),
          s = this.spawn('geodeback', q.x, q.z, { kin: true, spawnT: 0.35, reward: 0 });
        s.sub = 1;
        s.scale = 0.62;
        s.r = 0.55;
        s.hp = s.maxHp *= 0.7;
        s.kx = u * 7;
      }
    if (e.type === 'geodeback') this.emit('split', { x: e.x, z: e.z });
    if (p.over > 0 && p.ch[2] < p.maxCh[2] && ++p.ch[2] === p.maxCh[2]) p.cd[2] = 0;
    if (e.elite === 'frigid')
      this.zone({ shape: 'circle', x: e.x, z: e.z, r: 3.6, dur: 0.8, dmg: e.dmg * 1.1, col: 'ice', src: e });
    if (e.elite === 'abyssal' || e.type === 'puffer') this.gas.add(1, e.x, e.z, 2.3, 0.7);
    if (this.beacon.state === 'charging' && Math.hypot(e.x - this.map.beacon.x, e.z - this.map.beacon.z) < ZONE_R)
      this.beacon.charge = Math.min(CHARGE_TIME, this.beacon.charge + 0.5);
  }
  dropGold(x: number, z: number, v: number) {
    const whole = Math.floor(v) + (this.R() < v % 1 ? 1 : 0);
    if (!whole) return;
    const k = Math.min(6, Math.max(1, Math.ceil(whole / (3 * this.C))));
    for (let i = 0; i < k; i++) {
      const a = this.R() * TAU,
        s = this.R.range(1, 4);
      this.picks.push({
        kind: 'gold',
        v: whole / k,
        x,
        z,
        y: 0.6,
        vx: Math.sin(a) * s,
        vz: Math.cos(a) * s,
        vy: 5,
        t: 0,
      });
    }
  }
  dropItem(id: ItemId, x: number, z: number, a = this.R() * TAU, solo?: boolean) {
    this.picks.push({ kind: 'item', id, x, z, y: 1, vx: Math.sin(a) * 3.2, vz: Math.cos(a) * 3.2, vy: 8, t: 0, solo });
    this.emit('drop', { x, z, tier: ITEMS[id].t });
  }
  rollItem(w: Odds) {
    let r = this.R() * (w[0] + w[1] + w[2]);
    const t = (r -= w[0]) < 0 ? 0 : (r -= w[1]) < 0 ? 1 : 2;
    return this.R.pick(byTier(t));
  }
  after(t: number, fn: () => void) {
    this.delayed.push({ t, fn, st: this.stage, own: this.p });
  }
  shoot(o: ShotSpec) {
    const s: Shot = {
      team: 'p',
      own: this.p,
      y: 1,
      age: 0,
      pierce: 0,
      proc: 1,
      rot: o.a,
      hits: null,
      dmg: 0,
      r: 0,
      x0: 0,
      z0: 0,
      x1: 0,
      z1: 0,
      chain: undefined,
      kb: undefined,
      stun: undefined,
      homing: undefined,
      target: undefined,
      accel: undefined,
      min: undefined,
      curve: undefined,
      bounce: undefined,
      ghost: undefined,
      yank: undefined,
      wound: undefined,
      steady: undefined,
      src: undefined,
      onWall: undefined,
      lob: undefined,
      land: undefined,
      ...o,
      vx: Math.sin(o.a) * o.spd,
      vz: Math.cos(o.a) * o.spd,
    };
    if (this.shots.length < 420) this.shots.push(s);
    return s;
  }
  // A telegraphed enemy attack: shows its shape for `dur`, then strikes once (or lingers).
  zone(o: ZoneSpec) {
    const z: Zone = {
      t: 0,
      team: 'e',
      rot: 0,
      col: 'red',
      dur: 0,
      dmg: 0,
      r: 0,
      r0: 0,
      w: 0,
      len: 0,
      arc: 0,
      linger: 0,
      lt: 0,
      tk: 0,
      every: undefined,
      spin: undefined,
      src: undefined,
      follow: undefined,
      track: undefined,
      fired: undefined,
      orphan: undefined,
      mute: undefined,
      thin: undefined,
      breath: undefined,
      by: undefined,
      onFire: undefined,
      ...o,
    };
    this.zones.push(z);
    return z;
  }
  /** R and w stand in for the zone's own radius and width. */
  inZone(z: Zone, x: number, zz: number, r: number, R = z.r, w = z.w): boolean {
    const dx = x - z.x,
      dz = zz - z.z;
    switch (z.shape) {
      case 'circle':
        return under(dx, dz, R + r * 0.6);
      case 'ring':
        return under(dx, dz, R + r * 0.5) && Math.hypot(dx, dz) > z.r0 - r * 0.5;
      case 'line': {
        const f = dx * Math.sin(z.rot) + dz * Math.cos(z.rot),
          s = Math.abs(dx * Math.cos(z.rot) - dz * Math.sin(z.rot));
        return f > -r && f < z.len + r * 0.5 && s < w / 2 + r * 0.6;
      }
      case 'cone':
        return under(dx, dz, R + r * 0.5) && Math.abs(angDiff(Math.atan2(dx, dz), z.rot)) < z.arc / 2 + 0.08;
    }
  }

  // ---------- spawning ----------
  spawn(type: EnemyId, x: number, z: number, o: SpawnOpts = {}) {
    const def = ENEMIES[type],
      lv = this.enemyLevel,
      // a boss gets a new power from this, not a bigger health bar
      E0 = o.elite ? ELITES[o.elite] : null,
      E = E0 && def.boss ? { ...E0, hp: 1.2, dmg: 1.1, cost: 1.5 } : E0;
    const tough = this.diff.tough[Math.min(this.stage, this.diff.tough.length - 1)]!,
      hp =
        def.hp *
        tough *
        (def.boss ? 1 : 1.15) *
        (1 + 0.34 * (lv - 1)) *
        (E ? E.hp : 1) *
        (o.hpMul || 1) *
        (o.kin ? 0.5 : 1) *
        (def.boss ? this.mod('bossHp') * (1 + 0.16 * this.stage) : 1),
      e: Enemy = {
        id: this.nextId++,
        type,
        def,
        x,
        z,
        vx: 0,
        vz: 0,
        kx: 0,
        kz: 0,
        rot: this.R() * TAU,
        r: def.r * (E ? (def.boss ? 1.08 : 1.25) : 1),
        scale: E ? (def.boss ? 1.1 : 1.38) : o.kin ? 0.85 : 1,
        hp,
        maxHp: hp,
        dmg: def.dmg * tough * (1 + 0.2 * (lv - 1)) * (E ? E.dmg : 1) * (o.kin ? 0.6 : 1),
        elite: o.elite || null,
        boss: !!def.boss,
        state: 'idle',
        st: 0,
        cd: this.R.range(0.6, 1.8),
        stun: 0,
        frozen: 0,
        chill: 0,
        root: 0,
        toxin: 0,
        toxT: 0,
        dots: [],
        spawnT: o.spawnT ?? (def.boss ? 1.4 : 0.9),
        flash: 0,
        walk: this.R() * 9,
        pose: [0, 0, 0],
        value: def.cost * (E ? E.cost : o.kin ? 0.15 : 1),
        reward: o.reward ?? (def.boss ? 0.1 : 0.2),
        awake: !o.quiet,
        los: false,
        losT: 0,
        dead: false,
        shielded: 0,
        eliteT: 1.4,
        burstT: this.R.range(1, 2),
        speed: 0,
        seed: this.R(),
        y: 0,
        bounty: 0,
        hidden: 0,
        mul: 1,
        hold: 1,
        tgT: 0,
        tick: 0,
        bit: 0,
        n: 0,
        t0: 0,
        dust: 0,
        crystal: 0,
        burn: 0,
        burnN: 0,
        burnTk: 0,
        burnV: 0,
        heat: 0,
        snag: 0,
        swept: 0,
        ash: 0,
        gv: 0,
        gn: 0,
        sMe: 0,
        cutT: 0,
        wd: 0,
        wdT: 0,
        preyT: 0,
        mark: 0,
        i: 0,
        tr: 0,
        bitT: 0,
        phase: 0,
        // Every field from the start, set or not: objects that gain fields later, each in their own order, are much slower to read.
        owner: undefined,
        part: undefined,
        fx: undefined,
        fz: undefined,
        event: undefined,
        capped: undefined,
        tg: undefined,
        la: undefined,
        last: undefined,
        q: undefined,
        o: undefined,
        sub: undefined,
        zone: undefined,
        burnBy: undefined,
        grip: undefined,
        panic: undefined,
        lick: undefined,
        limpet: undefined,
        cutBy: undefined,
        poseHold: undefined,
        links: undefined,
        shut: undefined,
        segs: undefined,
        trail: undefined,
        tail: undefined,
        st0: undefined,
        under: undefined,
        home: undefined,
        arms: undefined,
        twice: undefined,
        guard: undefined,
      };
    if (o.event) e.event = true;
    this.enemies.push(e);
    spawnExtras(this, e);
    if (!o.quiet) this.emit('spawn', { x, z, type, boss: e.boss, elite: e.elite, r: e.r });
    return e;
  }
  count() {
    let c = 0;
    for (const e of this.enemies) if (!e.owner && !e.dead) c++;
    return c;
  }
  pickCard(cr: number, cheapOk?: boolean): Card | null {
    const C = this.C,
      L: [EnemyId, number][] = [];
    let tot = 0;
    for (const id of keysOf(ENEMIES)) {
      const d = ENEMIES[id];
      if (!d.w || C < d.minC || d.cost > cr || (d.home && d.home !== this.biome)) continue;
      if (!cheapOk && d.cost * 30 < cr && d.cost < 90) continue;
      const w = d.w;
      L.push([id, w]);
      tot += w;
    }
    if (!L.length) return null;
    let r = this.R() * tot;
    for (const l of L) if ((r -= l[1]) <= 0) return { id: l[0], cost: ENEMIES[l[0]].cost };
    const id = L[0]![0];
    return { id, cost: ENEMIES[id].cost };
  }
  spawnPoint(center: Pt, a = 11, b = 18): Pt | null {
    const p = this.p,
      ahead = center === p && p.moving > 3 && this.R() < 0.6 ? Math.atan2(p.vx, p.vz) : null;
    for (let i = 0; i < 60; i++) {
      const t = ahead !== null && i < 30 ? ahead + this.R.range(-1.2, 1.2) : this.R() * TAU,
        d = this.R.range(a, b),
        x = center.x + Math.sin(t) * d,
        z = center.z + Math.cos(t) * d,
        k = this.map.idx(x, z);
      if (
        Math.abs(x) < H - 3 &&
        Math.abs(z) < H - 3 &&
        this.map.sdf[k] < -0.9 &&
        !this.map.solid[k] &&
        this.playerFlow[k] >= 0 &&
        this.playerFlow[k] < 55
      )
        return { x, z };
    }
    return null;
  }
  runDir(d: Director, dt: number, k = 1) {
    d.cr += d.m * (1 + 0.42 * this.C) * k * dt;
    d.t -= dt;
    if (d.t > 0) return;
    const fail = () => {
      d.w = null;
      d.t = this.R.range(d.lo, d.hi);
    };
    if (this.count() >= this.most) return fail();
    if (!d.w) {
      const c = this.pickCard(d.cr * 0.9);
      if (!c) return fail();
      const L = this.alive(),
        at = L[Math.floor(this.R() * L.length)] || this.me,
        s = this.as(at, () => this.spawnPoint(at));
      if (!s) return fail();
      let el: EliteId | null = null;
      if (!ENEMIES[c.id].boss) {
        const T1 = () => this.R.pick<EliteId>(['boiling', 'frigid', 'voltaic']),
          T2 = this.stage >= 4 && c.cost * 24 <= d.cr && this.R() < 0.5;
        if (T2) el = 'abyssal';
        else if (
          this.eliteT <= 0 ||
          ((this.stage || this.stageTime > 40) &&
            this.R() < Math.min(0.6, (0.1 + 0.035 * this.C + 0.02 * this.stage) * this.mod('elite')))
        )
          el = T1();
        if (el) this.eliteT = this.R.range(24, 36) / Math.min(2, 0.8 + 0.12 * this.C) / this.mod('elite');
      }
      d.w = { c, s, el, n: 0 };
    }
    const w = d.w,
      cost = w.c.cost * (w.el ? ELITES[w.el].cost : 1);
    if ((cost > d.cr && w.n > 0) || w.n >= Math.min(14, 5 + this.C) + this.mates) return fail();
    const q = this.map.freeNear(w.s.x + this.R.range(-1.8, 1.8), w.s.z + this.R.range(-1.8, 1.8), 0.3);
    // a harder dive has more of them, not more pay
    this.spawn(w.c.id, q.x, q.z, { elite: w.el, reward: 0.2 / this.diff.spawn });
    d.cr -= cost;
    if (w.el && w.el !== 'abyssal' && (w.n > 0 || this.R() < 0.7)) {
      w.el = null;
      d.cr = Math.max(d.cr, w.c.cost * 2.2);
    }
    w.n++;
    d.t = this.R.range(0.12, 0.5);
  }

  // ---------- hordes ----------
  get most() {
    return this.diff.most + 6 * this.mates;
  }
  /** Every minute or so a crowd climbs out: many, weak and close together. More of them the higher the pressure. */
  stepHorde(dt: number) {
    const h = this.horde;
    if (!h) {
      // slower while there is a boss to deal with
      if ((this.hordeT -= dt * (this.beacon.state === 'charging' ? 0.6 : 1)) <= 0) this.callHorde();
      return;
    }
    if ((h.t -= dt) > 0) return;
    if (h.left <= 0) {
      this.horde = null;
      this.hordeT = this.R.range(50, 70) / Math.min(1.8, 0.8 + 0.1 * this.C);
      return;
    }
    h.t += 0.07;
    if (this.count() >= this.most) {
      h.left--; // no room: it is lost, so a full map cannot store up a horde
      return;
    }
    const s = h.from[h.left % h.from.length]!,
      q = this.map.freeNear(s.x + this.R.range(-2.5, 2.5), s.z + this.R.range(-2.5, 2.5), 0.3);
    if (h.lead > 0) {
      h.lead--;
      this.spawn(h.kind, q.x, q.z, { elite: this.R.pick<EliteId>(['boiling', 'frigid', 'voltaic']) });
    } else this.spawn(this.R() < 0.2 ? (h.kind === 'dart' ? 'skitter' : 'dart') : h.kind, q.x, q.z, { kin: true });
    h.left--;
  }
  callHorde() {
    const C = this.C,
      L = this.alive(),
      from: Pt[] = [];
    if (!L.length) return;
    // on the hardest difficulty, and later everywhere, from more than one side
    const sides = Math.min(4, 1 + Math.floor(C / 2.5) + (this.diff.id === 'crush' ? 1 : 0));
    for (let i = 0; i < sides; i++) {
      const at = L[Math.floor(this.R() * L.length)]!,
        gap = (s: Pt) => Math.min(...from.map(q => Math.hypot(q.x - s.x, q.z - s.z)));
      let best: Pt | null = null;
      // of a few spots, the one farthest from the other sides
      for (let j = 0; j < 6; j++) {
        const s = this.as(at, () => this.spawnPoint(at, 14, 20));
        if (s && (!best || gap(s) > gap(best))) best = s;
      }
      if (best) from.push(best);
    }
    if (!from.length) {
      this.hordeT = 3;
      return;
    }
    const n = Math.min(
      this.most,
      Math.round(((10 + 6 * C) * this.diff.horde * this.mod('spawn') * (this.me.items.tide ? 1.5 : 1) * (this.players + 1)) / 2),
    );
    this.horde = {
      t: 2.5,
      left: n,
      lead: C < 1.8 ? 0 : Math.min(from.length, Math.floor(C / 1.8)),
      from,
      kind: this.R() < 0.7 ? 'skitter' : 'dart',
    };
    this.emit('horde', { from, n });
  }

  // ---------- beacon ----------
  startBeacon() {
    const b = this.beacon,
      B = this.map.beacon;
    b.state = 'charging';
    b.t = 0;
    b.charge = 0;
    this.emit('beacon', { x: B.x, z: B.z });
    this.gas.burst(B.x, B.z, 10, 10);
    this.after(2.2, () => {
      const k = this.arena ? 1 : this.mod('bosses'),
        lair = this.map.lair;
      const bosses: Enemy[] = (b.bosses = []);
      const pool = STAGE_BOSSES.filter(t => t !== this.lastBoss);
      for (let i = 0; i < k; i++) {
        const type: BossId = lair
          ? 'gazer'
          : this.arena
            ? 'bathyarch'
            : pool.splice((this.R() * pool.length) | 0, 1)[0]!;
        this.lastBoss = type;
        const s = this.arena ? { x: B.x, z: B.z - 8 } : this.spawnPoint(B, 6, 11) || B;
        const q = lair || this.map.freeNear(s.x, s.z, 1.6),
          extra = 1 + Math.max(0, this.loop) * 0.5;
        bosses.push(
          this.spawn(type, q.x, q.z, {
            hpMul: extra * (k > 1 ? 0.75 : 1) * this.alive().length,
            event: true,
            elite: lair ? null : this.bossElite(),
          }),
        );
      }
      this.emit('boss', { types: bosses.map(e => e.type), elites: bosses.map(e => e.elite) });
    });
    this.beaconDir = { m: ((this.arena ? 0.6 : 1.5) * (this.players + 1)) / 2, cr: 8, t: 5, lo: 2.5, hi: 5, w: null };
  }
  /** Elite bosses belong to the harder dives: never in the Shallows, late in Open Water, soon in Crush Depth. */
  bossElite(): EliteId | null {
    const st = this.stage % 5,
      hard = this.diff.id === 'crush',
      odds = this.loop > 0 ? 0.8 : hard ? [0, 0.5, 0.65, 0.8, 1][st]! : this.diff.id === 'open' && st >= 3 ? 0.4 : 0;
    if (this.R() >= odds) return null;
    const L: EliteId[] = ['boiling', 'frigid', 'voltaic'];
    if (this.loop > 0 || (hard && st >= 2)) L.push('abyssal');
    return this.R.pick(L);
  }
  /** What an elite boss does on top of its own attacks. */
  bossPower(e: Enemy, dt: number) {
    const p = this.p;
    if ((e.burstT -= dt) > 0 || e.hidden) return;
    const from = (x: number, z: number) => ({ x, z, r: 0, dmg: e.dmg, type: e.type, elite: e.elite, owner: e });
    if (e.elite === 'boiling') {
      e.burstT = 6;
      for (let i = 0; i < 4; i++)
        this.after(i * 0.5, () => {
          if (e.dead) return;
          const q = this.map.freeNear(p.x + p.vx * 0.3, p.z + p.vz * 0.3, 0.3),
            at = { shape: 'circle' as const, x: q.x, z: q.z, src: e, col: 'fire' };
          this.zone({
            ...at,
            r: 1.8,
            dur: 0.95,
            dmg: e.dmg * 0.6,
            onFire: () => void this.zone({ ...at, r: 1.5, dur: 0.01, linger: 3, dmg: e.dmg * 0.18, mute: 1 }),
          });
        });
    } else if (e.elite === 'frigid') {
      e.burstT = 7;
      const n = 30,
        gap = this.R() * TAU,
        R = 8.5;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU;
        if (Math.abs(angDiff(a, gap)) < 0.5) continue;
        // they hang still for a moment, so the gap can be found
        this.enemyShot(from(p.x + Math.sin(a) * R, p.z + Math.cos(a) * R), a + Math.PI, 0.6, 0.6, 'frost', {
          accel: 3.2,
          life: 2.6,
        });
      }
      this.emit('sfx', { k: 'chime', x: p.x, z: p.z });
    } else if (e.elite === 'voltaic') {
      e.burstT = 9;
      const a = this.R() * TAU,
        s = this.R() < 0.5 ? 1 : -1;
      for (const o of [0, Math.PI])
        this.zone({
          shape: 'line',
          x: e.x,
          z: e.z,
          rot: a + o,
          len: 12,
          w: 1,
          dur: 1.3,
          linger: 5,
          every: 0.6,
          dmg: e.dmg * 0.6,
          col: 'beam',
          spin: 0.6 * s,
          src: e,
          follow: e,
        });
      this.emit('sfx', { k: 'beam' });
    } else {
      e.burstT = 1.4;
      this.gas.add(1, e.x, e.z, 1.8, 0.45);
    }
  }
  runBeacon(dt: number) {
    const b = this.beacon,
      p = this.p,
      B = this.map.beacon;
    if (b.state === 'idle') return;
    b.t += dt;
    const inR = (q: Player) => !q.dead && Math.hypot(q.x - B.x, q.z - B.z) < ZONE_R,
      inside = this.me.dead ? this.team.some(inR) : inR(this.me);
    b.inside = inside;
    const up = this.alive(),
      nIn = up.filter(inR).length;
    b.nIn = nIn;
    b.nUp = up.length;
    const rate = up.length ? nIn / up.length : 0; // the ring charges by the share of living divers inside it
    if (b.state === 'charging') {
      if (nIn && !this.arena) b.charge = Math.min(CHARGE_TIME, b.charge + dt * rate);
      const alive = !b.bosses || b.bosses.some(e => !e.dead);
      if (this.beaconDir && (b.charge < CHARGE_TIME || this.arena)) this.runDir(this.beaconDir, dt, 0.8);
      if (!alive && !b.paid && b.bosses) {
        b.paid = true;
        b.lastBoss = b.bosses[0];
        const L = b.bosses[b.bosses.length - 1]!,
          k = (this.arena ? 2 : 1 + this.mod('bossLoot', 0)) + (b.bosses.some(e => e.elite) ? 1 : 0);
        for (let i = 0; i < k; i++) {
          const tr = b.bosses[i % b.bosses.length]!.def.trophy!,
            id = this.R() < (this.arena ? 1 : TROPHY) ? tr : this.rollItem(ODDS.boss);
          const q = this.map.freeNear(L.x, L.z + (this.map.lair ? 7 : 0), 0.5); // not under the great eye
          this.dropItem(id, q.x, q.z, (i / k) * TAU);
        }
        if (!this.arena) for (const q of this.team) if (q.crabs) hatch(this, q, L.x, L.z);
        this.emit('bossdown');
      }
      if (!alive && (b.charge >= CHARGE_TIME || this.arena)) {
        b.state = 'done';
        b.t = 0;
        this.beaconDir = null;
        if (!this.arena)
          for (let i = 0; i < 2; i++)
            this.dropItem(this.rollItem(ODDS.ring[i]!), B.x, B.z, this.R() * TAU);
        this.openGates();
        this.emit('charged', { x: B.x, z: B.z });
      }
    } else if (b.state === 'over') {
      if (nIn) b.over += dt * rate;
      this.pressTime += dt; // pressure climbs at double speed
      this.runDir(this.beaconDir!, dt, 1 + 0.35 * b.overN);
      if (b.over >= 20) {
        b.over = 0;
        b.overN++;
        this.dropItem(this.rollItem([62, 33, 5 + b.overN * 2]), B.x, B.z);
        for (const q of up)
          this.as(q, () => {
            if (!this.n('gauge')) return;
            q.depth++;
            this.calc();
          });
        this.emit('overpay', { n: b.overN });
      }
    }
  }
  openGates() {
    const B = this.map.beacon,
      R = this.R;
    const mk = (o: GateSpec, a: number) => {
      const q = this.map.freeNear(B.x + Math.sin(a) * 6.5, B.z + Math.cos(a) * 6.5, 1.1);
      this.things.push({
        id: this.nextId++,
        kind: 'gate',
        x: q.x,
        z: q.z,
        r: 1.5,
        used: false,
        seen: true,
        rot: 0,
        ...o,
      });
    };
    if (this.arena) {
      mk({ dest: 'surface', mods: [] }, -1.2);
      mk({ dest: 'deeper', biome: R.pick([...STARTS, ...MIDDLE]), mods: [R.pick(['rich', 'feeding', 'twin'])] }, 1.2);
      return;
    }
    const inLoop = this.stage % 5;
    if (inLoop === 3) {
      const ms = keysOf(MODS).filter(m => m !== 'quiet' && m !== 'twin' && m !== 'dark');
      const a = R.pick(ms),
        c = R.pick(ms.filter(m => m !== a));
      mk({ dest: 'next', biome: 'hadal', mods: [a] }, -1.2);
      mk({ dest: 'next', biome: 'hadal', mods: [c] }, 1.2);
      return;
    }
    const left = this.order.filter(b => !this.seenBiomes.includes(b) && b !== this.biome);
    const pool = left.length ? left : this.order.filter(b => b !== this.biome);
    const b1 = R.pick(pool),
      rest = pool.filter(b => b !== b1),
      b2 = rest.length ? R.pick(rest) : b1;
    const ms = keysOf(MODS),
      m1 = R.pick(ms),
      m2 = R.pick(ms.filter(m => m !== m1));
    mk({ dest: 'next', biome: b1, mods: [m1] }, -1.2);
    mk({ dest: 'next', biome: b2, mods: [m2] }, 1.2);
  }
  takeGate(g: Pick<Thing, 'dest' | 'biome' | 'mods'>) {
    if (g.dest === 'surface') {
      this.over = 'won';
      this.emit('won');
      return;
    }
    this.seenBiomes.push(this.biome);
    if (g.dest === 'deeper') {
      this.loop++;
      this.seenBiomes = [];
    }
    this.stage++;
    for (const p of this.team) if (!p.dead && !p.items.heart) p.hp = Math.min(p.maxHp, p.hp + p.maxHp * 0.35);
    const left = this.keeps(g) ? 0 : this.me.gold;
    this.me.gold -= left;
    this.loadStage(g.biome!, g.mods!);
    // once there, so that a level gained this way shows
    if (left >= 1) {
      const xp = left * LEFTOVER_XP;
      this.emit('cashed', { gold: Math.floor(left), xp: Math.ceil(xp) });
      for (const q of this.team) this.as(q, () => this.gainXp(xp));
    }
  }
  /** Salvage stays behind when you leave a stage, except on the way to the Hadal Floor: nothing there drops any before the boss. */
  keeps(g: Pick<Thing, 'biome'>) {
    return g.biome === 'hadal';
  }

  // ---------- interacting ----------
  /** While the beacon charges, nothing outside its ring opens. */
  shut(t: Thing) {
    return (
      this.beacon.state === 'charging' &&
      !this.arena &&
      t.kind !== 'beacon' &&
      Math.hypot(t.x - this.map.beacon.x, t.z - this.map.beacon.z) > ZONE_R
    );
  }
  near() {
    const p = this.p;
    let b: Thing | null = null,
      bd = 2.4;
    for (const t of this.things) {
      if (t.used) continue;
      const dx = t.x - p.x,
        dz = t.z - p.z;
      if (dx * dx + dz * dz > (t.r + 2.5) ** 2) continue; // nowhere near
      const d = Math.hypot(dx, dz) - t.r;
      if (t.kind === 'barrel' && d < 0.7) {
        this.open(t, 0);
        continue;
      }
      if (d < bd) {
        if (
          t.kind === 'beacon' &&
          (this.beacon.state === 'charging' ||
            this.beacon.state === 'over' ||
            (this.arena && this.beacon.state === 'done'))
        )
          continue;
        t.locked = this.shut(t);
        bd = d;
        b = t;
      }
    }
    return b;
  }
  // Which of a pod's three items is picked: the one under the cursor, otherwise the one you are standing by.
  trioSlot(t: Thing) {
    const p = this.p,
      by = (o: Pt, max: number) => {
        let b = -1,
          bd = max;
        TRIO.forEach(([x, z], i) => {
          const d = Math.hypot(t.x + x - o.x, t.z + z - o.z);
          if (d < bd) {
            bd = d;
            b = i;
          }
        });
        return b;
      },
      h = p.hover ? by(p.hover, 1.15) : -1;
    return h >= 0 ? h : by(p, 1e9);
  }
  pay(t: Thing) {
    const c = t.cost ?? 0;
    if (this.p.gold < c) {
      this.emit('poor');
      return false;
    }
    this.p.gold -= c;
    return true;
  }
  open(t: Thing, slot: number) {
    const p = this.p,
      a = Math.atan2(p.x - t.x, p.z - t.z) + this.R.range(-0.5, 0.5),
      opened = () => {
        t.used = true;
        if (this.n('sponge')) this.heal(p.maxHp * 0.2);
        this.emit('open', { x: t.x, z: t.z, kind: t.kind });
      };
    if (t.used || t.locked) {
      if (t.locked) this.emit('poor');
      return;
    }
    switch (t.kind) {
      case 'chest':
        if (this.pay(t)) {
          opened();
          this.dropItem(this.rollItem(ODDS.chest), t.x, t.z, a);
        }
        break;
      case 'big':
        if (this.pay(t)) {
          opened();
          this.dropItem(this.rollItem(ODDS.big), t.x, t.z, a);
        }
        break;
      case 'legend':
        if (this.pay(t)) {
          opened();
          this.dropItem(this.rollItem(ODDS.legend), t.x, t.z, a);
        }
        break;
      case 'trio':
        if (this.pay(t)) {
          opened();
          const [x, z] = TRIO[slot]!;
          this.dropItem(t.items![slot]!, t.x + x, t.z + z, a);
        }
        break;
      case 'barrel':
        t.used = true;
        this.dropGold(t.x, t.z, 7 * Math.pow(this.priceC, 1.2));
        this.emit('open', { x: t.x, z: t.z, kind: 'barrel' });
        break;
      case 'clam':
        if (this.pay(t)) {
          t.cost = Math.round(t.cost! * 1.45);
          if (this.R() < CLAM) {
            this.dropItem(this.rollItem(ODDS.clam), t.x, t.z, a);
            t.tries = (t.tries || 0) + 1;
            this.emit('win', { x: t.x, z: t.z });
          } else this.emit('lose', { x: t.x, z: t.z });
          if ((t.tries || 0) >= 2) opened();
        }
        break;
      case 'altar': {
        opened();
        let n = 3 + Math.min(4, this.stage),
          c = this.pickCard(20 + 26 * this.C, true);
        for (let i = 0; i < n; i++) {
          const s = this.spawnPoint(t, 3, 8) || t;
          this.spawn(c ? c.id : 'skitter', s.x, s.z, {
            elite: i === 0 ? this.R.pick(['boiling', 'frigid', 'voltaic']) : null,
            reward: i === 0 ? 0.3 : 0.45,
          });
        }
        this.emit('altar', { x: t.x, z: t.z });
        break;
      }
      case 'swap':
        if (this.offers(t).length) this.emit('barter', { thing: t });
        else this.emit('poor');
        break;
      case 'locker':
        if (t.cost) {
          if (!this.pay(t)) break;
          t.cost = 0;
          opened();
        }
        // what you carried stays behind. How long until gear is ready stays with you: a swap must not hurry it.
        [p.gear, t.item] = [t.item!, p.gear ?? undefined];
        t.used = !t.item;
        this.emit('gear', { id: p.gear });
        break;
      case 'idol':
        opened();
        this.addItem(t.item!);
        this.emit('curse', { x: t.x, z: t.z, id: t.item! });
        break;
      case 'vent':
        if (this.pay(t)) {
          this.heal(p.maxHp * 0.5);
          t.uses = (t.uses || 0) + 1;
          t.cost = Math.round(t.cost! * 1.6);
          this.emit('open', { x: t.x, z: t.z, kind: 'vent' });
          if (t.uses >= 2) t.used = true;
        }
        break;
      case 'beacon':
        if (this.beacon.state === 'idle') this.startBeacon();
        else if (this.beacon.state === 'done') {
          this.beacon.state = 'over';
          this.beaconDir = { m: 1.6, cr: 20, t: 1, lo: 2, hi: 4, w: null };
          this.emit('overcharge', { x: t.x, z: t.z });
        }
        break;
      case 'gate':
        this.takeGate(t);
        break;
    }
  }
  /** What a barter crab would take from whoever is acting: anything of the tier it sells, but not more of the same. */
  offers(t: Thing): ItemId[] {
    return this.p.itemOrder.filter(i => i !== t.item && ITEMS[i].t === ITEMS[t.item!].t);
  }
  /** Give a barter crab this item for the one it holds. */
  trade(t: Thing, give: ItemId) {
    if (t.used || this.shut(t) || !this.offers(t).includes(give)) return false;
    this.takeItem(give);
    this.calc();
    this.emit('swapped', { id: give });
    this.dropItem(t.item!, t.x, t.z, Math.atan2(this.p.x - t.x, this.p.z - t.z) + this.R.range(-0.5, 0.5), true);
    t.uses = (t.uses || 0) + 1;
    if (t.uses >= 3) t.used = true;
    return true;
  }
  ping() {
    if (this.sonarCd > 0) return;
    this.sonarCd = SONAR_CD;
    this.sonar = { x: this.p.x, z: this.p.z, r: 0 };
    this.emit('sonar');
    if (this.n('whistle')) {
      this.p.whistleT = 8;
      this.calc();
    }
    if (this.arena && this.beacon.state === 'done') return;
    // Everything out there heard that too.
    const cr = (22 + 16 * this.C) * (1 + 0.5 * this.loud) * this.mod('spawn') * ((this.players + 1) / 2) * (this.n('siren') ? 2 : 1);
    this.swarm = { m: 0, cr: Math.min(cr, 500 * (this.n('siren') ? 2 : 1)), t: 1.2, lo: 0.4, hi: 1, w: null };
    if (this.loud >= 2) this.eliteT = 0;
    this.emit('swarm', { x: this.p.x, z: this.p.z, loud: this.loud });
    this.loud = Math.min(4, this.loud + 1);
  }

  // ---------- main step ----------
  step(dt: number, I: Input) {
    this.dt = dt;
    if (this.over) {
      if (this.over === 'dead') this.world(dt);
      return;
    }
    this.time += dt;
    this.stageTime += dt;
    if (!(this.arena && this.beacon.state === 'done')) this.pressTime += dt * (1 + 0.1 * this.n('crown') + 0.5 * this.n('watch'));
    if (!this.me.dead) this.player(dt, I);
    for (const b of this.team)
      if (b.brain && !b.dead && !this.over)
        this.as(b, () => {
          think(this, b, b.brain!, b.I!, dt);
          if (!b.dead) this.player(dt, b.I!);
        });
    if (this.mates) this.stepDown(dt);
    if (this.over) return;
    const st = this.stage,
      lp = this.loop;
    const near = this.me.dead ? null : this.near();
    this.nearThing = near;
    if (I.use) {
      I.use = false;
      if (near) {
        this.open(near, near.kind === 'trio' ? this.trioSlot(near) : 0);
        if (near.used) this.nearThing = null;
        if (this.over || st !== this.stage || lp !== this.loop) return;
      }
    }
    if (I.gear) {
      I.gear = false;
      useGear(this, { x: I.ax, z: I.az });
    }
    if (I.sonar) {
      I.sonar = false;
      this.ping();
    }
    this.runBeacon(dt);
    if (this.beacon.state !== 'charging' && this.beacon.state !== 'over' && !this.arena) {
      const k = this.beacon.state === 'done' ? 0.55 : 1;
      for (const d of this.dirs) this.runDir(d, dt, k);
    }
    if (this.swarm) {
      this.runDir(this.swarm, dt);
      if (this.swarm.cr < ENEMIES.skitter.cost || this.sonarCd <= 0) this.swarm = null;
    }
    if (!this.arena) this.stepHorde(dt);
    this.loud = Math.max(0, this.loud - dt / 30);
    this.eliteT -= dt;
    if (!this.arena) this.stepArea(dt);
    this.world(dt);
  }
  world(dt: number) {
    const p = this.p,
      M = this.map;
    this.flowT -= dt;
    if (this.flowT <= 0) {
      this.flowT = 0.22;
      for (const q of this.team) {
        if (M.blocked(q.x, q.z)) continue;
        const f = q.flowed;
        f.at = M.idx(q.x, q.z);
        if (f.old) f.of = -1;
        f.old = false;
      }
    }
    for (let i = this.delayed.length - 1; i >= 0; i--) {
      const d = this.delayed[i];
      if ((d.t -= dt) <= 0) {
        this.delayed.splice(i, 1);
        if (d.st === this.stage) this.as(d.own, d.fn);
      }
    }
    this.gas.step(dt);
    stepDecoys(this, dt);
    this.stepEnemies(dt);
    stepFire(this, dt);
    this.stepShots(dt);
    this.stepZones(dt);
    this.stepPicks(dt);
    this.dark = Math.max(0, this.dark - dt);
    if (this.sonarCd > 0) this.sonarCd -= dt;
    if (this.sonar) {
      const s = this.sonar;
      s.r += 34 * dt;
      for (const t of this.things)
        if (!t.seen && Math.hypot(t.x - s.x, t.z - s.z) < s.r) {
          t.seen = true;
          this.emit('found', { x: t.x, z: t.z, kind: t.kind });
        }
      for (const e of this.enemies) {
        const d = Math.hypot(e.x - s.x, e.z - s.z);
        if (e.dead || e.mark > 0 || d > EARSHOT || d > s.r || d < s.r - 34 * dt * 2) continue;
        e.mark = MARK_T;
        e.awake = true;
        if (this.n('siren') && !e.owner) this.hit(e, p.s.dmg * 6, { proc: 0 });
      }
      if (s.r > 54) this.sonar = null;
    }
    this.revealT -= dt;
    if (this.revealT <= 0) {
      this.revealT = 0.15;
      const ci = Math.floor(p.x + H),
        cj = Math.floor(p.z + H);
      for (let j = -11; j <= 11; j++)
        for (let i = -13; i <= 13; i++) {
          if (i * i * 0.7 + j * j > 118) continue;
          const a = ci + i,
            b = cj + j;
          if (a >= 0 && b >= 0 && a < N && b < N) this.reveal[b * N + a] = 1;
        }
      for (const t of this.things) if (!t.seen && under(t.x - p.x, t.z - p.z, 11)) t.seen = true;
      // Whatever a teammate finds goes on your map too.
      for (const q of this.team)
        if (q.brain && !q.dead) {
          const ci = Math.floor(q.x + H),
            cj = Math.floor(q.z + H);
          for (let j = -7; j <= 7; j++)
            for (let i = -7; i <= 7; i++) {
              const a = ci + i,
                b = cj + j;
              if (i * i + j * j <= 50 && a >= 0 && b >= 0 && a < N && b < N) this.reveal[b * N + a] = 1;
            }
          for (const t of this.things)
            if (!t.seen && Math.hypot(t.x - q.x, t.z - q.z) < 7) {
              t.seen = true;
              if (t.kind === 'beacon') this.emit('scout', { who: q });
            }
        }
    }
  }
  player(dt: number, I: Input) {
    const p = this.p,
      S = p.s;
    p.sinceHurt += dt;
    if (p.inv > 0) p.inv -= dt;
    if (p.flash > 0) p.flash -= dt;
    if (p.slow > 0) p.slow -= dt;
    if (p.noheal > 0) p.noheal -= dt;
    for (const b of Object.values(p.buffs)) {
      if (b.t > 0 && (b.t -= dt) <= 0) {
        b.n = 0;
        this.calc();
      }
    }
    if (p.clubT > 0) p.clubT -= dt;
    if (p.bubbleT > 0) p.bubbleT -= dt;
    if (p.inkT > 0) p.inkT -= dt;
    if (p.gearT > 0) p.gearT -= dt;
    if (p.wakeT > 0 && (p.wakeT -= dt) <= 0) p.wakeN = 0;
    if (p.whistleT > 0 && (p.whistleT -= dt) <= 0) this.calc();
    if (p.shield > 0) p.shield = Math.max(0, p.shield - dt * p.maxHp * 0.03);
    if (!(p.noheal > 0)) {
      this.heal(S.regen * dt, true);
      if (p.cls === 'anchor' && p.sinceHurt > 4 && p.hp < p.maxHp) this.heal(p.maxHp * 0.05 * dt, true);
      if (p.sinceHurt > 4 && this.n('poultice'))
        this.heal(3 * this.n('poultice') * (1 + 0.2 * (p.level - 1)) * dt, true);
    }
    const g = this.gas.at(1, p.x, p.z);
    if (g > 0.1 && p.inv <= 0) {
      p.gasT = (p.gasT || 0) + dt;
      if (p.gasT > 0.33) {
        p.gasT = 0;
        this.hurt((4.5 + 2 * this.enemyLevel) * Math.min(1.4, 0.5 + g), null, { dot: 1, by: 'Poison gas' });
        if (p.dead) return;
      }
    }
    for (let i = 1; i < 4; i++)
      if (p.ch[i] < p.maxCh[i]) {
        const hold = (i === 1 && p.weapon) || (i === 3 && p.melt > 0);
        if (!hold) p.cd[i] -= dt;
        if (p.cd[i] <= 0) {
          p.ch[i]++;
          p.cd[i] = p.ch[i] < p.maxCh[i] ? this.cdOf(i) : 0;
          if (p.maxCh[i] === 1) this.emit('ready', { i });
        }
      } else if (p.ch[i] > p.maxCh[i]) p.ch[i] = p.maxCh[i];
    p.aim = Math.atan2(I.ax - p.x, I.az - p.z);
    let mx = I.mx,
      mz = I.mz;
    const ml = Math.hypot(mx, mz);
    if (ml > 1) {
      mx /= ml;
      mz /= ml;
    }
    const K = SKILLS[p.cls];
    let spd = S.spd * (p.slow > 0 ? 0.6 : 1) * (p.brain ? p.hurry || 1 : 1) * (p.heave > 0 ? 1.35 : 1);
    spd *= K.speed ? K.speed(this, p) : 1;
    if (p.dash) {
      const d = p.dash;
      d.t -= dt;
      p.vx = d.x * d.s;
      p.vz = d.z * d.s;
      if (d.tick) d.tick(dt);
      if (d.t <= 0) {
        p.dash = null;
        p.vx *= 0.25;
        p.vz *= 0.25;
        if (d.end) d.end();
      }
    } else {
      const k = 1 - Math.exp(-p.c.heft[ml > 0.05 ? 0 : 1] * dt);
      p.vx += (mx * spd - p.vx) * k;
      p.vz += (mz * spd - p.vz) * k;
    }
    const ghost = p.dash && p.dash.ghost;
    const steps = Math.ceil((Math.hypot(p.vx, p.vz) * dt) / 0.35) || 1,
      ox = p.x,
      oz = p.z;
    for (let i = 0; i < steps; i++) {
      p.x += (p.vx * dt) / steps;
      p.z += (p.vz * dt) / steps;
      if (!ghost) this.map.collide(p, p.r);
    }
    for (const e of this.enemies)
      if (e.def.heavy && !e.dead && !e.hidden && !p.dash && e.spawnT <= 0) {
        const dx = p.x - e.x,
          dz = p.z - e.z,
          m = e.r * 0.85 + p.r;
        if (!under(dx, dz, m)) continue;
        const d = Math.hypot(dx, dz);
        if (d > 0.01) {
          p.x += (dx / d) * (m - d);
          p.z += (dz / d) * (m - d);
          this.map.collide(p, p.r);
        }
      }
    if (ghost) {
    } else if (this.map.blocked(p.x, p.z)) {
      p.x = p.fx ?? this.map.spawn.x;
      p.z = p.fz ?? this.map.spawn.z;
    } else {
      p.fx = p.x;
      p.fz = p.z;
    }
    const v = Math.min(40, Math.hypot(p.x - ox, p.z - oz) / dt);
    p.moving = v;
    p.still = v < 0.6 ? p.still + dt : 0;
    p.walk += v * dt * 2.1;
    if (this.n('segment')) p.coil = Math.min(1, p.coil + (v * dt) / 38);
    p.rot += angDiff(p.aim, p.rot) * (1 - Math.exp(-p.c.heft[2] * dt));
    for (let i = 0; i < 3; i++) p.pose[i] *= Math.exp(-9 * dt);
    // not while in enemy gas: it would come along, and take twice as long to get out of
    if (v > 2 && this.gas.total > 0 && this.gas.at(1, p.x, p.z) < 0.02)
      this.gas.push(p.x, p.z, 1.2, p.vx * 0.12, p.vz * 0.12);
    stepKit(p, dt);
    K.update(this, p, I, dt);
    for (let i = 1; i < 4; i++) {
      const key = NAMES[i]!,
        kept = I[`${key}T` as const] !== undefined;
      if (!I[key]) continue;
      if (i === 1 && K.altFree && K.altFree(this, p)) {
        I[key] = false;
        continue;
      }
      if (i === 3 && K.specFree?.(this, p)) {
        I[key] = false;
        continue;
      }
      if (p.ch[i] > 0 && !(p.dash && K.dash === i)) {
        const did = K.cast[i]!(this, p, I);
        if (did === 'wait') {
          if (!kept) I[key] = false;
        } else if (did !== false) {
          I[key] = false;
          if (p.ch[i] === p.maxCh[i]) p.cd[i] = this.cdOf(i);
          p.ch[i]--;
          if (i === 1) this.onAlt(I);
          if (i === 2) this.onUtil();
          if (i === 3 && !K.ownSpec) this.onSpec();
        } else I[key] = false;
      } else if (!kept) I[key] = false;
    }
    const sp = this.n('spear');
    if (sp && (p.spearT -= dt) <= 0) {
      let b: Enemy | null = null;
      for (const e of this.enemies)
        if (!e.dead && !e.hidden && !e.shut && !e.owner && e.spawnT <= 0 && Math.hypot(e.x - p.x, e.z - p.z) < 14 + e.r)
          if (!b || e.hp > b.hp) b = e;
      if (b) {
        p.spearT = 6;
        this.emit('beam', { a: [p.x, 1.4, p.z], b: [b.x, 1, b.z], col: 'gold' });
        this.emit('slam', { x: b.x, z: b.z, r: 1.4 });
        this.hit(b, S.dmg * 5 * sp, { proc: 0.4 });
      }
    }
    const lu = this.n('lure');
    if (lu) {
      p.lureA += dt * 2.2;
      p.lureT -= dt;
      if (p.lureT <= 0) {
        const lx = p.x + Math.sin(p.lureA) * 1.6,
          lz = p.z + Math.cos(p.lureA) * 1.6;
        const e = this.closest(lx, lz, 9);
        if (e) {
          p.lureT = 0.8;
          this.emit('beam', { a: [lx, 1.8, lz], b: [e.x, 1, e.z], col: 'gold' });
          this.hit(e, S.dmg * 1.7 * lu, { proc: 0.4 });
        }
      }
    }
  }
  cdOf(i: number) {
    const p = this.p;
    return p.c.cds[i] * p.s.cdr * (i === 1 ? Math.pow(0.65, this.n('spare')) : 1);
  }
  /** The right-click skill was used: the pilot fish goes for whoever is nearest the aim. */
  onAlt(I: Input) {
    const p = this.p,
      k = this.n('pilot');
    if (!k) return;
    const a = Math.atan2(I.ax - p.x, I.az - p.z),
      d = Math.min(12, Math.hypot(I.ax - p.x, I.az - p.z)),
      e = this.closest(p.x + Math.sin(a) * d, p.z + Math.cos(a) * d, 5) ?? this.closest(p.x, p.z, 10);
    if (!e) return;
    this.emit('bite', { x: e.x, z: e.z, who: p });
    this.after(0.25, () => !e.dead && this.hit(e, p.s.dmg * (1 + 8 * k), { proc: 1, chain: { pilot: 1 } }));
  }
  onUtil() {
    bubble(this, this.p);
    shakeOff(this, this.p);
    const k = this.n('net'),
      p = this.p;
    if (k) {
      const x = p.x,
        z = p.z;
      this.emit('net', { x, z, r: 4.5 });
      for (const e of this.enemies)
        if (!e.dead && Math.hypot(e.x - x, e.z - z) < 4.5 + e.r) {
          if (!e.boss) e.root = Math.max(e.root, 1 + 0.6 * k);
          this.hit(e, p.s.dmg * (2 + 4 * k), { proc: 0.5 });
        }
    }
  }
  onSpec() {
    const p = this.p;
    let k = this.n('well');
    if (k) {
      this.emit('implode', { x: p.x, z: p.z, r: 10 });
      for (const e of this.enemies)
        if (!e.def.heavy && Math.hypot(e.x - p.x, e.z - p.z) < 11) {
          e.kx += (p.x - e.x) * 3.6;
          e.kz += (p.z - e.z) * 3.6;
        }
      this.after(0.35, () => this.blast(p.x, p.z, 6, p.s.dmg * (2 + 3 * k), { proc: 0.5 }));
      for (const i of [1, 2]) p.ch[i] = p.maxCh[i];
    }
    k = this.n('plate');
    if (k) {
      p.shield = Math.max(p.shield, p.maxHp * (0.05 + 0.2 * k));
      this.emit('shield', { x: p.x, z: p.z });
    }
  }
  closest(x: number, z: number, r: number, not?: Enemy): Enemy | null {
    let b: Enemy | null = null,
      bd = r;
    for (const e of this.enemies) {
      if (e.dead || e.hidden || e.shut || e.spawnT > 0 || e === not) continue;
      const d = Math.hypot(e.x - x, e.z - z) - e.r;
      if (d < bd) {
        bd = d;
        b = e;
      }
    }
    return b;
  }

  stepEnemies(dt0: number) {
    const M = this.map,
      E = this.enemies,
      gas = this.gas,
      sw = this.mod('swift'),
      me = this.me,
      alive = this.alive(),
      go = this.gasOwner;
    let p = me;
    for (const e of E) {
      if (e.dead) continue;
      let dt = dt0;
      if (e.flash > 0) e.flash -= dt;
      if (e.spawnT > 0) {
        e.spawnT -= dt;
        if (!e.owner) continue;
      }
      if (e.owner) {
        continue;
      }
      if (this.mates) {
        e.tgT = (e.tgT || 0) - dt;
        if (!e.tg || e.tg.dead || e.tgT <= 0) {
          e.tgT = 1.1;
          let b: Player | null = null,
            bd = 1e9;
          for (const q of alive) {
            const d = Math.hypot(q.x - e.x, q.z - e.z) * (q === e.tg ? 0.75 : 1);
            if (d < bd) {
              bd = d;
              b = q;
            }
          }
          e.tg = b || me;
        }
        p = this.p = e.tg;
      }
      if (this.decoys.length) p = this.p = fooled(this, e, e.tg ?? me);
      for (let i = e.dots.length - 1; i >= 0; i--) e.dots[i].t -= dt;
      e.tick = (e.tick || 0) + dt;
      const g = gas.total > 0 && !e.hidden ? gas.at(0, e.x, e.z) : 0;
      if (g > 0.06) {
        e.toxin = Math.min(20, e.toxin + dt * (2 + 5 * Math.min(g, 1.4)));
        e.toxT = 2.5;
      } else if (e.toxT > 0) e.toxT -= dt;
      else if (e.toxin > 0) e.toxin = Math.max(0, e.toxin - dt * 6);
      if (e.tick >= 0.25) {
        let d = 0;
        for (const q of e.dots) d += q.dps;
        d *= e.tick;
        if (d > 0) this.as(e.dots[0]?.own || p, () => this.hit(e, d, { proc: 0, dot: 1, nocrit: 1, kind: 'rust' }));
        if (e.dead) continue;
        e.dots = e.dots.filter(q => q.t > 0);
        if (g > 0.06)
          this.as(go, () =>
            this.hit(e, go.s.dmg * (1.4 * Math.min(1.15, g) + 0.04 * e.toxin) * e.tick * (0.6 + 0.4 * go.s.as), {
              proc: 0.12,
              dot: 1,
              kind: 'gas',
            }),
          );
        e.tick = 0;
        if (e.dead) continue;
      }
      if (e.shielded > 0) e.shielded -= dt;
      if (e.mark > 0) e.mark -= dt;
      e.x += e.kx * dt;
      e.z += e.kz * dt;
      const kd = Math.exp(-7 * dt);
      e.kx *= kd;
      e.kz *= kd;
      if (e.frozen > 0) {
        e.frozen -= dt;
        M.collide(e, e.r);
        continue;
      }
      if (e.stun > 0) {
        e.stun -= dt;
        if (e.st < 0.2) e.st = 0.2;
        M.collide(e, e.r);
        continue;
      }
      if (e.chill > 0) e.chill -= dt;
      if (e.snag > 0) e.snag -= dt;
      if (e.root > 0) e.root -= dt;
      if (!e.awake) {
        if (under(e.x - p.x, e.z - p.z, 13) && M.los(e.x, e.z, p.x, p.z)) e.awake = true;
        else continue;
      }
      e.losT -= dt;
      if (e.losT <= 0) {
        e.losT = 0.2;
        e.los = M.los(e.x, e.z, p.x, p.z);
      }
      const slow = (e.chill > 0 ? 0.6 : 1) * (g > 0.06 ? 1 - Math.min(0.5, 0.22 + e.toxin * 0.016) : 1);
      e.mul = slow * sw * (e.snag > 0 ? 0.5 : 1) * (e.root > 0 ? 0 : 1) * (e.mark > 0 && !e.boss ? 1.3 : 1);
      e.hold = slow;
      if (e.def.fury && !e.phase && e.hp < e.maxHp * 0.5) {
        e.phase = 1;
        this.emit('phase', { x: e.x, z: e.z, n: 2, who: e.type });
      }
      const ox = e.x,
        oz = e.z;
      if (e.panic! > 0) stepPanic(this, e, dt);
      else if (!p.dead || e.boss) AI[e.type]?.(this, e, dt * (0.4 + 0.6 * slow), dt);
      if (e.dead) continue;
      e.speed = Math.hypot(e.x - ox, e.z - oz) / dt;
      e.walk += (e.speed * dt * 2.4) / Math.sqrt(e.scale);
      for (let i = 0; i < 3; i++) if (!e.poseHold) e.pose[i] *= Math.exp(-7 * dt);
      if (e.elite && e.boss) this.bossPower(e, dt);
      else if (e.elite) {
        e.eliteT -= dt;
        if (e.eliteT <= 0) {
          if (e.elite === 'boiling') {
            e.eliteT = 0.45;
            this.zone({
              shape: 'circle',
              x: e.x,
              z: e.z,
              r: 0.9,
              dur: 0.01,
              linger: 3,
              dmg: e.dmg * 0.35,
              col: 'fire',
              src: e,
              mute: 1,
            });
          } else if (e.elite === 'voltaic') e.eliteT = 9;
          else if (e.elite === 'abyssal') {
            e.eliteT = 1.2;
            gas.add(1, e.x, e.z, 1.6, 0.5);
          } else e.eliteT = 9;
        }
        if ((e.burstT -= dt) <= 0 && !e.hidden) {
          if (!e.los || Math.hypot(e.x - p.x, e.z - p.z) > 13) e.burstT = 0.5;
          else this.eliteBurst(e);
        }
      }
    }
    this.p = me;
    // Keep bodies apart. Every pair is looked at, so where they are is copied out first: three numbers to a body.
    const B = BODIES,
      at = SPOTS;
    B.length = at.length = 0;
    for (const e of E)
      if (!e.dead && !e.owner && !e.hidden) {
        B.push(e);
        at.push(e.x, e.z, e.r);
      }
    for (let i = 0; i < B.length; i++) {
      const a = B[i];
      if (a.boss) continue;
      const r = at[i * 3 + 2];
      let x = at[i * 3],
        z = at[i * 3 + 1];
      for (let k = i * 3 + 3; k < at.length; k += 3) {
        const m = r + at[k + 2],
          dx = at[k] - x;
        if (dx > m || dx < -m) continue;
        const dz = at[k + 1] - z;
        if (dz > m || dz < -m || dx * dx + dz * dz > m * m * 1.000001) continue;
        const d = Math.hypot(dx, dz) || 0.01;
        if (d >= m) continue;
        const b = B[k / 3],
          f = ((m - d) / d) * 0.35,
          h = b.def.heavy ? 1 : a.def.heavy ? 0 : 0.5;
        x -= dx * f * h;
        z -= dz * f * h;
        if (!b.boss) {
          at[k] += dx * f * (1 - h);
          at[k + 1] += dz * f * (1 - h);
        }
      }
      at[i * 3] = x;
      at[i * 3 + 1] = z;
    }
    for (let i = 0; i < B.length; i++) {
      B[i].x = at[i * 3];
      B[i].z = at[i * 3 + 1];
    }
    for (const e of E)
      if (!e.dead && !e.owner && e.type !== 'coil') {
        M.collide(e, e.r);
        if (e.y > 0) continue;
        if (M.blocked(e.x, e.z)) {
          if (e.fx !== undefined) {
            e.x = e.fx;
            e.z = e.fz!;
            e.kx = e.kz = 0;
          } else {
            const q = M.freeNear(e.x, e.z, 0.3);
            e.x = q.x;
            e.z = q.z;
          }
        } else {
          e.fx = e.x;
          e.fz = e.z;
        }
      }
    for (let i = E.length - 1; i >= 0; i--) if (E[i].dead) E.splice(i, 1);
  }
  touch(e: Enemy, r: number, mul = 1) {
    let hit = false;
    for (const q of this.team)
      if (!q.dead && under(q.x - e.x, q.z - e.z, e.r + r)) {
        hit = true;
        this.as(q, () => this.hurt(e.dmg * mul, e));
      }
    return hit;
  }
  // Elites carry a small boss-style bullet pattern of their own.
  eliteBurst(e: Enemy) {
    const p = this.p,
      a = this.dirTo(e, p),
      more = Math.min(6, this.stage);
    e.flash = 0.09;
    this.emit('sfx', { k: 'chime', x: e.x, z: e.z });
    if (e.elite === 'boiling') {
      e.burstT = 2.8;
      const k = 10 + more;
      for (let i = 0; i < k; i++) this.enemyShot(e, (i / k) * TAU + e.walk, 5.6, 0.5, 'ember', { life: 3 });
    } else if (e.elite === 'frigid') {
      e.burstT = 2.5;
      for (let j = 0; j < 3; j++)
        this.after(j * 0.16, () => {
          if (!e.dead)
            for (const o of [-0.34, 0, 0.34])
              this.enemyShot(e, this.dirTo(e, p) + o + (j - 1) * 0.1, 8.4, 0.5, 'frost', { life: 2.6 });
        });
    } else if (e.elite === 'voltaic') {
      e.burstT = 2.7;
      for (let i = 0; i < 4; i++) this.enemyShot(e, a + (i - 1.5) * 0.8, 5, 0.5, 'volt', { homing: 1.35, life: 3.4 });
    } else {
      e.burstT = 2.2;
      const k = 14 + more;
      for (let i = 0; i < k; i++) this.enemyShot(e, (i / k) * TAU + e.walk, 5.4, 0.4, 'lure', { curve: 0.3, life: 4 });
    }
  }
  // Aim where the player is going, not where they are.
  lead(e: Pt, spd: number, k = 0.6) {
    const p = this.p,
      t = Math.min(0.9, Math.hypot(p.x - e.x, p.z - e.z) / spd) * k;
    return Math.atan2(p.x + p.vx * t - e.x, p.z + p.vz * t - e.z);
  }
  enemyShot(e: Attacker, a: number, spd: number, mul: number, kind: ShotKind, o: Partial<Shot> = {}) {
    return this.shoot({
      x: e.x + Math.sin(a) * e.r * 0.7,
      z: e.z + Math.cos(a) * e.r * 0.7,
      a,
      spd,
      dmg: e.dmg * mul,
      r: 0.3,
      life: 5,
      kind,
      team: 'e',
      src: e,
      ...o,
    });
  }
  stepShots(dt: number) {
    const M = this.map,
      S = this.shots,
      me = this.me;
    for (let i = S.length - 1; i >= 0; i--) {
      const s = S[i];
      const p = (this.p = s.own || me);
      s.age += dt;
      let gone = s.age >= s.life;
      if (s.lob) {
        const u = Math.min(1, s.age / s.life);
        s.x = s.x0 + (s.x1 - s.x0) * u;
        s.z = s.z0 + (s.z1 - s.z0) * u;
        s.y = 1 + Math.sin(u * Math.PI) * s.lob;
        if (gone) s.land?.(s);
      } else {
        if (s.homing) {
          let t =
            s.team === 'e'
              ? p.dead
                ? this.alive()[0] || p
                : p
              : s.target && !s.target.dead && !s.target.hidden
                ? s.target
                : (s.target = this.closest(s.x, s.z, 13));
          if (t) {
            const w = angDiff(this.dirTo(s, t), s.a),
              m = s.homing * dt;
            s.a += clamp(w, -m, m);
            s.vx = Math.sin(s.a) * s.spd;
            s.vz = Math.cos(s.a) * s.spd;
            s.rot = s.a;
          }
        }
        if (s.accel) {
          s.spd = Math.max(s.min || 0, s.spd + s.accel * dt);
          s.vx = Math.sin(s.a) * s.spd;
          s.vz = Math.cos(s.a) * s.spd;
        }
        if (s.curve) {
          s.a += s.curve * dt;
          s.vx = Math.sin(s.a) * s.spd;
          s.vz = Math.cos(s.a) * s.spd;
          s.rot = s.a;
        }
        s.x += s.vx * dt;
        s.z += s.vz * dt;
        if (s.bounce && M.blocked(s.x, s.z)) {
          s.bounce--;
          const X = s.x - s.vx * dt,
            Z = s.z - s.vz * dt,
            bx = M.blocked(s.x, Z),
            bz = M.blocked(X, s.z);
          if (bx || !bz) s.vx = -s.vx;
          if (bz || !bx) s.vz = -s.vz;
          s.x = X;
          s.z = Z;
          s.a = Math.atan2(s.vx, s.vz);
          this.emit('clank', { x: X, z: Z });
        } else if (!s.ghost && M.blocked(s.x, s.z)) {
          gone = true;
          this.emit('poof', { x: s.x, z: s.z, kind: s.kind, wall: 1 });
          if (s.onWall) s.onWall(s);
        } else if (s.team === 'e') {
          for (const q of this.team)
            if (!q.dead && q.inv <= 0 && under(s.x - q.x, s.z - q.z, s.r + q.r * 0.72)) {
              this.as(q, () => this.hurt(s.dmg, s.src));
              gone = true;
              this.emit('poof', { x: s.x, z: s.z, kind: s.kind });
              break;
            }
        } else
          for (const e of this.enemies) {
            if (e.dead || e.hidden || e.spawnT > 0) continue;
            const root = e.owner || e;
            if (s.hits && s.hits.has(root)) continue;
            const dx = s.x - e.x,
              dz = s.z - e.z,
              m = s.r + e.r;
            if (dx * dx + dz * dz < m * m) {
              if (s.yank && !e.def.heavy) {
                e.kx += (p.x - e.x) * 2.4;
                e.kz += (p.z - e.z) * 2.4;
              }
              if (s.wound) this.wound(root);
              if (s.steady) p.steady = Math.min(1, p.steady + 0.02);
              this.hit(e, s.dmg, { proc: s.proc, chain: s.chain, dir: s.a, kb: s.kb, kind: s.kind, stun: s.stun });
              if (s.pierce > 0) {
                s.pierce--;
                (s.hits || (s.hits = new Set<Enemy>())).add(root);
              } else {
                gone = true;
                this.emit('poof', { x: s.x, z: s.z, kind: s.kind });
                break;
              }
            }
          }
      }
      if (s.team === 'p' && !s.lob && this.peril) disturb(this, s.x, s.z, s.r);
      if (gone) S.splice(i, 1);
    }
    this.p = me;
  }
  stepZones(dt: number) {
    const p = this.p,
      Z = this.zones;
    for (let i = Z.length - 1; i >= 0; i--) {
      const z = Z[i];
      z.t += dt;
      if (z.follow) {
        z.x = z.follow.x;
        z.z = z.follow.z;
        if (z.follow.dead || (z.breath && (z.follow.stun > 0 || z.follow.frozen > 0))) {
          Z.splice(i, 1);
          continue;
        }
      }
      if (z.src && z.src.dead && z.t < z.dur && !z.orphan && z.src.type !== undefined && z.col !== 'ice') {
        Z.splice(i, 1);
        continue;
      }
      if (!z.fired && z.t >= z.dur) {
        z.fired = true;
        if (!z.mute) this.emit('strike', { z });
        if (z.onFire) z.onFire(z);
        if (z.dmg && !z.linger)
          for (const q of this.team)
            if (!q.dead && this.inZone(z, q.x, q.z, q.r)) this.as(q, () => this.hurt(z.dmg, z.src, { by: z.by }));
        if (!z.linger) {
          Z.splice(i, 1);
          continue;
        }
        z.lt = 0;
      }
      if (z.fired) {
        if (z.spin) z.rot += z.spin * dt;
        z.lt += dt;
        if ((z.tk -= dt) <= 0)
          for (const q of this.team)
            if (!q.dead && this.inZone(z, q.x, q.z, q.r)) {
              z.tk = z.every || 0.5;
              this.as(q, () => this.hurt(z.dmg, z.src, { by: z.by, dot: z.every ? 0 : 1 }));
            }
        if (z.lt >= z.linger) Z.splice(i, 1);
      }
    }
  }
  stepPicks(dt: number) {
    const p = this.p,
      P = this.picks;
    for (let i = P.length - 1; i >= 0; i--) {
      const q = P[i];
      q.t += dt;
      if (q.y > 0.35 || q.vy > 0) {
        q.vy -= 26 * dt;
        q.y += q.vy * dt;
        if (q.y < 0.35) {
          q.y = 0.35;
          q.vy = q.vy < -4 ? -q.vy * 0.35 : 0;
          if (!q.vy) q.vx = q.vz = 0;
        }
      }
      q.x += q.vx * dt;
      q.z += q.vz * dt;
      if (q.vx || q.vz) this.map.collide(q, 0.3);
      const d = Math.hypot(p.x - q.x, p.z - q.z);
      if (q.kind === 'gold') {
        if (q.t > 0.45) {
          const s = 4 + 30 * Math.min(1, q.t - 0.45);
          if (d < 0.8) {
            p.gold += q.v;
            this.goldTotal += q.v;
            this.emit('gold');
            P.splice(i, 1);
            continue;
          }
          q.x += ((p.x - q.x) / d) * s * dt;
          q.z += ((p.z - q.z) / d) * s * dt;
        }
      } else if (q.t > 0.7 && d < 1.15 && !p.dead) {
        P.splice(i, 1);
        this.give(q.id, q.solo);
      }
    }
  }
}
