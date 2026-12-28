import { expect, test } from 'bun:test';
import { FULL } from '../src/brood';
import { aboard } from '../src/kits';
import { Sim } from '../src/sim';
import type { Enemy, Input } from '../src/types';

const dt = 1 / 60;
/** An empty stage in the open, with tough enemies that stay where they are put: offsets from Brood. */
const pit = (spots: [x: number, z: number][]) => {
  const S = new Sim({ cls: 'brood', seed: 3 }),
    p = S.me;
  S.enemies.length = S.dirs.length = 0;
  S.map.solid.fill(0);
  S.gas.rewall();
  p.s.crit = 0;
  const L = spots.map(([x, z]) => {
    const e = S.spawn('skitter', p.x + x, p.z + z, { quiet: 1 })!;
    e.hp = e.maxHp = 1e6;
    e.spawnT = 0;
    return e;
  });
  const at = L.map(e => [e.x, e.z] as const),
    I: Input = { mx: 0, mz: 0, ax: p.x + 5, az: p.z };
  const run = (s: number) => {
    for (let i = 0; i < Math.round(s * 60); i++) {
      L.forEach((e, k) => {
        e.stun = 1;
        [e.x, e.z] = at[k]!;
      });
      p.hp = p.maxHp;
      S.step(dt, I);
    }
  };
  run(0.1);
  return { S, p, L, I, run };
};
const lost = (e: Enemy) => e.maxHp - e.hp;

test('crabs stay on her and never start a fight', () => {
  const { p, L, run } = pit([[1.6, 0]]);
  run(4);
  expect(aboard(p)).toBe(5);
  expect(lost(L[0]!)).toBe(0);
});

test('a thrown crab latches on and feeds, and she is down that much armor', () => {
  const { S, p, L, I, run } = pit([[5, 0]]);
  const hurt = () => {
    p.inv = 0;
    p.hp = p.maxHp * 0.8;
    S.hurt(40, null, { dot: 1 });
    return p.maxHp * 0.8 - p.hp;
  };
  const armored = hurt();
  I.fire = true;
  run(1.2);
  I.fire = false;
  run(0.6);
  expect(aboard(p)).toBe(0);
  expect(p.crabs!.every(c => c.e === L[0])).toBe(true);
  expect(armored).toBeCloseTo(hurt() * 0.7);
});

test('the longer it has fed the harder it rips free, up to full', () => {
  const rip = (wait: number) => {
    const { S, L, I, run } = pit([[5, 0]]);
    I.fire = true;
    run(0.2);
    I.fire = false;
    run(wait);
    const was = lost(L[0]!);
    I.alt = true;
    S.step(dt, I);
    return lost(L[0]!) - was;
  };
  expect(rip(3)).toBeGreaterThan(rip(1) * 1.5);
  expect(rip(FULL * 0.5 + 2.5)).toBeCloseTo(rip(FULL * 0.5 + 1));
});

test('on the way home they run over whoever stands between, once each', () => {
  const { p, L, I, run } = pit([[7, 0]]);
  I.fire = true;
  run(1.2);
  I.fire = false;
  const S2 = pit([[7, 0], [3, 2.4]]);
  S2.I.fire = true;
  S2.run(1.2);
  S2.I.fire = false;
  S2.p.z += 4.8; // the way back now crosses the second one
  S2.I.alt = true;
  S2.run(0.8);
  expect(lost(S2.L[1]!)).toBeCloseTo(5 * 0.8 * S2.p.s.dmg);
  I.alt = true;
  run(0.8);
  expect(aboard(p)).toBe(5);
  expect(lost(L[0]!)).toBeGreaterThan(0);
});

test('scuttle goes farther with more crabs on her, and tramples', () => {
  const go = (crabs: number) => {
    const { S, p, L, I, run } = pit([[2.5, 0]]);
    p.crabs!.length = crabs;
    p.hatchT = 99;
    const x = p.x;
    I.mx = 1;
    I.util = true;
    S.step(dt, I);
    I.mx = 0;
    run(1);
    return [p.x - x, lost(L[0]!)] as const;
  };
  const [far, hit] = go(5),
    [near, none] = go(0);
  expect(far).toBeGreaterThan(near + 2);
  expect(hit).toBeGreaterThan(0);
  expect(none).toBe(0);
});

test('the king takes every crab, fights, and gives every one of them back', () => {
  const { p, L, I, run } = pit([[4, 0]]);
  I.spec = true;
  run(1);
  expect(p.king).not.toBe(null);
  expect(aboard(p)).toBe(0);
  run(3);
  expect(lost(L[0]!)).toBeGreaterThan(p.s.dmg * 6);
  run(8);
  expect(p.king).toBe(null);
  expect(p.crabs!.length).toBe(5);
});

test('calling them home breaks the king up early', () => {
  const { p, I, run } = pit([]);
  I.spec = true;
  run(2);
  I.alt = true;
  run(1);
  expect(p.king).toBe(null);
  expect(aboard(p)).toBe(5);
});

test('a new stage or a knockdown leaves no crab behind', () => {
  const { S, p, I, run } = pit([]);
  I.spec = true;
  run(2);
  S.loadStage('kelp', []);
  expect(p.king).toBe(null);
  expect(aboard(p)).toBe(5);
});
