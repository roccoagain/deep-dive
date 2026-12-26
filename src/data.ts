// Pure game data: classes, enemies, bosses, items, biomes, trench modifiers. No rendering code here.

import type {
  BiomeDef,
  BiomeId,
  BossId,
  ClassDef,
  ClassId,
  DiffDef,
  EliteDef,
  EliteId,
  EnemyDef,
  EnemyId,
  ItemDef,
  ItemId,
  ModDef,
  ModId,
  SiteKind,
  ThingKind,
} from './types';
/** Object.keys, keeping the key type. Only for tables that hold exactly their declared keys. */
export const keysOf = <K extends string>(o: Partial<Record<K, unknown>>) => Object.keys(o) as K[];

export const DIFFS: DiffDef[] = [
  { id: 'shallows', name: 'Shallows', d: 0.055, hurt: 0.75, spawn: 1, horde: 0.6, most: 50, blurb: 'Pressure climbs slowly. Small hordes. Hits hurt less.' },
  { id: 'open', name: 'Open Water', d: 0.092, hurt: 1.0, spawn: 1.15, horde: 1, most: 80, blurb: 'The intended dive.' },
  { id: 'crush', name: 'Crush Depth', d: 0.135, hurt: 1.2, spawn: 1.4, horde: 1.6, most: 120, blurb: 'Pressure climbs fast. Hordes fill the screen.' },
];
// Names for the pressure gauge, by difficulty coefficient.
export const PRESSURE: [from: number, name: string][] = [
  [1, 'Calm'],
  [1.5, 'Uneasy'],
  [2.1, 'Heavy'],
  [3, 'Grinding'],
  [4.2, 'Buckling'],
  [6, 'Bursting'],
  [8.5, 'Crushing'],
  [12, 'Hopeless'],
  [18, 'Already dead'],
];

