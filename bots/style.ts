// The words a playstyle is written in. A style says how to play one diver: where to stand, whom to go for and when to press
// what. Everything a person does whoever they play, such as dodging, finding the way and being human about it, is not in here
// but in bot.ts and human.ts, the same for every style, so that two styles differ only in what they say.
import type { Enemy, Player, Pt, SkillInput } from '../src/types';
import type { Sim } from '../src/sim';

/** What a rule can ask about. Distances are to an enemy's edge, not its middle. */
export class View {
  /** Who the bot is fighting, and how far off they are. */
  T!: Enemy;
  gap = 0;
  /** The way the feet are about to go, which is the safest way that suits the style. */
  way: Pt = { x: 0, z: 0 };
  /** Seconds until something lands on the spot the bot stands on. Infinity if nothing will. */
  danger = Infinity;
  /** Everyone awake and in play within 16. */
  foes: Enemy[] = [];
  constructor(
    readonly S: Sim,
    readonly p: Player,
  ) {}
  /** Health left, 0 to 1. */
  get health() {
    return this.p.hp / this.p.maxHp;
  }
  get big() {
    return !!(this.T.boss || this.T.elite);
  }
  /** Is this skill off cooldown? 1 right-click, 2 dash, 3 ultimate. */
  ready(i: 1 | 2 | 3) {
    return this.p.ch[i]! > 0;
  }
  gapTo(e: Pt & { r?: number }) {
    return Math.hypot(e.x - this.p.x, e.z - this.p.z) - (e.r ?? 0);
  }
  /** How many enemies are this close, counting only those that pass. */
  near(r: number, pass: (e: Enemy) => boolean = () => true) {
    let n = 0;
    for (const e of this.foes) if (this.gapTo(e) < r && pass(e)) n++;
    return n;
  }
  /** How many a line from the diver through the target would touch. */
  inLine(long: number, wide: number) {
    const { p, T } = this,
      d = Math.hypot(T.x - p.x, T.z - p.z) || 1,
      X = (T.x - p.x) / d,
      Z = (T.z - p.z) / d;
    return this.foes.filter(e => {
      const f = (e.x - p.x) * X + (e.z - p.z) * Z;
      return f > 0 && f < long + e.r && Math.abs((e.x - p.x) * Z - (e.z - p.z) * X) < wide + e.r;
    }).length;
  }
  /** The nearest of the eight ways a keyboard can walk. Nowhere, if already there. */
  keys(q: Pt): Pt {
    const x = q.x - this.p.x,
      z = q.z - this.p.z;
    if (Math.hypot(x, z) < 0.1) return { x: 0, z: 0 };
    const a = (Math.round(Math.atan2(x, z) / (Math.PI / 4)) * Math.PI) / 4;
    return { x: Math.sin(a), z: Math.cos(a) };
  }
  /** Would a dash, steered with the keys, touch the target? */
  get lined() {
    const { p, T } = this,
      w = this.keys(T);
    return Math.abs((T.x - p.x) * w.z - (T.z - p.z) * w.x) < T.r + 1;
  }
  /** A spot this far past the target. */
  past(more: number): Pt {
    return this.toward(this.T, Math.hypot(this.T.x - this.p.x, this.T.z - this.p.z) + more);
  }
  /** A spot this far off, on the way to something. */
  toward(q: Pt, d: number): Pt {
    const l = Math.hypot(q.x - this.p.x, q.z - this.p.z) || 1;
    return { x: this.p.x + ((q.x - this.p.x) / l) * d, z: this.p.z + ((q.z - this.p.z) / l) * d };
  }
  /** A spot this far off along the safest way. */
  out(d: number): Pt {
    return { x: this.p.x + this.way.x * d, z: this.p.z + this.way.z * d };
  }
}

/** Press a skill when something is so. The first rule for a key that holds is the one used. */
export interface Rule {
  press: SkillInput;
  when(v: View): boolean;
  /** Where to point, or for util which way to dash. Left out, the target, and the way the feet are going. */
  at?(v: View): Pt;
  /** Seconds to keep the key down, for skills that charge. */
  hold?: number | ((v: View) => number);
}
export interface Trim {
  stand: number;
  fear: number;
}
export interface Style {
  /** The plan in a sentence or two, for whoever reads the results. */
  idea: string;
  /** How far from the target to stand: closest, farthest. */
  stand: [near: number, far: number] | ((v: View) => [near: number, far: number]);
  /** How strongly to shy away from everyone who is not the target. 1 is an ordinary amount of care. */
  fear: number;
  /** How hard to work at getting behind the target. */
  behind?: number;
  /** Go for these first: worth this many units of distance. */
  prefer?(v: View, e: Enemy): number;
  /** Hold the attack? */
  fire(v: View): boolean;
  rules: Rule[];
  /** Set by `bun run bots tune`, never by hand: stand this much farther off, and this many times as careful. */
  trim?: Trim;
}
/** The styles for one diver. The first is how they are meant to be played. */
export type Styles = Record<string, Style>;
