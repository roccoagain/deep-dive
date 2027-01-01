// Plays a fight the way a style says to. Moving and dodging work the same whatever the style.
import type { Enemy, Input, Player, Pt, Shot, Zone } from '../src/types';
import type { Sim } from '../src/sim';
import { View, type Style, type Trim } from './style';

const { hypot, sin, cos, min, max } = Math;
/** Seconds before a key is pressed again. A person waits to see what the last press did, and a second press of some skills undoes the first. */
const AGAIN = 0.45;
/** How far ahead to look for something about to hit, in seconds. */
const AHEAD = 0.7;
const WAYS = [{ x: 0, z: 0 }, ...Array.from({ length: 16 }, (_, i) => ({ x: sin(i * 0.3927), z: cos(i * 0.3927) }))];

export class Fighter {
  private T: Enemy | null = null;
  private look = 0;
  private was: Pt = { x: 0, z: 0 };
  private wait: Record<string, number> = { alt: 0, util: 0, spec: 0 };
  private grip = 0;
  constructor(
    private S: Sim,
    private style: Style,
    private trim: Trim = style.trim ?? { stand: 0, fear: 1 },
  ) {}
  /** Fills in I, and says who it is fighting. near is somebody to fight, for when nobody better is about. */
  act(p: Player, near: Enemy, I: Input, dt: number): Enemy {
    const { S, style } = this,
      v = new View(S, p);
    for (const e of S.enemies)
      if (!e.dead && !e.hidden && !e.owner && !(e.spawnT > 0) && e.awake && hypot(e.x - p.x, e.z - p.z) < 16) v.foes.push(e);
    const T = (v.T = this.target(v, near, dt));
    v.gap = v.gapTo(T);
    const shots = S.shots.filter(s => s.team === 'e' && hypot(s.x - p.x, s.z - p.z) < 10),
      zones = S.zones.filter(z => z.dmg > 0);
    v.danger = this.danger(v, p, shots, zones);
    this.was = v.way = this.step(v, shots, zones);
    I.mx = v.way.x;
    I.mz = v.way.z;
    // in front of someone on the move
    I.ax = T.x + sin(T.rot) * T.speed * 0.15;
    I.az = T.z + cos(T.rot) * T.speed * 0.15;
    const see = S.map.los(p.x, p.z, T.x, T.z);
    I.fire = see && style.fire(v);
    I.alt = I.util = I.spec = false;
    for (const k of ['alt', 'util', 'spec'] as const) {
      if ((this.wait[k]! -= dt) > 0) continue;
      const rule = style.rules.find(r => r.press === k && r.when(v));
      if (!rule) continue;
      this.wait[k] = AGAIN;
      I[k] = true;
      if (rule.hold) this.grip = typeof rule.hold === 'number' ? rule.hold : rule.hold(v);
      if (rule.at) {
        const q = rule.at(v);
        if (k === 'util') {
          // dashes go the way the feet go, so turn them there for the press, as nearly as four keys can
          const w = v.keys(q);
          I.mx = w.x;
          I.mz = w.z;
        } else {
          I.ax = q.x;
          I.az = q.z;
        }
      }
      break; // one thing at a time
    }
    I.altHold = this.grip > 0;
    this.grip -= dt;
    return T;
  }
  private target(v: View, near: Enemy, dt: number): Enemy {
    const { S } = this,
      fits = (e: Enemy) => !e.dead && !e.hidden && !e.shut;
    if ((this.look -= dt) > 0 && this.T && fits(this.T)) return this.T;
    this.look = 0.4;
    let best = 1e9,
      T = near;
    for (const e of v.foes) {
      const d = v.gapTo(e);
      if (!fits(e) || d > 14 || !S.map.los(v.p.x, v.p.z, e.x, e.z)) continue;
      const s = d - (e.boss ? 2 : 0) - (e === this.T ? 1.5 : 0) - (this.style.prefer?.(v, e) ?? 0);
      if (s < best) {
        best = s;
        T = e;
      }
    }
    return (this.T = T);
  }
  /** Seconds until something hits a diver who stays put. */
  private danger(v: View, p: Player, shots: Shot[], zones: Zone[]) {
    let t = Infinity;
    for (const s of shots) if (!s.lob) t = min(t, meets(s, p, 0, 0, s.r + p.r + 0.15));
    for (const z of zones) if (!z.thin && this.S.inZone(z, p.x, p.z, p.r)) t = min(t, z.fired ? 0 : max(0, z.dur - z.t));
    for (const e of v.foes) if ((e.state === 'wind' || e.state === 'leap') && e.type === 'skitter' && v.gapTo(e) < 3.2) t = min(t, 0.3);
    return t;
  }
  /** The best of sixteen ways to go, or staying put. */
  private step(v: View, shots: Shot[], zones: Zone[]): Pt {
    const { S, style } = this,
      { p, T } = v,
      M = S.map,
      band = typeof style.stand === 'function' ? style.stand(v) : style.stand,
      near = max(0.2, band[0] + this.trim.stand),
      far = max(0.8, band[1] + this.trim.stand),
      fear = style.fear * this.trim.fear,
      ring = S.beacon.state === 'charging' && !S.arena ? M.beacon : null,
      spd = p.s.spd,
      see = M.los(p.x, p.z, T.x, T.z);
    // out of sight: walk there round the walls
    const round = { x: 0, z: 0 };
    if (!see && !(T.owner || M.blocked(T.x, T.z))) M.flowDir(M.flow(T.x, T.z), p.x, p.z, round);
    let best = -1e9,
      out = WAYS[0]!;
    for (const w of WAYS) {
      let s = 0.7 * (w.x * this.was.x + w.z * this.was.z) + (see ? 0 : 5 * (w.x * round.x + w.z * round.z));
      for (const k of [0.8, 2, 3.5]) if (M.blocked(p.x + w.x * k, p.z + w.z * k)) s -= 8 / k;
      const x = p.x + w.x * 2,
        z = p.z + w.z * 2,
        g = hypot(T.x - x, T.z - z) - T.r;
      if (see) s -= 1.6 * (g > far ? g - far : g < near ? near - g : 0);
      if (style.behind && g < 4) {
        const l = g + T.r || 1;
        s -= style.behind * (((x - T.x) / l) * sin(T.rot) + ((z - T.z) / l) * cos(T.rot));
      }
      for (const e of v.foes) {
        if (e === T) continue;
        const d = max(0.5, hypot(e.x - x, e.z - z) - e.r);
        s -= (fear * (e.state === 'wind' || e.state === 'leap' || e.state === 'dash' ? 5 : 2.5)) / (d * d + 1);
      }
      for (const q of shots) if (!q.lob && meets(q, p, w.x * spd, w.z * spd, q.r + p.r + 0.25) < AHEAD) s -= 4;
      for (const q of zones) {
        if (q.thin) continue;
        const t = q.fired ? 0.25 : min(AHEAD, max(0.1, q.dur - q.t));
        if (S.inZone(q, p.x + w.x * spd * t, p.z + w.z * spd * t, p.r + 0.3)) s -= q.fired || q.dur - q.t < 0.9 ? 7 : 3;
      }
      if (ring) {
        const d = hypot(ring.x - x, ring.z - z);
        if (d > 11) s -= (d - 11) * 4;
      }
      if (s > best) {
        best = s;
        out = w;
      }
    }
    return out;
  }
}
/** Seconds until a shot comes within r of someone walking this way, or Infinity. */
function meets(s: Shot, p: Pt, vx: number, vz: number, r: number) {
  const x = s.x - p.x,
    z = s.z - p.z,
    X = s.vx - vx,
    Z = s.vz - vz,
    t = -(x * X + z * Z) / (X * X + Z * Z || 1);
  return t > 0 && t < AHEAD + 0.3 && hypot(x + X * t, z + Z * t) < r ? t : Infinity;
}
