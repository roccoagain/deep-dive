import type { Brain, ClassId, Enemy, Flow, Input, Player, Pt, Rng, SkillInput, Wander } from './types';
import type { Sim } from './sim';
import { under } from './map';
import { FULL } from './brood';
import { prey, called } from './divers';
import { aboard } from './kits';
// Teammate brains. Each bot fills in the same input a player would give: move, aim, and four buttons.
const NAMES = ['Gil', 'Coral', 'Finn', 'Pearl', 'Skip', 'Brine', 'Sandy', 'Murray'];
export const pickName = (R: Rng, used: (string | undefined)[]) => {
  const L = NAMES.filter(n => !used.includes(n));
  return L[Math.floor(R() * L.length)];
};
const RANGE: Record<ClassId, number> = {
    riveter: 8,
    anchor: 2.4,
    plume: 6.5,
    marlin: 1.7,
    brood: 7,
    mako: 1.7,
    flare: 4.6,
  },
  D: Pt = { x: 0, z: 0 };
// The skill that gets each diver somewhere faster.
const RUN: Partial<Record<ClassId, SkillInput>> = { riveter: 'util', marlin: 'util', mako: 'util', anchor: 'util', flare: 'util' };
// Personality: wander, nerve, loyalty, each 0 to 1 (five steps on the sliders).
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export function think(S: Sim, p: Player, B: Brain, I: Input, dt: number) {
  const me = S.me,
    M = S.map,
    can = (r: number) => S.R() < r * dt * 60,
    dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.z - b.z),
    [wan, nerve, loyal] = B.tr as [number, number, number];
  I.mx = I.mz = 0;
  I.fire = I.alt = I.util = I.spec = false;
  // out of company, or low: put the fire out
  if (p.melt > 1 && (p.hp < p.maxHp * 0.4 || !S.enemies.some(e => !e.dead && !e.hidden && dist(e, p) < 6 + e.r))) I.spec = true;
  I.altHold = (B.grip = (B.grip || 0) - dt) > 0;
  if (B.map !== M)
    Object.assign(B, {
      map: M,
      mode: 'with',
      wait: lerp(16, 1.5, wan) * S.R.range(0.6, 1.4),
      stops: 0,
      dest: null,
      T: null,
      hide: false,
      gather: 0,
      react: 0,
      way: null,
      sx: 0,
      sz: 0,
      still: 0,
      ang: S.R() * 6.28,
    });
  const dm = dist(p, me),
    bs = S.beacon.state,
    fight = bs === 'charging' || bs === 'over' || (S.arena && bs !== 'done'),
    home = M.beacon,
    crabs = p.crabs?.length || 0,
    // Brood closes in once she has only her claw
    RANGED = p.cls === 'brood' && !aboard(p) && !p.king ? 2 : RANGE[p.cls],
    db = dist(p, home),
    beaconFlow = M.beaconFlow || (M.beaconFlow = M.flow(home.x, home.z));
  // Walk a flow field by aiming at the farthest point along it that is in plain sight, so paths curve instead of following the grid.
  const go = (f: Flow, w = 1) => {
    B.wayT = (B.wayT || 0) - dt;
    if (B.wayT <= 0 || B.wayF !== f || !B.way || dist(p, B.way) < 0.7) {
      B.wayT = 0.16;
      B.wayF = f;
      let x = p.x,
        z = p.z,
        ok: Pt | null = null;
      for (let i = 0; i < 9; i++) {
        M.flowDir(f, x, z, D);
        if (!D.x && !D.z) break;
        x += D.x * 1.1;
        z += D.z * 1.1;
        if (!M.los(p.x, p.z, x, z)) break;
        ok = { x, z };
      }
      M.flowDir(f, p.x, p.z, D);
      B.way = ok && M.sdf[M.idx(p.x, p.z)] < -0.8 ? ok : { x: p.x + D.x, z: p.z + D.z };
    }
    const x = B.way.x - p.x,
      z = B.way.z - p.z,
      l = Math.hypot(x, z) || 1;
    I.mx += (x / l) * w;
    I.mz += (z / l) * w;
  };
  const at = (f: Flow, q: Pt) => {
    const v = f[M.idx(q.x, q.z)];
    return v < 0 ? 999 : v;
  };
  let near = 0,
    close = 0;
  for (const e of S.enemies)
    if (!e.dead && !e.owner && !e.hidden && e.awake) {
      if (under(e.x - p.x, e.z - p.z, 8)) near++;
      if (under(e.x - me.x, e.z - me.z, 8)) close++;
    }
  const mateNear = S.team.some(q => q !== p && !q.dead && under(q.x - p.x, q.z - p.z, 8));
  // Losing nerve: fall back when hurt, or when alone and outnumbered. Holds until patched up.
  const f = p.hp / p.maxHp;
  if (!B.hide && ((f < lerp(0.55, 0.2, nerve) && near) || (!mateNear && near > lerp(3, 9, nerve)))) B.hide = true;
  else if (B.hide && (f > lerp(0.85, 0.5, nerve) || (!near && f > 0.4))) B.hide = false;
  // You are in trouble and close enough to matter to this one.
  const help =
    !fight &&
    !me.dead &&
    close > 0 &&
    (me.hp < me.maxHp * lerp(0.25, 0.65, loyal) || close > lerp(8, 3, loyal)) &&
    at(S.flowTo(me), p) < lerp(14, 70, loyal);
  B.help = help ? 2.5 : Math.max(0, (B.help || 0) - dt);
  // The nearest one or two people able to go pick up someone who is down.
  let down: Player | null = null;
  for (const q of S.team)
    if (q.down && q !== p) {
      const c = S.team.filter(o => o.brain && !o.dead).sort((a, b) => at(S.flowTo(q), a) - at(S.flowTo(q), b));
      if (c.indexOf(p) < (q === me ? 2 : 1) && (!down || q === me)) down = q;
    }
  B.react = down || fight ? B.react + dt : 0;
  const slowTo = lerp(1.6, 0.15, loyal) + B.ph * 0.6;
  // Waiting at the beacon, or at the ways down, is a sign that you want everyone there.
  const calling = !me.dead && dist(me, home) < 9 && ((bs === 'idle' && !close) || bs === 'done');
  B.gather = calling ? B.gather + dt : 0;
  const meet = B.gather > 1.4 + B.ph * 2;
  // Pick a target: close to me, and stay on it for a moment. In a group, prefer what the group is fighting.
  const tied: Pt | null = fight ? home : B.mode === 'with' || B.help > 0 ? me : null,
    reach = lerp(9, 15, nerve);
  B.t = (B.t || 0) - dt;
  let T = B.T;
  if (!T || T.dead || T.hidden || T.shut || B.t <= 0 || called(S, T)) {
    B.t = 0.5;
    let bd = 1e9;
    T = null;
    for (const e of S.enemies) {
      if (e.dead || e.hidden || e.shut || e.owner || e.spawnT > 0 || called(S, e)) continue;
      if (!under(e.x - p.x, e.z - p.z, 17)) continue;
      const a = dist(e, p),
        b = tied ? dist(e, tied) : 0;
      if (a > (fight ? 16 : reach) || b > 17) continue;
      if (!e.awake && (a > lerp(5, 13, nerve) || nerve < 0.2)) continue;
      const see = M.los(p.x, p.z, e.x, e.z);
      if (!see && !tied && e !== B.T) continue;
      const s = a + b * 0.45 - (e.boss ? 3 : 0) - (e === B.T ? 2 : 0) + (see ? 0 : 7);
      if (s < bd) {
        bd = s;
        T = e;
      }
    }
    B.T = T;
  }
  const td = T ? dist(p, T) : 1e9,
    see = T && M.los(p.x, p.z, T.x, T.z);
  let mood = '',
    rush = false,
    look: Pt | null = null,
    pace = 1;
  const spar = (T: Enemy, extra = 0) => {
    const a = S.dirTo(p, T),
      R = RANGED + (RANGED < 3 ? T.r : 0) + extra,
      sd = B.dir || (B.dir = S.R() < 0.5 ? 1 : -1);
    if (can(0.006)) B.dir *= -1;
    const k = td < R - 1 ? -1 : td > R + 1.3 ? 0.9 : 0;
    I.mx = Math.sin(a) * k + Math.cos(a) * sd * 0.8;
    I.mz = Math.cos(a) * k - Math.sin(a) * sd * 0.8;
  };
  if (down && B.react > slowTo) {
    mood = 'Rescuing ' + (down.name || 'you');
    rush = true;
    if (dist(p, down) > 1.5) go(S.flowTo(down), 2);
  } else if (fight && db > (T && see ? 11 : 8.5)) {
    if (B.react > slowTo) {
      mood = 'To the beacon';
      rush = true;
      go(beaconFlow, 2);
    }
  } else if (B.hide && !fight) {
    mood = 'Falling back';
    let q: Player | null = null,
      bd = 1e9;
    for (const o of S.team)
      if (o !== p && !o.dead) {
        const d = at(S.flowTo(o), p);
        if (d < bd) {
          bd = d;
          q = o;
        }
      }
    if (q && bd > 5) go(S.flowTo(q), 1.4);
    else if (T && see) spar(T, 4);
  } else if (B.help > 0 && dm > 7) {
    mood = 'Coming to help';
    rush = true;
    go(S.flowTo(me), 1.6);
  } else if (!fight && B.mode === 'with' && dm > lerp(10, 15, wan)) {
    mood = 'Catching up';
    rush = dm > 18;
    go(S.flowTo(me), 1.3);
  } else if (T) {
    mood = 'Fighting';
    if (see) spar(T, B.hide ? 3 : 0);
    else if (tied) go(fight ? beaconFlow : S.flowTo(me), 0.8);
    if (!see && td > 2) {
      const a = S.dirTo(p, T);
      I.mx += Math.sin(a);
      I.mz += Math.cos(a);
    }
  } else if (meet) {
    mood = bs === 'done' ? 'Ready to go' : 'At the beacon';
    B.mode = 'with';
    B.wait = lerp(12, 3, wan);
    if (db > 5 + B.ph * 2.5) go(beaconFlow, (pace = 0.85));
    else look = { x: home.x, z: home.z };
  } else if (fight) mood = 'Holding the ring';
  else if (B.mode === 'with') {
    // near you, but at a loose, shifting distance, and only for so long
    mood = 'With you';
    if ((B.swap = (B.swap || 0) - dt) <= 0) {
      B.swap = S.R.range(2.5, 6);
      B.ang += S.R.range(-1.6, 1.6);
      B.gap = S.R.range(2.4, 4 + 3 * wan);
    }
    const x = me.x + Math.sin(B.ang) * B.gap,
      z = me.z + Math.cos(B.ang) * B.gap,
      d = Math.hypot(x - p.x, z - p.z);
    if (dm > 8 || !M.los(p.x, p.z, me.x, me.z)) go(S.flowTo(me), 1);
    else if (d > (B.walk ? 0.6 : 2.2) && !M.blocked(x, z)) {
      B.walk = true;
      pace = Math.min(1, 0.45 + d * 0.12);
      I.mx = ((x - p.x) / d) * pace;
      I.mz = ((z - p.z) / d) * pace;
    } else B.walk = false;
    if (wan > 0 && dm < 11 && !close && (B.wait -= dt) <= 0) {
      B.mode = 'roam';
      B.stops = 1 + Math.round(wan * 4 * S.R.range(0.5, 1.1));
      B.dest = null;
    }
  } else {
    // off on their own: a few stops at places nobody has seen, or at whatever is lying around, then back
    mood = 'Exploring';
    if (!B.dest) {
      if (B.stops-- <= 0) {
        B.mode = 'with';
        B.wait = lerp(26, 2, wan) * S.R.range(0.6, 1.4);
      } else pickSpot(S, p, B, at, dist, lerp(14, 75, wan));
    }
    if (B.dest) {
      const d = dist(p, B.dest);
      if (B.pause > 0) {
        B.pause -= dt;
        if (B.pause <= 0) B.dest = null;
        else {
          if ((B.glT = (B.glT || 0) - dt) <= 0) {
            B.glT = S.R.range(0.6, 1.5);
            B.gl = B.dest.th && S.R() < 0.6 ? Math.atan2(B.dest.th.x - p.x, B.dest.th.z - p.z) : S.R() * 6.28;
          }
          look = { x: p.x + Math.sin(B.gl) * 4, z: p.z + Math.cos(B.gl) * 4 };
        }
      } else if (d < 1.6) {
        B.pause = S.R.range(0.5, 1.6) + (B.dest.th ? 1.2 : 0);
        B.glT = 0;
      } else {
        pace = 0.78 + 0.14 * Math.sin(S.time * 0.7 + B.ph * 9);
        go(B.flow!, pace);
      }
    }
  }
  // Ease the walk so nobody turns on a dime unless they are fighting.
  if (mood !== 'Fighting') {
    const k = 1 - Math.exp(-(rush ? 12 : 7) * dt);
    B.sx += (I.mx - B.sx) * k;
    B.sz += (I.mz - B.sz) * k;
    I.mx = Math.abs(B.sx) < 0.05 ? 0 : B.sx;
    I.mz = Math.abs(B.sz) < 0.05 ? 0 : B.sz;
  } else {
    B.sx = I.mx;
    B.sz = I.mz;
  }
  p.hurry = rush && dm > 18 ? 1.25 : 1; // out of your sight, and late
  // Stuck on something: choose again, and as a last resort turn up somewhere sensible while nobody is looking.
  const want = Math.hypot(I.mx, I.mz) > 0.3;
  if (!B.px || dist(p, B.px) > 1.2 || !want) {
    B.px = { x: p.x, z: p.z };
    B.still = 0;
  } else if ((B.still += dt) > 2 && mood === 'Exploring') {
    B.dest = null;
    B.still = 0;
  } else if (B.still > 6 && dm > 20) {
    const q = M.freeNear(home.x, home.z, 0.4),
      g = fight && dist(me, home) > 20 ? q : M.freeNear(p.x + S.R.range(-6, 6), p.z + S.R.range(-6, 6), 0.5);
    p.x = p.fx = g.x;
    p.z = p.fz = g.z;
    B.still = 0;
  }
  B.mood = mood;
  if (T) {
    const k = p.cls === 'plume' ? 0.35 : 0.15,
      js = Math.sin(S.time * 3 + B.ph) * 0.35;
    I.ax = T.x + Math.sin(T.rot) * T.speed * k + js;
    I.az = T.z + Math.cos(T.rot) * T.speed * k - js;
  } else {
    const m = Math.hypot(I.mx, I.mz),
      g =
        look ||
        (m > 0.2
          ? {
              x: p.x + (I.mx / m) * 6 + Math.sin(S.time * 0.9 + B.ph * 9) * 2,
              z: p.z + (I.mz / m) * 6 + Math.cos(S.time * 1.1 + B.ph * 5) * 2,
            }
          : null);
    if (g) {
      const k = 1 - Math.exp(-6 * dt);
      let a = p.aim,
        d = Math.atan2(g.x - p.x, g.z - p.z) - a;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      a += d * k;
      I.ax = p.x + Math.sin(a) * 5;
      I.az = p.z + Math.cos(a) * 5;
    } else {
      I.ax = p.x + Math.sin(p.aim) * 5;
      I.az = p.z + Math.cos(p.aim) * 5;
    }
  }
  {
    const run = RUN[p.cls];
    if (rush && !T && want && run && can(0.03)) {
      I[run] = true;
      I.ax = p.x + B.sx * 6;
      I.az = p.z + B.sz * 6;
    }
  }
  for (const q of S.team)
    if (q !== p && !q.dead) {
      const d = dist(p, q);
      if (d < 1.5 && d > 0.01 && q !== down) {
        I.mx += ((p.x - q.x) / d) * 0.8;
        I.mz += ((p.z - q.z) / d) * 0.8;
      }
    }
  // Step out of telegraphs and away from bullets, most of the time.
  let dx = 0,
    dz = 0;
  for (const z of S.zones)
    if (z.dmg && !z.thin && S.inZone({ ...z, r: z.r + 0.5, w: (z.w || 0) + 0.9 }, p.x, p.z, p.r)) {
      if (z.shape === 'line') {
        const s = (p.x - z.x) * Math.cos(z.rot) - (p.z - z.z) * Math.sin(z.rot) > 0 ? 1 : -1;
        dx += Math.cos(z.rot) * s;
        dz -= Math.sin(z.rot) * s;
      } else {
        const l = Math.hypot(p.x - z.x, p.z - z.z) || 1;
        dx += (p.x - z.x) / l;
        dz += (p.z - z.z) / l;
      }
    }
  let inc = false;
  for (const s of S.shots)
    if (s.team === 'e') {
      const rx = p.x - s.x,
        rz = p.z - s.z;
      if (under(rx, rz, 3.4) && rx * s.vx + rz * s.vz > 0) {
        if (under(rx, rz, 2.4)) inc = true;
        const c = rx * s.vz - rz * s.vx > 0 ? 1 : -1,
          v = Math.hypot(s.vx, s.vz) || 1;
        dx += (s.vz / v) * c * 0.9;
        dz -= (s.vx / v) * c * 0.9;
      }
    }
  if ((dx || dz) && Math.sin(S.time * 7.3 + B.ph * 9) * 0.5 + 0.5 < 0.8) {
    I.mx = dx;
    I.mz = dz;
    if (can(0.035)) {
      if (p.cls === 'mako' && p.ch[2] > 0) {
        I.util = true;
        I.ax = p.x + dx * 6;
        I.az = p.z + dz * 6;
      } else if (p.cls === 'riveter' || p.cls === 'anchor' || p.cls === 'plume' || p.cls === 'brood') I.util = true;
    }
  }
  // Mako: anything ready to be executed comes first, whoever they were fighting, including a kill from a moment ago.
  let mark: Pt | null = null;
  if (p.cls === 'mako' && p.ch[3] > 0 && !p.cull) {
    let bd = 9.4;
    if (me.cls !== 'mako' || me.dead)
      for (const g of S.spoils)
        if (g.t > S.time + 0.3 && dist(g, p) < bd) {
          bd = dist(g, p);
          mark = g;
        }
    let live = false;
    for (const e of S.enemies)
      if (
        prey(e) &&
        !e.dead &&
        !e.hidden &&
        !e.shut &&
        !(e.spawnT > 0) &&
        !called(S, e) &&
        dist(e, p) < 9.4 &&
        (!live || dist(e, p) < bd)
      ) {
        bd = dist(e, p);
        mark = e;
        live = true;
      }
    B.markT = mark ? (B.markT || 0) + dt : 0;
    if (mark) {
      if (B.markT > 0.22 + B.ph * 0.12) {
        I.ax = mark.x;
        I.az = mark.z;
        I.spec = true;
      }
      B.grip = 0;
      I.altHold = false;
    }
  }
  if (!T || !see) return;
  const big = T.boss || T.elite,
    hurt = p.hp < p.maxHp * 0.45;
  I.fire = td < RANGED + (RANGED < 3 ? 3.5 : 7);
  switch (p.cls) {
    case 'riveter':
      if ((near > 1 || big) && td < 13 && can(0.05)) I.alt = true;
      if ((near > 3 || big) && td < 12 && can(0.02)) I.spec = true;
      break;
    case 'anchor':
      if (p.weapon ? p.weapon.t > 1.4 : td > 4.5 && td < 11) {
        if (can(0.05)) I.alt = true;
      }
      if (td < 6 && !(p.heave > 0) && can(0.05)) I.util = true;
      if ((near > 2 || big) && td < 6 && can(0.03)) I.spec = true;
      break;
    case 'plume':
      if (p.ch[1] > 0 && T.crystal > S.time && td < 7 && can(0.12)) I.alt = true;
      if (td < 4.5 && can(0.04)) I.alt = true;
      if (hurt && td < 5 && can(0.03)) I.util = true;
      if ((near > 3 || big) && S.gas.total > 60 && can(0.02)) I.spec = true;
      break;
    case 'brood':
      // most of them full, or the armor is missed
      if (!p.king) {
        const out = p.crabs?.filter(c => c.at === 'on') || [],
          full = out.filter(c => c.meal >= FULL).length;
        if (((full && full * 2 >= out.length) || (hurt && out.length > 2)) && can(0.1)) I.alt = true;
      }
      if (hurt && td < 5 && can(0.04)) I.util = true;
      if ((near > 3 || big) && crabs > 3 && can(0.02)) I.spec = true;
      break;
    case 'flare':
      if (big && td < 9 && can(0.04)) I.alt = true;
      if (near > 2 && td < 5 && can(0.02)) I.util = true;
      if (!(p.melt > 0) && near > 4 && td < 4.5 && p.hp > p.maxHp * 0.7 && can(0.03)) I.spec = true;
      break;
    case 'mako': {
      if (mark) break;
      /* never spend Cull as plain damage while an elite or a weakening boss is about */ if (
        near > 4 &&
        td < 9 &&
        can(0.02) &&
        !S.enemies.some(e => !e.dead && !e.owner && dist(e, p) < 16 && (e.elite || (e.boss && e.hp < e.maxHp * 0.4)))
      )
        I.spec = true;
      if (p.ch[1] > 0 && !p.gaff) {
        if (td > 4.5 && td < 11 && can(0.05)) {
          I.alt = true;
          B.grip = 0.4 + td * 0.06;
          I.altHold = true;
        } else if (td < 5 && can(0.04)) I.alt = true;
      }
      if (p.ch[2] > 0 && !p.gaff && td < 7 && near > 1 && can(0.03)) {
        I.util = true;
        I.ax = T.x + (T.x - p.x) * 0.4;
        I.az = T.z + (T.z - p.z) * 0.4;
      }
      break;
    }
    case 'marlin': {
      const through = (e: Enemy) => {
        I.ax = e.x + (e.x - p.x) * 0.5;
        I.az = e.z + (e.z - p.z) * 0.5;
        I.util = true;
      };
      if (p.ch[2] > 0 && !p.dash && td < 8) {
        if (
          (S.wounds(T) && can(0.12)) ||
          (T.hp < p.s.dmg * 2.6 && can(0.1)) ||
          (p.linkT > 0 && can(0.06)) ||
          (hurt && inc && can(0.05))
        )
          through(T);
      }
      if (td < T.r + 3 && (near > 1 || big || inc) && can(0.06)) I.alt = true;
      if ((near > 3 || big) && td < 7 && can(0.02)) I.spec = true;
      break;
    }
  }
}

