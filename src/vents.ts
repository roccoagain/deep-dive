// What is dangerous about the Vent Gardens: every so often one of the vents erupts and closes off the ground around it for a while.
// It warns you first, and it burns enemies far worse than it burns you.
import type { Enemy, Pt } from './types';
import type { Sim } from './sim';
import { under } from './map';

export interface Vent extends Pt {
  /** How far the ground around it burns. */
  r: number;
}
export interface Heat {
  /** Seconds until the next eruption, while none is under way. */
  wait: number;
  /** The vent that is erupting, or about to, and for how long it has been. */
  at: Vent | null;
  t: number;
  last: Vent | null;
  tick: number;
}
/** Seconds of rumbling first, and of burning ground after. */
export const WARN = 3.6,
  BURN = 11;
/** Seconds before the next one, and before the first of a stage. */
const REST = [15, 24] as const,
  FIRST = [20, 28] as const;
/** What it does to a diver, before the stage's toughness: the burst, and every half second spent on the hot ground. */
const BURST = 15,
  SCALD = 5.5;
export const newHeat = (S: Sim): Heat | null =>
  S.map.vents.length ? { wait: S.R.range(...FIRST), at: null, t: 0, last: null, tick: 0 } : null;

/** Share of an enemy's full health that the heat takes. */
const share = (e: Enemy, burst: boolean) => (e.boss ? 0.15 : e.elite ? 0.5 : 1) * (burst ? 0.4 : 0.08);
function cook(S: Sim, v: Vent, burst: boolean) {
  for (const e of [...S.enemies]) {
    if (e.dead || e.owner || e.hidden || e.shut || e.spawnT > 0 || e.def.home === 'vents' || !under(e.x - v.x, e.z - v.z, v.r + e.r * 0.5)) continue;
    const d = e.maxHp * share(e, burst);
    e.hp -= d;
    e.awake = true;
    e.flash = 0.09;
    S.emit('hit', { x: e.x, z: e.z, v: d, crit: false, dot: 1, y: (e.def.fly ? 1.5 : 1) * e.scale, kind: 'burn' });
    if (e.hp <= 0) S.as(S.me, () => S.kill(e));
  }
}
function next(S: Sim, h: Heat) {
  const B = S.map.beacon,
    busy = S.beacon.state === 'charging' || S.beacon.state === 'over',
    far = (v: Vent) => Math.hypot(v.x - S.me.x, v.z - S.me.z),
    // never on the ring you have to hold, and never the same one twice
    L = S.map.vents.filter(v => v !== h.last && !(busy && under(v.x - B.x, v.z - B.z, S.ring + v.r)));
  return L.length ? L.reduce((a, b) => (far(b) < far(a) ? b : a)) : null;
}
export function stepVents(S: Sim, dt: number) {
  const h = S.heat;
  if (!h) return;
  if (!h.at) {
    if ((h.wait -= dt) > 0) return;
    const v = next(S, h);
    if (!v) {
      h.wait = 5;
      return;
    }
    h.at = h.last = v;
    h.t = h.tick = 0;
    const hard = S.diff.tough[Math.min(S.stage, S.diff.tough.length - 1)]! * (1 + 0.2 * (S.enemyLevel - 1)),
      by = 'An eruption';
    S.emit('rumble', { x: v.x, z: v.z, r: v.r });
    S.zone({
      shape: 'circle',
      x: v.x,
      z: v.z,
      r: v.r,
      dur: WARN,
      linger: BURN,
      dmg: SCALD * hard,
      col: 'fire',
      mute: 1,
      by,
      onFire(z) {
        S.emit('erupt', { x: v.x, z: v.z, r: v.r });
        for (const q of S.team) if (!q.dead && S.inZone(z, q.x, q.z, q.r)) S.as(q, () => S.hurt(BURST * hard, null, { by }));
        cook(S, v, true);
      },
    });
    return;
  }
  h.t += dt;
  if (h.t >= WARN + BURN) {
    h.at = null;
    h.wait = S.R.range(...REST);
  } else if (h.t > WARN && (h.tick += dt) >= 0.5) {
    h.tick -= 0.5;
    cook(S, h.at, false);
  }
}