export const CLASSES: Record<ClassId, ClassDef> = {
  // skills: the attack, the main skill (right-click), the dash or guard (Space or Shift) and the ultimate (Q)
  riveter: {
    traits: [2, 2, 3],
    passive: [
      'Steady hands',
      'Every rivet you land makes you fire faster, up to 50% after 50 hits. Being hit resets it.',
    ],
    look: ['#f4ecc2', '#c3ccd6'],
    tips: [
      'Your gun outranges almost everything. Back away and keep shooting.',
      'Let a crowd chase you into a line, then put a Breach shot through all of it.',
      'You roll the way you are moving, not the way you aim.',
      'Keep one roll in hand. Being hit costs you all your extra fire rate.',
      'Start Overclock with a crowd close by. Kills give rolls back, so you can stay in the middle of it.',
    ],
    name: 'Riveter',
    role: 'Soldier, shoots and dodges',
    hp: 110,
    spd: 7,
    heft: [18, 18, 26],
    dmg: 12,
    armor: 0,
    skills: [
      ['Rivet gun', 'Hold to fire 8 rivets a second for 50% each, at long range.', [['Rivet', 0.5]]],
      [
        'Breach shot',
        'One heavy bolt for 500% that goes through every enemy in its way, stunning them and knocking small ones back.',
        [['Bolt', 5]],
      ],
      [
        'Roll',
        'Roll the way you are moving, untouchable. Your next 8 rivets deal 60% more. Holds 2 charges.',
        [['Rivet after a roll', 0.8]],
      ],
      [
        'Overclock',
        'For 5 s you fire 70% faster and rivets pierce 2 enemies. Every kill gives back a roll.',
        [['Rivet', 0.5]],
      ],
    ],
    cds: [0, 5, 4.5, 14],
  },
  anchor: {
    traits: [1, 3, 4],
    passive: ['Old iron', 'Go 4 s without being hurt and you mend 5% health a second until something hits you.'],
    look: ['#6f98ff', '#c3ccd6'],
    tips: [
      'Heave skips the wind-up of your combo. Use it right after a swing lands.',
      'Throw the anchor past enemies. The recall drags the small ones back into your swing.',
      'Maelstrom, Heave, slam. The early collapse hits half again as hard.',
    ],
    name: 'Anchor',
    role: 'Juggernaut, heavy hits',
    hp: 165,
    spd: 5.8,
    heft: [5.5, 10, 11],
    dmg: 12,
    armor: 22,
    skills: [
      [
        'Haymaker',
        'Swing twice for 230%, then slam for 480%. The slam stuns and triggers items more. Each hit restores a little health.',
        [
          ['Swing', 2.3],
          ['Slam', 4.8],
        ],
      ],
      [
        'Cast off',
        'Throw the anchor for 320% and use fast fists. Press again and it drags back through everything for 380%, hauling small enemies to you.',
        [
          ['Landing', 3.2],
          ['Recall', 3.8],
          ['Fist', 0.95],
        ],
      ],
      [
        'Heave',
        'Shake off slows and run 35% faster for up to 4 s. Your next swing is the slam, 35% stronger. Swings that hit take 0.5 s off this.',
        [['Slam', 6.48]],
      ],
      [
        'Maelstrom',
        'Open a whirlpool that drags enemies in for 3.5 s, then collapses for 600%. You take 30% less damage while it turns. Slam it to collapse it early for 900%.',
        [
          ['Pull, each', 0.6],
          ['Collapse', 6],
          ['Slammed', 9],
        ],
      ],
    ],
    cds: [0, 5, 6, 13],
  },
  plume: {
    traits: [2, 1, 2],
    passive: [
      'Toxin',
      'Your gas slows and stacks toxin, up to 20. Each stack makes an enemy take 2% more damage from everyone. They leak gas when they die.',
    ],
    look: ['#b4e84a', '#c3ccd6'],
    tips: [
      'Fight in corners and tunnels, where trapped gas gets thicker.',
      'Toxin makes everything hurt more, for the whole crew. Let them breathe before you hit hard.',
      'Flask, Congeal, Undertow: thicken the gas, harden it, shatter it.',
    ],
    name: 'Plume',
    role: 'Mage, poison gas',
    hp: 100,
    spd: 6.7,
    heft: [14, 14, 22],
    dmg: 12,
    armor: 0,
    skills: [
      [
        'Spore flask',
        'Lob a flask that bursts for 170% and leaves a cloud.',
        [
          ['Burst', 1.7],
          ['Thick gas, a second', 1.6],
        ],
      ],
      [
        'Undertow',
        'A gust that shoves gas and enemies away for 200%, stunning them. Shatters anything crystallized for 500%, and the shards hit others for 200%.',
        [
          ['Gust', 2],
          ['Shatter', 5],
        ],
      ],
      ['Dissolve', 'Become gas for 1.1 s: fast, untouchable, trailing a thick cloud.', []],
      [
        'Congeal',
        'All your gas hardens into crystal. Everything inside is frozen for 2.6 s and takes up to 700%, by gas thickness. Recharges Undertow.',
        [['At most', 7]],
      ],
    ],
    cds: [0, 4.5, 9, 14],
  },
  marlin: {
    traits: [4, 4, 1],
    passive: [
      'Opening',
      'Finishers open what they hit for 4 s. Your next strike on it deals 220% more and takes 1 s off every cooldown.',
    ],
    look: ['#a98cff', '#c3ccd6'],
    tips: [
      'Third cut opens, next strike spends. Keep that rhythm and your cooldowns melt.',
      'The finisher throws a crescent, so you can open enemies you cannot reach yet.',
      'Riptide and your cuts both work in the middle of a Skewer.',
      'Kills give Skewer straight back, even if an item gets there just before you do.',
      'Skewer goes through rock. Use it to cross walls and lose a crowd.',
    ],
    name: 'Marlin',
    role: 'Skirmisher, flowing combos',
    hp: 95,
    spd: 8,
    heft: [24, 28, 30],
    dmg: 12,
    armor: 0,
    skills: [
      [
        'Quickcut',
        'Two cuts for 100%, then a wide 220% finisher that throws a crescent.',
        [
          ['Cut', 1],
          ['Finisher', 2.2],
          ['Opened', 2.2],
        ],
      ],
      [
        'Riptide',
        'Spin twice for 170%, sending bullets back for 200%. Works mid-dash.',
        [
          ['Each spin', 1.7],
          ['Returned bullet', 2],
        ],
      ],
      [
        'Skewer',
        'Dash to your cursor through enemies and solid rock for 240%, untouchable. Hit something and you can dash again, up to 3 in a row. Kills reset it.',
        [['Skewer', 2.4]],
      ],
      [
        'Red tide',
        'Vanish for 1.5 s, untouchable, cutting whatever is nearest your cursor for 135%, over and over. Ends with 300% to all you cut, opening them.',
        [
          ['Each cut', 1.35],
          ['Final cut', 3],
        ],
      ],
    ],
    cds: [0, 4, 6.5, 14],
  },
  brood: {
    traits: [2, 1, 3],
    passive: [
      'Clutch',
      'A crab hatches every 4 s until you have 5. Your kills often hatch one, up to 8. After 8 bites a crab molts: it grows and bites 70% harder.',
    ],
    look: ['#ff94bd', '#c3ccd6'],
    tips: [
      'Crabs use your items, so anything that triggers on a hit works on every bite.',
      'Molted crabs pop for nearly twice as much. Let them eat first, then Pop.',
      'Huddle leaves the crabs beside you. Use it when you are caught, not when you want damage.',
      'Crabs swarm whatever your shots hit. Aim at what you want gone first.',
    ],
    name: 'Brood',
    role: 'Summoner',
    hp: 120,
    spd: 6.7,
    heft: [14, 14, 22],
    dmg: 12,
    armor: 0,
    skills: [
      [
        'Urchin sling',
        'Sling urchins for 95%. Crabs swarm whatever you hit and bite it 30% harder. A crab bites for 62%, setting off items 30% as often.',
        [
          ['Urchin', 0.95],
          ['Bite', 0.62],
        ],
      ],
      [
        'Sic',
        'Every crab leaps to your cursor, landing for 125% each and stunning. One more hatches.',
        [['Each crab', 1.25]],
      ],
      [
        'Huddle',
        'Crabs rush back and shell around you for 3 s. You take 10% less damage for each one, up to 60%. One more hatches.',
        [],
      ],
      [
        'Pop',
        'Every crab explodes for 340%, or 610% if it has molted. Four small ones hatch a second later.',
        [
          ['Each crab', 3.4],
          ['Molted', 6.1],
        ],
      ],
    ],
    cds: [0, 5, 10, 12],
  },
  mako: {
    traits: [3, 3, 3],
    passive: ['Cold blood', 'Win back half of all damage taken after 1.5 s unhurt.'],
    look: ['#ff9c4a', '#c3ccd6'],
    tips: [
      'A red X means Cull will kill it. Teammates leave marked elites to you for 3 s, so line up two.',
      'If something else kills an elite first, a gold X stays for 2 s. Cull that spot and it still counts.',
      'Backwash past them, so your echo has to come through. Every one it stuns takes 1 s off Gaff.',
      'Slowed and hooked enemies take 150% from your knife instead of 100%. Stab the pile, then get to work.',
      'Enemies turn to face you. Stun them with your echo, or let the crew hold their eye, and cut from behind.',
      'Big enemies do not move for the hook. You do, and nothing can touch you on the way.',
    ],
    name: 'Mako',
    role: 'Assassin, bounties',
    hp: 115,
    spd: 7.8,
    heft: [22, 26, 28],
    dmg: 12,
    armor: 6,
    skills: [
      [
        'Gut',
        'Quick, narrow cuts for 100%, or 150% if the enemy is stunned, slowed or frozen. 40% more from behind. Each hit restores a little health.',
        [
          ['Cut', 1],
          ['Helpless', 1.5],
          ['Helpless, from behind', 2.1],
        ],
      ],
      [
        'Gaff',
        'Tap for a long, wide stab that hits everything in its way for 280%, 40% more from behind, and slows it. Hold to charge, then throw: it hooks the first enemy for 240% and drags it to you. Big ones drag you to them.',
        [
          ['Stab', 2.8],
          ['Hook', 2.4],
        ],
      ],
      [
        'Backwash',
        'Dash to your cursor, untouchable, leaving an echo behind. It rushes back to you, stunning for 180%. Each hit takes 1 s off Gaff.',
        [['Echo', 1.8]],
      ],
      [
        'Cull',
        'Leap to your cursor for 450%. Executes elites under half health and bosses under 15%, which refreshes Cull and pays every diver a bonus share.',
        [['Strike', 4.5]],
      ],
    ],
    cds: [0, 4, 5.5, 14],
  },
};

