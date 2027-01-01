// What is dangerous about each place besides what lives there. The eruptions of the Vent Gardens are in vents.ts.
// Each works its own way, each can be seen coming, and each does more to your enemies than to you.
//   shelf  a swell sweeps everyone along, and enemies thrown against rock are dazed
//   kelp   weed on the floor slows whoever swims through it
//   ruins  cracked columns fall when you come close
//   wreck  old mines go off when you come close or hit them
//   glass  pairs of crystals ring, and a burning beam joins them
//   whale  rotting flesh falls from above, and whoever stays by it heals
import type { Enemy, Player, Pt } from './types';
import type { Sim } from './sim';
import { under } from './map';

/** Something on the floor that is part of the danger. */
export interface Spot extends Pt {
  r: number;
  /** Which way a column falls, or a beam goes, and how far. */
  a: number;
  len: number;
  /** 0 at rest, 1 about to, 2 happening, 3 over and done. */
  on: 0 | 1 | 2 | 3;
  /** Seconds since `on` changed. */
  t: number;
  /** Seconds it has left, for what does not stay. */
  left: number;
}
export interface Peril {
  spots: Spot[];
  /** Seconds until the next one, where they come by themselves. */
  wait: number;
  /** The swell: which way it runs, and how long it has been coming. */
  a: number;
  t: number;
  tick: number;
}
export const SWELL_WARN = 2.4,
  SWELL = 3.4,
  FALL = 1.1,
  FUSE = 1,
  HUM = 2.2,
  BEAM = 6,
  DROP = 2.4,
  FEAST = 14;
/** What they do to a diver, before the stage's toughness. */
const HURT = { column: 16, mine: 19, beam: 6, flesh: 15 };
/** Seconds between two, for those that come by themselves. */
const REST: Partial<Record<string, readonly [number, number]>> = { shelf: [20, 30], glass: [13, 20], whale: [16, 24] };

/** How much harder things hit by now. */
export const hardness = (S: Sim) => S.diff.tough[Math.min(S.stage, S.diff.tough.length - 1)]! * (1 + 0.2 * (S.enemyLevel - 1));
/** The place itself hurts enemies, by a share of their full health: less for elites, far less for bosses. */
export function harm(S: Sim, hit: (e: Enemy) => boolean, share: number, daze = 0) {
  for (const e of [...S.enemies]) {
    if (e.dead || e.owner || e.hidden || e.shut || e.spawnT > 0 || !hit(e)) continue;
    const d = e.maxHp * share * (e.boss ? 0.15 : e.elite ? 0.5 : 1);
    e.hp -= d;
    e.awake = true;
    e.flash = 0.09;
    if (daze && !e.boss) e.stun = Math.max(e.stun, daze);
    S.emit('hit', { x: e.x, z: e.z, v: d, crit: false, dot: 1, y: (e.def.fly ? 1.5 : 1) * e.scale, kind: 'burn' });
    if (e.hp <= 0) S.as(S.me, () => S.kill(e));
  }
}
const busy = (S: Sim) => S.beacon.state === 'charging' || S.beacon.state === 'over';
const spot = (x: number, z: number, o: Partial<Spot> = {}): Spot => ({ x, z, r: 1, a: 0, len: 0, on: 0, t: 0, left: 0, ...o });

