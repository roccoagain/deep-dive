// Keeps an overview of one dive: what hurt the diver, what they dealt, and how they played. It only watches, so a dive goes the
// same with it as without. The test bots use it, and so does the game under `bun run dev`; the published game leaves it out.
import type { Enemy, HitOpts, Input, ItemId } from './types';
import type { Sim } from './sim';

/** Amounts by name. */
type Tally = Record<string, number>;
export interface StageLog {
  stage: number;
  biome: string;
  time: number;
  /** Health lost, in full health bars. */
  lost: number;
  dealt: number;
  /** On the way out of the stage, or at the end. */
  level: number;
  gold: number;
  items: Partial<Record<ItemId, number>>;
}
export interface DiveLog {
  stages: StageLog[];
  /** Health lost by what took it, in full health bars, and the same for the last LAST seconds. */
  hurtBy: Tally;
  lastBy: Tally;
  /** Share of all health lost that elites took. */
  elites: number;
  /** Damage by what dealt it: attack, skill1 to skill3, gas, fire, or an item. */
  dealtBy: Tally;
  bosses: { type: string; elite: string; stage: number; time: number; killed: boolean }[];
  /** How often each skill was used: 1 right-click, 2 dash, 3 ultimate. */
  uses: [number, number, number];
  /** Average distance to the edge of the nearest enemy, while one is within 16. */
  range: number;
  /** Share of the time spent attacking in which the attack was hitting something. */
  landed: number;
  /** Seconds in enemy gas, how many times it was walked into, and the longest stay. */
  gas: { time: number; visits: number; longest: number };
}
const LAST = 6;
/** Whose doing a shot is, when it does not say. The rest are items. */
const SHOT: Partial<Record<string, number>> = { rivet: 0, wave: 0, breach: 1, deflect: 1 };
const SKILL = ['attack', 'skill1', 'skill2', 'skill3'];
/** Seconds after an attack lands in which it counts as still hitting. */
const LANDED = 0.5;

const source = (o: HitOpts) => {
  if (o.by !== undefined) return SKILL[o.by]!;
  const item = Object.keys(o.chain || {}).pop();
  if (item) return item;
  if (o.kind === 'gas') return 'gas';
  if (o.kind === 'burn') return 'fire';
  const i = o.kind && SHOT[o.kind];
  return i === undefined ? 'items' : SKILL[i]!;
};
const add = (t: Tally, k: string, v: number) => (t[k] = (t[k] || 0) + v);
const trim = (t: Tally) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, +v.toPrecision(4)]));

export class Diary {
  private stages: StageLog[] = [];
  private hurtBy: Tally = {};
  private dealtBy: Tally = {};
  private recent: { t: number; by: string; v: number }[] = [];
  private elites = 0;
  private bosses = new Map<Enemy, { from: number; log: DiveLog['bosses'][number] }>();
  private uses: [number, number, number] = [0, 0, 0];
  private ch: number[];
  private range = 0;
  private near = 0;
  private fired = 0;
  private landing = 0;
  private hitAt = -9;
  private gas = { time: 0, visits: 0, longest: 0 };
  private stay = 0;
  private from = 0;
  private lost = 0;
  private dealt = 0;
  private now = 0;
  private biome: string;

