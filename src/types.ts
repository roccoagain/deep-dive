// Shared shapes for the whole game. Types only: nothing here exists at run time.
import type { GameMap } from './map';

/** A yes or no that the simulation often writes as 1 or 0. */
export type Flag = boolean | 0 | 1;
/** A spot on the sea floor. */
export interface Pt {
  x: number;
  z: number;
}
export type Vec3 = [x: number, y: number, z: number];
export type RGB = [r: number, g: number, b: number];
/** Seeded random numbers: call for 0 to 1, or use the helpers. */
export interface Rng {
  (): number;
  range(a: number, b: number): number;
  int(a: number, b: number): number;
  pick<T>(a: readonly T[]): T;
}
/** Walking distance from one spot to every cell; -1 is unreachable. */
export type Flow = Int16Array;

// ---------- ids ----------
export type ClassId = 'riveter' | 'anchor' | 'plume' | 'marlin' | 'brood' | 'mako' | 'flare';
export type DiffId = 'shallows' | 'open' | 'crush';
export type BossId = 'crab' | 'angler' | 'coil' | 'bell' | 'mantis' | 'bathyarch' | 'gazer';
export type EnemyId =
  | BossId
  | 'skitter'
  | 'dart'
  | 'mortar'
  | 'ray'
  | 'spitter'
  | 'puffer'
  | 'jelly'
  | 'diver'
  | 'lurker'
  | 'chorister'
  | 'boilworm'
  | 'snapper'
  | 'dragon'
  | 'watcher'
  | 'helmsman'
  | 'geodeback'
  | 'hagfish'
  | 'shellback'
  | 'coilseg';
export type EliteId = 'boiling' | 'frigid' | 'voltaic' | 'abyssal';
export type ItemId =
  | 'bearings'
  | 'flippers'
  | 'coral'
  | 'barnacle'
  | 'poultice'
  | 'rust'
  | 'doubloon'
  | 'bulkhead'
  | 'blastcap'
  | 'bell'
  | 'knife'
  | 'scales'
  | 'eel'
  | 'harpoon'
  | 'leech'
  | 'adrenal'
  | 'spare'
  | 'roe'
  | 'urchin'
  | 'chum'
  | 'net'
  | 'valve'
  | 'chamber'
  | 'sponge'
  | 'eye'
  | 'lung'
  | 'conch'
  | 'pearl'
  | 'smoker'
  | 'well'
  | 'tooth'
  | 'plate'
  | 'lure'
  | 'segment'
  | 'crown'
  | 'clapper'
  | 'club'
  | 'compass'
  | 'shoal'
  | 'whistle'
  | 'limpet'
  | 'icepick'
  | 'cell'
  | 'spores'
  | 'wake'
  | 'spear'
  | 'mirror'
  | 'glass'
  | 'siren'
  | 'ballast'
  | 'watch'
  | 'ledger'
  | 'heart'
  | 'tide'
  | 'decoy'
  | 'ink'
  | 'pilot'
  | 'gauge'
  | 'charge'
  | 'tank'
  | 'frost'
  | 'swell'
  | 'hush';
export type BiomeId = 'shelf' | 'kelp' | 'ruins' | 'wreck' | 'vents' | 'glass' | 'whale' | 'hadal';
export type ModId = 'rich' | 'feeding' | 'quiet' | 'dark' | 'swift' | 'twin' | 'toll';
export type SiteKind = 'vault' | 'market' | 'spring' | 'nest' | 'garden';
export type ThingKind =
  'chest' | 'big' | 'legend' | 'trio' | 'clam' | 'altar' | 'barrel' | 'swap' | 'vent' | 'idol' | 'locker' | 'beacon' | 'gate';
export type ShotKind =
  | 'rivet'
  | 'breach'
  | 'hook'
  | 'flask'
  | 'wave'
  | 'harpoon'
  | 'piranha'
  | 'spine'
  | 'deflect'
  | 'spit'
  | 'volt'
  | 'lure'
  | 'bubble'
  | 'bolt'
  | 'ember'
  | 'frost'
  | 'pod'
  | 'wheel';
export type HitKind = ShotKind | 'cut' | 'back' | 'gas' | 'rust' | 'arc' | 'burn';
/** The skills as inputs: 1 is the main one, 2 the dash or guard, 3 the ultimate. */
export type SkillInput = 'alt' | 'util' | 'spec';

