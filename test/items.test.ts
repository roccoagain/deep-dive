import { expect, test } from 'bun:test';
import { ITEMS, ITEM_IDS, byTier } from '../src/data';
import { gearCd, useGear } from '../src/gear';
import { Sim } from '../src/sim';
import type { ClassId, EnemyId, Input, ItemId, Thing } from '../src/types';

const idle = (): Input => ({ mx: 0, mz: 0, ax: 0, az: 0 });
const quiet = (items: ItemId[] = [], cls: ClassId = 'anchor') => {
  const S = new Sim({ cls, seed: 5, diff: 'open' });
  S.enemies.length = 0;
  S.dirs.length = 0;
  S.hordeT = 1e9;
  S.R = Object.assign(() => 0.999, S.R); // no luck
  for (const i of items) S.addItem(i);
  return S;
};
const foe = (S: Sim, type: EnemyId = 'skitter', dx = 3) => {
  const e = S.spawn(type, S.me.x + dx, S.me.z, { quiet: 1 })!;
  e.spawnT = 0;
  e.awake = true;
  e.hp = e.maxHp = 1e6;
  return e;
};
const run = (S: Sim, secs: number, I = idle()) => {
  for (let i = 0; i < secs * 60; i++) S.step(1 / 60, I);
};
const locker = (S: Sim, item: ItemId, cost = 0): Thing => {
  const t: Thing = { id: 999, kind: 'locker', x: S.me.x, z: S.me.z, r: 0.7, rot: 0, used: false, seen: true, item, cost };
  S.things.push(t);
  return t;
};

test('a decoy bubble takes the hits meant for you, then pops', () => {
  const alone = quiet(),
    S = quiet(['decoy']);
  for (const q of [alone, S]) foe(q, 'skitter', 2);
  const e = S.enemies[0]!;
  S.step(1 / 60, { ...idle(), util: true });
  expect(S.decoys.length).toBe(1);
  // walk off; the enemy stays with the bubble
  const at = { x: S.me.x, z: S.me.z };
  S.me.x -= 6;
  alone.step(1 / 60, { ...idle(), util: true });
  alone.me.x -= 6;
  run(S, 2);
  run(alone, 2);
  const off = (q: Sim) => Math.hypot(q.enemies[0]!.x - q.me.x, q.enemies[0]!.z - q.me.z);
  expect(Math.hypot(e.x - at.x, e.z - at.z)).toBeLessThan(off(S));
  expect(off(alone)).toBeLessThan(off(S));
  expect(S.me.hp).toBe(S.me.maxHp);
  const h = e.hp;
  run(S, 0.7);
  expect(S.decoys.length).toBe(0);
  expect(e.hp).toBeLessThan(h);
  expect(S.p).toBe(S.me);
});
test('bosses see through a bubble, and there is one every 5 s', () => {
  const S = quiet(['decoy'], 'riveter');
  S.step(1 / 60, { ...idle(), util: true });
  run(S, 1);
  S.step(1 / 60, { ...idle(), util: true });
  expect(S.decoys.length).toBe(1);
  expect(S.me.bubbleT).toBeGreaterThan(3);
});
test('ink comes when health runs low, once in 30 s, and does not leave the stage with you', () => {
  const S = quiet(['ink']);
  S.me.hp = S.me.maxHp * 0.5;
  S.hurt(1);
  expect(S.decoys.length).toBe(0);
  S.me.inv = 0;
  S.me.hp = S.me.maxHp * 0.3;
  S.hurt(1);
  expect(S.decoys.map(d => d.kind)).toEqual(['ink']);
  run(S, 3.1);
  expect(S.decoys.length).toBe(0);
  S.me.inv = 0;
  S.me.hp = S.me.maxHp * 0.3;
  S.hurt(1);
  expect(S.decoys.length).toBe(0);
  S.me.inkT = 0;
  S.me.inv = 0;
  S.hurt(1);
  expect(S.decoys.length).toBe(1);
  S.loadStage('kelp', []);
  expect(S.decoys.length).toBe(0);
});
test('the pilot fish bites when the right-click skill is used, for every diver', () => {
  for (const cls of ['riveter', 'anchor', 'plume', 'marlin', 'mako', 'brood', 'flare'] as const) {
    const S = quiet(['pilot'], cls),
      e = foe(S, 'skitter', 4);
    let bitten = 0;
    const hit = S.hit.bind(S);
    S.hit = (f, d, o = {}) => {
      if (o.chain?.pilot) bitten++;
      return hit(f, d, o);
    };
    // Brood has nothing to call home before she has thrown some
    for (let i = 0; i < 180 && !bitten; i++) S.step(1 / 60, { ...idle(), ax: e.x, az: e.z, fire: i < 60, alt: i > 90, altHold: true });
    expect([cls, bitten > 0]).toEqual([cls, true]);
  }
});
test('the depth gauge counts time spent overcharging, and only that', () => {
  const S = quiet(['gauge']),
    was = S.me.s.dmg;
  S.calc();
  expect(S.me.s.dmg).toBe(was);
  S.me.x = S.map.beacon.x;
  S.me.z = S.map.beacon.z + 2;
  S.beacon.state = 'over';
  S.beaconDir = { m: 0, cr: 0, t: 99, lo: 9, hi: 9, w: null };
  S.me.inv = 1e9;
  run(S, 20.2);
  expect(S.me.depth).toBe(1);
  expect(S.me.s.dmg / was).toBeCloseTo(1.05 * (1 + 0.2 * (S.me.level - 1)), 5);
});

