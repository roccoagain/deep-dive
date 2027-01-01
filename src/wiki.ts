// The wiki: everything in the game on one page, read from the game's own data and drawn with its own models, so it changes
// when they do. Only how enemies fight is written by hand, in guide.ts.
import {
  BIOMES,
  CHEST_LINES,
  CLAM,
  CLASSES,
  DIFFS,
  ELITES,
  ENEMIES,
  ITEMS,
  MIDDLE,
  MODS,
  ODDS,
  PRESSURE,
  PRICES,
  SITE_INFO,
  STAGE_BOSSES,
  STARTS,
  TIERS,
  TROPHY,
  byTier,
  keysOf,
  type Odds,
} from './data';
import { BOSS_FIGHTS, FIGHTS, HAZARD, LANDMARK, THINGS } from './guide';
import { SHAPES } from './map';
import { EN_RAMP, ITEM_MODELS, MODELS, PROPS, RI, SKILL_MODELS, DIFF_MODELS, type Part } from './models';
import { Renderer } from './render';
import { Sim } from './sim';
import { esc, mark } from './text';
import type { BiomeId, BossId, EnemyId, ItemId, SiteKind, ThingKind } from './types';
import { ELR, View } from './view';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const CK = keysOf(CLASSES),
  BK = [...STARTS, ...MIDDLE, 'hadal'] as BiomeId[],
  BOSSES: BossId[] = [...STAGE_BOSSES, 'bathyarch', 'gazer'],
  // in the order you meet them
  FOES = (keysOf(FIGHTS) as (keyof typeof FIGHTS)[]).sort((a, b) => ENEMIES[a].minC - ENEMIES[b].minC),
  LOOT = keysOf(CHEST_LINES),
  SITE_ICON: Record<SiteKind, ThingKind> = { vault: 'big', market: 'swap', spring: 'vent', nest: 'altar', garden: 'clam' };

// ---------- pictures ----------
/** Sheets of icons: name, cell in art pixels, and what is on it. Each picture is an empty box until its sheet is drawn. */
const place: Record<string, [sheet: string, at: number]> = {};
const COLS = 12;
const pic = (k: string, px: number) => {
  const [s, i] = place[k]!;
  return `<span class="ic s-${s}" style="width:${px}px;height:${px}px;background-size:${COLS * px}px auto;background-position:-${(i % COLS) * px}px -${Math.floor(i / COLS) * px}px"></span>`;
};
type Item = Parameters<Renderer['sheet']>[0][number];
const sheets: [name: string, cell: number, list: () => Item[], tilt: number][] = [];
function sheet(name: string, cell: number, all: [key: string, model: () => Item][], tilt = 0) {
  all.forEach(([k], i) => (place[k] = [name, i]));
  sheets.push([name, cell, () => all.map(a => a[1]()), tilt]);
}
/** Creatures are seen from a little above, or the flat ones would be a line. */
const TILT = 0.45;
const foe = (e: EnemyId): Part[] => (e === 'gazer' ? [...PROPS.lm_eye!(), ...PROPS.lm_iris!()] : MODELS[e]()),
  portrait = (e: EnemyId): Item => ({ p: foe(e), fit: 1, mid: 1, s: 2, r: e === 'gazer' ? 0 : -0.5, o: { acc: RI[EN_RAMP[e]] } });
sheet('items', 24, [
  ...keysOf(ITEMS).map((k): [string, () => Item] => ['item-' + k, ITEM_MODELS[k]]),
  ...CK.flatMap(c => SKILL_MODELS[c].map((f, i): [string, () => Item] => [`skill-${c}${i}`, f])),
  ...DIFF_MODELS.map((f, i): [string, () => Item] => ['diff-' + DIFFS[i]!.id, f]),
]);
sheet(
  'divers',
  40,
  CK.map(c => ['diver-' + c, () => ({ p: MODELS[c](), s: 0.78, y: c === 'anchor' ? 1.42 : 1.36, r: -0.5 })]),
);
sheet('foes', 48, [
  ...FOES.map((e): [string, () => Item] => ['enemy-' + e, () => portrait(e)]),
  ...keysOf(ELITES).map((k): [string, () => Item] => [
    'elite-' + k,
    () => ({ p: MODELS.skitter(), fit: 1, mid: 1, s: 2, r: -0.5, o: { acc: RI[ELR[k][0]] } }),
  ]),
], TILT);
sheet(
  'bosses',
  80,
  BOSSES.map(e => ['boss-' + e, () => portrait(e)]),
  TILT,
);
sheet(
  'things',
  40,
  LOOT.map(k => ['thing-' + k, () => ({ p: MODELS[k](), fit: 1, mid: 1, s: 2 })]),
  TILT,
);