// ---------- data tables ----------
export interface DiffDef {
  id: DiffId;
  name: string;
  d: number;
  hurt: number;
  /** How fast ordinary enemies turn up. */
  spawn: number;
  /** Size of a horde. */
  horde: number;
  /** Most enemies alive at once. */
  most: number;
  /** Health and damage of everything that spawns, by stage. The last is for the final boss and every loop after. */
  tough: number[];
  blurb: string;
}
/** Name, text, and the damage numbers shown on the pause screen. */
export type SkillInfo = [name: string, text: string, numbers: [label: string, mult: number][]];
export interface ClassDef {
  passive: [name: string, text: string];
  look: [string, string];
  tips: string[];
  name: string;
  role: string;
  hp: number;
  spd: number;
  /** Weight: how sharply they get going or change direction, how sharply they stop, and how fast the body turns. Higher is nimbler. */
  heft: [go: number, stop: number, turn: number];
  dmg: number;
  armor: number;
  skills: SkillInfo[];
  cds: number[];
}
export interface EnemyDef {
  name: string;
  sub?: string;
  hp: number;
  dmg: number;
  spd: number;
  r: number;
  cost: number;
  minC: number;
  w: number;
  fly?: Flag;
  heavy?: Flag;
  boss?: Flag;
  part?: Flag;
  /** The only place it lives. Without one it turns up everywhere. */
  home?: BiomeId;
  trophy?: ItemId;
  /** What is said when it drops to half health and turns nastier. */
  fury?: string;
}
export interface EliteDef {
  name: string;
  hp: number;
  dmg: number;
  cost: number;
  tier: number;
  color: string;
  d: string;
  /** The power it gives a boss instead. */
  boss: string;
}
export interface ItemDef {
  t: number;
  n: string;
  d: string;
  /** What a cursed relic takes from you. */
  bad?: string;
  /** Seconds until gear can be used again. */
  cd?: number;
}
export interface BiomeDef {
  name: string;
  depth: number;
  blurb: string;
  /** What is out to get you there and nowhere else. */
  danger?: string;
}
/** What a trench modifier can change. */
export type ModStat =
  'loot' | 'spawn' | 'elite' | 'gold' | 'dark' | 'legend' | 'swift' | 'bossLoot' | 'bosses' | 'price' | 'bossHp';
export type ModDef = { name: string; d: string } & Partial<Record<ModStat, number>>;

// ---------- the map ----------
export interface Room extends Pt {
  r: number;
  /** Half depth of a square room, when it differs from r. */
  rz?: number;
  sq?: Flag;
  lm?: Flag;
  site?: SiteKind;
}
/** Two rooms and the half width of the tunnel between them. */
export type Link = [a: Room, b: Room, w: number] & { shut?: boolean };
/** ax, az, bx, bz, radius: a solid capsule around the landmark's center. */
export type LandmarkWall = number[];
export interface LandmarkDef {
  k: string;
  r: number;
  walls: LandmarkWall[];
}
export interface Landmark extends LandmarkDef, Pt {
  s: number;
  far?: Flag;
}
export interface Site extends Pt {
  kind: SiteKind;
  room: Room;
  link: Link;
  r: number;
  shut?: boolean;
  met?: boolean;
}
export interface Current {
  a: Pt;
  b: Pt;
  X: number;
  Z: number;
  w: number;
  l: number;
}
export interface Door extends Pt {
  r: number;
  cells: [cell: number, sdf: number][];
  site: Site;
}

// ---------- input ----------
/** Set to 1 for a player at the keyboard, whose presses are kept for a moment if the skill is not ready. */
type Buffered = Partial<Record<`${SkillInput}T`, number>>;
export interface Input extends Buffered, Partial<Record<SkillInput, boolean>> {
  mx: number;
  mz: number;
  ax: number;
  az: number;
  fire?: boolean;
  altHold?: boolean;
  use?: boolean;
  gear?: boolean;
  sonar?: boolean;
  show?: boolean;
}

