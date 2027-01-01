// Enemy and boss behavior. Each AI gets the sim, the enemy, a slowed dt for its decisions, and the real dt.
import type { Enemy, EnemyId, Player, Pt, TentacleArm } from './types';
import type { Sim } from './sim';
import { TAU, angDiff, clamp } from './sim';
import { sow } from './perils';
const D: Pt = { x: 0, z: 0 };
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.z - b.z);
const face = (e: Enemy, a: number, k: number, dt: number) => {
  e.rot += angDiff(a, e.rot) * (1 - Math.exp(-k * dt));
};
function go(S: Sim, e: Enemy, spd: number, dt: number) {
  // toward the player, around walls
  const v = spd * e.mul * dt;
  if (e.los) {
    const a = e.boss ? S.dirTo(e, S.p) : S.lead(e, e.def.spd, 0.32);
    D.x = Math.sin(a);
    D.z = Math.cos(a);
  } else S.map.flowDir(S.playerFlow, e.x, e.z, D);
  e.x += D.x * v;
  e.z += D.z * v;
  if (D.x || D.z) face(e, Math.atan2(D.x, D.z), 9, dt);
}
const set = (e: Enemy, s: string, t = 0) => {
  e.state = s;
  e.st = t;
};
// Keep a preferred distance, circling when in range.
function hover(S: Sim, e: Enemy, near: number, far: number, dt: number) {
  const d = dist(e, S.p);
  if (!e.los || d > far) return go(S, e, e.def.spd, dt);
  const a = S.dirTo(e, S.p),
    s = e.seed > 0.5 ? 1 : -1,
    k = d < near ? -1 : 0;
  const v = e.def.spd * e.mul * dt * 0.8;
  e.x += (Math.sin(a) * k + Math.cos(a) * s * 0.6) * v;
  e.z += (Math.cos(a) * k - Math.sin(a) * s * 0.6) * v;
  face(e, a, 7, dt);
}
export function spawnExtras(S: Sim, e: Enemy) {
  if (e.type === 'coil') {
    const segs: Enemy[] = (e.segs = []);
    e.trail = [];
    for (let i = 0; i < 13; i++) {
      const s = S.spawn('coilseg', e.x, e.z, { quiet: 1, spawnT: 0 });
      s.owner = e;
      s.dmg = e.dmg * 0.6;
      s.r = i > 9 ? 0.7 : 0.95;
      s.scale = i > 9 ? 0.55 + (12 - i) * 0.13 : 1;
      s.i = i;
      s.tail = i === 12;
      segs.push(s);
    }
  }
  if (e.type === 'bathyarch') {
    e.home = { x: e.x, z: e.z };
    e.arms = [];
    e.phase = 1;
  }
}

// A tentacle that rears up, then falls along a line.
function slamArm(S: Sim, e: Enemy, rot: number, dl: number, len: number) {
  const arm: TentacleArm = { rot, t: 0, x: e.x, z: e.z, len, dl };
  arm.z0 = S.zone({
    shape: 'line',
    x: e.x,
    z: e.z,
    rot,
    len,
    w: 2.3,
    dur: dl,
    dmg: e.dmg,
    src: e,
    mute: 1,
    onFire() {
      S.emit('armslam', { x: arm.x, z: arm.z, rot, len });
    },
  });
  (e.arms ||= []).push(arm);
}
// A tentacle that comes up through the floor.
function eruptArm(S: Sim, e: Enemy, x: number, z: number, dl: number) {
  const q = S.map.freeNear(x, z, 0.2);
  S.zone({
    shape: 'circle',
    x: q.x,
    z: q.z,
    r: 2.4,
    dur: dl,
    dmg: e.dmg * 0.9,
    src: e,
    onFire() {
      S.emit('slam', { x: q.x, z: q.z, r: 2.4, foe: 1 });
    },
  });
  (e.arms ||= []).push({ rot: 0, t: 0, x: q.x, z: q.z, len: 0, dl, up: 1 });
}
// The great eye closes: nothing hurts it until it looks again.
function shutEye(S: Sim, e: Enemy, brood: EnemyId[]) {
  set(e, 'shut');
  e.shut = 1;
  e.n = 0;
  e.links = [];
  for (const t of brood) {
    const s = S.spawnPoint(S.p, 6, 12);
    if (s) e.links.push(S.spawn(t, s.x, s.z, { reward: 0.05 }));
  }
}

/** Is any diver looking this way, with nothing in between? */
const watched = (S: Sim, e: Enemy) =>
  S.team.some(p => !p.dead && dist(p, e) < 17 && Math.abs(angDiff(S.dirTo(p, e), p.aim)) < 0.6 && S.map.los(p.x, p.z, e.x, e.z));
/** A dash, a dive or a raised guard throws off whatever has its teeth in you. */
export function shakeOff(S: Sim, p: Player) {
  for (const e of S.enemies)
    if (e.grip === p && !e.dead) {
      e.grip = undefined;
      set(e, 'idle');
      e.cd = 1.8;
      e.stun = Math.max(e.stun, 0.9);
      const a = S.dirTo(p, e);
      e.kx = Math.sin(a) * 11;
      e.kz = Math.cos(a) * 11;
      S.emit('grip', { x: e.x, z: e.z, off: 1 });
    }
}

