// What the wiki says that the game's own data does not: how each enemy fights, and what stands on each map.
// Numbers belong in data.ts, where the wiki reads them. "Later" here means at higher pressure.
import type { BiomeId, BossId, EnemyId, ThingKind } from './types';

export const FIGHTS: Record<Exclude<EnemyId, BossId | 'coilseg'>, string> = {
  skitter: 'Closes in from all sides, crouches, then leaps at you. Most hordes are made of these.',
  dart: 'Circles at a distance, lines itself up, then darts straight through where you are going. Later it leaves shots behind.',
  spitter: 'Spits a wide fan of slow shots. Later a second fan fills the gaps in the first.',
  puffer: 'Swims right up to you, swells and bursts into bubbles and poison. It drops no salvage if it gets that far.',
  mortar: 'Shells the ground around you from behind cover. It never needs to see you, so hunt it down.',
  ray: 'Glides straight over you and drops a line of charges behind it.',
  jelly: 'Shocks everything close to it and sends out a ring of bolts. The ring gets denser every stage.',
  diver: 'Takes slow aim, then fires a very fast harpoon. It splinters off walls behind you.',
  lurker: 'Tunnels under the floor where nothing can hit it, erupts beneath you, spits, and digs back in.',
  chorister: 'Never attacks. It heals up to three enemies near it and halves the damage they take. Kill it first.',
  boilworm: 'Comes up out of the floor near you and sweeps a jet of boiling water around itself. Stun it to cut the jet short, or hit it while it rests. Then it is gone again. Eruptions do not hurt it.',
  snapper: 'Cocks its claw, then snaps it. The water shoves everything in front of it away, other enemies too. Step aside, or keep a wall off your back.',
  dragon: 'Keeps its distance and lobs pods at you. Weed springs up where they land and slows you down. Chase it, or dash out.',
  watcher: 'Turns to stone while you look at it, and takes half damage. Look away and it is on you. Keep it in front of you while you fight the rest.',
  helmsman: "Throws its ship's wheel, which bounces off the walls. Until the wheel is back it can only keep away, so go for it then.",
  geodeback: 'Drives its claws into the floor and sends a row of spikes at you. Step to the side. Killed, it cracks into two small ones.',
  hagfish: 'Bites down and holds on, drinking your health to heal itself. Dash to shake it off and leave it stunned, or kill it where it hangs.',
  shellback: 'Slams the ground up close and sends the shock onwards. From farther off it tucks in and rolls. A wall leaves it dizzy.',
};

type Move = [name: string, text: string];
export const BOSS_FIGHTS: Record<BossId, { moves: Move[]; half: string }> = {
  crab: {
    moves: [
      ['Charge', 'Runs you down in a straight line. If it hits a wall it is dazed.'],
      ['Leap', 'Jumps onto you and throws shots out in a ring.'],
      ['Quake', 'Both claws split the floor outwards, then again between the first cracks.'],
      ['Spray', 'Sweeping fans of bubbles.'],
    ],
    half: 'Faster, charges twice in a row, and adds a third set of cracks.',
  },
  angler: {
    moves: [
      ['Spiral', 'Turning arms of slow lights.'],
      ['Lunge', 'Several lunges in a row, each aimed again.'],
      ['Lights out', 'Everything goes dark. It vanishes, calls Needlefish, and lunges from somewhere else.'],
      ['Gulp', 'Breathes in and drags you towards its teeth.'],
    ],
    half: 'The spiral gains an arm and bends, it lunges more often, and it calls more Needlefish.',
  },
  coil: {
    moves: [
      ['Rush', 'Hunts you at speed and leaves live current on the floor.'],
      ['Circle', 'Winds around you, tighter and tighter, while its body fires inwards.'],
      ['Spit', 'Wide fans of bolts.'],
      ['Dive', 'Goes under and erupts beneath you.'],
    ],
    half: 'Swims faster, fires more, and its current stays longer.',
  },
  bell: {
    moves: [
      ['Toll', 'Walls of sound with one way through. The gap moves each time.'],
      ['Chains', 'Drops its chains across you, one after another.'],
      ['Swing', 'Swings low across the floor, then rings out shots.'],
      ['Dirge', 'Calls a Volt Jelly and Needlefish.'],
    ],
    half: 'More of everything, and a Chorister joins the dirge.',
  },
  mantis: {
    moves: [
      ['Flurry', 'Jab after jab, each one a step closer.'],
      ['The blow', 'One long, enormous punch. The water cracks out to both sides of it.'],
      ['Step', 'Slips past you and strikes from behind.'],
      ['Guard', 'Takes half damage. Keep hitting it and it comes straight for you.'],
    ],
    half: 'Faster, with longer flurries.',
  },
  bathyarch: {
    moves: [
      ['Tentacles', 'Slam down in lines aimed at you.'],
      ['Rings', 'Ring after ring of slow lights.'],
      ['Ink', 'Bursts around you that leave poison gas.'],
      ['Beams', 'Turning beams, from its second phase on.'],
    ],
    half: 'Changes at two thirds and at one third of its health: more tentacles, bending rings, and helpers. In the last phase the lights go out.',
  },
  gazer: {
    moves: [
      ['Gaze', 'A beam that sweeps across you. Later two close in and leave a gap in the middle.'],
      ['Tears', 'Wide curtains of slow lights.'],
      ['Tentacles', 'Slam down in lines aimed at you.'],
      ['Roots', 'Tentacles come up through the floor under you.'],
    ],
    half: 'It never moves, and nothing hurts it while it is shut. After three attacks it tires, which is the best moment to hit it. At two thirds and at one third of its health it shuts and calls helpers. Kill them and it opens sooner.',
  },
};

