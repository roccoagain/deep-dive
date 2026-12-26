import { expect, test } from 'bun:test';
import { ITEMS, ITEM_IDS, byTier } from '../src/data';
import { Sim } from '../src/sim';
import type { EnemyId, Input, ItemId } from '../src/types';

const idle = (): Input => ({ mx: 0, mz: 0, ax: 0, az: 0 });
const quiet = (...items: ItemId[]) => {
  const S = new Sim({ cls: 'anchor', seed: 5, diff: 'open' });
  S.enemies.length = 0;
  S.dirs.length = 0;
  S.hordeT = 1e9;
  S.R = Object.assign(() => 0.999, S.R); // no luck: nothing crits or triggers by chance
  for (const i of items) S.addItem(i);
  return S;
};
const foe = (S: Sim, type: EnemyId = 'skitter', dx = 3, o: Parameters<Sim['spawn']>[3] = {}) => {
  const e = S.spawn(type, S.p.x + dx, S.p.z, { quiet: 1, ...o })!;
  e.spawnT = 0;
  e.hp = e.maxHp = 1e6;
  return e;
};
const dealt = (S: Sim, e: ReturnType<typeof foe>, proc = 0) => {
  const h = e.hp;
  S.hit(e, 100, { proc });
  return h - e.hp;
};
const run = (S: Sim, secs: number, I = idle()) => {
  for (let i = 0; i < secs * 60; i++) S.step(1 / 60, I);
};

test('every cursed relic says what it costs, and nothing else does', () => {
  for (const i of ITEM_IDS) expect(!!ITEMS[i].bad).toBe(ITEMS[i].t === 4);
});

test('each stage has one idol, holding something you do not carry', () => {
  for (let seed = 1; seed < 12; seed++) {
    const S = new Sim({ cls: 'anchor', seed, diff: 'open' });
    for (const i of byTier(4)) if (i !== 'watch') S.me.items[i] = 1;
    S.loadStage('kelp', []);
    const L = S.things.filter(t => t.kind === 'idol');
    expect(L.length).toBeLessThanOrEqual(1);
    for (const t of L) expect(t.item).toBe('watch');
    S.me.items.watch = 1;
    S.loadStage('kelp', []);
    expect(S.things.some(t => t.kind === 'idol')).toBe(false);
  }
});

test('an idol gives its relic to you alone', () => {
  const S = new Sim({ cls: 'anchor', seed: 2, diff: 'open', crew: ['plume'] } as never);
  const t = S.things.find(t => t.kind === 'idol')!;
  S.open(t, 0);
  expect(S.me.items[t.item!]).toBe(1);
  expect(t.used).toBe(true);
  for (const q of S.team) if (q !== S.me) expect(q.itemOrder.length).toBe(0);
});

test('Glass Lung: twice the damage, half the health', () => {
  const a = quiet(),
    b = quiet('glass');
  expect(b.p.s.dmg).toBeCloseTo(a.p.s.dmg * 2);
  expect(b.p.maxHp / a.p.maxHp).toBeCloseTo(0.5, 1);
});

test('Dead Man’s Ballast: no Space ability, and tough only while still', () => {
  const S = quiet('ballast'),
    I = idle(),
    e = foe(S);
  run(S, 1);
  expect(S.p.ch[2]).toBe(0);
  expect(S.braced(S.p)).toBe(true);
  const still = dealt(S, e);
  I.mx = 1;
  run(S, 0.5, I);
  expect(S.braced(S.p)).toBe(false);
  expect(still / dealt(S, e)).toBeCloseTo(1.4);
});

test('Stopped Watch: faster abilities, faster pressure', () => {
  const a = quiet(),
    b = quiet('watch');
  expect(b.cdOf(3)).toBeCloseTo(a.cdOf(3) / 2);
  const [t0, t1] = [a.pressTime, b.pressTime];
  run(a, 5);
  run(b, 5);
  expect((b.pressTime - t1) / (a.pressTime - t0)).toBeCloseTo(1.5);
});

test('Borrowed Heart: only kills heal', () => {
  const S = quiet('heart', 'leech');
  S.p.hp = 20;
  run(S, 2);
  S.heal(50);
  expect(S.p.hp).toBe(20);
  const e = foe(S);
  e.hp = 1;
  S.hit(e, 100, { proc: 0 });
  expect(S.p.hp).toBeCloseTo(20 + S.p.maxHp * 0.03);
});

test('Drowned Ledger: a hit costs salvage', () => {
  const S = quiet('ledger');
  S.p.gold = 100;
  S.p.inv = 0;
  S.hurt(1);
  expect(S.p.gold).toBe(85);
});

test('Siren’s Bell: sonar hurts, and calls twice as many', () => {
  const a = quiet(),
    b = quiet('siren'),
    e = foe(b, 'shellback', 8);
  a.ping();
  b.ping();
  expect(b.swarm!.cr).toBeCloseTo(a.swarm!.cr * 2);
  b.swarm = null;
  run(b, 1);
  expect(1e6 - e.hp).toBeGreaterThan(b.p.s.dmg * 5);
});

test('Blood Tide: stronger in a crowd', () => {
  const S = quiet('tide'),
    e = foe(S);
  expect(dealt(S, e)).toBeCloseTo(104);
  for (let i = 0; i < 9; i++) foe(S, 'skitter', 4);
  expect(dealt(S, e)).toBeCloseTo(140);
  for (let i = 0; i < 30; i++) foe(S, 'skitter', 4);
  expect(dealt(S, e)).toBeCloseTo(180);
});

test('items for bosses and items for crowds', () => {
  let S = quiet('compass');
  expect(dealt(S, foe(S))).toBeCloseTo(100);
  expect(dealt(S, foe(S, 'crab'))).toBeCloseTo(114);
  S = quiet('shoal');
  const e = foe(S);
  expect(dealt(S, e)).toBeCloseTo(100);
  for (let i = 0; i < 9; i++) foe(S);
  expect(dealt(S, e)).toBeCloseTo(125);
  S = quiet('limpet');
  const f = foe(S);
  for (let i = 0; i < 40; i++) S.hit(f, 1, { proc: 1 });
  expect(dealt(S, f, 1)).toBeCloseTo(130);
  S = quiet('icepick');
  const g = foe(S);
  g.frozen = 1;
  expect(dealt(S, g)).toBeCloseTo(130);
});

test('Rust Spores spread, the Wake breaks and the Spear picks the toughest', () => {
  let S = quiet('spores');
  const a = foe(S),
    b = foe(S);
  S.corrode(a, a);
  a.hp = 1;
  S.hit(a, 10, { proc: 0 });
  expect(b.dots.length).toBe(1);
  S = quiet('wake');
  const far = foe(S, 'mortar', 5);
  for (let i = 0; i < 8; i++) {
    const e = foe(S);
    e.hp = 1;
    S.hit(e, 10, { proc: 0 });
  }
  run(S, 0.3);
  expect(far.hp).toBeLessThan(1e6 - S.p.s.dmg * 5);
  S = quiet('spear');
  const weak = foe(S),
    tough = foe(S, 'shellback', 6);
  weak.hp = 500;
  run(S, 0.1);
  expect(weak.hp).toBe(500);
  expect(tough.hp).toBeLessThan(1e6);
});

test('Bosun’s Whistle wears off', () => {
  const S = quiet('whistle'),
    spd = S.p.s.spd;
  S.ping();
  expect(S.p.s.spd).toBeCloseTo(spd * 1.2);
  S.swarm = null;
  S.p.hp = S.p.maxHp = 1e6;
  run(S, 8.2);
  expect(S.p.s.spd).toBeCloseTo(spd);
});
