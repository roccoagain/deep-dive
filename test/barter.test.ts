import { expect, test } from 'bun:test';
import { Sim } from '../src/sim';
import type { Thing } from '../src/types';

const crab = () => {
  const S = new Sim({ cls: 'anchor', seed: 5, diff: 'open' }),
    t: Thing = { id: 999, kind: 'swap', x: S.me.x, z: S.me.z, r: 0.8, rot: 0, used: false, seen: true, item: 'coral' };
  S.things.push(t);
  S.events.length = 0;
  return { S, t };
};

test('a barter crab takes the item you choose, and nothing before you do', () => {
  const { S, t } = crab();
  for (const i of ['rust', 'rust', 'bell', 'eel', 'coral'] as const) S.addItem(i);
  expect(S.offers(t)).toEqual(['rust', 'bell']);
  S.open(t, 0);
  expect(S.events.some(e => e.t === 'barter')).toBe(true);
  expect(S.n('rust')).toBe(2);
  expect(S.trade(t, 'bell')).toBe(true);
  expect(S.n('bell')).toBe(0);
  expect(S.n('rust')).toBe(2);
  expect(S.picks.some(q => q.kind === 'item' && q.id === 'coral')).toBe(true);
});

test('it turns down other tiers, what you do not carry, and a fourth trade', () => {
  const { S, t } = crab();
  for (let i = 0; i < 5; i++) S.addItem('rust');
  S.addItem('eel');
  expect(S.trade(t, 'eel')).toBe(false);
  expect(S.trade(t, 'bell')).toBe(false);
  for (let i = 0; i < 3; i++) expect(S.trade(t, 'rust')).toBe(true);
  expect(t.used).toBe(true);
  expect(S.trade(t, 'rust')).toBe(false);
  expect(S.n('rust')).toBe(2);
});

test('with nothing to give it says so', () => {
  const { S, t } = crab();
  S.open(t, 0);
  expect(S.events.map(e => e.t)).toContain('poor');
});
