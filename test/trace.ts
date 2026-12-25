// Drives a seeded run and hashes everything the simulation does. The fixture in golden.json was
// recorded from an earlier build, so a match means the game still plays as it did then.

/** The modules a run needs. Loosely typed on purpose: the original JavaScript is passed in here too. */
export interface Game {
  [module: string]: any;
}

const hasher = () => {
  let h = 0x811c9dc5;
  return {
    add(s: string) {
      for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    },
    get value() {
      return (h >>> 0).toString(16).padStart(8, '0');
    },
  };
};

// Plain values only, keys sorted, and "not set" the same as 0, false, null or empty. The multipliers in ONES
// were left unset by the original until first used, which it read as 1.
const ONES = new Set(['mul', 'hold', 'hurry']);
const flat = (o: Record<string, unknown>): string =>
  Object.keys(o)
    .sort()
    .map(k => {
      const v = o[k];
      if (!v || typeof v === 'function' || (v === 1 && ONES.has(k))) return '';
      if (Array.isArray(v))
        return v.length === 0
          ? ''
          : `${k}=${v.map(q => (q && typeof q === 'object' ? (Array.isArray(q) ? q.join(':') : '#') : q || 0))}`;
      return typeof v === 'object' ? '' : `${k}=${v === true ? 1 : v}`;
    })
    .filter(Boolean)
    .join(',');

export const CLASS_IDS = ['anchor', 'plume', 'marlin', 'brood', 'mako'];
const BIOMES = ['shelf', 'kelp', 'ruins', 'wreck', 'vents', 'glass', 'whale', 'hadal'];
const PRESS = ['alt', 'util', 'spec'];

export function trace(G: Game, cls: string, seed: number, steps: number) {
  const ix = CLASS_IDS.indexOf(cls),
    crew = seed % 2 ? [1, 2, 3].map(k => CLASS_IDS[(ix + k * 2) % CLASS_IDS.length]) : [],
    S = new G.Sim({ cls, seed, diff: ['shallows', 'open', 'crush'][seed % 3], crew }),
    moba = new G.Moba(),
    R = G.rng(seed + 1000),
    I: Record<string, unknown> = { mx: 0, mz: 0, ax: 0, az: 0, altT: 1, utilT: 1, specT: 1 },
    h = hasher(),
    marks: string[] = [],
    seen = new Set<string>(),
    foes = Object.keys(G.ENEMIES).filter(k => k !== 'coilseg' && k !== 'gazer'), // the great eye has its own test
    elites = [null, ...Object.keys(G.ELITES)],
    items = G.ITEM_IDS,
    dt = 1 / 60;
  let goal = { x: 0, z: 0 },
    biome = seed % 8,
    next = 0;
  for (let i = 0; i < steps; i++) {
    const me = S.me;
    if (!S.over) {
      if (i % 90 === 0) {
        const q = S.map.randFloor(R, 1);
        goal = R() < 0.5 && S.nearThing ? S.nearThing : q;
        moba.order(S, goal.x, goal.z, false);
      }
      if (i % 200 === 100) {
        const id = foes[next++ % foes.length],
          s = S.spawnPoint(me, 5, 12) || S.map.spawn;
        S.spawn(id, s.x, s.z, { elite: elites[next % elites.length] });
      }
      if (i % 240 === 0) S.give(items[(i / 240) % items.length]);
      if (i % 300 === 50) {
        me.gold += 500;
        const t = S.things[Math.floor(R() * S.things.length)];
        if (t && !t.used && t.kind !== 'gate' && t.kind !== 'beacon') S.open(t, Math.floor(R() * 3));
      }
      if (i % 900 === 400 && S.beacon.state === 'idle') S.startBeacon();
      if (i % 1000 === 700) S.quake();
      if (i % 1800 === 1799) {
        S.openGates();
        biome++;
        S.takeGate({
          dest: biome % 8 ? 'next' : 'deeper',
          biome: BIOMES[biome % 8],
          mods: [Object.keys(G.MODS)[biome % 7]],
        });
      }
      // Mostly kept alive, so late fights are covered; sometimes left to go down.
      if (i % 2400 < 2000) for (const q of S.team) if (!q.dead && q.hp < q.maxHp * 0.4) q.hp = q.maxHp;
      const t = moba.target || moba.foe || goal;
      I.altHold = i % 100 < 50;
      moba.drive(S, I, { x: t.x, z: t.z }, i % 50 < 10, i % 400 < 60, dt);
      if (i % 25 === 0) I[PRESS[Math.floor(R() * 3)]!] = true;
      if (i % 70 === 0) I.use = true;
      if (i % 600 === 0) I.sonar = true;
      me.hover = i % 3 ? { x: t.x, z: t.z } : null;
    }
    S.step(dt, I);
    for (const e of S.events) {
      seen.add(e.t);
      h.add(flat(e));
    }
    S.events.length = 0;
    if (i % 20 === 0) {
      for (const L of [S.team, S.enemies, S.shots, S.zones, S.picks, S.things]) for (const o of L) h.add(flat(o));
      h.add(flat(S) + flat(S.beacon) + S.gas.total);
    }
    if (i % 600 === 599) marks.push(h.value);
  }
  return {
    marks,
    seen: [...seen].sort(),
    kills: S.kills as number,
    stage: S.stage as number,
    over: S.over as string | null,
  };
}

/** Beacon to boss to overcharge to the way out, then a second run that ends in death. */
export function endings(G: Game, seed: number) {
  const h = hasher(),
    seen = new Set<string>(),
    out: string[] = [];
  for (const mode of ['win', 'die']) {
    const S = new G.Sim({ cls: 'anchor', seed, crew: ['mako', 'brood'] }),
      I = { mx: 0, mz: 0, ax: 1, az: 1, fire: true };
    if (mode === 'die') S.give('lung');
    for (let i = 0; i < 4500 && !(S.over && i % 600 === 0); i++) {
      const me = S.me,
        B = S.map.beacon;
      if (!S.over && mode === 'win') {
        for (const q of S.team) if (!q.dead) q.hp = q.maxHp;
        me.x = B.x + 2;
        me.z = B.z;
        if (i === 10) S.startBeacon();
        if (i === 400) for (const e of [...S.enemies]) if (e.boss) S.hit(e, 1e7);
        if (i > 400 && S.beacon.state === 'charging') S.beacon.charge += 0.2;
        if (S.beacon.state === 'done' && i < 2500) {
          S.open(S.things[0], 0);
          S.beacon.over = 15;
        }
        if (i === 3600) S.takeGate({ dest: 'surface', mods: [] });
      } else if (!S.over && i > 200 && i % 150 === 0)
        for (const q of i < 900 ? [S.team[1]] : S.team) {
          q.inv = 0;
          S.as(q, () => S.hurt(1e6, S.enemies[0] ?? null));
          S.as(q, () => S.hurt(1e6, S.enemies[0] ?? null));
        }
      S.step(1 / 60, I);
      for (const e of S.events) {
        seen.add(e.t);
        h.add(flat(e));
      }
      S.events.length = 0;
      if (i % 20 === 0) for (const L of [S.team, S.enemies, S.things]) for (const o of L) h.add(flat(o));
    }
    out.push(`${mode}:${S.over}:${S.killer}:${h.value}`);
  }
  return { out, seen: [...seen].sort() };
}
