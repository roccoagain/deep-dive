// Playstyles for the test bots: that every one of them says something a diver can do, and that the bot does what it says.
import { expect, test } from 'bun:test';
import { Bot, loadGame } from '../bots/bot';
import { Fighter } from '../bots/fight';
import { intended, STYLES } from '../bots/styles';
import type { Style } from '../bots/style';
import type { ClassId, Input } from '../src/types';

const G = await loadGame(`${import.meta.dir}/..`),
  dt = 1 / 60,
  divers = Object.keys(G.CLASSES) as ClassId[];

test('every diver has an intended style and something to hold it against', () => {
  for (const c of divers) {
    expect(Object.keys(STYLES[c]).length).toBeGreaterThan(1);
    expect(STYLES[c][intended(c)]).toBeDefined();
  }
});

for (const c of divers)
  test(`${c}: every rule of every style comes up in play`, () => {
    for (const [name, style] of Object.entries(STYLES[c])) {
      const used = new Set<number>();
      // the same style, noting which rules held
      const spy: Style = {
        ...style,
        rules: style.rules.map((r, i) => ({ ...r, when: v => r.when(v) && !!used.add(i) })),
      };
      // some rules come up in only one dive in twenty
      for (let seed = 1; seed <= 60 && used.size < style.rules.length; seed++) {
        const S = new G.Sim({ cls: c, diff: 'open', seed }),
          bot = new Bot(S, G, null, seed, spy);
        while (!S.over && S.time < 900 && used.size < style.rules.length) {
          S.step(dt, bot.act(dt));
          S.events.length = 0;
        }
      }
      expect(`${c}.${name} never used rules: ${style.rules.map((_, i) => i).filter(i => !used.has(i))}`).toBe(
        `${c}.${name} never used rules: `,
      );
    }
  }, 120000);

test('stands where the style says, and presses a key once, not every step', () => {
  for (const [near, far] of [
    [1, 2],
    [6, 7],
  ] as const) {
    const S = new G.Sim({ cls: 'riveter', diff: 'open', seed: 3 }),
      I: Input = { mx: 0, mz: 0, ax: 0, az: 0 },
      f = new Fighter(S, {
        idea: '',
        stand: [near, far],
        fear: 0,
        fire: () => false,
        rules: [{ press: 'util', when: () => true }],
      });
    S.enemies.length = 0;
    const e = S.spawn('skitter', S.me.x + 4, S.me.z)!;
    e.awake = true;
    e.spawnT = 0;
    let pressed = 0;
    for (let i = 0; i < 180; i++) {
      f.act(S.me, e, I, dt);
      if (I.util) pressed++;
      // walk by hand, so that the enemy stays put
      S.me.x += I.mx * dt * 5;
      S.me.z += I.mz * dt * 5;
    }
    const gap = Math.hypot(e.x - S.me.x, e.z - S.me.z) - e.r;
    expect(gap).toBeGreaterThan(near - 1);
    expect(gap).toBeLessThan(far + 1);
    expect(pressed).toBe(7);
  }
});
