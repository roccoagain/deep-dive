// Salvage left over when you leave a stage turns into XP.
import { expect, test } from 'bun:test';
import { LEFTOVER_XP, PRICES } from '../src/data';
import { Sim } from '../src/sim';
import type { ClassId } from '../src/types';

const leave = (gold: number, o: { biome?: 'kelp' | 'hadal'; crew?: ClassId[] } = {}) => {
  const S = new Sim({ cls: 'mako', seed: 5, diff: 'open', crew: o.crew });
  S.me.gold = gold;
  S.events.length = 0;
  S.takeGate({ dest: 'next', biome: o.biome ?? 'kelp', mods: [] });
  return S;
};

test('leaving a stage empties your purse into XP', () => {
  const S = leave(40);
  expect(S.me.gold).toBe(0);
  expect(S.me.level).toBe(1);
  expect(S.me.xp).toBeCloseTo(40 * LEFTOVER_XP);
  expect(S.events.find(e => e.t === 'cashed')).toMatchObject({ gold: 40, xp: 40 * LEFTOVER_XP });
});

test('enough of it is a level, and the crew gets the same', () => {
  const S = leave(200, { crew: ['anchor', 'plume'] });
  for (const q of S.team) {
    expect(q.gold).toBe(0);
    expect(q.level).toBe(2);
    expect(q.xp).toBeCloseTo(S.me.xp);
  }
});

test('with nothing left there is nothing to say', () => {
  const S = leave(0);
  expect(S.me.xp).toBe(0);
  expect(S.events.some(e => e.t === 'cashed')).toBe(false);
});

test('you keep it on the way to the Hadal Floor, where nothing drops any before the boss', () => {
  const S = leave(500, { biome: 'hadal' });
  expect(S.me.gold).toBe(500);
  expect(S.me.xp).toBe(0);
  // and going on from there empties it like any other stage
  S.takeGate({ dest: 'deeper', biome: 'kelp', mods: [] });
  expect(S.me.gold).toBe(0);
  expect(S.me.level).toBeGreaterThan(1);
});

test('the price of a chest is worth less than half a level as XP', () => {
  const S = leave(0);
  expect(PRICES.chest * LEFTOVER_XP).toBeLessThan(S.xpNeed(1) / 2);
});
