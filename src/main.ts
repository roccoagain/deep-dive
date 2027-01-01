// Input, menus, HUD, records and the frame loop.
import type { BiomeId, ClassDef, ClassId, EliteId, Enemy, EnemyId, GameEvent, Input, ItemId, ModId, PerilCue, Pt, SkillInput, Thing } from './types';
import { NAMES } from './kits';
import { MELT_OUT } from './fire';
import { gearCd } from './gear';
import { BROOD_MAX, FULL, KING_FORM, KING_T } from './brood';
import { guards } from './kits';
import { INK, Renderer, type Sheet } from './render';
import { View } from './view';
import { Sim, CHARGE_TIME, SONAR_CD, EARSHOT } from './sim';
import {
  CLASSES,
  DIFFS,
  ITEMS,
  ITEM_IDS,
  TIERS,
  BIOMES,
  MODS,
  PRESSURE,
  ENEMIES,
  ELITES,
  CHEST_LINES,
  SITE_INFO,
  keysOf,
} from './data';
import { ITEM_MODELS, SKILL_MODELS, SONAR_ICON, DIFF_MODELS, MODELS, type Part } from './models';
import { N, H, GameMap } from './map';
import { Gas } from './gas';
import { WARN } from './vents';
import { startLogo } from './logo';
import { esc, mark } from './text';
import { Diary } from './diary';
import { startAudio, sfx, ui, setVol, mood, pauseAudio } from './audio';

// Every id asked for here is in index.html, or in markup this file wrote a moment before.
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T,
  part = (e: HTMLElement, q: string) => e.querySelector<HTMLElement>(q)!,
  cv = $<HTMLCanvasElement>('game'),
  CK = keysOf(CLASSES);
const store = {
  get<T>(k: string, d: T): T {
    try {
      return JSON.parse(localStorage.getItem('fathoms.' + k) ?? 'null') ?? d;
    } catch {
      return d;
    }
  },
  set(k: string, v: unknown) {
    try {
      localStorage.setItem('fathoms.' + k, JSON.stringify(v));
    } catch {}
  },
};
interface Options {
  /** Index into the roster, and into the difficulties. */
  cls: number;
  /** The diver picked, by name: places in the roster move. */
  who?: ClassId;
  diff: number;
  sfx: number;
  music: number;
  crew: (ClassId | null)[];
  shake: boolean;
  nums: boolean;
}
const opt: Options = Object.assign(
  {
    cls: 0,
    diff: 1,
    sfx: 70,
    music: 50,
    crew: [null, null, null],
    shake: !matchMedia('(prefers-reduced-motion:reduce)').matches,
    nums: true,
  },
  store.get('options', {}),
);
const save = () => store.set('options', opt);
// A pick saved before Riveter came back is only a place in the roster, which he moved along by one.
if (opt.who) opt.cls = CK.indexOf(opt.who);
else if (store.get<Partial<Options>>('options', {}).cls !== undefined) opt.cls = (opt.cls | 0) + 1;
opt.cls = Math.max(0, Math.min(CK.length - 1, opt.cls | 0));
opt.who = CK[opt.cls];
/** What a key press asks for; kept a moment in case it cannot happen yet. */
type Press = SkillInput | 'use' | 'gear';
// Set up by boot. S is the run in progress: null on the menus, where nothing reads it.
let R!: Renderer,
  V!: View,
  S!: Sim,
  menuS!: Sim,
  state: 'boot' | 'title' | 'select' | 'play' | 'pause' | 'barter' | 'end' = 'boot',
  sheet!: Sheet,
  mouse = { x: innerWidth / 2, y: innerHeight / 2 },
  fade = 0,
  mapObj: GameMap | null = null;
const keys: Record<string, boolean> = {},
  I: Input = { mx: 0, mz: 0, ax: 0, az: 0, altT: 1, utilT: 1, specT: 1 },
  buf: Partial<Record<Press, number>> = {};
const mmss = (t: number) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');

// ---------- records: kept in this browser, and with the player's account when that is available ----------
interface Dive {
  won: number;
  stage: number;
  time: number;
  kills: number;
  level: number;
}
/** best is by diver and difficulty, as in "mako.open" or "mako.open.crew". */
interface Records {
  runs: number;
  wins: number;
  best: Partial<Record<string, Dive>>;
}
const LOOKS = Object.fromEntries(CK.map(k => [k, CLASSES[k].look])) as Record<ClassId, [string, string]>;
let recs = store.get<Records>('records', { runs: 0, wins: 0, best: {} }),
  cloud: { set(v: unknown): Promise<unknown> } | null = null;
const better = (a: Dive, b?: Dive) =>
  !b ||
  a.won > b.won ||
  (a.won === b.won && (a.stage > b.stage || (a.stage === b.stage && (a.won ? a.time < b.time : a.kills > b.kills))));
const merge = (a: Records, b: Records) => {
  const o: Records = {
    runs: Math.max(a.runs || 0, b.runs || 0),
    wins: Math.max(a.wins || 0, b.wins || 0),
    best: { ...a.best },
  };
  for (const [k, d] of Object.entries(b.best || {})) if (d && better(d, o.best[k])) o.best[k] = d;
  return o;
};
(async () => {
  try {
    const db = await window.claude?.use?.('db'),
      user = db && (await window.claude?.use?.('user'));
    const id = user && (await user.id());
    if (!db || !id) return;
    const d = db.doc('data/users/' + id + '/records'),
      s = await d.get();
    if (s.exists) {
      recs = merge(recs, s.data() as Records);
      store.set('records', recs);
      showRecs();
    } else if (s.metadata?.fromCache) return;
    cloud = d;
  } catch {}
})();
function record() {
  const p = S.p,
    r = {
      won: S.over === 'won' || S.beat ? 1 : 0,
      stage: S.stage + 1,
      time: Math.round(S.time),
      kills: S.kills,
      level: p.level,
    },
    k = p.cls + '.' + S.diff.id + (S.mates ? '.crew' : '');
  recs.runs++;
  if (r.won) recs.wins++;
  const nb = better(r, recs.best[k]);
  if (nb) recs.best = { ...recs.best, [k]: r };
  store.set('records', recs);
  try {
    cloud?.set(JSON.parse(JSON.stringify(recs))).catch?.(() => {});
  } catch {}
  return nb;
}
function showRecs() {
  $('tally').textContent = recs.runs ? `${+recs.runs} dive${recs.runs === 1 ? '' : 's'}, surfaced ${+recs.wins}` : '';
  if (state === 'select' && tab === 2) drawTab();
}

// ---------- icons cut from one rendered sheet ----------
const faces = {} as Record<ClassId, string>,
  /** Place on the sheet: items by id, skills by diver and index, difficulties as diff0. */
  iconIx: Record<string, number> = {};
const icon = (k: string, px = 32) => {
  const i = iconIx[k],
    s = sheet;
  return `<span class="ic" style="width:${px}px;height:${px}px;background-image:url(${s.url});background-size:${s.cols * px}px ${s.rows * px}px;background-position:-${(i % s.cols) * px}px -${Math.floor(i / s.cols) * px}px"></span>`;
};
function makeIcons() {
  const L: Part[][] = [];
  for (const k of ITEM_IDS) {
    iconIx[k] = L.length;
    L.push(ITEM_MODELS[k]());
  }
  for (const c of CK)
    SKILL_MODELS[c].forEach((f, i) => {
      iconIx[c + i] = L.length;
      L.push(f());
    });
  DIFF_MODELS.forEach((f, i) => {
    iconIx['diff' + i] = L.length;
    L.push(f());
  });
  iconIx.sonar = L.length;
  L.push(SONAR_ICON());
  sheet = R.sheet(L, 24);
  for (const c of CK)
    faces[c] = R.sheet([{ p: MODELS[c](), s: 0.78, y: c === 'anchor' ? 1.42 : 1.36, r: -0.5 }], 40).url;
}

// ---------- title and diver select ----------
/** A little mouse with one button lit. */
const mouseIcon = (right: boolean) =>
    `<svg class="mb" viewBox="0 0 9 11" role="img" aria-label="${right ? 'Right' : 'Left'}-click"><path fill="currentColor" d="M2 0h5v1h1v1h1v7H8v1H7v1H2v-1H1V9H0V2h1V1h1zM2 1v1H1v3h7V2H7V1zM1 6v3h1v1h5V9h1V6z" fill-rule="evenodd"/><path fill="currentColor" d="${right ? 'M5 1h2v1h1v3H5z' : 'M2 1h2v4H1V2h1z'}"/></svg>`,
  /** What fires each skill, by index: attack, main skill, dash (or guard), ultimate. */
  SKILL_CODE = [['M0'], ['M2'], ['Space', 'ShiftLeft', 'ShiftRight'], ['KeyQ']],
  SKILL_KEY = [mouseIcon(false), mouseIcon(true), 'Space', 'Q'],
  TABS = ['Overview', 'Skills', 'Records'];
