import { expect, test } from 'bun:test';
import { ENEMIES } from '../src/data';
import { GameMap } from '../src/map';
import { Sim, ZONE_R } from '../src/sim';
import type { BiomeId, Input } from '../src/types';
import { BURN, WARN, type Vent } from '../src/vents';

const idle = (): Input => ({ mx: 0, mz: 0, ax: 0, az: 0 });
const dive = (biome: BiomeId, seed = 5, crew: 'mako'[] = []) => {
  const S = new Sim({ cls: 'anchor', seed, diff: 'open', crew });
  S.stage = 2;
  S.pressTime = 400;
  S.loadStage(biome, []);
  return S;
};
/** Nothing else going on, and the next eruption about to start at the closest vent. */
const shaking = () => {
  const S = dive('vents');
  S.enemies.length = S.dirs.length = 0;
  S.hordeT = S.quakeT = 1e9;
  const v = S.map.vents[1]!;
  S.me.x = v.x;
  S.me.z = v.z;
  S.heat!.wait = 0;
  S.step(1 / 60, idle());
  expect(S.heat!.at).toBe(v);
  return { S, v };
};
const run = (S: Sim, secs: number, each = () => {}) => {
  const I = idle();
  for (let i = 0; i < secs * 60; i++) {
    each();
    S.step(1 / 60, I);
  }
};

test('only the Vent Gardens erupt, never next to where you arrive', () => {
  let n = 0;
  for (let s = 1; s <= 30; s++) {
    const M = new GameMap(s * 7919, 'vents');
    n += M.vents.length;
    for (const v of M.vents.slice(1)) {
      expect(M.blocked(v.x, v.z)).toBe(false);
      expect(Math.hypot(v.x - M.spawn.x, v.z - M.spawn.z)).toBeGreaterThan(v.r + 6);
    }
  }
  expect(n / 30).toBeGreaterThan(2.5);
  for (const b of ['shelf', 'wreck', 'glass', 'whale'] as const) expect(dive(b).heat).toBeNull();
});

test('an eruption warns first, then hurts whoever is on the hot ground, and cools', () => {
  const { S, v } = shaking(),
    p = S.me;
  const stay = () => {
    p.x = v.x;
    p.z = v.z;
  };
  run(S, WARN - 0.2, stay);
  expect(p.hp).toBe(p.maxHp);
  run(S, 1, stay);
  expect(p.hp).toBeLessThan(p.maxHp);
  p.hp = p.maxHp;
  // just outside is safe
  run(S, 2, () => {
    p.x = v.x + v.r + 1;
    p.hp = Math.max(p.hp, 1);
  });
  expect(p.hp).toBe(p.maxHp);
  run(S, BURN, () => (p.x = v.x + v.r + 1));
  expect(S.heat!.at).toBeNull();
  run(S, 1, stay);
  expect(p.hp).toBe(p.maxHp);
  expect(S.heat!.last).toBe(v);
});

test('enemies caught in it die, and Boilworms do not mind', () => {
  const { S, v } = shaking();
  const crab = S.spawn('skitter', v.x + 1, v.z, { spawnT: 0 }),
    worm = S.spawn('boilworm', v.x - 1, v.z, { spawnT: 0 }),
    kills = S.kills;
  run(S, WARN + 6, () => {
    S.me.x = v.x + v.r + 3;
    S.me.hp = S.me.maxHp;
    crab.x = v.x + 1;
    crab.z = v.z;
    worm.hidden = 0;
  });
  expect(crab.dead).toBe(true);
  expect(S.kills).toBe(kills + 1);
  expect(worm.hp).toBe(worm.maxHp);
});

test('the ring around a charging beacon stays clear of eruptions', () => {
  for (let seed = 1; seed <= 8; seed++) {
    const S = dive('vents', seed),
      B = S.map.beacon;
    S.beacon.state = 'charging';
    for (let i = 0; i < 4; i++) {
      S.heat!.at = null;
      S.heat!.wait = 0;
      S.me.x = B.x;
      S.me.z = B.z;
      S.step(1 / 60, idle());
      const v = S.heat!.at as Vent | null;
      if (v) expect(Math.hypot(v!.x - B.x, v!.z - B.z)).toBeGreaterThanOrEqual(ZONE_R + v!.r - 0.01);
    }
  }
});

test('whoever has a home turns up there and nowhere else', () => {
  const met = (b: BiomeId) => {
    const S = dive(b),
      L = Array.from({ length: 400 }, () => S.pickCard(200)?.id);
    return new Set(L);
  };
  expect(ENEMIES.boilworm.home).toBe('vents');
  expect(met('vents')).toContain('boilworm');
  for (const b of ['wreck', 'glass', 'whale'] as const) expect(met(b)).not.toContain('boilworm');
  expect(dive('vents').enemies.some(e => e.type === 'boilworm')).toBe(true);
});

test('stunning a Boilworm cuts its jet short', () => {
  const S = dive('vents');
  S.enemies.length = S.dirs.length = 0;
  S.hordeT = S.heat!.wait = 1e9;
  const q = S.map.freeNear(S.me.x + 6, S.me.z, 1),
    e = S.spawn('boilworm', q.x, q.z, { spawnT: 0 });
  let n = 0;
  while (!(e.state === 'jet' && e.zone?.fired) && n++ < 3000) {
    S.me.hp = S.me.maxHp;
    S.step(1 / 60, idle());
  }
  expect(S.zones).toContain(e.zone!);
  S.hit(e, 1, { stun: 1, proc: 0 });
  S.step(1 / 60, idle());
  expect(S.zones).not.toContain(e.zone!);
});
