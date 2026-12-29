// Gear: the one item you use on purpose, with its own key and cooldown. A locker on every stage holds one, and takes back the one
// you carried.
import { ITEMS } from './data';
import type { ItemId, Pt } from './types';
import type { Sim } from './sim';

const REACH = 11,
  CHARGE_R = 5,
  FROST_R = 7,
  SWELL_R = 8;
/** How far the Whisper Sonar sees. */
export const HUSH_R = 40;

/** Everything within r of a spot that can be touched. */
const near = (S: Sim, q: Pt, r: number) =>
  S.enemies.filter(e => !e.dead && !e.hidden && !e.owner && e.spawnT <= 0 && Math.hypot(e.x - q.x, e.z - q.z) < r + e.r);

const USE: Partial<Record<ItemId, (S: Sim, aim: Pt) => void>> = {
  charge(S, aim) {
    const p = S.p,
      a = Math.atan2(aim.x - p.x, aim.z - p.z),
      d = Math.min(REACH, Math.hypot(aim.x - p.x, aim.z - p.z)),
      x = p.x + Math.sin(a) * d,
      z = p.z + Math.cos(a) * d;
    S.emit('charge', { x, z, r: CHARGE_R, from: { x: p.x, z: p.z } });
    S.after(0.8, () => S.blast(x, z, CHARGE_R, p.s.dmg * 10, { proc: 1, chain: { charge: 1 }, stun: 0.6 }));
  },
  tank(S) {
    S.heal(S.p.maxHp * 0.4);
  },
  frost(S) {
    const p = S.p;
    S.emit('seep', { x: p.x, z: p.z, r: FROST_R });
    for (const e of near(S, p, FROST_R)) {
      if (e.boss) e.chill = 5;
      else e.frozen = Math.max(e.frozen, 2.5);
      S.emit('freeze', { x: e.x, z: e.z });
    }
  },
  swell(S) {
    const p = S.p;
    S.emit('swell', { x: p.x, z: p.z, r: SWELL_R });
    S.shots = S.shots.filter(s => s.team !== 'e' || Math.hypot(s.x - p.x, s.z - p.z) > SWELL_R);
    for (const e of near(S, p, SWELL_R)) S.hit(e, p.s.dmg * 3, { proc: 0.5, chain: { swell: 1 }, dir: S.dirTo(p, e), kb: 26 });
  },
  hush(S) {
    const p = S.p;
    S.emit('hush', { x: p.x, z: p.z, r: HUSH_R });
    for (const t of S.things)
      if (!t.seen && Math.hypot(t.x - p.x, t.z - p.z) < HUSH_R) {
        t.seen = true;
        S.emit('found', { x: t.x, z: t.z, kind: t.kind });
      }
  },
};
/** Use what is in the slot, if there is something and it is ready. */
export function useGear(S: Sim, aim: Pt) {
  const p = S.p,
    g = p.gear;
  if (!g || p.gearT > 0 || p.dead) return false;
  p.gearT = gearCd(S, g);
  USE[g]!(S, aim);
  return true;
}
export const gearCd = (S: Sim, g: ItemId) => ITEMS[g].cd! * S.p.s.cdr;
