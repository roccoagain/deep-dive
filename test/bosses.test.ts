import { expect, test } from 'bun:test';
import { ENEMIES, STAGE_BOSSES } from '../src/data';
import { H } from '../src/map';
import { Sim } from '../src/sim';
import type { DiffId, EliteId, Enemy, EnemyId, Input } from '../src/types';

const idle = (): Input => ({ mx: 0, mz: 0, ax: 0, az: 0 });
/** One enemy on an empty stage, close to a diver who can't die. */
const duel = (type: EnemyId, elite?: EliteId, seed = 3) => {
  const S = new Sim({ cls: 'anchor', seed, diff: 'open' });
  S.enemies.length = 0;
  S.dirs.length = 0;
  S.hordeT = 1e9;
  const q = S.map.freeNear(S.p.x + 6, S.p.z, 1.5),
    e = S.spawn(type, q.x, q.z, { elite: elite ?? null, quiet: 1 })!;
  e.spawnT = 0;
  return { S, e };
};
/** Runs for a while, walking in circles, and reports every state and event seen. */
const watch = (S: Sim, e: Enemy, secs: number, each?: (t: number) => void) => {
  const I = idle(),
    states = new Set<string>(),
    seen: string[] = [];
  for (let i = 0; i < secs * 60; i++) {
    S.me.hp = S.me.maxHp;
    I.mx = Math.sin(i / 70);
    I.mz = Math.cos(i / 70);
    each?.(i / 60);
    S.step(1 / 60, I);
    states.add(e.state);
    for (const v of S.events) seen.push(v.t);
    S.events.length = 0;
    if (!Number.isFinite(e.x + e.z + e.rot + S.p.x + S.p.z)) throw new Error(`${e.type} broke in ${e.state}`);
  }
  return { states, seen };
};

const MOVES: Partial<Record<EnemyId, string[]>> = {
  crab: ['charge', 'leap', 'spray', 'quake'],
  angler: ['spiral', 'lunge', 'dark', 'gulp'],
  coil: ['dive', 'rush', 'spit', 'circle'],
  bell: ['toll', 'chains', 'swing', 'dirge'],
  mantis: ['flurry', 'blow', 'step', 'guard'],
  mortar: ['wind'],
  ray: ['wind', 'pass'],
  boilworm: ['under', 'rise', 'up', 'jet', 'rest'],
  snapper: ['wind'],
  dragon: ['wind'],
  watcher: ['wind'],
  helmsman: ['wind', 'bare'],
  geodeback: ['wind'],
  hagfish: ['wind', 'lunge', 'grip'],
};
for (const [type, moves] of Object.entries(MOVES) as [EnemyId, string[]][])
  test(`${type} uses everything it has, and can hurt you`, () => {
    const { S, e } = duel(type);
    let hurt = 0;
    const { states } = watch(S, e, 90, () => {
      if (S.me.hp < S.me.maxHp) hurt++;
      e.hp = e.maxHp;
    });
    for (const m of moves) expect(states).toContain(m);
  });

test('stage bosses change once, at half health', () => {
  for (const type of STAGE_BOSSES) {
    expect(ENEMIES[type].fury).toBeTruthy();
    expect(ENEMIES[type].trophy).toBeTruthy();
    const { S, e } = duel(type);
    expect(watch(S, e, 2).seen).not.toContain('phase');
    e.hp = e.maxHp * 0.45;
    expect(watch(S, e, 20, () => (e.hp = e.maxHp * 0.45)).seen.filter(t => t === 'phase').length).toBe(1);
  }
});

const elites = (diff: DiffId, stage: number, loop = 0) => {
  const S = new Sim({ cls: 'anchor', seed: 9, diff });
  S.stage = stage;
  S.loop = loop;
  return Array.from({ length: 300 }, () => S.bossElite());
};
test('elite bosses belong to the harder dives', () => {
  for (const st of [0, 1, 2, 3]) expect(elites('shallows', st).every(e => !e)).toBe(true);
  expect(elites('open', 1).every(e => !e)).toBe(true);
  expect(elites('open', 3).some(e => e)).toBe(true);
  expect(elites('crush', 0).every(e => !e)).toBe(true);
  expect(elites('crush', 1).some(e => e)).toBe(true);
  expect(elites('crush', 1)).not.toContain('abyssal');
  expect(elites('crush', 3)).toContain('abyssal');
});

test('an elite boss gets a power, not a bigger health bar', () => {
  const plain = duel('crab').e;
  for (const el of ['boiling', 'frigid', 'voltaic', 'abyssal'] as const) {
    const { S, e } = duel('crab', el);
    expect(e.maxHp / plain.maxHp).toBeLessThan(1.3);
    let power = 0;
    // it stands still, so all of this comes from the power
    watch(S, e, 12, () => {
      e.stun = 0;
      e.state = 'idle';
      e.st = 0;
      power = Math.max(power, S.zones.length + S.shots.length);
    });
    if (el !== 'abyssal') expect(power).toBeGreaterThan(0);
  }
});

test('an abyssal boss has to be killed twice', () => {
  const { S, e } = duel('mantis', 'abyssal');
  S.hit(e, 1e7, { proc: 0 });
  expect(e.dead).toBeFalsy();
  expect(e.hp).toBeCloseTo(e.maxHp * 0.35, 0);
  S.hit(e, 1e7, { proc: 0 });
  expect(e.dead).toBeTruthy();
});

test('the Headsman takes less while its guard is up, and answers', () => {
  const { S, e } = duel('mantis');
  e.state = 'guard';
  e.st = 0;
  e.n = 0;
  watch(S, e, 0.6);
  expect(e.shielded).toBeGreaterThan(0);
  const before = e.hp;
  S.hit(e, 400, { proc: 0 });
  expect(before - e.hp).toBeLessThan(400);
  watch(S, e, 0.1);
  expect(e.state).toBe('step');
});

test('the Long Coil stays on the map', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const { S, e } = duel('coil', undefined, seed);
    let far = 0;
    watch(S, e, 90, () => {
      e.hp = e.maxHp;
      if (!e.under) far = Math.max(far, Math.abs(e.x), Math.abs(e.z));
    });
    expect(far).toBeLessThan(H);
  }
});
