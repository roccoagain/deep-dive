// Timed stances, and small helpers the skills share. No import from sim.js: it imports this file.
import type { Input, Player, Pt, SkillInput } from './types';
const hyp = Math.hypot;
export const NAMES: Record<number, SkillInput> = { 1: 'alt', 2: 'util', 3: 'spec' }; // skill index -> input
export const segDist = (a: Pt, b: Pt, x: number, z: number) => {
  const dx = b.x - a.x,
    dz = b.z - a.z,
    t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
  return hyp(x - a.x - dx * t, z - a.z - dz * t);
};
/** Which way a dash goes, and how far: full length the way the diver is walking. Standing still, toward the cursor and no
 * farther than it, if the dash is one with a shortest length. */
export const heading = (p: Player, I: Input, most = 0, least = most) => {
  const l = hyp(I.mx, I.mz);
  return l > 0.1
    ? { x: I.mx / l, z: I.mz / l, d: most }
    : { x: Math.sin(p.aim), z: Math.cos(p.aim), d: Math.max(least, Math.min(most, hyp(I.ax - p.x, I.az - p.z))) };
};
export const clearKit = (p: Player) => {
  p.melt = p.heave = p.over = p.hot = 0;
  p.king = null;
  for (const c of p.crabs || []) {
    c.at = 'home';
    c.e = null;
    c.y = c.meal = 0;
  }
};
/** Brood's crabs that are on her right now, and the share of damage they keep off. */
export const aboard = (p: Player) => (p.crabs ? p.crabs.reduce((n, c) => n + +(c.at === 'home'), 0) : 0);
/** The molted ones among them, each good for one blow. */
export const guards = (p: Player) => (p.crabs ? p.crabs.reduce((n, c) => n + +(c.at === 'home' && !!c.big), 0) : 0);
export const shelled = (p: Player) => 0.06 * aboard(p);
export function stepKit(p: Player, dt: number) {
  for (const k of ['heave', 'over'] as const) if (p[k] > 0) p[k] -= dt;
}
