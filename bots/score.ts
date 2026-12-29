// One number for how well balanced the game is, from many dives. 0 is perfect and lower is better.
import type { ClassId, DiffId } from '../src/types';
import { rng } from '../src/map';
import type { Result } from './play';
import { intended } from './styles';

/** Chance to clear each stage once reached, then the whole dive: alone, for someone who knows the controls. Rocco's. */
export const TARGETS: Record<DiffId, number[]> = {
  shallows: [98, 95, 92, 90, 80, 62],
  open: [95, 88, 82, 78, 65, 35],
  crush: [90, 75, 70, 65, 50, 15],
};
/** Stages that adds up to. */
export const goal = (d: DiffId) => {
  let at = 1;
  return TARGETS[d].slice(0, 5).reduce((n, t) => n + (at *= t / 100), 0);
};
/** Stages cleared, 0 to 5: says more about a dive than won or lost. */
export const cleared = (r: Result) => (r.over === 'won' ? 5 : Math.min(5, r.stage - 1));
export const mean = (L: number[]) => L.reduce((a, b) => a + b, 0) / L.length;
const spread = (L: number[]) => {
  const m = mean(L);
  return L.reduce((s, v) => s + (v - m) ** 2, 0) / (L.length - 1);
};
/** How far off a mean is likely to be, 19 times in 20. */
export const give = (L: number[]) => 1.96 * Math.sqrt(spread(L) / L.length);
/** Of those who reached a stage, how many cleared it; then how many won. */
export const rates = (L: Result[]) => [
  ...[1, 2, 3, 4, 5].map(s => {
    const at = L.filter(r => r.stage >= s && !(r.stage === s && r.over === 'timeout'));
    return at.length ? (100 * at.filter(r => r.stage > s || r.over === 'won').length) / at.length : NaN;
  }),
  (100 * L.filter(r => r.over === 'won').length) / L.length,
];
/** Points off a target, and stages between divers, that count as 1. */
const POINTS = 10,
  STAGES = 0.5;

/** How far one difficulty is from its targets, every diver together. Each target counts by how many dives got to see it. */
export function offTarget(L: Result[], d: DiffId) {
  const got = rates(L),
    seen = [1, 2, 3, 4, 5].map(s => L.filter(r => r.stage >= s).length / L.length).concat(1);
  let sum = 0,
    all = 0;
  got.forEach((v, i) => {
    if (isNaN(v)) return;
    sum += seen[i]! * ((v - TARGETS[d][i]!) / POINTS) ** 2;
    all += seen[i]!;
  });
  return Math.sqrt(sum / all);
}
/** How far one diver is from the stages everyone should clear. What luck alone would add is taken off. */
export function offPar(L: Result[]) {
  const diffs = [...new Set(L.map(r => r.diff))];
  return Math.sqrt(
    mean(
      diffs.map(d => {
        const C = L.filter(r => r.diff === d).map(cleared);
        return Math.max(0, (mean(C) - goal(d)) ** 2 - spread(C) / C.length) / STAGES ** 2;
      }),
    ),
  );
}
/** How far the divers are from each other, whatever the targets. */
function apart(L: Result[], divers: ClassId[], diffs: DiffId[]) {
  return Math.sqrt(
    mean(
      diffs.flatMap(d => {
        const Q = L.filter(r => r.diff === d),
          m = mean(Q.map(cleared));
        return divers.map(c => {
          const C = Q.filter(r => r.cls === c).map(cleared);
          return Math.max(0, (mean(C) - m) ** 2 - spread(C) / C.length) / STAGES ** 2;
        });
      }),
    ),
  );
}
/** By how much a style nobody was meant to play beats the intended one: only what is more than luck. */
export function astray(R: Result[], c: ClassId): [style: string, by: number][] {
  const own = R.filter(r => r.cls === c),
    base = own.filter(r => r.style === intended(c)).map(cleared);
  return [...new Set(own.map(r => r.style))]
    .filter(s => s !== intended(c) && s !== 'crew')
    .map(s => {
      const D = own.filter(r => r.style === s).map((r, i) => cleared(r) - base[i]!);
      return [s, Math.max(0, mean(D) - give(D))];
    });
}
export interface Score {
  target: number;
  divers: number;
  /** Only when other styles were played too. */
  styles?: number;
  all: number;
}
export function score(R: Result[]): Score {
  const L = R.filter(r => r.style === intended(r.cls)),
    divers = [...new Set(L.map(r => r.cls))],
    diffs = [...new Set(L.map(r => r.diff))],
    target = mean(diffs.map(d => offTarget(L.filter(r => r.diff === d), d))),
    between = divers.length > 1 ? apart(L, divers, diffs) : 0,
    others = L.length < R.length ? mean(divers.map(c => Math.max(0, ...astray(R, c).map(q => q[1])) / STAGES)) : undefined;
  return { target, divers: between, styles: others, all: target + between + (others ?? 0) };
}
/** The same dives drawn again and again, to see how much of a number is luck. Returns what it came to, sorted. */
export function wobble(R: Result[], f: (L: Result[]) => number, times = 200): number[] {
  const by = new Map<number, Result[]>();
  for (const r of R) by.set(r.seed, [...(by.get(r.seed) ?? []), r]);
  const seeds = [...by.values()];
  const roll = rng(1);
  return Array.from({ length: times }, () => f(seeds.flatMap(() => seeds[Math.floor(roll() * seeds.length)]!))).sort((a, b) => a - b);
}
