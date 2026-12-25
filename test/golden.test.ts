// Plays long seeded runs with every diver and checks them against test/golden.json, which was recorded from
// the game as it was before Volt and Riveter were cut. Any change to how the simulation plays shows up here, wanted or not.
import { expect, test } from 'bun:test';
import * as data from '../src/data';
import * as map from '../src/map';
import * as moba from '../src/moba';
import * as sim from '../src/sim';
import golden from './golden.json';
import { endings, trace } from './trace';

const G = { ...sim, ...moba, ...map, ...data };

for (const [key, want] of Object.entries(golden)) {
  if (key === 'endings') continue;
  const [cls, seed] = key.split(':') as [string, string];
  test(`${cls}, seed ${seed}`, () => {
    const { marks, kills, stage, over } = trace(G, cls, +seed, 9000);
    expect({ marks, kills, stage, over: over ?? null }).toEqual(want as never);
  }, 60_000);
}
test('winning and dying', () => {
  expect(endings(G, 12).out).toEqual(golden.endings);
}, 60_000);
