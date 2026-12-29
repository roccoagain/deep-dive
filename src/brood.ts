// Brood's crabs. Every one is either on her, where it is armor, or on an enemy, where it feeds. They never pick a fight
// themselves: she throws them, and she calls them home.
// No import from sim.js: it imports this file.
import type { Crab, Enemy, Input, Player, Pt } from './types';
import type { Sim } from './sim';
import { aboard, guards } from './kits';

export const BROOD_MAX = 8;
/** How many she sets out with. Each stage boss that dies hatches one more. */
const LAID = 4;
/** Bites in one sitting that fill a crab: past this it rips no harder. */
export const FULL = 8;
/** Bites, on however many enemies, until a crab molts. A cracked one starts over. */
export const MOLT = 14;
/** Seconds she cannot be hurt after a crab takes a blow for her. */
const CRACK_INV = 0.3;
const BITE_T = 0.5,
  BITE = 0.66,
  /** How much harder a molted crab bites, rips and tramples. */
  GROWN = 1.5;
const FLING = 1.1,
  FLING_V = 25,
  FLING_LONG = 10;
/** Ripping free: this, and this much more for each bite. */
const RIP = 0.7,
  RIP_FED = 0.36,
  /** What a crab does to those it runs over on the way back, and how fast that is. */
  RUSH = 1,
  RUSH_V = 25;
/** How long a crab sits where it fell, ready to grab what steps on it, before it walks home. */
const SIT = 2.5;
const CLAW = 1.9,
  CLAW_LONG = 2.9,
  CLAW_ARC = 1.9;
/** The king: how long it holds together, how long it takes to form, and the time between its blows. */
export const KING_T = 8,
  KING_FORM = 0.45,
  KING_BLOW = 0.85;
/** One blow, for each crab in it. */
const KING_HIT = 1.7;

const hyp = Math.hypot,
  root = (e: Enemy) => e.owner || e,
  live = (e: Enemy) => !e.dead && !e.hidden && !root(e).shut && e.spawnT <= 0,
  grown = (c: Crab) => (c.big ? GROWN : 1);

/** A new crab: on her back, or, hatched out of a kill, on its way there. */
export function hatch(S: Sim, p: Player, x: number, z: number, n = 1) {
  const C = p.crabs || (p.crabs = []);
  while (n-- > 0 && C.length < BROOD_MAX) {
    const far = hyp(x - p.x, z - p.z) > 1;
    C.push({ x, z, y: 0, vx: 0, vz: 0, rot: S.R() * 6.28, cd: 0, a: 0, walk: 0, age: 0, bite: 0, at: far ? 'walk' : 'home', t: 0, meal: 0, fed: 0, e: null });
    S.emit('hatch', { x, z });
  }
}
/** A molted crab on her takes the blow. Its shell cracks, and it is small again. False when there is none. */
export function crack(S: Sim, p: Player) {
  const c = p.crabs?.find(c => c.at === 'home' && c.big);
  if (!c) return false;
  c.big = 0;
  c.fed = 0;
  p.inv = Math.max(p.inv, CRACK_INV);
  S.emit('crack', { x: p.x, z: p.z, n: guards(p) });
  return true;
}
/** Falls to the floor where it is. */
const drop = (S: Sim, c: Crab) => {
  c.at = 'down';
  c.e = null;
  c.t = c.y = 0;
  if (S.map.blocked(c.x, c.z)) {
    const q = S.map.freeNear(c.x, c.z, 0.3);
    c.x = q.x;
    c.z = q.z;
  }
};
const latch = (S: Sim, c: Crab, e: Enemy) => {
  c.at = 'on';
  c.e = e;
  c.meal = 0;
  c.cd = BITE_T;
  c.t = 0;
  // spread over the body, not all in one place
  c.a = Math.atan2(c.x - e.x, c.z - e.z) + S.R.range(-1.3, 1.3);
  S.emit('latch', { x: c.x, z: c.z });
};
const board = (c: Crab, p: Player) => {
  c.at = 'home';
  c.e = null;
  c.x = p.x;
  c.z = p.z;
  c.meal = c.t = c.y = 0;
};
const run = (c: Crab, dt: number, X: number, Z: number, v: number) => {
  c.x += X * v * dt;
  c.z += Z * v * dt;
  c.walk += v * dt * 3;
  c.rot = Math.atan2(X, Z);
};

