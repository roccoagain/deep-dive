import { expect, test } from 'bun:test';
import { Sim } from '../src/sim';
import type { DiffId, Input } from '../src/types';

/** Calls a horde and counts what climbs out. */
const horde = (diff: DiffId, minutes: number) => {
  const S = new Sim({ cls: 'anchor', seed: 4, diff }),
    I: Input = { mx: 0, mz: 0, ax: 0, az: 0 };
  S.enemies.length = 0;
  S.dirs.length = 0;
  S.pressTime = minutes * 60;
  S.callHorde();
  let most = 0;
  for (let i = 0; i < 1500; i++) {
    S.me.hp = S.me.maxHp;
    S.step(1 / 60, I);
    most = Math.max(most, S.count());
  }
  return { S, most };
};

test('hordes grow with the difficulty and the pressure, within the limit', () => {
  const easy = horde('shallows', 5).most,
    mid = horde('open', 5).most,
    hard = horde('crush', 5).most,
    late = horde('crush', 25);
  expect(mid).toBeGreaterThan(easy);
  expect(hard).toBeGreaterThan(mid);
  expect(late.most).toBeGreaterThan(hard);
  expect(late.most).toBeLessThanOrEqual(late.S.most);
});

test('the next horde is timed once this one is out', () => {
  const { S } = horde('open', 5);
  expect(S.horde).toBe(null);
  expect(S.hordeT).toBeGreaterThan(5);
});
