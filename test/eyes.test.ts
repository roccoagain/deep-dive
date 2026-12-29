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
  for (let seed = 1; seed <= 6; seed++) {
    const a = start(seed),
      b = start(seed);
    for (let i = 0; i < 60 * 60; i++) {
      // everything not found yet is somewhere else in the second one, and there are no enemies beyond the screen
      for (const t of b.S.things) if (!t.seen) t.x = t.z = H - 2;
      const eyes = new Eyes(b.S);
      b.S.enemies = eyes.enemies(b.S.me);
      const I = { ...a.bot.act(dt) },
        J = { ...b.bot.act(dt) };
      expect(J).toEqual(I);
      steps++;
      a.S.step(dt, I);
      b.S.step(dt, J);
      a.S.events.length = b.S.events.length = 0;
      // from here on the two may differ for good reason
      if (a.S.things.some((t, k) => t.seen !== b.S.things[k]?.seen) || a.S.enemies.some(e => eyes.onScreen(a.S.me, e) || e.awake)) break;
    }
  }
  expect(steps).toBeGreaterThan(200);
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