// ---------- divers ----------
export interface Stats {
  dmg: number;
  as: number;
  spd: number;
  crit: number;
  armor: number;
  flat: number;
  regen: number;
  block: number;
  cdr: number;
}
export interface Dash {
  t: number;
  x: number;
  z: number;
  s: number;
  ghost?: Flag;
  cut?: Flag;
  tick?(dt: number): void;
  end?(): void;
}
/** Anchor's anchor, once thrown. */
export interface Weapon extends Pt {
  state: 'fly' | 'out' | 'back';
  y: number;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  t: number;
  T: number;
  early?: boolean;
  hits?: Set<Enemy>;
  r0?: number;
}
/** One of Brood's crabs. */
export interface Crab extends Pt {
  y: number;
  vx: number;
  vz: number;
  rot: number;
  cd: number;
  a: number;
  walk: number;
  age: number;
  bite: number;
  /** On her, thrown, on an enemy, sitting where it fell, walking home, rushing home, or part of the king. */
  at: 'home' | 'fly' | 'on' | 'down' | 'walk' | 'back' | 'king';
  /** Seconds spent doing that. */
  t: number;
  /** Who it is on, and bites taken there. */
  e: Enemy | null;
  meal: number;
  /** Bites taken since it hatched, or since its shell cracked. */
  fed: number;
  big?: Flag;
  /** Who it has already run over on this way home. */
  hits?: Set<Enemy>;
}
export interface Hook extends Pt {
  vx: number;
  vz: number;
  d: number;
  max: number;
  t: number;
  e?: Enemy;
  back?: Flag;
}
/** An after-image, drawn by the view. */
export interface Ghost extends Pt {
  rot: number;
  pa?: number;
  /** Held mid-stroke, if it was left by a dash. */
  swim?: readonly [number, number, number, number];
  /** Where it darts in from. */
  from?: Pt;
  t: number;
}
export interface Wander extends Pt {
  th?: Thing;
}
/** What a crewmate is thinking. */
export interface Brain {
  /** Personal offset, 0 to 1, so mates do not act in step. */
  ph: number;
  /** Wander, nerve, loyalty: 0 to 1, drawn anew for every dive. */
  tr: number[];
  map: GameMap | null;
  mode: 'with' | 'roam';
  wait: number;
  stops: number;
  dest: Wander | null;
  last: Wander | null;
  T: Enemy | null;
  t: number;
  hide: boolean;
  gather: number;
  react: number;
  help: number;
  way: Pt | null;
  wayT: number;
  wayF: Flow | null;
  flow: Flow | null;
  sx: number;
  sz: number;
  px: Pt | null;
  still: number;
  ang: number;
  gap: number;
  swap: number;
  walk: boolean;
  pause: number;
  gl: number;
  glT: number;
  grip: number;
  dir: number;
  markT: number;
  mood: string;
}
export interface Player extends Pt {
  cls: ClassId;
  c: ClassDef;
  s: Stats;
  name?: string;
  brain?: Brain;
  I?: Input;
  vx: number;
  vz: number;
  /** Last spot that was clear of walls. */
  fx?: number;
  fz?: number;
  r: number;
  rot: number;
  aim: number;
  hp: number;
  maxHp: number;
  shield: number;
  level: number;
  xp: number;
  gold: number;
  items: Partial<Record<ItemId, number>>;
  itemOrder: ItemId[];
  /** Cooldown, charges and most charges, by skill index. */
  cd: number[];
  ch: number[];
  maxCh: number[];
  buffs: Record<'adrenal' | 'valve', { n: number; t: number }>;
  dealt: number;
  flow: Flow;
  /** The cell the flow should lead to, the one it does, and whether rock has moved since. Sim.flowTo catches it up. */
  flowed: { at: number; of: number; old: boolean };
  // timers and stances: running while above 0
  inv: number;
  sinceHurt: number;
  flash: number;
  slow: number;
  noheal: number;
  gasT: number;
  swingT: number;
  comboT: number;
  // drawing
  pose: number[];
  walk: number;
  moving: number;
  swingDir: number;
  gh?: Ghost[];
  // going down
  dead: boolean;
  down: boolean;
  downT: number;
  rev: number;
  helped: boolean;
  // items
  conch: number;
  coil: number;
  /** Hits counted towards the next toll, and seconds until the Headsman's Club is ready. */
  tolls: number;
  clubT: number;
  /** Seconds left of the whistle, seconds until the spear, kills towards the next wave and how long they still count. */
  whistleT: number;
  spearT: number;
  wakeN: number;
  wakeT: number;
  /** Seconds until the next decoy bubble, and the next cloud of ink. */
  bubbleT: number;
  inkT: number;
  /** Times 20 s were spent overcharging with a Depth Gauge. */
  depth: number;
  /** What is in the gear slot, and seconds until it can be used. */
  gear: ItemId | null;
  gearT: number;
  /** Seconds spent standing still. */
  still: number;
  lureT: number;
  lureA: number;
  // shared by several divers
  shot: number;
  combo: number;
  side: boolean;
  dash: Dash | null;
  queued: { at: number; fn(): void } | null;
  hover?: Pt | null;
  hurry: number;
  // Riveter
  /** Steady hands, 0 to 1. */
  steady: number;
  /** Rivets left that hit harder after a roll. */
  hot: number;
  /** Seconds of Overclock left. */
  over: number;
  // Anchor
  weapon: Weapon | null;
  pool: (Pt & { t: number; tk: number; burst?: number }) | null;
  heave: number;
  fist: boolean;
  // Plume
  mist: number;
  mt: number;
  // Marlin
  parry: number;
  links: number;
  linkT: number;
  linkCd: number;
  resets: number;
  evis: number;
  // Brood
  crabs?: Crab[];
  /** All her crabs in one: n is their weight, s its size from 0 to 1, hit the time until its claws land. */
  king: (Pt & { t: number; n: number; s: number; rot: number; walk: number; blow: number; hit: number; up: Flag }) | null;
  // Flare
  /** Seconds Meltdown has been on, 0 when it is off, and when it can next set off items. */
  melt: number;
  meltAt: number;
  // Mako
  grey: number;
  gaff: { t: number } | null;
  hook: Hook | null;
  echo: (Pt & { t: number; a: number; hits: Set<Enemy> }) | null;
  cull: (Pt & { t: number }) | null;
}

