import { expect, test } from 'bun:test';
import { BIOMES, ENEMIES } from '../src/data';
import { BEAM, DROP, FALL, FUSE, HUM, SWELL, SWELL_WARN, sheltered } from '../src/perils';
import { Sim, ZONE_R } from '../src/sim';
import type { BiomeId, EnemyId, Input } from '../src/types';

const HOME = { shelf: 'snapper', kelp: 'dragon', ruins: 'watcher', wreck: 'helmsman', glass: 'geodeback', whale: 'hagfish' } as const satisfies Partial<Record<BiomeId, EnemyId>>;
const PLACES = Object.keys(HOME) as (keyof typeof HOME)[];
const idle = (): Input => ({ mx: 0, mz: 0, ax: 0, az: 0 });
/** A place with nobody in it, and nobody on the way. */
const quiet = (biome: BiomeId, seed = 5) => {
  const S = new Sim({ cls: 'anchor', seed, diff: 'open', crew: [] });
  S.stage = 2;
  S.pressTime = 400;
  S.loadStage(biome, []);
  S.enemies.length = S.dirs.length = 0;
  S.hordeT = S.quakeT = 1e9;
  S.peril!.wait = 1e9;
  S.me.inv = 0;
  return S;
};
const put = (S: Sim, x: number, z: number) => {
  S.me.x = S.me.fx = x;
  S.me.z = S.me.fz = z;
};
const run = (S: Sim, secs: number, each = () => {}, I = idle()) => {
  for (let i = 0; i < secs * 60; i++) {
    each();
    S.step(1 / 60, I);
  }
};

test('every place has someone who lives only there, and says what is dangerous', () => {
  for (const b of PLACES) {
    expect(ENEMIES[HOME[b]].home).toBe(b);
    expect(BIOMES[b].danger).toBeTruthy();
    const S = new Sim({ cls: 'anchor', seed: 5, diff: 'open', crew: [] });
    S.stage = 2;
    S.pressTime = 400;
    S.loadStage(b, []);
    expect(S.enemies.some(e => e.type === HOME[b])).toBe(true);
    const met = new Set(Array.from({ length: 400 }, () => S.pickCard(200)?.id));
    for (const o of PLACES) expect(met.has(HOME[o])).toBe(o === b);
  }
});

test('nothing dangerous lies on the way in, the beacon or a chest', () => {
  for (const b of ['kelp', 'ruins', 'wreck', 'glass'] as const)
    for (let seed = 1; seed <= 6; seed++) {
      const S = quiet(b, seed),
        M = S.map;
      expect(S.peril!.spots.length).toBeGreaterThan(4);
      for (const s of S.peril!.spots) {
        expect(M.blocked(s.x, s.z)).toBe(false);
        expect(Math.hypot(s.x - M.spawn.x, s.z - M.spawn.z)).toBeGreaterThanOrEqual(9);
        expect(Math.hypot(s.x - M.beacon.x, s.z - M.beacon.z)).toBeGreaterThanOrEqual(6);
        for (const t of S.things) expect(Math.hypot(t.x - s.x, t.z - s.z)).toBeGreaterThanOrEqual(2);
      }
    }
});

test('a swell sweeps you along, but not behind a rock, and not while you hold the ring', () => {
  const S = quiet('shelf'),
    x = S.me.x,
    z = S.me.z;
  S.peril!.wait = 0;
  run(S, SWELL_WARN - 0.1);
  expect(Math.hypot(S.me.x - x, S.me.z - z)).toBeLessThan(0.1);
  const a = S.peril!.a;
  // find somewhere in the lee, and stay there
  const M = S.map,
    safe = Array.from({ length: 2000 }, () => M.randFloor(S.R, 0.8)).find(q => sheltered(S, q, a) && sheltered(S, { x: q.x + Math.sin(a) * 0.3, z: q.z + Math.cos(a) * 0.3 }, a))!;
  const open = Array.from({ length: 2000 }, () => M.randFloor(S.R, 2)).find(q => M.los(q.x - Math.sin(a) * 4, q.z - Math.cos(a) * 4, q.x + Math.sin(a) * 14, q.z + Math.cos(a) * 14))!;
  const e = S.spawn('spitter', open.x, open.z, { spawnT: 0 });
  e.stun = 9;
  put(S, safe.x, safe.z);
  run(S, SWELL);
  expect(Math.hypot(S.me.x - safe.x, S.me.z - safe.z)).toBeLessThan(0.1);
  expect(Math.hypot(e.x - open.x, e.z - open.z)).toBeGreaterThan(6);
  S.beacon.state = 'charging';
  S.peril!.t = -1;
  S.peril!.wait = 0;
  S.step(1 / 60, idle());
  expect(S.peril!.t).toBe(-1);
});

