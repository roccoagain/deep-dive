import { expect, test } from 'bun:test';
import { Sim } from '../src/sim';

test('crewmates get a nature of their own, different every dive', () => {
  const nature = (seed: number) => new Sim({ cls: 'riveter', seed, crew: ['anchor', 'anchor', 'mako'] }).team.slice(1).map(q => q.brain!.tr);
  const all = Array.from({ length: 40 }, (_, i) => nature(i + 1)).flat();
  expect(new Set(all.map(t => t.join())).size).toBe(120);
  for (const k of [0, 1, 2]) {
    const L = all.map(t => t[k]!);
    expect(Math.min(...L)).toBeLessThan(0.15);
    expect(Math.max(...L)).toBeGreaterThan(0.85);
    expect(Math.max(...L)).toBeLessThanOrEqual(1);
  }
  // the same dive again is the same crew
  expect(nature(7)).toEqual(nature(7));
});
