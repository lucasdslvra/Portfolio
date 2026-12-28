/**
 * Bords de piste relevés sur la vidéo embarquée (public/clips/tour.mp4) et sur des photos de 2023, en mètres le long de l'axe depuis la
 * ligne d'arrivée ; une bande peut enjamber la ligne.
 */

/** Vibreurs réels, début et fin. */
export const LEFT_KERBS: readonly (readonly [number, number])[] = [
  [197, 231], [355, 384], [718, 810], [1590, 1645], [1669, 1752], [1910, 1959], [2085, 2160], [2213, 2275], [2506, 2585],
  [3096, 3118], [3188, 3245], [3348, 3439], [3464, 3684], [3842, 3865], [4093, 4160], [4187, 4204],
];
export const RIGHT_KERBS: readonly (readonly [number, number])[] = [
  [270, 334], [406, 474], [1172, 1243], [1637, 1669], [1752, 1775], [2179, 2200], [2300, 2411], [2568, 2688], [3141, 3171],
  [3441, 3474], [3792, 3864], [4055, 4080], [4163, 4188], [4206, 4580],
];

/**
 * Bande peinte, seule au bord de la piste ou derrière un vibreur ; `width` : largeur visible (m), dont `triangles`
 * mètres de vert à dents blanches contre le vibreur.
 */
export type PaintedStrip = { from: number; to: number; side: number; width: number; color: 'blue' | 'green'; triangles?: number };
export const PAINTED_STRIPS: readonly PaintedStrip[] = [
  { from: 197, to: 227, side: -1, width: 1.5, color: 'blue' },
  { from: 355, to: 384, side: -1, width: 1.5, color: 'green' },
  { from: 568, to: 813, side: -1, width: 2.5, color: 'blue' },
  { from: 813, to: 1590, side: -1, width: 0.8, color: 'blue' },
  { from: 1695, to: 1739, side: -1, width: 1.3, color: 'blue' },
  { from: 1920, to: 1977, side: -1, width: 1.5, color: 'blue' },
  { from: 2085, to: 2155, side: -1, width: 1, color: 'blue' },
  { from: 2215, to: 2307, side: -1, width: 5, color: 'green' },
  { from: 2713, to: 2845, side: -1, width: 1, color: 'blue' },
  { from: 3191, to: 3274, side: -1, width: 5, color: 'green' },
  { from: 3474, to: 3595, side: -1, width: 1.2, color: 'blue' },
  { from: 3864, to: 3879, side: -1, width: 1.3, color: 'blue' },
  { from: 3879, to: 4053, side: -1, width: 1.3, color: 'green' },
  { from: 4091, to: 4163, side: -1, width: 1.3, color: 'blue' },
  { from: 4188, to: 4204, side: -1, width: 1.5, color: 'green' },
  { from: 4236, to: 4400, side: -1, width: 0.8, color: 'blue' },
  { from: -165, to: 160, side: 1, width: 5.5, color: 'blue' },
  { from: 270, to: 334, side: 1, width: 3, color: 'blue' },
  { from: 462, to: 544, side: 1, width: 1, color: 'blue' },
  { from: 538, to: 586, side: 1, width: 4, color: 'green' },
  { from: 586, to: 700, side: 1, width: 1, color: 'blue' },
  { from: 2291, to: 2426, side: 1, width: 1.3, color: 'blue' },
  { from: 2585, to: 2652, side: 1, width: 2, color: 'blue' },
  { from: 2767, to: 2811, side: 1, width: 3, color: 'blue' },
  { from: 2845, to: 2950, side: 1, width: 3, color: 'blue' },
  { from: 3262, to: 3363, side: 1, width: 2.5, color: 'blue' },
  { from: 4209, to: 4284, side: 1, width: 2.6, color: 'blue', triangles: 1.2 },
];

/** Dégagement goudronné à la corde du dernier virage, à gauche, peint aux couleurs du drapeau français (m). */
export const FLAG_APRON = { from: 4204, to: 4262, flag: [4214, 4238] as const };
