import { expect, test } from 'bun:test';
import { ignite, PANIC_T, throwFlare } from '../src/fire';
import { Sim } from '../src/sim';
import type { ClassId, Enemy, EnemyId, Input } from '../src/types';

const dt = 1 / 60;
/** An empty stage in the open, with tough enemies that stay where they are put: offsets from a spot near the diver. */
const pit = (spots: [x: number, z: number][], crew: ClassId[] = []) => {
  const S = new Sim({ cls: 'flare', seed: 3, crew }),
    p = S.me;
  S.enemies.length = 0;
  S.dirs.length = 0;
  S.map.solid.fill(0);
  S.gas.rewall();
  for (const q of S.team) q.s.crit = 0;
  const L = spots.map(([x, z]) => {
    const e = S.spawn('skitter', p.x + 5 + x, p.z + z, { quiet: 1 })!;
    e.hp = e.maxHp = 1e6;
    e.spawnT = 0;
    return e;
  });
  const at = L.map(e => [e.x, e.z] as const);
  const I: Input = { mx: 0, mz: 0, ax: p.x + 5, az: p.z };
  const run = (s: number, f: () => void = () => {}) => {
    for (let i = 0; i < Math.round(s * 60); i++) {
      L.forEach((e, k) => {
        e.stun = 1;
        [e.x, e.z] = at[k]!;
      });
      for (const q of S.team) q.hp = q.maxHp;
      f();
      S.step(dt, I);
    }
  };
  return { S, p, L, I, run };
};
const lost = (e: Enemy) => e.maxHp - e.hp;

test('fire crosses a crowd from one enemy, and not a gap', () => {
  const { S, p, L, run } = pit([[0, 0], [2, 0], [4, 0], [12, 0]]);
  ignite(S, L[0]!, p);
  run(0.5);
  expect(L[1]!.burn).toBe(0);
  run(2.5);
  expect(L[1]!.burn).toBeGreaterThan(0);
  expect(L[2]!.burn).toBeGreaterThan(0);
  expect(lost(L[3]!)).toBe(0);
});

test('alone it goes out in 3 s, and the ashes do not catch again at once', () => {
  const { S, p, L, run } = pit([[0, 0], [2, 0]]);
  L[1]!.ash = 99;
  ignite(S, L[0]!, p);
  run(2.7);
  expect(L[0]!.burn).toBeGreaterThan(0);
  run(0.5);
  expect(L[0]!.burn).toBe(0);
  L[1]!.ash = 0;
  ignite(S, L[1]!, p);
  run(2);
  expect(L[0]!.burn).toBe(0);
});

test('a crowd burns hotter and keeps itself alight', () => {
  const one = pit([[0, 0]]),
    many = pit([[0, 0], [1.5, 0], [0, 1.5], [-1.5, 0]]);
  for (const { S, p, L, run } of [one, many]) {
    for (const e of L) ignite(S, e, p);
    run(2);
  }
  expect(lost(many.L[0]!) / lost(one.L[0]!)).toBeCloseTo(1.9, 1);
  many.run(6);
  expect(many.L.every(e => e.burn > 0)).toBe(true);
});

test('a burning enemy throws sparks as it dies', () => {
  const { S, p, L } = pit([[0, 0], [2, 0]]);
  ignite(S, L[0]!, p);
  L[1]!.heat = 0.6;
  S.hit(L[0]!, 1e9);
  expect(L[1]!.burn).toBeGreaterThan(0);
});

test('the torch lights what it touches', () => {
  const { L, I, run } = pit([[-2, 0], [-2, 6]]);
  I.fire = true;
  run(0.3);
  expect(L[0]!.burn).toBeGreaterThan(0);
  expect(L[1]!.burn).toBe(0);
});

/** Enemies free to move, the diver untouchable. */
const loose = (type: EnemyId, spots: [number, number][]) => {
  const q = pit([]);
  q.p.inv = 1e9;
  const L = spots.map(([x, z]) => {
    const e = q.S.spawn(type, q.p.x + x, q.p.z + z, { spawnT: 0 });
    e.hp = e.maxHp = 1e6;
    return e;
  });
  return { ...q, L };
};
const from = (e: Enemy, q: { x: number; z: number }) => Math.hypot(e.x - q.x, e.z - q.z);