// ---------- words ----------
const num = (n: number) => n.toLocaleString('en-US'),
  pc = (n: number) => Math.round(n * 100) + '%',
  times = (n: number) => '×' + +n.toFixed(2),
  stat = (n: string, v: string | number) => `<div><dt>${n}</dt><dd>${v}</dd></div>`,
  odds = (o: Odds) => {
    const all = o[0] + o[1] + o[2];
    return o
      .map((w, t) => (w ? `<span class="t${t}">${TIERS[t]!.name} ${pc(w / all)}</span>` : ''))
      .filter(Boolean)
      .join(' ');
  };
/** A box on the page. The search looks through its text. */
const card = (id: string, look: string, body: string, color = '') =>
  `<article class="card ${look}" id="${id}"${color ? ` style="--a:${color}"` : ''}>${body}</article>`;
const head = (id: string, px: number, name: string, sub = '') =>
  `<div class="bx" style="width:${px}px;height:${px}px">${pic(id, px)}</div><h3>${name}${sub ? `<small>${sub}</small>` : ''}</h3>`;

// ---------- the sections ----------
const itemCard = (i: ItemId) => {
  const it = ITEMS[i];
  return card(
    'item-' + i,
    `item b${it.t}`,
    `${head('item-' + i, 48, `<span class="t${it.t}">${it.n}</span>`)}<p>${mark(it.d + (it.cd ? ` Ready again after ${it.cd} s.` : ''))}${it.bad ? ` <span class="bad">${esc(it.bad)}</span>` : ''}</p>`,
  );
};
const TIER_NOTE = [
  'Common. Most of what plain chests hold.',
  'From relic chests, bosses and the beacon.',
  'Rare. The best of the ordinary items.',
  `Dropped by the boss it is named after: ${pc(TROPHY)} of the time by stage bosses, always by a final boss.`,
  'Only drowned idols hold these. Free, one of each at most, and never put down again.',
  'Only gear lockers hold these. You carry one at a time and use it with E.',
];
const most = (f: 'hp' | 'armor' | 'spd' | 'dmg') => Math.max(...CK.map(c => CLASSES[c][f])),
  KEYS = ['Left click', 'Right click', 'Space', 'Q'];