let tab = 1,
  since = 9;
function pickCls(i: number) {
  opt.cls = (i + CK.length) % CK.length;
  opt.who = CK[opt.cls];
  since = 0;
  save();
  ui();
  drawSelect();
}
function drawTab() {
  const k = CK[opt.cls],
    c = CLASSES[k],
    most = (f: (c: ClassDef) => number) => Math.max(...CK.map(q => f(CLASSES[q])));
  if (tab === 1)
    $('tab').innerHTML =
      `<div class="sr pv"><div><kbd>Passive</kbd><b>${c.passive[0]}</b><p>${mark(c.passive[1])}</p></div></div>` +
      c.skills
        .map((s, i) => {
          return `<div class="sr"><div class="bx">${icon(k + i, 48)}</div><div><kbd>${SKILL_KEY[i]}</kbd><b>${s[0]}</b><p>${mark(s[1])}</p></div></div>`;
        })
        .join('');
  else if (tab === 0) {
    const bar = (n: string, v: number, m: number) =>
      `<div class="st"><span>${n}</span><i style="--w:${Math.round((v / m) * 100)}%"></i><b>${v}</b></div>`;
    $('tab').innerHTML = `<div class="ov">${bar(
      'Health',
      c.hp,
      most(q => q.hp),
    )}${bar('Armor', c.armor, most(q => q.armor) || 1)}${bar(
      'Speed',
      c.spd,
      most(q => q.spd),
    )}</div><div class="ov"><ul>${c.tips.map(t => `<li>${mark(t)}</li>`).join('')}</ul></div>`;
  } else
    $('tab').innerHTML = `<div class="ov"><table class="rc">${DIFFS.flatMap((d): [string, Dive | undefined][] => [
      [d.name, recs.best[k + '.' + d.id]],
      ...(recs.best[k + '.' + d.id + '.crew']
        ? ([[d.name + ', with crew', recs.best[k + '.' + d.id + '.crew']]] as [string, Dive | undefined][])
        : []),
    ])
      .map(([n, b]) => {
        return `<tr><td>${n}<td>${b ? (b.won ? 'Surfaced in ' + mmss(+b.time) : `Reached stage ${+b.stage}, ${+b.kills} kills`) : 'Not tried yet'}</tr>`;
      })
      .join('')}</table></div>`;
  $('tab').scrollTop = 0;
}
let slot = -1;
function drawCrew() {
  // three seats; tap one, then a face
  $('seats').innerHTML = [0, 1, 2]
    .map(i => {
      const c = opt.crew[i];
      return `<button id="s-${i}" aria-pressed="${slot === i}" aria-label="Crew seat ${i + 1}: ${c ? CLASSES[c].name : 'empty'}">${c ? `<img alt="" src="${faces[c]}" class="face">` : '<span>+</span>'}</button>`;
    })
    .join('');
  $('side').className = slot >= 0 ? 'pick' : '';
  const L = opt.crew.filter(c => c !== null),
    n = L.length;
  $('ctext').innerHTML =
    slot >= 0
      ? `<div id="faces">${CK.map(c => `<button id="f-${c}" title="${CLASSES[c].name}" aria-label="${CLASSES[c].name}"><img alt="" src="${faces[c]}" class="face"></button>`).join('')}<button id="f-none" title="Leave empty" aria-label="Leave empty"><span>×</span></button></div>`
      : `<b>${
          n ? L.map(c => CLASSES[c].name).join(', ') : 'Diving alone'
        }</b><span>${n ? 'Tap one to change them.' : 'Tap a seat to bring a teammate.'}</span>`;
  [0, 1, 2].forEach(
    i =>
      ($('s-' + i).onclick = () => {
        slot = slot === i ? -1 : i;
        ui();
        drawCrew();
        $('s-' + i).focus();
      }),
  );
  const set = (c: ClassId | null) => {
    const i = slot;
    opt.crew[i] = c;
    save();
    slot = -1;
    ui();
    drawCrew();
    $('s-' + i).focus();
  };
  if (slot >= 0) {
    CK.forEach(c => ($('f-' + c).onclick = () => set(c)));
    $('f-none').onclick = () => set(null);
  }
}
function drawSelect() {
  const k = CK[opt.cls],
    c = CLASSES[k];
  $('select').style.setProperty('--a', c.look[0]);
  $('roster').innerHTML = CK.map(
    (q, i) =>
      `<button role="tab" id="c-${q}" title="${CLASSES[q].name}" aria-label="${CLASSES[q].name}" aria-selected="${i === opt.cls}"><img alt="" src="${faces[q]}" class="face"></button>`,
  ).join('');
  $('wname').innerHTML = `${c.name}<small>${c.role}</small>`;
  $('tabs').innerHTML = TABS.map(
    (t, i) => `<button role="tab" id="t-${i}" aria-selected="${i === tab}">${t}</button>`,
  ).join('');
  $('diffs').innerHTML = DIFFS.map(
    (d, i) =>
      `<button role="radio" id="d-${d.id}" aria-label="${d.name}" title="${d.name}" aria-checked="${i === opt.diff}">${icon('diff' + i, 48)}</button>`,
  ).join('');
  const d = DIFFS[opt.diff];
  $('dtext').innerHTML = `<b>${d.name}</b><span>${d.blurb}</span>`;
  CK.forEach(
    (q, i) =>
      ($('c-' + q).onclick = () => {
        pickCls(i);
        $('c-' + q).focus();
      }),
  );
  TABS.forEach(
    (_, i) =>
      ($('t-' + i).onclick = () => {
        tab = i;
        ui();
        drawSelect();
        $('t-' + i).focus();
      }),
  );
  DIFFS.forEach(
    (q, i) =>
      ($('d-' + q.id).onclick = () => {
        opt.diff = i;
        save();
        ui();
        drawSelect();
        $('d-' + q.id).focus();
      }),
  );
  drawCrew();
  drawTab();
}
function toMenu(to: 'title' | 'select' = 'title') {
  const fresh = !['title', 'select'].includes(state);
  state = to;
  S = null!;
  $('title0').hidden = to !== 'title';
  $('select').hidden = to !== 'select';
  $('hud').hidden = $('pause').hidden = $('barter').hidden = $('end').hidden = true;
  document.body.classList.remove('playing');
  if (fresh) {
    V.setStage(menuS, CHAPEL);
    fade = 0;
  }
  since = 0;
  slot = -1;
  opt.crew = [0, 1, 2].map(i => {
    const c = opt.crew?.[i]; // a saved seat may name a diver who is gone
    return c && CLASSES[c] ? c : null;
  });
  showRecs();
  if (to === 'select') drawSelect();
  mood('shelf', 0.12, false);
  $('vig').style.opacity = '0';
}
/** Only under `bun run dev`: an overview of every dive goes to dev.ts, which adds it to dives/dives.jsonl. */
let diary: Diary | null = null;
function keepDive(left = false) {
  if (!diary) return;
  const id = crypto.randomUUID(),
    p = S.me,
    dive = {
      id,
      cls: p.cls,
      diff: S.diff.id,
      seed,
      crew: S.mates,
      over: left && !S.over ? 'left' : S.over === 'won' || S.beat ? 'won' : S.killer === 'Gave up' ? 'quit' : 'dead',
      stage: S.stage + 1,
      time: Math.round(S.time),
      kills: S.kills,
      items: p.itemOrder.length,
      level: p.level,
      killer: S.killer,
      log: diary.finish(),
    };
  diary = null;
  if (S.time < 5) return;
  navigator.sendBeacon('/dives', JSON.stringify(dive));
  if (left) return;
  $('note')?.remove();
  const box = document.createElement('input');
  box.id = 'note';
  box.maxLength = 500;
  box.placeholder = 'How did that dive feel? Saved with it.';
  box.setAttribute('aria-label', 'Note about this dive');
  box.style.cssText = 'width:100%;padding:10px;font:inherit;color:inherit;background:#0006;border:1px solid #fff4';
  box.onchange = () => navigator.sendBeacon('/dives', JSON.stringify({ id, note: box.value }));
  // no value may come back from this: false would swallow the key
  box.onkeydown = e => {
    if (e.key === 'Enter') box.blur();
  };
  $('einv').after(box);
}
if (process.env.NODE_ENV !== 'production') window.addEventListener('pagehide', () => keepDive(true));
let seed = 0;
function start() {
  startAudio();
  setVol('sfx', opt.sfx / 100);
  setVol('music', opt.music / 100);
  ui();
  S = new Sim({
    cls: CK[opt.cls],
    diff: DIFFS[opt.diff].id,
    seed: (seed = (Math.random() * 1e9) | 0),
    crew: opt.crew.filter(c => c !== null),
  });
  if (process.env.NODE_ENV !== 'production') {
    // localhost:3000/?at=vents starts there, as if on stage 2, with a few items
    const at = new URLSearchParams(location.search).get('at') as BiomeId;
    if (BIOMES[at]) {
      S.stage = 1;
      S.time = S.pressTime = 300;
      for (const i of ['bearings', 'coral', 'bulkhead', 'rust', 'harpoon', 'leech'] as const) S.addItem(i);
      S.p.gold = 150;
      S.loadStage(at, []);
      S.events.length = 0;
    }
    diary = new Diary(S);
  }
  mapObj = null;
  hudCache = {};
  $('toast').innerHTML = '';
  $('title0').hidden = $('select').hidden = $('end').hidden = $('pause').hidden = $('barter').hidden = true;
  $('hud').hidden = false;
  document.body.classList.add('playing');
  state = 'play';
  for (const k in keys) keys[k] = false;
  buildSkills();
  toast(
    `<div>WASD to move. Hold ${mouseIcon(false)} to attack.<br>Skills: ${mouseIcon(true)}, Space or Shift to dash or guard, Q for your ultimate.<br>F opens things. R is sonar: it finds things, and wakes them.</div>`,
    9000,
  );
  drawItems();
  cv.focus();
  pauseAudio(false);
}

