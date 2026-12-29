import type { Styles } from '../style';

export const riveter: Styles = {
  soldier: {
    idea: 'Back away and keep shooting, keep one roll in hand for what would hit him, and Overclock when a crowd is close.',
    stand: [6, 10],
    fear: 1.6,
    fire: v => v.gap < 14,
    rules: [
      { press: 'spec', when: v => v.ready(3) && (v.near(8) > 3 || (v.big && v.gap < 11)) },
      { press: 'util', when: v => v.ready(2) && (v.danger < 0.5 || v.near(1.8) > 1) },
      { press: 'util', when: v => v.p.ch[2]! > 1 && !v.p.hot && v.gap < 12 },
      { press: 'alt', when: v => v.ready(1) && v.gap < 13 && (v.big || v.inLine(14, 0.6) > 1) },
    ],
    trim: { stand: 0, fear: 1 },
  },
  pointblank: {
    idea: 'Stand right in front of them and hold the trigger. Rolls only get him out of a crowd.',
    stand: [1, 3],
    fear: 0.6,
    fire: v => v.gap < 14,
    rules: [
      { press: 'spec', when: v => v.ready(3) && v.gap < 11 },
      { press: 'util', when: v => v.ready(2) && (v.danger < 0.5 || v.near(1.8) > 2) },
      { press: 'alt', when: v => v.ready(1) && v.gap < 13 },
    ],
    trim: { stand: 1.5, fear: 1 },
  },
  tumbler: {
    idea: 'Roll whenever he can, for the harder rivets after it, and keep none for danger.',
    stand: [5, 9],
    fear: 1.6,
    fire: v => v.gap < 14,
    rules: [
      { press: 'spec', when: v => v.ready(3) && (v.near(8) > 3 || (v.big && v.gap < 11)) },
      { press: 'util', when: v => v.ready(2) && !v.p.hot && v.gap < 14 },
      { press: 'alt', when: v => v.ready(1) && v.gap < 13 && (v.big || v.inLine(14, 0.6) > 1) },
    ],
    trim: { stand: 0, fear: 0.5 },
  },
};
