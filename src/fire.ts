// Flare's fire. It lives on enemies, never on the floor: it jumps between bodies that are close together, burns hotter the
// more of them are alight, and goes out when it runs out of company. Plume's gas and this fire ignore each other on purpose
// (see 'burn' in Sim.hit), so that neither diver needs the other on the team. Keep it that way.
// No import from sim.js: it imports this file.
import type { Enemy, Player, Pt } from './types';
import type { Sim } from './sim';

/** Seconds an enemy burns with nothing else alight beside it. */
export const BURN_T = 3;
/** Gap between two bodies that fire can cross. */
export const REACH = 1.6;
/** Seconds after burning out in which an enemy cannot catch from others. */
export const ASH_T = 4;
/** Burning neighbors that keep a fire from running down at all. One slows it by half. */
const KEEP = 2;
/** Neighbors that still add heat, and how much harder each makes the burn. */
const HOTTEST = 5,
  HOTTER = 0.3;
/** Damage a second, alone, as a share of the diver's. */
const RATE = 0.7;
/** How fast one burning neighbor sets an enemy alight: 1 is alight. */
const CATCH = 0.9,
  /** How much faster from one in a panic, flailing about. */
  WILD = 2;
/** What a burning enemy throws onto those around it as it dies. */
const SPARKS = 0.5;
/** Seconds between looks at who is beside whom, and between hits. */
const LOOK = 0.1,
  TICK = 0.4;
/** How many burning neighbors a thrown flare stands in for. */
const FLARE_N = 3;
/** Seconds an enemy runs about in a panic after catching, how fast, and how far it looks for someone to run to. */
export const PANIC_T = 1.3;
const PANIC_SPD = 4.6,
  PANIC_SEE = 9;
/** What a flare is stuck to burns this much hotter: his answer to a boss, which has no neighbors. */
const STUCK = 5;
/** Share of its damage that an enemy with a flare stuck to it still deals: it cannot see past the glare. Elites and
 * bosses do not panic, so this is what lets him stand close to one. */
const DAZZLED = 0.5;
const FLARE_T = 6,
  FLIGHT = 0.25;
/** Meltdown: how far it reaches past a body, and the share of full health at which it goes out by itself. */
export const MELT_R = 3.6,
  MELT_OUT = 0.2;
/** Burning neighbors the diver stands in for, and how much hotter all fire in reach burns. */
const MELT_N = 4,
  MELT_HOTTER = 2,
  /** Share of full health it costs a second. */
  MELT_COST = 0.07,
  /** Seconds between two lightings that set off the items an ultimate sets off. */
  MELT_ITEMS = 14;

export interface ThrownFlare extends Pt {
  own: Player;
  /** Where it was thrown from, and seconds since. */
  x0: number;
  z0: number;
  t: number;
  /** Who it is stuck to. */
  e: Enemy | null;
}
export interface Fire {
  t: number;
  flares: ThrownFlare[];
}
export const newFire = (): Fire => ({ t: 0, flares: [] });
/** Has it landed? */
export const lit = (f: ThrownFlare) => f.t >= FLIGHT;
/** 0 to 1 of the way from the hand to the spot. */
export const flight = (f: ThrownFlare) => Math.min(1, f.t / FLIGHT);

const can = (e: Enemy) => !e.dead && !e.hidden && !e.shut && !e.owner && e.spawnT <= 0;
const gap = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.z - b.z);