// ---------- HUD ----------
let hudCache: Record<string, unknown> = {};
/** Touch the page only when the value has changed. */
const put = <T>(k: string, v: T, f: (v: T) => void) => {
  if (hudCache[k] !== v) {
    hudCache[k] = v;
    f(v);
  }
};
function buildSkills() {
  const c = S.p.cls;
  const slot = (id: string, k: string, key: string) =>
    `<div class="sk" id="${id}"><div class="bx">${icon(k, 48)}<u></u><b></b><span class="n"></span></div>${key}</div>`;
  $('br').innerHTML = `<div id="heard" hidden></div><div class="sk" id="gear" hidden></div>` + slot('sonar', 'sonar', 'R: Sonar') + [1, 2, 3].map(i => slot('sk' + i, c + i, SKILL_KEY[i])).join('');
}
/** What an item does, and in red what a cursed one costs. */
const about = (i: ItemId) => ITEMS[i].d + (ITEMS[i].cd ? ` Ready again after ${f1(gearCd(S, i))} s.` : '') + (ITEMS[i].bad ? ` <span style="color:${INK.red}">${ITEMS[i].bad}</span>` : '');
function drawItems() {
  $('items').innerHTML = S.p.itemOrder
    .map(i => `<span class="t${ITEMS[i].t}">${icon(i, 32)}${S.n(i) > 1 ? `<em>${S.p.items[i]}</em>` : ''}</span>`)
    .join('');
}
const invHtml = () =>
  S.p.itemOrder
    .map(
      i =>
        `<div>${icon(i, 40)}<span><span class="t${ITEMS[i].t}">${ITEMS[i].n}${S.n(i) > 1 ? ' ×' + S.p.items[i] : ''}</span><p>${about(i)}</p></span></div>`,
    )
    .join('') || '<p>No items yet. Open a chest.</p>';
function toast(html: string, ms = 3600) {
  const t = $('toast'),
    d = document.createElement('div');
  d.className = 'px';
  d.innerHTML = html;
  t.append(d);
  while (t.children.length > 2) t.firstChild!.remove();
  setTimeout(() => d.remove(), ms);
}
let titleT = 0;
const title = (a: string, b: string, c: string, s = 3.4) => {
  $('title').innerHTML = `<b>${a}</b><span>${b}</span>${c ? `<p>${c}</p>` : ''}`;
  $('title').hidden = false;
  titleT = s;
};
const modLine = (m: ModId[]) => m.map(k => `${MODS[k].name}: ${MODS[k].d}`).join('<br>');
function promptFor(t: Thing) {
  const c = t.cost ? `<span class="coin"></span>${t.cost}` : t.cost === 0 ? 'Free' : '',
    K = `<kbd>F</kbd>`,
    L = CHEST_LINES[t.kind];
  if (t.locked) return `${L}<p>Locked until the beacon is charged</p>`;
  switch (t.kind) {
    case 'chest':
      return `${K}${L} ${c}`;
    case 'big':
      return `${K}${L} ${c}<p>Holds a Relic or better</p>`;
    case 'legend':
      return `${K}${L} ${c}<p>Holds a Leviathan item</p>`;
    case 'trio': {
      const it = t.items![S.trioSlot(t)];
      return `${K}<span class="t${ITEMS[it].t}">${ITEMS[it].n}</span> ${c}<p>${ITEMS[it].d}</p>`;
    }
    case 'clam':
      return `${K}${L} ${c}<p>Under even odds of an item. The price climbs each try.</p>`;
    case 'altar':
      return `${K}${L}<p>Calls an elite pack. They carry extra salvage.</p>`;
    case 'idol':
      return `${K}Take <span class="t4">${ITEMS[t.item!].n}</span><p>${about(t.item!)}</p><p>Free, but you can never put it down.</p>`;
    case 'locker': {
      const old = S.p.gear;
      return `${K}Take <span class="t5">${ITEMS[t.item!].n}</span> ${c === 'Free' ? '' : c}<p>${about(t.item!)}</p><p>${old ? `You leave your ${ITEMS[old].n} here.` : 'Gear: use it with E.'}</p>`;
    }
    case 'vent':
      return `${K}${L} ${c}<p>Restores half your health</p>`;
    case 'swap': {
      const it = ITEMS[t.item!];
      return `${K}Trade for <span class="t${it.t}">${it.n}</span><p>${it.d}</p><p>${S.offers(t).length ? `Costs one ${TIERS[it.t].name} item, your choice.` : `You have no other ${TIERS[it.t].name} item to give.`}</p>`;
    }
    case 'beacon':
      return S.beacon.state === 'idle'
        ? `${K}Wake the beacon<p>${S.map.lair ? 'There is something under this.' : S.arena ? 'The last thing down here will answer.' : 'A boss will answer. Beat it and hold the ring.'}</p>`
        : `${K}Overcharge the beacon<p>An item for every 20 s inside the ring. Pressure climbs twice as fast.</p>`;
    case 'gate':
      return t.dest === 'surface'
        ? `${K}Surface<p>End the run and win</p>`
        : `${K}${t.dest === 'deeper' ? 'Dive deeper: ' : ''}${BIOMES[t.biome!].name}${BIOMES[t.biome!].danger ? `<p style="color:${INK.red}">${BIOMES[t.biome!].danger}</p>` : ''}<p>${modLine(t.mods!)}</p>${S.p.gold >= 1 && !S.keeps(t) ? '<p>Salvage you have left turns into a little XP</p>' : ''}`;
  }
  return '';
}
/** Where an arrow to something goes, or null when it is in view. */
function edge(q: Pt) {
  const s = R.worldToScreen(q.x, 1, q.z),
    m = 60,
    w = innerWidth,
    h = innerHeight;
  if (s.x > m && s.x < w - m && s.y > m && s.y < h - m) return null;
  const a = Math.atan2(s.y - h / 2, s.x - w / 2),
    k = Math.min((w / 2 - 230) / Math.abs(Math.cos(a) || 0.01), (h / 2 - 110) / Math.abs(Math.sin(a) || 0.01));
  return `translate(${Math.round(w / 2 + Math.cos(a) * k)}px,${Math.round(h / 2 + Math.sin(a) * k)}px) rotate(${Math.round((a + Math.PI / 2) / 0.2618) * 15}deg)`;
}
/** The last sonar: how long its report stays up, and what it found. */
let report = { t: 0, n: 0 };
/** What the last sonar turned up, and where a horde comes from: pointed at for a few seconds. */
let finds: (Pt & { t: number; el: HTMLElement })[] = [];
function point(q: Pt, t: number, look = '') {
  const el = document.createElement('div');
  el.className = 'find' + look;
  el.innerHTML = '<i></i>';
  $('hud').append(el);
  finds.push({ x: q.x, z: q.z, t, el });
}
function drawFinds(dt: number) {
  finds = finds.filter(f => {
    if ((f.t -= dt) <= 0) {
      f.el.remove();
      return false;
    }
    const at = edge(f);
    f.el.hidden = !at;
    if (at) f.el.style.transform = at;
    f.el.style.opacity = String(Math.min(1, f.t));
    return true;
  });
}
/** An elite boss carries its power in its name. */
const bossName = (t: EnemyId, el: EliteId | null) =>
  el ? `<span style="color:${ELITES[el].color}">${ELITES[el].name}</span> ${ENEMIES[t].name.replace(/^The /, '')}` : ENEMIES[t].name;
