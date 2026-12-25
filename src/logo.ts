// The title: pixel blackletter that goes from bone to blood with depth, and a tarnished anchor on a chain for the I in Dive.
import type { RGB } from './types';
type Poly = [x: number, y: number][];
/** Outlines on a grid of art pixels. A second outline is a hole. */
type Glyph = Poly[];
const D: Glyph = [
    [
      [0, 4],
      [4, 0],
      [14, 0],
      [22, 8],
      [22, 20],
      [13, 28],
      [10, 25],
      [4, 28],
      [0, 24],
      [3, 21],
      [3, 7],
    ],
    [
      [9, 6],
      [15, 11],
      [15, 18],
      [9, 22],
    ],
  ],
  P: Glyph = [
    [
      [0, 4],
      [4, 0],
      [15, 0],
      [21, 6],
      [21, 13],
      [14, 20],
      [9, 18],
      [9, 24],
      [5, 28],
      [1, 24],
      [3, 21],
      [3, 7],
    ],
    [
      [9, 6],
      [13, 6],
      [15, 8],
      [15, 12],
      [12, 14],
      [9, 12],
    ],
  ],
  V: Glyph = [
    [
      [0, 3],
      [5, 0],
      [9, 4],
      [12, 17],
      [16, 4],
      [19, 0],
      [24, 3],
      [14, 24],
      [12, 28],
      [10, 24],
    ],
  ],
  E = (w: number): Glyph => [
    [
      [0, 4],
      [4, 0],
      [w - 2, 0],
      [w, 3],
      [w - 4, 8],
      [w - 7, 6],
      [9, 6],
      [9, 11],
      [w - 6, 11],
      [w - 3, 14],
      [w - 6, 17],
      [9, 17],
      [9, 21],
      [w - 7, 22],
      [w - 3, 19],
      [w, 23],
      [w - 4, 28],
      [4, 28],
      [0, 24],
      [3, 21],
      [3, 7],
    ],
  ];
const AX = 36, // the chain and the anchor hang here, in the gap after the first D
  ROW = 33,
  DEEP: [Glyph, number][] = [
    [D, 12],
    [E(19), 38],
    [E(19), 59],
    [P, 80],
  ],
  DIVE: [Glyph, number][] = [
    [D, 0],
    [V, 50],
    [E(24), 77],
  ];
const W = 105, // with room for the outline
  TALL = 75,
  DROP = 4;
const hex = (s: string): RGB => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16)) as RGB;
/** From the surface down. */
const SEA = ['#f6eeda', '#dccdac', '#b89c84', '#a86c5e', '#a03a48', '#7e2440', '#581a38'].map(hex),
  BRASS = ['#f0dca0', '#c0934a', '#85602c', '#503618'].map(hex),
  SIDE = hex('#2a1420'),
  SIDE_LOW = hex('#180b14'),
  RUST = hex('#332014'),
  INK = hex('#07050a');
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

const inside = (g: Glyph, x: number, y: number) => {
  let on = false;
  for (const p of g)
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const [ax, ay] = p[i]!,
        [bx, by] = p[j]!;
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) on = !on;
    }
  return on;
};
/** The anchor, x from its shank and y from the top of its ring. */
const anchor = (x: number, y: number) => {
  const a = Math.abs(x),
    ring = Math.hypot(x, y - 4.5);
  if (ring < 4.6 && ring > 2) return true;
  if (y > 8 && y < 33 && a < 2.6) return true;
  if (y > 10 && y < 14 && a < 8.6) return true;
  if (y > 9 && y < 15 && a > 6.6 && a < 9.6) return true;
  const arm = Math.hypot(x, y - 20);
  if (y > 23 && arm < 15 && arm > 15 - 2.4 - Math.max(0, 9 - a) * 0.34) return true;
  return y > 17 && y <= 25 && a > 13.4 - (y - 17) * 0.75 && a < 13 + (y - 17) * 0.28; // flukes
};
/** Which part of a chain of alternating links this is: 0 nothing, 1 metal, 2 its shaded side. */
const chain = (x: number, y: number) => {
  const k = ((y % 10) + 10) % 10,
    a = Math.abs(x);
  if (k < 6.5) return a < 2.6 && !(a < 1 && k > 1.4 && k < 5) ? (x > 1 ? 2 : 1) : 0;
  return a < 1 ? 2 : 0;
};

