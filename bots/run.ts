// Bots play the game and the results are added up. No graphics, on every core.
//   bun run bots                      dives with every diver on every difficulty, against the targets
//   bun run bots styles               does the way each diver is meant to be played beat the other ways? See styles/
//   bun run bots tune                 give every style the same go at finding its best distance and care, and print them
//   bun run bots bosses               how long each boss takes and how much it hurts
//   bun run bots score                one number for how far the game is from the targets, and the divers from each other
//   bun run bots climb                look for better numbers, a small change at a time. Changes no file: it prints what to try
//   bun run bots why                  what hurts, kills and deals the damage, how long bosses take, what winners carry
//   bun run bots mine                 the same for the dives you played under bun run dev, and how the bots compare
//   bun run bots same ../old-copy     do both copies play the same seeds identically? For changes that should not alter play
// --style crew (the crewmates' brain), or one from styles/, or all. Without it each diver is played as intended.
// --runs 10  --diver plume,mako  --diff open  --crew 3  --from 100 (first seed)  --perfect (no human limits)
// --set flare.hp=140,open.hurt=1.1 (or a .json file): play with these numbers instead of the game's, see knobs.ts
// --rounds 2 (climb)  --react 0.35  --off 8 (one limit changed, see human.ts)  --game ../other-copy  --out runs.jsonl
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { CLASSES, DIFFS, ELITES, ENEMIES, ITEMS } from '../src/data';
import type { ClassId, DiffId, EnemyId } from '../src/types';
import { loadGame } from './bot';
import { climb } from './climb';
import { PLAYER } from './human';
import { parse, read } from './knobs';
import type { Job, Result } from './play';
import { playAll } from './pool';
import { mine, why } from './report';
import { cleared, give, goal, mean, rates, score, TARGETS, wobble } from './score';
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
    set: { type: 'string' },
    rounds: { type: 'string', default: '2' },
  },
});
const [what = 'dives', old] = positionals;
const pick = <K extends string>(s: string | undefined, all: K[]): K[] => {
  const L = (s?.split(',') ?? all) as K[],
    wrong = L.find(k => !all.includes(k));
  if (wrong) throw new Error(`"${wrong}" is not one of ${all.join(', ')}`);
  return L;
};
const BOSSES: EnemyId[] = ['crab', 'angler', 'coil', 'bell', 'mantis', 'bathyarch'];
const divers = pick(arg.diver, Object.keys(CLASSES) as ClassId[]),
  diffs = pick(arg.diff ?? (what === 'bosses' ? 'open' : undefined), DIFFS.map(d => d.id)),
  runs = +(arg.runs ?? ({ dives: 10, bosses: 4, styles: 30, tune: 14, score: 30, why: 20, climb: 12, mine: 20 }[what] ?? 1)),
  set = arg.set ? await parse(arg.set) : undefined,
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
              L.push({ cls, diff, style, trim, seed: (+arg.from + i) * 7919, crew: +arg.crew, limits, set, boss, print: what === 'same' });
  if (!L.length) throw new Error('Nothing to play: --runs has to be 1 or more');
  return L;
};

/** Keep every run in the file asked for, if one was. */
const save = async (R: Result[]) => {
  if (arg.out) await Bun.write(arg.out, R.map(r => JSON.stringify(r)).join('\n') + '\n');
};
const speed = (R: Result[], t0: number) =>
  `${Math.round(R.reduce((n, r) => n + r.steps, 0) / ((performance.now() - t0) / 1000))} steps a second`;

