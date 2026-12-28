// Attack and four skills for Brood, Mako and Flare.
// No import from sim.js: it imports this file.
import type { Crab, Enemy, Input, Player, Pt } from './types';
import type { Sim } from './sim';
import { douse, ignite, light, stepMelt, throwFlare } from './fire';
const angDiff = (a: number, b: number) => {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};
const hyp = Math.hypot,
  root = (e: Enemy) => e.owner || e;
const live = (e: Enemy) => !e.dead && !e.hidden && e.spawnT <= 0;
const cone = (S: Sim, p: Player, r: number, arc: number) => {
  const seen = new Set<Enemy>();
  return S.enemies.filter((e: Enemy) => {
    if (!live(e) || seen.has(root(e))) return false;
    const d = hyp(e.x - p.x, e.z - p.z);
    if (
      d > r + e.r ||
      !(d < e.r + 0.8 || Math.abs(angDiff(Math.atan2(e.x - p.x, e.z - p.z), p.aim)) < arc / 2 + Math.atan2(e.r, d))
    )
      return false;
    seen.add(root(e));
    return true;
  });
};
const segDist = (a: Pt, b: Pt, x: number, z: number) => {
  const dx = b.x - a.x,
    dz = b.z - a.z,
    t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
  return hyp(x - a.x - dx * t, z - a.z - dz * t);
};
const onLine = (S: Sim, a: Pt, b: Pt, w: number, fn: (e: Enemy, r: Enemy) => void) => {
  const seen = new Set<Enemy>();
  for (const e of [...S.enemies]) {
    const r = root(e);
    if (!live(e) || r.dead || seen.has(r) || segDist(a, b, e.x, e.z) > e.r + w) continue;
    seen.add(r);
    fn(e, r);
  }
};
const cursor = (p: Player, I: Input, max: number) => {
  const d = Math.min(max, hyp(I.ax - p.x, I.az - p.z));
  return { x: p.x + Math.sin(p.aim) * d, z: p.z + Math.cos(p.aim) * d };
};

