// Attack and four skills for Riveter, Anchor, Plume and Marlin. Skill numbers are fixed; data.js says which key each one sits on.
import type { ClassId, Enemy, Flag, HitOpts, Input, Player, Pt, Vec3, Wreck } from './types';
import type { Sim } from './sim';
import { G as GRID } from './gas';
import { H } from './map';
import { angDiff, TAU } from './sim';
import { DIVERS, type SkillSet } from './divers';
import { reach, segDist, stud } from './kits';
const fwd = (p: Pt, a: number, d: number) => ({ x: p.x + Math.sin(a) * d, z: p.z + Math.cos(a) * d });
const cone = (S: Sim, p: Player, r: number, arc: number, a = p.aim) =>
  S.enemies.filter(
    e =>
      !e.dead &&
      !e.hidden &&
      e.spawnT <= 0 &&
      Math.hypot(e.x - p.x, e.z - p.z) < r + e.r &&
      (Math.hypot(e.x - p.x, e.z - p.z) < e.r + 0.8 ||
        Math.abs(angDiff(Math.atan2(e.x - p.x, e.z - p.z), a)) <
          arc / 2 + Math.atan2(e.r, Math.hypot(e.x - p.x, e.z - p.z))),
  );
const uniq = (L: Enemy[]) => {
  const s = new Set<Enemy>();
  return L.filter(e => {
    const r = e.owner || e;
    if (s.has(r)) return false;
    s.add(r);
    return true;
  });
};
const clampThrow = (S: Sim, p: Player, I: Input, max: number) => {
  let d = Math.min(max, Math.hypot(I.ax - p.x, I.az - p.z)),
    a = p.aim,
    c = fwd(p, a, d);
  while (d > 0.5 && S.map.blocked(c.x, c.z)) {
    d -= 0.4;
    c = fwd(p, a, d);
  }
  return c;
};

// ----- Marlin: everything a straight line touches, once each -----
function cutLine(
  S: Sim,
  a: Pt,
  b: Pt,
  w: number,
  dmg: (r: Enemy) => number,
  { mark, ...o }: HitOpts & { mark?: Flag } = {},
) {
  const seen = new Set<Enemy>(),
    out: Enemy[] = [];
  for (const e of [...S.enemies]) {
    const r = e.owner || e;
    if (e.dead || e.hidden || e.spawnT > 0 || seen.has(r)) continue;
    if (segDist(a, b, e.x, e.z) < e.r + w) {
      seen.add(r);
      out.push(r);
      if (mark) {
        r.cutT = S.time + 2.5;
        r.cutBy = S.p;
      }
      S.hit(e, dmg(r), {
        proc: 1,
        dir: Math.atan2(b.x - a.x, b.z - a.z),
        kind: 'cut',
        ...o,
      });
    }
  }
  return out;
}

// An opened enemy takes a much harder hit from the next strike, and that strike takes a second off every cooldown (once per strike).
const OPEN = 2.2;
/** Shared by every hit of one strike, so it is only rewarded once. */
type Strike = { spent: number };
function spend(S: Sim, p: Player, e: Enemy, n: Strike) {
  const r = e.owner || e;
  if (!S.wounds(r) || S.yours(r)) return false;
  r.wd = 0;
  S.emit('spend', { x: r.x, z: r.z, r: r.r });
  if (!n.spent++) {
    for (let i = 1; i < 5; i++) p.cd[i] = Math.max(0, p.cd[i] - 1);
    if (p.linkT > 0) p.linkCd -= 1;
    S.heal(p.maxHp * 0.01 + 1, true);
  }
  return true;
}
const strike = (S: Sim, p: Player, e: Enemy, dmg: number, n: Strike, o: HitOpts) => {
  const x = spend(S, p, e, n);
  return S.hit(e, dmg + (x ? p.s.dmg * OPEN : 0), { kind: 'cut', ...o });
};

// Anchor's anchor starts back to its owner.
function recall(S: Sim, p: Player) {
  const w = p.weapon;
  if (!w) return;
  w.state = 'back';
  w.hits = new Set<Enemy>();
  S.emit('recall', { x: w.x, z: w.z });
}

