// All sound is synthesized here: short effects keyed to game events, and music that thickens as the fight does.
import type { BiomeId, EventOf, EventType, GameEvent } from './types';
// All of these are made together by startAudio; until then only the ac checks run.
let ac!: AudioContext,
  master: DynamicsCompressorNode,
  allyG: GainNode,
  curG: GainNode,
  sfxG: GainNode,
  musG: GainNode,
  noise: AudioBuffer,
  echo: DelayNode,
  lp: BiquadFilterNode;
const last: Record<string, number> = {};
/** at: seconds from now. a: attack time. */
interface ToneOpts {
  at?: number;
  a?: number;
  echo?: 1;
}
const vol = { sfx: 0.7, music: 0.5 };
export function setVol(k: 'sfx' | 'music', v: number) {
  vol[k] = v;
  if (!ac) return;
  (k === 'sfx' ? sfxG : musG).gain.setTargetAtTime(v * (k === 'sfx' ? 0.8 : 0.55), ac.currentTime, 0.05);
}
export function startAudio() {
  if (ac) {
    ac.resume?.();
    return;
  }
  try {
    ac = new (window.AudioContext || window.webkitAudioContext)();
  } catch {
    return;
  }
  master = ac.createDynamicsCompressor();
  master.threshold.value = -16;
  master.ratio.value = 6;
  master.connect(ac.destination);
  sfxG = ac.createGain();
  musG = ac.createGain();
  sfxG.connect(master);
  allyG = ac.createGain();
  allyG.gain.value = 0.28;
  allyG.connect(sfxG);
  curG = sfxG;
  lp = ac.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 900;
  musG.connect(lp);
  lp.connect(master);
  echo = ac.createDelay(1);
  echo.delayTime.value = 0.33;
  const fb = ac.createGain();
  fb.gain.value = 0.38;
  const el = ac.createBiquadFilter();
  el.type = 'lowpass';
  el.frequency.value = 1400;
  echo.connect(el);
  el.connect(fb);
  fb.connect(echo);
  el.connect(master);
  noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  setVol('sfx', vol.sfx);
  setVol('music', vol.music);
  nextT = ac.currentTime + 0.1;
  setInterval(tick, 60);
}
function tone(f0: number, f1: number, t: number, v: number, type: OscillatorType = 'square', o: ToneOpts = {}) {
  const n = ac.currentTime + (o.at || 0),
    g = ac.createGain(),
    s = ac.createOscillator();
  s.type = type;
  s.frequency.setValueAtTime(Math.max(20, f0), n);
  s.frequency.exponentialRampToValueAtTime(Math.max(20, f1), n + t);
  g.gain.setValueAtTime(0, n);
  g.gain.linearRampToValueAtTime(v, n + (o.a || 0.003));
  g.gain.exponentialRampToValueAtTime(0.0008, n + t);
  s.connect(g);
  g.connect(curG);
  if (o.echo) g.connect(echo);
  s.start(n);
  s.stop(n + t + 0.02);
}
function hiss(
  f0: number,
  f1: number,
  t: number,
  v: number,
  q = 1,
  type: BiquadFilterType = 'bandpass',
  o: ToneOpts = {},
) {
  const n = ac.currentTime + (o.at || 0),
    g = ac.createGain(),
    s = ac.createBufferSource(),
    b = ac.createBiquadFilter();
  s.buffer = noise;
  b.type = type;
  b.Q.value = q;
  b.frequency.setValueAtTime(f0, n);
  b.frequency.exponentialRampToValueAtTime(Math.max(30, f1), n + t);
  g.gain.setValueAtTime(v, n);
  g.gain.exponentialRampToValueAtTime(0.0008, n + t);
  s.connect(b);
  b.connect(g);
  g.connect(curG);
  if (o.echo) g.connect(echo);
  s.start(n, Math.random() * 0.5);
  s.stop(n + t + 0.02);
}
const r = (a: number, b: number) => a + Math.random() * (b - a),
  /** At most one sound of a kind every t seconds. */
  gate = (k: string, t: number) => {
    const n = ac.currentTime;
    if (n - (last[k] || 0) < t) return false;
    last[k] = n;
    return true;
  };
