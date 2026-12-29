// Looks for better numbers by trying small changes, keeping only what holds up on dives it was not picked on. First what every
// diver shares, a difficulty at a time, then the divers. A diver's numbers matter to nobody else on a dive alone, so all of them
// are tried at once.
import type { ClassId, DiffId } from '../src/types';
import type { Game } from './bot';
import { clamp, diffKnobs, diverKnobs, read, type Changes } from './knobs';
import type { Job, Result } from './play';
import { cleared, goal, mean, offPar, offTarget, rates, TARGETS, wobble } from './score';

type Group = { name: string; diffs: DiffId[]; divers: ClassId[]; off(L: Result[]): number; ideas(L: Result[]): Changes[] };
export interface Climb {
  G: Game;
  divers: ClassId[];
  diffs: DiffId[];
  /** Dives for each diver and difficulty while trying ideas out. The winner has to hold up on twice as many new ones. */
  runs: number;
  rounds: number;
  start: Changes;
  seed: number;
  /** Fills in everything about a job but these. */
  job(j: Pick<Job, 'cls' | 'diff' | 'seed' | 'set'>): Job;
  play(jobs: Job[]): Promise<Result[]>;
}
/** How sure to be that a change helps before keeping it. */
const SURE = 0.9;
const show = (c: Changes) => Object.entries(c).map(([k, v]) => `${k}=${v}`).join(' ') || 'nothing';

export async function climb(o: Climb): Promise<Changes> {
  const { G } = o;
  let now = { ...o.start },
    seed = o.seed;
  const at = (k: string) => now[k] ?? read(G, k),
    /** These numbers this many times as large, within what is allowed. */
    by = (f: Record<string, number>) => Object.fromEntries(Object.entries(f).map(([k, m]) => [k, clamp(G, k, at(k) * m)]));
  const diffGroup = (d: DiffId): Group => ({
    name: d,
    diffs: [d],
    divers: o.divers,
    off: L => offTarget(L, d),
    ideas(L) {
      const [hurt, ...tough] = diffKnobs(d) as [string, ...string[]],
        got = rates(L),
        // too many get through a stage: tougher enemies there
        gap = got.map((v, i) => (isNaN(v) ? 0 : (v - TARGETS[d][i]!) / 100)),
        all = mean(gap.slice(0, 5)),
        each = (m: number) => Object.fromEntries(tough.map((k, i) => [k, 1 + m * gap[i]!]));
      return [by({ [hurt]: 1 + 1.2 * all }), by(each(1)), by(each(2)), by({ [hurt]: 1 + 0.8 * all, ...each(1.2) }), by({ [hurt]: 1 + 1.6 * all, ...each(2) })];
    },
  });
  const diverGroup = (c: ClassId): Group => ({
    name: c,
    diffs: o.diffs,
    divers: [c],
    off: offPar,
    ideas(L) {
      const [hp, dmg] = diverKnobs(c) as [string, string],
        // stages too many
        g = mean(o.diffs.map(d => mean(L.filter(r => r.diff === d).map(cleared)) - goal(d))),
        k = Math.sign(g) * Math.min(0.2, Math.max(0.04, Math.abs(g) * 0.12));
      return [by({ [dmg]: 1 - k }), by({ [hp]: 1 - k }), by({ [hp]: 1 - k / 2, [dmg]: 1 - k / 2 }), by({ [hp]: 1 - k, [dmg]: 1 - k })];
    },
  });
  /** Plays every group's sets on the same seeds. Returns the results by group, then by set. */
  const trial = async (groups: Group[], sets: Changes[][], runs: number, from = seed) => {
    const jobs: Job[] = [];
    seed = Math.max(seed, from + runs);
    groups.forEach((g, i) =>
      sets[i]!.forEach(set => {
        for (let s = 0; s < runs; s++)
          for (const diff of g.diffs) for (const cls of g.divers) jobs.push(o.job({ cls, diff, seed: (from + s) * 7919, set: { ...now, ...set } }));
      }),
    );
    const R = await o.play(jobs);
    let k = 0;
    return groups.map((g, i) => sets[i]!.map(() => R.slice(k, (k += runs * g.diffs.length * g.divers.length))));
  };
  for (let round = 1; round <= o.rounds; round++) {
    let kept = 0;
    for (const groups of [o.diffs.map(diffGroup), o.divers.map(diverGroup)]) {
      const t0 = performance.now(),
        from = seed,
        base = (await trial(groups, groups.map(() => [{}]), o.runs)).map(q => q[0]!),
        ideas = groups.map((g, i) => {
          const same = (a: Changes) => Object.entries(a).every(([k, v]) => v === at(k));
          return g.ideas(base[i]!).filter(a => !same(a));
        }),
        // on the same dives as the numbers they would replace
        tried = await trial(groups, ideas, o.runs, from),
        // the best two of each, on new dives and more of them
        picks = groups.map((g, i) => [
          {},
          ...tried[i]!
            .map((L, k) => ({ k, off: g.off(L) }))
            .filter(q => q.off < g.off(base[i]!))
            .sort((a, b) => a.off - b.off)
            .slice(0, 2)
            .map(q => ideas[i]![q.k]!),
        ]),
        busy = groups.map((_, i) => i).filter(i => picks[i]!.length > 1),
        proof = busy.length ? await trial(busy.map(i => groups[i]!), busy.map(i => picks[i]!), o.runs * 2) : [];
      console.log(`\nround ${round}, ${groups[0]!.divers.length > 1 ? 'difficulties' : 'divers'} (${((performance.now() - t0) / 60000).toFixed(1)} min)`);
      const won: Changes = {};
      groups.forEach((g, i) => {
        const j = busy.indexOf(i);
        if (j < 0) return console.log(`  ${g.name.padEnd(9)} off by ${g.off(base[i]!).toFixed(2)}, and no idea looked better`);
        const [was, ...L] = proof[j]!,
          k = L.map((q, k) => ({ k, off: g.off(q) })).sort((a, b) => a.off - b.off)[0]!,
          better = L[k.k]!,
          set = picks[i]![k.k + 1]!,
          // the same seeds drawn for both, so that luck with the dive cancels out
          tag = [...was!.map(r => ({ ...r, print: false })), ...better.map(r => ({ ...r, print: true }))],
          drawn = wobble(tag, q => g.off(q.filter(r => r.print)) - g.off(q.filter(r => !r.print))),
          sure = drawn.filter(v => v < 0).length / drawn.length,
          keep = k.off < g.off(was!) - 0.05 && sure >= SURE;
        console.log(`  ${g.name.padEnd(9)} off by ${g.off(was!).toFixed(2)} -> ${k.off.toFixed(2)} with ${show(set)}  (${(100 * sure).toFixed(0)}% sure)${keep ? ' KEPT' : ''}`);
        if (keep) {
          Object.assign(won, set);
          kept++;
        }
      });
      now = { ...now, ...won };
    }
    if (!kept) {
      console.log('\nnothing kept in a whole round');
      break;
    }
  }
  return now;
}