// ----- Brood -----
export const BROOD_MAX = 8;
export function hatch(S: Sim, p: Player, x: number, z: number, n = 1) {
  const C = p.crabs || (p.crabs = []);
  while (n-- > 0 && C.length < BROOD_MAX) {
    C.push({ x, z, y: 0, vx: 0, vz: 0, rot: S.R() * 6.28, cd: S.R() * 0.4, a: S.R() * 6.28, walk: 0, age: 0, bite: 0 });
    S.emit('hatch', { x, z });
  }
}
const leap = (c: Crab, x: number, z: number, i: number) => {
  c.leap = { x0: c.x, z0: c.z, x1: x, z1: z, t: -0.03 * i, T: 0.3 + hyp(x - c.x, z - c.z) * 0.02 };
};
/** Bites until a crab molts. */
const MOLT = 8;
function stepCrabs(S: Sim, p: Player, dt: number) {
  const s = p.s,
    C = p.crabs || [],
    M = S.map;
  if (p.focus && (p.focus.dead || p.focus.hidden || hyp(p.focus.x - p.x, p.focus.z - p.z) > 17)) p.focus = null;
  C.forEach((c: Crab, i: number) => {
    c.age += dt;
    c.bite = Math.max(0, c.bite - dt * 5);
    if (hyp(c.x - p.x, c.z - p.z) > 24) {
      c.x = p.x;
      c.z = p.z;
      c.leap = null;
    }
    if (c.leap) {
      const l = c.leap;
      l.t += dt;
      const u = Math.max(0, Math.min(1, l.t / l.T));
      c.x = l.x0 + (l.x1 - l.x0) * u;
      c.z = l.z0 + (l.z1 - l.z0) * u;
      c.y = Math.sin(u * Math.PI) * 1.9;
      c.rot = Math.atan2(l.x1 - l.x0, l.z1 - l.z0);
      if (u >= 1) {
        c.leap = null;
        c.y = 0;
        if (M.blocked(c.x, c.z)) {
          const q = M.freeNear(c.x, c.z, 0.3);
          c.x = q.x;
          c.z = q.z;
        }
        S.blast(c.x, c.z, 1.7, s.dmg * 1.25, { proc: 0.4, stun: 0.5, quiet: 1, from: c });
        S.emit('crash', { x: c.x, z: c.z, r: 1 });
      }
      return;
    }
    c.tT = (c.tT || 0) - dt;
    if (c.tT <= 0 || (c.t && (c.t.dead || c.t.hidden))) {
      c.tT = 0.3 + S.R() * 0.2;
      let b: Enemy | null = null,
        bd = 9;
      for (const e of S.enemies) {
        if (!live(e) || !e.awake || hyp(e.x - p.x, e.z - p.z) > (p.huddle > 0 ? 3.6 : 13)) continue;
        const d = hyp(e.x - c.x, e.z - c.z) - e.r - (root(e) === p.focus ? 8 : 0);
        if (d < bd) {
          bd = d;
          b = e;
        }
      }
      c.t = b;
    }
    let tx: number,
      tz: number,
      sp = 9.2;
    const t = c.t;
    if (t) {
      const d = hyp(t.x - c.x, t.z - c.z);
      c.a += dt * (i % 2 ? 1.6 : -1.6);
      tx = t.x + Math.sin(c.a) * t.r * 0.8;
      tz = t.z + Math.cos(c.a) * t.r * 0.8;
      c.cd -= dt * s.as;
      if (d < t.r + 0.85 && c.cd <= 0) {
        c.cd = 0.62;
        c.bite = 1;
        if (!c.big && (c.fed = (c.fed || 0) + 1) >= MOLT) {
          c.big = 1;
          S.emit('molt', { x: c.x, z: c.z });
        }
        S.hit(t, s.dmg * 0.62 * (c.big ? 1.7 : 1) * (root(t) === p.focus ? 1.3 : 1), {
          proc: 0.3,
          from: c,
          dir: Math.atan2(t.x - c.x, t.z - c.z),
        });
      }
    } else {
      const a = (i / C.length) * 6.283 + S.time * 0.25;
      const R = p.huddle > 0 ? 1.15 : 1.7;
      tx = p.x + Math.sin(a) * R;
      tz = p.z + Math.cos(a) * R;
    }
    let dx = tx - c.x,
      dz = tz - c.z,
      l = hyp(dx, dz) || 1;
    if (!t) sp = Math.min(11, l * 3.4);
    if (!t && l > 3 && !M.los(c.x, c.z, p.x, p.z)) {
      const D: Pt = { x: 0, z: 0 };
      M.flowDir(p.flow, c.x, c.z, D);
      dx = D.x;
      dz = D.z;
      l = 1;
    }
    const k = 1 - Math.exp(-10 * dt);
    c.vx += ((dx / l) * Math.min(sp, l * 9) - c.vx) * k;
    c.vz += ((dz / l) * Math.min(sp, l * 9) - c.vz) * k;
    c.x += c.vx * dt;
    c.z += c.vz * dt;
    M.collide(c, 0.25);
    if (M.blocked(c.x, c.z)) {
      c.x = c.fx ?? p.x;
      c.z = c.fz ?? p.z;
    } else {
      c.fx = c.x;
      c.fz = c.z;
    }
    const v = hyp(c.vx, c.vz);
    c.walk += v * dt * 3;
    if (t) c.rot = Math.atan2(t.x - c.x, t.z - c.z);
    else if (v > 0.6) c.rot = Math.atan2(c.vx, c.vz);
  });
}

// ----- Mako: a gaff that stabs or hooks, a dash with an echo, and an execute that pays -----
export const prey = (e: Enemy) => (e.elite || e.boss) && !e.owner && e.hp <= e.maxHp * (e.boss ? 0.15 : 0.5);
/** How far from Mako the leap can land. */
export const CULL_REACH = 9.5;
/** Seconds that leap lasts. */
export const CULL_T = 0.22;
const CULL_R = 3.4,
  reachOf = (t: number) => 5 + 7.5 * Math.min(1, Math.max(0, t - 0.22) / 0.7);
