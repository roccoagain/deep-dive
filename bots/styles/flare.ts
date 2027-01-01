import type { Enemy } from '../../src/types';
import type { Styles, View } from '../style';

const burning = (e: Enemy) => e.burn > 0;
const on = (v: View) => v.p.melt > 0;
/** Is one of his flares already stuck to the target? */
const stuck = (v: View) => v.S.fire.flares.some(f => f.e && (f.e.owner || f.e) === v.T);

export const flare: Styles = {
  arsonist: {
    idea: 'Light whoever has not caught yet and let them carry it. A flare for every boss, Meltdown while a crowd is close.',
    stand: v => (v.health < 0.35 && !on(v) ? [5, 8] : [3.5, 5.8]),
    fear: 1,
    prefer: (_, e) => (e.boss ? 1 : burning(e) || e.ash > 0 ? 0 : 3),
    fire: v => v.gap < 6.6,
    rules: [
      { press: 'spec', when: v => on(v) && (v.health < 0.42 || !v.near(4.5)) },
      { press: 'spec', when: v => !on(v) && v.ready(3) && v.health > 0.65 && (v.near(3.6) > 2 || (v.T.boss && v.gap < 3)) },
      { press: 'util', when: v => v.ready(2) && (v.danger < 0.5 || v.near(1.5) > 1) && v.health < 0.7, at: v => v.out(7) },
      { press: 'util', when: v => v.ready(2) && burning(v.T) && v.gap < 5 && v.near(6, e => !burning(e)) > 1 && v.lined, at: v => v.past(3) },
      { press: 'alt', when: v => v.ready(1) && v.gap < 9 && (v.big || v.near(8) > 3) && !stuck(v) },
    ],
    trim: { stand: 0, fear: 1 },
  },
  signalman: {
    idea: 'Stay far back and let flares and spreading fire do it. The torch only for whoever comes close.',
    stand: [6, 9],
    fear: 1.6,
    prefer: (_, e) => (burning(e) ? 0 : 2),
    fire: v => v.gap < 6.6,
    rules: [
      { press: 'util', when: v => v.ready(2) && (v.danger < 0.5 || v.near(2) > 1), at: v => v.out(7) },
      { press: 'alt', when: v => v.ready(1) && v.gap < 11 && !stuck(v) },
    ],
    trim: { stand: -1.5, fear: 1 },
  },
  furnace: {
    idea: 'Walk into the crowd with Meltdown on for as long as his health allows.',
    stand: v => (v.health < 0.35 && !on(v) ? [5, 8] : [0.5, 2.5]),
    fear: 0.4,
    fire: v => v.gap < 6.6,
    rules: [
      { press: 'spec', when: v => on(v) && (v.health < 0.27 || !v.near(6)) },
      { press: 'spec', when: v => !on(v) && v.ready(3) && v.health > 0.5 && v.near(4) > 0 },
      { press: 'util', when: v => v.ready(2) && v.danger < 0.5 && v.health < 0.4, at: v => v.out(7) },
      { press: 'util', when: v => v.ready(2) && v.gap > 2.5 && v.gap < 6, at: v => v.past(1) },
      { press: 'alt', when: v => v.ready(1) && v.gap < 9 && (v.big || v.near(8) > 3) && !stuck(v) },
    ],
    trim: { stand: -1.5, fear: 1 },
  },
};