// cost = director credits, also sets reward. minC = pressure needed before it can appear.
export const ENEMIES: Record<EnemyId, EnemyDef> = {
  skitter: { name: 'Skitter', hp: 52, dmg: 11, spd: 6.3, r: 0.5, cost: 8, minC: 0, w: 10 },
  dart: { name: 'Needlefish', hp: 44, dmg: 13, spd: 6.2, r: 0.45, cost: 11, minC: 0, w: 7, fly: 1 },
  spitter: { name: 'Brine Snail', hp: 82, dmg: 10, spd: 3.0, r: 0.6, cost: 14, minC: 1.1, w: 7 },
  puffer: { name: 'Bloatfish', hp: 60, dmg: 17, spd: 4.8, r: 0.65, cost: 16, minC: 1.3, w: 6, fly: 1 },
  jelly: { name: 'Volt Jelly', hp: 130, dmg: 14, spd: 2.9, r: 0.7, cost: 26, minC: 1.6, w: 5, fly: 1 },
  diver: { name: 'Drowned Diver', hp: 115, dmg: 24, spd: 3.4, r: 0.55, cost: 30, minC: 1.9, w: 5 },
  lurker: { name: 'Moray', hp: 190, dmg: 21, spd: 8.6, r: 0.7, cost: 38, minC: 2.2, w: 5 },
  chorister: { name: 'Chorister', hp: 165, dmg: 0, spd: 3.2, r: 0.55, cost: 40, minC: 2.4, w: 3, fly: 1 },
  shellback: { name: 'Shellback', hp: 580, dmg: 28, spd: 3.1, r: 1.25, cost: 95, minC: 1.8, w: 4, heavy: 1 },
  crab: {
    name: 'Old Ironclaw',
    sub: 'Tyrant of the shelf',
    hp: 3700,
    dmg: 24,
    spd: 3.6,
    r: 2.0,
    cost: 600,
    minC: 5.5,
    w: 1.2,
    heavy: 1,
    boss: 1,
    trophy: 'plate',
  },
  angler: {
    name: 'Lanternjaw',
    sub: 'The last light you see',
    hp: 3300,
    dmg: 22,
    spd: 4.2,
    r: 1.8,
    cost: 600,
    minC: 6,
    w: 1.2,
    heavy: 1,
    boss: 1,
    fly: 1,
    trophy: 'lure',
  },
  coil: {
    name: 'The Long Coil',
    sub: 'Older than the trench',
    hp: 3900,
    dmg: 20,
    spd: 8.5,
    r: 1.1,
    cost: 600,
    minC: 6.5,
    w: 1.2,
    heavy: 1,
    boss: 1,
    fly: 1,
    trophy: 'segment',
  },
  coilseg: {
    name: 'The Long Coil',
    hp: 1e9,
    dmg: 14,
    spd: 0,
    r: 0.95,
    cost: 0,
    minC: 1e9,
    w: 0,
    heavy: 1,
    fly: 1,
    part: 1,
  },
  bathyarch: {
    name: 'The Bathyarch',
    sub: 'It has been waiting at the bottom',
    hp: 9500,
    dmg: 26,
    spd: 1.6,
    r: 2.6,
    cost: 2000,
    minC: 1e9,
    w: 0,
    heavy: 1,
    boss: 1,
    trophy: 'crown',
  },
  gazer: {
    name: 'The Nothing',
    sub: 'It was under this all along',
    hp: 7500, // less than the Bathyarch: it spends a fifth of the fight shut
    dmg: 26,
    spd: 0,
    r: 4,
    cost: 2400,
    minC: 1e9,
    w: 0,
    heavy: 1,
    boss: 1,
    trophy: 'eye',
  },
};
export const STAGE_BOSSES: BossId[] = ['crab', 'angler', 'coil'];