/** How far it is from here to rock, up to `max`. */
function reach(S: Sim, x: number, z: number, a: number, max: number) {
  let d = 0;
  while (d < max && !S.map.blocked(x + Math.sin(a) * (d + 0.5), z + Math.cos(a) * (d + 0.5))) d += 0.5;
  return d;
}
/** Call it once the things are in place: it keeps off them. */
export function newPeril(S: Sim): Peril | null {
  const b = S.biome,
    M = S.map,
    R = S.R;
  if (S.arena || b === 'vents' || b === 'hadal') return null;
  const P: Peril = { spots: [], wait: REST[b] ? R.range(16, 24) : 0, a: 0, t: -1, tick: 0 },
    L = P.spots,
    far = (x: number, z: number, apart: number, off: number) =>
      !under(x - M.spawn.x, z - M.spawn.z, 9) &&
      !under(x - M.beacon.x, z - M.beacon.z, 6) &&
      !L.some(s => under(s.x - x, s.z - z, apart)) &&
      !S.things.some(t => under(t.x - x, t.z - z, off));
  const tries = (n: number, margin: number, make: (q: Pt) => Spot | null) => {
    for (let i = 0; i < 400 && L.length < n; i++) {
      const s = make(M.randFloor(R, margin));
      if (s) L.push(s);
    }
  };
  if (b === 'kelp') tries(11, 1.2, q => (far(q.x, q.z, 7, 2.6) ? spot(q.x, q.z, { r: R.range(2, 2.9), a: R() * 6.28 }) : null));
  if (b === 'wreck') tries(12, 1.2, q => (far(q.x, q.z, 5, 4.2) ? spot(q.x, q.z, { r: 3.2, a: R() * 6.28 }) : null));
  if (b === 'ruins')
    // at the edge of a hall, and falling into it
    tries(10, 0.7, q => {
      if (M.sdf[M.idx(q.x, q.z)]! < -1.8 || !far(q.x, q.z, 8, 2)) return null;
      const a = R() * 6.28;
      for (let k = 0; k < 8; k++) {
        const t = a + (k * Math.PI) / 4;
        if (reach(S, q.x, q.z, t, 8) >= 8) return spot(q.x, q.z, { a: t, len: 6.4, r: 2 });
      }
      return null;
    });
  if (b === 'glass')
    // each stands at a wall, and sings to the wall across
    tries(9, 0.7, q => {
      if (M.sdf[M.idx(q.x, q.z)]! < -1.8 || !far(q.x, q.z, 7, 2)) return null;
      const a = R() * 6.28;
      for (let k = 0; k < 8; k++) {
        const t = a + (k * Math.PI) / 4,
          d = reach(S, q.x, q.z, t, 17);
        if (d > 7 && d < 16) return spot(q.x, q.z, { a: t, len: d - 0.4, r: 1 });
      }
      return null;
    });
  return P;
}

/** In the lee of a rock: the swell passes by. */
export const sheltered = (S: Sim, q: Pt, a: number) => !S.map.los(q.x, q.z, q.x - Math.sin(a) * 3.2, q.z - Math.cos(a) * 3.2);
/** How hard the swell pulls right now, 0 to 1. */
export const pull = (P: Peril) => (P.t < SWELL_WARN ? 0 : Math.sin(Math.min(1, (P.t - SWELL_WARN) / SWELL) * Math.PI));

function stepSwell(S: Sim, P: Peril, dt: number) {
  if (P.t < 0) {
    if ((P.wait -= dt) > 0) return;
    // not while you have a ring to hold
    if (busy(S)) {
      P.wait = 5;
      return;
    }
    P.t = 0;
    P.a = S.R() * 6.28;
    for (const e of S.enemies) e.swept = 0;
    S.emit('peril', { k: 'swell', x: S.me.x, z: S.me.z, a: P.a });
    return;
  }
  P.t += dt;
  if (P.t >= SWELL_WARN + SWELL) {
    P.t = -1;
    P.wait = S.R.range(...REST.shelf!);
    return;
  }
  const k = pull(P),
    X = Math.sin(P.a),
    Z = Math.cos(P.a);
  if (k <= 0) return;
  for (const p of S.team)
    if (!p.dead && !p.dash && !sheltered(S, p, P.a)) {
      p.x += X * 5.2 * k * dt;
      p.z += Z * 5.2 * k * dt;
      S.map.collide(p, p.r);
    }
  for (const e of S.enemies) {
    if (e.dead || e.hidden || e.owner || e.boss || e.def.heavy || e.spawnT > 0 || sheltered(S, e, P.a)) continue;
    const v = 8 * k * dt,
      x = e.x,
      z = e.z;
    e.x += X * v;
    e.z += Z * v;
    S.map.collide(e, e.r);
    // thrown against rock
    if (k > 0.5 && !e.swept && (e.x - x) * X + (e.z - z) * Z < v * 0.3) {
      e.swept = 1;
      harm(S, q => q === e, 0.2, 1.6);
      S.emit('peril', { k: 'bump', x: e.x, z: e.z });
    }
  }
}