function stepCrab(S: Sim, p: Player, c: Crab, dt: number) {
  const dmg = p.s.dmg;
  c.age += dt;
  c.t += dt;
  c.bite = Math.max(0, c.bite - dt * 5);
  if (c.at !== 'king' && hyp(c.x - p.x, c.z - p.z) > 24) return board(c, p);
  switch (c.at) {
    case 'home':
      c.x = p.x;
      c.z = p.z;
      break;
    case 'fly': {
      for (let i = 0; i < 2; i++) {
        c.x += (c.vx * dt) / 2;
        c.z += (c.vz * dt) / 2;
        if (S.map.blocked(c.x, c.z)) {
          S.emit('crash', { x: c.x, z: c.z, r: 0.4 });
          return drop(S, c);
        }
        const e = S.enemies.find(e => live(e) && hyp(e.x - c.x, e.z - c.z) < e.r + 0.4);
        if (!e) continue;
        latch(S, c, e);
        S.hit(e, dmg * FLING * grown(c), { by: 0, proc: 0.7, from: c, dir: Math.atan2(c.vx, c.vz), kb: 2 });
        return;
      }
      c.y = 0.9 + Math.sin(Math.min(1, c.t / (FLING_LONG / FLING_V)) * Math.PI) * 0.5;
      if (c.t * FLING_V > FLING_LONG) drop(S, c);
      break;
    }
    case 'on': {
      const e = c.e!;
      if (!live(e) || root(e).dead) return drop(S, c);
      c.x = e.x + Math.sin(c.a) * e.r * 0.75;
      c.z = e.z + Math.cos(c.a) * e.r * 0.75;
      c.rot = c.a + Math.PI;
      if ((c.cd -= dt * p.s.as) > 0) return;
      c.cd += BITE_T;
      c.bite = 1;
      c.meal++;
      if (++c.fed >= MOLT && !c.big) {
        c.big = 1;
        S.emit('molt', { x: c.x, z: c.z });
      }
      S.hit(e, dmg * BITE * grown(c), { by: 0, proc: 0.3, from: c });
      break;
    }
    case 'down': {
      const e = S.enemies.find(e => live(e) && hyp(e.x - c.x, e.z - c.z) < e.r + 0.7);
      if (e) latch(S, c, e);
      else if (c.t > SIT) c.at = 'walk';
      break;
    }
    case 'walk': {
      const d = hyp(p.x - c.x, p.z - c.z);
      if (d < 0.9) return board(c, p);
      const D: Pt = { x: (p.x - c.x) / d, z: (p.z - c.z) / d };
      if (d > 2 && !S.map.los(c.x, c.z, p.x, p.z)) S.map.flowDir(S.flowTo(p), c.x, c.z, D);
      run(c, dt, D.x, D.z, 10);
      S.map.collide(c, 0.25);
      if (S.map.blocked(c.x, c.z)) board(c, p);
      break;
    }
    case 'back': {
      // straight home, over rock and through everyone
      const d = hyp(p.x - c.x, p.z - c.z),
        v = RUSH_V * dt;
      if (d < v + 0.5) return board(c, p);
      run(c, dt, (p.x - c.x) / d, (p.z - c.z) / d, RUSH_V);
      for (const e of [...S.enemies]) {
        const r = root(e);
        if (!live(e) || r.dead || c.hits!.has(r) || hyp(e.x - c.x, e.z - c.z) > e.r + 0.6) continue;
        c.hits!.add(r);
        S.hit(e, dmg * RUSH * grown(c), { by: 1, proc: 0.3, from: c, dir: c.rot, kb: 3 });
      }
    }
  }
}
/** Tears free of whatever it is on, and starts back. */
function rip(S: Sim, p: Player, c: Crab) {
  const e = c.e,
    fed = Math.min(FULL, c.meal);
  c.at = 'back';
  c.e = null;
  c.t = c.y = 0;
  c.hits = new Set<Enemy>();
  if (!e) return;
  c.hits.add(root(e));
  S.emit('rip', { x: c.x, z: c.z, k: fed / FULL });
  S.hit(e, p.s.dmg * (RIP + RIP_FED * fed) * grown(c), { by: 1, proc: 0.6, from: c, stun: 0.3 + 0.05 * fed });
}