function hud(dt: number) {
  const p = S.p,
    B = S.beacon;
  put('g', Math.floor(p.gold), v => ($('goldv').textContent = v.toLocaleString('en-US')));
  put('ck', Math.floor(S.time), v => ($('clock').textContent = mmss(v)));
  put('pn', S.pressureName, v => ($('pname').textContent = v));
  let a = 0;
  while (a < PRESSURE.length - 1 && S.C >= PRESSURE[a + 1][0]) a++;
  const lo = PRESSURE[a][0],
    hi = PRESSURE[a + 1]?.[0] ?? lo * 2;
  put('pf', Math.round(((S.C - lo) / (hi - lo)) * 60), v => ($('pfill').style.width = Math.min(100, v / 0.6) + '%'));
  put('hp', Math.ceil(p.hp) + '/' + p.maxHp, v => {
    $('hpt').textContent = v.replace('/', ' / ');
    const w = Math.max(0, (p.hp / p.maxHp) * 100) + '%';
    $('hpf').style.width = w;
    $('hplag').style.width = w;
  });
  put('sh', Math.ceil(p.shield), v => ($('hps').style.width = Math.min(100, (v / p.maxHp) * 100) + '%'));
  put('lv', p.level, v => ($('lv').textContent = 'Level ' + v));
  put('xp', Math.floor((p.xp / S.xpNeed(p.level)) * 100), v => ($('xpf').style.width = v + '%'));
  for (const i of [1, 2, 3]) {
    const ready = p.ch[i] > 0 || (i === 1 && !!p.weapon) || (i === 3 && p.melt > 0),
      act =
        (i === 3 && (p.over > 0 || p.melt > 0 || p.pool || p.evis || p.cull || p.king)) ||
        (i === 2 && (p.dash || p.mist > 0 || p.heave > 0 || p.echo)) ||
        (i === 1 && (p.weapon || p.parry > 0 || p.crabs?.some(c => c.at === 'on' && c.meal >= FULL)));
    const cd = i ? S.cdOf(i) : 1,
      f = i && p.ch[i] < p.maxCh[i] && !(i === 1 && p.weapon) && !(i === 3 && p.melt > 0) ? Math.min(360, Math.ceil((p.cd[i] / cd) * 120) * 3) : 0;
    put(
      's' + i,
      `${+ready}|${+!!act}|${f}|${ready ? '' : !p.maxCh[i] ? '×' : p.cd[i] < 1 ? p.cd[i].toFixed(1) : Math.ceil(p.cd[i])}|${p.maxCh[i] > 1 ? p.ch[i] : ''}`,
      v => {
        const [r, c, h, t, n] = v.split('|'),
          e = $('sk' + i);
        e.className = 'sk' + (r === '0' ? ' off' : '') + (c === '1' ? ' up' : '');
        part(e, 'u').style.setProperty('--left', h + 'deg');
        part(e, 'u').hidden = h === '0';
        part(e, '.bx b').textContent = t;
        part(e, '.n').textContent = n;
      },
    );
  }
  put('ge', p.gear ?? '', v => {
    const e = $('gear');
    e.hidden = !v;
    e.innerHTML = v && `<div class="bx">${icon(v, 48)}<u></u><b></b></div>E`;
    hudCache.gt = undefined;
  });
  if (p.gear)
    put('gt', p.gearT > 0 ? `${Math.min(360, Math.ceil((p.gearT / gearCd(S, p.gear)) * 120) * 3)}|${p.gearT < 1 ? p.gearT.toFixed(1) : Math.ceil(p.gearT)}` : '', v => {
      const [h, t] = v.split('|'),
        e = $('gear');
      e.className = 'sk' + (v ? ' off' : '');
      part(e, 'u').style.setProperty('--left', h + 'deg');
      part(e, 'u').hidden = !v;
      part(e, '.bx b').textContent = t ?? '';
    });
  // sonar: pulses when it would help, and turns red while the deep is still stirred up by the last few
  {
    const f = S.sonarCd > 0 ? Math.ceil((S.sonarCd / SONAR_CD) * 120) * 3 : 0,
      lost = B.state === 'idle' && !S.things[0].seen && S.stageTime > 25;
    put(
      'sn',
      `${f}|${f ? (S.sonarCd < 1 ? S.sonarCd.toFixed(1) : Math.ceil(S.sonarCd)) : ''}|${f ? ' off' : lost ? ' hint' : ''}${S.loud > 1.5 ? ' loud' : ''}`,
      v => {
        const [h, t, c] = v.split('|'),
          e = $('sonar');
        e.className = 'sk' + c;
        part(e, 'u').style.setProperty('--left', h + 'deg');
        part(e, 'u').hidden = h === '0';
        part(e, '.bx b').textContent = t;
      },
    );
  }
  // and what the last one did: found this much, woke this many
  report.t -= dt;
  put(
    'hd',
    report.t > 0
      ? `${report.n}|${S.enemies.filter(e => e.awake && !e.dead && !e.owner && Math.hypot(e.x - p.x, e.z - p.z) < EARSHOT).length}`
      : '',
    v => {
      const [n, h] = v.split('|');
      $('heard').hidden = !v;
      $('heard').innerHTML = v && `<span>${+n ? n + ' found' : 'Nothing new'}</span>${+h ? `<b>${h} hunting you</b>` : ''}`;
    },
  );
  drawFinds(dt);
  if (S.mates) {
    put(
      'crewn',
      S.team.length,
      () =>
        ($('crew').innerHTML = S.team
          .slice(1)
          .map(
            (q, i) =>
              `<div id="m${i}" style="--c:${q.c.look[0]}"><span class="fc"><img alt="" src="${faces[q.cls]}" class="face"></span><span><b>${q.name}</b><i><u></u></i><small></small></span></div>`,
          )
          .join('')),
    );
    S.team.slice(1).forEach((q, i) =>
      put(
        'm' + i,
        `${Math.ceil((q.hp / q.maxHp) * 50)}|${q.down ? 'Down ' + Math.ceil(q.downT) + ' s' : q.dead ? 'Back next stage' : q.brain!.mood}|${q.down ? 1 : 0}|${q.dead ? 1 : 0}`,
        v => {
          const [h, t, d, x] = v.split('|'),
            e = $('m' + i);
          e.className = (d === '1' ? 'down' : '') + (x === '1' ? ' out' : '');
          part(e, 'u').style.width = +h * 2 + '%';
          part(e, 'small').textContent = t;
        },
      ),
    );
  } else put('crewn', 0, () => ($('crew').innerHTML = ''));
  put('dn', p.down ? Math.ceil(p.downT) + '|' + (p.helped ? 1 : 0) + '|' + Math.floor(p.rev * 20) : '', v => {
    $('downed').hidden = !v;
    if (v) {
      const [t, h, u] = v.split('|');
      $('downed').innerHTML =
        `<b>You're down</b><span>${h === '1' ? 'Hold on, help is here' : `${t} s of air left. Your crew is coming.`}</span><div><i style="width:${+u * 5}%"></i></div>`;
    }
  });
  const gauges: Partial<Record<ClassId, () => [text: string, fill: number]>> = {
    riveter: () => ['Steady hands', p.steady],
    anchor: () => ['Slam', p.weapon ? 0 : p.combo / 2],
    marlin: () => ['Combo', p.combo / 2],
    mako: () => ['Cold blood', p.grey / (p.maxHp * 0.4)],
    flare: () => p.melt > 0 ? ['Meltdown', Math.max(0, (p.hp / p.maxHp - MELT_OUT) / (1 - MELT_OUT))] : ['Alight', Math.min(1, S.enemies.filter(e => e.burn > 0 && !e.dead).length / 10)],
    brood: () => (p.king ? ['King crab', 1 - p.king.t / (KING_T + KING_FORM)] : [`Shells guarding you: ${guards(p)}`, guards(p) / BROOD_MAX]),
  };
  const ga = gauges[p.cls]?.();
  if (ga)
    put('mo', Math.round(ga[1] * 40), v => {
      $('momf').style.width = v * 2.5 + '%';
      $('mom').className = v >= 39 ? 'max' : '';
    });
  put('mv', ga ? ga[0] : '', v => {
    $('mom').hidden = !v;
    $('momn').textContent = v;
  });
  const bs = S.enemies.filter(e => e.boss && !e.dead);
  put('bn', bs.map(e => e.id).join(), () => {
    const e = $('boss');
    e.hidden = !bs.length;
    if (bs.length)
      e.innerHTML = `<b>${[...new Set(bs.map(e => bossName(e.type, e.elite)))].join(' and ')}</b><small>${bs.length === 1 ? (bs[0].elite ? ELITES[bs[0].elite].boss : bs[0].def.sub) : 'Twin tyrants'}</small><div class="bar"><i></i></div>`;
  });
  if (bs.length)
    put('bh', Math.round((bs.reduce((a, e) => a + e.hp, 0) / bs.reduce((a, e) => a + e.maxHp, 0)) * 400), v => {
      const q = part($('boss'), 'i');
      if (q) q.style.width = v / 4 + '%';
    });
  chargeBar(bs.length > 0);
  const seen = S.things[0].seen;
  let o: [string, string];
  if (B.state === 'idle')
    o = seen ? ['Wake the beacon when ready', 'Marked on the map'] : ['Find the beacon', 'R for sonar, but you will be heard'];
  else if (B.state === 'charging') {
    const al = !B.bosses || B.bosses.some(e => !e.dead);
    o = S.arena
      ? S.map.lair
        ? ['Kill the Nothing', bs[0]?.shut ? 'It cannot be hurt while its eye is shut' : 'Strike while it is looking']
        : ['Kill the Bathyarch', '']
      : [
          B.charge < CHARGE_TIME ? 'Hold the ring' : 'Ring charged',
          al ? 'Boss still alive' : B.inside ? 'Kills speed it up' : 'Get back in the ring',
        ];
  } else if (B.state === 'over')
    o = [`Overcharging: ${Math.ceil(20 - B.over)} s to the next item`, 'Pressure is climbing twice as fast'];
  else o = S.arena ? ['Surface, or dive deeper', ''] : ['Take a trench', 'Or finish looting first'];
  put('ob', o.join('|'), () => ($('obj').innerHTML = o[0] + `<small>${o[1]}</small>`));
  const hurtMate = !p.dead && S.team.find(q => q.down && Math.hypot(q.x - p.x, q.z - p.z) < 2.3),
    t = hurtMate ? null : S.nearThing,
    ph = hurtMate
      ? `Reviving ${hurtMate.name || 'teammate'}: ${Math.floor(hurtMate.rev * 100)}%<p>Stay close</p>`
      : t && !p.dead
        ? promptFor(t)
        : '';
  put('pr', ph, v => {
    $('prompt').hidden = !v;
    $('prompt').innerHTML = v;
  });
  if (t && t.cost) put('af', p.gold >= t.cost, v => ($('prompt').style.borderColor = v ? INK.gold : '#3e4248'));
  else put('af', null, () => ($('prompt').style.borderColor = ''));
  // pointer to the beacon or the way out
  const g = B.state === 'done' ? S.things.find(q => q.kind === 'gate') : S.things[0];
  const ar = $('arrow');
  let show = !!g && g.seen && B.state !== 'over' && !p.dead;
  if (g && show) {
    const at = edge(g);
    if (at) ar.style.transform = at;
    else show = false;
  }
  put('ar', show, v => (ar.hidden = !v));
  const low = p.hp < p.maxHp * 0.3 ? 0.22 + 0.14 * Math.sin(performance.now() / 160) : 0;
  $('vig').style.opacity = String(Math.max(p.flash > 0 ? 0.5 : 0, low));
  if (titleT > 0 && (titleT -= dt) <= 0) $('title').hidden = true;
  if ((mapT -= dt) <= 0) {
    mapT = 0.12;
    drawMap();
  }
}
// Beacon progress: slim while the boss lives, large once the ring is all that is left.
let chLast = 0,
  chBump = 0;
