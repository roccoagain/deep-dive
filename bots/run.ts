// Bots play the game and the results are added up. No graphics, on every core.
//   bun run bots                      dives with every diver on every difficulty, against the targets
//   bun run bots styles               does the way each diver is meant to be played beat the other ways? See styles/
//   bun run bots tune                 give every style the same go at finding its best distance and care, and print them
//   bun run bots bosses               how long each boss takes and how much it hurts
//   bun run bots same ../old-copy     do both copies play the same seeds identically? For changes that should not alter play
// --style crew (the crewmates' brain), or one from styles/, or all. Without it each diver is played as intended.
// --runs 10  --diver plume,mako  --diff open  --crew 3  --from 100 (first seed)  --perfect (no human limits)
// --react 0.35  --off 8 (one limit changed, see human.ts)  --game ../other-copy  --out runs.jsonl
import { parseArgs } from 'node:util';
import { cpus } from 'node:os';
import { resolve } from 'node:path';
import { CLASSES, DIFFS } from '../src/data';
import type { ClassId, DiffId, EnemyId } from '../src/types';
import { PLAYER } from './human';
import type { Job, Result } from './play';
import type { Trim } from './style';
import { CREW, intended, STYLES } from './styles';

const { values: arg, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    runs: { type: 'string' },
    diver: { type: 'string' },
    diff: { type: 'string' },
    style: { type: 'string' },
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
  runs = +(arg.runs ?? ({ dives: 10, bosses: 4, styles: 30, tune: 14 }[what] ?? 1)),
  many = what === 'styles' || what === 'tune',
  limits = arg.perfect ? null : { ...PLAYER, ...(arg.react && { react: +arg.react }), ...(arg.off && { off: +arg.off }) };

const stylesOf = (c: ClassId): string[] => {
  const all = Object.keys(STYLES[c]);
  if (arg.style === 'all' || (many && !arg.style)) return what === 'tune' ? all : [...all, CREW];
  if (!arg.style) return [intended(c)];
  return arg.style.split(',').filter(s => s === CREW || all.includes(s));
};
if (arg.style && arg.style !== 'all') {
  // one that only some of these divers have is fine, one that none has is a slip
  const known = [CREW, ...divers.flatMap(c => Object.keys(STYLES[c]))];
  pick(arg.style, known);
}
/** Every run asked for. The same seeds for every style, so that they face the same dives. */
const list = (trims: (Trim | undefined)[] = [undefined]) => {
  const L: Job[] = [];
  for (let i = 0; i < runs; i++)
    for (const diff of diffs)
      for (const cls of divers)
        for (const style of stylesOf(cls))
          for (const trim of trims)
            for (const boss of what === 'bosses' ? BOSSES : [undefined])
              L.push({ cls, diff, style, trim, seed: (+arg.from + i) * 7919, crew: +arg.crew, limits, boss, print: what === 'same' });
  if (!L.length) throw new Error('Nothing to play: --runs has to be 1 or more');
  return L;
};

/** Play every job, each on the next free core. */
async function playAll(root: string, jobs = list()): Promise<Result[]> {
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
/** Keep every run in the file asked for, if one was. */
const save = async (R: Result[]) => {
  if (arg.out) await Bun.write(arg.out, R.map(r => JSON.stringify(r)).join('\n') + '\n');
};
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

/** Stages cleared, 0 to 5: says more about a dive than won or lost. */
const cleared = (r: Result) => (r.over === 'won' ? 5 : Math.min(5, r.stage - 1));
const mean = (L: number[]) => L.reduce((a, b) => a + b, 0) / L.length;
/** How far off a mean is likely to be, 19 times in 20. */
const give = (L: number[]) => {
  const m = mean(L);
  return (1.96 * Math.sqrt(L.reduce((s, v) => s + (v - m) ** 2, 0) / (L.length - 1))) / Math.sqrt(L.length);
};

function styles(R: Result[]) {
  console.log('Stages cleared out of 5, and against the intended style on the same dives. ± covers 19 cases in 20.');
  for (const c of divers) {
    console.log(`\n${c.padEnd(24)}${diffs.map(d => `${d} won`.padStart(13)).join('')}${'cleared'.padStart(9)}   against intended`);
    const base = R.filter(r => r.cls === c && r.style === intended(c));
    for (const s of stylesOf(c)) {
      const L = R.filter(r => r.cls === c && r.style === s),
        won = diffs.map(d => {
          const Q = L.filter(r => r.diff === d);
          return `${((100 * Q.filter(r => r.over === 'won').length) / Q.length).toFixed(0)}%`.padStart(13);
        });
      let than = '';
      if (s !== intended(c) && base.length === L.length) {
        const D = L.map((r, i) => cleared(r) - cleared(base[i]!)),
          m = mean(D),
          g = give(D),
          by = `${m < 0 ? '' : '+'}${m.toFixed(2)}`;
        // one run says nothing about how much they vary
        than = D.length < 2 ? `${by}  too few runs to say` : `${by} ± ${g.toFixed(2)}  ${m > g ? 'BETTER' : m < -g ? 'worse' : 'too close to call'}`;
      }
      const tag = s === intended(c) ? ' (intended)' : '';
      console.log(`  ${(s + tag).padEnd(22)}${won.join('')}${mean(L.map(cleared)).toFixed(2).padStart(9)}   ${than}`);
    }
  }
}
async function tune() {
  const trims: Trim[] = [
    { stand: 0, fear: 1 },
    { stand: 0, fear: 0.5 },
    { stand: 0, fear: 2 },
    { stand: -1.5, fear: 1 },
    { stand: 1.5, fear: 1 },
  ];
  const R = await playAll(arg.game, list(trims));
  await save(R);
  for (const c of divers)
    for (const s of stylesOf(c)) {
      const score = trims.map(t => mean(R.filter(r => r.cls === c && r.style === s && r.trim!.stand === t.stand && r.trim!.fear === t.fear).map(cleared))),
        best = trims[score.indexOf(Math.max(...score))]!;
      console.log(`${c}.${s}`.padEnd(22), score.map(v => v.toFixed(2)).join('  '), `  trim: { stand: ${best.stand}, fear: ${best.fear} }`);
    }
}

const t0 = performance.now();
if (what === 'tune') {
  await tune();
  process.exit();
}
if (what === 'same') {
  if (!old) throw new Error('Which copy to compare with? bun run bots same ../old-copy');
  const a = await playAll(old);
  console.log(`other copy: ${speed(a, t0)}`);
  const t1 = performance.now(),
    b = await playAll(arg.game);
  await save(b);
  console.log(`this copy:  ${speed(b, t1)}`);
  const differ = b.filter((r, i) => r.hash !== a[i]!.hash);
  console.log(`${b.length - differ.length} of ${b.length} runs identical`);
  for (const r of differ.slice(0, 5)) console.log(`  differs: ${r.cls}, ${r.diff}, seed ${r.seed}`);
  process.exit(differ.length ? 1 : 0);
}
if (!['dives', 'bosses', 'styles'].includes(what)) throw new Error(`"${what}" is not one of dives, styles, tune, bosses, same`);
const R = await playAll(arg.game);
await save(R);
console.log(`${R.length} runs, ${limits ? `reacting in ${limits.react} s, aim off by ${limits.off}°` : 'no human limits'}, ${speed(R, t0)}`);
({ bosses, dives, styles })[what]!(R);
