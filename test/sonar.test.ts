// Sonar finds things, and what lives down there hears it.
import { expect, test } from 'bun:test';
import { EARSHOT, MARK_HURT, SONAR_CD, Sim } from '../src/sim';

const quiet = () => {
  const S = new Sim({ cls: 'anchor', seed: 5 });
  S.enemies.length = 0;
  for (const d of S.dirs) d.m = d.cr = 0;
  return S;
};
const run = (S: Sim, t: number, ping = false) => {
  const I = { mx: 0, mz: 0, ax: 1, az: 1, sonar: ping };
  for (let i = 0; i < t * 60; i++) {
    S.me.hp = S.me.maxHp;
    S.step(1 / 60, I);
  }
};

test('wakes and marks what is in earshot, and nothing else', () => {
  const S = quiet(),
    at = (d: number) => {
      const q = S.map.floor.find(k => {
        const x = (k % S.map.N) - S.map.N / 2,
          z = Math.floor(k / S.map.N) - S.map.N / 2;
        return Math.abs(Math.hypot(x - S.p.x, z - S.p.z) - d) < 1;
      })!;
      return S.spawn('spitter', (q % S.map.N) - S.map.N / 2, Math.floor(q / S.map.N) - S.map.N / 2, { quiet: 1 });
    },
    near = at(EARSHOT - 6),
    far = at(EARSHOT + 6);
  run(S, 1.3, true);
  expect([near.awake, near.mark > 0]).toEqual([true, true]);
  expect([far.awake, far.mark > 0]).toEqual([false, false]);
  const hp = near.hp;
  S.hit(near, 10, { nocrit: true, proc: 0 });
  expect(hp - near.hp).toBeCloseTo(10 * MARK_HURT);
});

test('more come, and more again when pinged too soon', () => {
  const S = quiet(),
    came = () => {
      const ids = new Set<number>();
      S.ping();
      for (let i = 0; i < SONAR_CD * 60; i++) {
        run(S, 1 / 60);
        for (const e of S.enemies) ids.add(e.value * 1000 + e.id);
      }
      S.enemies.length = 0;
      return [...ids].reduce((a, v) => a + Math.floor(v / 1000), 0);
    };
  const n = [came(), came(), came(), came()];
  expect(n[0]).toBeGreaterThan(0);
  expect(n[3]).toBeGreaterThan(n[0]!);
});