// ---------- enemies ----------
export interface TentacleArm extends Pt {
  rot: number;
  t: number;
  len: number;
  dl: number;
  /** Bursts straight up out of the floor instead of falling along a line. */
  up?: Flag;
  z0?: Zone;
}
/** Enough of an enemy to fire a shot or be blamed for a wound. */
export interface Attacker extends Pt {
  r: number;
  dmg: number;
  type: EnemyId;
  elite: EliteId | null;
  dead?: boolean;
  hp?: number;
}
export interface Enemy extends Attacker {
  id: number;
  def: EnemyDef;
  hp: number;
  maxHp: number;
  boss: boolean;
  dead: boolean;
  /** Set on the segments of a long boss: hits count against the owner. */
  owner?: Enemy;
  part?: Flag;
  y: number;
  vx: number;
  vz: number;
  /** Knockback. */
  kx: number;
  kz: number;
  fx?: number;
  fz?: number;
  rot: number;
  scale: number;
  speed: number;
  seed: number;
  value: number;
  reward: number;
  bounty: number;
  event?: boolean;
  capped?: Flag;
  // behavior
  state: string;
  st: number;
  cd: number;
  awake: boolean;
  los: boolean;
  losT: number;
  hidden: Flag;
  mul: number;
  hold: number;
  tg?: Player;
  tgT: number;
  tick: number;
  bit: Flag;
  /** Direction locked in for an attack. */
  la?: number;
  n: number;
  last?: string;
  q?: Pt;
  o?: Pt;
  sub?: number;
  t0: number;
  zone?: Zone;
  dust: number;
  // conditions
  stun: number;
  frozen: number;
  chill: number;
  root: number;
  shielded: number;
  toxin: number;
  toxT: number;
  crystal: number;
  /** Flare's fire: seconds left of it, burning neighbors, time since it last hurt (and below, who lit it). */
  burn: number;
  burnN: number;
  burnTk: number;
  /** Damage not yet shown as a number. */
  burnV: number;
  burnBy?: Player;
  /** How close to catching, 0 to 1, and seconds until it can again after burning out. */
  heat: number;
  ash: number;
  /** Seconds left of being held up by weed. */
  snag: number;
  /** The swell has thrown it against rock already. */
  swept: Flag;
  /** The diver it has its teeth in. */
  grip?: Player;
  /** Seconds left of running from its own fire. */
  panic?: number;
  /** The fire that is reaching for it. */
  lick?: Pt;
  /** Hits taken from someone with a Limpet Drill. */
  limpet?: number;
  dots: { dps: number; t: number; own: Player }[];
  gv: number;
  gn: number;
  // marks left by divers
  /** Until when the enemy counts as being worked on by you. */
  sMe: number;
  cutT: number;
  cutBy?: Player;
  wd: Flag;
  wdT: number;
  preyT: number;
  /** Seconds left of having heard the sonar: easy to see, easy to hurt, and in a hurry. */
  mark: number;
  // drawing
  spawnT: number;
  flash: number;
  walk: number;
  pose: number[];
  poseHold?: Flag;
  links?: Enemy[];
  /** The great eye with its lids closed: nothing gets through. */
  shut?: Flag;
  eliteT: number;
  burstT: number;
  // The Long Coil
  segs?: Enemy[];
  trail?: (Pt & { h?: Flag })[];
  i: number;
  tail?: boolean;
  st0?: number;
  under?: Flag;
  tr: number;
  bitT: number;
  // The Bathyarch
  home?: Pt;
  arms?: TentacleArm[];
  phase: number;
  /** An abyssal boss that has already died once. */
  twice?: Flag;
  /** The Headsman's health when it raised its guard. */
  guard?: number;
}

