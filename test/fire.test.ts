import { expect, test } from 'bun:test';
import { ignite, throwFlare } from '../src/fire';
import { Sim } from '../src/sim';
import type { ClassId, Enemy, Input } from '../src/types';

const dt = 1 / 60;
/** An empty stage in the open, with tough enemies that stay where they are put: offsets from a spot near the diver. */
const pit = (spots: [x: number, z: number][], crew: ClassId[] = []) => {
  const S = new Sim({ cls: 'flare', seed: 3, crew }),
    p = S.me;
  S.enemies.length = 0;
  S.dirs.length = 0;
  S.map.solid.fill(0);
  S.gas.rewall();
  for (const q of S.team) q.s.crit = 0;
  const L = spots.map(([x, z]) => {
    const e = S.spawn('skitter', p.x + 5 + x, p.z + z, { quiet: 1 })!;
    e.hp = e.maxHp = 1e6;
    e.spawnT = 0;
    return e;
  });
  const at = L.map(e => [e.x, e.z] as const);
  const I: Input = { mx: 0, mz: 0, ax: p.x + 5, az: p.z };
  const run = (s: number, f: () => void = () => {}) => {
    for (let i = 0; i < Math.round(s * 60); i++) {
      L.forEach((e, k) => {
        e.stun = 1;
        [e.x, e.z] = at[k]!;
      });
      for (const q of S.team) q.hp = q.maxHp;
      f();
      S.step(dt, I);
    }
  };
  return { S, p, L, I, run };
};
const lost = (e: Enemy) => e.maxHp - e.hp;

test('fire crosses a crowd from one enemy, and not a gap', () => {
  const { S, p, L, run } = pit([[0, 0], [2, 0], [4, 0], [12, 0]]);
  ignite(S, L[0]!, p);
  run(0.5);
  expect(L[1]!.burn).toBe(0);
  run(2.5);
  expect(L[1]!.burn).toBeGreaterThan(0);
  expect(L[2]!.burn).toBeGreaterThan(0);
  expect(lost(L[3]!)).toBe(0);
});

test('alone it goes out in 3 s, and the ashes do not catch again at once', () => {
  const { S, p, L, run } = pit([[0, 0], [2, 0]]);
  L[1]!.ash = 99;
  ignite(S, L[0]!, p);
  run(2.7);
  expect(L[0]!.burn).toBeGreaterThan(0);
  run(0.5);
  expect(L[0]!.burn).toBe(0);
  L[1]!.ash = 0;
  ignite(S, L[1]!, p);
  run(2);
  expect(L[0]!.burn).toBe(0);
});

test('a crowd burns hotter and keeps itself alight', () => {
  const one = pit([[0, 0]]),
    many = pit([[0, 0], [1.5, 0], [0, 1.5], [-1.5, 0]]);
  for (const { S, p, L, run } of [one, many]) {
    for (const e of L) ignite(S, e, p);
    run(2);
  }
  expect(lost(many.L[0]!) / lost(one.L[0]!)).toBeCloseTo(1.9, 1);
  many.run(6);
  expect(many.L.every(e => e.burn > 0)).toBe(true);
});

test('a burning enemy throws sparks as it dies', () => {
  const { S, p, L } = pit([[0, 0], [2, 0]]);
  ignite(S, L[0]!, p);
  L[1]!.heat = 0.6;
  S.hit(L[0]!, 1e9);
  expect(L[1]!.burn).toBeGreaterThan(0);
});

test('the torch lights what it touches', () => {
  const { L, I, run } = pit([[-2, 0], [-2, 6]]);
  I.fire = true;
  run(0.3);
  expect(L[0]!.burn).toBeGreaterThan(0);
  expect(L[1]!.burn).toBe(0);
});

test('a flare keeps a lone enemy burning', () => {
  const { S, p, L, run } = pit([[0, 0]]);
  throwFlare(S, p, L[0]!);
  run(5.5);
  expect(L[0]!.burn).toBeGreaterThan(0);
  run(4);
  expect(L[0]!.burn).toBe(0);
  expect(S.fire.flares.length).toBe(0);
});

test('Carry takes the fire along, and does nothing without one', () => {
  for (const alight of [true, false]) {
    const { S, p, L, I, run } = pit([[-3, 0], [1.5, 0]]);
    if (alight) ignite(S, L[0]!, p);
    I.ax = p.x + 7.5;
    I.util = true;
    run(0.3);
    expect(L[1]!.burn > 0).toBe(alight);
  }
});

test("Plume's gas and the fire ignore each other", () => {
  /** Three enemies in thick gas, alight, or both. Gas is topped up by hand so every run gets the same. */
  const go = (gas: boolean, fire: boolean) => {
    const { S, p, L, run } = pit([[0, 0], [2, 0], [4, 0]], ['plume']);
    S.team[1]!.dead = true; // there to own the gas, not to fight
    const by = { gas: 0, burn: 0 },
      hit = S.hit.bind(S);
    S.hit = (e, d, o = {}) => {
      const v = hit(e, d, o);
      if (o.kind === 'gas' || o.kind === 'burn') by[o.kind] += v;
      return v;
    };
    let caught = 0;
    if (fire) ignite(S, L[0]!, p);
    run(4, () => {
      if (gas) for (const e of L) S.gas.add(0, e.x, e.z, 1.5, 0.1);
      if (!caught && L[2]!.burn > 0) caught = S.time;
    });
    return { ...by, caught, toxin: L.map(e => e.toxin), total: S.gas.total };
  };
  const both = go(true, true),
    gas = go(true, false),
    fire = go(false, true);
  expect(both.toxin[0]).toBeGreaterThan(5);
  expect(fire.burn).toBeGreaterThan(0);
  expect(both.burn).toBeCloseTo(fire.burn, 6);
  expect(both.caught).toBe(fire.caught);
  expect(both.gas).toBeCloseTo(gas.gas, 6);
  expect(both.toxin).toEqual(gas.toxin);
  expect(both.total).toBe(gas.total);
});