test('gear says how long it takes, and nothing else does', () => {
  for (const i of ITEM_IDS) expect(!!ITEMS[i].cd).toBe(ITEMS[i].t === 5);
});
test('every stage but the last has a locker, with gear you do not carry', () => {
  for (let seed = 1; seed < 8; seed++) {
    const S = new Sim({ cls: 'anchor', seed, diff: 'open' });
    S.me.gear = 'tank';
    S.loadStage('kelp', []);
    const L = S.things.filter(t => t.kind === 'locker');
    expect(L.length).toBeLessThanOrEqual(1);
    for (const t of L) expect([ITEMS[t.item!].t, t.item === 'tank']).toEqual([5, false]);
  }
});
test('a locker is paid for once, and swapping does not make gear ready sooner', () => {
  const S = quiet(),
    t = locker(S, 'tank', 20);
  S.open(t, 0);
  expect(S.me.gear).toBe(null);
  S.me.gold = 25;
  S.open(t, 0);
  expect([S.me.gear, S.me.gold, t.used]).toEqual(['tank', 5, true]);
  useGear(S, S.me);
  const left = S.me.gearT,
    u = locker(S, 'frost');
  S.open(u, 0);
  expect([S.me.gear, u.item, u.used]).toEqual(['frost', 'tank', false]);
  S.open(u, 0);
  expect([S.me.gear, S.me.gearT]).toEqual(['tank', left]);
});
test('each piece of gear does what it says', () => {
  const use = (g: ItemId, prep: (S: Sim) => void = () => {}) => {
    const S = quiet();
    S.me.gear = g;
    prep(S);
    S.step(1 / 60, { ...idle(), ax: S.me.x + 3, az: S.me.z, gear: true });
    expect(S.me.gearT).toBeCloseTo(gearCd(S, g), 1);
    return S;
  };
  let S = use('charge', S => foe(S));
  expect(S.enemies[0]!.hp).toBe(1e6);
  run(S, 1);
  expect(S.enemies[0]!.hp).toBeLessThanOrEqual(1e6 - S.me.s.dmg * 10);
  S = use('tank', S => (S.me.hp = 10));
  expect(S.me.hp).toBeGreaterThan(10 + S.me.maxHp * 0.39);
  S = use('frost', S => foe(S));
  expect(S.enemies[0]!.frozen).toBeGreaterThan(2);
  S = use('swell', S => {
    const e = foe(S);
    S.enemyShot(e, 0, 5, 1, 'spit');
  });
  expect(S.shots.filter(s => s.team === 'e').length).toBe(0);
  expect(S.enemies[0]!.hp).toBeLessThan(1e6);
  S = use('hush', S => {
    S.things.forEach(t => (t.seen = false));
    const e = foe(S, 'skitter', 20);
    e.awake = false;
  });
  expect(S.things.some(t => t.seen)).toBe(true);
  expect(S.swarm).toBe(null);
  expect(S.enemies[0]!.awake).toBe(false);
});
test('nothing but a locker gives gear', () => {
  const S = quiet();
  for (let i = 0; i < 300; i++) expect(ITEMS[S.rollItem([1, 1, 1])].t).toBeLessThan(3);
  expect(byTier(5).length).toBe(5);
});
