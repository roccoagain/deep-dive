import { expect, test } from 'bun:test';
import { DIFFS } from '../src/data';
import { Sim } from '../src/sim';

/** The same enemy at the same pressure, met on a given stage. */
const meet = (diff: (typeof DIFFS)[number]['id'], stage: number) => {
  const S = new Sim({ cls: 'anchor', seed: 4, diff });
  S.stage = stage;
  // hold the pressure still, so that only the stage counts
  Object.defineProperty(S, 'C', { value: 1 });
  return S.spawn('skitter', 0, 0);
};

test('enemies get tougher every stage, on every difficulty', () => {
  for (const { id, tough } of DIFFS) {
    expect(tough).toHaveLength(5);
    for (let i = 1; i < 5; i++) {
      expect(meet(id, i).maxHp).toBeGreaterThan(meet(id, i - 1).maxHp);
      expect(meet(id, i).dmg).toBeGreaterThan(meet(id, i - 1).dmg);
    }
    expect(meet(id, 9).maxHp).toBe(meet(id, 4).maxHp);
  }
});
