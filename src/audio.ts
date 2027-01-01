// All sound is synthesized here: short effects keyed to game events, and music that thickens as the fight does.
import { Music, makeRoom } from './music';
import type { BiomeId, EventOf, EventType, GameEvent } from './types';
// All of these are made together by startAudio; until then only the ac checks run.
let ac!: AudioContext,
  master: DynamicsCompressorNode,
  allyG: GainNode,
  curG: GainNode,
  sfxG: GainNode,
  musG: GainNode,
  noise: AudioBuffer,
  echo: DelayNode;
/** Each effect plays a touch higher or lower every time, so repeats do not sound stamped out. */
let bend = 1;
/** The mood asked for last, for when the sound starts later. */
let now: [BiomeId, number, boolean, number?] = ['shelf', 0.12, false];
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
  musG.connect(master);
  // the music mostly lives in the room; effects only send their echoes there
  const room = makeRoom(ac),
    wet = ac.createGain(),
    send = ac.createGain();
  wet.gain.value = 1.1;
  send.gain.value = 0.3;
  musG.connect(wet);
  wet.connect(room);
  send.connect(room);
  room.connect(master);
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
  el.connect(send);
  noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  setVol('sfx', vol.sfx);
  setVol('music', vol.music);
  music = new Music(ac, musG);
  music.set(...now);
  setInterval(tick, 60);
}
function tone(f0: number, f1: number, t: number, v: number, type: OscillatorType = 'square', o: ToneOpts = {}) {
  const n = ac.currentTime + (o.at || 0),
    g = ac.createGain(),
    s = ac.createOscillator();
  s.type = type;
  s.frequency.setValueAtTime(Math.max(20, f0 * bend), n);
  s.frequency.exponentialRampToValueAtTime(Math.max(20, f1 * bend), n + t);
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
  b.frequency.setValueAtTime(f0 * bend, n);
  b.frequency.exponentialRampToValueAtTime(Math.max(30, f1 * bend), n + t);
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
  shot: e => {
    if (e.kind === 'rivet')
      return gate('riv', 0.045) && (tone(r(330, 380) + (e.hot ? 160 : 0), 90, 0.07, 0.11), hiss(3400, 900, 0.05, 0.12));
    if (e.kind === 'breach') {
      boom(0.7);
      return tone(700, 70, 0.22, 0.24, 'sawtooth', { echo: 1 });
    }
    return gate('fl', 0.05) && (tone(280, 520, 0.12, 0.12, 'triangle'), hiss(700, 1500, 0.1, 0.08));
  },
  overclock: () => tone(110, 880, 0.5, 0.2, 'sawtooth', { echo: 1 }),
  torch: () => gate('to', 0.09) && hiss(r(2600, 3400), 1500, 0.14, 0.09, 1.2),
  ignite: () => gate('ig', 0.07) && (hiss(700, 4200, 0.16, 0.15, 1.1), tone(r(200, 260), 520, 0.1, 0.05, 'triangle')),
  fizzle: () => gate('fi', 0.12) && hiss(2600, 300, 0.3, 0.06, 1.2),
  meltdown: () => {
    boom(0.9);
    hiss(300, 5200, 0.9, 0.36, 0.8, 'bandpass', { echo: 1 });
    tone(90, 520, 0.8, 0.22, 'sawtooth', { echo: 1 });
  },
  burnout: () => hiss(3200, 160, 0.8, 0.24, 1, 'bandpass', { echo: 1 }),
  flare: () => (hiss(900, 5200, 0.35, 0.2, 1.1), tone(180, 620, 0.2, 0.1, 'triangle')),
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
  quake: () => {
    boom(1.3);
    hiss(120, 900, 1.6, 0.3, 0.7);
  },
  rumble: () => {
    hiss(60, 190, 3.4, 0.5, 0.8, 'lowpass');
    tone(38, 62, 3.4, 0.3, 'sine');
    for (let i = 0; i < 5; i++) hiss(r(300, 700), 120, 0.12, 0.1 + i * 0.03, 1, 'bandpass', { at: 0.5 + i * 0.6 });
  },
  erupt: () => {
    boom(1.5);
    hiss(2600, 90, 2.6, 0.4, 0.6, 'lowpass', { echo: 1 });
  },
  steam: () => gate('st', 0.1) && hiss(r(3200, 4200), 1900, 0.34, 0.13, 0.9),
  peril: e => {
    switch (e.k) {
      case 'swell':
        hiss(140, 900, 2.6, 0.3, 0.7, 'lowpass');
        hiss(900, 160, 3.4, 0.4, 0.7, 'lowpass', { at: 2.4 });
        return tone(70, 110, 2.4, 0.2, 'sine');
      case 'bump':
        return gate('bu', 0.08) && (hiss(700, 150, 0.14, 0.3, 1), tone(160, 60, 0.12, 0.25, 'triangle'));
      case 'crack':
        hiss(1400, 300, 0.25, 0.3, 1.2);
        return tone(90, 50, 1, 0.22, 'sawtooth');
      case 'crash':
      case 'thud':
        boom(e.k === 'thud' ? 1.1 : 0.8);
        return hiss(700, 120, 0.7, 0.4, 0.8, 'lowpass');
      case 'tick':
        for (let i = 0; i < 6; i++) tone(1500, 1500, 0.04, 0.14, 'square', { at: [0, 0.3, 0.55, 0.72, 0.84, 0.92][i]! });
        return;
      case 'boom':
        return boom(1.2);
      case 'hum':
        tone(660, 990, 2.2, 0.1, 'sine', { echo: 1 });
        return tone(663, 1320, 2.2, 0.06, 'triangle');
      case 'sing':
        hiss(5200, 2400, 0.5, 0.2, 1);
        return tone(1320, 1310, 1.6, 0.12, 'sine', { echo: 1 });
      case 'shadow':
        return tone(420, 90, 2.3, 0.14, 'sine');
    }
  },
  snap: () => {
    hiss(6000, 700, 0.1, 0.45, 1.4);
    tone(1100, 90, 0.12, 0.3, 'square');
  },
  spike: () => gate('sp', 0.05) && (tone(r(1500, 1900), 700, 0.08, 0.12, 'triangle'), hiss(4200, 1800, 0.07, 0.12, 2)),
  split: () => {
    hiss(5200, 1200, 0.3, 0.3, 1.4);
    tone(1900, 500, 0.25, 0.14, 'triangle', { echo: 1 });
  },
  grip: e => (e.off ? hiss(1200, 300, 0.16, 0.25, 1) : (hiss(500, 1100, 0.14, 0.3, 2), tone(200, 120, 0.15, 0.2, 'sawtooth'))),
  site: () => {
    tone(520, 780, 0.3, 0.12, 'triangle', { echo: 1 });
  },
  heave: () => tone(120, 340, 0.25, 0.2, 'sawtooth'),
  latch: () => gate('la', 0.05) && (tone(900, 300, 0.05, 0.12), hiss(3200, 1200, 0.05, 0.12, 2)),
  crack: () => (hiss(4200, 900, 0.12, 0.34, 1.6), tone(1500, 220, 0.09, 0.2, 'square'), tone(140, 60, 0.2, 0.3, 'triangle')),
  callhome: () => {
    tone(880, 1320, 0.09, 0.12, 'square');
    tone(1320, 990, 0.16, 0.12, 'square', { at: 0.09, echo: 1 });
  },
  rip: e =>
    gate('rip', 0.03) &&
    (hiss(r(1800, 2600), 400, 0.12 + 0.1 * e.k, 0.18 + 0.2 * e.k, 1.4), tone(300 - 120 * e.k, 60, 0.16, 0.1 + 0.16 * e.k, 'sawtooth')),
  claw: e => (hiss(300, 1500, 0.13, 0.24, 1.6), e.n && tone(170, 60, 0.12, 0.26, 'triangle')),
  crown: () => {
    for (let i = 0; i < 7; i++) tone(260 + i * 70, 340 + i * 90, 0.07, 0.1, 'square', { at: i * 0.055 });
  },
  kingup: () => {
    boom(1.2);
    tone(70, 210, 0.5, 0.3, 'sawtooth', { echo: 1 });
  },
  kingdown: () => (hiss(2400, 300, 0.3, 0.26, 1.2), tone(300, 90, 0.3, 0.16, 'square')),
  dash: () => hiss(400, 2600, 0.2, 0.24, 1.4),
  swing: () => {
    tone(90, 130, 0.1, 0.08, 'triangle');
    hiss(240, 1300, 0.17, 0.32, 1.6, 'bandpass', { at: 0.09 });
  },
  punch: () => gate('pu', 0.05) && hiss(700, 300, 0.06, 0.14, 2),
  windup: () => {
    tone(110, 260, 0.2, 0.12, 'triangle');
    hiss(260, 1500, 0.12, 0.26, 1.6, 'bandpass', { at: 0.17 });
  },
  thud: e => {
    const k = Math.min(1, 0.7 + e.n * 0.1);
    tone(150, 38, 0.2, 0.42 * k, 'sine');
    tone(420, 250, 0.09, 0.1 * k, 'triangle', { echo: 1 });
    hiss(1500, 180, 0.1, 0.26 * k, 0.8, 'lowpass');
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
  gear: () => [392, 587].forEach((f, i) => tone(f, f, 0.24, 0.1, 'triangle', { at: i * 0.09, echo: 1 })),
  charge: () => tone(260, 130, 0.3, 0.14, 'triangle'),
  seep: () => {
    hiss(5200, 900, 0.6, 0.2, 1.5);
    tone(1900, 900, 0.5, 0.07, 'triangle', { echo: 1 });
  },
  swell: () => hiss(300, 1800, 0.55, 0.34, 0.8, 'lowpass'),
  hush: () => tone(620, 600, 1.2, 0.06, 'sine', { echo: 1 }),
  ink: () => {
    hiss(700, 120, 0.7, 0.3, 0.8, 'lowpass');
    tone(160, 60, 0.4, 0.14, 'sine');
  },
  bite: () => tone(700, 1300, 0.09, 0.07, 'triangle'),
  ready: e => e.i > 1 && tone(990, 1320, 0.07, 0.035, 'triangle'),
  sonar: () => {
    tone(1180, 1140, 1.1, 0.16, 'sine', { echo: 1 });
  },
  // something answers, lower and longer the more it has heard
  swarm: e => {
    tone(150 - e.loud * 14, 58, 0.9 + e.loud * 0.2, 0.16 + e.loud * 0.04, 'sawtooth', { echo: 1, a: 0.3 });
    hiss(500, 120, 0.8, 0.14 + e.loud * 0.04, 0.8, 'lowpass');
  },
  horde: () => {
    tone(70, 44, 2.2, 0.34, 'sawtooth', { echo: 1, a: 0.6 });
    hiss(160, 700, 2.4, 0.26, 0.7);
    [0, 0.5, 1].forEach(at => tone(96, 40, 0.3, 0.4, 'sine', { at }));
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
  curse: () => {
    [147, 156, 220].forEach((f, i) => tone(f, f * 0.94, 1.8, 0.12, 'sawtooth', { at: i * 0.09, echo: 1 }));
    boom(0.6);
  },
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
    if (e.n) {
      tone(r(900, 1100), 300, 0.06, 0.1, 'sawtooth');
      tone(e.end ? 200 : 240, 60, e.end ? 0.16 : 0.08, e.end ? 0.32 : 0.18, 'sine');
    }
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
  shatter: () =>
    gate('sh', 0.04) &&
    (hiss(7000, 1800, 0.3, 0.34, 1.4), tone(2600, 700, 0.22, 0.12, 'triangle', { echo: 1 }), boom(0.4)),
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
  hatch: () => gate('ha', 0.06) && (tone(700, 1300, 0.09, 0.09, 'triangle'), hiss(2600, 900, 0.06, 0.08, 2)),
  sling: () => gate('sl', 0.05) && (hiss(500, 2400, 0.09, 0.16, 2), tone(260, 150, 0.07, 0.1, 'triangle')),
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
    else if (k === 'toll')
      [
        [1, 2.4, 0.2],
        [1.19, 1.8, 0.1],
        [2.01, 1.2, 0.09],
        [2.74, 0.7, 0.05],
      ].forEach(([m, t, v]) => tone(196 * m!, 194 * m!, t!, v!, 'sine', { echo: 1 }));
    else if (k === 'beam') tone(130, 520, 1.1, 0.2, 'sawtooth', { echo: 1 });
  },
};
export function sfx(e: GameEvent | { t: 'ui'; al?: undefined }) {
  if (!ac || ac.state !== 'running') return;
  const f = S[e.t as keyof typeof S] as ((e: unknown) => unknown) | undefined;
  if (!f) return;
  curG = e.al && !LOUD.has(e.t) ? allyG : sfxG;
  bend = e.t === 'ui' ? 1 : r(0.94, 1.06);
  try {
    f(e);
  } catch {}
  curG = sfxG;
}
const LOUD = new Set<EventType>(['down', 'raised', 'gone', 'died', 'kill']);
export const ui = () => sfx({ t: 'ui' });

// ---------- music ----------
let music: Music | null = null;
export function mood(biome: BiomeId, h: number, b: boolean, fury = 0) {
  now = [biome, h, b, fury];
  music?.set(biome, h, b, fury);
}
function tick() {
  if (ac.state === 'running') music?.advance(ac.currentTime + 0.25);
}
export function pauseAudio(p: boolean) {
  if (!ac) return;
  if (p) musG.gain.setTargetAtTime(vol.music * 0.2, ac.currentTime, 0.1);
  else setVol('music', vol.music);
}