test('an enemy that catches drops its attack and runs, then comes back', () => {
  const { S, p, L, run } = loose('skitter', [[3, 0]]),
    e = L[0]!;
  e.state = 'wind';
  ignite(S, e, p);
  run(PANIC_T - 0.1);
  expect(e.state).toBe('idle');
  const far = from(e, p);
  expect(far).toBeGreaterThan(6);
  // being kept alight does not frighten it again
  run(1.5, () => ignite(S, e, p));
  expect(from(e, p)).toBeLessThan(far);
});

test('it runs to someone who is not burning, and takes the fire there', () => {
  const { S, p, L, run } = loose('skitter', [[3, 0], [6, 5]]);
  L[1]!.root = 99;
  ignite(S, L[0]!, p);
  run(3);
  expect(L[1]!.burn).toBeGreaterThan(0);
});

test('a warned blow is called off, and a boss does not run', () => {
  const { S, p, L, run } = loose('jelly', [[3, 0]]);
  L[0]!.cd = 0;
  run(0.3);
  expect(S.zones.some(z => z.src === L[0])).toBe(true);
  ignite(S, L[0]!, p);
  expect(S.zones.some(z => z.src === L[0])).toBe(false);
  const boss = loose('crab', [[6, 0]]);
  ignite(boss.S, boss.L[0]!, boss.p);
  expect(boss.L[0]!.panic || 0).toBe(0);
});

test('an elite burns like the rest, but keeps its nerve and its attack', () => {
  const { S, p, L, run } = loose('jelly', [[3, 0]]),
    e = L[0]!;
  e.elite = 'frigid';
  e.cd = 0;
  run(0.3);
  expect(S.zones.some(z => z.src === e)).toBe(true);
  ignite(S, e, p);
  expect(e.burn).toBeGreaterThan(0);
  expect(e.panic || 0).toBe(0);
  expect(S.zones.some(z => z.src === e)).toBe(true);
});

test('a flare burns what it is stuck to five times as hot', () => {
  const stuck = pit([[0, 0]]),
    by = pit([[0, 0]]);
  throwFlare(stuck.S, stuck.p, stuck.L[0]!);
  throwFlare(by.S, by.p, { x: by.L[0]!.x + 1.8, z: by.L[0]!.z });
  ignite(by.S, by.L[0]!, by.p);
  // the biggest single tick, since the two do not tick in step
  const [a, b] = [stuck, by].map(q => {
    let was = 0,
      most = 0;
    q.run(4, () => {
      most = Math.max(most, lost(q.L[0]!) - was);
      was = lost(q.L[0]!);
    });
    return most;
  });
  expect(a! / b!).toBeCloseTo(5, 1);
});

test('a flare stuck to an enemy halves what it deals, and only while it is stuck', () => {
  const { S, p, L, run } = pit([[0, 0], [9, 0]]),
    hit = (e: Enemy) => {
      p.hp = p.maxHp;
      p.inv = 0;
      S.hurt(20, e);
      return p.maxHp - p.hp;
    },
    full = hit(L[0]!);
  throwFlare(S, p, L[0]!);
  run(0.5);
  expect(hit(L[0]!)).toBeCloseTo(full / 2);
  expect(hit(L[1]!)).toBeCloseTo(full);
  run(6);
  expect(hit(L[0]!)).toBeCloseTo(full);
});

test('a flare keeps a lone enemy burning', () => {
  const { S, p, L, run } = pit([[0, 0]]);
  throwFlare(S, p, L[0]!);
  run(5.5);
  expect(L[0]!.burn).toBeGreaterThan(0);
  run(4);
  expect(L[0]!.burn).toBe(0);
  expect(S.fire.flares.length).toBe(0);
});

test('Carry takes the fire along, and does nothing without one', () => {
  for (const alight of [true, false]) {
    const { S, p, L, I, run } = pit([[-3, 0], [1.5, 0]]);
    if (alight) ignite(S, L[0]!, p);
    I.ax = p.x + 7.5;
    I.util = true;
    run(0.3);
    expect(L[1]!.burn > 0).toBe(alight);
  }
});

/** Meltdown among whoever is in the pit, the diver's health left to fall. */
const melt = (spots: [number, number][]) => {
  const q = pit(spots);
  q.p.inv = 99;
  q.I.spec = true;
  q.S.step(dt, q.I);
  return q;
};

