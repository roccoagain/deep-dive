// Plays the game without graphics, for balance and for trying out new features. How it fights is up to a style
// (styles/), or to the brain crewmates use. Finding its way through a dive and leaving bad gas are the same for all. Anything meant for these
// bots alone goes here and not in src/allies.ts, or crewmates change for players too.
import type { Brain, ClassId, Enemy, Flow, Input, Pickup, Player, Pt, Thing } from '../src/types';
import type { Sim } from '../src/sim';
import { Eyes } from './eyes';
import { Fighter } from './fight';
import { Human, type Limits } from './human';
import type { Style, Trim } from './style';

/** The modules of the game to play. Handed over rather than imported, so that two versions can be compared. */
export type Game = Pick<typeof import('../src/sim'), 'Sim'> &
  Pick<typeof import('../src/allies'), 'think'> &
  Pick<typeof import('../src/data'), 'CLASSES' | 'ENEMIES' | 'ELITES' | 'DIFFS' | 'ITEMS' | 'ITEM_IDS'>;
export const loadGame = async (root: string): Promise<Game> => {
  const [sim, allies, data] = await Promise.all(['sim', 'allies', 'data'].map(m => import(`${root}/src/${m}.ts`)));
  return { ...sim, ...allies, ...data };
};

/** For the crewmates' brain: those who keep their distance. The rest fight up close, and do worse when told to back off. */
const KITERS: ClassId[] = ['riveter', 'flare', 'plume', 'brood'];
/** Wander, nerve and loyalty, 0 to 4, for the crewmates' brain. Crewmates draw theirs at random; here they stay put, so that runs compare. */
const NATURE: Record<ClassId, number[]> = {
  riveter: [2, 2, 3],
  anchor: [1, 3, 4],
  plume: [2, 1, 2],
  marlin: [4, 4, 1],
  brood: [2, 1, 3],
  mako: [3, 3, 3],
  flare: [2, 3, 2],
};
/** Seconds into a stage after which it uses sonar if the beacon has not turned up, and between two tries. */
const PING = 120,
  PING_AGAIN = 45;
const { hypot, sin, cos, min, max } = Math;
type Goal = Pt & { t?: Thing; pick?: Pickup; roam?: boolean };

