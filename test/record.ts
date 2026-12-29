// Records test/golden.json again: `bun run record`. Do this after changing how the game plays on purpose, in the same commit,
// so that the golden tests can go on catching changes nobody meant to make.
import * as data from '../src/data';
import * as map from '../src/map';
import * as sim from '../src/sim';
import golden from './golden.json';
import * as pilot from './pilot';
import { endings, trace } from './trace';

if (process.platform !== 'darwin')
  throw new Error('Record on a Mac: elsewhere the numbers come out slightly different');

const G = { ...sim, ...pilot, ...map, ...data },
  out: Record<string, unknown> = {};
let changed = 0;
for (const [key, was] of Object.entries(golden)) {
  if (key === 'endings') out[key] = endings(G, 12).out;
  else {
    const [cls, seed] = key.split(':') as [string, string],
      { marks, kills, stage, over } = trace(G, cls, +seed, 9000);
    out[key] = { marks, kills, stage, over: over ?? null };
  }
  if (!Bun.deepEquals(out[key], was)) changed++;
}
await Bun.write(`${import.meta.dir}/golden.json`, JSON.stringify(out, null, 1) + '\n');
console.log(`${changed} of ${Object.keys(out).length} recordings changed`);
