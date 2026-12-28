// Plays your diver in the recorded test runs. It was the game's click-to-move control, and moves exactly as that did, so the
// recordings still hold.
import type { Sim } from '../src/sim';
import type { GameMap } from '../src/map';
import type { ClassId, Enemy, Flow, Input, Pt } from '../src/types';
const RANGE: Record<ClassId, number> = {
    riveter: 12,
    anchor: 3.1,
    plume: 10.5,
    marlin: 2.6,
    brood: 11.5,
    mako: 2.4,
    flare: 4.5,
  },
  hyp = Math.hypot,
  D: Pt = { x: 0, z: 0 };
const live = (e: Enemy) => !e.dead && !e.hidden && !(e.spawnT > 0);
export class Moba {
  /** Where to walk, or who to chase. */
  goal: Pt | null = null;
  foe: Enemy | null = null;
  /** Path to the goal, and the cell it was made for. */
  flow: Flow | null = null;
  fk = -1;
  wait = 0;
  still = 0;
  aimT = 0;
  target: Enemy | null = null;
  /** The target's last spot and speed, to lead shots. */
  px = 0;
  pz = 0;
  vx = 0;
  vz = 0;
  map?: GameMap;
  dashed = false;
  /** The move button is down. */
  held = false;
  reset() {
    this.goal = null;
    this.foe = null;
    this.flow = null;
    this.fk = -1;
    this.wait = 0;
    this.still = 0;
    this.aimT = 0;
    this.target = null;
  }
  // A right-click, or the button being held (held: keeps steering, never picks a new enemy).
  order(S: Sim, x: number, z: number, held: boolean): 'foe' | 'go' | null {
    const p = S.me;
    if (p.dead) return null;
    if (this.map !== S.map) {
      this.map = S.map;
      this.reset();
    }
    if (!held) {
      let b: Enemy | null = null,
        bd = 1e9;
      for (const e of S.enemies) {
        if (!live(e)) continue;
        const d = hyp(e.x - x, e.z - z) - e.r;
        if (d < 0.7 && d < bd) {
          bd = d;
          b = e;
        }
      }
      this.foe = b;
      if (b) {
        this.goal = null;
        this.still = 0;
        return 'foe';
      }
    } else if (this.foe) return null;
    const M = S.map,
      open = M.blocked(x, z) || M.sdf[M.idx(x, z)] > -0.45;
    this.goal = open ? M.freeNear(x, z, 0.45) : { x, z };
    this.still = 0;
    return 'go';
  }
  stop() {
    this.goal = this.foe = null;
  }
  // Is the straight way clear for someone of this width?
  clear(M: GameMap, a: Pt, b: Pt) {
    const d = hyp(b.x - a.x, b.z - a.z) || 1,
      X = ((b.z - a.z) / d) * 0.42,
      Z = (-(b.x - a.x) / d) * 0.42;
    return (
      M.los(a.x, a.z, b.x, b.z) &&
      M.los(a.x + X, a.z + Z, b.x + X, b.z + Z) &&
      M.los(a.x - X, a.z - Z, b.x - X, b.z - Z)
    );
  }
  // c: { x, z } the cursor on the ground, aim: a skill wants the cursor now, manual: first skill held by hand
  drive(S: Sim, I: Input, c: Pt, aim: boolean, manual: boolean, dt: number) {
    const p = S.me,
      M = S.map;
    if (this.map !== M) {
      this.map = M;
      this.reset();
    }
    I.mx = I.mz = 0;
    I.fire = false;
    I.ax = c.x;
    I.az = c.z;
    if (p.dead) {
      this.stop();
      this.target = null;
      return;
    }
    if (p.dash && !this.dashed && !this.held) this.goal = null;
    this.dashed = !!p.dash; // a dash replaces the walk it interrupts
    if (this.foe && !live(this.foe)) this.foe = null;
    const R = RANGE[p.cls] - (p.cls === 'anchor' && p.weapon ? 1 : 0),
      reach = (e: Enemy) => hyp(e.x - p.x, e.z - p.z) - e.r,
      sees = (e: Enemy) => reach(e) < 0.8 || M.los(p.x, p.z, e.x, e.z);
    // the enemy you clicked if it is in reach, otherwise the nearest one
    let t: Enemy | null = null,
      bd = R;
    if (this.foe && reach(this.foe) < R && sees(this.foe)) t = this.foe;
    else
      for (const e of S.enemies) {
        if (!live(e)) continue;
        const d = reach(e) - (e === this.target ? 0.5 : 0);
        if (d < bd && reach(e) < R && sees(e)) {
          bd = d;
          t = e;
        }
      }
    // how fast the target is moving, so shots lead it
    if (t && t === this.target) {
      const u = Math.min(1, dt * 8),
        q = 1 / Math.max(dt, 0.004);
      this.vx += (Math.max(-9, Math.min(9, (t.x - this.px) * q)) - this.vx) * u;
      this.vz += (Math.max(-9, Math.min(9, (t.z - this.pz) * q)) - this.vz) * u;
    } else this.vx = this.vz = 0;
    if (t) {
      this.px = t.x;
      this.pz = t.z;
    }
    this.target = t;
    let g: Pt | null = this.goal;
    if (this.foe) g = reach(this.foe) < R * 0.85 && sees(this.foe) ? null : this.foe;
    if (g) {
      const d = hyp(g.x - p.x, g.z - p.z);
      if (d < 0.14 && !this.foe) this.goal = null;
      else if (d < 0.8 || this.clear(M, p, g)) {
        const v = Math.min(1, 0.25 + d * 1.6);
        I.mx = ((g.x - p.x) / d) * v;
        I.mz = ((g.z - p.z) / d) * v;
      } else {
        const k = M.idx(g.x, g.z);
        this.wait -= dt;
        if (!this.flow || (k !== this.fk && this.wait <= 0)) {
          this.flow = M.flow(g.x, g.z, this.flow || undefined);
          this.fk = k;
          this.wait = 0.12;
        }
        M.flowDir(this.flow, p.x, p.z, D);
        I.mx = D.x;
        I.mz = D.z;
      }
      if (!this.foe && !p.dash && (p.moving || 0) < 0.6) {
        if ((this.still += dt) > 0.7) this.goal = null;
      } else this.still = 0;
    }
    this.aimT = aim ? 0.06 : this.aimT - dt;
    const hand = aim || this.aimT > 0 || p.gaff;
    if (manual) I.fire = true;
    else if (t && !hand) {
      const k = p.cls === 'plume' ? 0.4 : p.cls === 'brood' ? hyp(t.x - p.x, t.z - p.z) / 25 : 0;
      I.ax = t.x + this.vx * k;
      I.az = t.z + this.vz * k;
      I.fire = true;
    }
  }
}
