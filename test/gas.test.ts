// The gas has to cope with bosses that let some go while they are outside the map.
import { expect, test } from 'bun:test';
import { Gas } from '../src/gas';
import { H, N } from '../src/map';
import type { GameMap } from '../src/map';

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