// Where to wander: reachable, not too far from you, preferably unseen, with something to look at, and not where another mate is headed.
function pickSpot(
  S: Sim,
  p: Player,
  B: Brain,
  at: (f: Flow, q: Pt) => number,
  dist: (a: Pt, b: Pt) => number,
  range: number,
) {
  const M = S.map,
    L: Wander[] = [];
  for (let i = 0; i < 16; i++) L.push(M.randFloor(S.R, 1.4));
  for (const t of S.things)
    if (!t.used && !t.sealed) {
      const q = M.freeNear(t.x, t.z + 1.6, 0.5);
      L.push({ x: q.x, z: q.z, th: t });
    }
  const pals = S.team.flatMap(q => (q !== p && !q.dead && q.brain?.dest) || []),
    pal = pals.length && S.R() < 0.22 ? pals[0] : null;
  let b: Wander | null = null,
    bs = -1e9;
  for (const q of L) {
    const d = at(S.flowTo(p), q),
      h = at(S.flowTo(S.me), q);
    if (d < 6 || d > 60 || (!S.me.dead && h > range)) continue;
    let v = S.R() * 14 - Math.abs(d - 22) * 0.25;
    if (!S.reveal[M.idx(q.x, q.z)]) v += 9;
    if (q.th) v += q.th.seen ? 2 : 6;
    if (B.last && dist(q, B.last) < 9) v -= 12;
    for (const o of pals) if (dist(q, o) < 14) v += o === pal ? 22 : -8;
    if (v > bs) {
      bs = v;
      b = q;
    }
  }
  if (!b) {
    B.mode = 'with';
    B.wait = 4;
    return;
  }
  B.dest = B.last = b;
  B.pause = 0;
  B.flow = M.flow(b.x, b.z, B.flow === B.wayF ? null : B.flow);
  B.way = null;
}