test('weed slows you down, a dash goes through it', () => {
  const S = quiet('kelp'),
    s = S.peril!.spots[0]!;
  put(S, s.x, s.z);
  S.step(1 / 60, idle());
  expect(S.me.slow).toBeGreaterThan(0);
  S.me.slow = 0;
  S.me.dash = { x: 0, z: 0, s: 0, t: 1 } as never;
  S.step(1 / 60, idle());
  expect(S.me.slow).toBe(0);
  const e = S.spawn('spitter', s.x, s.z, { spawnT: 0 }),
    d = S.spawn('dragon', s.x + 0.5, s.z, { spawnT: 0 });
  S.step(1 / 60, idle());
  expect(e.snag).toBeGreaterThan(0);
  expect(d.snag).toBe(0);
});

test('a column falls once, on whoever is still under it', () => {
  const S = quiet('ruins'),
    s = S.peril!.spots[0]!,
    X = s.x + Math.sin(s.a) * 2,
    Z = s.z + Math.cos(s.a) * 2;
  const e = S.spawn('skitter', s.x + Math.sin(s.a) * 5, s.z + Math.cos(s.a) * 5, { spawnT: 0 });
  e.stun = 9;
  const stay = () => put(S, X, Z);
  run(S, FALL - 0.1, stay);
  expect(s.on).toBe(1);
  expect(S.me.hp).toBe(S.me.maxHp);
  run(S, 0.3, stay);
  expect(s.on).toBe(3);
  expect(S.me.hp).toBeLessThan(S.me.maxHp);
  expect(e.hp).toBeLessThan(e.maxHp * 0.6);
  const hp = (S.me.hp = S.me.maxHp);
  run(S, 3, stay);
  expect(S.me.hp).toBe(hp);
});

test('a shot sets off a mine, and a mine the one next to it', () => {
  const S = quiet('wreck'),
    [a, b] = S.peril!.spots as [never, never] as { x: number; z: number; r: number; on: number }[];
  b!.x = a!.x + 4;
  b!.z = a!.z;
  const e = S.spawn('skitter', a!.x, a!.z + 1, { spawnT: 0 });
  e.stun = 9;
  S.blast(a!.x, a!.z - 1, 1, 0);
  expect(a!.on).toBe(1);
  expect(b!.on).toBe(0);
  run(S, FUSE + 0.1);
  expect(a!.on).toBe(3);
  expect(e.hp).toBeLessThan(e.maxHp * 0.6);
  expect(b!.on).toBe(1);
  run(S, 0.5);
  expect(b!.on).toBe(3);
});

test('a crystal rings, burns for a while, and keeps out of the ring you hold', () => {
  const S = quiet('glass'),
    s = S.peril!.spots[0]!,
    X = s.x + (Math.sin(s.a) * s.len) / 2,
    Z = s.z + (Math.cos(s.a) * s.len) / 2,
    stay = () => put(S, X, Z);
  stay();
  S.peril!.wait = 0;
  run(S, HUM - 0.1, stay);
  expect(s.on).toBe(1);
  expect(S.me.hp).toBe(S.me.maxHp);
  run(S, 1, stay);
  expect(S.me.hp).toBeLessThan(S.me.maxHp);
  run(S, BEAM, () => (S.me.hp = S.me.maxHp));
  expect(s.on).toBe(0);
  for (let seed = 1; seed <= 6; seed++) {
    const S = quiet('glass', seed),
      B = S.map.beacon;
    S.beacon.state = 'charging';
    put(S, B.x, B.z);
    S.peril!.wait = 0;
    S.step(1 / 60, idle());
    for (const s of S.peril!.spots) if (s.on) expect(Math.hypot(s.x - B.x, s.z - B.z)).toBeGreaterThanOrEqual(ZONE_R);
  }
});

