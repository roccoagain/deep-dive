// The test bots go by what the game has shown a player, and nothing else.
import { expect, test } from 'bun:test';
import { Bot, loadGame } from '../bots/bot';
import { Eyes } from '../bots/eyes';
import { STYLES } from '../bots/styles';
import { H, N } from '../src/map';

const G = await loadGame(`${import.meta.dir}/..`),
  dt = 1 / 60;
const start = (seed: number) => {
  const S = new G.Sim({ cls: 'riveter', diff: 'open', seed });
  return { S, bot: new Bot(S, G, null, seed, STYLES.riveter.soldier) };
};

test('it does the same whatever lies where it has not looked', () => {
  let steps = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const both = [start(seed), start(seed)] as const,
      [a, b] = both;
    for (const { S } of both) {
      // rich enough for any chest it might know of, and nobody to fight
      S.me.gold = 1e5;
      S.spawn = () => null as never;
      S.step(dt, { mx: 0, mz: 0, ax: 0, az: 0 });
    }
    for (let i = 0; i < 60 * 60; i++) {
      for (const { S } of both) S.enemies.length = 0;
      // everything not found yet is somewhere else in the second one
      for (const t of b.S.things) if (!t.seen) t.x = t.z = H - 2;
      const [I, J] = both.map(q => ({ ...q.bot.act(dt) }));
      expect(J).toEqual(I!);
      steps++;
      a.S.step(dt, I!);
      b.S.step(dt, J!);
      a.S.events.length = b.S.events.length = 0;
      // from here on the two may differ for good reason
      if (a.S.things.some((t, k) => t.seen !== b.S.things[k]?.seen)) break;
    }
  }
  expect(steps).toBeGreaterThan(500);
});

test('it pays no mind to enemies beyond the screen', () => {
  const { S } = start(2),
    eyes = new Eyes(S),
    at = (x: number, z: number) => Object.assign(S.spawn('skitter', S.me.x, S.me.z, { spawnT: 0 })!, { x: S.me.x + x, z: S.me.z + z });
  S.enemies.length = 0;
  const [near, side, below, marked] = [at(5, 5), at(17, 0), at(0, 12), at(30, 0)];
  marked!.mark = 5; // sonar puts them on the map
  expect(eyes.enemies(S.me)).toEqual([near!, marked!]);
  expect(eyes.with(S.me, () => S.enemies.length)).toBe(2);
  expect(S.enemies).toEqual([near!, side!, below!, marked!]);
});

test('it takes what is still dark for open water, and what it has seen for rock', () => {
  const { S } = start(3),
    eyes = new Eyes(S),
    M = S.map,
    way = new Int16Array(N * N);
  S.reveal.fill(0);
  eyes.wayTo(M.beacon, way);
  expect(way.every(v => v >= 0)).toBe(true);
  S.reveal.fill(1);
  eyes.wayTo(M.beacon, way);
  expect(way.some((v, k) => v >= 0 && M.solid[k])).toBe(false);
  expect(eyes.unknown(S.me, null)).toBeNull();
});

test('it finds the beacon by itself', () => {
  for (let seed = 1; seed <= 5; seed++) {
    const { S, bot } = start(seed);
    while (!S.over && S.stage === 0 && S.time < 400 && S.beacon.state === 'idle') {
      S.me.hp = S.me.maxHp;
      S.step(dt, bot.act(dt));
      S.events.length = 0;
    }
    expect(S.beacon.state).not.toBe('idle');
  }
});