/** The knife and the stab hit this much harder from behind: when you strike the way the enemy is facing, give or take 60 degrees. */
const BACK = 1.4;
const behind = (S: Sim, p: Player, e: Enemy) => Math.abs(angDiff(S.dirTo(p, e), e.rot)) < 1.05;
const STAB_LONG = 5.8,
  STAB_WIDE = 1.35;
function stab(S: Sim, p: Player) {
  const a = { x: p.x, z: p.z },
    b = { x: p.x + Math.sin(p.aim) * STAB_LONG, z: p.z + Math.cos(p.aim) * STAB_LONG };
  p.pose[0] = 1.6;
  let n = 0;
  onLine(S, a, b, STAB_WIDE, e => {
    const back = behind(S, p, e);
    n++;
    e.chill = Math.max(e.chill, 2);
    S.hit(e, p.s.dmg * 2.8 * (back ? BACK : 1), { proc: 1, dir: p.aim, kb: 2, kind: back ? 'back' : undefined });
  });
  S.emit('gaff', { x: p.x, z: p.z, a, b, n });
}
function stepHook(S: Sim, p: Player, dt: number) {
  const h = p.hook;
  if (!h) return;
  h.t += dt;
  if (h.e) {
    const e = h.e,
      d = hyp(e.x - p.x, e.z - p.z),
      stopAt = e.r + 1.5;
    if (e.dead || h.t > 0.7 || d <= stopAt + 0.05) {
      p.hook = null;
      e.kx = e.kz = 0;
      return;
    }
    const v = Math.min(30 * dt, d - stopAt);
    e.x += ((p.x - e.x) / d) * v;
    e.z += ((p.z - e.z) / d) * v;
    e.stun = Math.max(e.stun, 0.7);
    h.x = e.x;
    h.z = e.z;
    return;
  }
  if (h.back) {
    const d = hyp(p.x - h.x, p.z - h.z),
      v = 44 * dt;
    if (d < v + 0.6) {
      p.hook = null;
      return;
    }
    h.x += ((p.x - h.x) / d) * v;
    h.z += ((p.z - h.z) / d) * v;
    return;
  }
  for (let k = 0; k < 3; k++) {
    h.x += (h.vx * 36 * dt) / 3;
    h.z += (h.vz * 36 * dt) / 3;
    h.d += 12 * dt;
    if (S.map.blocked(h.x, h.z)) {
      h.back = 1;
      S.emit('poof', { x: h.x, z: h.z, kind: 'hook', wall: 1 });
      return;
    }
    const e = S.enemies.find((e: Enemy) => live(e) && hyp(e.x - h.x, e.z - h.z) < e.r + 0.65);
    if (e) {
      const r = root(e);
      S.emit('hooked', { x: e.x, z: e.z });
      S.hit(e, p.s.dmg * 2.4, { proc: 1 });
      if (r.dead) {
        h.back = 1;
        return;
      }
      if (e.owner || r.boss || r.def.heavy) {
        const d = hyp(e.x - p.x, e.z - p.z),
          go = Math.max(0, d - e.r - 1.3);
        p.hook = null;
        if (go > 0.5) {
          p.inv = Math.max(p.inv, go / 30 + 0.1);
          p.dash = { t: go / 30, x: (e.x - p.x) / d, z: (e.z - p.z) / d, s: 30 };
        }
        if (!r.boss) r.stun = Math.max(r.stun, 0.7);
      } else {
        h.e = e;
        h.t = 0;
      }
      return;
    }
    if (h.d >= h.max) {
      h.back = 1;
      return;
    }
  }
}
function stepEcho(S: Sim, p: Player, dt: number) {
  const g = p.echo;
  if (!g || (g.t -= dt) > 0) return;
  const d = hyp(p.x - g.x, p.z - g.z),
    v = 27 * dt;
  for (const e of [...S.enemies]) {
    const r = root(e);
    if (!live(e) || g.hits.has(r) || hyp(e.x - g.x, e.z - g.z) > e.r + 1.2) continue;
    g.hits.add(r);
    p.cd[1] = Math.max(0, p.cd[1] - 1);
    S.hit(e, p.s.dmg * 1.8, { proc: 0.7, stun: 1 });
  }
  if (d < v + 0.4 || g.t < -3) {
    p.echo = null;
    return;
  }
  g.a = Math.atan2(p.x - g.x, p.z - g.z);
  g.x += Math.sin(g.a) * v;
  g.z += Math.cos(g.a) * v;
}
// Teammates leave an elite you can execute alone for a few seconds, while Cull is ready and you are close.
export const called = (S: Sim, e: Enemy) => {
  const m = S.me;
  if (m.cls !== 'mako' || m.dead || !(m.ch[3] > 0 || m.cull) || e.boss || !prey(e) || hyp(e.x - m.x, e.z - m.z) > 14)
    return false;
  if (!e.preyT) e.preyT = S.time;
  return S.time - e.preyT < 3;
};
function cull(S: Sim, p: Player, c: Pt) {
  const q = S.map.blocked(c.x, c.z) ? S.map.freeNear(c.x, c.z, 0.4) : c;
  p.x = p.fx = q.x;
  p.z = p.fz = q.z;
  p.inv = Math.max(p.inv, 0.4);
  const done = new Set<Enemy>();
  let kills = 0;
  S.spoils = S.spoils.filter(g => {
    if (g.t <= S.time) return false;
    if (hyp(g.x - c.x, g.z - c.z) > CULL_R + g.r + 0.6) return true;
    kills++;
    S.dropGold(g.x, g.z, g.paid * S.players);
    return false;
  }); // killed a moment ago by anyone: still yours
  for (const e of [...S.enemies]) {
    const r = root(e);
    if (!live(e) || r.dead || done.has(r) || hyp(e.x - c.x, e.z - c.z) > CULL_R + e.r) continue;
    done.add(r);
    const big = r.elite || r.boss;
    if (big) r.bounty = 1 + S.players;
    const run = prey(r);
    S.hit(
      e,
      run ? (r.hp + 1) * (r.shielded > 0 ? 2 : 1) : p.s.dmg * 4.5,
      run ? { proc: 0, nocrit: 1 } : { proc: 1, dir: Math.atan2(e.x - c.x, e.z - c.z) },
    );
    if (r.dead) {
      if (big) kills++;
    } else r.bounty = 0;
  }
  S.emit('cull', { x: c.x, z: c.z, kills });
  if (kills) {
    p.ch[3] = p.maxCh[3];
    p.cd[3] = 0;
    S.heal(p.maxHp * 0.08, true);
    S.emit('bounty', { x: c.x, z: c.z, n: kills });
  }
}