  constructor(private S: Sim) {
    this.ch = [...S.me.ch];
    this.now = S.stage;
    this.biome = S.biome;
    const hurt = S.hurt.bind(S),
      hit = S.hit.bind(S);
    S.hurt = (raw, src, o = {}) => {
      const p = S.me,
        mine = S.p === p,
        was = p.hp + p.shield,
        r = hurt(raw, src, o);
      if (mine && r !== false) {
        // more health than before: something brought them back from nothing
        const left = p.hp + p.shield,
          v = (left > was ? was : was - left) / p.maxHp,
          by = src ? src.type : o.by || 'other';
        if (v > 0) {
          add(this.hurtBy, by, v);
          this.lost += v;
          if (src?.elite) this.elites += v;
          this.recent.push({ t: S.time, by, v });
          if (this.recent.length > 400) this.recent = this.recent.filter(q => q.t > S.time - LAST);
        }
      }
      return r;
    };
    S.hit = (e, dmg, o = {}) => {
      // a part passes the blow on to its owner, and it is counted there
      if (S.p !== S.me || e.owner) return hit(e, dmg, o);
      const was = Math.max(0, e.hp),
        d = hit(e, dmg, o),
        by = source(o);
      if (d > 0) {
        const v = Math.min(d, was);
        add(this.dealtBy, by, v);
        this.dealt += v;
        if (by === 'attack') this.hitAt = S.time;
      }
      return d;
    };
  }
  private close() {
    const { S } = this,
      p = S.me;
    this.stages.push({
      stage: this.now + 1,
      biome: this.biome,
      time: Math.round(S.time - this.from),
      lost: +this.lost.toFixed(2),
      dealt: Math.round(this.dealt),
      level: p.level,
      gold: Math.floor(S.goldTotal),
      items: { ...p.items },
    });
    this.from = S.time;
    this.lost = this.dealt = 0;
    this.now = S.stage;
    this.biome = S.biome;
  }
  /** After every step of the game, with what was pressed for it. */
  step(I: Input, dt: number) {
    const { S } = this,
      p = S.me;
    if (S.stage !== this.now) this.close();
    for (let i = 1; i < 4; i++) {
      if (p.ch[i]! < this.ch[i]!) this.uses[i - 1]!++;
      this.ch[i] = p.ch[i]!;
    }
    let d = 16;
    for (const e of S.enemies) {
      if (e.boss && !e.owner && !this.bosses.has(e))
        this.bosses.set(e, { from: S.time, log: { type: e.type, elite: e.elite || '', stage: S.stage + 1, time: 0, killed: false } });
      if (e.dead || e.hidden || !e.awake || e.spawnT > 0) continue;
      d = Math.min(d, Math.max(0, Math.hypot(e.x - p.x, e.z - p.z) - e.r));
    }
    for (const b of this.bosses.values())
      if (!b.log.killed && b.log.stage === S.stage + 1) {
        b.log.time = S.time - b.from;
      }
    for (const [e, b] of this.bosses) if (e.dead) b.log.killed = true;
    if (p.dead) return;
    if (d < 16) {
      this.range += d * dt;
      this.near += dt;
      if (I.fire) {
        this.fired += dt;
        if (S.time - this.hitAt < LANDED) this.landing += dt;
      }
    }
    if (S.gas.at(1, p.x, p.z) > 0.1) {
      if (!this.stay) this.gas.visits++;
      this.stay += dt;
      this.gas.time += dt;
      this.gas.longest = Math.max(this.gas.longest, this.stay);
    } else this.stay = 0;
  }
  finish(): DiveLog {
    if (this.S.time > this.from || !this.stages.length) this.close();
    const lost = Object.values(this.hurtBy).reduce((a, b) => a + b, 0),
      lastBy: Tally = {};
    for (const q of this.recent) if (q.t > this.S.time - LAST) add(lastBy, q.by, q.v);
    const { time, visits, longest } = this.gas;
    return {
      stages: this.stages,
      hurtBy: trim(this.hurtBy),
      lastBy: trim(lastBy),
      elites: +(this.elites / (lost || 1)).toFixed(3),
      dealtBy: trim(this.dealtBy),
      bosses: [...this.bosses.values()].map(({ log }) => ({ ...log, time: +log.time.toFixed(1) })),
      uses: this.uses,
      range: +(this.range / (this.near || 1)).toFixed(2),
      landed: +(this.landing / (this.fired || 1)).toFixed(3),
      gas: { time: +time.toFixed(1), visits, longest: +longest.toFixed(2) },
    };
  }
}
