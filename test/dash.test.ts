// Dashes go the way the diver walks, whichever way they aim.
import { expect, test } from 'bun:test';
import { Sim } from '../src/sim';
import type { ClassId, Input } from '../src/types';

const DASHERS: ClassId[] = ['riveter', 'marlin', 'brood', 'mako', 'flare'];
/** In the middle of an empty stage, walking this way with the cursor 5 to the right. */
const press = (cls: ClassId, mx: number, mz: number) => {
  const S = new Sim({ cls, seed: 3 }),
    p = S.p;
  S.enemies.length = 0;
  S.dirs.length = 0;
  S.map.solid.fill(0);
  S.map.sdf.fill(-9);
  const I: Input = { mx, mz, ax: p.x + 5, az: p.z, util: true },
    x = p.x,
    z = p.z;
  S.step(1 / 60, I);
  const way = { x: p.dash!.x, z: p.dash!.z };
  I.mx = I.mz = 0;
  while (p.dash) S.step(1 / 60, I);
  return { way, went: Math.hypot(p.x - x, p.z - z) };
};

test('a dash goes the way the diver is moving, not aiming', () => {
  for (const cls of DASHERS) {
    const { way } = press(cls, -1, -1);
    expect(way.x).toBeCloseTo(-Math.SQRT1_2);
    expect(way.z).toBeCloseTo(-Math.SQRT1_2);
  }
});

test('standing still, it goes toward the cursor', () => {
  for (const cls of DASHERS) {
    const { way } = press(cls, 0, 0);
    expect(way.x).toBeCloseTo(1);
    expect(way.z).toBeCloseTo(0);
  }
});

test('on the move it is full length, standing still it stops at the cursor', () => {
  for (const [cls, full] of [['marlin', 8.5], ['mako', 7], ['flare', 7.5]] as const) {
    expect(Math.abs(press(cls, -1, 0).went - full)).toBeLessThan(0.9);
    expect(Math.abs(press(cls, 0, 0).went - 5)).toBeLessThan(0.9);
  }
});
