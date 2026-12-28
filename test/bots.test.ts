// The limits that keep test bots near what a person can do.
import { expect, test } from 'bun:test';
import { Human, PLAYER } from '../bots/human';
import type { Enemy, Input } from '../src/types';

const dt = 1 / 60,
  p = { x: 0, z: 0 },
  foe = {} as Enemy;

test('a press reaches the hand once, about a reaction later', () => {
  const late: number[] = [];
  for (let seed = 1; seed <= 60; seed++) {
    const h = new Human(PLAYER, seed),
      I: Input = { mx: 0, mz: 0, ax: 5, az: 0 };
    let n = 0;
    for (let i = 0; i < 300; i++) {
      I.util = i === 120;
      if (h.act(I, p, foe, false, dt).util) {
        n++;
        late.push((i - 120) * dt);
      }
    }
    expect(n).toBe(1);
  }
  expect(Math.min(...late)).toBeGreaterThan(PLAYER.react * 0.6);
  expect(Math.max(...late)).toBeLessThan(PLAYER.react * 1.5);
});

test('aim wanders by about as much as it should, and does not jump', () => {
  const h = new Human(PLAYER, 5),
    I: Input = { mx: 0, mz: 0, ax: 0, az: 8 };
  let sum = 0,
    n = 0,
    was = 0,
    jump = 0;
  for (let i = 0; i < 60 * 600; i++) {
    const o = h.act(I, p, foe, false, dt),
      a = (Math.atan2(o.ax, o.az) * 180) / Math.PI;
    if (i > 60) {
      sum += a * a;
      n++;
      jump = Math.max(jump, Math.abs(a - was));
    }
    was = a;
  }
  expect(Math.sqrt(sum / n)).toBeGreaterThan(PLAYER.off * 0.8);
  expect(Math.sqrt(sum / n)).toBeLessThan(PLAYER.off * 1.2);
  expect(jump).toBeLessThan(PLAYER.off * 2);
});

test('walking about needs no reaction', () => {
  const h = new Human(PLAYER, 1);
  expect(h.act({ mx: 1, mz: 0, ax: 1, az: 0 }, p, null, true, dt).mx).toBe(1);
});
