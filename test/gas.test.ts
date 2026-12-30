// The gas has to cope with bosses that let some go while they are outside the map.
import { expect, test } from 'bun:test';
import { Gas } from '../src/gas';
import { H, N } from '../src/map';
import type { GameMap } from '../src/map';
import { Sim } from '../src/sim';

const map = { solid: new Uint8Array(N * N) } as GameMap;

test('gas let go outside the map is lost and does no harm', () => {
  for (const [x, z] of [
    [H + 188, H + 2],
    [H + 20, -22],
    [H + 20, H - 1],
    [-H - 20, H - 1],
    [0, H + 20],
    [0, -H - 20],
    [H + 20, H + 20],
  ] as const) {
    const g = new Gas(map);
    g.add(1, x, z, 1.8, 0.45);
    g.burst(x, z, 5, 7);
    for (let i = 0; i < 5; i++) g.step(1 / 20);
    expect(g.total).toBe(0);
    // and what is let go inside still works
    g.add(1, 0, 0, 2, 0.7);
    g.step(1 / 20);
    expect(g.at(1, 0, 0)).toBeGreaterThan(0.1);
  }
});

/** Lets go of a cloud around a diver, walks them straight out of it, and says how long they were in it and how far it moved. */
function walkOut(ch: 0 | 1) {
  const S = new Sim({ cls: 'riveter', diff: 'open', seed: 1 }),
    p = S.me,
    dt = 1 / 60;
  S.map.solid.fill(0);
  S.map.sdf.fill(-9);
  S.gas.rewall();
  S.things.length = 0;
  p.x = p.z = 0;
  S.gas.add(ch, 0, 0, 2.8, 0.9);
  let time = 0;
  for (let i = 0; i < 60; i++) {
    S.enemies.length = S.shots.length = S.zones.length = 0;
    p.hp = p.maxHp;
    S.step(dt, { mx: 1, mz: 0, ax: 9, az: 0 });
    if (S.gas.at(ch, p.x, p.z) > 0.1) time += dt;
  }
  let sum = 0,
    x = 0;
  for (let i = -20; i < 20; i += 0.5)
    for (let j = -20; j < 20; j += 0.5) {
      const g = S.gas.at(ch, i + 0.25, j + 0.25);
      sum += g;
      x += g * (i + 0.25);
    }
  return { time, moved: x / sum };
}
test('enemy gas does not come along with whoever walks out of it, and your own still does', () => {
  const theirs = walkOut(1),
    yours = walkOut(0);
  expect(theirs.time).toBeGreaterThan(0.2);
  expect(theirs.time).toBeLessThan(0.65);
  expect(theirs.moved).toBeLessThan(0.3);
  expect(yours.moved).toBeGreaterThan(theirs.moved + 0.3);
  expect(yours.time).toBeGreaterThan(theirs.time);
});

test('flasks thrown at one spot do not go on growing the cloud', () => {
  const area = (full?: number) => {
    const { gas, p } = new Sim({ cls: 'plume', seed: 5, diff: 'open', crew: [] } as never);
    for (let i = 0; i < 12 * 60; i++) {
      if (i % 35 === 0) gas.add(0, p.x + 3, p.z - 2.5, 1.85, 0.8, full);
      gas.step(1 / 60);
    }
    return gas.d[0].filter(v => v > 0.06).length / 4;
  };
  expect(area(1)).toBeLessThan(area() * 0.7);
});