type Behavior = (S: Sim, e: Enemy, dt: number, rdt: number) => void;
export const AI: Partial<Record<EnemyId, Behavior>> = {
  skitter(S, e, dt, rdt) {
    e.st += dt;
    e.cd -= dt;
    const d = dist(e, S.p);
    if (e.state === 'wind') {
      face(e, S.dirTo(e, S.p), 8, dt);
      e.pose[0] = Math.min(1, e.st / 0.28);
      if (e.st > 0.3) {
        set(e, 'leap');
        e.la = S.lead(e, 15, 0.7);
        e.rot = e.la!;
      }
    } else if (e.state === 'leap') {
      const v = 15 * e.mul * dt;
      e.x += Math.sin(e.la!) * v;
      e.z += Math.cos(e.la!) * v;
      if (!e.bit && S.touch(e, 0.75)) e.bit = 1;
      if (e.st > 0.3) {
        set(e, 'idle');
        e.cd = 0.5;
        e.bit = 0;
      }
    } else {
      const v = e.def.spd * (e.cd > 0 ? 0.8 : 1);
      if (e.los && d > 4.5) {
        // spread out on the way in, so a crowd closes around you instead of queueing up
        const a = S.dirTo(e, S.p) + (e.seed - 0.5) * 1.9 * Math.min(1, (d - 4.5) / 4);
        e.x += Math.sin(a) * v * e.mul * dt;
        e.z += Math.cos(a) * v * e.mul * dt;
        face(e, a, 9, dt);
      } else go(S, e, v, dt);
      if (d < 4 && e.cd <= 0 && e.los) set(e, 'wind');
    }
  },
  dart(S, e, dt) {
    e.st += dt;
    e.cd -= dt;
    const d = dist(e, S.p);
    if (e.state === 'wind') {
      if (e.st < 0.36) {
        e.la = S.lead(e, 24, 0.8);
        face(e, e.la!, 14, dt);
      }
      e.pose[0] = Math.min(1, e.st / 0.4);
      if (e.st > 0.52) {
        set(e, 'dash');
        e.bit = 0;
        S.emit('sfx', { k: 'dart' });
      }
    } else if (e.state === 'dash') {
      const v = 24 * Math.max(0.3, e.mul) * dt;
      e.x += Math.sin(e.la!) * v;
      e.z += Math.cos(e.la!) * v;
      e.rot = e.la!;
      if (!e.bit && S.touch(e, 0.7)) e.bit = 1;
      if (e.st > 0.42) {
        set(e, 'idle');
        e.cd = S.R.range(0.9, 1.6);
        if (S.C > 1.35)
          for (const o of [-1.9, 1.9, Math.PI]) S.enemyShot(e, e.la! + o, 5.5, 0.5, 'spit', { life: 2.2 });
      }
    } else {
      hover(S, e, 5, 8, dt);
      if (e.cd <= 0 && e.los && d < 9) {
        set(e, 'wind');
        S.zone({
          shape: 'line',
          x: e.x,
          z: e.z,
          rot: S.dirTo(e, S.p),
          len: 10,
          w: 0.7,
          dur: 0.5,
          dmg: 0,
          src: e,
          thin: 1,
          track: e,
        });
      }
    }
  },
  spitter(S, e, dt) {
    e.st += dt;
    e.cd -= dt;
    if (e.state === 'wind') {
      face(e, S.dirTo(e, S.p), 8, dt);
      e.pose[0] = Math.min(1, e.st / 0.4);
      if (e.st > 0.5) {
        const a = S.lead(e, 7.6);
        for (const o of [-0.34, -0.17, 0, 0.17, 0.34]) S.enemyShot(e, a + o, 7.6, 0.85, 'spit');
        if (S.C > 1.25)
          S.after(0.28, () => {
            if (!e.dead) for (const o of [-0.255, -0.085, 0.085, 0.255]) S.enemyShot(e, a + o, 6.4, 0.85, 'spit');
          });
        S.emit('sfx', { k: 'spit', x: e.x, z: e.z });
        set(e, 'idle');
        e.cd = S.R.range(1.6, 2.3);
      }
    } else {
      hover(S, e, 5.5, 9.5, dt);
      if (e.cd <= 0 && e.los && dist(e, S.p) < 11) set(e, 'wind');
    }
  },
  puffer(S, e, dt) {
    e.st += dt;
    const d = dist(e, S.p);
    if (e.state === 'swell') {
      e.pose[0] = Math.min(1, e.st / 0.85);
      e.poseHold = 1;
      if (e.st > 0.9) {
        S.zone({ shape: 'circle', x: e.x, z: e.z, r: 2.9, dur: 0, dmg: e.dmg * 1.3, src: e, orphan: 1, mute: 1 });
        S.emit('blast', { x: e.x, z: e.z, r: 2.9, col: 'toxic' });
        S.gas.add(1, e.x, e.z, 2.4, 0.7);
        for (let i = 0; i < 9; i++) S.enemyShot(e, (i / 9) * TAU, 6.2, 0.5, 'bubble', { life: 2 });
        e.reward = 0;
        e.capped = 1;
        S.kill(e);
      }
    } else {
      go(S, e, e.def.spd, dt);
      if (d < 2.4) {
        set(e, 'swell');
        S.zone({ shape: 'circle', x: e.x, z: e.z, r: 2.9, dur: 0.9, dmg: 0, src: e, mute: 1 });
        S.emit('sfx', { k: 'swell' });
      }
    }
  },
  // Shells you from behind cover. It never needs to see you, so it has to be hunted down.
  mortar(S, e, dt) {
    e.st += dt;
    e.cd -= dt;
    const p = S.p,
      d = dist(e, p);
    if (e.state === 'wind') {
      face(e, S.dirTo(e, p), 8, dt);
      e.pose[0] = Math.min(1, e.st / 0.45);
      if (e.st > 0.55) {
        const n = S.C > 2.5 ? 4 : 3;
        for (let i = 0; i < n; i++) {
          const k = i ? 2.6 : 0,
            q = S.map.freeNear(
              p.x + p.vx * 0.5 + S.R.range(-k, k),
              p.z + p.vz * 0.5 + S.R.range(-k, k),
              0.2,
            ),
            T = 1.05 + i * 0.18;
          S.zone({ shape: 'circle', x: q.x, z: q.z, r: 1.7, dur: T, dmg: e.dmg, src: e, orphan: 1 });
          S.shoot({
            x: e.x,
            z: e.z,
            x0: e.x,
            z0: e.z,
            x1: q.x,
            z1: q.z,
            a: S.dirTo(e, q),
            spd: 0,
            lob: 5,
            life: T,
            kind: 'ember',
            team: 'e',
            src: e,
          });
        }
        S.emit('sfx', { k: 'bolt', x: e.x, z: e.z });
        e.pose[1] = 1;
        set(e, 'idle');
        e.cd = S.R.range(2.4, 3.4);
      }
    } else {
      if (d > 13) S.map.flowDir(S.playerFlow, e.x, e.z, D);
      else {
        const a = S.dirTo(e, p) + (d < 7 ? Math.PI : e.seed > 0.5 ? 1.57 : -1.57);
        D.x = Math.sin(a);
        D.z = Math.cos(a);
      }
      const v = e.def.spd * e.mul * dt * (d < 7 || d > 13 ? 1 : 0.4);
      e.x += D.x * v;
      e.z += D.z * v;
      face(e, S.dirTo(e, p), 5, dt);
      if (e.cd <= 0 && d < 15) set(e, 'wind');
    }
  },
  // Glides straight over you, dropping a line of charges behind it.
  ray(S, e, dt) {
    e.st += dt;
    e.cd -= dt;
    if (e.state === 'wind') {
      face(e, e.la!, 12, dt);
      e.pose[0] = 1;
      if (e.st > 0.55) {
        set(e, 'pass');
        e.tr = 0;
        S.emit('sfx', { k: 'dart' });
      }
    } else if (e.state === 'pass') {
      const v = 12 * Math.max(0.4, e.mul) * dt;
      e.x += Math.sin(e.la!) * v;
      e.z += Math.cos(e.la!) * v;
      e.rot = e.la!;
      if ((e.tr -= dt) <= 0) {
        e.tr = 0.17;
        S.zone({ shape: 'circle', x: e.x, z: e.z, r: 1.15, dur: 0.75, dmg: e.dmg, src: e, orphan: 1 });
      }
      if (e.st > 1.15) {
        set(e, 'idle');
        e.cd = S.R.range(1.4, 2.2);
      }
    } else {
      hover(S, e, 6, 9, dt);
      if (e.cd <= 0 && e.los && dist(e, S.p) < 11) {
        set(e, 'wind');
        e.la = S.lead(e, 12, 0.6);
        S.zone({ shape: 'line', x: e.x, z: e.z, rot: e.la, len: 13, w: 0.7, dur: 0.55, dmg: 0, src: e, thin: 1, mute: 1 });
      }
    }
  },
  jelly(S, e, dt) {
    e.st += dt;
    e.cd -= dt;
    const d = dist(e, S.p);
    if (e.state === 'wind') {
      e.pose[0] = Math.min(1, e.st / 0.8);
      if (e.st > 0.85) {
        set(e, 'idle');
        e.cd = 2.4;
        e.pose[1] = 1;
        const k = 9 + Math.min(5, S.stage);
        for (let i = 0; i < k; i++) {
          const a = (i / k) * TAU + e.seed * 6;
          S.enemyShot(e, a, 5.8, 0.8, 'volt', { life: 3 });
          if (S.C > 1.8)
            S.after(0.4, () => {
              if (!e.dead) S.enemyShot(e, a + Math.PI / k, 5.8, 0.8, 'volt', { life: 3 });
            });
        }
      }
    } else {
      go(S, e, d > 3.5 ? e.def.spd : -e.def.spd * 0.4, dt);
      if (e.cd <= 0 && d < 7 && e.los) {
        set(e, 'wind');
        S.zone({ shape: 'circle', x: e.x, z: e.z, r: 3.1, dur: 0.85, dmg: e.dmg, src: e, col: 'volt' });
      }
    }
  },
  diver(S, e, dt) {
    e.st += dt;
    e.cd -= dt;
    if (e.state === 'aim') {
      if (e.st < 0.8) {
        e.la = S.lead(e, 30, 0.9);
        if (e.zone) e.zone.rot = e.la!;
      }
      face(e, e.la!, 12, dt);
      e.pose[0] = 1;
      if (e.st > 1.15) {
        S.enemyShot(e, e.la!, 30, 1, 'bolt', {
          r: 0.32,
          life: 1.4,
          onWall(b) {
            for (let i = -2; i <= 2; i++)
              S.enemyShot(
                {
                  x: b.x - Math.sin(b.a) * 0.8,
                  z: b.z - Math.cos(b.a) * 0.8,
                  r: 0,
                  dmg: b.dmg,
                  type: 'diver',
                  elite: e.elite,
                },
                b.a + Math.PI + i * 0.5,
                6,
                0.4,
                'spit',
                { life: 2 },
              );
          },
        });
        S.emit('sfx', { k: 'bolt', x: e.x, z: e.z });
        set(e, 'idle');
        e.cd = S.R.range(1.8, 2.6);
        e.pose[1] = 1;
      }
    } else {
      hover(S, e, 8, 13, dt);
      if (e.cd <= 0 && e.los && dist(e, S.p) < 16) {
        set(e, 'aim');
        e.zone = S.zone({
          shape: 'line',
          x: e.x,
          z: e.z,
          rot: S.dirTo(e, S.p),
          len: 18,
          w: 0.4,
          dur: 1.15,
          dmg: 0,
          src: e,
          follow: e,
          thin: 1,
          mute: 1,
        });
      }
    }
  },
  lurker(S, e, dt) {
    e.st += dt;
    const p = S.p;
    if (e.state === 'idle') set(e, 'under');
    if (e.state === 'under') {
      e.hidden = 1;
      e.pose[2] = 1;
      e.poseHold = 1;
      S.map.flowDir(S.playerFlow, e.x, e.z, D);
      if (e.los) {
        const a = S.dirTo(e, p);
        D.x = Math.sin(a);
        D.z = Math.cos(a);
      }
      const v = e.def.spd * dt * (e.mul || 0),
        d = dist(e, p);
      if (d > 0.5) {
        e.x += D.x * v;
        e.z += D.z * v;
      }
      if ((e.dust = (e.dust || 0) - dt) <= 0) {
        e.dust = 0.08;
        S.emit('dust', { x: e.x, z: e.z });
      }
      if ((d < 0.9 || (e.st > 7 && d < 5)) && e.st > 1) {
        set(e, 'rise');
        S.zone({
          shape: 'circle',
          x: e.x,
          z: e.z,
          r: 1.9,
          dur: 0.62,
          dmg: e.dmg,
          src: e,
          onFire: () => {
            e.hidden = 0;
            e.poseHold = 0;
            set(e, 'up');
            e.rot = S.dirTo(e, p);
            for (let i = 0; i < 10; i++) S.enemyShot(e, (i / 10) * TAU, 5.6, 0.5, 'spit', { life: 2.4 });
            S.emit('burst', { x: e.x, z: e.z });
          },
        });
      }
    } else if (e.state === 'up') {
      e.pose[2] = 0;
      face(e, S.dirTo(e, p), 5, dt);
      if (e.st > 0.8 && !e.bit) {
        e.bit = 1;
        for (const o of [-0.5, -0.25, 0, 0.25, 0.5]) S.enemyShot(e, S.lead(e, 8) + o, 8, 0.7, 'spit');
        e.pose[0] = 1;
      }
      if (e.st > 2.1) {
        e.bit = 0;
        set(e, 'under');
        S.emit('burst', { x: e.x, z: e.z });
      }
    }
  },
  // Lives in the vents and never walks: it comes up near you, sweeps a jet of boiling water across the floor, rests, and is gone.
  boilworm(S, e, dt, rdt) {
    e.st += dt;
    const p = S.p;
    if (e.state === 'idle') {
      S.emit('burst', { x: e.x, z: e.z });
      set(e, 'under');
    }
    if (e.state === 'under') {
      e.hidden = 1;
      e.pose[2] = 1;
      e.poseHold = 1;
      if (e.st < 1.3) return;
      const near = S.map.vents.filter(v => v.r < 9 && dist(v, p) > 4 && dist(v, p) < 9 && S.map.los(v.x, v.z, p.x, p.z)),
        s = near.length && S.R() < 0.6 ? near[0] : S.spawnPoint(p, 5.5, 8.5);
      // one at a time to a spot, and not on top of each other's water
      if (!s || S.enemies.some(o => o !== e && o.type === 'boilworm' && !o.dead && o.state !== 'under' && dist(o, p) < 14 && (dist(o, s) < 3 || o.state === 'rise'))) {
        set(e, 'under', 0.7);
        return;
      }
      e.x = e.fx = s.x;
      e.z = e.fz = s.z;
      set(e, 'rise');
      S.zone({
        shape: 'circle',
        x: e.x,
        z: e.z,
        r: 1.5,
        dur: 0.7,
        dmg: e.dmg * 0.8,
        src: e,
        onFire() {
          e.hidden = 0;
          e.poseHold = 0;
          e.rot = S.dirTo(e, p);
          set(e, 'up');
          S.emit('burst', { x: e.x, z: e.z });
        },
      });
    } else if (e.state === 'up') {
      e.pose[2] = 0;
      face(e, S.dirTo(e, p), 7, dt);
      if (e.st < 0.45) return;
      // two jets at once can be read, three cannot
      if (S.enemies.filter(o => o.type === 'boilworm' && !o.dead && o.state === 'jet').length > 1) return;
      const side = S.R() < 0.5 ? 1 : -1;
      set(e, 'jet');
      e.la = S.dirTo(e, p) - side * 1.05;
      e.n = side;
      e.zone = S.zone({
        shape: 'line',
        x: e.x,
        z: e.z,
        rot: e.la,
        len: 8.5,
        w: 1.5,
        dur: 0.8,
        linger: 1.9,
        every: 0.4,
        spin: side * 1.15,
        dmg: e.dmg,
        col: 'steam',
        src: e,
        follow: e,
        breath: 1,
      });
    } else if (e.state === 'jet') {
      const z = e.zone;
      if (!z || !S.zones.includes(z)) {
        set(e, 'rest');
        return;
      }
      face(e, z.rot, 16, rdt);
      e.pose[0] = z.fired ? 1 : Math.min(1, e.st / 0.8) * 0.5;
      if (z.fired && (e.tr -= rdt) <= 0) {
        e.tr = 0.25;
        S.emit('steam', { x: e.x, z: e.z, a: z.rot });
      }
    } else if (e.state === 'rest') {
      face(e, S.dirTo(e, p), 3, dt);
      if (e.st > 1.7) {
        S.emit('burst', { x: e.x, z: e.z });
        set(e, 'under');
      }
    }
  },
  // Cocks its claw, then snaps it: the water shoves everything in front of it away, its own side included.
  snapper(S, e, dt) {
    e.st += dt;
    e.cd -= dt;
    if (e.state === 'wind') {
      e.pose[0] = Math.min(1, e.st / 0.6);
      if (e.st > 0.8) {
        set(e, 'idle');
        e.cd = S.R.range(1.8, 2.6);
      }
      return;
    }
    hover(S, e, 3, 4.6, dt);
    if (e.cd > 0 || !e.los || dist(e, S.p) > 5.6) return;
    set(e, 'wind');
    e.la = e.rot = S.lead(e, 14, 0.6);
    const len = 6.4;
    S.zone({
      shape: 'line',
      x: e.x,
      z: e.z,
      rot: e.la,
      len,
      w: 2.4,
      dur: 0.75,
      dmg: e.dmg,
      src: e,
      follow: e,
      breath: 1,
      onFire(z) {
        const X = Math.sin(z.rot),
          Z = Math.cos(z.rot);
        e.pose[1] = 1;
        S.emit('snap', { x: e.x, z: e.z, a: z.rot, r: len });
        for (const p of S.team)
          if (!p.dead && !p.dash && p.inv <= 0 && S.inZone(z, p.x, p.z, p.r)) {
            p.vx += X * 26;
            p.vz += Z * 26;
          }
        for (const o of S.enemies)
          if (o !== e && !o.dead && !o.boss && !o.def.heavy && !o.owner && !o.hidden && S.inZone(z, o.x, o.z, o.r)) {
            o.kx += X * 14;
            o.kz += Z * 14;
          }
      },
    });
  },
  // Keeps its distance and lobs pods. Weed springs up where they land.
  dragon(S, e, dt) {
    e.st += dt;
    e.cd -= dt;
    const p = S.p;
    if (e.state === 'wind') {
      face(e, S.dirTo(e, p), 8, dt);
      e.pose[0] = Math.min(1, e.st / 0.4);
      if (e.st < 0.5) return;
      const q = S.map.freeNear(p.x + p.vx * 0.6, p.z + p.vz * 0.6, 0.4),
        T = 1.05;
      S.zone({ shape: 'circle', x: q.x, z: q.z, r: 2.1, dur: T, dmg: e.dmg, src: e, orphan: 1, onFire: () => sow(S, q.x, q.z, 2.3, 7) });
      S.shoot({ x: e.x, z: e.z, x0: e.x, z0: e.z, x1: q.x, z1: q.z, a: S.dirTo(e, q), spd: 0, lob: 4, life: T, kind: 'pod', team: 'e', src: e });
      S.emit('sfx', { k: 'spit', x: e.x, z: e.z });
      e.pose[1] = 1;
      set(e, 'idle');
      e.cd = S.R.range(2.6, 3.6);
    } else {
      hover(S, e, 6, 9.5, dt);
      if (e.cd <= 0 && e.los && dist(e, p) < 11.5) set(e, 'wind');
    }
  },
  // A statue while anyone looks at it, and half as easy to hurt. It comes when you look away.
  watcher(S, e, dt) {
    e.st += dt;
    e.cd -= dt;
    const p = S.p;
    if (e.state === 'wind') {
      e.pose[0] = Math.min(1, e.st / 0.5);
      if (e.st > 0.7) {
        set(e, 'idle');
        e.cd = 1.1;
      }
      return;
    }
    if (watched(S, e)) {
      e.n = 1;
      e.shielded = 0.12;
      return;
    }
    e.n = 0;
    go(S, e, e.def.spd, dt);
    if (dist(e, p) < 2 && e.cd <= 0) {
      set(e, 'wind');
      e.rot = S.dirTo(e, p);
      S.zone({
        shape: 'circle',
        x: e.x + Math.sin(e.rot) * 1.3,
        z: e.z + Math.cos(e.rot) * 1.3,
        r: 1.9,
        dur: 0.55,
        dmg: e.dmg,
        src: e,
        breath: 1,
      });
    }
  },
  // Throws its ship's wheel, which bounces off the walls. Until the wheel is back it can only keep away from you.
  helmsman(S, e, dt) {
    e.st += dt;
    e.cd -= dt;
    const p = S.p;
    if (e.state === 'wind') {
      e.pose[0] = Math.min(1, e.st / 0.5);
      if (e.st < 0.45) {
        e.la = S.lead(e, 11, 0.6);
        face(e, e.la, 12, dt);
      }
      if (e.st < 0.65) return;
      e.rot = e.la!;
      S.enemyShot(e, e.la!, 11, 1, 'wheel', { r: 0.6, life: 3.6, bounce: 5 });
      S.emit('sfx', { k: 'dart' });
      e.pose[1] = 1;
      e.n = 1;
      set(e, 'bare');
    } else if (e.state === 'bare') {
      hover(S, e, 8, 12, dt);
      if (e.st > 3.9) {
        e.n = 0;
        set(e, 'idle');
        e.cd = S.R.range(0.5, 1.1);
      }
    } else {
      hover(S, e, 5, 8, dt);
      if (e.cd > 0 || !e.los || dist(e, p) > 11) return;
      set(e, 'wind');
      e.la = S.dirTo(e, p);
      S.zone({ shape: 'line', x: e.x, z: e.z, rot: e.la, len: 12, w: 0.9, dur: 0.65, dmg: 0, src: e, thin: 1, track: e, mute: 1 });
    }
  },
  // Drives its claws into the floor: spikes come up one after another, all the way to you. Killed, it cracks into two small ones.
  geodeback(S, e, dt) {
    e.st += dt;
    e.cd -= dt;
    if (e.state === 'wind') {
      e.pose[0] = Math.min(1, e.st / 0.35);
      if (e.st > (e.sub ? 0.9 : 1.3)) {
        set(e, 'idle');
        e.cd = S.R.range(1.5, 2.4);
      }
      return;
    }
    go(S, e, dist(e, S.p) > 4 || !e.los ? e.def.spd * (e.sub ? 1.5 : 1) : 0, dt);
    if (e.cd > 0 || !e.los || dist(e, S.p) > 9) return;
    set(e, 'wind');
    const a = (e.rot = S.lead(e, 9, 0.7)),
      R = e.sub ? 0.85 : 1.2;
    for (let i = 0; i < (e.sub ? 4 : 7); i++) {
      const d = e.r + 0.7 + i * R * 1.35,
        x = e.x + Math.sin(a) * d,
        z = e.z + Math.cos(a) * d;
      if (S.map.blocked(x, z)) break;
      S.zone({ shape: 'circle', x, z, r: R, dur: 0.5 + i * 0.13, dmg: e.dmg, src: e, mute: 1, onFire: () => S.emit('spike', { x, z, r: R }) });
    }
  },
  // Wriggles in and bites down. It holds on and drinks until you dash, or it is killed.
  hagfish(S, e, dt, rdt) {
    e.st += dt;
    e.cd -= dt;
    const p = S.p;
    if (e.state === 'grip') {
      const q = e.grip;
      if (!q || q.dead || q.mist > 0) {
        e.grip = undefined;
        set(e, 'idle');
        e.cd = 1;
        return;
      }
      if (q.dash) return shakeOff(S, q);
      e.la! += angDiff(q.rot + (e.seed > 0.5 ? 2.2 : -2.2), e.la!) * (1 - Math.exp(-6 * rdt));
      e.x = q.x + Math.sin(e.la!) * 0.75;
      e.z = q.z + Math.cos(e.la!) * 0.75;
      e.rot = e.la! + Math.PI;
      e.pose[0] = 1;
      if ((e.tr -= rdt) <= 0) {
        e.tr = 0.5;
        S.as(q, () => S.hurt(e.dmg * 0.5, e, { dot: 1 }));
        e.hp = Math.min(e.maxHp, e.hp + e.maxHp * 0.06);
      }
      if (e.st > 3.5) shakeOff(S, q);
      return;
    }
    if (e.state === 'wind') {
      if (e.st < 0.3) e.la = S.lead(e, 14, 0.7);
      face(e, e.la!, 14, dt);
      e.pose[0] = Math.min(1, e.st / 0.3);
      if (e.st > 0.42) set(e, 'lunge');
    } else if (e.state === 'lunge') {
      const v = 14 * Math.max(0.4, e.mul) * dt;
      e.x += Math.sin(e.la!) * v;
      e.z += Math.cos(e.la!) * v;
      e.rot = e.la!;
      e.pose[0] = 1;
      for (const q of S.team)
        if (!q.dead && !q.dash && q.inv <= 0 && dist(q, e) < e.r + q.r + 0.2) {
          // no more than two to a diver
          const full = S.enemies.filter(o => o.grip === q && !o.dead).length > 1;
          S.as(q, () => S.hurt(e.dmg, e));
          if (full) {
            set(e, 'idle');
            e.cd = 1.4;
          } else {
            e.grip = q;
            e.la = S.dirTo(q, e);
            e.tr = 0.5;
            set(e, 'grip');
            S.emit('grip', { x: e.x, z: e.z });
          }
          return;
        }
      if (e.st > 0.36) {
        set(e, 'idle');
        e.cd = S.R.range(1, 1.7);
      }
    } else {
      // weaves from side to side on its way
      const x = e.x,
        z = e.z;
      go(S, e, e.def.spd * (e.cd > 0 && dist(e, p) < 5 ? 0.35 : 1), dt);
      const a = Math.atan2(e.x - x, e.z - z) + Math.PI / 2,
        k = Math.sin(S.time * 5 + e.seed * 9) * 2.6 * e.mul * dt;
      e.x += Math.sin(a) * k;
      e.z += Math.cos(a) * k;
      if (e.cd <= 0 && e.los && dist(e, p) < 4.6) set(e, 'wind');
    }
  },
  chorister(S, e, dt) {
    e.st += dt;
    e.cd -= dt;
    hover(S, e, 9, 13, dt);
    let c = 0;
    e.links = [];
    for (const f of S.enemies)
      if (f !== e && !f.dead && !f.owner && f.type !== 'chorister' && c < 3 && dist(e, f) < 8.5) {
        c++;
        f.shielded = 0.3;
        f.hp = Math.min(f.maxHp, f.hp + f.maxHp * (f.boss ? 0.004 : 0.03) * dt);
        e.links.push(f);
      }
    e.pose[0] = c ? 0.8 : 0;
  },
  shellback(S, e, dt) {
    e.st += dt;
    e.cd -= dt;
    const d = dist(e, S.p);
    if (e.state === 'wind') {
      e.pose[0] = Math.min(1, e.st / 0.75);
      if (e.st > 0.85) {
        set(e, 'rest');
        e.pose[1] = 1;
        const q = e.q!;
        S.emit('slam', { x: q.x, z: q.z, r: 3.2, foe: 1 });
        for (let i = 0; i < 12; i++)
          S.enemyShot(
            { x: q.x, z: q.z, r: 0, dmg: e.dmg, type: e.type, elite: e.elite },
            (i / 12) * TAU,
            6,
            0.45,
            'spit',
            { life: 2.6 },
          );
        for (let i = 1; i <= 3; i++)
          S.zone({
            shape: 'circle',
            x: q.x + Math.sin(e.rot) * i * 3,
            z: q.z + Math.cos(e.rot) * i * 3,
            r: 1.5,
            dur: 0.16 * i,
            dmg: e.dmg * 0.7,
            src: e,
          });
      }
    } else if (e.state === 'tuck') {
      face(e, e.la!, 10, dt);
      e.pose[0] = Math.min(1, e.st / 0.5);
      if (e.st > 0.75) {
        set(e, 'roll');
        e.bit = 0;
      }
    } else if (e.state === 'roll') {
      const v = 15 * Math.max(0.4, e.mul) * dt;
      e.x += Math.sin(e.la!) * v;
      e.z += Math.cos(e.la!) * v;
      e.rot = e.la!;
      e.pose[0] = 1;
      if (!e.bit && S.touch(e, 0.6)) e.bit = 1;
      const wall = S.map.blocked(e.x + Math.sin(e.la!) * 1.4, e.z + Math.cos(e.la!) * 1.4);
      if (wall || e.st > 0.8) {
        if (wall) S.emit('slam', { x: e.x, z: e.z, r: 2, foe: 1 });
        e.bit = 0;
        set(e, 'rest', wall ? -0.6 : 0); // dizzy for longer after a wall
      }
    } else if (e.state === 'rest') {
      if (e.st > 1.1) {
        set(e, 'idle');
        e.cd = 1.2;
      }
    } else {
      go(S, e, e.def.spd, dt);
      if (d > 7 && d < 13 && e.cd <= 0 && e.los) {
        // too far to hit you: tucks in and rolls
        set(e, 'tuck');
        e.la = S.lead(e, 15, 0.5);
        S.zone({ shape: 'line', x: e.x, z: e.z, rot: e.la, len: 13, w: 2.4, dur: 0.75, dmg: 0, src: e, mute: 1 });
      } else if (d < 4.4 && e.cd <= 0 && e.los) {
        set(e, 'wind');
        e.rot = S.dirTo(e, S.p);
        e.q = { x: e.x + Math.sin(e.rot) * 2.4, z: e.z + Math.cos(e.rot) * 2.4 };
        S.zone({ shape: 'circle', x: e.q!.x, z: e.q!.z, r: 3, dur: 0.85, dmg: e.dmg, src: e });
      }
    }
  },

  // ----- bosses -----
  crab(S, e, dt) {
    e.st += dt;
    const p = S.p,
      rage = e.hp < e.maxHp * 0.5,
      k = rage ? 1.35 : 1,
      d = dist(e, p);
    switch (e.state) {
      case 'idle': {
        const a = S.dirTo(e, p),
          s = e.seed > 0.5 ? 1 : -1;
        face(e, a, 5, dt);
        const v = e.def.spd * e.mul * dt;
        e.x += (Math.cos(a) * s * 0.8 + Math.sin(a) * (d > 6 ? 0.8 : -0.1)) * v;
        e.z += (-Math.sin(a) * s * 0.8 + Math.cos(a) * (d > 6 ? 0.8 : -0.1)) * v;
        if (!e.los) go(S, e, e.def.spd * 1.5, dt);
        if (e.st > 1.5 / k) {
          e.seed = S.R();
          const L = ['charge', 'leap', 'spray', 'quake'].filter(x => x !== e.last);
          const n = e.los ? S.R.pick(L) : 'leap';
          e.last = n;
          set(e, n);
          e.n = 0;
          if (n === 'charge') {
            e.la = a;
            S.zone({ shape: 'line', x: e.x, z: e.z, rot: a, len: 18, w: 3.6, dur: 0.85 / k, dmg: 0, src: e, mute: 1 });
            S.emit('sfx', { k: 'roar' });
          }
          if (n === 'leap') {
            const q = S.map.freeNear(p.x + p.vx * 0.3, p.z + p.vz * 0.3, 0.6);
            e.q = q;
            e.o = { x: e.x, z: e.z };
            S.zone({
              shape: 'circle',
              x: q.x,
              z: q.z,
              r: 4.3,
              dur: 1.05 / k,
              dmg: e.dmg * 1.2,
              src: e,
              onFire() {
                S.emit('slam', { x: q.x, z: q.z, r: 4.3, foe: 1, big: 1 });
                const c = rage ? 18 : 12;
                for (let i = 0; i < c; i++) S.enemyShot(e, (i / c) * TAU, 6.5, 0.55, 'spit');
              },
            });
          }
        }
        break;
      }
      case 'charge':
        if (e.st < 0.85 / k) {
          e.rot = e.la!;
          e.pose[0] = 1;
        } else {
          const v = 23 * dt,
            bx = e.x,
            bz = e.z;
          e.x += Math.sin(e.la!) * v;
          e.z += Math.cos(e.la!) * v;
          if (!e.bit && S.touch(e, 0.9, 1.3)) e.bit = 1;
          const c = { x: e.x, z: e.z };
          const wall =
            S.map.collide(c, 0.95) && S.map.blocked(e.x + Math.sin(e.la!) * 1.4, e.z + Math.cos(e.la!) * 1.4);
          if (wall || e.st > 0.85 / k + 0.8) {
            e.bit = 0;
            if (wall) {
              e.x = bx;
              e.z = bz;
              S.emit('slam', { x: e.x, z: e.z, r: 3, foe: 1, big: 1 });
              set(e, 'dazed');
            } else set(e, rage && !e.n++ ? 'again' : 'idle');
          }
        }
        break;
      case 'again':
        e.la = S.dirTo(e, p);
        set(e, 'charge');
        S.zone({ shape: 'line', x: e.x, z: e.z, rot: e.la!, len: 18, w: 3.6, dur: 0.62, dmg: 0, src: e, mute: 1 });
        break;
      case 'dazed':
        e.pose[1] = 0.6;
        if (e.st > 1.5) set(e, 'idle');
        break;
      case 'leap': {
        const T = 1.05 / k,
          u = clamp(e.st / T, 0, 1);
        e.x = e.o!.x + (e.q!.x - e.o!.x) * u;
        e.z = e.o!.z + (e.q!.z - e.o!.z) * u;
        e.y = Math.sin(u * Math.PI) * 5;
        if (u >= 1) {
          e.y = 0;
          set(e, 'idle');
        }
        break;
      }
      case 'quake':
        // both claws come down, and the floor splits outwards: twice, the second time between the first cracks
        e.pose[1] = e.st < 0.75 / k ? 1 : 0;
        if (!e.n) {
          e.n = 1;
          const c = rage ? 8 : 6,
            a0 = S.dirTo(e, p);
          for (let j = 0; j < (rage ? 3 : 2); j++)
            for (let i = 0; i < c; i++)
              S.zone({
                shape: 'line',
                x: e.x,
                z: e.z,
                rot: a0 + ((i + (j % 2) / 2) / c) * TAU,
                len: 15,
                w: 1.5,
                dur: (0.95 + j * 0.65) / k,
                dmg: e.dmg * 0.9,
                src: e,
                mute: i ? 1 : 0,
                onFire: i ? undefined : () => S.emit('slam', { x: e.x, z: e.z, r: 3, foe: 1, big: 1 }),
              });
          S.emit('sfx', { k: 'roar' });
        }
        if (e.st > (rage ? 2.7 : 2) / k) set(e, 'idle');
        break;
      case 'spray':
        face(e, S.dirTo(e, p), 3, dt);
        e.pose[1] = 1;
        if (e.st > 0.35 + e.n * (0.3 / k)) {
          const c = rage ? 6 : 5;
          for (let i = 0; i < c; i++)
            S.enemyShot(e, e.rot + (i - (c - 1) / 2) * 0.26 + (e.n % 2 ? 0.13 : 0), 6.2, 0.55, 'bubble', { r: 0.42 });
          S.emit('sfx', { k: 'spit' });
          if (++e.n >= (rage ? 7 : 5)) set(e, 'idle');
        }
        break;
    }
  },
  angler(S, e, dt) {
    e.st += dt;
    const p = S.p,
      rage = e.hp < e.maxHp * 0.5,
      k = rage ? 1.3 : 1;
    switch (e.state) {
      case 'idle':
        hover(S, e, 5, 8, dt);
        if (e.st > 1.4 / k) {
          const L = ['spiral', 'lunge', 'dark', 'gulp'].filter(x => x !== e.last),
            n = S.R.pick(L);
          e.last = n;
          set(e, n);
          e.n = 0;
          if (n === 'dark') {
            S.dark = 5;
            S.emit('blackout');
            e.hidden = 1;
          }
        }
        break;
      case 'gulp': {
        // breathes in, dragging everyone in front of it towards its teeth
        if (!e.n) {
          e.n = 1;
          e.la = S.dirTo(e, p);
          S.zone({ shape: 'line', x: e.x, z: e.z, rot: e.la, len: 12, w: 5.5, dur: 2.1, dmg: 0, src: e, mute: 1 });
          S.emit('sfx', { k: 'swell' });
        }
        face(e, e.la!, 8, dt);
        e.pose[0] = 1;
        const X = Math.sin(e.la!),
          Z = Math.cos(e.la!);
        if (e.st > 0.4 && e.st < 2.1)
          for (const q of S.team) {
            const f = (q.x - e.x) * X + (q.z - e.z) * Z,
              s = (q.x - e.x) * Z - (q.z - e.z) * X;
            if (q.dead || q.dash || f < 1.6 || f > 12 || Math.abs(s) > 2.75) continue;
            const v = (rage ? 5.2 : 4.4) * dt;
            q.x -= X * v;
            q.z -= Z * v;
            S.map.collide(q, q.r);
          }
        if (e.st > 1.6 && e.n < 2) {
          e.n = 2;
          S.zone({
            shape: 'circle',
            x: e.x + X * 2.4,
            z: e.z + Z * 2.4,
            r: 2.7,
            dur: 0.55,
            dmg: e.dmg * 1.5,
            src: e,
            onFire() {
              S.emit('slam', { x: e.x + X * 2.4, z: e.z + Z * 2.4, r: 2.7, foe: 1 });
            },
          });
        }
        if (e.st > 2.5) set(e, 'idle');
        break;
      }
      case 'spiral':
        face(e, S.dirTo(e, p), 2, dt);
        e.pose[1] = 1;
        if (e.st > 0.5 && e.st - 0.5 > e.n * 0.1) {
          e.n++;
          const a = e.n * 0.37,
            arms = rage ? 4 : 3;
          for (let i = 0; i < arms; i++)
            S.enemyShot(e, a + (i / arms) * TAU, 6, 0.5, 'lure', { curve: rage ? 0.25 : 0, life: 4 });
          if (e.n % 5 === 0) S.emit('sfx', { k: 'chime' });
        }
        if (e.st > 3.6) set(e, 'idle');
        break;
      case 'lunge':
        if (e.sub === undefined) {
          e.sub = 0;
          e.la = S.dirTo(e, p);
          e.rot = e.la!;
          e.bit = 0;
          S.zone({ shape: 'line', x: e.x, z: e.z, rot: e.la!, len: 12, w: 3, dur: 0.6 / k, dmg: 0, src: e, mute: 1 });
          e.t0 = e.st;
        }
        {
          const u = e.st - e.t0;
          if (u < 0.6 / k) {
            e.pose[0] = 1;
          } else if (u < 0.6 / k + 0.42) {
            const v = 26 * dt;
            e.x += Math.sin(e.la!) * v;
            e.z += Math.cos(e.la!) * v;
            if (!e.bit && S.touch(e, 0.8, 1.2)) e.bit = 1;
          } else if (u > 0.6 / k + 0.6) {
            e.sub = undefined;
            if (++e.n >= (rage ? 4 : 3)) set(e, 'idle');
          }
        }
        break;
      case 'dark':
        if (e.st > 0.5 && !e.n) {
          e.n = 1;
          for (let i = 0; i < (rage ? 5 : 3); i++) {
            const s = S.spawnPoint(p, 7, 11);
            if (s) S.spawn('dart', s.x, s.z, { reward: 0.05 });
          }
        }
        if (e.st > 2.4 && e.n < 2) {
          e.n = 2;
          const s = S.spawnPoint(p, 6, 9);
          if (s) {
            e.x = s.x;
            e.z = s.z;
          }
          e.hidden = 0;
          e.rot = S.dirTo(e, p);
          set(e, 'lunge');
          e.n = rage ? 1 : 1;
          e.sub = undefined;
        }
        break;
    }
  },
  coil(S, e, dt, rdt) {
    e.st += dt;
    const p = S.p,
      rage = e.hp < e.maxHp * 0.5,
      d = dist(e, p);
    const turn = (e.state === 'rush' ? 1.1 : 2.1) * dt;
    if (e.st0 === undefined) {
      e.st0 = 1;
      set(e, 'chase');
    }
    let want = S.dirTo(e, p);
    if (!e.los && !e.under) {
      S.map.flowDir(S.playerFlow, e.x, e.z, D);
      want = Math.atan2(D.x, D.z);
    }
    let sp = e.def.spd * (rage ? 1.15 : 1) * Math.max(0.45, e.hold || 1);
    if (e.state === 'chase') {
      want += Math.sin(e.st * 2.2) * 0.55;
      if (e.st > 4.2) {
        e.n = 0;
        const n = S.R.pick(['dive', 'rush', 'spit', 'circle'].filter(x => x !== e.last));
        e.last = n;
        set(e, n);
        if (n === 'rush') S.emit('sfx', { k: 'roar' });
        if (n === 'circle') e.o = { x: p.x, z: p.z };
      }
    } else if (e.state === 'rush') {
      sp *= 1.75;
      e.pose[0] = 1;
      if ((e.tr = (e.tr || 0) - dt) <= 0) {
        e.tr = 0.14;
        S.zone({
          shape: 'circle',
          x: e.x,
          z: e.z,
          r: 1.1,
          dur: 0.35,
          linger: rage ? 3.2 : 2.2,
          dmg: e.dmg * 0.4,
          col: 'volt',
          src: e,
          mute: 1,
        });
      }
      if (e.st > 2.6) set(e, 'chase');
    } else if (e.state === 'circle') {
      // winds around where you stood, tighter and tighter, while its body fires inwards
      const o = e.o!,
        a = Math.atan2(e.x - o.x, e.z - o.z) + 0.75,
        R = Math.max(3.4, 6.5 - e.st * 0.6);
      want = Math.atan2(o.x + Math.sin(a) * R - e.x, o.z + Math.cos(a) * R - e.z);
      sp *= 1.45;
      e.rot += clamp(angDiff(want, e.rot), -4 * dt, 4 * dt);
      if (e.st > 1 + e.n * (rage ? 0.4 : 0.6)) {
        const s = e.segs![(e.n * 4 + 1) % e.segs!.length]!;
        e.n++;
        if (!s.hidden) for (const k of [-0.16, 0.16]) S.enemyShot(s, S.dirTo(s, o) + k, 5.6, 0.7, 'volt', { life: 2.4 });
      }
      if (e.st > 5.5) set(e, 'chase');
    } else if (e.state === 'spit') {
      sp *= 0.7;
      if (e.st > 0.4 + e.n * 0.55) {
        e.n++;
        for (let i = -3; i <= 3; i++) S.enemyShot(e, S.dirTo(e, p) + i * 0.2, 7.4, 0.5, 'volt');
        S.emit('sfx', { k: 'spit' });
        if (e.n >= (rage ? 4 : 3)) set(e, 'chase');
      }
    } else if (e.state === 'dive') {
      if (!e.under) {
        e.under = 1;
        S.emit('burst', { x: e.x, z: e.z });
      }
      sp *= 1.2;
      if (e.st > 1.4 && !e.n) {
        e.n = 1;
        const q = { x: p.x + p.vx * 0.35, z: p.z + p.vz * 0.35 };
        const f = S.map.freeNear(q.x, q.z, 0.3);
        S.zone({
          shape: 'circle',
          x: f.x,
          z: f.z,
          r: 3.2,
          dur: 0.8,
          dmg: e.dmg * 1.3,
          src: e,
          onFire() {
            e.x = f.x;
            e.z = f.z;
            e.under = 0;
            e.trail!.length = 0;
            e.rot = S.dirTo(e, p) + 2;
            set(e, 'chase');
            S.emit('slam', { x: f.x, z: f.z, r: 3.2, foe: 1, big: 1 });
            for (const s of e.segs!) {
              s.x = f.x;
              s.z = f.z;
            }
            for (let i = 0; i < 10; i++) S.enemyShot(e, (i / 10) * TAU, 6, 0.5, 'volt');
          },
        });
      }
      if (e.st > 4) {
        e.under = 0;
        set(e, 'chase');
      }
    }
    e.hidden = e.under ? 1 : 0;
    e.rot += clamp(angDiff(want, e.rot), -turn * 1.5, turn * 1.5);
    const nx = e.x + Math.sin(e.rot) * sp * dt,
      nz = e.z + Math.cos(e.rot) * sp * dt;
    if (!S.map.blocked(nx, nz) || e.under) {
      e.x = nx;
      e.z = nz;
    } else {
      const o = { x: nx, z: nz };
      S.map.collide(o, 0.9);
      // deep in rock that can push it further in, and from there on out of the map
      const q = !S.map.blocked(o.x, o.z) ? o : S.map.blocked(e.x, e.z) ? S.map.freeNear(e.x, e.z, 0.3) : e;
      e.x = q.x;
      e.z = q.z;
      e.rot += dt * 4;
    }
    e.bitT = (e.bitT || 0) - dt;
    if (!e.under && e.bitT <= 0) {
      if (d < e.r + 0.7) {
        e.bitT = 0.8;
        S.hurt(e.dmg, e);
      } else
        for (const s of e.segs!)
          if (!s.hidden && dist(s, p) < s.r + 0.35) {
            e.bitT = 0.9;
            S.hurt(s.dmg, e);
            break;
          }
    }
    const T = e.trail!;
    if (!T.length || Math.hypot(T[0].x - e.x, T[0].z - e.z) > 0.3) {
      T.unshift({ x: e.x, z: e.z, h: e.under });
      if (T.length > 100) T.pop();
    }
    let px = e;
    for (const s of e.segs!) {
      const q = T[Math.min(T.length - 1, Math.round(((s.i + 1) * 1.35) / 0.33))];
      if (q) {
        const k = 1 - Math.exp(-20 * rdt);
        s.x += (q.x - s.x) * k;
        s.z += (q.z - s.z) * k;
        s.hidden = q.h ? 1 : 0;
        s.rot = Math.atan2(px.x - s.x, px.z - s.z);
      }
      px = s;
      s.walk = e.walk - s.i * 0.6;
    }
  },
  // A great bell on a broken chain. Every toll is a wall of sound with one way through.
  bell(S, e, dt) {
    e.st += dt;
    const p = S.p,
      rage = e.hp < e.maxHp * 0.5,
      k = rage ? 1.25 : 1;
    switch (e.state) {
      case 'idle':
        hover(S, e, 5, 8, dt);
        if (e.st > 1.4 / k) {
          const n = S.R.pick(['toll', 'chains', 'swing', 'dirge'].filter(x => x !== e.last));
          e.last = n;
          set(e, n);
          e.n = 0;
          e.t0 = S.dirTo(e, p) + S.R.range(-0.5, 0.5);
        }
        break;
      case 'toll':
        if (e.st > 0.5 + (e.n * 1.05) / k) {
          const c = 34;
          for (let i = 0; i < c; i++) {
            const a = (i / c) * TAU;
            if (Math.abs(angDiff(a, e.t0)) > 0.4) S.enemyShot(e, a, 5.2, 0.6, 'lure', { life: 3.6 });
          }
          // the way through moves, but never further than you can run
          e.t0 += S.R.range(0.5, 0.95) * (S.R() < 0.5 ? 1 : -1);
          e.pose[0] = e.n % 2 ? -1 : 1;
          S.emit('sfx', { k: 'toll', x: e.x, z: e.z });
          if (++e.n >= (rage ? 5 : 3)) set(e, 'rest');
        }
        break;
      case 'chains':
        // drops its chains across you, one after another
        if (e.st > 0.2 + (e.n * 0.32) / k) {
          const a = e.t0 + e.n * 1.1,
            x = p.x + p.vx * 0.3,
            z = p.z + p.vz * 0.3;
          S.zone({
            shape: 'line',
            x: x - Math.sin(a) * 9,
            z: z - Math.cos(a) * 9,
            rot: a,
            len: 18,
            w: 1.3,
            dur: 0.9,
            dmg: e.dmg * 0.9,
            src: e,
          });
          if (++e.n >= (rage ? 8 : 5)) set(e, 'rest');
        }
        break;
      case 'swing': {
        // swings low across the floor
        const T = 0.7 / k,
          u = e.st - e.t0;
        if (!e.sub) {
          e.sub = 1;
          e.t0 = e.st;
          e.bit = 0;
          e.la = S.dirTo(e, p);
          S.zone({ shape: 'line', x: e.x, z: e.z, rot: e.la, len: 14, w: 3.8, dur: T, dmg: 0, src: e, mute: 1 });
        } else if (u < T) e.pose[0] = -Math.min(1, u / 0.3);
        else if (u < T + 0.6) {
          const v = 20 * dt;
          e.x += Math.sin(e.la!) * v;
          e.z += Math.cos(e.la!) * v;
          e.rot = e.la!;
          e.pose[0] = 1;
          if (!e.bit && S.touch(e, 0.8, 1.2)) e.bit = 1;
        } else if (u > T + 0.75) {
          e.sub = 0;
          S.emit('sfx', { k: 'toll', x: e.x, z: e.z });
          for (let i = 0; i < 12; i++) S.enemyShot(e, (i / 12) * TAU, 6, 0.5, 'lure', { life: 2 });
          if (++e.n >= (rage ? 3 : 2)) set(e, 'rest');
        }
        break;
      }
      case 'dirge':
        // calls the drowned
        e.pose[1] = 1;
        if (e.st > 0.8 && !e.n) {
          e.n = 1;
          S.emit('sfx', { k: 'toll', x: e.x, z: e.z });
          for (const t of (rage ? ['chorister', 'jelly', 'dart', 'dart'] : ['jelly', 'dart', 'dart']) as EnemyId[]) {
            const s = S.spawnPoint(p, 6, 11);
            if (s) S.spawn(t, s.x, s.z, { reward: 0.05 });
          }
        }
        if (e.st > 1.5) set(e, 'idle');
        break;
      case 'rest':
        if (e.st > 0.9) set(e, 'idle');
        break;
    }
  },
  // A duelist. It punches faster than you can see, so watch its shoulders, and stop hitting it when its guard goes up.
  mantis(S, e, dt) {
    e.st += dt;
    const p = S.p,
      rage = e.hp < e.maxHp * 0.5,
      k = rage ? 1.25 : 1,
      d = dist(e, p),
      push = (v: number) => {
        e.x += Math.sin(e.la!) * v * dt;
        e.z += Math.cos(e.la!) * v * dt;
      };
    switch (e.state) {
      case 'idle':
        hover(S, e, 3.2, 5.5, dt);
        if (e.st > 0.95 / k) {
          const n = d > 9 ? 'step' : S.R.pick(['flurry', 'blow', 'step', 'guard'].filter(x => x !== e.last));
          e.last = n;
          set(e, n);
          e.n = 0;
          e.sub = 0;
        }
        break;
      case 'flurry': {
        // jab after jab, each one a step closer
        const T = 0.46 / k;
        if (!e.sub) {
          e.sub = 1;
          e.t0 = e.st;
          e.la = S.lead(e, 20, 0.5);
          e.rot = e.la;
          S.zone({ shape: 'line', x: e.x, z: e.z, rot: e.la, len: 6.5, w: 2.4, dur: T, dmg: e.dmg * 0.8, src: e });
        }
        const u = e.st - e.t0;
        e.pose[e.n % 2] = u < T ? -0.6 : 1;
        if (u >= T) push(16);
        if (u > T + 0.14) {
          e.sub = 0;
          if (++e.n >= (rage ? 5 : 3)) set(e, 'rest');
        }
        break;
      }
      case 'blow': {
        // the one you must not be in front of
        const T = 1.15 / k;
        if (!e.n) {
          e.n = 1;
          e.la = S.dirTo(e, p);
          S.emit('sfx', { k: 'roar' });
          const la = e.la;
          S.zone({
            shape: 'line',
            x: e.x,
            z: e.z,
            rot: la,
            len: 17,
            w: 3,
            dur: T,
            dmg: e.dmg * 1.7,
            src: e,
            onFire() {
              S.emit('slam', { x: e.x + Math.sin(la) * 2.5, z: e.z + Math.cos(la) * 2.5, r: 3.4, foe: 1, big: 1 });
              // the water itself cracks, and flies out to both sides
              for (let i = 1; i < (rage ? 8 : 6); i++)
                for (const s of [-1, 1])
                  S.enemyShot(
                    { x: e.x + Math.sin(la) * i * 2.2, z: e.z + Math.cos(la) * i * 2.2, r: 0, dmg: e.dmg, type: e.type, elite: e.elite },
                    la + s * 1.57,
                    6.5,
                    0.5,
                    'spit',
                    { life: 2 },
                  );
            },
          });
        }
        face(e, e.la!, 14, dt);
        e.pose[0] = e.pose[1] = e.st < T ? -1 : 1;
        if (e.st > T + 0.25) set(e, 'rest', -0.3);
        break;
      }
      case 'step': {
        // past you and behind you
        if (!e.n) {
          e.n = 1;
          const a = S.dirTo(e, p),
            q = S.map.freeNear(p.x + Math.sin(a) * 3.2, p.z + Math.cos(a) * 3.2, 0.8);
          e.o = { x: e.x, z: e.z };
          e.q = q;
          S.zone({ shape: 'circle', x: q.x, z: q.z, r: 1.8, dur: 0.6, dmg: 0, src: e, mute: 1 });
        }
        const u = clamp((e.st - 0.35) / 0.25, 0, 1);
        e.x = e.o!.x + (e.q!.x - e.o!.x) * u;
        e.z = e.o!.z + (e.q!.z - e.o!.z) * u;
        if (u >= 1) {
          e.rot = S.dirTo(e, p);
          set(e, 'flurry');
          e.n = rage ? 2 : 1;
          e.sub = 0;
        }
        break;
      }
      case 'guard':
        // half damage while it holds, and hitting it anyway brings it down on you
        if (!e.n) {
          e.n = 1;
          e.guard = e.hp;
        }
        face(e, S.dirTo(e, p), 6, dt);
        e.shielded = 0.15;
        e.pose[2] = 1;
        if (e.st > 0.5 && e.guard! - e.hp > e.maxHp * 0.035) {
          S.emit('clank', { x: e.x, z: e.z });
          set(e, 'step');
          e.n = 0;
        } else if (e.st > 1.7) set(e, 'idle');
        break;
      case 'rest':
        if (e.st > 0.9) set(e, 'idle');
        break;
    }
  },
  bathyarch(S, e, dt) {
    e.st += dt;
    const p = S.p,
      f = e.hp / e.maxHp,
      ph = f > 0.66 ? 1 : f > 0.33 ? 2 : 3;
    if (ph !== e.phase) {
      e.phase = ph;
      S.emit('phase', { x: e.x, z: e.z, n: ph });
      for (let i = 0; i < 20; i++) S.enemyShot(e, (i / 20) * TAU, 5, 0.5, 'lure');
      set(e, 'idle');
      if (ph === 3) S.dark = 999;
      const kinds: EnemyId[] = ph === 2 ? ['spitter', 'dart', 'dart'] : ['jelly', 'diver', 'puffer', 'puffer'];
      for (const t of kinds) {
        const s = S.spawnPoint(p, 8, 14);
        if (s) S.spawn(t, s.x, s.z, { reward: 0.05 });
      }
    }
    const h = e.home!,
      a = S.dirTo(e, p);
    face(e, a, 2.5, dt);
    const gx = h.x + (p.x - h.x) * 0.3,
      gz = h.z + (p.z - h.z) * 0.3;
    e.x += (gx - e.x) * dt * 0.5 * e.hold;
    e.z += (gz - e.z) * dt * 0.5 * e.hold;
    const k = 1 + (ph - 1) * 0.22;
    const arms = (e.arms ||= []);
    for (const r of arms) r.t += dt;
    arms.splice(0, arms.length, ...arms.filter(r => r.t < r.dl + 0.55));
    switch (e.state) {
      case 'idle':
        if (e.st > 1.5 / k) {
          const L = ['slam', 'ring', 'beam', 'ink'].filter(x => x !== e.last && !(ph === 1 && x === 'beam'));
          const n = S.R.pick(L);
          e.last = n;
          set(e, n);
          e.n = 0;
        }
        break;
      case 'slam':
        if (e.st > e.n * (0.62 / k)) {
          const c = ph === 1 ? [0] : ph === 2 ? [-0.42, 0.42] : [-0.55, 0, 0.55];
          for (const o of c) slamArm(S, e, a + o, 0.95 / Math.sqrt(k), 17);
          if (++e.n >= 4) set(e, 'rest');
        }
        break;
      case 'ring':
        e.pose[1] = 1;
        if (e.st > 0.4 + (e.n * 0.6) / k) {
          const c = 14 + ph * 3;
          for (let i = 0; i < c; i++)
            S.enemyShot(e, (i / c) * TAU + e.n * 0.13, 5.6, 0.5, 'lure', {
              curve: ph > 1 ? (e.n % 2 ? 0.3 : -0.3) : 0,
              life: 4.5,
            });
          S.emit('sfx', { k: 'chime' });
          if (++e.n >= 3 + ph) set(e, 'rest');
        }
        break;
      case 'beam':
        if (!e.n) {
          e.n = 1;
          const s = S.R() < 0.5 ? 1 : -1,
            arms = ph === 3 ? 3 : 2;
          for (let i = 0; i < arms; i++)
            S.zone({
              shape: 'line',
              x: e.x,
              z: e.z,
              rot: a + 1.2 * s + (i / arms) * TAU,
              len: 22,
              w: 1.5,
              dur: 1.1,
              linger: 3.8,
              every: 0.55,
              dmg: e.dmg * 0.8,
              col: 'beam',
              spin: -s * 0.55,
              src: e,
              follow: e,
            });
          S.emit('sfx', { k: 'beam' });
        }
        e.pose[1] = 1;
        if (e.st > 5) set(e, 'idle');
        break;
      case 'ink':
        if (e.st > 0.3 + e.n * 0.45) {
          const q = S.map.freeNear(p.x + S.R.range(-4, 4), p.z + S.R.range(-4, 4), 0.2);
          S.zone({
            shape: 'circle',
            x: q.x,
            z: q.z,
            r: 2.6,
            dur: 1,
            dmg: e.dmg * 0.7,
            src: e,
            onFire() {
              S.gas.add(1, q.x, q.z, 2.8, 0.9);
            },
          });
          if (++e.n >= 4 + ph) set(e, 'rest');
        }
        break;
      case 'rest':
        if (e.st > 1.2) set(e, 'idle');
        break;
    }
  },
  // The great eye. It never moves, and can only be hurt while it looks at you: three attacks, then it shuts for a moment.
  // At two thirds and one third of its health it shuts until its brood is dead.
  gazer(S, e, dt) {
    e.st += dt;
    const p = S.p,
      f = e.hp / e.maxHp,
      ph = f > 0.66 ? 1 : f > 0.33 ? 2 : 3,
      a = S.dirTo(e, p),
      k = 1 + (ph - 1) * 0.2,
      arms = (e.arms ||= []);
    e.rot = a;
    for (const r of arms) r.t += dt;
    arms.splice(0, arms.length, ...arms.filter(r => r.t < r.dl + 0.55));
    if (!e.phase) e.phase = 1;
    if (ph > e.phase) {
      e.phase = ph;
      e.i = 0;
      S.emit('phase', { x: e.x, z: e.z, n: ph, shut: 1 });
      if (ph === 3) S.dark = 999;
      shutEye(
        S,
        e,
        ph === 2 ? ['spitter', 'dart', 'dart', 'jelly'] : ['diver', 'puffer', 'puffer', 'spitter', 'jelly'],
      );
    }
    const done = () => set(e, ++e.i >= 3 ? 'tired' : 'idle');
    switch (e.state) {
      case 'idle':
        if (e.st > 1.1 / k) {
          const n = S.R.pick(['gaze', 'tears', 'slam', 'roots'].filter(x => x !== e.last));
          e.last = n;
          set(e, n);
          e.n = 0;
        }
        break;
      case 'gaze':
        // one beam that sweeps across you, then two that close in and leave a gap down the middle
        if (!e.n) {
          e.n = 1;
          const s = S.R() < 0.5 ? 1 : -1;
          for (const [o, spin] of ph === 1
            ? [[0.75 * s, -0.42 * s]]
            : [
                [0.95, -0.26],
                [-0.95, 0.26],
              ])
            S.zone({
              shape: 'line',
              x: e.x,
              z: e.z,
              rot: a + o,
              len: 44,
              w: 1.6,
              dur: 1.1,
              linger: 2.8,
              every: 0.55,
              dmg: e.dmg * 0.8,
              col: 'beam',
              spin,
              src: e,
              follow: e,
            });
          S.emit('sfx', { k: 'beam' });
        }
        // the gap is no place to stand still
        if (ph === 3 && e.n === 1 && e.st > 2.4) {
          e.n = 2;
          slamArm(S, e, a, 0.95, 20);
        }
        if (e.st > 4.1) done();
        break;
      case 'tears':
        if (e.st > 0.4 + (e.n * 0.6) / k) {
          const c = 11 + ph * 2;
          for (let i = 0; i < c; i++)
            S.enemyShot(e, a + ((i + (e.n % 2) / 2) / (c - 1) - 0.5) * 2.3, 6, 0.5, 'lure', {
              curve: ph > 1 ? (e.n % 2 ? 0.12 : -0.12) : 0,
            });
          S.emit('sfx', { k: 'chime' });
          if (++e.n >= 3 + ph) done();
        }
        break;
      case 'slam':
        if (e.st > e.n * (0.75 / k)) {
          for (const o of ph === 1 ? [0] : ph === 2 ? [-0.3, 0.3] : [-0.45, 0, 0.45])
            slamArm(S, e, a + o, 0.95 / Math.sqrt(k), 20);
          if (++e.n >= 3) done();
        }
        break;
      case 'roots':
        if (e.st > 0.2 + (e.n * 0.5) / k) {
          eruptArm(S, e, p.x + p.vx * 0.35, p.z + p.vz * 0.35, 0.9);
          if (ph > 1) eruptArm(S, e, p.x + S.R.range(-5, 5), p.z + S.R.range(-5, 5), 0.9);
          if (++e.n >= 4 + ph) done();
        }
        break;
      case 'tired':
        // the best moment to hit it
        if (e.st > 1.6) {
          e.i = 0;
          shutEye(S, e, []);
        }
        break;
      case 'shut': {
        if (e.st > 0.8 + e.n * 1.1) {
          e.n++;
          eruptArm(S, e, p.x + p.vx * 0.35, p.z + p.vz * 0.35, 1);
        }
        const brood = e.links!.some(s => !s.dead);
        if (e.st > (brood ? 14 : 3)) {
          e.shut = 0;
          e.links = [];
          set(e, 'idle');
          S.emit('sfx', { k: 'roar' });
        }
        break;
      }
    }
  },
};