export const ELITES: Record<EliteId, EliteDef> = {
  boiling: {
    name: 'Boiling',
    hp: 2.8,
    dmg: 1.4,
    cost: 3,
    tier: 1,
    color: '#ff7a2e',
    d: 'Leaves burning ground and bursts into rings of embers.',
  },
  frigid: {
    name: 'Frigid',
    hp: 2.8,
    dmg: 1.4,
    cost: 3,
    tier: 1,
    color: '#9fe8ff',
    d: 'Fires fans of ice. Its hits slow you.',
  },
  voltaic: {
    name: 'Voltaic',
    hp: 2.8,
    dmg: 1.4,
    cost: 3,
    tier: 1,
    color: '#ffe84a',
    d: 'Launches orbs that chase you.',
  },
  abyssal: {
    name: 'Abyssal',
    hp: 12,
    dmg: 3,
    cost: 24,
    tier: 2,
    color: '#ff3d9a',
    d: 'Enormous health, poison, and rings of bullets. Its hits stop you healing.',
  },
};

export const TIERS = [
  { name: 'Salvage', color: '#8fc4ee' },
  { name: 'Relic', color: '#62e07a' },
  { name: 'Leviathan', color: '#b884ff' },
  { name: 'Trophy', color: '#ffc83a' },
];
// tier 0..3. Text in () is what each extra copy adds.
export const ITEMS: Record<ItemId, ItemDef> = {
  bearings: { t: 0, n: 'Brass Bearings', d: 'Attack 13% faster (+13%).' },
  flippers: { t: 0, n: 'Long Flippers', d: 'Move 12% faster (+12%).' },
  coral: { t: 0, n: 'Whetted Coral', d: '9% chance (+9%) to crit for double damage.' },
  barnacle: { t: 0, n: 'Barnacle Plating', d: 'Every hit you take is reduced by 4 (+4), growing with your level.' },
  poultice: {
    t: 0,
    n: 'Kelp Poultice',
    d: 'After 4 s unhurt, regenerate 3 (+3) health a second, growing with your level.',
  },
  rust: { t: 0, n: 'Rust Flakes', d: '12% chance (+12%) on hit to corrode for 240% damage over 3 s.' },
  doubloon: { t: 0, n: 'Drowned Doubloon', d: 'Enemies drop 12% (+12%) more salvage.' },
  bulkhead: { t: 0, n: 'Bulkhead Rivet', d: 'Gain 28 (+28) maximum health, growing with your level.' },
  blastcap: { t: 0, n: 'Blasting Cap', d: 'Enemies you kill explode for 170% (+110%) damage.' },
  bell: { t: 0, n: 'Opening Bell', d: 'Deal 60% (+60%) more damage to enemies above 90% health.' },
  knife: { t: 0, n: 'Gutting Knife', d: 'Deal 18% (+18%) more damage to enemies close to you.' },
  scales: { t: 0, n: 'Slick Scales', d: '10% chance to shrug off a hit entirely. Stacks with falling returns.' },
  eel: { t: 1, n: 'Bottled Eel', d: '22% chance on hit to arc lightning through 3 (+2) enemies for 70% of the hit.' },
  harpoon: {
    t: 1,
    n: 'Harpoon Rack',
    d: '10% chance on hit to fire a homing harpoon for 260% (+260%) of the hit. It yanks small enemies toward you.',
  },
  leech: { t: 1, n: 'Leech Gland', d: 'Restore 1.5 (+1.5) health on every hit.' },
  adrenal: { t: 1, n: 'Adrenal Sac', d: 'Kills grant 9% attack and move speed for 4 s, up to 4 (+2) times.' },
  spare: { t: 1, n: 'Twin Magazine', d: 'Your right-click skill holds 1 (+1) more charge and recharges 15% faster.' },
  roe: {
    t: 1,
    n: 'Frost Roe',
    d: '7% chance on hit to freeze for 1.4 s. Stacks with falling returns. Bosses are slowed instead.',
  },
  urchin: { t: 1, n: 'Urchin Mantle', d: 'When hurt, fire 10 (+5) spines for 160% damage.' },
  chum: { t: 1, n: 'Chum Bucket', d: 'Kills release 2 (+1) piranhas that hunt nearby enemies for 120% damage.' },
  net: {
    t: 1,
    n: 'Ghost Net',
    d: 'Your Space ability also casts a net around you that roots enemies for 1.6 s (+0.6 s) and deals 200%.',
  },
  valve: { t: 1, n: 'Pressure Valve', d: 'Gain 5% crit. Crits grant 10% attack speed for 3 s, up to 3 (+2) times.' },
  chamber: { t: 1, n: 'Decompression Chamber', d: 'Abilities recharge 11% faster. Compounds with each copy.' },
  sponge: { t: 1, n: 'Blood Sponge', d: 'Gain 14 (+14) armor, and opening a chest heals 15% of your health.' },
  eye: { t: 2, n: 'Kraken’s Eye', d: '8% chance on hit to implode the target, dragging enemies in for 320% (+320%).' },
  lung: { t: 2, n: 'Second Lung', d: 'Cheat death once. Used up when it saves you.' },
  conch: { t: 2, n: 'Resonant Conch', d: 'Every 10th hit rings out a shockwave for 450% (+450%) damage.' },
  pearl: { t: 2, n: 'Moon Pearl', d: 'Every item chance gets 1 (+1) extra roll in your favor.' },
  smoker: { t: 2, n: 'Black Smoker', d: 'Kills open a vent that erupts 3 (+2) times for 220% damage.' },
  well: {
    t: 2,
    n: 'Gravity Well',
    d: 'Using your ultimate drags in everything nearby for 500% (+300%) and refills your other abilities.',
  },
  tooth: {
    t: 2,
    n: 'Leviathan Tooth',
    d: 'Execute non-boss enemies below 13% health, with falling returns. Deal 20% (+20%) more to bosses.',
  },
  plate: { t: 3, n: 'Ironclaw Plate', d: 'Using your ultimate grants a shield of 25% (+20%) maximum health.' },
  lure: {
    t: 3,
    n: 'Lanternjaw’s Lure',
    d: 'A lure orbits you and zaps the nearest enemy every 0.8 s for 170% (+170%).',
  },
  segment: {
    t: 3,
    n: 'Coil Segment',
    d: 'Moving builds charge. At full charge your next hit discharges for 500% (+400%) in an area.',
  },
  crown: { t: 3, n: 'Crown of the Bathyarch', d: 'Deal 40% (+40%) more damage. The pressure rises 10% faster.' },
};
export const ITEM_IDS = keysOf(ITEMS);
export const byTier = (t: number) => ITEM_IDS.filter(i => ITEMS[i].t === t);