function chargeBar(boss: boolean) {
  const B = S.beacon,
    el = $('charge'),
    on = !S.arena && (B.state === 'charging' || B.state === 'over');
  put('cs', on, v => (el.hidden = !v));
  if (!on) {
    chLast = 0;
    return;
  }
  const over = B.state === 'over',
    v = over ? B.over / 20 : B.charge / CHARGE_TIME,
    full = !over && v >= 1;
  if (B.charge - chLast > 0.3) chBump = 5;
  chLast = B.charge;
  if (chBump > 0) chBump--;
  put(
    'cc',
    `${boss ? 'slim' : ''} ${over ? 'ocharge' : ''} ${full ? 'full' : ''} ${!B.nIn && !full ? 'out' : ''} ${chBump ? 'bump' : ''}`,
    c => (el.className = c),
  );
  put('ct', full ? 'Ring charged' : over ? 'Overcharge' : 'Charging beacon', t => (part(el, 'b').textContent = t));
  put(
    'cn',
    full
      ? boss
        ? 'Kill the boss'
        : '100%'
      : !B.nIn
        ? 'Return to the ring'
        : S.mates && B.nIn < B.nUp!
          ? `${B.nIn} of ${B.nUp} in the ring, ${Math.floor(v * 100)}%`
          : over
            ? `Next item in ${Math.ceil(20 - B.over)} s`
            : `${Math.floor(v * 100)}%`,
    t => (part(el, '.n').textContent = t),
  );
  put('cv', Math.round(v * 260), w => (part(el, 'i').style.width = w / 2.6 + '%'));
}
let mapT = 0;
const mc = $<HTMLCanvasElement>('map').getContext('2d')!,
  mi = mc.createImageData(N, N);
const DOT: Record<Thing['kind'], string> = {
  chest: INK.cyan,
  big: INK.cyan,
  legend: INK.cyan,
  trio: INK.cyan,
  clam: INK.cyan,
  altar: INK.cyan,
  idol: TIERS[4].color,
  locker: TIERS[5].color,
  swap: INK.cyan,
  vent: INK.soft,
  barrel: '#7d858e',
  beacon: INK.white,
  gate: INK.white,
};
/** On the map, whatever cannot be opened until the beacon is charged. */
const SHUT = '#a3abb5';
function drawMap() {
  const d = mi.data,
    M = S.map;
  for (let k = 0; k < N * N; k++) {
    const j = k * 4,
      v = S.reveal[k];
    if (!v) {
      d[j + 3] = 0;
      continue;
    }
    const w = M.solid[k];
    d[j] = w ? 34 : 92;
    d[j + 1] = w ? 37 : 97;
    d[j + 2] = w ? 41 : 103;
    d[j + 3] = 255;
  }
  mc.putImageData(mi, 0, 0);
  const dot = (x: number, z: number, c: string, s: number) => {
    mc.fillStyle = c;
    mc.fillRect(Math.round(x + H - s / 2), Math.round(z + H - s / 2), s, s);
  };
  for (const s of M.sites || []) if (S.reveal[M.idx(s.x, s.z)] && s.kind === 'spring') dot(s.x, s.z, INK.green, 6);
  for (const v of M.vents) {
    const on = S.heat?.at === v;
    if (!on && !S.reveal[M.idx(v.x, v.z + (v.r > 9 ? 4 : 0))]) continue;
    if (on) {
      mc.fillStyle = INK.red;
      mc.globalAlpha = S.heat!.t < WARN && Math.floor(S.time * 4) % 2 ? 0.25 : 0.6;
      mc.beginPath();
      mc.arc(v.x + H, v.z + H, v.r, 0, 7);
      mc.fill();
      mc.globalAlpha = 1;
    } else dot(v.x, v.z, INK.dark, 4);
  }
  for (const t of S.things)
    if (t.seen && !t.used) {
      if (t.kind === 'beacon' || t.kind === 'gate') {
        dot(t.x, t.z, INK.dark, 8);
        dot(t.x, t.z, DOT[t.kind], 6);
      } else dot(t.x, t.z, S.shut(t) ? SHUT : DOT[t.kind], t.kind === 'barrel' ? 2 : 4);
    }
  for (const q of S.picks) if (q.kind === 'item') dot(q.x, q.z, INK.gold, 3);
  for (const e of S.enemies)
    if (e.boss && !e.hidden) dot(e.x, e.z, INK.red, 6);
    else if (e.mark > 0 && !e.owner) dot(e.x, e.z, INK.red, 2);
  for (const q of S.team)
    if (q !== S.me && (!q.dead || q.down)) {
      dot(q.x, q.z, INK.dark, 5);
      dot(q.x, q.z, q.down ? (Math.floor(S.time * 4) % 2 ? INK.red : INK.white) : q.c.look[0], 3);
    }
  dot(S.p.x, S.p.z, INK.dark, 6);
  dot(S.p.x, S.p.z, INK.white, 4);
}