// ---------- attacks ----------
/** Items already used in this chain of hits. */
export type Chain = Partial<Record<ItemId, number>>;
export interface HitOpts {
  proc?: number;
  chain?: Chain;
  nocrit?: Flag;
  dir?: number;
  stun?: number;
  kb?: number;
  kind?: HitKind;
  dot?: Flag;
  /** Which skill it is, 0 the attack, for the diary. Shots go by their kind. */
  by?: 0 | 1 | 2 | 3;
  /** The part that was struck, when it is not the one that takes the damage. */
  at?: Enemy;
  /** Where the hit came from, when not from the diver. */
  from?: Pt;
}
export interface BlastOpts extends HitOpts {
  quiet?: Flag;
  col?: string;
}
export interface Shot extends Pt {
  team: 'p' | 'e';
  kind: ShotKind;
  own: Player;
  y: number;
  a: number;
  spd: number;
  vx: number;
  vz: number;
  rot: number;
  dmg: number;
  r: number;
  age: number;
  life: number;
  pierce: number;
  proc: number;
  hits: Set<Enemy> | null;
  chain?: Chain;
  kb?: number;
  stun?: number;
  homing?: number;
  target?: Enemy | null;
  accel?: number;
  min?: number;
  curve?: number;
  /** Walls it still bounces off. */
  bounce?: number;
  ghost?: Flag;
  yank?: Flag;
  wound?: Flag;
  /** Landing it builds Riveter's Steady hands. */
  steady?: Flag;
  src?: Attacker | null;
  onWall?: ((s: Shot) => void) | null;
  // lobbed
  lob?: number;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  land?(s: Shot): void;
}
export type ShotSpec = Pick<Shot, 'x' | 'z' | 'a' | 'spd' | 'life' | 'kind'> & Partial<Shot>;
/** A telegraphed attack on the ground. */
export interface Zone extends Pt {
  shape: 'circle' | 'ring' | 'line' | 'cone';
  team: 'p' | 'e';
  col: string;
  rot: number;
  t: number;
  dur: number;
  dmg: number;
  r: number;
  r0: number;
  w: number;
  len: number;
  arc: number;
  /** How long it stays after striking, and how long it has. */
  linger: number;
  lt: number;
  tk: number;
  every?: number;
  spin?: number;
  src?: Enemy;
  follow?: Enemy;
  track?: Enemy;
  fired?: boolean;
  orphan?: Flag;
  mute?: Flag;
  thin?: Flag;
  /** Breathed out by src, and over as soon as src is stunned. */
  breath?: Flag;
  /** What gets the blame, when no enemy does. */
  by?: string;
  onFire?(z: Zone): void;
}
export type ZoneSpec = Pick<Zone, 'shape' | 'x' | 'z'> & Partial<Zone>;