function dives(R: Result[]) {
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

/** What an enemy, elite or item is called, for reading. */
const NAMES: Record<string, { name: string }> = { ...ENEMIES, coilseg: ENEMIES.coil },
  called = (id: string) => NAMES[id]?.name ?? ITEMS[id as keyof typeof ITEMS]?.n ?? id;
function scores(R: Result[]) {
  const s = score(R),
    all = wobble(R, L => score(L).all),
    row = (n: string, v: number | undefined, t: string) => v !== undefined && console.log(`  ${n.padEnd(9)}${v.toFixed(2).padStart(6)}   ${t}`);
  console.log(`\nscore ${s.all.toFixed(2)}, lower is better. The same dives drawn again give ${all[4]!.toFixed(2)} to ${all[195]!.toFixed(2)}`);
  row('targets', s.target, 'how far from the chances to clear each stage. 1 is 10 points off');
  row('divers', s.divers, 'how far apart the divers are. 1 is half a stage');
  row('styles', s.styles, 'how far styles nobody was meant to play beat the intended ones. 1 is half a stage');
  console.log(`\nstages cleared  ${diffs.map(d => d.padStart(9)).join('')}\n  goal          ${diffs.map(d => goal(d).toFixed(2).padStart(9)).join('')}`);
  for (const c of divers) {
    const L = R.filter(r => r.cls === c && r.style === intended(c));
    console.log(`  ${c.padEnd(14)}${diffs.map(d => mean(L.filter(r => r.diff === d).map(cleared)).toFixed(2).padStart(9)).join('')}`);
  }
}

const t0 = performance.now(),
  G = await loadGame(resolve(arg.game));
// a slip in a name should show here, and not once for each core
for (const k in set) read(G, k);
if (what === 'climb') {
  if (arg.style || +arg.crew) throw new Error('climb plays every diver as intended, and alone');
  const got = await climb({
      G,
      divers,
      diffs,
      runs,
      rounds: +arg.rounds,
      start: set ?? {},
      seed: +arg.from,
      job: j => ({ ...j, style: intended(j.cls), crew: 0, limits }),
      play: jobs => playAll(arg.game, jobs),
    });
  console.log(`\n${((performance.now() - t0) / 60000).toFixed(1)} min. ${Object.keys(got).length ? 'Numbers to try:' : 'Nothing to change.'}`);
  for (const [k, v] of Object.entries(got)) console.log(`  ${k.padEnd(18)} ${read(G, k)} -> ${v}`);
  if (arg.out) await Bun.write(arg.out, JSON.stringify(got, null, 1) + '\n');
  process.exit();
}
if (what === 'mine') {
  const file = `${process.env.DIVES ?? resolve(import.meta.dir, '../dives')}/dives.jsonl`,
    L = (await mine(file)).filter(d => divers.includes(d.cls) && diffs.includes(d.diff as DiffId));
  if (!L.length) {
    console.log('No dives of yours yet. Play some under `bun run dev`.');
    process.exit();
  }
  for (const d of L)
    console.log(`${d.at.slice(0, 16).replace('T', ' ')}  ${d.version.padEnd(9)} ${d.cls.padEnd(8)} ${d.diff.padEnd(8)} ${d.over.padEnd(5)} stage ${d.stage}  ${(d.time / 60).toFixed(0).padStart(3)} min  ${d.over === 'dead' ? d.killer : ''}${d.note ? `  "${d.note}"` : ''}`);
  why(L, called);
  // the same divers on the same difficulties
  const jobs = list().filter(j => L.some(d => d.cls === j.cls && d.diff === j.diff));
  console.log(`\n\n----- bots, ${jobs.length} dives like yours -----`);
  why(await playAll(arg.game, jobs), called);
  process.exit();
}
if (what === 'tune') {
  await tune();
  process.exit();
}
if (what === 'same') {
  if (!old) throw new Error('Which copy to compare with? bun run bots same ../old-copy');
  const a = await playAll(old, list());
  console.log(`other copy: ${speed(a, t0)}`);
  const t1 = performance.now(),
    b = await playAll(arg.game, list());
  await save(b);
  console.log(`this copy:  ${speed(b, t1)}`);
  const differ = b.filter((r, i) => r.hash !== a[i]!.hash);
  console.log(`${b.length - differ.length} of ${b.length} runs identical`);
  for (const r of differ.slice(0, 5)) console.log(`  differs: ${r.cls}, ${r.diff}, seed ${r.seed}`);
  process.exit(differ.length ? 1 : 0);
}
if (!['dives', 'bosses', 'styles', 'score', 'why'].includes(what))
  throw new Error(`"${what}" is not one of dives, styles, tune, bosses, score, climb, why, mine, same`);
const R = await playAll(arg.game, list());
await save(R);
console.log(`${R.length} runs, ${limits ? `reacting in ${limits.react} s, aim off by ${limits.off}°` : 'no human limits'}, ${speed(R, t0)}`);
({ bosses, dives, styles, score: scores, why: (R: Result[]) => why(R, called) })[what]!(R);