test('flesh falls, then heals you and your enemies', () => {
  const S = quiet('whale');
  S.peril!.wait = 0;
  S.step(1 / 60, idle());
  const s = S.peril!.spots[0]!;
  expect(s.on).toBe(1);
  put(S, s.x + 6, s.z);
  run(S, DROP, () => put(S, s.x + 6, s.z));
  expect(s.on).toBe(2);
  expect(S.me.hp).toBe(S.me.maxHp);
  S.me.hp = S.me.maxHp / 2;
  const e = S.spawn('spitter', s.x, s.z, { spawnT: 0 });
  e.stun = 9;
  e.hp /= 2;
  const was = [S.me.hp, e.hp];
  run(S, 2, () => {
    put(S, s.x, s.z + 1);
    S.me.noheal = 0;
  });
  expect(e.hp).toBeGreaterThan(was[1]! * 1.1);
  expect(S.me.hp).toBeGreaterThan(was[0]! * 1.05);
});

const meet = (b: keyof typeof HOME, far: number) => {
  const S = quiet(b);
  S.peril!.spots.length = 0;
  const q = S.map.freeNear(S.me.x + far, S.me.z, 1),
    e = S.spawn(HOME[b], q.x, q.z, { spawnT: 0 });
  return { S, e };
};
test('a Watcher comes only while nobody looks', () => {
  const { S, e } = meet('ruins', 6),
    x = e.x;
  const look = idle(),
    away = idle();
  look.ax = e.x;
  look.az = e.z;
  away.ax = S.me.x - 50;
  away.az = S.me.z;
  run(S, 1, () => {}, look);
  expect(e.x).toBe(x);
  const full = e.hp;
  S.hit(e, 10, { proc: 0, nocrit: 1 });
  const stone = full - e.hp;
  run(S, 0.5, () => {}, away);
  expect(Math.abs(e.x - x)).toBeGreaterThan(1);
  const hp = e.hp;
  S.hit(e, 10, { proc: 0, nocrit: 1 });
  expect(hp - e.hp).toBeGreaterThan(stone * 1.5);
});

test('a Hagfish holds on until you dash', () => {
  const { S, e } = meet('whale', 3);
  let n = 0;
  while (e.state !== 'grip' && n++ < 1200) S.step(1 / 60, idle());
  expect(e.grip).toBe(S.me);
  const hp = S.me.hp;
  run(S, 1);
  expect(S.me.hp).toBeLessThan(hp);
  S.onUtil();
  expect(e.grip).toBeUndefined();
  expect(e.stun).toBeGreaterThan(0);
});

test('a Geodeback cracks into two, and those do not crack again', () => {
  const { S, e } = meet('glass', 6);
  S.kill(e);
  const small = S.enemies.filter(o => o.type === 'geodeback' && !o.dead);
  expect(small.length).toBe(2);
  for (const o of small) S.kill(o);
  expect(S.enemies.filter(o => o.type === 'geodeback' && !o.dead).length).toBe(0);
});

test("a Helmsman's wheel bounces, and never ends up in the rock", () => {
  const { S, e } = meet('wreck', 7);
  let hops = 5,
    n = 0;
  while (n++ < 2400) {
    S.me.hp = S.me.maxHp;
    S.me.inv = 1;
    S.step(1 / 60, idle());
    for (const s of S.shots)
      if (s.kind === 'wheel') {
        hops = Math.min(hops, s.bounce!);
        expect(S.map.blocked(s.x, s.z)).toBe(false);
      }
  }
  expect(hops).toBeLessThan(4);
  expect(e.dead).toBe(false);
});

test('a Snapping Shrimp shoves you away', () => {
  const { S, e } = meet('shelf', 4);
  let n = 0;
  while (!S.events.some(v => v.t === 'snap') && n++ < 1200) S.step(1 / 60, idle());
  const d = Math.hypot(S.me.x - e.x, S.me.z - e.z);
  run(S, 0.4);
  expect(Math.hypot(S.me.x - e.x, S.me.z - e.z)).toBeGreaterThan(d + 1);
});

test('weed springs up where a Leafy Dragon aims', () => {
  const { S } = meet('kelp', 8);
  let n = 0;
  while (!S.peril!.spots.length && n++ < 1200) S.step(1 / 60, idle());
  expect(S.peril!.spots[0]!.left).toBeGreaterThan(0);
  const s = S.peril!.spots[0]!;
  run(S, 8, () => (S.me.hp = S.me.maxHp));
  expect(S.peril!.spots).not.toContain(s);
});