// ----- Flare: a torch that lights them, and two ways to move the fire. The fire itself is in fire.ts -----
export const TORCH_LONG = 5.2;
const TORCH_ARC = 0.6;
function torch(S: Sim, p: Player) {
  p.pose[0] = 1;
  S.emit('torch', { x: p.x, z: p.z, a: p.aim });
  for (const e of cone(S, p, TORCH_LONG, TORCH_ARC)) {
    if (!S.map.los(p.x, p.z, e.x, e.z)) continue;
    ignite(S, e, p);
    S.hit(e, p.s.dmg * 0.34, { proc: 0.25, dir: S.dirTo(p, e), kind: 'burn' });
  }
}

/** What casting did: 'wait' keeps the press for later, false means nothing happened and nothing is spent. */
export type Cast = (S: Sim, p: Player, I: Input) => 'wait' | false | void;
export interface SkillSet {
  /** Walking speed multiplier. */
  speed?(S: Sim, p: Player): number;
  /** Which skill is the dash: it cannot start during another. */
  dash?: number;
  /** Use the first skill's key without spending a charge. */
  altFree?(S: Sim, p: Player): boolean;
  /** The same for the ultimate. */
  specFree?(S: Sim, p: Player): boolean;
  /** Sees to the items an ultimate sets off by itself. */
  ownSpec?: boolean;
  update(S: Sim, p: Player, I: Input, dt: number): void;
  /** By skill index, 1 to 3. */
  cast: Record<number, Cast>;
}
export const DIVERS: Record<'brood' | 'mako' | 'flare', SkillSet> = {
  brood: {
    update(S, p, I, dt) {
      const s = p.s;
      if (!p.crabs) hatch(S, p, p.x, p.z, 4);
      if (p.crabs!.length < 5 && (p.hatchT = (p.hatchT ?? 4) - dt * s.as) <= 0) {
        p.hatchT = 4;
        hatch(S, p, p.x, p.z);
      }
      stepCrabs(S, p, dt);
      p.shot = Math.max(0, p.shot - dt * s.as * 2.8);
      if (I.fire && p.shot <= 0 && !p.dash) {
        p.shot = 1;
        p.pose[0] = 1;
        const x = p.x + Math.sin(p.aim) * 0.7,
          z = p.z + Math.cos(p.aim) * 0.7,
          k = S.map.blocked(x, z);
        S.emit('sling', { x: p.x, z: p.z, a: p.aim });
        S.shoot({
          x: k ? p.x : x,
          z: k ? p.z : z,
          a: p.aim + S.R.range(-0.03, 0.03),
          spd: 23,
          dmg: s.dmg * 0.95,
          r: 0.3,
          life: 0.6,
          kind: 'urchinshot',
          proc: 0.8,
          kb: 2,
          focus: 1,
        });
      }
    },
    cast: {
      1(S, p, I) {
        if (!p.crabs || !p.crabs.length) {
          S.emit('poor');
          return false;
        }
        const c = cursor(p, I, 13);
        let b: Enemy | null = null,
          bd = 4;
        for (const e of S.enemies)
          if (live(e)) {
            const d = hyp(e.x - c.x, e.z - c.z) - e.r;
            if (d < bd) {
              bd = d;
              b = e;
            }
          }
        if (b) p.focus = root(b);
        const t = b || c;
        p.crabs.forEach((q, i) => {
          const a = i * 2.4,
            r = b ? b.r * 0.6 : 1;
          leap(q, t.x + Math.sin(a) * r, t.z + Math.cos(a) * r, i);
        });
        hatch(S, p, p.x, p.z);
        S.emit('sic', { x: t.x, z: t.z });
      },
      2(S, p) {
        p.huddle = 3;
        hatch(S, p, p.x, p.z);
        for (const c of p.crabs!) {
          c.t = null;
          c.tT = 0;
          if (!c.leap && hyp(c.x - p.x, c.z - p.z) > 3) leap(c, p.x + S.R.range(-1, 1), p.z + S.R.range(-1, 1), 0);
        }
        S.emit('huddle', { x: p.x, z: p.z });
      },
      3(S, p) {
        const C = p.crabs;
        if (!C || !C.length) {
          S.emit('poor');
          return false;
        }
        p.crabs = [];
        C.forEach((c, i) =>
          S.after(0.06 * i, () => {
            S.emit('pop', { x: c.x, z: c.z });
            S.blast(c.x, c.z, c.big ? 3.7 : 2.9, p.s.dmg * 3.4 * (c.big ? 1.8 : 1), {
              proc: 0.8,
              stun: 0.5,
              col: 'fire',
              from: c,
            });
          }),
        );
        S.after(1, () => {
          if (!p.dead) hatch(S, p, p.x, p.z, 4);
        });
      },
    },
  },
  mako: {
    dash: 2,
    speed: (S, p) => (p.gaff ? 0.6 : 1),
    update(S, p, I, dt) {
      const s = p.s;
      if (p.swingT > 0) p.swingT -= dt * s.as;
      stepHook(S, p, dt);
      stepEcho(S, p, dt);
      if (p.grey > 0 && p.sinceHurt > 1.5) {
        const v = Math.min(p.grey, p.maxHp * 0.2 * dt);
        p.grey -= v;
        S.heal(v, true);
      }
      if (p.gaff) {
        p.gaff.t += dt;
        if (!I.altHold || p.gaff.t > 1.7) {
          const t = p.gaff.t;
          p.gaff = null;
          if (t < 0.22) stab(S, p);
          else {
            p.pose[0] = 1.4;
            p.hook = { x: p.x, z: p.z, vx: Math.sin(p.aim), vz: Math.cos(p.aim), d: 0, max: reachOf(t), t: 0 };
            S.emit('throwhook', { x: p.x, z: p.z });
          }
        }
        return;
      }
      if (p.cull) {
        if ((p.cull.t -= dt) <= 0) {
          const c = p.cull;
          p.cull = null;
          cull(S, p, c);
        }
        return;
      }
      if (I.fire && p.swingT <= 0 && !p.dash) {
        p.swingT = 0.22;
        p.side = !p.side;
        p.pose[1] = 1;
        p.pose[2] = p.side ? 1 : -1;
        const L = cone(S, p, 2.8, 0.9);
        for (const e of L) {
          const soft = e.stun > 0 || e.chill > 0 || e.root > 0 || e.frozen > 0,
            back = behind(S, p, e);
          S.hit(e, s.dmg * (soft ? 1.5 : 1) * (back ? BACK : 1), {
            proc: 0.55,
            dir: S.dirTo(p, e),
            kb: 1.4,
            kind: back ? 'back' : soft ? 'rust' : 'cut',
          });
          S.heal(p.maxHp * 0.01 + 1, true);
        }
        S.emit('gut', { x: p.x, z: p.z, a: p.aim, dir: p.side ? 1 : -1, n: L.length });
      }
    },
    cast: {
      1(S, p, I) {
        if (p.gaff || p.hook || p.cull) return 'wait';
        p.gaff = { t: 0 };
        S.emit('windup', { x: p.x, z: p.z });
      },
      2(S, p, I) {
        if (p.gaff || p.hook || p.cull) return 'wait';
        const d = Math.max(3, Math.min(7, hyp(I.ax - p.x, I.az - p.z)));
        p.echo = { x: p.x, z: p.z, t: 0.7, a: p.aim, hits: new Set<Enemy>() };
        p.inv = Math.max(p.inv, d / 32 + 0.3);
        p.dash = { t: d / 32, x: Math.sin(p.aim), z: Math.cos(p.aim), s: 32 };
        S.emit('dash', { x: p.x, z: p.z, kind: 'backwash' });
      },
      3(S, p, I) {
        if (p.gaff || p.cull) return 'wait';
        const c = cursor(p, I, CULL_REACH);
        if (S.map.blocked(c.x, c.z)) {
          const q = S.map.freeNear(c.x, c.z, 0.4);
          c.x = q.x;
          c.z = q.z;
        }
        p.cull = { ...c, t: CULL_T };
        p.inv = Math.max(p.inv, 0.4);
        S.emit('mark', { x: c.x, z: c.z });
      },
    },
  },
  flare: {
    dash: 2,
    ownSpec: true,
    specFree(S, p) {
      if (!(p.melt > 0)) return false;
      douse(S, p);
      return true;
    },
    speed: (S, p) => (p.shot > 0 ? 0.85 : 1),
    update(S, p, I, dt) {
      stepMelt(S, p, dt);
      p.shot = Math.max(0, p.shot - dt * 8 * p.s.as);
      if (!I.fire || p.dash || p.shot > 0) return;
      p.shot = 1;
      torch(S, p);
    },
    cast: {
      1(S, p, I) {
        throwFlare(S, p, cursor(p, I, 11));
        p.pose[1] = 1;
        S.emit('throw', { x: p.x, z: p.z });
      },
      2(S, p, I) {
        const d = Math.max(3.5, Math.min(7.5, hyp(I.ax - p.x, I.az - p.z))),
          met = new Set<Enemy>();
        let fire = false;
        p.inv = Math.max(p.inv, d / 30 + 0.15);
        p.dash = {
          t: d / 30,
          x: Math.sin(p.aim),
          z: Math.cos(p.aim),
          s: 30,
          tick() {
            for (const e of S.enemies)
              if (live(e) && hyp(e.x - p.x, e.z - p.z) < e.r + 1.2) {
                met.add(root(e));
                if (root(e).burn > 0) fire = true;
              }
            if (!fire) return;
            for (const e of met) ignite(S, e, p);
            met.clear();
          },
        };
        S.emit('dash', { x: p.x, z: p.z, kind: 'carry' });
      },
      3(S, p) {
        if (light(S, p)) return;
        S.emit('poor');
        return false;
      },
    },
  },
};
