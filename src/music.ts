// The music: slow, overlapping swells with no melody and no loop. Every layer keeps its own uneven time, so the same
// moment never comes round twice. Fights add a pulse and tension underneath instead of more notes. Only a boss gets a
// theme: drums, an organ and a choir, faster and thicker the closer it is to death.
import type { BiomeId } from './types';

type Far = 'call' | 'bell' | 'groan' | 'bubbles' | 'glass';
interface Place {
  root: number;
  scale: number[];
  /** How open the swells sound, 0 to 1. */
  light: number;
  /** What can be heard far off, most likely first. */
  far: Far[];
}
const PLACES: Record<BiomeId, Place> = {
  shelf: { root: 38, scale: [0, 3, 5, 7, 10], light: 0.6, far: ['call', 'bubbles', 'glass'] },
  kelp: { root: 40, scale: [0, 2, 4, 7, 9], light: 0.7, far: ['bubbles', 'glass', 'call'] },
  ruins: { root: 38, scale: [0, 2, 3, 7, 9], light: 0.45, far: ['bell', 'groan', 'glass'] },
  wreck: { root: 36, scale: [0, 2, 3, 7, 8], light: 0.3, far: ['groan', 'bell', 'bubbles'] },
  vents: { root: 37, scale: [0, 1, 5, 7, 8], light: 0.25, far: ['groan', 'bubbles'] },
  glass: { root: 36, scale: [0, 2, 6, 7, 11], light: 0.9, far: ['glass', 'bell'] },
  whale: { root: 33, scale: [0, 3, 5, 7, 10], light: 0.4, far: ['call', 'groan'] },
  hadal: { root: 35, scale: [0, 1, 4, 5, 7], light: 0.1, far: ['groan', 'call'] },
};
const hz = (n: number) => 440 * Math.pow(2, (n - 69) / 12),
  rr = (a: number, b: number) => a + Math.random() * (b - a),
  // a swell: up slowly, down slower
  SWELL = Float32Array.from({ length: 64 }, (_, i) => Math.sin(Math.PI * Math.pow(i / 63, 0.8)) ** 2);
const swell = (v: number) => SWELL.map(q => q * v);

/** A big, dark, watery room: noise that dies away, losing its highs first. */
export function makeRoom(ac: BaseAudioContext, len = 5.5) {
  const n = Math.floor(ac.sampleRate * len),
    b = ac.createBuffer(2, n, ac.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    let y = 0;
    for (let i = 0; i < n; i++) {
      const u = i / n;
      y += (Math.random() * 2 - 1 - y) * (0.5 * Math.exp(-3.5 * u) + 0.02);
      d[i] = y * Math.exp(-5.5 * u) * Math.min(1, i / (ac.sampleRate * 0.03));
    }
  }
  const room = ac.createConvolver();
  room.buffer = b;
  return room;
}