/** top: art pixels of chain above the letters. fall: how far the anchor still has to drop. jolt: the lower word's bump. */
function draw(cv: HTMLCanvasElement, top: number, fall: number, jolt: number) {
  const H = top + TALL,
    g = cv.getContext('2d')!,
    img = g.createImageData(W, H),
    face = new Uint8Array(W * H), // 1 letters, 2 anchor
    lit = new Uint8Array(W * H); // painted at all
  const put = (x: number, y: number, c: RGB) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const k = y * W + x;
    img.data.set([c[0], c[1], c[2], 255], k * 4);
    lit[k] = 1;
  };
  const stamp = (id: number, color: (x: number, y: number) => RGB, side: (d: number) => RGB) => {
    for (let d = DROP; d > 0; d--)
      for (let y = 0; y + d < H; y++) for (let x = 0; x < W; x++) if (face[y * W + x] === id) put(x, y + d, side(d));
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (face[y * W + x] === id) put(x, y, color(x, y));
  };
  // One ink pixel round everything painted so far.
  const outline = () => {
    const was = lit.slice();
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++)
        if (!was[y * W + x])
          if (
            (x && was[y * W + x - 1]) ||
            (x < W - 1 && was[y * W + x + 1]) ||
            (y && was[(y - 1) * W + x]) ||
            (y < H - 1 && was[(y + 1) * W + x])
          )
            put(x, y, INK);
  };
  const is = (id: number, x: number, y: number) => x >= 0 && x < W && y >= 0 && y < H && face[y * W + x] === id;

  const ay = top + ROW - 1 - fall;
  for (let y = 0; y < ay + 2; y++)
    for (let x = AX - 3; x <= AX + 3; x++) {
      const c = chain(x - AX, y - ay);
      if (c) put(x + 1, y, BRASS[c + 1]!);
    }
  for (const [word, y0] of [
    [DEEP, top + 1],
    [DIVE, top + 1 + ROW + jolt],
  ] as const)
    for (const [gl, x0] of word)
      for (let y = 0; y < 28; y++)
        for (let x = 0; x < 24; x++)
          if (y0 + y < H && inside(gl, x + 0.5, y + 0.5)) face[(y0 + y) * W + x0 + x + 1] = 1;
  stamp(
    1,
    (x, y) => {
      const depth = ((y - top) / (ROW + 28)) * (SEA.length - 1),
        i = Math.max(0, Math.min(SEA.length - 1, Math.floor(depth + (BAYER[(y % 4) * 4 + (x % 4)]! + 0.5) / 16 - 0.1)));
      if (!is(1, x, y - 1)) return SEA[Math.max(0, i - 2)]!;
      if (!is(1, x, y + 1)) return SEA[Math.min(SEA.length - 1, i + 1)]!;
      return SEA[i]!;
    },
    d => (d > 2 ? SIDE_LOW : SIDE),
  );
  outline();
  // The anchor goes on top, with an outline of its own.
  face.fill(0);
  lit.fill(0);
  for (let y = 0; y < 36; y++)
    for (let x = -17; x <= 17; x++) {
      const q = ay + y;
      if (q >= 0 && q < H && anchor(x, y + 0.5)) face[q * W + AX + x + 1] = 2;
    }
  stamp(
    2,
    (x, y) =>
      !is(2, x, y - 1) || !is(2, x - 1, y) ? BRASS[0]! : !is(2, x + 1, y) || !is(2, x, y + 1) ? BRASS[2]! : BRASS[1]!,
    () => RUST,
  );
  outline();
  cv.width = W;
  cv.height = H;
  g.putImageData(img, 0, 0);
}

/** Sizes the title to the window in whole pixels, and lets the anchor down once. */
export function startLogo(cv: HTMLCanvasElement) {
  let top = 0,
    done = false;
  const fit = () => {
    const slim = innerWidth <= 980,
      px = Math.max(
        2,
        Math.floor(Math.min((innerWidth * (slim ? 0.86 : 0.35)) / W, (innerHeight * (slim ? 0.34 : 0.5)) / TALL)),
      ),
      pad = parseFloat(getComputedStyle(cv.closest('section')!).paddingTop) || 0;
    top = Math.ceil(pad / px);
    cv.style.width = W * px + 'px';
    cv.style.marginTop = -top * px + 'px';
    if (done) draw(cv, top, 0, 0);
  };
  fit();
  addEventListener('resize', fit);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    done = true;
    draw(cv, top, 0, 0);
    return;
  }
  const t0 = performance.now() + 250,
    T = 420;
  const step = (now: number) => {
    const t = now - t0,
      u = Math.max(0, Math.min(1, t / T)),
      after = (t - T) / 220, // one small rebound
      fall = u < 1 ? (1 - u * u) * (top + ROW + 40) : after < 1 ? Math.sin(after * Math.PI) * 4 : 0;
    done = after >= 1;
    draw(cv, top, Math.round(fall), t > T && t < T + 90 ? 1 : 0);
    if (!done) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
