// The overview of a dive, and the numbers the test bots can play with instead of the game's own.
import { expect, test } from 'bun:test';
import { Bot, loadGame } from '../bots/bot';
import { change, clamp, diffKnobs, diverKnobs, read } from '../bots/knobs';
import { STYLES } from '../bots/styles';
import { Diary, type DiveLog } from '../src/diary';
import type { ClassId } from '../src/types';

const G = await loadGame(`${import.meta.dir}/..`),
  dt = 1 / 60,
  divers = Object.keys(G.CLASSES) as ClassId[];
function dive(cls: ClassId, watch: boolean, secs = 240) {
  const S = new G.Sim({ cls, diff: 'open', seed: 11 }),
    bot = new Bot(S, G, null, 11, Object.values(STYLES[cls])[0]),
    d = watch ? new Diary(S) : null;
  while (!S.over && S.time < secs) {
    const I = bot.act(dt);
    S.step(dt, I);
    d?.step(I, dt);
    S.events.length = 0;
  }
  return { S, log: d?.finish() as DiveLog, end: [S.time, S.me.x, S.me.z, S.me.hp, S.kills, S.dmgTotal, S.goldTotal, S.R()] };
}
const sum = (t: Record<string, number>) => Object.values(t).reduce((a, b) => a + b, 0);

for (const cls of divers)
  test(`${cls}: watching changes nothing, and it all adds up`, () => {
    const { S, log, end } = dive(cls, true);
    expect(end).toEqual(dive(cls, false).end);
    expect(sum(log.hurtBy)).toBeGreaterThan(0);
    expect(log.stages.reduce((a, s) => a + s.lost, 0)).toBeCloseTo(sum(log.hurtBy), 1);
    expect(log.stages.reduce((a, s) => a + s.time, 0)).toBeCloseTo(S.time, -1);
    // most of what was dealt, less what went beyond killing
    expect(sum(log.dealtBy)).toBeGreaterThan(0);
    expect(sum(log.dealtBy)).toBeLessThanOrEqual(S.dmgTotal + 1);
    expect(log.dealtBy.attack).toBeGreaterThan(0);
    expect(sum(log.uses as unknown as Record<string, number>)).toBeGreaterThan(5);
  });

test('a blow is put down to who dealt it', () => {
  const S = new G.Sim({ cls: 'riveter', diff: 'open', seed: 3 }),
    d = new Diary(S),
    e = S.spawn('skitter', S.me.x + 3, S.me.z, {})!;
  S.me.inv = 0;
  S.hurt(20, e);
  S.me.inv = 0; // a blow leaves them untouchable for a moment
  S.hurt(10, null, { dot: 1, by: 'Poison gas' });
  const { hurtBy, lastBy } = d.finish();
  expect(Object.keys(hurtBy).sort()).toEqual(['Poison gas', 'skitter']);
  expect(lastBy).toEqual(hurtBy);
});

test('numbers can be changed for a run and are put back', () => {
  const hp = read(G, 'flare.hp'),
    tough = read(G, 'open.tough.3');
  change(G, { 'flare.hp': 999, 'open.tough.3': 5 });
  expect(new G.Sim({ cls: 'flare', seed: 1 }).me.maxHp).toBe(999);
  expect(read(G, 'open.tough.3')).toBe(5);
  change(G, { 'crab.dmg': 1 });
  expect([read(G, 'flare.hp'), read(G, 'open.tough.3')]).toEqual([hp, tough]);
  change(G);
  expect(read(G, 'crab.dmg')).toBeGreaterThan(1);
  expect(() => change(G, { 'flare.hpp': 1 })).toThrow('no number called');
});

test('the tuner knows every number it may change, and has limits', () => {
  for (const k of [...divers.flatMap(diverKnobs), ...G.DIFFS.flatMap(d => diffKnobs(d.id))]) {
    const now = read(G, k);
    expect(clamp(G, k, now)).toBeCloseTo(now, 1);
    expect(clamp(G, k, now * 9)).toBeLessThan(now * 1.7);
    expect(clamp(G, k, 0)).toBeGreaterThan(now * 0.6);
  }
});