export class Music {
  private place = PLACES.shelf;
  private target = 0;
  private boss = false;
  /** How far the boss has been beaten down, 0 to 1. */
  private fury = 0;
  private theme!: GainNode;
  private heat = 0;
  /** Everything tuned to the present place. Leaving fades it out whole, so two keys never clash. */
  private bus!: GainNode;
  private fight!: GainNode;
  private tone: BiquadFilterNode;
  private hiss: AudioBuffer;
  private at = 0;
  // when each layer next has something to do
  private pads: { next: number; note: number }[] = [];
  private sub = 0;
  private far = 0;
  private beat = 0;
  private dread = 0;
  private n = 0;
  private lastFar: Far | null = null;
  private sounding: { note: number; end: number }[] = [];
  constructor(
    private ac: BaseAudioContext,
    private out: AudioNode,
  ) {
    this.tone = ac.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.frequency.value = 1400;
    this.tone.connect(out);
    // long, and played at two uneven speeds, so its own repeat cannot be heard
    const len = ac.sampleRate * 13;
    this.hiss = ac.createBuffer(1, len, ac.sampleRate);
    const d = this.hiss.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.water(170, 0.045, 0.043, 0.61);
    this.water(420, 0.012, 0.071, 0.83);
    this.arrive(ac.currentTime);
  }
  set(biome: BiomeId, heat: number, boss: boolean, fury = 0) {
    this.target = heat;
    this.fury = boss ? fury : 0;
    if (boss !== this.boss) {
      const t = this.ac.currentTime;
      this.boss = boss;
      this.toll(t + 0.02, boss ? 0.16 : 0.2);
      this.theme.gain.setTargetAtTime(boss ? 1 : 0, t, boss ? 0.5 : 0.25);
      if (boss) {
        // the pulse starts over with the theme, a breath after the bell
        this.n = 0;
        this.beat = t + 1.1;
      }
    }
    const to = PLACES[biome] || PLACES.shelf;
    if (to === this.place) return;
    this.place = to;
    const t = this.ac.currentTime,
      old = this.bus;
    old.gain.setTargetAtTime(0, t, 1.1);
    setTimeout(() => old.disconnect(), 9000);
    this.arrive(t + 1);
  }
  /** Begin again in the present place, one layer at a time. */
  private arrive(t: number) {
    this.bus = this.ac.createGain();
    this.bus.connect(this.tone);
    this.fight = this.ac.createGain();
    this.fight.gain.value = 0;
    this.fight.connect(this.bus);
    this.theme = this.ac.createGain();
    this.theme.gain.value = this.boss ? 1 : 0;
    this.theme.connect(this.bus);
    this.sounding = [];
    this.pads = [0, 2.5, 7, 12].map(d => ({ next: t + d, note: -1 }));
    this.sub = t;
    this.far = t + rr(9, 16);
    this.beat = this.dread = t;
  }
  /** The sea itself: filtered noise that breathes. */
  private water(f: number, v: number, rate: number, speed: number) {
    const { ac } = this,
      s = ac.createBufferSource(),
      b = ac.createBiquadFilter(),
      g = ac.createGain(),
      o = ac.createOscillator(),
      depth = ac.createGain();
    s.buffer = this.hiss;
    s.loop = true;
    s.playbackRate.value = speed;
    b.type = 'lowpass';
    b.frequency.value = f;
    b.Q.value = 0.3;
    g.gain.value = v;
    o.frequency.value = rate;
    depth.gain.value = v * 0.6;
    o.connect(depth);
    depth.connect(g.gain);
    s.connect(b);
    b.connect(g);
    g.connect(this.out);
    s.start();
    o.start();
  }
  /** Schedule everything due before this time. */
  advance(until: number) {
    const now = this.ac.currentTime,
      dt = Math.max(0, Math.min(1, now - this.at));
    this.at = now;
    // danger arrives quickly and drains away slowly, so the music does not flap about as enemies come and go
    this.heat += (this.target - this.heat) * (1 - Math.exp(-dt / (this.target > this.heat ? 2 : 8)));
    const h = this.heat;
    this.tone.frequency.setTargetAtTime(1100 + this.place.light * 900 + h * 2200, now, 0.8);
    this.fight.gain.setTargetAtTime(Math.max(0, Math.min(1, (h - 0.25) * 1.9)), now, 0.6);
    // after the tab has slept, pick up from now
    const late = (t: number) => (t < now - 0.5 ? now + rr(0.05, 0.6) : t);
    for (const p of this.pads) {
      p.next = late(p.next);
      while (p.next < until) p.next += this.pad(p, p.next);
    }
    this.sub = late(this.sub);
    while (this.sub < until) {
      this.low(this.sub);
      this.sub += rr(11, 15);
    }
    this.far = late(this.far);
    while (this.far < until) {
      if (h < 0.6) this.distant(this.far);
      this.far += rr(10, 24) * (1 + h);
    }
    this.beat = late(this.beat);
    while (this.beat < until) {
      if (this.boss) this.march(this.beat);
      else if (h > 0.27) this.pulse(this.beat);
      else this.n = 0;
      this.beat += 60 / (this.boss ? 112 + 26 * this.fury : 66) / 2;
    }
    this.dread = late(this.dread);
    while (this.dread < until) {
      if (h > 0.4) this.tension(this.dread);
      this.dread += rr(5, 8);
    }
  }
  private osc(type: OscillatorType, f: number, t: number, end: number, to: AudioNode, det = 0) {
    const o = this.ac.createOscillator();
    o.type = type;
    o.frequency.value = f;
    o.detune.value = det;
    o.connect(to);
    o.start(t);
    o.stop(end);
    return o;
  }
  private pan(x: number, to: AudioNode) {
    const p = this.ac.createStereoPanner();
    p.pan.value = x;
    p.connect(to);
    return p;
  }
  /** One long swell. Returns how long until this voice's next. */
  private pad(voice: { note: number }, t: number) {
    // the theme has its own chords
    if (this.boss) return 4;
    const { ac, place } = this,
      free: number[] = [];
    this.sounding = this.sounding.filter(q => q.end > t);
    for (const oct of [12, 24])
      for (const s of place.scale) {
        const note = place.root + s + oct,
          clash = this.sounding.some(q => q.note === note || [1, 11].includes(Math.abs(q.note - note) % 12));
        if (note !== voice.note && !clash) free.push(note);
      }
    const dur = rr(13, 21);
    if (free.length) {
      const note = free[Math.floor(Math.random() * free.length)]!,
        end = t + dur,
        g = ac.createGain(),
        f = ac.createBiquadFilter(),
        top = 350 + place.light * 700 + rr(0, 350);
      voice.note = note;
      this.sounding.push({ note, end: end - 3 });
      g.gain.value = 0;
      g.gain.setValueCurveAtTime(swell(0.05), t, dur);
      f.type = 'lowpass';
      f.Q.value = 0.4;
      f.frequency.setValueAtTime(220, t);
      f.frequency.linearRampToValueAtTime(top, t + dur * 0.45);
      f.frequency.linearRampToValueAtTime(200, end);
      f.connect(g);
      g.connect(this.pan(rr(-0.7, 0.7), this.bus));
      const d = rr(4, 8);
      this.osc('sawtooth', hz(note), t, end, f, -d);
      this.osc('sawtooth', hz(note), t, end, f, d);
      this.osc('triangle', hz(note), t, end, f);
    }
    return dur * rr(0.75, 1.15);
  }
  /** The floor under everything, mostly the root and now and then the fifth. */
  private low(t: number) {
    const dur = rr(17, 21),
      note = this.place.root + (Math.random() < 0.25 ? 7 : 0),
      g = this.ac.createGain(),
      up = this.ac.createGain();
    g.gain.value = 0;
    g.gain.setValueCurveAtTime(swell(0.05), t, dur);
    g.connect(this.bus);
    this.osc('sine', hz(note), t, t + dur, g);
    // an octave up as well, for small speakers
    up.gain.value = 0.4;
    up.connect(g);
    this.osc('triangle', hz(note + 12), t, t + dur, up, 4);
  }
  /** Something far away: rare, never the same twice running, and mostly echo. */
  private distant(t: number) {
    const { ac, place } = this,
      L = place.far.filter(k => k !== this.lastFar),
      k = L[Math.random() < 0.65 ? 0 : Math.floor(Math.random() * L.length)]!,
      to = this.pan(rr(-0.9, 0.9), this.bus),
      pick = (oct: number) => place.root + oct + [place.scale[0]!, 7, 12][Math.floor(Math.random() * 3)]!;
    this.lastFar = k;
    const voice = (dur: number, v: number, at = t) => {
      const g = ac.createGain();
      g.gain.value = 0;
      g.gain.setValueCurveAtTime(swell(v), at, dur);
      g.connect(to);
      return g;
    };
    if (k === 'call') {
      // a long glide that rises, hangs and sinks
      const calls = Math.random() < 0.4 ? 2 : 1;
      for (let i = 0, at = t; i < calls; i++) {
        const dur = rr(2.6, 4.4),
          f = hz(pick(24)),
          o = this.osc('sine', f, at, at + dur, voice(dur, 0.075, at));
        o.frequency.setValueAtTime(f * rr(0.8, 0.95), at);
        o.frequency.exponentialRampToValueAtTime(f * rr(1.05, 1.35), at + dur * rr(0.35, 0.6));
        o.frequency.exponentialRampToValueAtTime(f * rr(0.55, 0.8), at + dur);
        at += dur + rr(0.6, 2);
      }
    } else if (k === 'bell') {
      const f = hz(pick(24)),
        g = ac.createGain();
      g.connect(to);
      g.gain.value = 0.035;
      for (const [m, len, v] of [
        [1, 7, 1],
        [2.01, 4.5, 0.5],
        [2.76, 3, 0.35],
        [5.4, 1.4, 0.12],
      ] as const) {
        const q = ac.createGain();
        q.gain.setValueAtTime(0, t);
        q.gain.linearRampToValueAtTime(v, t + 0.03);
        q.gain.exponentialRampToValueAtTime(0.0005, t + len);
        q.connect(g);
        this.osc('sine', f * m, t, t + len, q);
      }
    } else if (k === 'groan') {
      const dur = rr(3.5, 6),
        b = ac.createBiquadFilter(),
        f = hz(place.root) * rr(0.9, 1.1),
        o = this.osc('sawtooth', f, t, t + dur, b);
      b.type = 'bandpass';
      b.Q.value = 5;
      b.frequency.setValueAtTime(rr(160, 260), t);
      b.frequency.linearRampToValueAtTime(rr(300, 480), t + dur * 0.5);
      b.frequency.linearRampToValueAtTime(rr(140, 220), t + dur);
      o.frequency.linearRampToValueAtTime(f * rr(0.82, 1.15), t + dur);
      b.connect(voice(dur, 0.14));
    } else if (k === 'glass') {
      const dur = rr(5, 8);
      this.osc('sine', hz(pick(48)), t, t + dur, voice(dur, 0.014));
      this.osc('sine', hz(pick(48)) * 1.003, t + 1, t + 1 + dur, voice(dur, 0.01, t + 1));
    } else
      for (let i = 0, at = t, n = 5 + Math.floor(Math.random() * 7); i < n; i++) {
        const f = rr(260, 620),
          o = this.osc('sine', f, at, at + 0.12, voice(0.11, 0.022, at));
        o.frequency.setValueAtTime(f, at);
        o.frequency.exponentialRampToValueAtTime(f * rr(1.5, 2.2), at + 0.11);
        at += rr(0.07, 0.35);
      }
  }
  /** A drum: a tone that drops. */
  private drum(t: number, v: number, to: AudioNode, f0 = 95, f1 = 36, len = 0.32) {
    const g = this.ac.createGain(),
      o = this.osc('sine', f0, t, t + len + 0.03, g);
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + len * 0.6);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(v * rr(0.85, 1.05), t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0008, t + len);
    g.connect(to);
  }
  /** A burst of noise: snares and hats. */
  private snap(t: number, v: number, f: number, len: number) {
    const { ac } = this,
      b = ac.createBufferSource(),
      q = ac.createBiquadFilter(),
      g = ac.createGain();
    b.buffer = this.hiss;
    q.type = 'bandpass';
    q.frequency.value = f;
    q.Q.value = 0.7;
    g.gain.setValueAtTime(v, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + len);
    b.connect(q);
    q.connect(g);
    g.connect(this.theme);
    b.start(t, Math.random() * 10);
    b.stop(t + len + 0.02);
  }
  /** One short note with a filter that closes on it. */
  private pluck(t: number, note: number, v: number, len: number, bright: number, type: OscillatorType = 'sawtooth') {
    const g = this.ac.createGain(),
      f = this.ac.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(bright, t);
    f.frequency.exponentialRampToValueAtTime(140, t + len);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(v, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0008, t + len);
    f.connect(g);
    g.connect(this.theme);
    this.osc(type, hz(note), t, t + len + 0.03, f, -4);
    this.osc(type, hz(note), t, t + len + 0.03, f, 5);
  }
  /** Half a beat of a fight: a heartbeat. */
  private pulse(t: number) {
    const s = this.n++ % 8;
    if (s === 0) this.drum(t, 0.5, this.fight);
    else if (s === 1) this.drum(t, 0.26, this.fight);
    else if (s === 4 && this.heat > 0.6) this.drum(t, 0.34, this.fight);
  }
  /** Half a beat of the boss theme. Four bars, one chord each: home, down to the sixth, the fourth, and the fifth pulling back. */
  private march(t: number) {
    const i = this.n++,
      s = i % 8,
      bar = Math.floor(i / 8) % 4,
      k = this.fury,
      half = 30 / (112 + 26 * k),
      root = this.place.root + 12,
      [low, third] = ([[0, 3], [-4, 4], [-7, 3], [-5, 4]] as const)[bar]!,
      chord = [0, third, 7, 12].map(q => root + low + q);
    // drums: a slow march, then one on every beat, then a gallop
    if (s === 0 || s === 4 || (k > 0.35 && s % 2 === 0)) this.drum(t, s ? 0.42 : 0.55, this.theme);
    if (s === 3 || (k > 0.7 && s === 7)) this.drum(t, 0.3, this.theme, 80, 40, 0.22);
    if (s === 2 || s === 6) this.snap(t, 0.1 + 0.05 * k, 1500, 0.16);
    if (k > 0.35 && s % 2) this.snap(t, 0.035, 6500, 0.05);
    if (k > 0.7 && bar === 3 && s > 5) for (const h of [0, 0.5]) this.snap(t + h * half, 0.1, 1100, 0.12);
    // the low figure, leaning on the root
    this.pluck(t, root - 12 + low + (s === 3 ? 7 : s === 6 ? 12 : 0), s % 4 ? 0.075 : 0.12, 0.3, 420 + 500 * k);
    // the organ climbs the chord and comes back down, twice as fast near the end
    const up = [0, 1, 2, 3, 2, 1, 2, 1],
      at = (j: number) => chord[up[j % 8]!]! + 12;
    this.pluck(t, at(s), 0.032 + 0.012 * k, 0.26, 900 + 1500 * k, 'square');
    if (k > 0.5) this.pluck(t + half / 2, at(s + 1) + 12, 0.016, 0.16, 1800, 'square');
    if (s === 0) this.choir(t, half * 8, chord, 0.02 + 0.012 * k);
  }
  /** Voices holding a chord for one bar. */
  private choir(t: number, len: number, chord: number[], v: number) {
    const { ac } = this,
      g = ac.createGain();
    g.gain.value = 0;
    g.gain.setValueCurveAtTime(swell(v), t, len * 1.15);
    g.connect(this.theme);
    // two vowels' worth of throat
    for (const [f, q] of [
      [620, 4],
      [1150, 6],
    ] as const) {
      const b = ac.createBiquadFilter();
      b.type = 'bandpass';
      b.frequency.value = f;
      b.Q.value = q;
      b.connect(g);
      for (const n of chord) for (const d of [-8, 7]) this.osc('sawtooth', hz(n + 12), t, t + len * 1.15, b, d);
    }
  }
  /** One stroke of a very large bell: a boss is here, or it is over. */
  private toll(t: number, v: number) {
    const f = hz(this.place.root + 12);
    for (const [m, len, k] of [
      [0.5, 7, 0.8],
      [1, 6, 1],
      [1.19, 4.5, 0.5],
      [1.5, 3.5, 0.35],
      [2.01, 3, 0.4],
      [2.74, 1.6, 0.2],
    ] as const) {
      const g = this.ac.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(v * k, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0005, t + len);
      g.connect(this.bus);
      this.osc('sine', f * m, t, t + len, g);
    }
  }
  /** A low swell that shivers. Against a boss it rubs against the note beside it. */
  private tension(t: number) {
    const { ac, place } = this,
      dur = rr(7, 10),
      g = ac.createGain(),
      f = ac.createBiquadFilter(),
      shake = ac.createGain(),
      depth = ac.createGain();
    g.gain.value = 0;
    g.gain.setValueCurveAtTime(swell(0.055), t, dur);
    f.type = 'lowpass';
    f.frequency.value = this.boss ? 640 : 420;
    shake.gain.value = 0.7;
    depth.gain.value = 0.3;
    depth.connect(shake.gain);
    this.osc('sine', rr(4, 6.5), t, t + dur, depth);
    f.connect(shake);
    shake.connect(g);
    g.connect(this.pan(rr(-0.4, 0.4), this.fight));
    this.osc('sawtooth', hz(place.root + 12), t, t + dur, f, -9);
    this.osc('sawtooth', hz(place.root + 19), t, t + dur, f, 6);
    if (this.boss) this.osc('sawtooth', hz(place.root + 25), t, t + dur, f);
  }
}