export const BIOMES: Record<BiomeId, BiomeDef> = {
  shelf: { name: 'The Shelf', depth: 210, blurb: 'Kelp and coral at the edge of the light.', gas: 0 },
  kelp: { name: 'The Tangle', depth: 160, blurb: 'A forest with no floor plan. Something keeps it lit.', gas: 0 },
  ruins: { name: 'Drowned City', depth: 340, blurb: 'Straight streets, square halls, nobody home.', gas: 0 },
  wreck: { name: 'Wreck Field', depth: 1240, blurb: 'A convoy went down here. All of it.', gas: 0 },
  vents: { name: 'Vent Gardens', depth: 2480, blurb: 'Boiling water, blooming things.', gas: 1 },
  glass: { name: 'Glass Caverns', depth: 3300, blurb: 'Crystal as tall as houses. It hums back at you.', gas: 0 },
  whale: { name: 'Whalefall', depth: 4120, blurb: 'Bones the size of streets, and what feeds on them.', gas: 0 },
  hadal: { name: 'The Hadal Floor', depth: 10910, blurb: 'There is nothing under this.', gas: 0 },
};
export const MODS: Record<ModId, ModDef> = {
  rich: { name: 'Rich seams', d: '50% more salvage to find. 35% more enemies.', loot: 1.5, spawn: 1.35 },
  feeding: {
    name: 'Feeding ground',
    d: 'Elites are far more common. Enemies drop 60% more salvage.',
    elite: 2.2,
    gold: 1.6,
  },
  quiet: { name: 'Quiet water', d: '30% fewer enemies. 25% less to find.', loot: 0.75, spawn: 0.7 },
  dark: { name: 'Lightless', d: 'Your lamp barely reaches. One Leviathan chest is down there.', dark: 1, legend: 1 },
  swift: {
    name: 'Swift current',
    d: 'Everything moves 20% faster. The boss drops one more item.',
    swift: 1.2,
    bossLoot: 1,
  },
  twin: { name: 'Twin tyrants', d: 'Two bosses. The bosses drop two more items.', bosses: 2, bossLoot: 2 },
  toll: { name: 'Open markets', d: 'Everything costs 30% less. Bosses have 30% more health.', price: 0.7, bossHp: 1.3 },
};
export const STARTS: BiomeId[] = ['shelf', 'kelp', 'ruins'],
  MIDDLE: BiomeId[] = ['wreck', 'vents', 'glass', 'whale'];
