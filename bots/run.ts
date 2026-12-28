// Bots play the game and the results are added up. No graphics, on every core.
//   bun run bots                      dives with every diver on every difficulty, against the targets
//   bun run bots bosses               how long each boss takes and how much it hurts
//   bun run bots same ../old-copy     do both copies play the same seeds identically? For changes that should not alter play
// --runs 10  --diver plume,mako  --diff open  --crew 3  --from 100 (first seed)  --perfect (no human limits)
// --react 0.35  --off 8 (one limit changed, see human.ts)  --game ../other-copy  --out runs.jsonl
import { parseArgs } from 'node:util';
import { cpus } from 'node:os';
import { resolve } from 'node:path';
import { CLASSES, DIFFS } from '../src/data';
import type { ClassId, DiffId, EnemyId } from '../src/types';
import { PLAYER } from './human';
import type { Job, Result } from './play';

const { values: arg, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    runs: { type: 'string' },
    diver: { type: 'string' },
    diff: { type: 'string' },
    crew: { type: 'string', default: '0' },
    from: { type: 'string', default: '1' },
    perfect: { type: 'boolean', default: false },
    react: { type: 'string' },
    off: { type: 'string' },
    game: { type: 'string', default: resolve(import.meta.dir, '..') },
    out: { type: 'string' },
  },
});
const [what = 'dives', old] = positionals;
const pick = <K extends string>(s: string | undefined, all: K[]): K[] => {
  const L = (s?.split(',') ?? all) as K[],
    wrong = L.find(k => !all.includes(k));
  if (wrong) throw new Error(`"${wrong}" is not one of ${all.join(', ')}`);
  return L;
};
/** Chance to clear each stage once reached, then the whole dive: alone, for someone who knows the controls. Rocco's. */
const TARGETS: Record<DiffId, number[]> = {
  shallows: [98, 95, 92, 90, 80, 62],
  open: [95, 88, 82, 78, 65, 35],
  crush: [90, 75, 70, 65, 50, 15],
};
const BOSSES: EnemyId[] = ['crab', 'angler', 'coil', 'bell', 'mantis', 'bathyarch'];
const divers = pick(arg.diver, Object.keys(CLASSES) as ClassId[]),
  diffs = pick(arg.diff ?? (what === 'bosses' ? 'open' : undefined), DIFFS.map(d => d.id)),
  runs = +(arg.runs ?? (what === 'dives' ? 10 : what === 'bosses' ? 4 : 1)),
  limits = arg.perfect ? null : { ...PLAYER, ...(arg.react && { react: +arg.react }), ...(arg.off && { off: +arg.off }) };

const jobs: Job[] = [];
for (let i = 0; i < runs; i++)
  for (const diff of diffs)
    for (const cls of divers)
      for (const boss of what === 'bosses' ? BOSSES : [undefined])
        jobs.push({ cls, diff, seed: (+arg.from + i) * 7919, crew: +arg.crew, limits, boss, print: what === 'same' });

/** Play every job, each on the next free core. */
async function playAll(root: string): Promise<Result[]> {
  const done: Result[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(cpus().length, jobs.length) }, async () => {
      let mine = -1;
      const w = Bun.spawn(['bun', `${import.meta.dir}/play.ts`, resolve(root)], {
        stdio: ['ignore', 'inherit', 'inherit'],
        ipc(m: Result | 'ready', w) {
          if (m !== 'ready') done[mine] = m;
          mine = next++;
          if (mine < jobs.length) w.send(jobs[mine]);
          else w.kill();
        },
      });
      await w.exited;
    }),
  );
  for (let i = 0; i < jobs.length; i++) if (!done[i]) throw new Error(`run ${i} never came back`);
  return done;
}
const speed = (R: Result[], t0: number) =>
  `${Math.round(R.reduce((n, r) => n + r.steps, 0) / ((performance.now() - t0) / 1000))} steps a second`;

function dives(R: Result[]) {
  // of those who reached a stage, how many cleared it; then how many won
  const rates = (L: Result[]) => [
    ...[1, 2, 3, 4, 5].map(s => {
      const at = L.filter(r => r.stage >= s && !(r.stage === s && r.over === 'timeout'));
      return at.length ? (100 * at.filter(r => r.stage > s || r.over === 'won').length) / at.length : NaN;
    }),
    (100 * L.filter(r => r.over === 'won').length) / L.length,
  ];
  const row = (name: string, L: number[], n: string | number = '') =>
    console.log(name.padEnd(12), ...L.map(v => (isNaN(v) ? '-' : v.toFixed(0)).padStart(5)), String(n).padStart(6));
  for (const d of diffs) {
    const L = R.filter(r => r.diff === d);
    console.log(`\n${d.padEnd(12)}     1     2     3     4     5   won   runs`);
    if (!+arg.crew) row('target', TARGETS[d]);
    row('all', rates(L), L.length);
    for (const c of divers) row(`  ${c}`, rates(L.filter(r => r.cls === c)), L.filter(r => r.cls === c).length);
  }
  const late = R.filter(r => r.over === 'timeout').length;
  if (late) console.log(`\n${late} ran out of time and count for no stage they were on.`);
}
function bosses(R: Result[]) {
  const mean = (L: number[]) => L.reduce((a, b) => a + b, 0) / L.length;
  console.log('seconds to kill | full health bars lost\n' + ''.padEnd(9), ...BOSSES.map(b => b.padStart(11)));
  for (const c of divers)
    console.log(
      c.padEnd(9),
      ...BOSSES.map(b => {
        const L = R.filter(r => r.cls === c && r.boss === b);
        return `${L.some(r => r.unbeaten) ? '>' : ''}${mean(L.map(r => r.kill!)).toFixed(0)} | ${mean(L.map(r => r.took!)).toFixed(1)}`.padStart(11);
      }),
    );
}

const t0 = performance.now();
if (what === 'same') {
  if (!old) throw new Error('Which copy to compare with? bun run bots same ../old-copy');
  const a = await playAll(old);
  console.log(`other copy: ${speed(a, t0)}`);
  const t1 = performance.now(),
    b = await playAll(arg.game);
  console.log(`this copy:  ${speed(b, t1)}`);
  const differ = b.filter((r, i) => r.hash !== a[i]!.hash);
  console.log(`${b.length - differ.length} of ${b.length} runs identical`);
  for (const r of differ.slice(0, 5)) console.log(`  differs: ${r.cls}, ${r.diff}, seed ${r.seed}`);
  process.exit(differ.length ? 1 : 0);
}
if (what !== 'dives' && what !== 'bosses') throw new Error(`"${what}" is not one of dives, bosses, same`);
const R = await playAll(arg.game);
if (arg.out) await Bun.write(arg.out, R.map(r => JSON.stringify(r)).join('\n') + '\n');
console.log(`${R.length} runs, ${limits ? `reacting in ${limits.react} s, aim off by ${limits.off}°` : 'no human limits'}, ${speed(R, t0)}`);
(what === 'bosses' ? bosses : dives)(R);