const diverCard = (k: (typeof CK)[number]) => {
  const c = CLASSES[k],
    bar = (n: string, f: 'hp' | 'armor' | 'spd' | 'dmg') =>
      `<div class="st"><span>${n}</span><i style="--w:${Math.round((c[f] / most(f)) * 100)}%"></i><b>${c[f]}</b></div>`;
  return card(
    'diver-' + k,
    'diver',
    `<header>${head('diver-' + k, 120, c.name, c.role)}<div class="bars">${bar('Health', 'hp')}${bar('Armor', 'armor')}${bar('Speed', 'spd')}${bar('Damage', 'dmg')}</div></header>
    <div class="sk"><div class="bx none"></div><div><h4>${c.passive[0]}<kbd>Passive</kbd></h4><p>${mark(c.passive[1])}</p></div></div>
    ${c.skills
      .map(
        (s, i) =>
          `<div class="sk"><div class="bx">${pic(`skill-${k}${i}`, 48)}</div><div><h4>${s[0]}<kbd>${KEYS[i]}${c.cds[i] ? `, ${c.cds[i]} s` : ''}</kbd></h4><p>${mark(s[1])}</p></div></div>`,
      )
      .join('')}
    <details><summary>Tips</summary><ul>${c.tips.map(t => `<li>${mark(t)}</li>`).join('')}</ul></details>`,
    c.look[0],
  );
};
const enemyCard = (k: (typeof FOES)[number]) => {
  const e = ENEMIES[k];
  return card(
    'enemy-' + k,
    'foe',
    `${head('enemy-' + k, 96, e.name, [e.fly ? 'Swims' : 'Walks', e.heavy ? 'heavy' : ''].filter(Boolean).join(', '))}
    <p>${esc(FIGHTS[k])}</p><dl>${stat('Health', num(e.hp))}${stat('Damage', e.dmg || 'None')}${stat('Speed', e.spd)}${stat('Pressure', e.minC ? `${e.minC}+` : 'Any')}${e.home ? stat('Only in', BIOMES[e.home].name) : ''}</dl>`,
  );
};
const bossCard = (k: BossId) => {
  const e = ENEMIES[k],
    b = BOSS_FIGHTS[k],
    t = e.trophy!,
    where = k === 'bathyarch' ? 'Final boss' : k === 'gazer' ? 'Final boss, every second loop' : 'Stage boss';
  return card(
    'boss-' + k,
    'boss',
    `${head('boss-' + k, 160, e.name, e.sub)}
    <div><p class="where">${where}${e.w ? `. Also roams from pressure ${e.minC}` : ''}</p>
    <dl>${stat('Health', num(e.hp))}${stat('Damage', e.dmg)}${stat('Speed', e.spd || 'Still')}</dl></div>
    <ul class="moves">${b.moves.map(m => `<li><b>${m[0]}</b> ${esc(m[1])}</li>`).join('')}
    <li class="half"><b>${STAGE_BOSSES.includes(k) ? 'Below half health' : 'Phases'}</b> ${esc(b.half)}</li></ul>
    <a class="drop" href="#item-${t}">Drops ${pic('item-' + t, 32)}<span class="t${ITEMS[t].t}">${ITEMS[t].n}</span></a>`,
  );
};
const PLAN: Record<string, string> = {
  caves: 'caves',
  canyon: 'a canyon',
  ring: 'a ring',
  flats: 'open flats',
  twin: 'two halves',
  halls: 'halls and streets',
};
const mapCard = (k: BiomeId) => {
  const b = BIOMES[k],
    when = STARTS.includes(k) ? 'Stage 1' : k === 'hadal' ? 'Stage 5' : 'Stages 2 to 4';
  return card(
    'map-' + k,
    'map',
    `<canvas width="480" height="260" role="img" aria-label="${b.name}"></canvas><h3>${b.name}<small>−${num(b.depth)} m</small></h3>
    <p>${esc(b.blurb)}</p>${HAZARD[k] ? `<p>${esc(HAZARD[k])}</p>` : ''}<dl>${stat('Found', when)}${stat('Landmark', LANDMARK[k])}${stat('Built as', (SHAPES[k] ?? []).map(s => PLAN[s] ?? s).join(', ') || 'one arena')}</dl>`,
  );
};
const thingCard = (k: ThingKind) => {
  const price = (PRICES as Partial<Record<ThingKind, number | readonly number[]>>)[k],
    o = (ODDS as Partial<Record<ThingKind, Odds>>)[k];
  return card(
    'thing-' + k,
    'foe',
    `${head('thing-' + k, 80, CHEST_LINES[k], price ? `<i class="coin"></i>${[price].flat().join(' or ')}` : '')}
    <p>${esc(THINGS[k])}</p>${o ? `<p class="odds">${k === 'clam' ? `Pays ${pc(CLAM)} of the time. ` : ''}${odds(o)}</p>` : ''}`,
  );
};
const plain = (id: string, name: string, text: string, pict = '') =>
  card(id, pict ? 'foe' : 'mod', `${pict ? head(pict, 64, name) : `<h3>${name}</h3>`}<p>${mark(text)}</p>`);

