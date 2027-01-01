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
  { id: 'shallows', name: 'Shallows', d: 0.055, hurt: 0.85, spawn: 1, horde: 0.6, most: 50, tough: [1.06, 1.55, 2.4, 2.9, 3.4], blurb: 'Pressure climbs slowly. Small hordes. Hits hurt less.' },
  { id: 'open', name: 'Open Water', d: 0.092, hurt: 1.16, spawn: 1.15, horde: 1, most: 80, tough: [0.9, 1.38, 1.75, 2.15, 2.35], blurb: 'The intended dive.' },
  { id: 'crush', name: 'Crush Depth', d: 0.135, hurt: 1.26, spawn: 1.4, horde: 1.6, most: 120, tough: [0.82, 1.04, 1.4, 1.7, 2], blurb: 'Pressure climbs fast. Hordes fill the screen.' },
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
    hp: 136,
    spd: 7,
    heft: [18, 18, 26],
    dmg: 13.5,
    armor: 8,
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
    passive: ['Old iron', 'Go 4 s without being hurt and you mend 5% health a second until something hits you.'],
    look: ['#6f98ff', '#c3ccd6'],
    tips: [
      'Heave skips the wind-up of your combo. Use it right after a swing lands.',
      'Throw the anchor past enemies. The recall drags the small ones back into your swing.',
      'Maelstrom, Heave, slam. The early collapse hits half again as hard.',
    ],
    name: 'Anchor',
    role: 'Juggernaut, heavy hits',
    hp: 150,
    spd: 5.8,
    heft: [5.5, 10, 11],
    dmg: 11,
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
    hp: 72,
    spd: 8,
    heft: [24, 28, 30],
    dmg: 8.5,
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
        'Dash the way you are moving, through enemies and solid rock for 240%, untouchable. Hit something and you can dash again, up to 3 in a row. Kills reset it.',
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
    passive: [
      'Clutch',
'Crabs ride on your back, each keeping 6% of all damage off you. When you are hit, a molted one on you takes the blow instead: its shell cracks and it is small again. You set out with 4, and each stage boss that dies hatches one more, up to 8.',
    ],
    look: ['#ff94bd', '#c3ccd6'],
    tips: [
      'Every crab is either on you or on them. Throw them all and you hit hardest, with nothing left to protect you.',
      'Each molted crab on you stops one hit. Tap to throw just the small ones, so they feed while the shells guard you.',
      'A crab is full after 8 bites and starts to blink. That is the time to call it home.',
      'Stand so that the way home runs through the crowd.',
      'Crabs use your items, so anything that triggers on a hit works on every bite.',
      'The king goes for whoever is nearest your cursor. Call the crabs home and it bursts apart early.',
    ],
    name: 'Brood',
    role: 'Matriarch, throws her young',
    hp: 155,
    spd: 6.7,
    heft: [14, 14, 22],
    dmg: 12.5,
    armor: 12,
    skills: [
      [
        'Fling',
        'Throw a crab for 110%. It latches on and bites twice a second for 66%. After 14 bites in all, on any enemies, it molts: a hard shell and 50% more damage. Small crabs are thrown first. With none left to throw, swing your claw for 190%.',
        [
          ['Thrown crab', 1.1],
          ['Bite', 0.66],
          ['Claw', 1.9],
        ],
      ],
      [
        'Come home',
        'Every crab tears free for 70%, plus 36% for each bite it took, up to 8. They rush back to you through everything in the way for 100%.',
        [
          ['Ripped free, full', 3.58],
          ['Run over', 1],
        ],
      ],
      [
        'Scuttle',
        'The crabs on you carry you off the way you are moving, untouchable, trampling enemies and stunning small ones. More crabs go farther and hit harder.',
        [['With 4 crabs', 1.8]],
      ],
      [
        'King crab',
        'All your crabs climb into one giant for 8 s, bigger the more there are and the more have molted. It pounds whoever is nearest your cursor, then spills back onto them. Needs 3 crabs.',
        [
          ['Blow, 4 small crabs', 6.8],
          ['Blow, 8 molted crabs', 20.4],
        ],
      ],
    ],
    cds: [0, 4, 5, 18],
  },
  mako: {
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
    hp: 110,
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
        'Dash the way you are moving, untouchable, leaving an echo behind. It rushes back to you, stunning for 180%. Each hit takes 1 s off Gaff.',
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
  flare: {
    passive: [
      'Catching',
      'Enemies that catch fire panic and run for 1.3 s, elites and bosses aside. Burning enemies set others beside them alight, and burn 30% harder for each burning neighbor, up to 5. An enemy alone goes out in 3 s. Two burning neighbors keep it going.',
    ],
    look: ['#9fdcff', '#c3ccd6'],
    tips: [
      'Enemies are your fuel. Let them bunch up, then light one.',
      'A panicking enemy cannot attack, and runs to its friends with the fire. Turn the torch on whoever has not caught yet.',
      'A burning enemy throws sparks as it dies, so the fire moves on to the next.',
      'Keep a flare stuck to a boss. It burns far hotter, and the glare halves what its blows do to you.',
      'Switch Meltdown on when the crowd closes in, and off before the next hit could finish you.',
    ],
    name: 'Flare',
    role: 'Arsonist, spreading fire',
    hp: 143,
    spd: 7,
    heft: [16, 18, 24],
    dmg: 13,
    armor: 15,
    skills: [
      [
        'Cutting torch',
        'Hold for a white-hot jet that burns 8 times a second for 65% each and sets everything it touches alight.',
        [
          ['Torch', 0.65],
          ['Burning alone, a second', 0.7],
          ['In a crowd, a second', 1.75],
        ],
      ],
      [
        'Flare',
        'Throw a flare that burns for 6 s, stuck to the enemy it hits or lying on the floor. It counts as three burning neighbors. What it sticks to burns five times as hot and, dazzled, deals half damage.',
        [['Stuck to an enemy, a second', 6.65]],
      ],
      [
        'Carry',
        'Dash the way you are moving, untouchable. Pass through anything burning and everything you touch catches too.',
        [],
      ],
      [
        'Meltdown',
        'Switch it on to catch fire yourself, and off again whenever you like. Everything close to you burns, even what just went out, and twice as hot. You count as four burning neighbors. It costs 7% of your health a second and goes out by itself at 20%. Items that work on your ultimate do so once every 14 s.',
        [
          ['Beside you, a second', 3.08],
        ],
      ],
    ],
    cds: [0, 6, 5, 2],
  },
};