/** Set an enemy alight, or feed the fire it already carries. */
export function ignite(S: Sim, hit: Enemy, own: Player, from?: Pt) {
  const e = hit.owner || hit;
  if (!can(e)) return;
  if (!(e.burn > 0)) {
    e.burnTk = 0;
    S.emit('ignite', { x: e.x, z: e.z, r: e.r, from: from && { x: from.x, z: from.z } });
    panic(S, e);
  }
  e.burn = BURN_T;
  e.burnBy = own;
  e.heat = e.ash = 0;
  e.lick = undefined;
}
/** It drops what it was doing and runs. Elites and bosses hold their nerve. */
function panic(S: Sim, e: Enemy) {
  if (e.boss || e.elite) return;
  e.panic = PANIC_T;
  e.state = 'idle';
  e.st = e.bit = e.poseHold = 0;
  e.cd = Math.max(e.cd, 0.4);
  // the blow it was winding up never lands
  S.zones = S.zones.filter(z => z.src !== e || z.fired || z.orphan);
}
/** Running while alight: away from who lit it, and to the nearest one not burning yet, so the fire goes along. */
export function stepPanic(S: Sim, e: Enemy, dt: number) {
  e.panic! -= dt;
  const own = e.burnBy || S.p,
    away = Math.atan2(e.x - own.x, e.z - own.z);
  let to: Enemy | null = null,
    bd = PANIC_SEE;
  for (const f of S.enemies) {
    if (f === e || f.burn > 0 || f.ash > 0 || !can(f)) continue;
    const d = gap(e, f);
    // nobody runs past the diver to get to a friend
    if (d < bd && Math.cos(Math.atan2(f.x - e.x, f.z - e.z) - away) > -0.2 && S.map.los(e.x, e.z, f.x, f.z)) {
      bd = d;
      to = f;
    }
  }
  const a = to ? Math.atan2(to.x - e.x, to.z - e.z) : away + Math.sin(S.time * 5 + e.seed * 40) * 0.6,
    v = PANIC_SPD * e.mul * dt;
  e.x += Math.sin(a) * v;
  e.z += Math.cos(a) * v;
  e.rot += Math.atan2(Math.sin(a - e.rot), Math.cos(a - e.rot)) * (1 - Math.exp(-14 * dt));
}
function warm(S: Sim, e: Enemy, by: number, own: Player, from: Pt) {
  if (e.burn > 0 || e.ash > 0) return;
  e.heat += by;
  e.lick = from;
  if (e.heat >= 1) ignite(S, e, own, from);
}
/** A burning enemy died: its fire looks for the next body. */
export function sparks(S: Sim, e: Enemy) {
  const own = e.burnBy;
  if (!(e.burn > 0) || !own) return;
  for (const f of S.enemies)
    if (f !== e && can(f) && gap(e, f) < e.r + f.r + REACH && S.map.los(e.x, e.z, f.x, f.z)) warm(S, f, SPARKS, own, e);
}
const melting = (S: Sim, p: Player, e: Enemy) =>
  gap(p, e) < e.r + MELT_R && S.map.los(p.x, p.z, e.x, e.z);