test('Meltdown lights what is close, ashes too, and nothing further off', () => {
  const { S, L, I } = pit([[-3, 0], [6, 0]]);
  L[0]!.ash = 4;
  I.spec = true;
  S.step(dt, I);
  S.step(dt, I);
  expect(L[0]!.burn).toBeGreaterThan(0);
  expect(L[1]!.burn).toBe(0);
});

test('Meltdown costs health until it is switched off', () => {
  const { S, p, I } = melt([[20, 0]]);
  for (let i = 0; i < 120; i++) S.step(dt, I);
  expect(p.hp / p.maxHp).toBeCloseTo(0.86, 1);
  I.spec = true;
  S.step(dt, I);
  expect(p.melt).toBe(0);
  const left = p.hp;
  for (let i = 0; i < 30; i++) S.step(dt, I);
  expect(p.hp).toBeGreaterThanOrEqual(left);
  // a press a moment later is too soon, and after the pause it works again
  p.hp = p.maxHp;
  for (let i = 0; i < 100; i++) S.step(dt, I);
  I.spec = true;
  S.step(dt, I);
  expect(p.melt).toBeGreaterThan(0);
});

test('Meltdown goes out by itself at a fifth of health, and will not light below it', () => {
  const { S, p, I } = melt([[20, 0]]);
  p.s.regen = 0;
  for (let i = 0; i < 20 * 60 && p.melt > 0; i++) S.step(dt, I);
  expect(p.melt).toBe(0);
  expect(p.hp / p.maxHp).toBeCloseTo(0.2, 2);
  p.hp = p.maxHp * 0.1;
  p.ch[3] = 1;
  I.spec = true;
  S.step(dt, I);
  expect(p.melt).toBe(0);
});

test('switching Meltdown on and off does not set items off every time', () => {
  const { S, p, I } = pit([[20, 0]]);
  S.give('plate');
  const press = () => {
    p.ch[3] = 1;
    I.spec = true;
    S.step(dt, I);
  };
  press();
  expect(p.shield).toBeGreaterThan(0);
  press();
  expect(p.melt).toBe(0);
  p.shield = 0;
  press();
  expect(p.melt).toBeGreaterThan(0);
  expect(p.shield).toBe(0);
});

test('a lone enemy burns far hotter beside Meltdown', () => {
  const lone = pit([[-3, 0]]),
    beside = melt([[-3, 0]]);
  ignite(lone.S, lone.L[0]!, lone.p);
  lone.run(2);
  beside.run(2);
  expect(lost(beside.L[0]!) / lost(lone.L[0]!)).toBeCloseTo(4.4, 0);
});

test.each([false, true])("Plume's gas and the fire ignore each other (Meltdown: %p)", melted => {
  /** Three enemies in thick gas, alight, or both. Gas is topped up by hand so every run gets the same. */
  const go = (gas: boolean, fire: boolean) => {
    const { S, p, L, run } = pit([[0, 0], [2, 0], [4, 0]], ['plume']);
    S.team[1]!.dead = true; // there to own the gas, not to fight
    const by = { gas: 0, burn: 0 },
      hit = S.hit.bind(S);
    S.hit = (e, d, o = {}) => {
      const v = hit(e, d, o);
      if (o.kind === 'gas' || o.kind === 'burn') by[o.kind] += v;
      return v;
    };
    let caught = 0;
    if (fire) {
      ignite(S, L[0]!, p);
      p.melt = melted ? 3 : 0;
    }
    run(4, () => {
      if (gas) for (const e of L) S.gas.add(0, e.x, e.z, 1.5, 0.1);
      if (!caught && L[2]!.burn > 0) caught = S.time;
    });
    return { ...by, caught, toxin: L.map(e => e.toxin), total: S.gas.total };
  };
  const both = go(true, true),
    gas = go(true, false),
    fire = go(false, true);
  expect(both.toxin[0]).toBeGreaterThan(5);
  expect(fire.burn).toBeGreaterThan(0);
  expect(both.burn).toBeCloseTo(fire.burn, 6);
  expect(both.caught).toBe(fire.caught);
  expect(both.gas).toBeCloseTo(gas.gas, 6);
  expect(both.toxin).toEqual(gas.toxin);
  expect(both.total).toBe(gas.total);
});