/** Crabs come apart: each goes wherever `then` sends it. */
function scatter(S: Sim, p: Player, then: (c: Crab) => void) {
  const k = p.king!;
  p.king = null;
  S.emit('kingdown', { x: k.x, z: k.z, s: k.s });
  p.crabs!.forEach((c, i) => {
    if (c.at !== 'king') return;
    const q = S.map.freeNear(k.x + Math.sin(i * 0.8) * 1.4, k.z + Math.cos(i * 0.8) * 1.4, 0.3);
    c.x = q.x;
    c.z = q.z;
    c.y = 0;
    then(c);
  });
}
/** The king goes for whoever is nearest the cursor, and otherwise keeps her company. */
function stepKing(S: Sim, p: Player, I: Input, dt: number) {
  const k = p.king!,
    M = S.map;
  k.t += dt;
  k.blow = Math.max(0, k.blow - dt * p.s.as);
  if (k.t < KING_FORM) return;
  if (!k.up) {
    k.up = 1;
    S.blast(k.x, k.z, 3 + k.s, p.s.dmg * KING_HIT * k.n, { by: 3, proc: 1, stun: 0.6, quiet: 1 });
    S.emit('kingup', { x: k.x, z: k.z, s: k.s });
  }
  if (hyp(k.x - p.x, k.z - p.z) > 22) {
    k.x = p.x;
    k.z = p.z;
  }
  let t: Enemy | null = null,
    bd = 1e9;
  for (const e of S.enemies) {
    if (!live(e) || hyp(e.x - p.x, e.z - p.z) > 14) continue;
    const d = hyp(e.x - I.ax, e.z - I.az) + hyp(e.x - k.x, e.z - k.z) * 0.4 - e.r;
    if (d < bd) {
      bd = d;
      t = e;
    }
  }
  if (k.t > KING_T + KING_FORM) {
    // out of time: they spill onto whoever it was fighting
    const e = t && hyp(t.x - k.x, t.z - k.z) < t.r + 4 ? t : null;
    return scatter(S, p, c => (e ? latch(S, c, e) : drop(S, c)));
  }
  if (k.hit > 0 && (k.hit -= dt) <= 0) {
    // the claws come down
    const x = k.x + Math.sin(k.rot) * (1 + k.s * 0.6),
      z = k.z + Math.cos(k.rot) * (1 + k.s * 0.6);
    S.blast(x, z, 1.9 + k.s * 0.6, p.s.dmg * KING_HIT * k.n, { by: 3, proc: 0.8, stun: 0.25, quiet: 1 });
    S.emit('crash', { x, z, r: 1.6 + k.s * 0.4 });
  }
  const g: Pt = t || { x: p.x + Math.sin(p.aim + 1.9) * 2.6, z: p.z + Math.cos(p.aim + 1.9) * 2.6 },
    dx = g.x - k.x,
    dz = g.z - k.z,
    d = hyp(dx, dz) || 1,
    near = t ? t.r + 1.2 + k.s * 0.6 : 0.6;
  if (t || d > near) k.rot += Math.atan2(Math.sin(Math.atan2(dx, dz) - k.rot), Math.cos(Math.atan2(dx, dz) - k.rot)) * Math.min(1, 12 * dt);
  if (t && d < near + 0.3 && k.blow <= 0) {
    k.blow = KING_BLOW;
    k.hit = 0.2;
  }
  if (d > near && !(k.hit > 0)) {
    const v = Math.min(9, (d - near) * 8),
      D: Pt = { x: dx / d, z: dz / d };
    if (!t && d > 3 && !M.los(k.x, k.z, g.x, g.z)) M.flowDir(S.flowTo(p), k.x, k.z, D);
    k.x += D.x * v * dt;
    k.z += D.z * v * dt;
    k.walk += v * dt * 1.4;
    M.collide(k, 0.6);
    if (M.blocked(k.x, k.z)) {
      const q = M.freeNear(k.x, k.z, 0.6);
      k.x = q.x;
      k.z = q.z;
    }
  }
}