interface Section {
  id: string;
  name: string;
  note?: string;
  /** Groups of cards: heading, note, cards. */
  parts: [name: string, note: string, look: string, cards: string[]][];
  /** What stands for it in the overview: ids with pictures. */
  icons?: string[];
}
const SECTIONS: Section[] = [
  { id: 'divers', name: 'Divers', note: 'Skill percentages are of the diver’s damage.', parts: [['', '', 'wide', CK.map(diverCard)]], icons: CK.map(k => 'diver-' + k) },
  {
    id: 'items',
    name: 'Items',
    note: 'Numbers in brackets are what each extra copy adds.',
    parts: TIERS.map((t, i) => [`<span class="t${i}">${t.name}</span>`, TIER_NOTE[i] ?? '', 'dense', byTier(i).map(itemCard)]),
    icons: keysOf(ITEMS).map(k => 'item-' + k),
  },
  {
    id: 'enemies',
    name: 'Enemies',
    note: 'In the order you meet them. Pressure is how high it must be before one appears. Health and damage are starting values: they grow with pressure, stage and difficulty.',
    parts: [['', '', '', FOES.map(enemyCard)]],
    icons: FOES.map(k => 'enemy-' + k),
  },
  {
    id: 'bosses',
    name: 'Bosses',
    note: 'Waking a stage’s beacon calls one stage boss, never the same one twice in a row.',
    parts: [['', '', 'wide', BOSSES.map(bossCard)]],
    icons: BOSSES.map(k => 'boss-' + k),
  },
  {
    id: 'elites',
    name: 'Elites',
    note: 'Any ordinary enemy can turn up as one. Bosses get a power instead of more health, only on Open Water, Crush Depth and later loops. Abyssal enemies start at stage 5.',
    parts: [
      [
        '',
        '',
        '',
        keysOf(ELITES).map(k => {
          const e = ELITES[k];
          return card(
            'elite-' + k,
            'foe',
            `${head('elite-' + k, 96, `<span style="color:${e.color}">${e.name}</span>`)}<p>${esc(e.d)}</p><p><b>As a boss:</b> ${esc(e.boss)}</p><dl>${stat('Health', times(e.hp))}${stat('Damage', times(e.dmg))}</dl>`,
          );
        }),
      ],
    ],
    icons: keysOf(ELITES).map(k => 'elite-' + k),
  },
  {
    id: 'maps',
    name: 'Maps',
    note: 'A dive is five stages: a first map, three from the middle, then the Hadal Floor. After that you can surface and win, or loop and go deeper.',
    parts: [
      ['', '', 'wide', BK.map(mapCard)],
      ['Modifiers', 'Every way out carries one of these for the next stage.', 'dense', keysOf(MODS).map(k => plain('mod-' + k, MODS[k].name, MODS[k].d))],
      ['Side areas', 'Small rooms off the main map.', 'dense', keysOf(SITE_INFO).map(k => plain('site-' + k, ...SITE_INFO[k], 'thing-' + SITE_ICON[k]))],
    ],
  },
  {
    id: 'finds',
    name: 'Things to find',
    note: 'Prices are for the calmest pressure and rise with it. Percentages are the odds of each tier.',
    parts: [['', '', '', LOOT.map(thingCard)]],
    icons: LOOT.map(k => 'thing-' + k),
  },
  {
    id: 'difficulty',
    name: 'Difficulty',
    parts: [
      [
        '',
        '',
        'wide',
        DIFFS.map(d =>
          card(
            'diff-' + d.id,
            'foe',
            `${head('diff-' + d.id, 64, d.name)}<p>${esc(d.blurb)}</p><dl>${stat('Pressure a minute', '+' + d.d)}${stat('Damage you take', times(d.hurt))}${stat('Enemy arrivals', times(d.spawn))}${stat('Horde size', times(d.horde))}${stat('Most at once', d.most)}${stat('Enemy toughness by stage', d.tough.map(times).join(' '))}</dl>`,
          ),
        ),
      ],
      ['Pressure', 'It climbs with time and jumps with every stage. The gauge names it.', 'gauge', PRESSURE.map(([from, n]) => `<div class="card mod"><h3>${n}<small>${from}+</small></h3></div>`)],
    ],
    icons: DIFFS.map(d => 'diff-' + d.id),
  },
];

