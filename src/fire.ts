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
const CATCH = 0.9;
/** What a burning enemy throws onto those around it as it dies. */
const SPARKS = 0.5;
/** Seconds between looks at who is beside whom, and between hits. */
const LOOK = 0.1,
  TICK = 0.4;
/** How many burning neighbors a thrown flare stands in for. */
const FLARE_N = 2;
const FLARE_T = 6,
  FLIGHT = 0.25;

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
export function ignite(S: Sim, hit: Enemy, own: Player) {
  const e = hit.owner || hit;
  if (!can(e)) return;
  if (!(e.burn > 0)) {
    e.burnTk = 0;
    S.emit('ignite', { x: e.x, z: e.z, r: e.r });
  }
  e.burn = BURN_T;
  e.burnBy = own;
  e.heat = e.ash = 0;
}
function warm(S: Sim, e: Enemy, by: number, own: Player) {
  if (e.burn > 0 || e.ash > 0) return;
  e.heat += by;
  if (e.heat >= 1) ignite(S, e, own);
}
/** A burning enemy died: its fire looks for the next body. */
export function sparks(S: Sim, e: Enemy) {
  const own = e.burnBy;
  if (!(e.burn > 0) || !own) return;
  for (const f of S.enemies)
    if (f !== e && can(f) && gap(e, f) < e.r + f.r + REACH && S.map.los(e.x, e.z, f.x, f.z)) warm(S, f, SPARKS, own);
}
export function throwFlare(S: Sim, own: Player, to: Pt) {
  S.fire.flares.push({ own, x0: own.x, z0: own.z, x: to.x, z: to.z, t: 0, e: null });
}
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
    flares = F.flares.filter(lit);
  for (const e of [...S.enemies]) {
    if (!can(e)) continue;
    // who is alight beside it
    let n = 0,
      own: Player | undefined;
    for (const h of hot)
      if (h !== e && !h.dead && gap(h, e) < h.r + e.r + REACH && S.map.los(h.x, h.z, e.x, e.z)) {
        n++;
        own ||= h.burnBy;
      }
    for (const f of flares)
      if ((f.e && (f.e.owner || f.e) === e) || (gap(f, e) < e.r + REACH && S.map.los(f.x, f.z, e.x, e.z))) {
        n += FLARE_N;
        own ||= f.own;
      }
    if (e.burn > 0) {
      e.burnN = Math.min(n, HOTTEST);
      if ((e.burnTk += dt) >= TICK) {
        const by = e.burnBy!,
          d = by.s.dmg * RATE * (1 + HOTTER * e.burnN) * e.burnTk * (0.6 + 0.4 * by.s.as);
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
    else if (n && own) warm(S, e, CATCH * Math.min(n, 3) * dt, own);
    else if (e.heat > 0) e.heat = Math.max(0, e.heat - dt * 0.5);
  }
}
