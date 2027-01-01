import type { Enemy } from '../../src/types';
import type { Styles, View } from '../style';

/** Cull would kill it: the red X. */
const doomed = (e: Enemy) => (e.elite || e.boss) && e.hp <= e.maxHp * (e.boss ? 0.15 : 0.5);
const soft = (e: Enemy) => e.stun > 0 || e.chill > 0 || e.root > 0 || e.frozen > 0;
const mark = (v: View) => v.foes.filter(e => doomed(e) && v.gapTo(e) < 9).sort((a, b) => b.value - a.value)[0];
/** An elite worth keeping Cull for. */
const saving = (v: View) => v.foes.some(e => e.elite || (e.boss && e.hp < e.maxHp * 0.35));
const free = (v: View) => !v.p.gaff && !v.p.hook && !v.p.cull;

export const mako: Styles = {
  hunter: {
    idea: 'Backwash past them so the echo stuns, cut from behind while they are helpless, and keep Cull for a marked elite.',
    // backs out to win health back, then goes in again
    stand: v => (v.health < 0.35 && !v.big && !soft(v.T) ? [5, 9] : [0.3, 1.5]),
    fear: 0.8,
    behind: 1.6,
    prefer: (v, e) => (doomed(e) ? 6 : e.elite ? 3 : 0) + (soft(e) ? 2 : 0),
    fire: v => v.gap < 2.8,
    rules: [
      { press: 'spec', when: v => v.ready(3) && free(v) && !!mark(v), at: v => mark(v)! },
      { press: 'spec', when: v => v.ready(3) && free(v) && !saving(v) && v.near(8) > 5 },
      { press: 'util', when: v => v.ready(2) && free(v) && v.gap > 0.5 && v.gap < 4.5 && !soft(v.T) && v.lined, at: v => v.past(2.5) },
      { press: 'util', when: v => v.ready(2) && free(v) && v.danger < 0.5 && v.health < 0.5, at: v => v.out(7) },
      { press: 'alt', when: v => v.ready(1) && free(v) && v.gap > 5 && v.gap < 10, hold: v => 0.3 + v.gap * 0.07 },
      { press: 'alt', when: v => v.ready(1) && free(v) && v.gap < 4.5 && !(v.T.chill > 0) },
    ],
    trim: { stand: 0, fear: 2 },
  },
  harpooner: {
    idea: 'Stay out of reach and live off Gaff: stab down a line, hook what comes alone, and dash only to get away.',
    stand: [4, 5.5],
    fear: 1.6,
    prefer: (v, e) => (doomed(e) ? 6 : 0),
    fire: v => v.gap < 2.8,
    rules: [
      { press: 'spec', when: v => v.ready(3) && free(v) && !!mark(v), at: v => mark(v)! },
      { press: 'spec', when: v => v.ready(3) && free(v) && !saving(v) && v.near(9) > 4 },
      { press: 'util', when: v => v.ready(2) && free(v) && (v.danger < 0.5 || v.near(2) > 1), at: v => v.out(7) },
      { press: 'alt', when: v => v.ready(1) && free(v) && v.gap < 5 },
      { press: 'alt', when: v => v.ready(1) && free(v) && v.gap >= 5 && v.gap < 11 && v.near(6) < 2, hold: v => 0.3 + v.gap * 0.07 },
    ],
    trim: { stand: -1.5, fear: 1 },
  },
  brawler: {
    idea: 'Walk up and cut, face to face. Every skill goes off as soon as it can, Cull included.',
    stand: [0.2, 1.5],
    fear: 0.5,
    fire: v => v.gap < 2.8,
    rules: [
      { press: 'spec', when: v => v.ready(3) && free(v) && v.gap < 9 },
      { press: 'util', when: v => v.ready(2) && free(v) && v.gap < 6, at: v => v.T },
      { press: 'alt', when: v => v.ready(1) && free(v) && v.gap < 5 },
    ],
    trim: { stand: 0, fear: 0.5 },
  },
};