// ---------- the page ----------
const count = (s: Section) => s.parts[0]![3].length + (s.id === 'items' ? s.parts.slice(1).reduce((n, p) => n + p[3].length, 0) : 0);
const nameOf = (id: string) => {
  const h = $(id).querySelector('h3')!.cloneNode(true) as HTMLElement;
  h.querySelector('small')?.remove();
  return h.textContent!.trim();
};
$('nav').insertAdjacentHTML('afterbegin', SECTIONS.map(s => `<a href="#${s.id}">${s.name}</a>`).join(''));
$('all').innerHTML = SECTIONS.map(
  s =>
    `<section id="${s.id}"><h2>${s.name}</h2>${s.note ? `<p class="note">${s.note}</p>` : ''}${s.parts
      .map(([n, note, look, cards]) => `<div class="part">${n ? `<h3 class="sub">${n}<small>${note}</small></h3>` : ''}<div class="grid ${look}">${cards.join('')}</div></div>`)
      .join('')}</section>`,
).join('');
$('glance').innerHTML = SECTIONS.map(s => {
  const links = s.icons
    ? s.icons.map(id => {
        const t = id.startsWith('item-') ? ` b${ITEMS[id.slice(5) as ItemId].t}` : '',
          n = esc(nameOf(id));
        return `<a class="tile${t}" href="#${id}" title="${n}" aria-label="${n}">${pic(id, 40)}</a>`;
      })
    : BK.map(k => `<a class="word" href="#map-${k}">${BIOMES[k].name}</a>`);
  return `<div class="row"><a href="#${s.id}"><b>${count(s)}</b> ${s.name}</a><div>${links.join('')}</div></div>`;
}).join('');

const find = $<HTMLInputElement>('find'),
  cards = [...document.querySelectorAll<HTMLElement>('#all .card')].map(el => [el, el.textContent!.toLowerCase()] as const);
find.oninput = () => {
  const q = find.value.trim().toLowerCase();
  let n = 0;
  for (const [el, text] of cards) n += +!(el.hidden = !text.includes(q));
  for (const el of document.querySelectorAll<HTMLElement>('#all .part, #all section'))
    el.hidden = !el.querySelector('.card:not([hidden])');
  $('glance').hidden = !!q;
  $('none').hidden = n > 0;
};
// a link to something the search has hidden shows everything again
addEventListener('hashchange', () => {
  if (!find.value) return;
  find.value = '';
  find.oninput!(null!);
  document.getElementById(location.hash.slice(1))?.scrollIntoView();
});
if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();

/** Let the page breathe between two pictures. */
const rest = () => new Promise(r => setTimeout(r));
async function draw() {
  const cv = document.createElement('canvas'),
    R = new Renderer(cv),
    css = document.head.appendChild(document.createElement('style'));
  for (const [name, cell, list, tilt] of sheets) {
    css.append(`.s-${name}{background-image:url(${R.sheet(list(), cell, tilt).url})}`);
    await rest();
  }
  // a diver at each map's landmark, as the game shows it
  const V = new View(R);
  for (const [i, k] of BK.entries()) {
    const to = $('map-' + k).querySelector('canvas')!,
      S = new Sim({ seed: 7 + i, start: k, cls: CK[i % CK.length] }),
      { lm } = S.map,
      p = S.me;
    if (lm) {
      const q = S.map.freeNear(lm.x + 1, lm.z + (lm.far ? 14 : 6), 0.6);
      p.x = q.x;
      p.z = q.z;
    }
    p.rot = p.aim = Math.PI - 0.4;
    p.inv = 0; // or it would blink
    S.enemies = [];
    S.events.length = 0;
    R.resize(to.width, to.height, 1);
    V.setStage(S);
    // a few steps for the light and the eye to settle, then one with the camera moved up to the landmark
    const aim = { ax: p.x, az: p.z - 14, show: false };
    for (let j = 0; j < 12; j++) V.frame(S, 0.15, aim);
    V.lean = lm?.far ? 5 : 3;
    V.frame(S, 1e-5, aim);
    to.getContext('2d')!.drawImage(cv, 0, 0);
    await rest();
  }
  cv.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
}
draw().catch(e => {
  // no WebGL 2: the words are all there without the pictures
  console.error(e);
  document.body.classList.add('blind');
});
