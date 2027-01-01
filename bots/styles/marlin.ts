import type { Styles, View } from '../style';

const open = (v: View) => v.S.wounds(v.T) > 0;
const free = (v: View) => !v.p.dash && !v.p.evis;

export const marlin: Styles = {
  dancer: {
    idea: 'Third cut opens, the next strike spends. Skewer links while it keeps hitting, and kills give it back.',
    stand: v => (v.health < 0.35 && !v.big && !v.ready(2) ? [5, 8] : [0.4, 1.9]),
    fear: 0.8,
    prefer: (v, e) => (v.S.wounds(e) ? 3 : 0) + (e.hp < v.p.s.dmg * 2.4 ? 1.5 : 0),
    fire: v => v.gap < 3.4,
    rules: [
      { press: 'spec', when: v => v.ready(3) && free(v) && v.gap < 6 && (v.near(7) > 3 || v.big) },
      { press: 'util', when: v => v.ready(2) && free(v) && v.gap < 7.5 && v.lined && (open(v) || v.p.linkT > 0 || v.T.hp < v.p.s.dmg * 2.4), at: v => v.past(1.5) },
      { press: 'util', when: v => v.ready(2) && free(v) && v.gap > 3.5 && v.gap < 7.5 && v.lined, at: v => v.past(1.5) },
      { press: 'alt', when: v => v.ready(1) && !v.p.evis && v.gap < 3 && (v.near(3.4) > 1 || open(v) || v.danger < 0.5) },
    ],
    trim: { stand: 0, fear: 2 },
  },
  lancer: {
    idea: 'Hit and run with Skewer alone. Keep away between dashes and never stop to cut.',
    stand: [5, 7.5],
    fear: 1.6,
    prefer: (v, e) => (e.hp < v.p.s.dmg * 2.4 ? 3 : 0),
    fire: v => v.gap < 2,
    rules: [
      { press: 'spec', when: v => v.ready(3) && free(v) && v.gap < 6 && (v.near(7) > 3 || v.big) },
      { press: 'util', when: v => v.ready(2) && free(v) && v.gap < 7.5 && v.lined, at: v => v.past(3) },
      { press: 'alt', when: v => v.ready(1) && !v.p.evis && (v.near(3) > 0 || v.danger < 0.4) },
    ],
    trim: { stand: 0, fear: 1 },
  },
  butcher: {
    idea: 'Stay in and cut without a break. Skewer is only for getting away.',
    stand: v => (v.health < 0.35 && !v.big && !v.ready(2) ? [5, 8] : [0.4, 1.9]),
    fear: 0.8,
    fire: v => v.gap < 3.4,
    rules: [
      { press: 'spec', when: v => v.ready(3) && free(v) && v.gap < 6 && (v.near(7) > 3 || v.big) },
      { press: 'util', when: v => v.ready(2) && free(v) && v.danger < 0.5 && (v.health < 0.6 || v.near(3) > 3), at: v => v.out(8) },
      { press: 'alt', when: v => v.ready(1) && !v.p.evis && v.gap < 3 },
    ],
    trim: { stand: 0, fear: 2 },
  },
};