/** Weed that grows where a Leafy Dragon's pod lands, and wilts again. */
export function sow(S: Sim, x: number, z: number, r: number, left: number) {
  S.peril?.spots.push(spot(x, z, { r, left, a: S.R() * 6.28 }));
}
export const inWeed = (P: Peril, q: Pt, r = 0) => P.spots.some(s => under(q.x - s.x, q.z - s.z, s.r + r));
function stepWeed(S: Sim, P: Peril, dt: number) {
  for (let i = P.spots.length - 1; i >= 0; i--) {
    const s = P.spots[i]!;
    s.t += dt;
    if (s.left && (s.left -= dt) <= 0) P.spots.splice(i, 1);
  }
  for (const p of S.team) if (!p.dead && !p.dash && inWeed(P, p)) p.slow = Math.max(p.slow, 0.12);
  for (const e of S.enemies)
    if (!e.dead && !e.boss && !e.hidden && !e.def.heavy && e.def.home !== 'kelp' && inWeed(P, e)) e.snag = 0.12;
}

function topple(S: Sim, s: Spot) {
  s.on = 1;
  s.t = 0;
  S.emit('peril', { k: 'crack', x: s.x, z: s.z, a: s.a });
  S.zone({
    shape: 'line',
    x: s.x,
    z: s.z,
    rot: s.a,
    len: s.len,
    w: s.r,
    dur: FALL,
    dmg: HURT.column * hardness(S),
    by: 'A falling column',
    mute: 1,
    onFire(z) {
      s.on = 3;
      s.t = 0;
      S.emit('peril', { k: 'crash', x: s.x, z: s.z, a: s.a, r: s.len });
      harm(S, e => S.inZone(z, e.x, e.z, e.r), 0.5, 1.2);
    },
  });
}
function prime(S: Sim, s: Spot, fuse = FUSE) {
  s.on = 1;
  s.t = 0;
  S.emit('peril', { k: 'tick', x: s.x, z: s.z });
  S.zone({
    shape: 'circle',
    x: s.x,
    z: s.z,
    r: s.r,
    dur: fuse,
    dmg: HURT.mine * hardness(S),
    by: 'An old mine',
    mute: 1,
    onFire(z) {
      s.on = 3;
      S.emit('peril', { k: 'boom', x: s.x, z: s.z, r: s.r });
      harm(S, e => S.inZone(z, e.x, e.z, e.r), 0.6, 0.6);
      for (const o of S.peril?.spots ?? []) if (!o.on && under(o.x - s.x, o.z - s.z, s.r + 3)) prime(S, o, 0.35);
    },
  });
}
/** Something of yours struck here: columns and mines that are close enough go. */
export function disturb(S: Sim, x: number, z: number, r: number) {
  const P = S.peril;
  if (!P || (S.biome !== 'wreck' && S.biome !== 'ruins')) return;
  for (const s of P.spots) if (!s.on && under(s.x - x, s.z - z, r + 0.6)) S.biome === 'wreck' ? prime(S, s) : topple(S, s);
}