/** The run whose player has been told what sonar stirs up. */
let told: Sim | null = null;
/** The same for eruptions. */
let shaken: Sim | null = null;
/** What is said the first time in a run that a place does something. */
const PERIL: Partial<Record<PerilCue, [string, string]>> = {
  swell: ['A swell is coming.', 'Get behind a rock, or it sweeps you along. Enemies thrown against rock are dazed.'],
  crack: ['The column is falling.', 'Get out from under, and let your enemies stand there.'],
  tick: ['An old mine.', 'It goes off when you come close or hit it. So do the ones around it.'],
  hum: ['The crystals are ringing.', 'In a moment they burn along the red line, for a few seconds.'],
  shadow: ['Something falls from above.', 'Get out from under it. Then stay by it: it heals you, and your enemies too.'],
};
let warned: { S: Sim | null; k: Set<PerilCue> } = { S: null, k: new Set() };
function onEvent(e: GameEvent) {
  const far = (e.t === 'rumble' || e.t === 'erupt' || e.t === 'peril') && Math.hypot(e.x - S.me.x, e.z - S.me.z) > (e.t === 'peril' ? 24 : 32);
  if (!far) sfx(e);
  if (e.t === 'down' && e.who !== S.me)
    return toast(`<span style="color:#ff8a96">${e.who.name} is down.</span><p>Stand close to revive.</p>`, 3200);
  if (e.t === 'gone') return toast(`<span>${e.who.name} is out until the next stage.</span>`, 3200);
  if (e.t === 'scout') return toast(`<span>${e.who.name} found the beacon.</span><p>It is on your map.</p>`, 3200);
  if (e.al) return;
  switch (e.t) {
    case 'item': {
      const i = ITEMS[e.id];
      drawItems();
      toast(
        `${icon(e.id, 48)}<span><span class="t${i.t}" style="font-size:26px">${i.n}</span><p>${about(e.id)}</p></span>`,
        4600,
      );
      break;
    }
    case 'gear': {
      const i = ITEMS[e.id];
      toast(`${icon(e.id, 48)}<span><span class="t5" style="font-size:26px">${i.n}</span><p>${about(e.id)} Use it with E.</p></span>`, 5200);
      break;
    }
    case 'barter':
      barter(e.thing);
      break;
    case 'swapped':
      drawItems();
      break;
    case 'revive':
      drawItems();
      toast('<span>Second Lung gives out. You breathe again.</span>');
      break;
    case 'spawn':
      if (e.elite && !e.boss && !(S.metEl ||= {})[e.elite]) {
        S.metEl[e.elite] = 1;
        const q = ELITES[e.elite];
        toast(
          `<span><span style="color:${q.color};font-size:26px">${q.name} ${ENEMIES[e.type].name}</span><p>${q.d}</p></span>`,
          5200,
        );
      }
      break;
    case 'boss':
      title(
        e.types.map((t, i) => bossName(t, e.elites[i]!)).join(' and '),
        e.types.length > 1 ? 'Twin tyrants' : e.elites[0] ? ELITES[e.elites[0]].boss : (ENEMIES[e.types[0]].sub ?? ''),
        '',
        3,
      );
      break;
    case 'found':
      if (e.kind !== 'barrel') report.n++;
      // nothing for barrels: there are too many
      if (e.kind !== 'barrel' && e.kind !== 'beacon' && finds.length < 8) point(e, 4);
      break;
    case 'horde':
      title('', `<span style="color:${INK.red}">A horde is coming</span>`, '', 2.4);
      for (const q of e.from) point(q, 5, ' foe');
      break;
    case 'sonar':
      report = { t: 9, n: 0 };
      break;
    case 'swarm':
      if (told !== S) {
        told = S;
        toast(
          `<span><span style="color:${INK.red};font-size:26px">They heard that.</span><p>All within ${EARSHOT} m are coming, and more with them. For a few seconds they take 20% more damage. Ping again too soon and the swarm grows.</p></span>`,
          7000,
        );
      }
      break;
    case 'quake':
      toast(
        `<span style="color:${INK.green};font-size:26px">The rock splits open.</span><p>A sealed cave is on your map. The chest inside is free.</p>`,
        5600,
      );
      break;
    case 'rumble':
      if (!far) toast(`<span style="color:${INK.red};font-size:26px">The ground is shaking.</span>${shaken === S ? '' : '<p>A vent is about to erupt. Stay off the red until it cools, and let your enemies stand in it.</p>'}`, shaken === S ? 2400 : 6000);
      if (!far) shaken = S;
      break;
    case 'peril': {
      const q = PERIL[e.k];
      if (far || !q) break;
      const met = warned.S === S && warned.k.has(e.k);
      if (warned.S !== S) warned = { S, k: new Set() };
      warned.k.add(e.k);
      // the swell reaches everyone, every time; the rest is plain to see once you know it
      if (!met || e.k === 'swell') toast(`<span><span style="color:${INK.red};font-size:26px">${q[0]}</span>${met ? '' : `<p>${q[1]}</p>`}</span>`, met ? 2200 : 6000);
      break;
    }
    case 'site':
      title(...SITE_INFO[e.kind], '', 2.6);
      break;
    case 'charged':
      title('Beacon charged', S.arena ? 'The deep goes quiet' : 'Two trenches open', '', 2.6);
      if (S.arena) S.beat = true;
      break;
    case 'overcharge':
      title('Overcharge', 'Stay as long as you dare', '', 2.4);
      break;
    case 'blackout':
      toast('<span>Something puts out your lamp.</span>', 2400);
      break;
    case 'phase':
      toast(`<span>${e.twice ? 'It gets back up.' : e.shut ? 'It shuts its eye. Kill its brood.' : (e.who && ENEMIES[e.who].fury) || 'The Bathyarch rises.'}</span>`, 2400);
      break;
    case 'altar':
      toast('<span>Blood in the water.</span>', 2400);
      break;
    case 'cashed':
      toast(`<span><span class="coin"></span>${e.gold.toLocaleString('en-US')} left over<p>Turned into ${e.xp.toLocaleString('en-US')} XP.</p></span>`, 5000);
      break;
    case 'poor':
      put('po', performance.now(), () => {
        $('prompt').style.translate = '6px 0';
        setTimeout(() => ($('prompt').style.translate = ''), 70);
      });
      break;
  }
}

// ---------- pause and end ----------
const crewHtml = () => {
  const tot = S.team.reduce((a, q) => a + q.dealt, 0) || 1;
  return (
    `<h3><span>Crew</span><small>Share of damage</small></h3>` +
    S.team
      .map(
        q =>
          `<div class="cr" style="--c:${q.c.look[0]}"><span class="fc"><img alt="" src="${faces[q.cls]}" class="face"></span><span><b>${q.name || 'You'}</b> ${q.c.name}, level ${q.level}<i><u style="width:${Math.round((q.dealt / tot) * 100)}%"></u></i><span class="ci">${q === S.me ? '' : q.itemOrder.map(i => `<span title="${ITEMS[i].n}">${icon(i, 24)}${(q.items[i] || 0) > 1 ? `<em>${q.items[i]}</em>` : ''}</span>`).join('')}</span></span><b>${Math.round((q.dealt / tot) * 100)}%</b></div>`,
      )
      .join('')
  );
};
const f1 = (v: number) => String(Math.round(v * 10) / 10),
  drawKeys = () => {
    $('kfoot').innerHTML = [
      ['WASD', 'Move'],
      [mouseIcon(false), 'Attack'],
      [mouseIcon(true), 'Main skill'],
      ['Space', 'or <kbd>Shift</kbd> Dash or guard'],
      ['Q', 'Ultimate'],
      ['F', 'Use'],
      ['E', 'Gear'],
      ['R', 'Sonar'],
      ['Scroll', 'Zoom'],
      ['Esc', 'Close'],
    ]
      .map(k => `<span><kbd>${k[0]}</kbd> ${k[1]}</span>`)
      .join('');
  };
