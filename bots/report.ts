// Why dives go the way they do: what hurts, what kills, what deals the damage, how long bosses take and what winners carry. Works
// the same on bots and on your own dives.
import type { ClassId } from '../src/types';
import type { DiveLog } from '../src/diary';
import { mean } from './score';

/** A bot's result, or a line of dives.jsonl. */
export interface Dive {
  cls: ClassId;
  diff: string;
  over: string;
  stage: number;
  time: number;
  killer?: string;
  log?: DiveLog;
}
const sum = (L: number[]) => L.reduce((a, b) => a + b, 0);
/** The biggest few of many tallies, as shares of the whole. */
function top(T: Record<string, number>[], n: number) {
  const all: Record<string, number> = {};
  for (const t of T) for (const k in t) all[k] = (all[k] || 0) + t[k]!;
  const whole = sum(Object.values(all)) || 1;
  return Object.entries(all)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k, v]) => `${k} ${((100 * v) / whole).toFixed(0)}%`)
    .join(', ');
}
export function why(R: Dive[], names: (id: string) => string = k => k) {
  const L = R.filter(r => r.log),
    logs = (Q: Dive[]) => Q.map(r => r.log!),
    named = (t: Record<string, number>) => Object.fromEntries(Object.entries(t).map(([k, v]) => [names(k), v])),
    table = (Q: Dive[]) => {
      const D = logs(Q),
        dead = Q.filter(r => r.over === 'dead');
      console.log(`  health lost to   ${top(D.map(d => named(d.hurtBy)), 7)}`);
      if (dead.length) console.log(`  last 6 s of life   ${top(logs(dead).map(d => named(d.lastBy)), 5)}`);
      console.log(`  damage from      ${top(D.map(d => d.dealtBy), 7)}`);
      const min = sum(Q.map(r => r.time)) / 60;
      console.log(
        `  plays            ${mean(D.map(d => d.range)).toFixed(1)} from enemies, attack lands ${(100 * mean(D.map(d => d.landed))).toFixed(0)}%, ` +
          `a minute: skill ${(sum(D.map(d => d.uses[0])) / min).toFixed(1)}, dash ${(sum(D.map(d => d.uses[1])) / min).toFixed(1)}, ultimate ${(sum(D.map(d => d.uses[2])) / min).toFixed(1)}, ` +
          `in gas ${(sum(D.map(d => d.gas.time)) / min).toFixed(1)} s`,
      );
    };
  for (const c of [...new Set(L.map(r => r.cls))]) {
    const Q = L.filter(r => r.cls === c);
    console.log(`\n${c}: ${Q.length} dives, ${Q.filter(r => r.over === 'won').length} won, ${mean(Q.map(r => r.time / 60)).toFixed(0)} min on average`);
    table(Q);
  }
  const B = logs(L).flatMap(d => d.bosses),
    types = [...new Set(B.map(b => b.type))];
  if (types.length) console.log('\nboss               fights  killed  seconds to kill (half of them, 9 in 10)');
  for (const t of types) {
    const Q = B.filter(b => b.type === t),
      K = Q.filter(b => b.killed).map(b => b.time).sort((a, b) => a - b),
      q = (f: number) => (K.length ? K[Math.floor(K.length * f)]!.toFixed(0) : '-').padStart(5);
    console.log(`${names(t).padEnd(18)} ${String(Q.length).padStart(6)} ${((100 * K.length) / Q.length).toFixed(0).padStart(6)}%  ${q(0.5)} ${q(0.9)}`);
  }
  // Those who live longer carry more, so compare only dives that got this far, by what they had there.
  const AT = 3,
    far = L.filter(r => r.stage > AT && r.log!.stages[AT - 1]),
    won = (Q: Dive[]) => Q.map(r => (r.over === 'won' ? 100 : 0)),
    rows = [...new Set(far.flatMap(r => Object.keys(r.log!.stages[AT - 1]!.items)))]
      .map(i => {
        const has = far.filter(r => i in r.log!.stages[AT - 1]!.items),
          not = far.filter(r => !(i in r.log!.stages[AT - 1]!.items)),
          a = won(has),
          b = won(not),
          v = (P: number[]) => (mean(P) * (100 - mean(P))) / P.length;
        return { i, n: has.length, by: mean(a) - mean(b), give: 1.96 * Math.sqrt(v(a) + v(b)), few: Math.min(has.length, not.length) < 20 };
      })
      .filter(r => !r.few)
      .sort((a, b) => b.by - a.by);
  if (rows.length) {
    console.log(`\nwins with an item minus wins without, of the ${far.length} dives that cleared stage ${AT}. ± covers 19 cases in 20, so a few of these are luck.`);
    const line = (r: (typeof rows)[number]) => `  ${names(r.i).padEnd(20)} ${(r.by < 0 ? '' : '+') + r.by.toFixed(0)} ± ${r.give.toFixed(0)}   (${r.n} dives)${Math.abs(r.by) > r.give ? ' *' : ''}`;
    for (const r of rows.slice(0, 8)) console.log(line(r));
    if (rows.length > 16) console.log('  ...');
    for (const r of rows.slice(Math.max(8, rows.length - 8))) console.log(line(r));
  }
}
/** Your own dives, notes and all. */
export async function mine(file: string): Promise<(Dive & { id: string; at: string; version: string; note?: string })[]> {
  if (!(await Bun.file(file).exists())) return [];
  const by = new Map<string, Dive & { id: string; at: string; version: string; note?: string }>();
  for (const l of (await Bun.file(file).text()).split('\n')) {
    if (!l) continue;
    const d = JSON.parse(l);
    if (by.has(d.id)) Object.assign(by.get(d.id)!, d);
    else if (d.log) by.set(d.id, d);
  }
  return [...by.values()];
}
