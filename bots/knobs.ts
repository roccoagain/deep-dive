// The numbers that balancing may change, by short names: flare.hp, flare.cds.1, open.hurt, open.tough.3, crab.dmg, boiling.hp.
// Anything in those tables can be tried by hand with --set. The tuner keeps to what is listed here, and to its limits.
import type { ClassId, DiffId } from '../src/types';
import type { Game } from './bot';

export type Changes = Record<string, number>;
type Tables = Pick<Game, 'CLASSES' | 'ENEMIES' | 'ELITES' | 'DIFFS'>;

/** Where a number lives, as the object and the key in it. */
function find(G: Tables, name: string): [Record<string, number>, string] {
  const [who, ...path] = name.split('.') as [string, ...string[]],
    key = path.pop();
  let o: unknown =
    G.DIFFS.find(d => d.id === who) ?? [G.CLASSES, G.ENEMIES, G.ELITES].map(t => (t as Record<string, unknown>)[who]).find(Boolean);
  for (const k of path) o = (o as Record<string, unknown> | undefined)?.[k];
  if (!key || typeof (o as Record<string, unknown> | undefined)?.[key] !== 'number') throw new Error(`There is no number called "${name}"`);
  return [o as Record<string, number>, key];
}
export const read = (G: Tables, name: string) => {
  const [o, k] = find(G, name);
  return o[k]!;
};
let undo: (() => void)[] = [];
/** Play on with these numbers, and everything else as it is in the game. */
export function change(G: Tables, set: Changes = {}) {
  for (const f of undo) f();
  undo = [];
  for (const [name, v] of Object.entries(set)) {
    const [o, k] = find(G, name),
      was = o[k]!;
    undo.unshift(() => (o[k] = was));
    o[k] = v;
  }
}
/** "flare.hp=140,open.hurt=1.1", or a file of them as JSON. */
export async function parse(s: string): Promise<Changes> {
  if (s.endsWith('.json')) return Bun.file(s).json();
  return Object.fromEntries(
    s.split(',').map(q => {
      const [name, v] = q.split('=');
      if (!name || !v || !isFinite(+v)) throw new Error(`"${q}" should look like flare.hp=140`);
      return [name, +v];
    }),
  );
}
/** How far the tuner may take a number from what is in the game now, down and up. */
const REACH: Record<string, [number, number]> = {
  hp: [0.8, 1.25],
  dmg: [0.8, 1.25],
  hurt: [0.75, 1.4],
  tough: [0.7, 1.6],
};
export function clamp(G: Tables, name: string, v: number) {
  const now = read(G, name),
    [lo, hi] = REACH[name.split('.')[1]!]!,
    q = Math.min(now * hi, Math.max(now * lo, v));
  // no more digits than someone would write
  return now >= 50 ? Math.round(q) : now >= 5 ? Math.round(q * 4) / 4 : Math.round(q * 100) / 100;
}
export const diverKnobs = (c: ClassId) => [`${c}.hp`, `${c}.dmg`];
export const diffKnobs = (d: DiffId) => [`${d}.hurt`, ...[0, 1, 2, 3, 4].map(i => `${d}.tough.${i}`)];
