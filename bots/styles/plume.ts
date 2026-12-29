import type { Enemy } from '../../src/types';
import type { Styles, View } from '../style';

const gassed = (v: View) => (e: Enemy) => v.S.gas.at(0, e.x, e.z) > 0.25;
const iced = (v: View) => (e: Enemy) => e.crystal > v.S.time;

export const plume: Styles = {
  chemist: {
    idea: 'Thicken the gas from a distance and let toxin build, then Congeal and shatter it with Undertow.',
    stand: [5, 8],
    fear: 1.6,
    fire: v => v.gap < 11,
    rules: [
      { press: 'spec', when: v => v.ready(3) && (v.near(10, gassed(v)) > 2 || (v.big && gassed(v)(v.T) && v.T.toxin > 8)) },
      { press: 'util', when: v => v.ready(2) && (v.danger < 0.4 || v.near(2) > 1) && v.health < 0.75 },
      { press: 'alt', when: v => v.ready(1) && v.near(7, iced(v)) > 0 && v.gap < 8 },
      // otherwise it is kept for shoving off whoever got close
      { press: 'alt', when: v => v.ready(1) && v.near(2.5) > 0 && !(v.ready(3) && v.near(10, gassed(v)) > 2) },
    ],
    trim: { stand: 1.5, fear: 1 },
  },
  bomber: {
    idea: 'Flasks for the burst, not the cloud. Undertow whenever it is up, and Congeal as soon as it would hit anyone.',
    stand: [6, 9],
    fear: 1.6,
    fire: v => v.gap < 11,
    rules: [
      { press: 'spec', when: v => v.ready(3) && v.near(12, gassed(v)) > 0 },
      { press: 'util', when: v => v.ready(2) && (v.danger < 0.4 || v.near(2) > 1) && v.health < 0.75 },
      { press: 'alt', when: v => v.ready(1) && v.gap < 7.5 },
    ],
    trim: { stand: 0, fear: 2 },
  },
  fog: {
    idea: 'Fight up close, inside the gas. Dissolve goes into the crowd to lay a cloud, not out of it.',
    stand: [1, 3],
    fear: 0.7,
    fire: v => v.gap < 11,
    rules: [
      { press: 'spec', when: v => v.ready(3) && (v.near(10, gassed(v)) > 2 || (v.big && gassed(v)(v.T) && v.T.toxin > 8)) },
      { press: 'util', when: v => v.ready(2) && v.near(5) > 1 },
      { press: 'alt', when: v => v.ready(1) && v.near(7, iced(v)) > 0 && v.gap < 8 },
      { press: 'alt', when: v => v.ready(1) && v.near(2.5) > 2 },
    ],
    trim: { stand: 0, fear: 2 },
  },
};
