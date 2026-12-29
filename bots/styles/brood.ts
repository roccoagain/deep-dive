import type { Crab } from '../../src/types';
import type { Styles, View } from '../style';

const count = (v: View, pass: (c: Crab) => unknown) => (v.p.crabs ?? []).filter(pass).length;
const home = (c: Crab) => c.at === 'home',
  small = (c: Crab) => home(c) && !c.big,
  guard = (c: Crab) => home(c) && c.big,
  biting = (c: Crab) => c.at === 'on',
  /** Full after 8 bites. */
  full = (c: Crab) => c.at === 'on' && c.meal >= 8;

export const brood: Styles = {
  mother: {
    idea: 'Throw the small ones to feed and keep molted ones on her as shields. Call them home once they are full.',
    // the claw is for whoever reaches her, not a reason to walk in
    stand: [4.5, 7.5],
    fear: 1.4,
    // small ones always go; the molted follow only while nothing threatens and she is well
    fire: v => (count(v, home) ? v.gap < 9 && (count(v, small) > 0 || count(v, guard) > (v.health < 0.6 || v.near(4) > 2 ? 3 : 2)) : v.gap < 2.6),
    rules: [
      { press: 'spec', when: v => v.ready(3) && !v.p.king && (v.p.crabs?.length ?? 0) > 2 && (v.near(8) > 4 || (v.T.boss && v.gap < 9)) },
      { press: 'alt', when: v => v.ready(1) && !v.p.king && count(v, full) > 0 && count(v, full) * 2 >= count(v, biting) },
      // whoever they were on is dead, and she is bare
      { press: 'alt', when: v => v.ready(1) && !v.p.king && !count(v, home) && !count(v, biting) && v.near(6) > 0 && count(v, c => c.at === 'down') > 0 },
      { press: 'alt', when: v => v.ready(1) && !v.p.king && v.health < 0.45 && count(v, biting) > 1 && count(v, home) < 2 },
      { press: 'util', when: v => v.ready(2) && (v.danger < 0.5 || v.near(1.5) > 1) },
    ],
    trim: { stand: 0, fear: 2 },
  },
  empty: {
    idea: 'Throw every crab and never call one home. They bite until their enemy dies, then walk back.',
    stand: [4.5, 7.5],
    fear: 1.4,
    fire: v => (count(v, home) ? v.gap < 9 : v.gap < 2.6),
    rules: [
      { press: 'spec', when: v => v.ready(3) && !v.p.king && (v.p.crabs?.length ?? 0) > 2 && (v.near(8) > 4 || (v.T.boss && v.gap < 9)) },
      { press: 'util', when: v => v.ready(2) && (v.danger < 0.5 || v.near(1.5) > 1) },
    ],
    trim: { stand: 0, fear: 2 },
  },
  shell: {
    idea: 'Keep every molted crab at home as armor. Only small ones are ever thrown; she tramples and crowns the king.',
    stand: [2.5, 5],
    fear: 1,
    fire: v => (count(v, home) ? count(v, small) > 0 && v.gap < 9 : v.gap < 2.6),
    rules: [
      { press: 'spec', when: v => v.ready(3) && !v.p.king && (v.p.crabs?.length ?? 0) > 2 && (v.near(8) > 2 || (v.big && v.gap < 9)) },
      { press: 'alt', when: v => v.ready(1) && !v.p.king && (v.p.crabs ?? []).some(c => c.at === 'on' && (c.big || c.meal >= 8)) },
      { press: 'util', when: v => v.ready(2) && (v.danger < 0.5 || v.gap < 2) },
    ],
    trim: { stand: 0, fear: 1 },
  },
};