/** Meltdown on. False when there is too little health left to burn. */
export function light(S: Sim, p: Player) {
  if (p.hp <= p.maxHp * MELT_OUT) return false;
  p.melt = 0.001;
  S.emit('meltdown', { x: p.x, z: p.z });
  // it can go on and off all fight long, so items cannot count every time
  if (S.time >= p.meltAt) {
    p.meltAt = S.time + MELT_ITEMS * p.s.cdr;
    S.onSpec();
  }
  return true;
}
/** Meltdown off. Only now does it start to recharge. */
export function douse(S: Sim, p: Player) {
  p.melt = 0;
  p.ch[3] = 0;
  p.cd[3] = S.cdOf(3);
  S.emit('burnout', { x: p.x, z: p.z });
}
/** While it is on, everything in reach burns, ashes or not, and so does the diver. */
export function stepMelt(S: Sim, p: Player, dt: number) {
  if (!(p.melt > 0)) return;
  p.melt += dt;
  p.hp -= p.maxHp * MELT_COST * dt;
  for (const e of S.enemies) if (can(e.owner || e) && !e.dead && !e.hidden && melting(S, p, e)) ignite(S, e, p);
  if (p.hp <= p.maxHp * MELT_OUT) douse(S, p);
}
export function throwFlare(S: Sim, own: Player, to: Pt) {
  S.fire.flares.push({ own, x0: own.x, z0: own.z, x: to.x, z: to.z, t: 0, e: null });
}
/** How hard this one hits: softer with a lit flare stuck to it. */
export const dazzle = (S: Sim, src: object) => {
  const body = (src as Partial<Enemy>).owner || src;
  return S.fire.flares.some(f => f.e && lit(f) && (f.e.owner || f.e) === body) ? DAZZLED : 1;
};
function stepFlares(S: Sim, dt: number) {
  const F = S.fire;
  for (const f of F.flares) {
    const was = lit(f);
    f.t += dt;
    if (!was && lit(f)) {
      let b: Enemy | null = null,
        bd = 1.2;
      for (const e of S.enemies) {
        if (e.dead || e.hidden || e.spawnT > 0) continue;
        const d = gap(e, f) - e.r;
        if (d < bd) {
          bd = d;
          b = e;
        }
      }
      f.e = b;
      if (b) ignite(S, b, f.own);
      S.emit('flare', { x: f.x, z: f.z });
    }
    if (f.e?.dead) f.e = null; // it drops where they fell
    if (f.e) {
      f.x = f.e.x;
      f.z = f.e.z;
    }
  }
  F.flares = F.flares.filter(f => f.t < FLIGHT + FLARE_T);
}
export function stepFire(S: Sim, dt: number) {
  const F = S.fire;
  if (F.flares.length) stepFlares(S, dt);
  if ((F.t += dt) < LOOK) return;
  dt = F.t;
  F.t = 0;
  const hot = S.enemies.filter(e => e.burn > 0 && can(e)),
    flares = F.flares.filter(lit),
    melts = S.team.filter(p => p.melt > 0 && !p.dead);
  for (const e of [...S.enemies]) {
    if (!can(e)) continue;
    // who is alight beside it
    let n = 0,
      own: Player | undefined,
      from: Pt | undefined,
      hotter = 1,
      wild = 1;
    for (const h of hot)
      if (h !== e && !h.dead && gap(h, e) < h.r + e.r + REACH && S.map.los(h.x, h.z, e.x, e.z)) {
        n++;
        if (h.panic! > 0) wild = WILD;
        own ||= h.burnBy;
        from ||= h;
      }
    for (const f of flares) {
      const stuck = !!f.e && (f.e.owner || f.e) === e;
      if (stuck) hotter = STUCK;
      if (stuck || (gap(f, e) < e.r + REACH && S.map.los(f.x, f.z, e.x, e.z))) {
        n += FLARE_N;
        own ||= f.own;
        from ||= f;
      }
    }
    for (const p of melts)
      if (melting(S, p, e)) {
        n += MELT_N;
        hotter = MELT_HOTTER;
      }
    if (e.burn > 0) {
      e.burnN = Math.min(n, HOTTEST);
      if ((e.burnTk += dt) >= TICK) {
        const by = e.burnBy!,
          d = by.s.dmg * RATE * (1 + HOTTER * e.burnN) * hotter * e.burnTk * (0.6 + 0.4 * by.s.as);
        e.burnTk = 0;
        S.as(by, () => S.hit(e, d, { proc: 0.15, dot: 1, kind: 'burn' }));
        if (e.dead) continue;
      }
      e.burn -= dt * (n >= KEEP ? 0 : n ? 0.5 : 1);
      if (e.burn <= 0) {
        e.burn = e.burnN = 0;
        e.ash = ASH_T;
        S.emit('fizzle', { x: e.x, z: e.z });
      }
    } else if (e.ash > 0) e.ash = Math.max(0, e.ash - dt);
    else if (n && own && from) warm(S, e, CATCH * wild * Math.min(n, 3) * dt, own, from);
    else if (e.heat > 0) e.heat = Math.max(0, e.heat - dt * 0.5);
  }
}
