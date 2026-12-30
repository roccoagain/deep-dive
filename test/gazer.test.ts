// The great eye: the last fight of every second dive.
import { expect, test } from 'bun:test';
import { Sim } from '../src/sim';
import type { ClassId, Input } from '../src/types';

const DT = 1 / 60;
const floor = (loop: number, cls: ClassId = 'anchor', crew: ClassId[] = [], seed = 5) => {
  const S = new Sim({ cls, seed, crew });
  S.loop = loop;
  S.stage = loop * 5 + 4;
  S.loadStage('hadal', []);
  return S;
};
const idle = () => ({ mx: 0, mz: 0, ax: 0, az: -28 }) as unknown as Input;
const run = (S: Sim, secs: number, each?: () => void) => {
  for (let t = 0; t < secs; t += DT) {
    for (const q of S.team) if (!q.dead) q.hp = q.maxHp;
    each?.();
    S.step(DT, idle());
    S.events.length = 0;
  }
};
const boss = (S: Sim) => S.enemies.find(e => e.boss)!;

test('the Bathyarch and the eye take turns', () => {
  for (const [loop, type] of [
    [0, 'bathyarch'],
    [1, 'gazer'],
    [2, 'bathyarch'],
    [3, 'gazer'],
  ] as const) {
    const S = floor(loop);
    S.startBeacon();
    run(S, 3);
    expect(boss(S).type).toBe(type);
  }
});

test('it stands in open water that can be walked to', () => {
  for (let seed = 1; seed < 30; seed++) {
    const M = floor(1, 'anchor', [], seed).map,
      f = M.flow(M.spawn.x, M.spawn.z);
    for (const x of [-4, 0, 4]) expect(f[M.idx(x, M.lair!.z + 5)]).toBeGreaterThan(0);
    expect(f[M.idx(M.beacon.x, M.beacon.z)]).toBeGreaterThan(0);
  }
});

test('it shuts, cannot be hurt, opens again, and dies', () => {
  const S = floor(1);
  S.me.inv = 1e9; // they only stand there, and would not live to see the end
  S.startBeacon();
  run(S, 4);
  const e = boss(S),
    home = { x: e.x, z: e.z };
  expect(S.hit(e, 10, { nocrit: 1, proc: 0 })).toBeGreaterThan(0);
  e.hp = e.maxHp * 0.6;
  run(S, 0.1);
  expect(e.shut).toBe(1);
  expect(e.links!.length).toBeGreaterThan(0);
  expect(S.hit(e, 1e9)).toBe(0);
  run(S, 1.2); // the brood has to surface first
  for (const s of e.links!) S.hit(s, 1e9);
  run(S, 5);
  expect(e.shut).toBe(0);
  const seen = new Set<string>();
  run(S, 90, () => seen.add(e.state));
  expect([...seen].sort()).toEqual(['gaze', 'idle', 'roots', 'shut', 'slam', 'tears', 'tired']);
  expect({ x: e.x, z: e.z }).toEqual(home);
  while (e.shut) run(S, 0.5);
  S.hit(e, 1e9);
  run(S, 1);
  expect(S.beacon.state).toBe('done');
  expect(S.things.filter(t => t.kind === 'gate').length).toBe(2);
});

test('a crew can reach it and wear it down', () => {
  const S = floor(1, 'anchor', ['marlin', 'plume', 'mako']);
  S.me.x = S.map.beacon.x;
  S.me.z = S.map.beacon.z + 2;
  S.startBeacon();
  run(S, 60);
  const e = boss(S);
  if (e) expect(e.hp).toBeLessThan(e.maxHp);
});
