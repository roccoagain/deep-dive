// Things the skills leave running: magnet mines, geysers, live wires, and timed stances. No import from sim.js: it imports this file.
import type { Sim } from './sim';
import type { Enemy, Input, Player, Pt, SkillInput } from './types';
const hyp = Math.hypot,
  root = (e: Enemy) => e.owner || e,
  live = (e: Enemy) => !e.dead && !e.hidden && e.spawnT <= 0;
export const NAMES: Record<number, SkillInput> = { 1: 'alt', 2: 'util', 3: 'spec', 4: 'aux' }; // skill index -> input
export const segDist = (a: Pt, b: Pt, x: number, z: number) => {
  const dx = b.x - a.x,
    dz = b.z - a.z,
    t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
  return hyp(x - a.x - dx * t, z - a.z - dz * t);
};
// Farthest open point toward the cursor.
export const reach = (S: Sim, p: Player, I: Input, max: number, min = 0) => {
  let d = Math.max(min, Math.min(max, hyp(I.ax - p.x, I.az - p.z))),
    q = 0.5;
  const X = Math.sin(p.aim),
    Z = Math.cos(p.aim);
  while (q < d && !S.map.blocked(p.x + X * q, p.z + Z * q)) q += 0.25;
  d = Math.min(d, Math.max(0, q - 0.25));
  return { x: p.x + X * d, z: p.z + Z * d };
};
export const clearKit = (p: Player) => {
  p.mag = p.gey = p.wire = null;
  p.steam = p.heave = p.brace = p.soak = p.frenzy = p.huddle = 0;
};
export function stud(S: Sim, p: Player, r: Enemy, n: number) {
  r.rivets = Math.min(30, (r.rivets || 0) + n);
  r.rivetT = 7;
  r.scrT = S.time + 7;
  r.scrBy = p;
  if (p === S.me) r.sMe = S.time + 7;
}
export const huddled = (p: Player) => (p.huddle > 0 ? Math.min(0.6, 0.1 * (p.crabs?.length || 0)) : 0);
export function stepKit(S: Sim, p: Player, dt: number) {
  for (const k of ['steam', 'heave', 'frenzy', 'huddle'] as const) if (p[k] > 0) p[k] -= dt;
  const m = p.mag;
  if (m) {
    m.t += dt;
    if (m.t >= m.T) {
      if (!m.on) {
        m.on = 1;
        S.emit('magnet', { x: m.x, z: m.z });
      }
      for (const e of S.enemies) {
        if (!live(e) || e.boss || e.owner) continue;
        const dx = m.x - e.x,
          dz = m.z - e.z,
          d = hyp(dx, dz);
        if (d < 6 + e.r && d > 0.5) {
          const f = Math.min(d - 0.4, (e.def.heavy ? 1.6 : 9) * dt) / d;
          e.x += dx * f;
          e.z += dz * f;
        }
      }
      if (m.t > m.T + 0.8) {
        p.mag = null;
        S.emit('clamp', { x: m.x, z: m.z });
        const seen = new Set<Enemy>();
        for (const e of [...S.enemies]) {
          const r = root(e);
          if (!live(e) || r.dead || seen.has(r) || hyp(e.x - m.x, e.z - m.z) > 4.4 + e.r) continue;
          seen.add(r);
          if (!S.yours(r)) stud(S, p, r, 6);
          S.hit(e, p.s.dmg * 1.5, { proc: 0.8, stun: 0.5 });
        }
      }
    }
  }
  const g = p.gey;
  if (g && (g.t -= dt) <= 0) {
    p.gey = null;
    S.emit('geyser', { x: g.x, z: g.z });
    const seen = new Set<Enemy>();
    for (const e of [...S.enemies]) {
      const r = root(e);
      if (!live(e) || r.dead || seen.has(r) || hyp(e.x - g.x, e.z - g.z) > 3.2 + e.r) continue;
      seen.add(r);
      S.hit(e, p.s.dmg * (2 + 0.2 * Math.min(20, r.toxin || 0)), { proc: 1, stun: 1 });
    }
    S.gas.add(0, g.x, g.z, 2.9, 1.5);
  }
  const w = p.wire;
  if (w) {
    w.t -= dt;
    if (w.t <= 0) p.wire = null;
    else
      for (const e of [...S.enemies]) {
        const r = root(e);
        if (!live(e) || r.dead || (w.hit.get(r) || 0) > S.time || segDist(w.a, w.b, e.x, e.z) > e.r + 0.45) continue;
        w.hit.set(r, S.time + 1.4);
        w.shock(e);
      }
  }
  if (p.brace > 0 && (p.brace -= dt) <= 0) {
    p.brace = 0;
    const k = Math.min(4, ((p.soak || 0) / p.maxHp) * 10);
    p.soak = 0;
    S.emit('bracepop', { x: p.x, z: p.z, k: k / 4 });
    S.blast(p.x, p.z, 4.6, p.s.dmg * (2 + k), { proc: 1, stun: 0.4 + k * 0.1, kb: 8, quiet: 1 });
  }
}
