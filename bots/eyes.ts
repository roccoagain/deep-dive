// What a bot knows of the stage: only what the game has shown a player by then. That is what is on the screen, the parts of the
// map uncovered so far, and whatever has been found by walking past or by sonar.
import { H, N } from '../src/map';
import type { Enemy, Flow, Player, Pt, Thing } from '../src/types';
import type { Sim } from '../src/sim';

/** Half of what a 16:9 screen shows, across and up. Rocks hide nothing from this far above. */
const WIDE = 15,
  HIGH = 10.3;
const { hypot, max, min } = Math;

export class Eyes {
  /** Steps from where paths() started, over floor that has been uncovered. */
  private from = new Int16Array(N * N);
  private queue = new Int32Array(N * N);
  constructor(private S: Sim) {}
  onScreen(p: Pt, q: Pt & { r?: number }) {
    const r = q.r ?? 0;
    return Math.abs(q.x - p.x) < WIDE + r && Math.abs(q.z - p.z) < HIGH + r;
  }
  /** On the screen, or on the map: bosses, and whoever sonar marked. */
  enemies(p: Player): Enemy[] {
    return this.S.enemies.filter(e => e.boss || e.mark > 0 || this.onScreen(p, e));
  }
  /** Do something with only the enemies and things it can know about in the game. */
  with<T>(p: Player, f: () => T): T {
    const { S } = this,
      { enemies, things } = S,
      [near, found] = [this.enemies(p), this.things()];
    S.enemies = near;
    S.things = found;
    try {
      return f();
    } finally {
      // nothing is taken off the lists while deciding what to press
      S.enemies = enemies;
      S.things = things;
    }
  }
  things(): Thing[] {
    return this.S.things.filter(t => t.seen);
  }
  private spread(d: Flow, at: number, open: (k: number) => boolean) {
    const q = this.queue;
    let h = 0,
      t = 0;
    d.fill(-1);
    d[at] = 0;
    q[t++] = at;
    while (h < t) {
      const k = q[h++]!,
        i = k % N;
      for (const m of [i < N - 1 ? k + 1 : -1, i ? k - 1 : -1, k + N, k - N])
        if (m >= 0 && m < N * N && d[m]! < 0 && open(m)) {
          d[m] = d[k]! + 1;
          q[t++] = m;
        }
    }
    return t;
  }
  /** The way to a spot, as someone would guess it: straight through whatever is not uncovered yet, until it turns out to be rock. */
  wayTo(q: Pt, out: Flow): Flow {
    const { map, reveal } = this.S;
    this.spread(out, map.idx(q.x, q.z), k => !reveal[k] || !map.solid[k]);
    return out;
  }
  /** Where to look next: the edge of what is uncovered, close by, with much still dark behind it and not back the way it came. */
  unknown(p: Player, was: Pt | null): Pt | null {
    const { map, reveal } = this.S,
      n = this.spread(this.from, map.idx(p.x, p.z), k => !!reveal[k] && !map.solid[k]);
    let best = 1e9,
      to: Pt | null = null;
    for (let h = 0; h < n; h++) {
      const k = this.queue[h]!,
        i = k % N,
        j = (k / N) | 0;
      if (!((i < N - 1 && !reveal[k + 1]) || (i && !reveal[k - 1]) || (j < N - 1 && !reveal[k + N]) || (j && !reveal[k - N]))) continue;
      let dark = 0;
      for (let b = max(0, j - 6); b <= min(N - 1, j + 6); b += 2) for (let a = max(0, i - 6); a <= min(N - 1, i + 6); a += 2) if (!reveal[b * N + a]) dark++;
      const x = i + 0.5 - H,
        z = j + 0.5 - H,
        s = this.from[k]! - dark * 0.6 + (was ? 0.5 * hypot(x - was.x, z - was.z) : 0);
      if (s < best) {
        best = s;
        to = { x, z };
      }
    }
    return to;
  }
}
