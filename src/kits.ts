// Timed stances, and small helpers the skills share. No import from sim.js: it imports this file.
import type { Player, Pt, SkillInput } from './types';
const hyp = Math.hypot;
export const NAMES: Record<number, SkillInput> = { 1: 'alt', 2: 'util', 3: 'spec' }; // skill index -> input
export const segDist = (a: Pt, b: Pt, x: number, z: number) => {
  const dx = b.x - a.x,
    dz = b.z - a.z,
    t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
  return hyp(x - a.x - dx * t, z - a.z - dz * t);
};
export const clearKit = (p: Player) => {
  p.melt = p.heave = p.huddle = p.over = p.hot = 0;
};
export const huddled = (p: Player) => (p.huddle > 0 ? Math.min(0.6, 0.1 * (p.crabs?.length || 0)) : 0);
export function stepKit(p: Player, dt: number) {
  for (const k of ['heave', 'huddle', 'over'] as const) if (p[k] > 0) p[k] -= dt;
}