const boom = (v = 1) => {
  tone(150, 32, 0.4, 0.5 * v, 'sine');
  hiss(1400, 90, 0.38, 0.42 * v, 0.6, 'lowpass');
};
type Sounds = { [K in EventType]?: (e: EventOf<K>) => unknown };
const S: Sounds & { ui(): void } = {
  shot: e =>
    e.kind === 'rivet'
      ? gate('riv', 0.045) && (tone(r(330, 380) + (e.spin || 0) * 160, 90, 0.07, 0.13), hiss(3400, 900, 0.05, 0.14))
      : gate('fl', 0.05) && (tone(280, 520, 0.12, 0.12, 'triangle'), hiss(700, 1500, 0.1, 0.08)),
  hit: e => {
    if (e.dot) return gate('dot', 0.12) && tone(r(700, 900), 500, 0.03, 0.02, 'triangle');
    if (e.crit) return gate('crit', 0.06) && (tone(1250, 620, 0.1, 0.1), hiss(4200, 1500, 0.06, 0.12));
    gate('hit', 0.035) && hiss(r(1500, 2300), 500, 0.05, 0.1);
  },
  kill: e =>
    gate('kill', 0.05) &&
    (e.boss
      ? (boom(1.5),
        tone(420, 40, 1.8, 0.35, 'sawtooth', { echo: 1 }),
        hiss(3000, 60, 1.6, 0.5, 0.5, 'lowpass', { echo: 1 }))
      : (tone(r(200, 260), 50, 0.18, 0.2), hiss(1600, 200, 0.16, 0.2))),
  blast: e => gate('boom', 0.07) && boom(Math.min(1, 0.35 + e.r * 0.14)),
  detonate: () => tone(900, 1800, 0.07, 0.14),
  overclock: () => {
    tone(110, 880, 0.5, 0.2, 'sawtooth', { echo: 1 });
  },
  quake: () => {
    boom(1.3);
    hiss(120, 900, 1.6, 0.3, 0.7);
  },
  site: () => {
    tone(520, 780, 0.3, 0.12, 'triangle', { echo: 1 });
  },
  steam: () => {
    hiss(5200, 900, 0.55, 0.34, 0.8);
  },
  lob: () => hiss(500, 1500, 0.14, 0.16, 2),
  magnet: () => tone(90, 260, 0.7, 0.16, 'sawtooth'),
  clamp: () => {
    tone(420, 90, 0.16, 0.26, 'square');
    boom(0.6);
  },
  brace: () => tone(300, 520, 0.2, 0.2, 'triangle', { echo: 1 }),
  bracepop: e => boom(0.6 + 0.4 * e.k),
  heave: () => tone(120, 340, 0.25, 0.2, 'sawtooth'),
  gey: () => hiss(200, 900, 0.55, 0.18, 1),
  geyser: () => {
    boom(0.7);
    hiss(900, 3000, 0.6, 0.3, 0.9);
  },
  wire: () => {
    tone(1400, 500, 0.2, 0.16, 'square');
    hiss(3000, 6000, 0.2, 0.14, 2);
  },
  surge: () => tone(240, 1300, 0.35, 0.2, 'sawtooth', { echo: 1 }),
  frenzy: () => {
    tone(500, 900, 0.1, 0.16, 'square');
    tone(700, 1200, 0.22, 0.14, 'square');
  },
  huddle: () => {
    tone(260, 180, 0.18, 0.2, 'triangle');
    hiss(900, 400, 0.2, 0.16, 2);
  },
  dash: () => hiss(400, 2600, 0.2, 0.24, 1.4),
  swing: () => hiss(300, 1100, 0.16, 0.24, 2),
  punch: () => gate('pu', 0.05) && hiss(700, 300, 0.06, 0.14, 2),
  windup: () => tone(110, 260, 0.28, 0.12, 'triangle'),
  thud: e => {
    tone(170, 60, 0.12, 0.3, 'sine');
    hiss(900, 200, 0.07, 0.16);
  },
  slam: e => {
    boom(e.big ? 1.1 : 0.75);
    tone(520, 480, 0.3, 0.06, 'triangle', { echo: 1 });
  },
  throw: () => hiss(300, 1600, 0.25, 0.22, 2),
  recall: () => {
    for (let i = 0; i < 6; i++) tone(r(1300, 1900), 1200, 0.03, 0.06, 'square', { at: i * 0.035 });
  },
  catch: () => {
    tone(220, 110, 0.12, 0.25, 'triangle');
    tone(1300, 1200, 0.15, 0.05);
  },
  maelstrom: () => {
    hiss(180, 1200, 1.4, 0.3, 3, 'bandpass', { echo: 1 });
    tone(70, 140, 1.2, 0.25, 'sine');
  },
  flask: () => gate('fk', 0.05) && (hiss(5200, 2400, 0.09, 0.13, 2), hiss(500, 1200, 0.3, 0.1, 0.8)),
  gust: () => hiss(300, 1900, 0.45, 0.4, 0.9),
  dissolve: () => hiss(1800, 300, 0.5, 0.26, 1.2, 'bandpass', { echo: 1 }),
  congeal: () => {
    for (let i = 0; i < 9; i++) tone(r(1400, 3400), r(1200, 3000), 0.4, 0.05, 'triangle', { at: i * 0.028, echo: 1 });
    hiss(6000, 3000, 0.25, 0.16, 2);
  },
  freeze: () => gate('fz', 0.1) && tone(2600, 3400, 0.14, 0.05, 'triangle'),
  arc: () => gate('arc', 0.07) && (hiss(5200, 2200, 0.08, 0.12, 3), tone(1900, 300, 0.07, 0.05, 'sawtooth')),
  zap: () => {
    hiss(5000, 700, 0.25, 0.24, 2);
    tone(1500, 90, 0.22, 0.13, 'sawtooth');
  },
  conch: () => tone(330, 326, 0.8, 0.2, 'triangle', { echo: 1 }),
  implode: () => tone(60, 560, 0.32, 0.26, 'sine'),
  net: () => hiss(2400, 900, 0.15, 0.14),
  hurt: e => gate('hurt', 0.06) && (tone(e.big ? 220 : 320, 70, 0.22, 0.32, 'sawtooth'), hiss(900, 200, 0.14, 0.24)),
  block: () => tone(1700, 1900, 0.08, 0.08, 'triangle'),
  heal: () => gate('heal', 0.3) && tone(520, 780, 0.16, 0.05, 'sine'),
  gold: () => gate('gold', 0.035) && tone(r(1500, 1800), 2300, 0.05, 0.045),
  level: () => [392, 523, 659, 784].forEach((f, i) => tone(f, f, 0.3, 0.1, 'square', { at: i * 0.07, echo: 1 })),
  item: () => [587, 880, 1175].forEach((f, i) => tone(f, f, 0.34, 0.09, 'triangle', { at: i * 0.08, echo: 1 })),
  open: () => {
    tone(180, 420, 0.14, 0.16);
    tone(523, 1046, 0.3, 0.08, 'triangle', { at: 0.1, echo: 1 });
  },
  drop: () => tone(300, 700, 0.22, 0.08, 'triangle'),
  win: () => [659, 988].forEach((f, i) => tone(f, f, 0.2, 0.1, 'square', { at: i * 0.09 })),
  lose: () => tone(300, 160, 0.3, 0.1, 'triangle'),
  poor: () => gate('poor', 0.15) && tone(170, 120, 0.13, 0.13),
  swapped: () => tone(500, 300, 0.12, 0.1),
  ready: e => e.i > 1 && tone(990, 1320, 0.07, 0.035, 'triangle'),
  sonar: () => {
    tone(1180, 1140, 1.1, 0.16, 'sine', { echo: 1 });
  },
  found: () => gate('found', 0.05) && tone(1700, 1700, 0.12, 0.04, 'sine', { echo: 1 }),
  beacon: () => {
    tone(110, 220, 1.6, 0.28, 'sawtooth', { echo: 1 });
    boom(1);
  },
  overcharge: () => {
    tone(90, 360, 1.4, 0.28, 'sawtooth', { echo: 1 });
    boom(1);
  },
  boss: () => {
    tone(62, 46, 2.2, 0.5, 'sawtooth', { echo: 1, a: 0.2 });
    hiss(300, 80, 2, 0.5, 0.8, 'lowpass');
  },
  charged: () => [262, 392, 523, 784].forEach((f, i) => tone(f, f, 0.9, 0.1, 'triangle', { at: i * 0.11, echo: 1 })),
  overpay: () => [523, 784].forEach((f, i) => tone(f, f, 0.3, 0.1, 'square', { at: i * 0.08, echo: 1 })),
  altar: () => tone(100, 55, 1.2, 0.3, 'sawtooth', { echo: 1 }),
  phase: () => {
    boom(1.3);
    tone(70, 180, 1.4, 0.3, 'sawtooth', { echo: 1 });
  },
  blackout: () => tone(400, 40, 1.6, 0.2, 'sine', { echo: 1 }),
  strike: e => {
    if (e.z.dmg && !e.z.linger) gate('st', 0.06) && (tone(200, 60, 0.16, 0.22), hiss(1000, 200, 0.12, 0.16));
  },
  armslam: () => boom(0.9),
  burst: () => gate('bu', 0.1) && hiss(500, 120, 0.3, 0.3, 0.7, 'lowpass'),
  spawn: e =>
    gate('sp', 0.25) &&
    (e.elite ? tone(150, 90, 0.5, 0.13, 'sawtooth', { echo: 1 }) : tone(120, 180, 0.14, 0.05, 'triangle')),
  revive: () => [262, 523, 1046].forEach((f, i) => tone(f, f, 0.7, 0.12, 'triangle', { at: i * 0.1, echo: 1 })),
  died: () => {
    tone(320, 38, 2, 0.4, 'sawtooth', { echo: 1 });
    hiss(1400, 60, 1.8, 0.4, 0.7, 'lowpass');
  },
  won: () =>
    [262, 330, 392, 523, 659, 784].forEach((f, i) => tone(f, f, 1.4, 0.1, 'triangle', { at: i * 0.13, echo: 1 })),
  clank: () => gate('cl', 0.06) && tone(2100, 1800, 0.06, 0.06),
  ui: () => tone(620, 760, 0.05, 0.06),
  refund: () => tone(700, 1200, 0.08, 0.07),
  cut: e => {
    hiss(1400, 4200, 0.09, 0.2, 2.2);
    if (e.n) tone(r(900, 1100), 300, 0.06, 0.1, 'sawtooth');
  },
  ripe: () => {
    tone(1760, 1760, 0.1, 0.07, 'triangle');
    tone(2640, 2640, 0.22, 0.07, 'triangle', { at: 0.07, echo: 1 });
  },
  slice: e => {
    hiss(6200, 1400, 0.16, 0.22, 2.4);
    tone(e.big ? 2200 : 1700, 2500, 0.2, 0.05, 'triangle', { echo: 1 });
    if (e.n) tone(300, 70, 0.14, 0.24, 'sawtooth');
  },
  deflect: () =>
    gate('df', 0.03) &&
    (tone(r(2300, 2800), 3300, 0.09, 0.09, 'triangle', { echo: 1 }), hiss(5000, 3000, 0.04, 0.12, 3)),
  tide: () => {
    tone(80, 640, 0.7, 0.26, 'sawtooth', { echo: 1 });
    hiss(300, 3400, 0.6, 0.3, 1);
  },
  down: () => {
    tone(440, 90, 0.9, 0.3, 'sawtooth', { echo: 1 });
    hiss(900, 120, 0.6, 0.3, 0.8, 'lowpass');
  },
  raised: () => [392, 523, 784].forEach((f, i) => tone(f, f, 0.4, 0.12, 'triangle', { at: i * 0.08, echo: 1 })),
  gone: () => tone(300, 60, 1.4, 0.2, 'sine', { echo: 1 }),
  vbolt: e =>
    gate('vb', 0.05) &&
    (hiss(e.dud ? 5200 : 4600, e.dud ? 3000 : 900, 0.07, e.dud ? 0.05 : 0.13, 3),
    !e.dud && tone(r(1300, 1700), 200, 0.07, 0.07, 'sawtooth')),
  discharge: () => {
    tone(80, 1400, 0.12, 0.2, 'sawtooth');
    hiss(6000, 300, 0.5, 0.34, 1.4, 'bandpass', { echo: 1 });
    boom(0.7);
  },
  link: () => gate('lk', 0.04) && hiss(4000, 900, 0.12, 0.13, 3),
  sky: () => gate('sky', 0.08) && (hiss(6000, 200, 0.3, 0.26, 1), tone(1100, 50, 0.24, 0.14, 'sawtooth')),
  storm: () => {
    tone(60, 40, 1.4, 0.4, 'sawtooth', { echo: 1 });
    hiss(300, 3000, 0.8, 0.24);
  },
  gut: e => gate('gut', 0.05) && (hiss(1700, 4600, 0.08, 0.2, 2.2), e.n && tone(280, 110, 0.08, 0.14, 'triangle')),
  gaff: () => {
    hiss(2600, 700, 0.12, 0.28, 1.6);
    tone(620, 180, 0.12, 0.14, 'sawtooth');
  },
  throwhook: () => {
    hiss(500, 2600, 0.22, 0.26, 1.8);
    for (let i = 0; i < 5; i++) tone(r(1500, 2100), 1300, 0.03, 0.05, 'square', { at: i * 0.035 });
  },
  hooked: () => {
    tone(300, 70, 0.22, 0.34, 'sawtooth');
    hiss(3400, 400, 0.14, 0.3);
  },
  cloak: () => gate('cl', 0.1) && (hiss(300, 1600, 0.5, 0.26, 0.9), tone(520, 1040, 0.4, 0.07, 'sine', { echo: 1 })),
  // A blade drawn over a double heartbeat: must not be mistaken for Marlin's 'ripe' or a cooldown coming back.
  prey: () =>
    gate('prey', 0.25) &&
    (hiss(2600, 7000, 0.16, 0.14, 3),
    tone(1245, 1245, 0.09, 0.09, 'square', { at: 0.05 }),
    tone(1865, 1865, 0.3, 0.09, 'triangle', { at: 0.13, echo: 1 }),
    tone(130, 60, 0.12, 0.3, 'sine', { at: 0.05 }),
    tone(130, 50, 0.18, 0.3, 'sine', { at: 0.19 })),
  mark: () => tone(1500, 260, 0.3, 0.16, 'sawtooth'),
  cull: () => {
    boom(1.2);
    hiss(5200, 300, 0.3, 0.4, 1.2);
  },
  bounty: () => {
    [784, 988, 1175, 1568].forEach((f, i) => tone(f, f, 0.3, 0.13, 'square', { at: i * 0.06, echo: 1 }));
    tone(110, 50, 0.6, 0.3, 'sawtooth');
  },
  spray: () => gate('spr', 0.04) && (boom(0.7), tone(2400, 900, 0.18, 0.1, 'square')),
  shatter: () =>
    gate('sh', 0.04) &&
    (hiss(7000, 1800, 0.3, 0.34, 1.4), tone(2600, 700, 0.22, 0.12, 'triangle', { echo: 1 }), boom(0.4)),
  ballpop: () => {
    boom(1.2);
    hiss(7000, 200, 0.5, 0.4, 1, 'bandpass', { echo: 1 });
    tone(1600, 60, 0.4, 0.2, 'sawtooth');
  },
  molt: () => gate('mo', 0.06) && tone(420, 980, 0.16, 0.11, 'square'),
  riptide: () => {
    hiss(500, 3600, 0.3, 0.32, 1.6);
    tone(260, 760, 0.26, 0.1, 'triangle');
  },
  spend: () =>
    gate('spd', 0.04) &&
    (tone(1650, 420, 0.14, 0.16, 'sawtooth'),
    hiss(5200, 700, 0.1, 0.22, 1.4),
    tone(2100, 2100, 0.16, 0.05, 'sine', { echo: 1 })),
  evis: e =>
    gate('ev', 0.03) &&
    (hiss(2200 + e.k * 130, 5200, 0.07, 0.2, 2.4), tone(900 + e.k * 60, 300, 0.05, 0.08, 'sawtooth')),
  evisend: () => {
    boom(1.1);
    hiss(6000, 300, 0.5, 0.4, 1.2, 'bandpass', { echo: 1 });
    tone(1800, 200, 0.4, 0.16, 'sawtooth', { echo: 1 });
  },
  primed: () => gate('pr', 0.06) && tone(500, 1500, 0.5, 0.06, 'sawtooth'),
  ball: () => {
    tone(90, 240, 0.5, 0.3, 'sawtooth');
    hiss(900, 5000, 0.35, 0.22, 2);
  },
  hatch: () => gate('ha', 0.06) && (tone(700, 1300, 0.09, 0.09, 'triangle'), hiss(2600, 900, 0.06, 0.08, 2)),
  sling: () => gate('sl', 0.05) && (hiss(500, 2400, 0.09, 0.16, 2), tone(260, 150, 0.07, 0.1, 'triangle')),
  sic: () => {
    tone(980, 980, 0.07, 0.12, 'square');
    tone(1300, 1300, 0.12, 0.12, 'square', { at: 0.08 });
  },
  pop: () => gate('po', 0.05) && boom(0.8),
  crash: e => gate('cr', 0.05) && boom(0.35 + e.r * 0.2),
  sfx: e => {
    const k = e.k;
    if (k === 'spit') gate('spit', 0.06) && tone(420, 190, 0.1, 0.09, 'triangle');
    else if (k === 'dart') gate('dart', 0.08) && hiss(900, 3000, 0.14, 0.12, 2);
    else if (k === 'bolt') {
      tone(700, 120, 0.16, 0.16);
      hiss(3000, 600, 0.1, 0.16);
    } else if (k === 'swell') tone(150, 420, 0.8, 0.1, 'triangle');
    else if (k === 'roar') tone(90, 60, 0.7, 0.3, 'sawtooth', { echo: 1 });
    else if (k === 'chime') tone(880, 860, 0.4, 0.07, 'sine', { echo: 1 });
    else if (k === 'beam') tone(130, 520, 1.1, 0.2, 'sawtooth', { echo: 1 });
  },
};
export function sfx(e: GameEvent | { t: 'ui'; al?: undefined }) {
  if (!ac || ac.state !== 'running') return;
  const f = S[e.t as keyof typeof S] as ((e: unknown) => unknown) | undefined;
  if (!f) return;
  curG = e.al && !LOUD.has(e.t) ? allyG : sfxG;
  try {
    f(e);
  } catch {}
  curG = sfxG;
}
const LOUD = new Set<EventType>(['down', 'raised', 'gone', 'died', 'kill']);
export const ui = () => sfx({ t: 'ui' });

