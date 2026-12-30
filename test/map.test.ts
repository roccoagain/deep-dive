import { expect, test } from 'bun:test';
import { GameMap, H, N, SHAPES } from '../src/map';
import type { BiomeId } from '../src/types';

const BIOMES = Object.keys(SHAPES) as BiomeId[],
  SEEDS = Array.from({ length: 12 }, (_, i) => i * 7919 + 5);

/** Pairs of open cells that touch, even at a corner, with no way between them for something two cells wide. */
function gaps(M: GameMap) {
  const open = (i: number, j: number) => i >= 0 && j >= 0 && i < N && j < N && !M.solid[j * N + i],
    // Everywhere a two by two square fits, by its top left cell
    fits = (i: number, j: number) => open(i, j) && open(i + 1, j) && open(i, j + 1) && open(i + 1, j + 1),
    over = (i: number, j: number) =>
      [
        [i - 1, j - 1],
        [i, j - 1],
        [i - 1, j],
        [i, j],
      ].filter(([a, b]) => fits(a, b));
  let n = 0;
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      if (!open(i, j)) continue;
      if (!over(i, j).length) n++;
      for (const [a, b] of [
        [1, 0],
        [0, 1],
        [1, 1],
        [-1, 1],
      ]) {
        if (!open(i + a, j + b)) continue;
        // most often one square covers both
        if (over(i, j).some(([x, y]) => i + a - x >= 0 && i + a - x < 2 && j + b - y >= 0 && j + b - y < 2)) continue;
        // slide the square from one cell to the other without leaving their neighborhood
        const todo = over(i, j),
          seen = new Set(todo.map(String)),
          goal = new Set(over(i + a, j + b).map(String));
        for (const [x, y] of todo)
          for (const [p, q] of [
            [x + 1, y],
            [x - 1, y],
            [x, y + 1],
            [x, y - 1],
          ])
            if (Math.abs(p - i) < 4 && Math.abs(q - j) < 4 && fits(p, q) && !seen.has(`${p},${q}`)) {
              seen.add(`${p},${q}`);
              todo.push([p, q]);
            }
        if (![...goal].some(g => seen.has(g))) n++;
      }
    }
  return n;
}

test('every opening is wide enough to swim through', () => {
  for (const b of BIOMES)
    for (const s of SEEDS) {
      const M = new GameMap(s, b);
      expect(gaps(M)).toBe(0);
      M.openDoor();
      expect(gaps(M)).toBe(0);
    }
  for (const lair of [false, true]) expect(gaps(new GameMap(5, 'hadal', true, lair))).toBe(0);
});

test('a current carries a diver through, to somewhere with a way on', () => {
  let n = 0;
  for (const b of BIOMES)
    for (const s of SEEDS) {
      const M = new GameMap(s, b);
      for (const c of M.currents) {
        n++;
        for (const way of [1, -1]) {
          const [from, to] = way > 0 ? [c.a, c.b] : [c.b, c.a],
            o = { x: from.x + c.X * way, z: from.z + c.Z * way };
          for (let i = 0; i < c.l * 8; i++) {
            o.x += c.X * way * 0.2;
            o.z += c.Z * way * 0.2;
            M.collide(o, 0.48);
          }
          expect(((to.x - o.x) * c.X + (to.z - o.z) * c.Z) * way).toBeLessThan(2.1);
        }
        // with the tunnel shut there is still plenty to reach from either end
        const was = M.solid.slice(),
          mx = (c.a.x + c.b.x) / 2 + H,
          mz = (c.a.z + c.b.z) / 2 + H;
        for (let k = 0; k < N * N; k++) {
          const x = (k % N) + 0.5 - mx,
            z = Math.floor(k / N) + 0.5 - mz;
          if (Math.abs(x * c.X + z * c.Z) < 1.5 && Math.abs(x * c.Z - z * c.X) < c.w + 2) M.solid[k] = 1;
        }
        for (const e of [c.a, c.b]) {
          const q = M.freeNear(e.x, e.z, 0.3);
          expect(M.flow(q.x, q.z).filter(v => v >= 0).length).toBeGreaterThan(800);
        }
        M.solid = was;
      }
    }
  expect(n).toBeGreaterThan(100);
});
