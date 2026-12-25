// How a melee swing moves: cock back, whip through, carry past, settle. Drawing only. The simulation decides when a hit
// lands, and each curve here has the weapon crossing the front at that moment, so hit stop freezes on contact.
export interface Swing {
  /** Where the weapon is: 1 is the side it starts from, 0 dead ahead, -1 the far side. */
  w: number;
  /** Body weight: -1 rocked back, 1 thrown forward. */
  lean: number;
  /** How far the trail has swept, 0 to 1, then on to 1.5 as it fades. Below 0: no trail. */
  trail: number;
}
const unit = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v),
  mix = (a: number, b: number, u: number) => a + (b - a) * u,
  out = (u: number) => 1 - (1 - u) ** 3,
  span = (t: number, a: number, b: number) => unit((t - a) / (b - a));

/** Anchor's side swings: t runs 0 to 1, and the blow lands at HEAVY_HIT. */
export const HEAVY_T = 0.44,
  HEAVY_HIT = 0.18;
export function heavy(t: number): Swing {
  const back = 0.1 / HEAVY_T,
    through = 0.235 / HEAVY_T,
    hit = HEAVY_HIT / HEAVY_T;
  const w =
    t < back
      ? mix(0.8, 1.25, out(t / back))
      : t < through
        ? mix(1.25, -1.15, span(t, back, through) ** 1.45)
        : t < 0.75
          ? mix(-1.15, -1.35, out(span(t, through, 0.75)))
          : mix(-1.35, -1, span(t, 0.75, 1));
  return {
    w,
    lean: t < back ? -out(t / back) : t < hit ? mix(-1, 1, span(t, back, hit)) : 1 - span(t, hit, 1) ** 0.8,
    trail: t < back ? -1 : t < through ? unit((1.15 - w) / 2.3) : 1 + 0.5 * span(t, through, 0.8),
  };
}
/** Fast blades hit the instant you click: they are already crossing on the first frame, and all the settling comes after. */
export function quick(t: number): Swing {
  const w = t < 0.4 ? mix(0.05, -1.2, out(t / 0.4)) : mix(-1.2, -1, span(t, 0.4, 1));
  return {
    w,
    lean: (1 - unit(t / 0.85)) ** 1.5,
    trail: t < 0.4 ? unit((1.2 - w) / 2.4) : 1 + 0.5 * span(t, 0.4, 0.75),
  };
}
/** Anchor's overhead slam: pitch is the anchor's angle above level. It lands at SLAM_HIT. */
export const SLAM_T = 0.7,
  SLAM_HIT = 0.28;
export function slam(t: number) {
  const up = 0.17 / SLAM_T,
    hang = 0.205 / SLAM_T,
    hit = SLAM_HIT / SLAM_T;
  return {
    pitch:
      t < up
        ? mix(0.3, 2.2, out(t / up))
        : t < hang
          ? 2.2
          : t < hit
            ? mix(2.2, -0.42, span(t, hang, hit) ** 1.5)
            : t < 0.68
              ? -0.42
              : mix(-0.42, 0.25, span(t, 0.68, 1) ** 2),
    lean:
      t < up
        ? -out(t / up)
        : t < hang
          ? -1
          : t < hit
            ? mix(-1, 1, span(t, hang, hit))
            : t < 0.68
              ? 1
              : 1 - span(t, 0.68, 1),
    hop: t < hit ? Math.sin(Math.PI * unit(t / hit)) : 0,
    falling: t >= hang && t < hit + 0.04,
  };
}