export function stepBrood(S: Sim, p: Player, I: Input, dt: number) {
  const s = p.s;
  if (!p.crabs) hatch(S, p, p.x, p.z, LAID);
  for (const c of [...p.crabs!]) stepCrab(S, p, c, dt);
  if (p.king) stepKing(S, p, I, dt);
  p.shot = Math.max(0, p.shot - dt * s.as);
  if (!I.fire || p.shot > 0 || p.dash) return;
  // the small ones first, nearest to molting: they have growing to do, and the molted ones are her armor
  const c = p.crabs!.filter(c => c.at === 'home').sort((a, b) => +!!a.big - +!!b.big || b.fed - a.fed)[0];
  if (c) {
    p.shot = 0.24;
    p.pose[0] = 1;
    const a = p.aim + S.R.range(-0.03, 0.03);
    c.at = 'fly';
    c.t = 0;
    c.rot = a;
    c.vx = Math.sin(a) * FLING_V;
    c.vz = Math.cos(a) * FLING_V;
    S.emit('sling', { x: p.x, z: p.z, a });
    return;
  }
  p.shot = 0.42;
  p.pose[1] = 1;
  const seen = new Set<Enemy>();
  for (const e of [...S.enemies]) {
    const d = hyp(e.x - p.x, e.z - p.z),
      a = Math.atan2(e.x - p.x, e.z - p.z),
      off = Math.abs(Math.atan2(Math.sin(a - p.aim), Math.cos(a - p.aim)));
    if (!live(e) || seen.has(root(e)) || d > CLAW_LONG + e.r) continue;
    if (d > e.r + 0.8 && off > CLAW_ARC / 2 + Math.atan2(e.r, d)) continue;
    seen.add(root(e));
    S.hit(e, s.dmg * CLAW, { by: 0, proc: 0.8, dir: a, kb: 7 });
  }
  S.emit('claw', { x: p.x, z: p.z, a: p.aim, n: seen.size });
}

/** Come home. The king, if there is one, comes apart for it, every crab in it full. */
export function callHome(S: Sim, p: Player) {
  const C = p.crabs || [];
  if (p.king && p.king.t < KING_FORM) return false;
  if (!p.king && !C.some(c => c.at === 'on' || c.at === 'down' || c.at === 'fly')) {
    S.emit('poor');
    return false;
  }
  S.emit('callhome', { x: p.x, z: p.z });
  if (p.king) scatter(S, p, c => rip(S, p, c));
  for (const c of [...C]) if (c.at === 'on' || c.at === 'down' || c.at === 'fly' || c.at === 'walk') rip(S, p, c);
}

/** The ones on her carry her off the way she is walking. The more there are, the farther. */
export function scuttle(S: Sim, p: Player, I: Input) {
  const n = aboard(p),
    l = hyp(I.mx, I.mz),
    x = l > 0.1 ? I.mx / l : Math.sin(p.aim),
    z = l > 0.1 ? I.mz / l : Math.cos(p.aim),
    t = 0.2 + 0.04 * Math.min(6, n),
    met = new Set<Enemy>();
  p.inv = Math.max(p.inv, t + 0.08);
  p.dash = {
    t,
    x,
    z,
    s: 20,
    tick() {
      if (!n) return;
      for (const e of [...S.enemies]) {
        const r = root(e);
        if (!live(e) || r.dead || met.has(r) || hyp(e.x - p.x, e.z - p.z) > e.r + 1.2) continue;
        met.add(r);
        S.hit(e, p.s.dmg * (0.6 + 0.3 * n), { by: 2, proc: 0.5, dir: Math.atan2(e.x - p.x, e.z - p.z), kb: 9, stun: r.def.heavy ? 0 : 0.6 });
      }
    },
  };
  S.emit('dash', { x: p.x, z: p.z, kind: 'scuttle' });
}

/** Every crab, wherever it is, climbs into one. */
export function crown(S: Sim, p: Player, at: Pt) {
  const C = p.crabs || [];
  if (C.length < 3 || p.king) {
    S.emit('poor');
    return false;
  }
  const n = C.reduce((k, c) => k + grown(c), 0),
    q = S.map.blocked(at.x, at.z) ? S.map.freeNear(at.x, at.z, 0.6) : at;
  // 0 for three young ones, 1 for a full clutch of grown ones
  const s = Math.min(1, (n - 3) / (BROOD_MAX * GROWN - 3));
  p.king = { x: q.x, z: q.z, t: 0, n, s, rot: p.aim, walk: 0, blow: 0.3, hit: 0, up: 0 };
  for (const c of C) {
    c.at = 'king';
    c.e = null;
    c.t = c.y = 0;
    // it has eaten all it needs, by the time it comes out
    c.meal = FULL;
  }
  S.emit('crown', { x: q.x, z: q.z });
}