function drawPause() {
  // abilities with the numbers they have right now, then stats and items
  const p = S.p,
    s = p.s,
    c = p.c;
  $('pwhere').textContent =
    `${BIOMES[S.biome].name}, stage ${S.stage + 1}. ${mmss(S.time)} down, pressure ${S.pressureName.toLowerCase()}.`;
  $('pdiver').textContent = c.name;
  $('plv').textContent = `Level ${p.level}, ${Math.floor((p.xp / S.xpNeed(p.level)) * 100)}% to next`;
  $('pabs').innerHTML =
    `<div class="ab pv"><div><header><b>${c.passive[0]}</b><em>Passive</em></header><p>${c.passive[1]}</p></div></div>` +
    c.skills
      .map((k, i) => {
        const chips =
          (k[2] || [])
            .map(q => `<span>${q[0]} <b>${Math.round(q[1] * s.dmg).toLocaleString('en-US')}</b></span>`)
            .join('') + (i && p.maxCh[i] > 1 ? `<span>Charges <b>${p.maxCh[i]}</b></span>` : '');
        return `<div class="ab"><div class="bx">${icon(p.cls + i, 48)}</div><div><header><kbd>${SKILL_KEY[i]}</kbd><b>${k[0]}</b><em>${i ? f1(S.cdOf(i)) + ' s cooldown' : 'Hold to attack'}</em></header><p>${mark(k[1])}</p>${chips ? `<div class="chips">${chips}</div>` : ''}</div></div>`;
      })
      .join('') +
    (p.gear
      ? `<div class="ab"><div class="bx">${icon(p.gear, 48)}</div><div><header><kbd>E</kbd><b>${ITEMS[p.gear].n}</b><em>${f1(gearCd(S, p.gear))} s cooldown</em></header><p>${mark(ITEMS[p.gear].d)}</p></div></div>`
      : '');
  $('pstats').innerHTML = [
    [Math.round(s.dmg), 'Damage'],
    [Math.round(s.as * 100) + '%', 'Attack speed'],
    [Math.round(s.crit * 100) + '%', 'Crit chance'],
    [Math.round((s.spd / c.spd) * 100) + '%', 'Move speed'],
    [Math.ceil(p.hp) + '/' + p.maxHp, 'Health'],
    [f1(s.regen + (S.n('poultice') ? 3 * S.n('poultice') * (1 + 0.2 * (p.level - 1)) : 0)), 'Regen a second'],
    [s.armor + (s.flat ? ' + ' + Math.round(s.flat) : ''), s.flat ? 'Armor + flat block' : 'Armor'],
    [Math.round(s.block * 100) + '%', 'Dodge chance'],
  ]
    .map(q => `<div><b>${q[0]}</b><span>${q[1]}</span></div>`)
    .join('');
  const L = [...p.itemOrder].sort((a, b) => [2, 3, 1, 0].indexOf(ITEMS[a].t) - [2, 3, 1, 0].indexOf(ITEMS[b].t)),
    n = Object.values(p.items).reduce((a, b) => a + b, 0);
  $('pcount').textContent = n ? n + ' carried' : '';
  $('pinv').innerHTML =
    L.map(
      i =>
        `<div class="it">${icon(i, 40)}<span><span class="t${ITEMS[i].t}">${ITEMS[i].n}${S.n(i) > 1 ? ' ×' + p.items[i] : ''}</span><p>${about(i)}</p></span></div>`,
    ).join('') || '<p>Nothing yet. Open a chest.</p>';
  $('pcrew').innerHTML = S.mates ? crewHtml() : '';
  $('pinv').scrollTop = 0;
}
function pause(on: boolean) {
  if (on && state === 'play') {
    state = 'pause';
    drawPause();
    $('pause').hidden = false;
    document.body.classList.remove('playing');
    $('resume').focus();
  } else if (!on && state === 'pause') {
    state = 'play';
    $('pause').hidden = true;
    document.body.classList.add('playing');
    for (const k in keys) keys[k] = false;
    cv.focus();
  }
  pauseAudio(on);
}
/** The barter crab's counter: pick what to give it. The game waits meanwhile. */
function barter(t: Thing | null) {
  const on = !!t;
  if (on === (state === 'barter') || (on && state !== 'play')) return;
  state = on ? 'barter' : 'play';
  $('barter').hidden = !on;
  document.body.classList.toggle('playing', !on);
  pauseAudio(on);
  if (!t) {
    for (const k in keys) keys[k] = false;
    cv.focus();
    return;
  }
  const it = ITEMS[t.item!];
  $('bget').innerHTML = `${icon(t.item!, 48)}<span>For <span class="t${it.t}">${it.n}</span><p>${it.d}</p></span>`;
  $('bgive').innerHTML = S.offers(t)
    .map(
      (i, n) =>
        `<button data-i="${i}">${icon(i, 40)}<span><span class="t${ITEMS[i].t}">${ITEMS[i].n}${S.n(i) > 1 ? ' ×' + S.n(i) : ''}</span><p>${ITEMS[i].d}</p></span>${n < 9 ? `<kbd>${n + 1}</kbd>` : ''}</button>`,
    )
    .join('');
  for (const b of $('bgive').querySelectorAll('button'))
    b.onclick = () => {
      S.trade(t, b.dataset.i as ItemId);
      barter(null);
    };
  $('bgive').scrollTop = 0;
  // not the first item: a stray Space would give it away
  $('bno').focus();
}
function end() {
  state = 'end';
  const p = S.p,
    won = S.over === 'won',
    nb = record();
  if (process.env.NODE_ENV !== 'production') keepDive();
  $('eh').textContent = won ? 'You surfaced' : S.beat ? 'Lost past the bottom' : 'Lost to the deep';
  $('es').textContent =
    (won
      ? `From ${BIOMES.hadal.depth.toLocaleString('en-US')} metres, with the light coming up.`
      : `${S.killer} on ${BIOMES[S.biome].name}, stage ${S.stage + 1}.`) + (nb ? ' New best for this diver.' : '');
  $('est').innerHTML = [
    [mmss(S.time), 'Time'],
    [S.stage + 1, 'Stage'],
    [p.level, 'Level'],
    [S.kills.toLocaleString('en-US'), 'Kills'],
    [Math.round(S.dmgTotal).toLocaleString('en-US'), 'Damage dealt'],
    [Math.floor(S.goldTotal).toLocaleString('en-US'), 'Salvage found'],
  ]
    .map(a => `<div><b>${a[0]}</b><span>${a[1]}</span></div>`)
    .join('');
  $('ecrew').innerHTML = S.mates ? crewHtml() : '';
  $('einv').innerHTML = invHtml();
  $('end').hidden = false;
  $('hud').hidden = true;
  $('vig').style.opacity = '0';
  document.body.classList.remove('playing');
  mood(S.biome, 0.08, false);
}
$('go').onclick = start;
$('again').onclick = start;
$('tomenu').onclick = () => {
  ui();
  toMenu('select');
};
$('play').onclick = () => {
  startAudio();
  setVol('sfx', opt.sfx / 100);
  setVol('music', opt.music / 100);
  ui();
  toMenu('select');
};
$('back').onclick = () => {
  ui();
  toMenu('title');
};
$('resume').onclick = () => pause(false);
$('bno').onclick = () => barter(null);
$('quit').onclick = () => {
  $('pause').hidden = true;
  if (!S.over) {
    S.over = 'dead';
    S.killer = 'Gave up';
  }
  end();
};
$<HTMLInputElement>('vs').value = String(opt.sfx);
$<HTMLInputElement>('vm').value = String(opt.music);
drawKeys();
$<HTMLInputElement>('osh').checked = opt.shake;
$<HTMLInputElement>('onu').checked = opt.nums;
$<HTMLInputElement>('vs').oninput = ({ currentTarget: e }) => {
  opt.sfx = +(e as HTMLInputElement).value;
  setVol('sfx', opt.sfx / 100);
  save();
};
$<HTMLInputElement>('vm').oninput = ({ currentTarget: e }) => {
  opt.music = +(e as HTMLInputElement).value;
  setVol('music', opt.music / 100);
  save();
};
$<HTMLInputElement>('osh').onchange = ({ currentTarget: e }) => {
  opt.shake = (e as HTMLInputElement).checked;
  save();
};
$<HTMLInputElement>('onu').onchange = ({ currentTarget: e }) => {
  opt.nums = (e as HTMLInputElement).checked;
  save();
  if (V) V.numsOn = opt.nums;
};

// ---------- input ----------
const press = (k: Press) => {
  buf[k] = 0.24;
  I[k] = true;
};
// A key or mouse button going down, by its code. M0 is the left button and M2 the right.
const down = (c: string) => {
  keys[c] = true;
  const slot = SKILL_CODE.findIndex(L => L.includes(c));
  if (slot > 0) press(NAMES[slot]);
  else if (c === 'KeyF') press('use');
  else if (c === 'KeyE') press('gear');
  else if (c === 'KeyR') I.sonar = true;
};
const axis = (neg: string, neg2: string, pos: string, pos2: string) =>
  +!!(keys[pos] || keys[pos2]) - +!!(keys[neg] || keys[neg2]);
