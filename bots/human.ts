// What stands between deciding and doing. A bot sees everything the moment it happens and aims exactly; a person does not.
import type { Enemy, Input, Pt } from '../src/types';
import { rng } from '../src/map';

export interface Limits {
  /** Seconds from something happening to a hand answering it, give or take a third. */
  react: number;
  /** Seconds the aim trails a target it is already following. */
  trail: number;
  /** Seconds to bring the aim most of the way onto a new target. */
  swing: number;
  /** How far off the aim wanders, in degrees: two thirds of the time it is closer than this. */
  off: number;
}
/** Someone who knows the controls. Seeing and pressing takes people about a quarter of a second, longer with a choice to
 * make. The aim numbers are estimates, not measured on players of this game. */
export const PLAYER: Limits = { react: 0.27, trail: 0.1, swing: 0.09, off: 5 };
/** Seconds the aim's error takes to become a different one. */
const DRIFT = 0.35;
const KEYS = ['alt', 'util', 'spec', 'gear'] as const;
type Frame = Input & { at: number };

export class Human {
  private R;
  private time = 0;
  private queue: Frame[] = [];
  private now: Frame = { mx: 0, mz: 0, ax: 0, az: 0, at: 0 };
  /** Where the aim was meant to be, for trailing behind. */
  private marks: (Pt & { at: number })[] = [];
  private on: Enemy | null = null;
  private wait: number;
  private err = 0;
  /** Direction and distance of the aim. */
  private a = 0;
  private d = 5;
  private out: Input = { mx: 0, mz: 0, ax: 0, az: 0 };
  constructor(
    private L: Limits,
    seed: number,
  ) {
    this.R = rng(seed + 77);
    this.wait = L.react;
  }
  reset() {
    this.queue = [];
    this.marks = [];
    this.on = null;
  }
  /** walking: getting around with nobody to fight, which people do without having to react. */
  act(I: Input, p: Pt, T: Enemy | null, walking: boolean, dt: number): Input {
    const { L, R, out } = this;
    this.time += dt;
    this.queue.push({ ...I, at: this.time });
    // no two reactions take the same time
    if (R() < dt * 2) this.wait = L.react * R.range(0.67, 1.33);
    out.alt = out.util = out.spec = out.gear = false;
    let aimed: Frame | null = null;
    while (this.queue.length && this.queue[0]!.at <= this.time - this.wait) {
      const f = (this.now = this.queue.shift()!);
      for (const k of KEYS)
        if (f[k]) {
          out[k] = true;
          aimed = f;
        }
    }
    // the keys held as a skill is pressed steer a dash
    const by = aimed?.util ? aimed : walking ? I : this.now;
    out.mx = by.mx;
    out.mz = by.mz;
    out.fire = this.now.fire;
    out.altHold = this.now.altHold;
    out.use = I.use;
    out.sonar = I.sonar;

    // The error wanders; it is never drawn afresh each step, which would average out to a perfect aim.
    const k = dt / DRIFT,
      bell = R() + R() + R() + R() + R() + R() - 3; // spread 0.707
    this.err += -this.err * k + bell * Math.SQRT2 * Math.sqrt(2 * k) * L.off * (Math.PI / 180);
    // Following: a little behind. Someone new: only once noticed.
    this.marks.push({ x: I.ax, z: I.az, at: this.time });
    if (T !== this.on) {
      this.on = T;
      this.held = this.time + (T ? this.wait : 0);
    }
    let to: Pt = this.marks[0]!;
    while (this.marks.length > 1 && this.marks[0]!.at <= this.time - L.trail) to = this.marks.shift()!;
    if (this.time >= this.held) {
      const w = Math.atan2(to.x - p.x, to.z - p.z) - this.a,
        s = 1 - Math.exp(-dt / L.swing);
      this.a += Math.atan2(Math.sin(w), Math.cos(w)) * s;
      this.d += (Math.hypot(to.x - p.x, to.z - p.z) - this.d) * s;
    }
    // a skill thrown somewhere on purpose goes there, as well as the hand can point
    const a = (aimed ? Math.atan2(aimed.ax - p.x, aimed.az - p.z) : this.a) + this.err,
      d = aimed ? Math.hypot(aimed.ax - p.x, aimed.az - p.z) : this.d;
    out.ax = p.x + Math.sin(a) * d;
    out.az = p.z + Math.cos(a) * d;
    return out;
  }
  /** When the aim may move on to whoever is next. */
  private held = 0;
}