function stepGlass(S: Sim, P: Peril, dt: number) {
  const live = P.spots.filter(s => s.on === 1 || s.on === 2);
  for (const s of live) {
    s.t += dt;
    if (s.on === 1 && s.t >= HUM) {
      s.on = 2;
      s.t = 0;
      S.emit('peril', { k: 'sing', x: s.x, z: s.z, a: s.a, r: s.len });
    } else if (s.on === 2 && s.t >= BEAM) s.on = 0;
  }
  if (live.length) {
    if ((P.tick += dt) >= 0.5) {
      P.tick -= 0.5;
      for (const s of live)
        if (s.on === 2)
          harm(
            S,
            e => {
              const dx = e.x - s.x,
                dz = e.z - s.z,
                f = dx * Math.sin(s.a) + dz * Math.cos(s.a);
              return e.def.home !== 'glass' && f > 0 && f < s.len && Math.abs(dx * Math.cos(s.a) - dz * Math.sin(s.a)) < 0.6 + e.r * 0.5;
            },
            0.12,
          );
    }
    return;
  }
  if ((P.wait -= dt) > 0) return;
  P.wait = S.R.range(...REST.glass!);
  const B = S.map.beacon,
    far = (s: Spot) => Math.hypot(s.x + (Math.sin(s.a) * s.len) / 2 - S.me.x, s.z + (Math.cos(s.a) * s.len) / 2 - S.me.z),
    // the two nearest, and none through a ring you have to hold
    L = P.spots
      .filter(s => far(s) < 26 && !(busy(S) && [0, 0.5, 1].some(u => under(s.x + Math.sin(s.a) * s.len * u - B.x, s.z + Math.cos(s.a) * s.len * u - B.z, S.ring))))
      .sort((p, q) => far(p) - far(q))
      .slice(0, 2);
  if (!L.length) P.wait = 4;
  P.tick = 0;
  for (const s of L) {
    s.on = 1;
    s.t = 0;
    S.emit('peril', { k: 'hum', x: s.x, z: s.z, a: s.a });
    S.zone({
      shape: 'line',
      x: s.x,
      z: s.z,
      rot: s.a,
      len: s.len,
      w: 0.8,
      dur: HUM,
      linger: BEAM,
      dmg: HURT.beam * hardness(S),
      mute: 1,
      by: 'A ringing crystal',
    });
  }
}

function stepWhale(S: Sim, P: Peril, dt: number) {
  for (const s of P.spots) {
    s.t += dt;
    if (s.on !== 2) continue;
    if (s.t >= FEAST) s.on = 3;
    for (const p of S.team) if (!p.dead && p.hp < p.maxHp && under(p.x - s.x, p.z - s.z, s.r)) S.as(p, () => S.heal(p.maxHp * 0.025 * dt, true));
    for (const e of S.enemies)
      if (!e.dead && !e.hidden && !e.owner && e.hp < e.maxHp && under(e.x - s.x, e.z - s.z, s.r))
        e.hp = Math.min(e.maxHp, e.hp + e.maxHp * (e.boss ? 0.002 : 0.05) * dt);
  }
  if (P.spots.length && P.spots.every(s => s.on === 3)) P.spots.length = 0;
  if ((P.wait -= dt) > 0) return;
  P.wait = S.R.range(...REST.whale!);
  if (busy(S)) return;
  // close to where you are going, never where there is no room
  const m = S.me,
    q = S.map.freeNear(m.x + m.vx * 1.2 + S.R.range(-4, 4), m.z + m.vz * 1.2 + S.R.range(-4, 4), 1),
    s = spot(q.x, q.z, { on: 1, r: 3.4 });
  P.spots.push(s);
  S.emit('peril', { k: 'shadow', x: q.x, z: q.z, r: s.r });
  S.zone({
    shape: 'circle',
    x: q.x,
    z: q.z,
    r: 2.8,
    dur: DROP,
    dmg: HURT.flesh * hardness(S),
    by: 'Falling flesh',
    mute: 1,
    onFire(z) {
      s.on = 2;
      s.t = 0;
      S.emit('peril', { k: 'thud', x: q.x, z: q.z, r: 2.8 });
      harm(S, e => S.inZone(z, e.x, e.z, e.r), 0.5, 1);
    },
  });
}

export function stepPeril(S: Sim, dt: number) {
  const P = S.peril;
  if (!P) return;
  switch (S.biome) {
    case 'shelf':
      return stepSwell(S, P, dt);
    case 'kelp':
      return stepWeed(S, P, dt);
    case 'glass':
      return stepGlass(S, P, dt);
    case 'whale':
      return stepWhale(S, P, dt);
    default: {
      const near = S.biome === 'wreck' ? 1.9 : 2.4;
      for (const s of P.spots) {
        s.t += dt;
        if (!s.on && S.team.some((p: Player) => !p.dead && under(p.x - s.x, p.z - s.z, near))) S.biome === 'wreck' ? prime(S, s) : topple(S, s);
      }
    }
  }
}
