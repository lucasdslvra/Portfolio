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

/** Valeur interpolée dans une boucle de mesures régulières ; `x` en nombre de mesures, sans borne. */
export function sampleLoop(values: ArrayLike<number>, x: number): number {
  const n = values.length;
  const i = Math.floor(x);
  const at = (k: number) => values[(((i + k) % n) + n) % n];
  return mix(at(0), at(1), x - i);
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