// Side areas a map can hold
export const SITE_INFO: Record<SiteKind, [name: string, text: string]> = {
  vault: ['Sealed cave', 'One relic chest, free, and its keepers.'],
  market: ['Crab market', 'Three traders. Swap what you do not need.'],
  spring: ['Warm spring', 'Stand in the glow to heal.'],
  nest: ['Nest', 'Crowded. The chest in the middle is half price.'],
  garden: ['Clam garden', 'Three gambling clams, going cheap.'],
};
export const CHEST_LINES: Record<ThingKind, string> = {
  chest: 'Salvage chest',
  big: 'Relic chest',
  legend: 'Leviathan chest',
  trio: 'Salvage pod',
  clam: 'Gambling clam',
  altar: 'Chum altar',
  barrel: 'Sunken barrel',
  swap: 'Barter crab',
  vent: 'Warm vent',
  beacon: 'Beacon',
  gate: 'Trench',
};

// Crewmate personality sliders, 0 to 4, with a word for each step.
export const TRAITS: [name: string, steps: string[]][] = [
  ['Wander', ['Glued to you', 'Stays near', 'Strays', 'Roams', 'Long gone']],
  ['Nerve', ['Timid', 'Wary', 'Steady', 'Bold', 'Reckless']],
  ['Loyalty', ['Selfish', 'Cool', 'Helpful', 'Loyal', 'Devoted']],
];
