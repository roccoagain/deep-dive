// One worker: plays the runs it is sent, one at a time, and sends back how each went. Started by run.ts.
import type { ClassId, DiffId, EnemyId } from '../src/types';
import { Diary, type DiveLog } from '../src/diary';
import { Bot, loadGame, type Game } from './bot';
import type { Limits } from './human';
import { change, type Changes } from './knobs';
import type { Trim } from './style';
import { STYLES } from './styles';

export interface Job {
  cls: ClassId;
  diff: DiffId;
  seed: number;
  crew: number;
  /** One of the diver's in styles/, or the crewmates' brain. */
  style: string;
  /** Instead of the style's own, while tuning. */
  trim?: Trim;
  limits: Limits | null;
  /** Numbers of the game to play with instead of its own, see knobs.ts. */
  set?: Changes;
  /** Fight this boss with a fixed build instead of playing a dive, and never die. */
  boss?: EnemyId;
  /** Also make a fingerprint of everything that happens, which is slower. */
  print?: boolean;
}
export interface Result extends Job {
  over: 'dead' | 'won' | 'timeout';
  stage: number;
  time: number;
  steps: number;
  items: number;
  level: number;
  killer?: string;
  /** Against a boss: seconds to kill it, and full health bars lost. */
  kill?: number;
  took?: number;
  /** The fight was called off first, so killing it takes longer than that. */
  unbeaten?: boolean;
  hash?: number;
  /** What happened along the way. Not for boss fights. */
  log?: DiveLog;
}
const dt = 1 / 60;
/** Seconds after which a boss fight is called off. */
const LONGEST = 480;

// Every plain value on everything in play, to the last bit.
class Print {
  value = 0;
  private f = new Float64Array(1);
  private i = new Int32Array(this.f.buffer);
  num(v: number) {
    this.f[0] = v;
    this.value = Math.imul(this.value ^ this.i[0]!, 16777619);
    this.value = Math.imul(this.value ^ this.i[1]!, 16777619) ^ (this.value >>> 13);
  }
  str(s: string) {
    for (let i = 0; i < s.length; i++) this.value = Math.imul(this.value ^ s.charCodeAt(i), 16777619);
  }
  obj(o: object) {
    for (const [k, v] of Object.entries(o).sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      if (!v || (typeof v !== 'number' && typeof v !== 'string' && v !== true)) continue;
      this.str(k);
      if (typeof v === 'number') this.num(v);
      else if (v !== true) this.str(v);
    }
  }
}

function dive(G: Game, job: Job): Result {
  const { cls, diff, seed } = job,
    others = (Object.keys(G.CLASSES) as ClassId[]).filter(c => c !== cls),
    S = new G.Sim({ cls, diff, seed, crew: others.slice(0, job.crew) }),
    bot = new Bot(S, G, job.limits, seed, STYLES[cls][job.style], job.trim),
    diary = new Diary(S),
    print = job.print ? new Print() : null;
  let steps = 0;
  while (!S.over && S.time < 5400) {
    const I = bot.act(dt);
    S.step(dt, I);
    diary.step(I, dt);
    if (print) {
      for (const e of S.events) print.obj(e);
      if (steps % 30 === 0)
        for (const L of [S.team, S.enemies, S.shots, S.zones, S.picks, S.things, [S, S.beacon, { gas: S.gas.total }]])
          for (const o of L) print.obj(o);
    }
    steps++;
    S.events.length = 0;
  }
  return {
    ...job,
    over: S.over || 'timeout',
    stage: S.stage + 1,
    time: Math.round(S.time),
    steps,
    items: S.me.itemOrder.length,
    level: S.me.level,
    killer: S.killer,
    hash: print?.value,
    log: diary.finish(),
  };
}

/** Boss after boss with a typical build for that point, healed every step, to see how long it takes and how much it hurts. */
function duel(G: Game, job: Job & { boss: EnemyId }): Result {
  const { cls, diff, seed, boss } = job,
    last = boss === 'bathyarch',
    S = new G.Sim({ cls, diff, seed }),
    p = S.me;
  S.pressTime = last ? 1050 : 500;
  S.stage = last ? 4 : 2;
  S.loadStage(last ? 'hadal' : 'wreck', []);
  while (p.level < (last ? 9 : 6)) S.gainXp(50);
  const L = G.ITEM_IDS.filter(i => G.ITEMS[i].t < 2 && !['lung', 'heart', 'glass'].includes(i));
  let k = seed * 131 + boss.length * 7;
  for (let n = 0; n < (last ? 18 : 9); n++) {
    k = (k * 1103515245 + 12345) % 2147483648;
    S.give(L[(k >> 8) % L.length]!);
  }
  S.calc();
  p.hp = p.maxHp;
  const spawn = S.spawn.bind(S);
  S.spawn = (t, x, z, o = {}) => (o.event && G.ENEMIES[t].boss ? spawn(boss, x, z, { ...o, elite: null }) : spawn(t, x, z, o));
  const bot = new Bot(S, G, job.limits, seed, STYLES[cls][job.style], job.trim);
  p.x = S.map.beacon.x + 5;
  p.z = S.map.beacon.z + 2;
  S.startBeacon();
  let took = 0,
    won = false,
    from = -1,
    steps = 0;
  while (S.time < LONGEST && !S.over) {
    const e = S.beacon.bosses?.[0];
    if (e && from < 0) from = S.time;
    if (e?.dead) {
      won = true;
      break;
    }
    const I = bot.act(dt, false);
    p.hp = p.maxHp;
    S.step(dt, I);
    S.events.length = 0;
    took += Math.max(0, p.maxHp - p.hp) / p.maxHp;
    steps++;
  }
  return {
    ...job,
    over: S.over || 'timeout',
    stage: S.stage + 1,
    time: Math.round(S.time),
    steps,
    items: p.itemOrder.length,
    level: p.level,
    kill: S.time - from,
    unbeaten: !won,
    took,
  };
}

const G = await loadGame(process.argv[2]!);
process.on('message', (job: Job) => {
  change(G, job.set);
  process.send!(job.boss ? duel(G, job as Job & { boss: EnemyId }) : dive(G, job));
});
process.send!('ready');