// ---------- things on the floor ----------
/** Chests, traders, the beacon and the ways out. Which extras are set depends on the kind. */
export interface Thing extends Pt {
  id: number;
  kind: ThingKind;
  r: number;
  used: boolean;
  seen: boolean;
  rot: number;
  sealed?: boolean;
  locked?: boolean;
  cost?: number;
  tries?: number;
  uses?: number;
  items?: ItemId[];
  item?: ItemId;
  dest?: 'next' | 'deeper' | 'surface';
  biome?: BiomeId;
  mods?: ModId[];
  /** How far open it is drawn. */
  op?: number;
}
export interface Falling extends Pt {
  y: number;
  vx: number;
  vy: number;
  vz: number;
  t: number;
}
export type Pickup = Falling & ({ kind: 'gold'; v: number } | { kind: 'item'; id: ItemId; solo?: boolean });
export interface Grave extends Pt {
  r: number;
  t: number;
}
export interface Spoil extends Grave {
  paid: number;
}
/** Spends credits on enemies over time. */
export interface Director {
  m: number;
  cr: number;
  t: number;
  lo: number;
  hi: number;
  w: { c: Card; s: Pt; el: EliteId | null; n: number } | null;
}
/** A crowd on its way: it comes from every spot in from, one enemy at a time. */
export interface Horde {
  /** Seconds until the next one climbs out. */
  t: number;
  left: number;
  /** Elites still to come, one at the head of each stream. */
  lead: number;
  from: Pt[];
  kind: EnemyId;
}
export interface Card {
  id: EnemyId;
  cost: number;
}
export interface Beacon {
  state: 'idle' | 'charging' | 'done' | 'over';
  charge: number;
  over: number;
  overN: number;
  t: number;
  inside?: boolean;
  nIn?: number;
  nUp?: number;
  bosses?: Enemy[];
  lastBoss?: Enemy;
  paid?: boolean;
}