export class Bot {
  /** What the bot wants, and what its hands do about it. */
  private I: Input = { mx: 0, mz: 0, ax: 0, az: 0 };
  private B: Brain;
  private hands: Human | null;
  private fighter: Fighter | null;
  private kx = 0;
  private kz = 0;
  private stage = -1;
  private goal: Goal | null = null;
  private flow: Flow = new Int16Array(0);
  private eyes: Eyes;
  private pinged = 0;
  private wait = 0;
  private stuck = 0;
  /** Where it is off to look around, and what it was heading for before. */
  private roam: Pt | null = null;
  private bad = new Set<Thing>();
  constructor(
    private S: Sim,
    private G: Game,
    limits: Limits | null,
    seed: number,
    style?: Style,
    trim?: Trim,
  ) {
    // think fills in the rest the first time it sees the map
    this.B = { tr: NATURE[S.me.cls].map(v => v / 4), ph: 0.5 } as Brain;
    this.fighter = style ? new Fighter(S, style, trim) : null;
    this.hands = limits && new Human(limits, seed);
    this.eyes = new Eyes(S);
  }
  /** What to press this step. */
  act(dt: number, travel = true): Input {
    const { S, I } = this,
      p = S.me;
    if (S.stage !== this.stage) {
      this.stage = S.stage;
      this.goal = this.roam = null;
      this.pinged = 0;
      this.bad.clear();
      this.hands?.reset();
    }
    I.use = I.sonar = I.gear = false;
    let walking = false,
      T = null as Enemy | null;
    if (!p.dead) {
      this.eyes.with(p, () => {
        S.as(p, () => this.G.think(S, p, this.B, I, dt));
        T = this.B.T;
        if (this.fighter) {
          I.alt = I.util = I.spec = I.fire = false;
          if (T) T = this.fighter.act(p, T, I, dt);
        } else if (KITERS.includes(p.cls)) this.kite(p);
      });
      I.gear = this.wantsGear(p, T);
      this.leaveGas(p);
      const bs = S.beacon.state;
      if (travel && !this.B.T && bs !== 'charging' && bs !== 'over') {
        walking = true;
        this.travel(p, dt);
      }
    }
    return this.hands ? this.hands.act(I, p, T, walking, dt) : I;
  }
  /** Is this the moment for what is in the gear slot? */
  private wantsGear(p: Player, T: Enemy | null) {
    if (!p.gear || p.gearT > 0) return false;
    const { S } = this,
      L = this.eyes.enemies(p).filter(e => !e.dead && !e.hidden && !e.owner && e.spawnT <= 0 && e.awake),
      by = (q: Pt, r: number) => L.filter(e => hypot(e.x - q.x, e.z - q.z) < r + e.r).length,
      hurt = p.hp / p.maxHp;
    switch (p.gear) {
      case 'charge':
        return !!T && hypot(T.x - p.x, T.z - p.z) < 11 && (T.boss || by(T, 4) > 2);
      case 'tank':
        return hurt < 0.5;
      case 'frost':
        return by(p, 6) > (hurt < 0.5 ? 1 : 3);
      case 'swell':
        return by(p, 5) > (hurt < 0.5 ? 0 : 2);
      case 'hush':
        return S.beacon.state === 'idle' && S.stageTime > 20 && !this.eyes.things().some(t => t.kind === 'beacon');
    }
    return false;
  }
  private leaveGas(p: Player) {
    const { gas, map: M } = this.S,
      I = this.I;
    if (gas.at(1, p.x, p.z) < 0.1) return;
    let best = 1e9,
      bx = 0,
      bz = 0;
    for (let i = 0; i < 16; i++) {
      const X = sin(i * 0.3927),
        Z = cos(i * 0.3927);
      let v = 0;
      for (const s of [1, 2, 3]) {
        const x = p.x + X * s,
          z = p.z + Z * s;
        v += M.blocked(x, z) ? 3 : gas.at(1, x, z);
      }
      v -= 0.15 * (X * I.mx + Z * I.mz);
      if (v < best) {
        best = v;
        bx = X;
        bz = Z;
      }
    }
    I.mx = bx;
    I.mz = bz;
  }
  /** Back off and circle, and roll out of a leap or a crowd. */
  private kite(p: Player) {
    const { S, I } = this,
      M = S.map,
      L = S.enemies.filter(e => !e.dead && !e.hidden && !(e.spawnT > 0) && e.awake && hypot(e.x - p.x, e.z - p.z) < 9);
    if (!L.length || !this.B.T) return;
    const ring = S.beacon.state === 'charging' && !S.arena ? M.beacon : null;
    let best = -1e9,
      bx = 0,
      bz = 0;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * 6.283,
        X = sin(a),
        Z = cos(a);
      let v = 0;
      for (const s of [1.5, 3, 5]) {
        const x = p.x + X * s,
          z = p.z + Z * s;
        if (M.blocked(x, z) || !M.los(p.x, p.z, x, z)) v -= (6 / s) * 2;
        for (const e of L) {
          const d = max(0.6, hypot(e.x - x, e.z - z) - e.r);
          v -= ((e.boss ? 2 : 1) * 3) / (d * d + 1);
        }
        for (const q of S.zones) if (q.dmg && S.inZone(q, x, z, p.r + 0.3)) v -= 4;
      }
      if (ring) {
        const d = hypot(ring.x - p.x - X * 3, ring.z - p.z - Z * 3);
        if (d > 10.5) v -= (d - 10.5) * 3;
      }
      v += 0.6 * (X * this.kx + Z * this.kz);
      if (v > best) {
        best = v;
        bx = X;
        bz = Z;
      }
    }
    this.kx = bx;
    this.kz = bz;
    const gap = min(...L.map(e => hypot(e.x - p.x, e.z - p.z) - e.r));
    if (gap < (p.cls === 'flare' ? 2.6 : 6)) {
      I.mx = bx;
      I.mz = bz;
    }
    const leap = L.some(
        e => (e.state === 'leap' || (e.state === 'wind' && e.st > 0.2)) && hypot(e.x - p.x, e.z - p.z) < 3.6,
      ),
      tight = L.filter(e => hypot(e.x - p.x, e.z - p.z) - e.r < 1.8).length;
    if ((leap || tight > 1) && S.R() < 0.12) {
      I.util = true;
      if (p.cls === 'flare') {
        I.ax = p.x + bx * 6;
        I.az = p.z + bz * 6;
      }
    }
  }
  /** Loot first, then the beacon, then the way down, looking around for them until they turn up. */
  private travel(p: Player, dt: number) {
    const { S, I } = this,
      M = S.map;
    if ((this.wait -= dt) <= 0 || !this.goal) {
      this.wait = 0.5;
      const g = this.nearest(p);
      if (!g) this.goal = null;
      else {
        if (!this.goal || this.goal.x !== g.x || this.goal.z !== g.z) this.stuck = 0;
        this.goal = g;
        // more of the map may have been uncovered since
        if (!this.flow.length) this.flow = new Int16Array(M.solid.length);
        this.eyes.wayTo(g.roam ? g : M.freeNear(g.x, g.z, 0.5), this.flow);
        // walled off, as far as anyone can tell
        if (this.flow[M.idx(p.x, p.z)]! < 0) this.stuck = 99;
      }
    }
    const g = this.goal;
    if (!g) return;
    const d = hypot(g.x - p.x, g.z - p.z),
      D = { x: 0, z: 0 };
    M.flowDir(this.flow, p.x, p.z, D);
    if (d < 2.5 || (!D.x && !D.z)) {
      D.x = (g.x - p.x) / (d || 1);
      D.z = (g.z - p.z) / (d || 1);
    }
    I.mx = D.x;
    I.mz = D.z;
    if (g.t && S.nearThing === g.t) {
      I.use = true;
      this.wait = 0;
    }
    if ((this.stuck += dt) > 40) {
      this.roam = null;
      if (g.t) this.bad.add(g.t);
      if (g.pick) this.lost.add(g.pick);
      this.goal = null;
      this.stuck = 0;
    }
  }
  /** Has everything right around a spot been seen? */
  private uncovered(q: Pt) {
    const { map, reveal } = this.S;
    return [
      [0, 0],
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ].every(([x, z]) => reveal[map.idx(q.x + x!, q.z + z!)]);
  }
  /** Loot it could not get to. */
  private lost = new Set<Pickup>();
  private nearest(p: Player): Goal | undefined {
    const { S } = this,
      bs = S.beacon.state,
      late = S.stageTime > 300,
      L: Goal[] = [];
    for (const q of S.picks) if (q.kind === 'item' && !this.lost.has(q)) L.push({ x: q.x, z: q.z, pick: q });
    // once the way down is open, it spends what it has before it goes
    if (!L.length && ((!late && bs === 'idle') || bs === 'done'))
      for (const t of this.eyes.things()) {
        if (t.used || t.sealed || t.locked || this.bad.has(t) || p.gold < (t.cost || 0)) continue;
        if (['chest', 'big', 'trio', 'legend'].includes(t.kind) || (t.kind === 'locker' && !p.gear) || (t.kind === 'vent' && p.hp < p.maxHp * 0.5))
          L.push({ x: t.x, z: t.z, t });
      }
    if (!L.length) {
      const to = (kind: Thing['kind']) => {
          const t = this.eyes.things().find(t => t.kind === kind);
          if (t) L.push({ x: t.x, z: t.z, t });
          return !!t;
        },
        look = () => {
          const { roam } = this,
            // until all of it is in view
            q = roam && hypot(roam.x - p.x, roam.z - p.z) > 6 && !this.uncovered(roam) ? roam : this.eyes.unknown(p, roam);
          this.roam = q;
          if (q) L.push({ ...q, roam: true });
          return !!q;
        };
      if (bs === 'done') to('gate') || look();
      else if (bs === 'idle') {
        const rested = p.hp > p.maxHp * 0.8 || late,
          found = this.eyes.things().some(t => t.kind === 'beacon');
        if (!found && S.stageTime > PING && p.hp > p.maxHp * 0.6 && S.sonarCd <= 0 && S.stageTime - this.pinged > PING_AGAIN) {
          this.pinged = S.stageTime;
          this.I.sonar = true;
        }
        if (S.arena || S.stageTime > 240) {
          if (!found) look();
          else if (rested) to('beacon');
        } else if (!look() && rested) to('beacon');
      }
    }
    return L.sort((a, b) => hypot(a.x - p.x, a.z - p.z) - hypot(b.x - p.x, b.z - p.z))[0];
  }
}