// cost = director credits, also sets reward. minC = pressure needed before it can appear.
export const ENEMIES: Record<EnemyId, EnemyDef> = {
  skitter: { name: 'Skitter', hp: 52, dmg: 11, spd: 6.3, r: 0.5, cost: 8, minC: 0, w: 10 },
  dart: { name: 'Needlefish', hp: 44, dmg: 13, spd: 6.2, r: 0.45, cost: 11, minC: 0, w: 7, fly: 1 },
  spitter: { name: 'Brine Snail', hp: 82, dmg: 10, spd: 3.0, r: 0.6, cost: 14, minC: 1.1, w: 7 },
  puffer: { name: 'Bloatfish', hp: 60, dmg: 17, spd: 4.8, r: 0.65, cost: 16, minC: 1.3, w: 6, fly: 1 },
  mortar: { name: 'Cannon Hermit', hp: 105, dmg: 15, spd: 2.4, r: 0.65, cost: 24, minC: 1.45, w: 5 },
  ray: { name: 'Shroud Ray', hp: 95, dmg: 14, spd: 4.6, r: 0.75, cost: 28, minC: 1.7, w: 5, fly: 1 },
  jelly: { name: 'Volt Jelly', hp: 130, dmg: 14, spd: 2.9, r: 0.7, cost: 26, minC: 1.6, w: 5, fly: 1 },
  diver: { name: 'Drowned Diver', hp: 115, dmg: 24, spd: 3.4, r: 0.55, cost: 30, minC: 1.9, w: 5 },
  lurker: { name: 'Moray', hp: 190, dmg: 21, spd: 8.6, r: 0.7, cost: 38, minC: 2.2, w: 5 },
  chorister: { name: 'Chorister', hp: 165, dmg: 0, spd: 3.2, r: 0.55, cost: 40, minC: 2.4, w: 3, fly: 1 },
  boilworm: { name: 'Boilworm', hp: 150, dmg: 14, spd: 0, r: 0.65, cost: 32, minC: 1.1, w: 7, home: 'vents' },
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
    fury: 'Its shell splits open.',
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
    fury: 'The light turns red.',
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
    fury: 'It stops hunting and starts hating.',
  },
  bell: {
    name: 'The Drowned Bell',
    sub: 'It tolls for the dive',
    hp: 3500,
    dmg: 21,
    spd: 2.8,
    r: 1.8,
    cost: 600,
    minC: 6,
    w: 1.2,
    heavy: 1,
    boss: 1,
    fly: 1,
    trophy: 'clapper',
    fury: 'The bell cracks. It rings louder.',
  },
  mantis: {
    name: 'The Headsman',
    sub: 'One blow is enough',
    hp: 3400,
    dmg: 22,
    spd: 5,
    r: 1.5,
    cost: 600,
    minC: 6,
    w: 1.2,
    heavy: 1,
    boss: 1,
    trophy: 'club',
    fury: 'It throws off its hood.',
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
export const STAGE_BOSSES: BossId[] = ['crab', 'angler', 'coil', 'bell', 'mantis'];

export const ELITES: Record<EliteId, EliteDef> = {
  boiling: {
    name: 'Boiling',
    hp: 2.8,
    dmg: 1.4,
    cost: 3,
    tier: 1,
    color: '#ff7a2e',
    d: 'Leaves burning ground and bursts into rings of embers.',
    boss: 'Vents open under your feet and stay hot.',
  },
  frigid: {
    name: 'Frigid',
    hp: 2.8,
    dmg: 1.4,
    cost: 3,
    tier: 1,
    color: '#9fe8ff',
    d: 'Fires fans of ice. Its hits slow you.',
    boss: 'Rings of ice close in on you. Find the gap.',
  },
  voltaic: {
    name: 'Voltaic',
    hp: 2.8,
    dmg: 1.4,
    cost: 3,
    tier: 1,
    color: '#ffe84a',
    d: 'Launches orbs that chase you.',
    boss: 'Live wires turn around it.',
  },
  abyssal: {
    name: 'Abyssal',
    hp: 12,
    dmg: 3,
    cost: 24,
    tier: 2,
    color: '#ff3d9a',
    d: 'Enormous health, poison, and rings of bullets. Its hits stop you healing.',
    boss: 'It has to be killed twice.',
  },
};

export const TIERS = [
  { name: 'Salvage', color: '#8fc4ee' },
  { name: 'Relic', color: '#62e07a' },
  { name: 'Leviathan', color: '#b884ff' },
  { name: 'Trophy', color: '#ffc83a' },
  { name: 'Cursed', color: '#ff9ec2' },
  { name: 'Gear', color: '#ff9a5c' },
];
// tier 0..5. Text in () is what each extra copy adds.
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
  compass: { t: 0, n: 'Shark Compass', d: 'Deal 14% (+14%) more damage to bosses and elites.' },
  shoal: { t: 0, n: 'Shoal Charm', d: 'Deal 5% (+5%) more damage for each other enemy close to your target, up to 5.' },
  whistle: { t: 0, n: 'Bosun’s Whistle', d: 'Using sonar makes you attack and move 20% (+20%) faster for 8 s.' },
  gauge: {
    t: 0,
    n: 'Depth Gauge',
    d: 'Every 20 s spent overcharging a beacon makes you deal 5% (+5%) more damage for the rest of the dive.',
  },
  limpet: { t: 1, n: 'Limpet Drill', d: 'Each hit makes that enemy take 4% more damage from you, up to 60% (+60%).' },
  icepick: { t: 1, n: 'Ice Pick', d: 'Hits have an 10% chance to slow with frost for 3 s. Deal 60% (+60%) more damage to anything frozen, stunned, rooted or slowed by frost.' },
  cell: { t: 1, n: 'Storm Cell', d: 'Gain 8% crit. Crits arc lightning through 3 (+2) enemies for 120% of the hit.' },
  spores: {
    t: 1,
    n: 'Rust Spores',
    d: '20% chance on hit to corrode. When a corroded enemy dies, everything within 5 m (+1.5 m) corrodes too.',
  },
  eel: { t: 1, n: 'Bottled Eel', d: '25% chance on hit to arc lightning through 3 (+2) enemies for 150% of the hit.' },
  harpoon: {
    t: 1,
    n: 'Harpoon Rack',
    d: '15% chance on hit to fire a homing harpoon for 260% (+260%) of the hit. It yanks small enemies toward you.',
  },
  leech: { t: 1, n: 'Leech Gland', d: 'Restore 2 (+2) health on every hit.' },
  adrenal: { t: 1, n: 'Adrenal Sac', d: 'Kills grant 14% attack and move speed for 4 s, up to 4 (+2) times.' },
  spare: { t: 1, n: 'Twin Magazine', d: 'Your right-click skill holds 1 (+1) more charge and recharges 35% faster.' },
  roe: {
    t: 1,
    n: 'Frost Roe',
    d: '10% chance on hit to freeze for 1.4 s. Stacks with falling returns. Bosses are slowed instead.',
  },
  urchin: { t: 1, n: 'Urchin Mantle', d: 'When hurt, fire 10 (+5) spines for 220% damage.' },
  chum: { t: 1, n: 'Chum Bucket', d: 'Kills release 2 (+1) piranhas that hunt nearby enemies for 170% damage.' },
  net: {
    t: 1,
    n: 'Ghost Net',
    d: 'Your Space ability also casts a net around you that roots enemies for 1.6 s (+0.6 s) and deals 600% (+400%).',
  },
  valve: { t: 1, n: 'Pressure Valve', d: 'Gain 5% crit. Crits grant 13% attack speed for 3 s, up to 3 (+2) times.' },
  chamber: { t: 1, n: 'Decompression Chamber', d: 'Abilities and gear recharge 18% faster. Compounds with each copy.' },
  sponge: { t: 1, n: 'Blood Sponge', d: 'Gain 20 (+20) armor, and opening a chest heals 20% of your health.' },
  decoy: {
    t: 1,
    n: 'Decoy Bubble',
    d: 'Your Space ability leaves a bubble that enemies attack instead of you for 2.5 s. Then it pops for 500% (+400%) damage. One every 5 s. Bosses ignore it.',
  },
  ink: {
    t: 1,
    n: 'Ink Sac',
    d: 'Falling below 35% health mends 20% of it and hides you in ink for 3 s (+1 s): all but bosses lose track of you. Recharges in 30 s.',
  },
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
  wake: { t: 2, n: 'Leviathan’s Wake', d: 'Every 8 kills in quick succession send out a wave for 600% (+400%) within 8 m.' },
  spear: { t: 2, n: 'Narwhal Spear', d: 'Every 6 s, strike the toughest enemy within 14 m for 500% (+500%) damage.' },
  pilot: {
    t: 2,
    n: 'Pilot Fish',
    d: 'A fish follows you. Each time you use your right-click skill, it bites the enemy nearest your aim for 900% (+800%) damage.',
  },
  mirror: { t: 2, n: 'Mirror Scale', d: 'Gain 10% crit. Crits deal triple damage instead of double. Each extra copy adds one more time.' },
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
  clapper: { t: 3, n: 'Cracked Clapper', d: 'Every 12th hit tolls: 300% (+300%) to everything within 5 m, stunning it.' },
  club: { t: 3, n: 'Headsman’s Club', d: 'Every 5 s your next hit deals 500% (+500%) more.' },
  crown: { t: 3, n: 'Crown of the Bathyarch', d: 'Deal 40% (+40%) more damage. The pressure rises 10% faster.' },
  // Only idols hold these, one of each at most.
  glass: { t: 4, n: 'Glass Lung', d: 'Deal double damage.', bad: 'Your maximum health is halved.' },
  siren: {
    t: 4,
    n: 'Siren’s Bell',
    d: 'Your sonar deals 600% damage to every enemy that hears it.',
    bad: 'The swarm it calls is twice as big.',
  },
  ballast: {
    t: 4,
    n: 'Dead Man’s Ballast',
    d: 'While you stand still, take 60% less damage and deal 40% more.',
    bad: 'You lose your Space ability.',
  },
  watch: { t: 4, n: 'Stopped Watch', d: 'Abilities and gear recharge twice as fast.', bad: 'The pressure rises 50% faster.' },
  ledger: {
    t: 4,
    n: 'Drowned Ledger',
    d: 'Enemies drop 80% more salvage.',
    bad: 'Every hit you take costs you 15% of the salvage you carry.',
  },
  heart: { t: 4, n: 'Borrowed Heart', d: 'Every kill restores 3% of your health.', bad: 'Nothing else heals you.' },
  tide: {
    t: 4,
    n: 'Blood Tide',
    d: 'Deal 4% more damage for each enemy within 10 m, up to 80%.',
    bad: 'Hordes are half again as big.',
  },
  // Only lockers hold these. You carry one, in a slot of its own.
  charge: { t: 5, n: 'Depth Charge', d: 'Throw it where you aim. It blows up after 0.8 s for 1000% damage within 5 m, stunning small enemies.', cd: 18 },
  tank: { t: 5, n: 'Air Tank', d: 'Restore 40% of your health.', cd: 50 },
  frost: { t: 5, n: 'Cold Seep', d: 'Freeze every enemy within 7 m for 2.5 s. Bosses are slowed instead.', cd: 35 },
  swell: { t: 5, n: 'Bottled Swell', d: 'Send out a wave that hurls small enemies away for 300% damage and washes off every enemy shot within 8 m.', cd: 16 },
  hush: { t: 5, n: 'Whisper Sonar', d: 'Find everything within 40 m. Nothing hears it.', cd: 45 },
};
export const ITEM_IDS = keysOf(ITEMS);
export const byTier = (t: number) => ITEM_IDS.filter(i => ITEMS[i].t === t);