export const SKILLS: Record<ClassId, SkillSet> = {
  ...DIVERS,
  marlin: {
    dash: 2,
    update(S, p, I, dt) {
      const s = p.s;
      if (p.swingT > 0) p.swingT -= dt * s.as;
      if ((p.comboT = (p.comboT || 0) - dt) < 0) p.combo = 0;
      // A Skewer that hit something can be thrown again for a moment; let it lapse and the cooldown catches up.
      if (p.linkT > 0) {
        p.linkCd -= dt;
        if ((p.linkT -= dt) <= 0) {
          p.linkT = 0;
          p.links = 0;
          if (p.linkCd > 0) {
            p.ch[2] = 0;
            p.cd[2] = p.linkCd;
          }
        }
      }
      if (p.parry > 0) {
        p.parry -= dt;
        for (const b of S.shots)
          if (b.team === 'e' && Math.hypot(b.x - p.x, b.z - p.z) < 2.6 + b.r) {
            const t = b.src && !b.src.dead && b.src.hp ? (b.src as Enemy) : S.closest(p.x, p.z, 16);
            b.team = 'p';
            b.own = p;
            b.a = t ? S.dirTo(b, t) : p.aim;
            b.spd = Math.max(16, b.spd * 1.8);
            b.vx = Math.sin(b.a) * b.spd;
            b.vz = Math.cos(b.a) * b.spd;
            b.rot = b.a;
            b.dmg = s.dmg * 2;
            b.proc = 0.6;
            b.homing = t ? 7 : 0;
            b.target = t;
            b.curve = 0;
            b.accel = 0;
            b.age = 0;
            b.life = 2.2;
            b.r = 0.4;
            b.kind = 'deflect';
            b.hits = null;
            b.onWall = null;
            b.src = null;
            S.emit('deflect', { x: b.x, z: b.z });
          }
      }
      if (I.fire && p.swingT <= 0 && !p.evis) {
        // cuts keep coming during Skewer and Riptide
        const c = p.combo,
          end = c === 2;
        p.combo = (c + 1) % 3;
        p.comboT = 1.1;
        p.swingDir = c === 1 ? -1 : 1;
        p.swingT = end ? 0.34 : 0.25;
        const n = { spent: 0 };
        const L = uniq(cone(S, p, end ? 3.3 : 2.8, end ? 2.7 : 2.1));
        for (const e of L) {
          strike(S, p, e, s.dmg * (end ? 1.9 : 1), n, { proc: end ? 1 : 0.7, dir: S.dirTo(p, e), kb: end ? 6 : 3 });
          if (end) S.wound(e);
        }
        S.emit('cut', { x: p.x, z: p.z, a: p.aim, dir: p.swingDir, n: L.length, end });
        if (end)
          S.shoot({
            x: p.x + Math.sin(p.aim) * 1.4,
            z: p.z + Math.cos(p.aim) * 1.4,
            a: p.aim,
            spd: 19,
            dmg: s.dmg * 0.8,
            r: 0.8,
            life: 0.4,
            kind: 'wave',
            proc: 0.5,
            pierce: 3,
            wound: 1,
            ghost: 1,
          });
      }
    },
    cast: {
      1(S, p) {
        if (p.evis) return 'wait';
        p.parry = 0.42;
        S.emit('riptide', { x: p.x, z: p.z });
        const n = { spent: 0 },
          spin = () => {
            if (p.dead) return;
            for (const e of uniq(
              S.enemies.filter(
                e => !e.dead && !e.hidden && e.spawnT <= 0 && Math.hypot(e.x - p.x, e.z - p.z) < 3.4 + e.r,
              ),
            ))
              strike(S, p, e, p.s.dmg * 1.7, n, { proc: 0.8, dir: S.dirTo(p, e), kb: 4 });
            S.gas.burst(p.x, p.z, 4, 9);
          };
        spin();
        S.after(0.2, spin);
      },
      2(S, p, I) {
        const X = Math.sin(p.aim),
          Z = Math.cos(p.aim),
          want = Math.max(4.5, Math.min(8.5, Math.hypot(I.ax - p.x, I.az - p.z))),
          ok = (d: number) => {
            const x = p.x + X * d,
              z = p.z + Z * d,
              k = S.map.idx(x, z);
            return !S.map.solid[k] && S.map.sdf[k] < -0.35;
          };
        let d = 0;
        for (let q = want; q <= want + 5; q += 0.3)
          if (ok(q)) {
            d = q;
            break;
          }
        if (!d)
          for (let q = want; q > 1; q -= 0.3)
            if (ok(q)) {
              d = q;
              break;
            }
        if (!d) {
          S.emit('poor');
          return false;
        }
        const a = { x: p.x, z: p.z },
          b = { x: p.x + X * d, z: p.z + Z * d },
          V = 52,
          cd = p.linkT > 0 ? p.linkCd : S.cdOf(2);
        p.inv = Math.max(p.inv, d / V + 0.05);
        p.linkT = 0;
        p.dash = {
          t: d / V,
          x: X,
          z: Z,
          s: V,
          ghost: 1,
          cut: 1,
          end() {
            p.x = b.x;
            p.z = b.z;
            p.vx = X * 5;
            p.vz = Z * 5;
            const n = { spent: 0 },
              got = p.resets || 0,
              L = cutLine(
                S,
                a,
                b,
                1.25,
                r => {
                  const o = spend(S, p, r, n);
                  return p.s.dmg * (2.4 + (o ? OPEN : 0));
                },
                { mark: 1, stun: 0.4 },
              );
            if ((p.resets || 0) === got) {
              if (S.claimGraves(a, b, 1.5)) S.skewerReset();
              else if (L.length && (p.links || 0) < 2) {
                p.links = (p.links || 0) + 1;
                p.linkT = 1.6;
                p.linkCd = cd;
                p.ch[2] = p.maxCh[2];
                p.cd[2] = 0;
                S.emit('refund', { x: p.x, z: p.z });
              } else {
                p.links = 0;
                if (cd < p.cd[2]) p.cd[2] = Math.max(0.1, cd);
              }
            }
            S.gas.push((a.x + b.x) / 2, (a.z + b.z) / 2, 2.5, X * 9, Z * 9);
            S.emit('slice', { a, b, x: b.x, z: b.z, n: L.length, big: 1 });
          },
        };
        S.emit('dash', { x: p.x, z: p.z, kind: 'skewer' });
      },
      4(S, p, I) {
        // a thrown edge that comes back to wherever you are by then
        const a = { x: p.x, z: p.z },
          b = reach(S, p, I, 9, 5);
        p.pose[1] = 1;
        const pass = (a: Pt, b: Pt, wound?: boolean) => {
          const n = { spent: 0 },
            L = cutLine(S, a, b, 1.1, r => p.s.dmg * (1.6 + (spend(S, p, r, n) ? OPEN : 0)));
          if (wound) for (const r of L) S.wound(r);
          S.emit('slice', { a, b, x: b.x, z: b.z, n: L.length, big: 1 });
        };
        pass(a, b);
        p.cross = { ...b, t: 0.5 };
        S.after(0.5, () => {
          if (!p.dead) pass(b, { x: p.x, z: p.z }, true);
        });
      },
      3(S, p, I) {
        // vanish, and cut everything near the cursor to ribbons
        const near = (q: Pt) =>
          S.enemies.filter(e => !e.dead && !e.hidden && e.spawnT <= 0 && Math.hypot(e.x - q.x, e.z - q.z) < 7.5 + e.r);
        if (!near(p).length) {
          const c = clampThrow(S, p, I, 6);
          if (!near(c).length) {
            S.emit('poor');
            return false;
          }
        }
        const home = { x: p.x, z: p.z },
          hitAll = new Set<Enemy>();
        let at = { x: p.x, z: p.z },
          k = 0,
          last: Enemy | null = null;
        p.evis = 1;
        S.emit('tide', { x: p.x, z: p.z });
        const every = 0.105 / Math.min(2, p.s.as),
          T = 1.45;
        let tk = 0;
        p.inv = Math.max(p.inv, T + 0.3);
        p.dash = {
          t: T,
          x: 0,
          z: 0,
          s: 0,
          ghost: 1,
          tick(dt) {
            p.inv = Math.max(p.inv, 0.3);
            if (last && !last.dead) {
              p.x += (last.x - p.x) * 0.1;
              p.z += (last.z - p.z) * 0.1;
            }
            if ((tk -= dt) > 0) return;
            tk = every;
            const c = { x: I.ax, z: I.az };
            let L = near(p);
            if (!L.length) L = near(home);
            if (!L.length) {
              this.t = Math.min(this.t, 0.05);
              return;
            }
            L.sort((a, b) => Math.hypot(a.x - c.x, a.z - c.z) - Math.hypot(b.x - c.x, b.z - c.z));
            const e = L[k++ % 3 === 2 && L.length > 1 ? 1 + Math.floor(S.R() * (L.length - 1)) : 0]!,
              a = S.R() * TAU,
              r = e.r + 1.6,
              A = { x: e.x + Math.sin(a) * r, z: e.z + Math.cos(a) * r },
              D = { x: e.x - Math.sin(a) * r, z: e.z - Math.cos(a) * r };
            last = e;
            const n = { spent: 0 };
            strike(S, p, e, p.s.dmg * 1.35, n, { proc: 0.5 });
            hitAll.add(e.owner || e);
            S.emit('evis', { a: A, b: D, x: e.x, z: e.z, k });
            at = D;
          },
          end() {
            p.evis = 0;
            const q =
              S.map.blocked(at.x, at.z) || S.map.sdf[S.map.idx(at.x, at.z)] > -0.35
                ? S.map.freeNear(p.x, p.z, 0.5)
                : at;
            p.x = p.fx = q.x;
            p.z = p.fz = q.z;
            p.inv = Math.max(p.inv, 0.35);
            for (const r of hitAll)
              if (!r.dead) {
                S.hit(r, p.s.dmg * 3, { proc: 1, stun: 0.5, kind: 'cut' });
                S.wound(r);
              }
            S.emit('evisend', { x: p.x, z: p.z });
          },
        };
      },
    },
  },
  riveter: {
    speed: (S, p) => (p.over > 0 ? 1.1 : 1),
    update(S, p, I, dt) {
      if (p.over > 0) {
        p.over -= dt;
        p.spin = 1;
        if (p.ch[1] < p.maxCh[1]) p.cd[1] -= dt * 3;
      }
      if (!I.fire) {
        if (!p.dash) p.spin = Math.max(0, p.spin - dt * 1.6);
        p.shot = Math.min(0, p.shot + dt * 8);
        return;
      }
      p.spin = Math.min(1, p.spin + (dt / 1.5) * p.s.as);
      p.shot += dt * (4 + 9 * p.spin) * p.s.as;
      let k = 0;
      while (p.shot >= 1 && k++ < 4) {
        p.shot--;
        const sp = 0.035 + 0.05 * p.spin,
          L = p.over > 0 ? [-1, 1] : [0];
        for (const o of L) {
          const a = p.aim + S.R.range(-sp, sp) + o * 0.045,
            m = fwd(p, p.aim, 0.85);
          m.x += Math.cos(p.aim) * 0.28;
          m.z -= Math.sin(p.aim) * 0.28;
          if (S.map.blocked(m.x, m.z)) {
            m.x = p.x;
            m.z = p.z;
          }
          S.shoot({
            x: m.x,
            z: m.z,
            a,
            spd: 27,
            dmg: p.s.dmg * 0.46,
            r: 0.22,
            life: 0.72,
            kind: 'rivet',
            proc: 0.5,
            rivet: 1,
            pierce: p.over > 0 ? 2 : 0,
            kb: 0.8,
          });
        }
        p.pose[0] = 1;
        S.emit('shot', { kind: 'rivet', x: p.x, z: p.z, a: p.aim, spin: p.spin });
      }
    },
    cast: {
      1(S, p) {
        const L: (Enemy | Wreck)[] = [
          ...S.enemies.filter(e => e.rivets > 0 && !e.dead && !e.hidden && !S.yours(e)),
          ...S.wrecks.filter(w => w.rivets > 0 && w.t > S.time),
        ];
        if (!L.length) {
          S.emit('poor');
          return false;
        }
        S.emit('detonate', { x: p.x, z: p.z });
        {
          const n = L.reduce((a, e) => a + e.rivets, 0);
          p.shield = Math.max(p.shield, Math.min(p.maxHp * 0.3, p.shield + p.maxHp * 0.015 * n));
        }
        L.forEach((e, i) => {
          const n = e.rivets;
          e.rivets = 0;
          if (e.dead !== true) {
            e.scrT = S.time + 2;
            e.scrBy = p;
          }
          S.after(0.03 * Math.min(i, 12), () =>
            S.blast(e.x, e.z, 2.1 + n * 0.06, p.s.dmg * 0.45 * n, {
              proc: Math.min(1.5, 0.3 + n * 0.08),
              col: 'fire',
              stun: n > 11 ? 0.5 : 0,
            }),
          );
          if (n > 11)
            S.after(0.03 * Math.min(i, 12) + 0.02, () => {
              S.emit('spray', { x: e.x, z: e.z });
              for (const q of S.enemies)
                if (
                  q !== e &&
                  !q.dead &&
                  !q.owner &&
                  !q.hidden &&
                  q.spawnT <= 0 &&
                  Math.hypot(q.x - e.x, q.z - e.z) < 6 + q.r
                ) {
                  stud(S, p, q, 5);
                }
            });
        });
      },
      2(S, p) {
        p.steam = 2.5;
        p.slow = 0;
        p.spin = 1;
        S.emit('steam', { x: p.x, z: p.z });
        for (const e of uniq(
          S.enemies.filter(e => !e.dead && !e.hidden && e.spawnT <= 0 && Math.hypot(e.x - p.x, e.z - p.z) < 4.8 + e.r),
        )) {
          e.chill = Math.max(e.chill, 2.5);
          S.hit(e, p.s.dmg * 1.6, { proc: 0.8, dir: S.dirTo(p, e), kb: 20, stun: 0.3 });
        }
        S.gas.burst(p.x, p.z, 5, 14);
      },
      4(S, p, I) {
        const c = reach(S, p, I, 11),
          d = Math.hypot(c.x - p.x, c.z - p.z);
        p.mag = { ...c, x0: p.x, z0: p.z, t: 0, T: 0.15 + d * 0.022 };
        p.pose[0] = 1;
        S.emit('lob', { x: p.x, z: p.z });
      },
      3(S, p) {
        p.over = 5;
        p.spin = 1;
        S.emit('overclock', { x: p.x, z: p.z });
      },
    },
  },
  anchor: {
    speed: (S, p) => (p.weapon ? 1.22 : p.swingT > 0 && !(p.heave > 0) ? 0.72 : 1),
    altFree(S, p) {
      const w = p.weapon;
      if (!w || w.state === 'back') return false;
      if (w.state === 'fly') w.early = true;
      else recall(S, p);
      return true;
    },
    update(S, p, I, dt) {
      const s = p.s,
        w = p.weapon;
      if (p.swingT > 0) p.swingT -= dt * s.as;
      p.comboT = (p.comboT || 0) - dt;
      if (p.comboT < 0) p.combo = 0;
      if (p.queued && p.swingT <= p.queued.at) {
        p.queued.fn();
        p.queued = null;
      }
      if (I.fire && p.swingT <= 0 && !p.dash) {
        if (w) {
          p.swingT = 0.17;
          p.fist = !p.fist;
          p.pose[p.fist ? 0 : 1] = 1;
          for (const e of uniq(cone(S, p, 2.3, 1.9))) S.hit(e, s.dmg * 0.95, { proc: 0.6, dir: p.aim, kb: 2 });
          S.emit('punch', { x: p.x, z: p.z, a: p.aim, side: p.fist ? 1 : -1 });
        } else {
          const c = p.combo;
          p.combo = (c + 1) % 3;
          p.comboT = 1.3;
          if (c < 2) {
            p.swingT = 0.44;
            p.swingDir = c ? -1 : 1;
            p.pose[c] = 1;
            S.emit('swing', { x: p.x, z: p.z, a: p.aim, dir: p.swingDir });
            p.queued = {
              at: 0.3,
              fn: () => {
                const L = uniq(cone(S, p, 3.5, 2.5));
                for (const e of L) {
                  S.hit(e, s.dmg * 2.1, { proc: 1, dir: S.dirTo(p, e), kb: 6 });
                  S.heal(p.maxHp * 0.006 + 1, true);
                }
                if (L.length) {
                  S.emit('thud', { n: L.length });
                  p.cd[4] -= 0.5;
                }
                S.gas.push(p.x, p.z, 3.5, Math.sin(p.aim) * 5, Math.cos(p.aim) * 5);
              },
            };
          } else {
            const hv = p.heave > 0 ? 1.35 : 1;
            p.heave = 0;
            p.swingT = 0.7;
            p.pose[2] = 1;
            S.emit('windup', { x: p.x, z: p.z });
            p.queued = {
              at: 0.46,
              fn: () => {
                const q = fwd(p, p.aim, 2.3),
                  n = S.blast(q.x, q.z, 2.9, s.dmg * 4.4 * hv, { proc: 1.5, stun: hv > 1 ? 1 : 0.7, quiet: 1 });
                S.heal(n * (p.maxHp * 0.011 + 1.5), true);
                S.emit('slam', { x: q.x, z: q.z, r: 2.9 });
                const o = p.pool;
                if (o && o.t < 3.4 && Math.hypot(q.x - o.x, q.z - o.z) < 5.5) {
                  o.t = 3.5;
                  o.burst = 1.5;
                }
              },
            };
          }
        }
      }
      if (w) {
        if (w.state === 'fly') {
          w.t += dt;
          const u = Math.min(1, w.t / w.T);
          w.x = w.x0 + (w.x1 - w.x0) * u;
          w.z = w.z0 + (w.z1 - w.z0) * u;
          w.y = 0.4 + Math.sin(u * Math.PI) * 2.2;
          if (u >= 1) {
            w.state = 'out';
            w.y = 0;
            w.t = 0;
            S.blast(w.x, w.z, 2.7, s.dmg * 3.2, { proc: 1, stun: 0.4, quiet: 1 });
            S.emit('slam', { x: w.x, z: w.z, r: 2.7 });
            if (w.early) recall(S, p);
          }
        } else if (w.state === 'out') {
          w.t += dt;
          if (w.t > 9 || Math.hypot(w.x - p.x, w.z - p.z) > 26) recall(S, p);
        } else {
          const hits = (w.hits ||= new Set<Enemy>()),
            dx = p.x - w.x,
            dz = p.z - w.z,
            d = Math.hypot(dx, dz),
            v = 30 * dt;
          w.y = 0.7;
          if (d < 1 + v) {
            p.weapon = null;
            p.cd[1] = Math.min(p.cd[1], S.cdOf(1));
            S.emit('catch', { x: p.x, z: p.z });
          } else {
            w.x += (dx / d) * v;
            w.z += (dz / d) * v;
            for (const r of hits)
              if (!r.dead && !r.boss && !r.def.heavy) {
                const q = Math.hypot(w.x - r.x, w.z - r.z) || 1,
                  f = Math.min(1, (34 * dt) / q);
                r.x += (w.x - r.x) * f;
                r.z += (w.z - r.z) * f;
                r.stun = Math.max(r.stun, 0.5);
              }
            for (const e of S.enemies) {
              const r = e.owner || e;
              if (e.dead || e.hidden || hits.has(r)) continue;
              if (Math.hypot(e.x - w.x, e.z - w.z) < e.r + 1.2) {
                hits.add(r);
                S.hit(e, s.dmg * 3.8, { proc: 1, dir: Math.atan2(dx, dz) });
              }
            }
          }
        }
      }
      const q = p.pool;
      if (q) {
        q.t += dt;
        q.tk -= dt;
        for (const e of S.enemies) {
          if (e.dead || e.boss || e.owner) continue;
          const dx = q.x - e.x,
            dz = q.z - e.z,
            d = Math.hypot(dx, dz);
          if (d < 7.5 && d > 0.3) {
            const f = ((e.def.heavy ? 1.4 : 6.5) * dt) / d;
            e.x += dx * f - dz * f * 0.5;
            e.z += dz * f + dx * f * 0.5;
          }
        }
        S.gas.swirl(q.x, q.z, 7, 9 * dt * 3, 7 * dt * 3);
        if (q.tk <= 0) {
          q.tk = 0.3;
          const seen = new Set<Enemy>();
          for (const e of [...S.enemies]) {
            const r = e.owner || e;
            if (e.dead || seen.has(r)) continue;
            if (Math.hypot(e.x - q.x, e.z - q.z) < 5.5 + e.r) {
              seen.add(r);
              S.hit(e, s.dmg * 0.6, { proc: 0.25, dot: 1 });
            }
          }
        }
        if (q.t >= 3.5) {
          p.pool = null;
          S.blast(q.x, q.z, 5, s.dmg * 6 * (q.burst || 1), { proc: 1, stun: 0.6, quiet: 1 });
          S.emit('slam', { x: q.x, z: q.z, r: 5, big: 1 });
        }
      }
    },
    cast: {
      1(S, p, I) {
        if (p.weapon) return false;
        if (p.queued) return 'wait';
        const c = clampThrow(S, p, I, 12),
          d = Math.hypot(c.x - p.x, c.z - p.z);
        p.weapon = {
          state: 'fly',
          x: p.x,
          z: p.z,
          y: 1,
          x0: p.x,
          z0: p.z,
          x1: c.x,
          z1: c.z,
          t: 0,
          T: 0.18 + d * 0.028,
        };
        p.pose[0] = 1;
        p.combo = 0;
        S.emit('throw', { x: p.x, z: p.z });
      },
      2(S, p) {
        p.brace = 2.5;
        p.soak = 0;
        S.emit('brace', { x: p.x, z: p.z });
      },
      4(S, p) {
        p.heave = 4;
        p.slow = 0;
        if (!p.queued) p.swingT = 0;
        p.combo = 2;
        p.comboT = 4.2;
        if (p.weapon && p.weapon.state === 'out') recall(S, p);
        else if (p.weapon && p.weapon.state === 'fly') p.weapon.early = true;
        S.emit('heave', { x: p.x, z: p.z });
      },
      3(S, p, I) {
        const c = clampThrow(S, p, I, 7);
        p.pool = { x: c.x, z: c.z, t: 0, tk: 0 };
        p.pose[2] = 1;
        S.emit('maelstrom', { x: c.x, z: c.z });
      },
    },
  },
  plume: {
    speed: (S, p) => (p.mist > 0 ? 1.75 : 1),
    update(S, p, I, dt) {
      const s = p.s;
      p.shot = Math.max(0, p.shot - dt * s.as * 1.7);
      if (p.mist > 0) {
        p.mist -= dt;
        p.inv = Math.max(p.inv, 0.05);
        p.mt = (p.mt || 0) - dt;
        if (p.mt <= 0) {
          p.mt = 0.07;
          S.gas.add(0, p.x, p.z, 1.35, 0.5);
        }
        if (p.mist <= 0) {
          p.inv = 0.25;
          S.emit('reform', { x: p.x, z: p.z });
        }
        return;
      }
      if (I.fire && p.shot <= 0) {
        p.shot = 1;
        const c = clampThrow(S, p, I, 11.5),
          d = Math.hypot(c.x - p.x, c.z - p.z);
        p.pose[0] = 1;
        S.emit('shot', { kind: 'flask', x: p.x, z: p.z, a: p.aim });
        S.shoot({
          x: p.x,
          z: p.z,
          x0: p.x,
          z0: p.z,
          x1: c.x,
          z1: c.z,
          a: p.aim,
          spd: 0,
          lob: 0.8 + d * 0.16,
          life: 0.16 + d * 0.036,
          kind: 'flask',
          land(b) {
            S.blast(b.x, b.z, 2.1, s.dmg * 1.7, { proc: 0.8, quiet: 1 });
            S.gas.add(0, b.x, b.z, 1.85, 0.8);
            S.emit('flask', { x: b.x, z: b.z });
          },
        });
      }
    },
    cast: {
      1(S, p) {
        const a = p.aim,
          X = Math.sin(a),
          Z = Math.cos(a);
        p.pose[1] = 1;
        for (const e of uniq(cone(S, p, 8, 1.5))) {
          const r = e.owner || e,
            ice = r.crystal > S.time && !r.dead;
          if (ice) {
            r.crystal = 0;
            r.frozen = 0;
            S.emit('shatter', { x: r.x, z: r.z, r: r.r });
          }
          S.hit(e, p.s.dmg * (ice ? 5 : 1.6), { proc: ice ? 1.2 : 0.8, dir: a, kb: 17, stun: ice ? 0.9 : 0.35 });
          if (ice) S.blast(r.x, r.z, 3, p.s.dmg * 2, { proc: 0.4, quiet: 1 });
        }
        for (let i = 1; i <= 4; i++) S.gas.push(p.x + X * i * 2, p.z + Z * i * 2, 1.4 + i * 0.8, X * 15, Z * 15);
        for (const b of S.shots)
          if (
            b.team === 'e' &&
            Math.hypot(b.x - p.x, b.z - p.z) < 8 &&
            Math.abs(angDiff(Math.atan2(b.x - p.x, b.z - p.z), a)) < 0.8
          )
            b.age = b.life;
        S.emit('gust', { x: p.x, z: p.z, a });
      },
      2(S, p) {
        if (p.mist > 0) return false;
        p.mist = 1.1;
        p.mt = 0;
        S.gas.add(0, p.x, p.z, 2.3, 1);
        S.emit('dissolve', { x: p.x, z: p.z });
      },
      4(S, p, I) {
        p.gey = { ...reach(S, p, I, 11), t: 0.6 };
        p.pose[1] = 1;
        S.emit('gey', { x: p.gey.x, z: p.gey.z });
      },
      3(S, p) {
        const g = S.gas;
        if (g.total < 3) {
          S.emit('poor');
          return false;
        }
        let cracked = 0;
        const spots: Vec3[] = [];
        const G = GRID;
        for (let j = 1; j < G; j += 2)
          for (let i = 1; i < G; i += 2) {
            const v = g.d[0][j * G + i];
            if (v > 0.09) spots.push([(i + 0.5) / 2 - H, (j + 0.5) / 2 - H, v]);
          }
        S.emit('congeal', { spots });
        for (const e of [...S.enemies]) {
          const v = Math.max(
            g.at(0, e.x, e.z),
            g.at(0, e.x + 0.6, e.z),
            g.at(0, e.x - 0.6, e.z),
            g.at(0, e.x, e.z + 0.6),
            g.at(0, e.x, e.z - 0.6),
          );
          if (v > 0.06 && !e.dead && !e.owner && !e.hidden) {
            if (e.boss) e.chill = 3.5;
            else e.frozen = Math.max(e.frozen, 2.6);
            e.crystal = S.time + (e.boss ? 3.5 : 2.6);
            if (!cracked) {
              cracked = 1;
              p.ch[1] = p.maxCh[1];
              p.cd[1] = 0;
            }
            S.hit(e, p.s.dmg * (2.5 + 4.5 * Math.min(1, v)), { proc: 1 });
          }
        }
        g.clear(0);
      },
    },
  },
};