export const LANDMARK: Record<BiomeId, string> = {
  shelf: 'A great stone arch',
  kelp: 'One giant kelp and its roots',
  ruins: 'A sunken temple',
  wreck: 'A ship broken in two',
  vents: 'A black smoker as big as a house',
  glass: 'An open geode',
  whale: 'A whale skeleton',
  hadal: 'An eye that watches you',
};

/** What a place does to you by itself. */
export const HAZARD: Partial<Record<BiomeId, string>> = {
  shelf: 'Now and then a swell sweeps everyone the same way. Get behind a rock and it passes you by. Enemies it throws against rock are hurt and dazed.',
  kelp: 'Weed on the floor slows whoever swims through it. A dash goes straight through. It holds your enemies too, apart from Leafy Dragons.',
  ruins: 'Cracked columns stand along the walls and fall when you come close or hit them. They crush whoever is under them, enemies most of all.',
  wreck: 'Old mines go off a second after you come close or hit them, and set off the mines around them. They do far more to enemies than to you.',
  glass: 'Crystals ring, then burning beams join them to the far wall for a few seconds. They burn enemies far worse than you.',
  whale: 'Chunks of rotting flesh fall near you. Get out from under, then fight for the spot: you heal beside it, and so do your enemies.',
  vents: 'The great smoker and the cracks in the floor erupt one at a time. The ground shakes first, then burns for a while, so you have to go round. Enemies caught in it burn far worse than you do.',
};

export const THINGS: Record<ThingKind, string> = {
  chest: 'One item.',
  big: 'A Relic or better. Free in a sealed cave, half price in a nest.',
  legend: 'Always a Leviathan item. One on the Hadal Floor, and one on Lightless stages.',
  trio: 'Shows three items. You pick one. The dearer pods hold only Relics.',
  clam: 'Pays out under half the time, twice at most. The price climbs with each try. Cheaper in a clam garden.',
  altar: 'Free. Calls a pack led by an elite, and they carry extra salvage.',
  idol: 'A cursed relic, free. You can never put it down. One on every stage but the last.',
  locker: 'Holds one piece of gear: an item with a key of its own, E, and a cooldown. You carry one, and leave your old one here. One on every stage but the last.',
  barrel: 'A little salvage. Just walk into it.',
  swap: 'Trades an item you choose for the one it shows, of the same tier. Three times at most.',
  vent: 'Restores half your health. Works twice, and costs more the second time.',
  beacon: 'Wakes the boss. Beat it and stay in the ring to charge it, and the ways out open. Then you can overcharge it for more items, while the pressure climbs twice as fast.',
  gate: 'The way to the next stage. You choose between two, each with its own map and modifier. Salvage you have left turns into a little XP, except on the way to the Hadal Floor, where you keep it.',
};