// ---------- events ----------
export type PerilCue = 'swell' | 'bump' | 'crack' | 'crash' | 'tick' | 'boom' | 'hum' | 'sing' | 'shadow' | 'thud';
type Who = Pt & { who: Player };
/** Everything the simulation announces, and what comes with it. */
export interface EventMap {
  stage: { biome: BiomeId; mods: ModId[] };
  site: Pt & { kind: SiteKind };
  quake: Pt;
  /** A vent is about to erupt, and then does. */
  rumble: Pt & { r: number };
  erupt: Pt & { r: number };
  /** The place does something: see perils.ts. a: which way, r: how far. */
  peril: Pt & { k: PerilCue; a?: number; r?: number };
  /** A Snapping Shrimp's claw shuts. */
  snap: Pt & { a: number; r: number };
  spike: Pt & { r: number };
  split: Pt;
  grip: Pt & { off?: Flag };
  /** A Boilworm's jet, for as long as it lasts. */
  steam: Pt & { a: number };
  scout: { who: Player };
  found: Pt & { kind: ThingKind };
  sonar: {};
  /** The deep answers a ping: loud counts the ones before it that are still ringing. */
  swarm: Pt & { loud: number };
  horde: { from: Pt[]; n: number };
  // divers
  hurt: Pt & { v: number; big: boolean };
  hurtdot: { v: number };
  block: Pt;
  heal: Pt & { v: number };
  shield: Pt;
  level: Pt;
  ready: { i: number };
  revive: Pt;
  down: Who;
  raised: Who;
  gone: Who;
  died: Pt;
  won: {};
  // hits and items
  hit: Pt & { v: number; crit: boolean; y: number; dot?: Flag; kind?: HitKind };
  clank: Pt;
  execute: Pt;
  rust: Pt;
  freeze: Pt;
  implode: Pt & { r: number };
  conch: Pt & { r: number };
  zap: Pt & { r: number };
  net: Pt & { r: number };
  arc: { a: Vec3; b: Vec3 };
  beam: { a: Vec3; b: Vec3; col: string };
  blast: Pt & { r: number; col?: string };
  poof: Pt & { kind: ShotKind; wall?: Flag };
  // enemies
  spawn: Pt & { type: EnemyId; boss: boolean; elite: EliteId | null; r: number };
  kill: Pt & { type: EnemyId; r: number; elite?: EliteId | null; boss?: boolean; scale?: number };
  leak: Pt;
  strike: { z: Zone };
  /** n: how many it hit, when that is known. */
  slam: Pt & { r: number; foe?: Flag; big?: Flag; n?: number };
  armslam: Pt & { rot: number; len: number };
  burst: Pt;
  dust: Pt;
  phase: Pt & { n: number; shut?: Flag; who?: EnemyId; twice?: Flag };
  blackout: {};
  sfx: Partial<Pt> & { k: 'spit' | 'dart' | 'bolt' | 'swell' | 'roar' | 'chime' | 'beam' | 'toll' };
  // the beacon
  beacon: Pt;
  boss: { types: EnemyId[]; elites: (EliteId | null)[] };
  bossdown: {};
  charged: Pt;
  overcharge: Pt;
  overpay: { n: number };
  /** Salvage left over from the last stage turned into XP. */
  cashed: { gold: number; xp: number };
  // things and items
  gold: {};
  poor: {};
  open: Pt & { kind: ThingKind };
  drop: Pt & { tier: number };
  item: { id: ItemId };
  /** A barter crab asks what you will give it. */
  barter: { thing: Thing };
  swapped: { id: ItemId };
  /** Gear taken from a locker. */
  gear: { id: ItemId };
  charge: Pt & { r: number; from: Pt };
  seep: Pt & { r: number };
  swell: Pt & { r: number };
  hush: Pt & { r: number };
  ink: Pt;
  bite: Pt & { who: Player };
  win: Pt;
  lose: Pt;
  altar: Pt;
  curse: Pt & { id: ItemId };
  // skills
  shot: Pt & { kind: ShotKind; a: number; hot?: Flag };
  overclock: Pt;
  dash: Pt & { kind: 'scuttle' | 'skewer' | 'backwash' | 'roll' | 'carry' };
  windup: Pt;
  refund: Pt;
  swing: Pt & { a: number; dir: number };
  punch: Pt & { a: number; side: number };
  thud: { n: number; a: number };
  throw: Pt;
  recall: Pt;
  catch: Pt;
  heave: Pt;
  maelstrom: Pt;
  flask: Pt;
  gust: Pt & { a: number };
  shatter: Pt & { r: number };
  dissolve: Pt;
  reform: Pt;
  congeal: { spots: Vec3[] };
  cut: Pt & { a: number; dir: number; n: number; end: boolean };
  ripe: Pt & { r: number };
  spend: Pt & { r: number };
  riptide: Pt;
  deflect: Pt;
  slice: Pt & { a: Pt; b: Pt; n: number; big?: Flag };
  tide: Pt;
  evis: Pt & { a: Pt; b: Pt; k: number };
  evisend: Pt;
  hatch: Pt;
  molt: Pt;
  sling: Pt & { a: number };
  latch: Pt;
  /** n: molted crabs still on her. */
  crack: Pt & { n: number };
  callhome: Pt;
  /** k: how full the crab was, 0 to 1. */
  rip: Pt & { k: number };
  claw: Pt & { a: number; n: number };
  crown: Pt;
  kingup: Pt & { s: number };
  kingdown: Pt & { s: number };
  crash: Pt & { r: number; wall?: Flag };
  gut: Pt & { a: number; dir: number; n: number };
  gaff: Pt & { a: Pt; b: Pt; n: number };
  throwhook: Pt;
  hooked: Pt;
  mark: Pt;
  cull: Pt & { kills: number };
  bounty: Pt & { n: number };
  torch: Pt & { a: number };
  /** An enemy caught fire, or stopped burning. */
  /** from: the fire it caught from, when it was not lit by hand. */
  ignite: Pt & { r: number; from?: Pt };
  fizzle: Pt;
  /** A thrown flare landed. */
  flare: Pt;
  meltdown: Pt;
  burnout: Pt;
  /** Cull can now execute something. Raised by the view, for its sound; the simulation never sends it. */
  prey: Pt;
}
export type EventType = keyof EventMap;
/** An event as it sits in the queue. al: a teammate did it, not you. */
export type EventOf<K extends EventType> = { t: K; al?: Flag } & EventMap[K];
export type GameEvent = { [K in EventType]: EventOf<K> }[EventType];
/** Events with nothing to say take no second argument. */
export type EmitArgs<K extends EventType> = {} extends EventMap[K] ? [] : [data: EventMap[K]];
