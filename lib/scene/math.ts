export type Pt = [number, number];

export const clamp = (x: number, min = 0, max = 1) => Math.min(max, Math.max(min, x));
export const mix = (a: number, b: number, k: number) => a + (b - a) * k;

export const smoothstep = (a: number, b: number, x: number) => {
  const k = clamp((x - a) / (b - a));
  return k * k * (3 - 2 * k);
};

/** Accélération puis freinage, sans à-coup aux extrémités. */
export const ease = (k: number) => {
  const x = clamp(k);
  return x * x * x * (x * (x * 6 - 15) + 10);
};

/**
 * Courbe fermée et lisse (B-spline cubique) tirée de points de contrôle réguliers ; `x` en nombre de points,
 * sans borne. Sa courbure est continue : une voiture qui la suit n'a pas d'à-coup.
 */
export function smoothLoop(points: ArrayLike<number>, x: number): number {
  const n = points.length;
  const i = Math.floor(x);
  const t = x - i;
  const at = (k: number) => points[(((i + k) % n) + n) % n];
  const [a, b, c, d] = [at(-1), at(0), at(1), at(2)];
  return ((1 - t) ** 3 * a + (3 * t ** 3 - 6 * t ** 2 + 4) * b + (-3 * t ** 3 + 3 * t ** 2 + 3 * t + 1) * c + t ** 3 * d) / 6;
}

/** Bosse : 0 aux extrémités, 1 au milieu. */
export const hump = (k: number) => Math.sin(clamp(k) * Math.PI);

/** Ramène un angle entre −π et π. */
export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Générateur pseudo-aléatoire à graine : le décor est le même à chaque visite. */
export function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}