export const BIOMES: Record<BiomeId, BiomeDef> = {
  shelf: { name: 'The Shelf', depth: 210, blurb: 'Kelp and coral at the edge of the light.' },
  kelp: { name: 'The Tangle', depth: 160, blurb: 'A forest with no floor plan. Something keeps it lit.' },
  ruins: { name: 'Drowned City', depth: 340, blurb: 'Straight streets, square halls, nobody home.' },
  wreck: { name: 'Wreck Field', depth: 1240, blurb: 'A convoy went down here. All of it.' },
  vents: { name: 'Vent Gardens', depth: 2480, blurb: 'Boiling water, blooming things.', danger: 'The ground erupts. Boilworms live here.' },
  glass: { name: 'Glass Caverns', depth: 3300, blurb: 'Crystal as tall as houses. It hums back at you.' },
  whale: { name: 'Whalefall', depth: 4120, blurb: 'Bones the size of streets, and what feeds on them.' },
  hadal: { name: 'The Hadal Floor', depth: 10910, blurb: 'There is nothing under this.' },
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
/** Chances of a Salvage, Relic or Leviathan item, as weights. */
export type Odds = [salvage: number, relic: number, leviathan: number];
export const ODDS = {
  chest: [78, 20, 2],
  big: [0, 82, 18],
  legend: [0, 0, 1],
  clam: [64, 30, 6],
  /** From a stage boss, when it does not drop its trophy. */
  boss: [0, 90, 10],
  /** The two items for charging the beacon. */
  ring: [
    [0, 88, 12],
    [70, 28, 2],
  ],
} satisfies Record<string, Odds | Odds[]>;
/** Chance that a stage boss drops its trophy, and that a gambling clam pays. */
export const TROPHY = 0.22,
  CLAM = 0.45;
/** What things cost at the calmest pressure. A salvage pod has a plain price and one for Relics. */
export const PRICES = { chest: 50, big: 150, legend: 350, clam: 34, vent: 12, trio: [52, 150], locker: 60 } as const;
/** How fast prices follow the pressure. Above 1 they outgrow what enemies drop, so you can buy most of stage 1 and have to choose later. */
export const PRICE_GROWTH = 1.55;
/** XP for each salvage left over when you leave a stage. Low, so that spending it always beats saving it. */
export const LEFTOVER_XP = 0.25;
export const CHEST_LINES: Record<ThingKind, string> = {
  chest: 'Salvage chest',
  big: 'Relic chest',
  legend: 'Leviathan chest',
  trio: 'Salvage pod',
  clam: 'Gambling clam',
  altar: 'Chum altar',
  idol: 'Drowned idol',
  locker: 'Gear locker',
  barrel: 'Sunken barrel',
  swap: 'Barter crab',
  vent: 'Warm vent',
  beacon: 'Beacon',
  gate: 'Trench',
};
