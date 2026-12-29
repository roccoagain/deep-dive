import type { Styles, View } from '../style';

/** Between swings, with the slam not already up next. */
const swung = (v: View) => !v.p.weapon && !v.p.queued && !(v.p.heave > 0) && v.p.combo !== 2;
const out = (v: View) => v.p.weapon?.state === 'out';

export const anchor: Styles = {
  juggernaut: {
    idea: 'Stand in the middle and swing. Heave straight after a swing lands, and slam the Maelstrom to collapse it early.',
    stand: v => (v.health < 0.3 && !v.big ? [5, 9] : [0.4, 2.2]),
    fear: 0.6,
    fire: v => v.gap < 3.6,
    rules: [
      { press: 'spec', when: v => v.ready(3) && v.gap < 6 && (v.near(7) > 2 || v.big) },
      { press: 'util', when: v => v.ready(2) && swung(v) && v.p.combo > 0 && v.gap < 3.6 },
      { press: 'util', when: v => v.ready(2) && swung(v) && v.gap > 3 && v.gap < 8 },
      // the recall drags the small ones back into the swing
      { press: 'alt', when: v => out(v) && v.p.weapon!.t > 0.2 },
      { press: 'alt', when: v => v.ready(1) && !v.p.weapon && !(v.p.heave > 0) && v.gap > 3.5 && v.gap < 10, at: v => v.past(1.5) },
    ],
    trim: { stand: 0, fear: 0.5 },
  },
  fists: {
    idea: 'Throw the anchor and leave it there. Fight with the fast fists for as long as it stays out.',
    stand: v => (v.health < 0.3 && !v.big ? [5, 9] : [0.3, 1.3]),
    fear: 0.6,
    fire: v => v.gap < 3.6,
    rules: [
      { press: 'spec', when: v => v.ready(3) && v.gap < 6 && (v.near(7) > 2 || v.big) },
      { press: 'util', when: v => v.ready(2) && !v.p.weapon && !(v.p.heave > 0) && v.gap < 5 },
      { press: 'alt', when: v => v.ready(1) && !v.p.weapon && !(v.p.heave > 0) && v.gap < 10 },
    ],
    trim: { stand: -1.5, fear: 1 },
  },
  caster: {
    idea: 'Keep away and only throw and recall the anchor. Swings are for whoever gets through.',
    stand: [5, 8],
    fear: 1.4,
    fire: v => v.gap < 3,
    rules: [
      { press: 'spec', when: v => v.ready(3) && v.gap < 8 && (v.near(8) > 2 || v.big) },
      { press: 'util', when: v => v.ready(2) && !v.p.weapon && !(v.p.heave > 0) && (v.near(2.5) > 0 || v.danger < 0.5) },
      { press: 'alt', when: v => out(v) },
      { press: 'alt', when: v => v.ready(1) && !v.p.weapon && v.gap < 11, at: v => v.past(1) },
    ],
    trim: { stand: -1.5, fear: 1 },
  },
};
