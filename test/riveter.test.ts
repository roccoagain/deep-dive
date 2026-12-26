import { expect, test } from 'bun:test';
import { Sim } from '../src/sim';
import type { Input } from '../src/types';

const dt = 1 / 60;
/** An empty stage, with one tough enemy close by to shoot at. */
const range = () => {
  const S = new Sim({ cls: 'riveter', seed: 3 }),
    p = S.p;
  S.enemies.length = 0;
  S.dirs.length = 0;
  p.s.crit = 0;
  const q = S.map.freeNear(p.x + 4, p.z, 0.6);
  const e = S.spawn('shellback', q.x, q.z, { quiet: 1 })!;
  e.hp = e.maxHp = 1e6;
  e.spawnT = 0;
  const I: Input = { mx: 0, mz: 0, ax: e.x, az: e.z };
  const run = (s: number, f: () => void = () => {}) => {
    for (let i = 0; i < s * 60; i++) {
      e.stun = 1;
      p.hp = p.maxHp;
      I.ax = e.x;
      I.az = e.z;
      f();
      S.step(dt, I);
    }
  };
  return { S, p, e, I, run };
};

test('landing rivets speeds the gun up, and being hit resets it', () => {
  const { S, p, I, run } = range();
  I.fire = true;
  run(3);
  expect(p.steady).toBeGreaterThan(0.3);
  p.inv = 0;
  S.hurt(5, null);
  expect(p.steady).toBe(0);
});

test('two rolls, untouchable, along the way he walks', () => {
  const { S, p, I, run } = range();
  expect(p.ch[2]).toBe(2);
  const x = p.x;
  I.mx = -1;
  I.util = true;
  S.step(dt, I);
  expect(p.ch[2]).toBe(1);
  expect(p.dash!.x).toBe(-1);
  expect(S.hurt(5, null)).toBe(false);
  expect(p.hot).toBe(8);
  run(0.3);
  expect(p.x).toBeLessThan(x);
  I.util = true;
  S.step(dt, I);
  expect(p.ch[2]).toBe(0);
});

test('a kill during Overclock gives back a roll', () => {
  const { S, p, e, I } = range();
  I.spec = true;
  S.step(dt, I);
  expect(p.over).toBeGreaterThan(4);
  p.ch[2] = 0;
  S.hit(e, 1e9);
  expect(p.ch[2]).toBe(1);
});