window.addEventListener('keydown', e => {
  if (state === 'select') {
    if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
      e.preventDefault();
      pickCls(opt.cls + (e.code === 'ArrowRight' ? 1 : -1));
      $('c-' + CK[opt.cls]).focus();
    } else if (e.code === 'Escape') toMenu('title');
    return;
  }
  if (state === 'title') return;
  if (state === 'end') return;
  if (state === 'barter') {
    if (e.code === 'Escape' || e.code === 'KeyF') {
      e.preventDefault();
      if (!e.repeat) barter(null);
    } else if (/^Digit[1-9]$/.test(e.code)) $('bgive').querySelectorAll('button')[+e.code[5]! - 1]?.click();
    return;
  }
  if (e.code === 'Escape' || e.code === 'Tab' || e.code === 'KeyP') {
    e.preventDefault();
    if (!e.repeat) pause(state === 'play');
    return;
  }
  if (state !== 'play') return;
  if (e.ctrlKey || e.metaKey || e.altKey) {
    // A browser shortcut, not a move. macOS never reports keys let go while Cmd is down, so let go of them all here.
    for (const k in keys) if (k !== 'M0' && k !== 'M2') keys[k] = false;
    return;
  }
  if (/^(Key|Arrow|Space|Shift|Digit)/.test(e.code)) e.preventDefault();
  if (!e.repeat) down(e.code);
});
window.addEventListener('keyup', e => {
  keys[e.code] = false;
});
window.addEventListener('blur', () => {
  for (const k in keys) keys[k] = false;
  if (state === 'play' && !globalThis.__SHOT) pause(true);
});
window.addEventListener('pointermove', e => {
  mouse.x = e.clientX;
  mouse.y = e.clientY;
});
// Mouse events, not pointer events: those stay silent when a second button goes down while the first is held.
window.addEventListener('mousedown', e => {
  mouse.x = e.clientX;
  mouse.y = e.clientY;
  if (state !== 'play') return;
  cv.focus();
  if (e.button === 0) down('M0');
  if (e.button === 2) down('M2');
});
window.addEventListener('mouseup', e => {
  if (e.button === 0) keys.M0 = false;
  if (e.button === 2) keys.M2 = false;
});
window.addEventListener('contextmenu', e => {
  if (state === 'play') e.preventDefault();
});
/** How far the wheel has turned since the last step of zoom, and when it last moved. */
let turned = 0,
  wheelAt = 0;
window.addEventListener(
  'wheel',
  e => {
    if (state !== 'play' || e.ctrlKey || e.metaKey) return; // those zoom the page
    e.preventDefault();
    // holding Shift, as some do to dash, turns the wheel sideways
    const d = (e.deltaY || (e.shiftKey ? e.deltaX : 0)) * [1, 33, 400][e.deltaMode];
    if (!d) return;
    // A click of a wheel is a step at once, however small the browser says it was. A trackpad sends a stream of little
    // moves, which starts small and adds up to a step now and then.
    const fresh = e.timeStamp - wheelAt > 150;
    wheelAt = e.timeStamp;
    turned = fresh || turned * d < 0 ? d : turned + d;
    if (Math.abs(turned) < (fresh ? 4 : 60)) return;
    R.zoomBy(-Math.sign(d));
    turned = 0;
  },
  { passive: false },
);
const size = () => R.resize(innerWidth, innerHeight, Math.min(3, devicePixelRatio || 1));
window.addEventListener('resize', () => R && size());

// ---------- loop ----------
let lastT = 0;
function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.034, (now - lastT) / 1000 || 0.016);
  lastT = now;
  tick(dt);
}
function tick(dt: number) {
  R.upU.uFade.value = Math.min(1, (fade += dt * 1.6));
  R.glide(dt, state === 'title' || state === 'select');
  if (state === 'title' || state === 'select') {
    since += dt;
    const slim = innerWidth <= 980,
      t = state === 'title';
    V.menu(menuS, dt, {
      mode: t ? 'title' : 'pick',
      keys: CK,
      sel: opt.cls,
      since,
      look: LOOKS,
      size: t ? (slim ? 0.115 : 0.17) : slim ? 0.15 : 0.27,
      fx: t ? (slim ? 0.5 : 0.665) : slim ? 0.5 : 0.625,
      fy: t ? 0.74 : slim ? 0.39 : 0.8,
    });
    return;
  }
  if (S.map !== mapObj) {
    mapObj = S.map;
    for (const f of finds) f.el.remove();
    finds = [];
    V.setStage(S);
    fade = 0;
    hudCache = {};
    drawItems();
    const b = BIOMES[S.biome];
    title(
      b.name,
      '−' + b.depth.toLocaleString('en-US') + ' m' + (S.loop ? ', loop ' + (S.loop + 1) : ''),
      S.mods.length ? modLine(S.mods) : b.blurb,
      4,
    );
  }
  if (state === 'play') {
    const w = R.screenToWorld(mouse.x, mouse.y);
    I.show = true;
    I.mx = axis('KeyA', 'ArrowLeft', 'KeyD', 'ArrowRight');
    I.mz = axis('KeyW', 'ArrowUp', 'KeyS', 'ArrowDown');
    I.ax = w.x;
    I.az = w.z;
    I.fire = !!keys.M0;
    I.altHold = SKILL_CODE[1].some(k => keys[k]);
    S.me.hover = w;
    let sd = dt;
    if (V.stop > 0) {
      V.stop -= dt;
      sd = dt * 0.06;
    }
    if (globalThis.__auto) globalThis.__auto(S, I);
    S.step(sd, I);
    diary?.step(I, sd);
    for (const k of keysOf(buf)) {
      const left = buf[k]! - sd;
      if (left <= 0) I[k] = false;
      if (I[k] === false) delete buf[k];
      else buf[k] = left;
    }
    const near = S.enemies.reduce(
        (a, e) => a + (e.awake && !e.owner && Math.hypot(e.x - S.p.x, e.z - S.p.z) < 16 ? 1 : 0),
        0,
      ),
      bosses = S.enemies.filter(e => e.boss && !e.dead),
      bossOn = bosses.length > 0,
      hurt = bossOn ? 1 - bosses.reduce((a, e) => a + e.hp, 0) / bosses.reduce((a, e) => a + e.maxHp, 0) : 0;
    mood(S.biome, S.over ? 0.05 : bossOn ? 1 : Math.min(0.85, 0.16 + near * 0.09), bossOn, hurt);
    if (S.map === mapObj) hud(dt);
    if (S.over && !S.endT) S.endT = S.over === 'won' ? 0.4 : 2.2;
    if (S.endT && (S.endT -= dt) <= 0) end();
    if (S.map !== mapObj) return;
  }
  const at = R.screenToWorld(mouse.x, mouse.y);
  if (!opt.shake) R.shake = R.kick.x = R.kick.z = 0;
  V.frame(
    S,
    state === 'play' ? (V.stop > 0 ? dt * 0.06 : dt) : state === 'pause' || state === 'barter' ? 1e-5 : dt,
    !globalThis.__auto ? { ax: at.x, az: at.z, show: I.show } : I,
  );
}
/** The ruined chapel behind the divers on the menu, in metres from where they stand. */
const CHAPEL = (
  [
    ['lancet', 0.2, -2.4, 1.1, 0],
    ['lancet', -2.1, -2.3, 0.95, 0.2],
    ['lancet', 2.5, -2.3, 0.95, -0.2],
    ['steeple', 6.2, -4.6, 1.1, -0.4],
    ['candles', -1.6, -1.5, 0.8, 0],
    ['candles', 2.9, -0.9, 0.8, 2],
    ['candles', -4, 0.3, 0.7, 4],
    ['railing', -5.2, -1.6, 1, 0.35],
    ['railing', 5, -1.5, 1, -0.35],
    ['grave', -4.4, -0.8, 0.9, 0.3],
    ['grave', 4.1, 0.1, 0.9, -0.3],
  ] as const
).map(([k, x, z, s, rot], i) => ({ k, x: 4.6 + x, y: 0, z: -17 + z, s, rot, seed: i / 11 }));
// Nothing to see: only keeps props off a spot on the menu's stage.
const clear = (x: number, z: number): Thing => ({ id: 0, kind: 'barrel', x, z, r: 0, rot: 0, used: true, seen: false });
async function boot() {
  try {
    R = new Renderer(cv);
    size();
    V = new View(R);
    V.numsOn = opt.nums;
    V.sfx = onEvent;
    makeIcons();
    menuS = new Sim({ seed: 21 });
    {
      const M = (menuS.map = new GameMap(77, 'shelf', true));
      menuS.gas = new Gas(M);
      menuS.arena = true;
      M.spawn = { x: 4.6, z: -17 };
      menuS.things = [];
      for (let z = 0; z < 7; z += 1.6)
        for (let x = -4; x <= 4; x += 1.6) menuS.things.push(clear(M.spawn.x + x, M.spawn.z + z));
    }
    menuS.enemies = [];
    menuS.events.length = 0;
    size();
    await document.fonts?.ready;
    toMenu();
    startLogo($<HTMLCanvasElement>('logo'));
    $<HTMLButtonElement>('play').disabled = false;
    $('play').textContent = 'Play';
    requestAnimationFrame(frame);
    globalThis.__game = {
      get S() {
        return S;
      },
      set S(v) {
        S = v;
      },
      V,
      R,
      I,
      start,
      tick,
      keys,
      pause,
      get state() {
        return state;
      },
    };
  } catch (e) {
    console.error(e);
    $('play').textContent = 'Cannot start';
    $('title0').insertAdjacentHTML(
      'beforeend',
      `<div class="px" style="padding:14px">This browser could not start the game: ${esc(e instanceof Error ? e.message : e)}. It needs WebGL 2, so try a current version of Chrome, Edge or Firefox with hardware acceleration on.</div>`,
    );
  }
}
boot();