// ---------- music ----------
let nextT = 0,
  step = 0,
  heat = 0,
  target = 0,
  boss = false,
  seed = 0;
const mid = (n: number) => 440 * Math.pow(2, (n - 69) / 12);
/** Root note and scale of each biome's music. */
const SC: Record<BiomeId, [root: number, scale: number[]]> = {
  shelf: [38, [0, 3, 5, 7, 10]],
  wreck: [36, [0, 2, 3, 7, 8]],
  vents: [37, [0, 1, 5, 7, 8]],
  whale: [33, [0, 3, 5, 7, 10]],
  hadal: [35, [0, 1, 4, 5, 7]],
  kelp: [40, [0, 2, 4, 7, 9]],
  ruins: [38, [0, 2, 3, 7, 9]],
  glass: [36, [0, 2, 6, 7, 11]],
};
let key = SC.shelf;
export function mood(biome: BiomeId, h: number, b: boolean) {
  key = SC[biome] || SC.shelf;
  target = h;
  boss = b;
}
const rnd = (i: number) => {
  const x = Math.sin(i * 127.1 + seed * 311.7) * 43758.5;
  return x - Math.floor(x);
};
function mt(
  f: number,
  t: number,
  v: number,
  type: OscillatorType,
  at: number,
  o: { det?: number; a?: number; echo?: 1 } = {},
) {
  const n = at,
    g = ac.createGain(),
    s = ac.createOscillator();
  s.type = type;
  s.frequency.value = f;
  if (o.det) s.detune.value = o.det;
  g.gain.setValueAtTime(0, n);
  g.gain.linearRampToValueAtTime(v, n + (o.a || 0.01));
  g.gain.exponentialRampToValueAtTime(0.0006, n + t);
  s.connect(g);
  g.connect(musG);
  if (o.echo) g.connect(echo);
  s.start(n);
  s.stop(n + t + 0.05);
}
function mh(f: number, t: number, v: number, at: number, type: BiquadFilterType = 'highpass') {
  const g = ac.createGain(),
    s = ac.createBufferSource(),
    b = ac.createBiquadFilter();
  s.buffer = noise;
  b.type = type;
  b.frequency.value = f;
  g.gain.setValueAtTime(v, at);
  g.gain.exponentialRampToValueAtTime(0.0006, at + t);
  s.connect(b);
  b.connect(g);
  g.connect(musG);
  s.start(at, Math.random() * 0.5);
  s.stop(at + t + 0.02);
}
function kick(at: number, v: number) {
  const g = ac.createGain(),
    s = ac.createOscillator();
  s.frequency.setValueAtTime(130, at);
  s.frequency.exponentialRampToValueAtTime(38, at + 0.16);
  g.gain.setValueAtTime(v, at);
  g.gain.exponentialRampToValueAtTime(0.0008, at + 0.26);
  s.connect(g);
  g.connect(musG);
  s.start(at);
  s.stop(at + 0.3);
}
function tick() {
  if (ac.state !== 'running') {
    nextT = ac.currentTime + 0.1;
    return;
  }
  heat += (target - heat) * 0.04;
  lp.frequency.setTargetAtTime(500 + heat * 4200, ac.currentTime, 0.3);
  const bpm = boss ? 132 : 104,
    sl = 60 / bpm / 4;
  if (nextT < ac.currentTime - 0.5) nextT = ac.currentTime + 0.05;
  while (nextT < ac.currentTime + 0.2) {
    const s = step % 16,
      bar = Math.floor(step / 16),
      t = nextT,
      [root, sc] = key,
      ch = [0, 0, 3, 1][bar % 4],
      n = (d: number) => {
        const k = d + ch,
          o = Math.floor(k / 5);
        return root + sc[((k % 5) + 5) % 5] + 12 * o;
      };
    if (s === 0 && bar % 2 === 0)
      for (const d of [0, 2, 4])
        for (const de of [-7, 7]) mt(mid(n(d) + 12), sl * 34, 0.05, 'sawtooth', t, { a: 1.2, det: de });
    if (
      heat > 0.15 &&
      (s % 8 === 0 || (heat > 0.4 && s % 4 === 2 && rnd(s + (bar % 4)) > 0.35) || (boss && s % 2 === 0))
    )
      mt(mid(n(0)), sl * 1.8, 0.22, 'triangle', t);
    if (heat > 0.1 && rnd((step % 64) + 900) > 0.74 - heat * 0.3)
      mt(mid(n(Math.floor(rnd(step % 64) * 6)) + 36), sl * 3, 0.04 + heat * 0.02, 'triangle', t, { echo: 1 });
    if (heat > 0.32) {
      if (s % 8 === 0 || (boss && s % 4 === 0) || (heat > 0.7 && s === 10)) kick(t, 0.5);
      if (heat > 0.5 && s % 8 === 4) mh(1700, 0.13, 0.13, t, 'bandpass');
      if (heat > 0.42 && s % 2 === 0) mh(7000, 0.035, 0.035 + (s % 4 === 2 ? 0.025 : 0), t);
    }
    if (boss && s % 4 === 3) mt(mid(n(Math.floor(rnd((step % 32) + 50) * 5)) + 24), sl * 1.4, 0.06, 'square', t);
    if (bar % 8 === 7 && s === 15) seed = Math.random() * 100;
    step++;
    nextT += sl;
  }
}
export function pauseAudio(p: boolean) {
  if (!ac) return;
  if (p) musG.gain.setTargetAtTime(vol.music * 0.2, ac.currentTime, 0.1);
  else setVol('music', vol.music);
}
