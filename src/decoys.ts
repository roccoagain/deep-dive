// What fools enemies: the Decoy Bubble and the Ink Sac. A decoy is a diver who is not there. Whoever falls for it thinks, aims and
// strikes as if it were you, and nothing it does to it counts.
import type { Enemy, Player, Pt } from './types';
import type { Sim } from './sim';

export interface Decoy {
  kind: 'bubble' | 'ink';
  /** Stands in for the diver. */
  p: Player;
  /** Whose it is. */
  own: Player;
  /** Seconds left. */
  t: number;
}
const BUBBLE_T = 2.5,
  /** Seconds between two bubbles. */
  BUBBLE_CD = 5,
  /** How far off enemies fall for a bubble. */
  LURE_R = 9,
  INK_CD = 30,
  /** Health, of the whole, below which the ink comes. */
  INK_AT = 0.35;

function place(S: Sim, kind: Decoy['kind'], own: Player, at: Pt, t: number) {
  const p = S.makePlayer(own.cls);
  p.x = at.x;
  p.z = at.z;
  p.inv = 1e9;
  p.flowed.at = S.map.idx(at.x, at.z);
  S.decoys.push({ kind, p, own, t });
}
/** Space was pressed. */
export function bubble(S: Sim, p: Player) {
  if (!S.n('decoy') || p.bubbleT > 0) return;
  p.bubbleT = BUBBLE_CD;
  place(S, 'bubble', p, p, BUBBLE_T);
}
/** Just hurt, and still alive. */
export function ink(S: Sim, p: Player) {
  const k = S.n('ink');
  if (!k || p.inkT > 0 || p.hp > p.maxHp * INK_AT) return;
  p.inkT = INK_CD;
  place(S, 'ink', p, p, 2 + k);
  S.heal(p.maxHp * 0.2);
  S.emit('ink', { x: p.x, z: p.z });
}
/** Whether enemies have lost track of this diver. */
export const inked = (S: Sim, p: Player) => S.decoys.some(d => d.kind === 'ink' && d.own === p);
/** Who this enemy takes for the diver it is after. */
export function fooled(S: Sim, e: Enemy, p: Player): Player {
  if (e.boss) return p;
  let b = p;
  for (const d of S.decoys) {
    if (d.kind === 'ink') {
      if (d.own === p && b === p) b = d.p;
    } else if (Math.hypot(d.p.x - e.x, d.p.z - e.z) < LURE_R) b = d.p;
  }
  return b;
}
export function stepDecoys(S: Sim, dt: number) {
  for (const d of S.decoys)
    if ((d.t -= dt) <= 0 && d.kind === 'bubble')
      S.as(d.own, () => S.blast(d.p.x, d.p.z, 3.5, d.own.s.dmg * (1 + 4 * S.n('decoy')), { proc: 0.4, chain: { decoy: 1 } }));
  if (S.decoys.length) S.decoys = S.decoys.filter(d => d.t > 0);
}
