import { TELEMETRY_LINE_OFFSET_M, TRACK, TRACK_LENGTH_M } from '../circuit';
import { pathPoints } from '../geometry';
import { LEFT_KERBS, RIGHT_KERBS } from './kerbs';
import { clamp, mix, smoothLoop, type Pt } from './math';
import { LINE_OFFSET, TELEMETRY_SHIFT } from './racingLine';

/** Points répartis régulièrement sur le tour. Une position `u` va de 0 à N. */
export const N = 2400;
/** Mètres par unité de la maquette (1 unité = 20 unités du SVG). */
export const M = 31.61;

/** Grille du terrain : un point tous les quarts d'unité (7,9 m), et une grille deux fois plus fine près de la piste. */
const GRID = { x: -27.5, z: -22.5, step: 0.25, cols: 221, rows: 181 };
const FINE_GRID = { x: GRID.x, z: GRID.z, step: GRID.step / 2, cols: GRID.cols * 2 - 1, rows: GRID.rows * 2 - 1 };
/** Pas des altitudes enregistrées (m), et distance à la piste (m) en deçà de laquelle le terrain est fin. */
const HEIGHT_STEP = 0.04;
const FINE_WITHIN = 80;

export type Bend = { start: number; end: number; side: number; peak: number; apex: number };
/** Vibreur : début, fin et côté. */
export type Kerb = { start: number; end: number; side: number };

const index = (i: number) => ((i % N) + N) % N;

/** Longueurs cumulées d'une ligne brisée. */
function cumulative(points: Pt[]): number[] {
  const out = [0];
  for (let i = 1; i < points.length; i++) {
    out.push(out[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  return out;
}

/** Arc de Catmull-Rom centripète entre p1 et p2, échantillonné en 17 points. */
function catmullRom(p0: Pt, p1: Pt, p2: Pt, p3: Pt): Pt[] {
  const knots = [p0, p1, p2, p3];
  const t = [0];
  for (let i = 1; i < 4; i++) {
    t.push(t[i - 1] + Math.sqrt(Math.hypot(knots[i][0] - knots[i - 1][0], knots[i][1] - knots[i - 1][1])) + 1e-6);
  }
  return Array.from({ length: 17 }, (_, i) => {
    const x = mix(t[1], t[2], i / 16);
    const between = (a: Pt, b: Pt, ta: number, tb: number): Pt => [
      (a[0] * (tb - x) + b[0] * (x - ta)) / (tb - ta),
      (a[1] * (tb - x) + b[1] * (x - ta)) / (tb - ta),
    ];
    const a = between(p0, p1, t[0], t[1]);
    const b = between(p1, p2, t[1], t[2]);
    const c = between(p2, p3, t[2], t[3]);
    return between(between(a, b, t[0], t[2]), between(b, c, t[1], t[3]), t[1], t[2]);
  });
}

/** Lissage gaussien d'une boucle fermée. */
function blurLoop(points: Pt[], sigma: number): Pt[] {
  const r = Math.ceil(sigma * 3);
  const weights = Array.from({ length: r * 2 + 1 }, (_, i) => Math.exp((-(i - r) * (i - r)) / 2 / sigma / sigma));
  const total = weights.reduce((a, b) => a + b, 0);
  return points.map((_, i) => {
    let x = 0;
    let z = 0;
    for (let j = -r; j <= r; j++) {
      const p = points[(i + j + N) % N];
      x += p[0] * weights[j + r];
      z += p[1] * weights[j + r];
    }
    return [x / total, z / total];
  });
}

/**
 * Géométrie du circuit, commune à la maquette et aux vues du hot lap : le tracé du site (lib/circuit)
 * lissé, son relief et le terrain autour. Altitudes en mètres au-dessus de 200 m.
 */
export function buildTrack(heights: number[], terrain: ArrayBuffer) {
  const polygon = pathPoints(TRACK).map(([x, y]): Pt => [x, y]);
  const count = polygon.length;
  const lengths = cumulative([...polygon, polygon[0]]);
  /** Longueur d'un pas du tour, en unités de la maquette puis en mètres. */
  const unit = lengths[count] / 20 / N;
  const step = unit * M;

  // La courbe passe par les points du site et se parcourt à la même fraction que la télémétrie.
  const arcs = polygon.map((_, i) => {
    const [a, b, c, d] = [-1, 0, 1, 2].map((o) => polygon[(i + o + count) % count]);
    const points = catmullRom(a, b, c, d);
    return { points, lengths: cumulative(points) };
  });
  const base: Pt[] = [];
  for (let i = 0, j = 1; i < N; i++) {
    const target = (i / N) * lengths[count];
    while (lengths[j] < target) j++;
    const arc = arcs[j - 1];
    const along = ((target - lengths[j - 1]) / (lengths[j] - lengths[j - 1])) * arc.lengths[16];
    let m = 1;
    while (m < 16 && arc.lengths[m] < along) m++;
    const k = (along - arc.lengths[m - 1]) / (arc.lengths[m] - arc.lengths[m - 1]);
    const [a, b] = [arc.points[m - 1], arc.points[m]];
    base.push([(mix(a[0], b[0], k) - 340) / 20, (mix(a[1], b[1], k) - 240) / 20]);
  }
  const path = blurLoop(base, 3.2);
  /** Tracé très lissé, pour une caméra qui ne tremble pas. */
  const wide = blurLoop(base, 34);

  const at = (points: Pt[], u: number): Pt => {
    const x = index(u);
    const i = Math.floor(x);
    const a = points[i];
    const b = points[(i + 1) % N];
    return [mix(a[0], b[0], x - i), mix(a[1], b[1], x - i)];
  };
  const dir = (points: Pt[], u: number, h = 3): Pt => {
    const a = at(points, u - h);
    const b = at(points, u + h);
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  };
  /** Distance (m) → position sur le tour, à la seule échelle du tracé : sert à placer le décor. */
  const evenly = (distance: number) => ((distance - TELEMETRY_LINE_OFFSET_M) / TRACK_LENGTH_M) * N;
  /** Écart de la trajectoire à l'axe de la piste (m, positif à droite). */
  const lineAt = (u: number) => smoothLoop(LINE_OFFSET, (u / N) * LINE_OFFSET.length) / 100;
  const line = blurLoop(
    path.map(([x, z], i): Pt => {
      const [dx, dz] = dir(path, i);
      const offset = lineAt(i) / M;
      return [x - dz * offset, z + dx * offset];
    }),
    2,
  );
  const [lineX, lineZ] = [line.map((p) => p[0]), line.map((p) => p[1])];
  /** Point de la trajectoire à la position `u`. */
  const linePoint = (u: number): Pt => [smoothLoop(lineX, u), smoothLoop(lineZ, u)];

  // La télémétrie compte les mètres parcourus sur la trajectoire, plus courte que l'axe dans les virages :
  // la voiture avance ainsi à la vitesse affichée.
  const FINE = 4;
  const travelled = cumulative(Array.from({ length: N * FINE + 1 }, (_, i) => linePoint(i / FINE))).map((l) => l * M);
  const lineLength = travelled[N * FINE];
  const travelledTo = (u: number) => {
    const x = index(u) * FINE;
    const i = Math.floor(x);
    return Math.floor(u / N) * lineLength + mix(travelled[i], travelled[i + 1], x - i);
  };
  const reachedAt = (meters: number) => {
    const laps = Math.floor(meters / lineLength);
    const rest = meters - laps * lineLength;
    let [low, high] = [0, N * FINE];
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (travelled[middle] <= rest) low = middle;
      else high = middle;
    }
    return laps * N + (low + (rest - travelled[low]) / (travelled[high] - travelled[low])) / FINE;
  };
  const scale = lineLength / TRACK_LENGTH_M;
  /** Recalage de la télémétrie sur la trajectoire (m), voir racingLine.ts. */
  const shiftAt = (distance: number) => smoothLoop(TELEMETRY_SHIFT, (distance / TRACK_LENGTH_M) * TELEMETRY_SHIFT.length) / 100;
  /** Distance de télémétrie (m) → position sur le tour : la voiture freine là où le tracé tourne. */
  const uOf = (distance: number) => reachedAt((distance - TELEMETRY_LINE_OFFSET_M) * scale + shiftAt(distance));
  /** Inverse de `uOf`. Le recalage varie lentement : quelques passes suffisent. */
  const distanceOf = (u: number) => {
    const meters = travelledTo(u);
    let distance = 0;
    for (let i = 0; i < 6; i++) distance = (meters - shiftAt(distance)) / scale + TELEMETRY_LINE_OFFSET_M;
    return distance;
  };
  /** Position sur le tour → point du SVG des cartes. */
  const svg = (u: number): Pt => {
    const p = at(path, u);
    return [p[0] * 20 + 340, p[1] * 20 + 240];
  };
  const svgPath = (from: number, to: number) =>
    Array.from({ length: 41 }, (_, i) => {
      const [x, y] = svg(uOf(mix(from, to, i / 40)));
      return `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
    }).join('');

  /** Courbure (positive à droite), par unité de la maquette. */
  const turn = (i: number, h: number) => {
    const a = dir(path, i - h);
    const b = dir(path, i + h);
    return Math.asin(clamp(a[0] * b[1] - a[1] * b[0], -1, 1)) / (2 * h * unit);
  };
  const curvature = path.map((_, i) => turn(i, 6));
  const bend = path.map((_, i) => {
    let sum = 0;
    for (let j = -14; j <= 14; j++) sum += curvature[index(i + j)];
    return sum / 29;
  });

  /** Altitude de la piste, interpolée entre les points relevés. */
  const trackHeight = (u: number) => {
    const n = heights.length;
    const x = (index(u) / N) * n;
    const i = Math.floor(x);
    const t = x - i;
    const [a, b, c, d] = [-1, 0, 1, 2].map((o) => heights[(i + o + n) % n]);
    return (b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))) / 100;
  };

  // Terrain relevé par l'IGN (RGE ALTI) : une altitude, les écarts à la prédiction par les trois voisins déjà lus,
  // puis les distances à la piste (1/20 d'unité) sur la grille large.
  const fine = new Float32Array(FINE_GRID.cols * FINE_GRID.rows);
  const gridDistances = new Uint8Array(terrain, 2 + fine.length, GRID.cols * GRID.rows);
  {
    const { cols } = FINE_GRID;
    const gaps = new Int8Array(terrain, 2, fine.length);
    const levels = new Int16Array(fine.length);
    levels[0] = new DataView(terrain).getInt16(0, true);
    for (let k = 1; k < levels.length; k++) {
      const [left, top] = [k % cols > 0, k >= cols];
      const guess = left && top ? levels[k - 1] + levels[k - cols] - levels[k - cols - 1] : levels[left ? k - 1 : k - cols];
      levels[k] = guess + gaps[k];
    }
    levels.forEach((level, k) => (fine[k] = level * HEIGHT_STEP));
  }
  const gridHeights = Float32Array.from({ length: GRID.cols * GRID.rows }, (_, k) => {
    return fine[Math.floor(k / GRID.cols) * 2 * FINE_GRID.cols + (k % GRID.cols) * 2];
  });
  /** Maille de la grille large, assez près de la piste pour être dessinée finement ? */
  const isFine = (i: number, j: number) =>
    i >= 0 && j >= 0 && i < GRID.cols - 1 && j < GRID.rows - 1 && (gridDistances[j * GRID.cols + i] / 20) * M < FINE_WITHIN;
  // Au bord de la zone fine, les points intermédiaires s'alignent sur la maille large voisine : pas de fente.
  for (let j = 0; j < GRID.rows; j++) {
    for (let i = 0; i < GRID.cols; i++) {
      const k = (j * FINE_GRID.cols + i) * 2;
      if (isFine(i, j) !== isFine(i, j - 1) && i < GRID.cols - 1) fine[k + 1] = (fine[k] + fine[k + 2]) / 2;
      const below = FINE_GRID.cols;
      if (isFine(i, j) !== isFine(i - 1, j) && j < GRID.rows - 1) fine[k + below] = (fine[k] + fine[k + 2 * below]) / 2;
    }
  }
  /** Position dans une grille : maille, et avancée dans la maille. */
  const locate = ({ x: x0, z: z0, step: size, cols, rows }: typeof GRID, x: number, z: number) => {
    const gx = clamp((x - x0) / size, 0, cols - 1.001);
    const gz = clamp((z - z0) / size, 0, rows - 1.001);
    const [i, j] = [Math.floor(gx), Math.floor(gz)];
    return { i, j, fx: gx - i, fz: gz - j, k: j * cols + i };
  };
  /** Altitude exacte de la facette dessinée sous un point : ce qu'on y pose touche le sol. */
  const facet = (grid: typeof GRID, heights: ArrayLike<number>, x: number, z: number) => {
    const { k, fx, fz } = locate(grid, x, z);
    const [b, c] = [heights[k + 1], heights[k + grid.cols]];
    if (fx + fz < 1) return heights[k] + fx * (b - heights[k]) + fz * (c - heights[k]);
    const d = heights[k + grid.cols + 1];
    return d + (1 - fx) * (c - d) + (1 - fz) * (b - d);
  };
  const groundHeight = (x: number, z: number) => {
    const { i, j } = locate(GRID, x, z);
    return isFine(i, j) ? facet(FINE_GRID, fine, x, z) : facet(GRID, gridHeights, x, z);
  };
  /** Même chose sur la grille large, celle de la maquette. */
  const mapHeight = (x: number, z: number) => facet(GRID, gridHeights, x, z);
  const groundDistance = (x: number, z: number) => {
    const { k, fx, fz } = locate(GRID, x, z);
    const [a, b, c, d] = [k, k + 1, k + GRID.cols, k + GRID.cols + 1].map((n) => gridDistances[n]);
    return mix(mix(a, b, fx), mix(c, d, fx), fz) / 20;
  };

  const bends = findBends(bend.map((b) => b / M), step);
  return {
    unit,
    step,
    path,
    wide,
    at,
    dir,
    evenly,
    uOf,
    distanceOf,
    lineAt,
    linePoint,
    svg,
    svgPath,
    turn,
    index,
    /** Courbure lissée à la position `u`. */
    bendAt: (u: number) => bend[index(Math.round(u))],
    trackHeight,
    groundHeight,
    mapHeight,
    groundDistance,
    /** Altitudes (m) et distances à la piste (1/20 d'unité). */
    grid: { ...GRID, heights: gridHeights, distances: gridDistances },
    fineGrid: { ...FINE_GRID, heights: fine },
    isFine,
    bends,
    kerbs: findKerbs(step),
  };
}

export type Track = ReturnType<typeof buildTrack>;

/** Virages : portions de plus de 18 m où le rayon passe sous 240 m. */
function findBends(curvature: number[], step: number): Bend[] {
  const bends: Bend[] = [];
  let current: Bend | null = null;
  for (let i = 0; i <= N; i++) {
    const k = curvature[i % N];
    const side = Math.abs(k) > 1 / 240 ? Math.sign(k) : 0;
    if (current && (side !== current.side || i === N)) {
      current.end = i;
      if ((current.end - current.start) * step > 18) bends.push(current);
      current = null;
    }
    if (side && !current) current = { start: i, end: i, side, peak: 0, apex: i };
    if (current && Math.abs(k) > current.peak) {
      current.peak = Math.abs(k);
      current.apex = i;
    }
  }
  return bends;
}

/** Vibreurs du vrai circuit. */
function findKerbs(step: number): Kerb[] {
  const on = (side: number) => ([from, to]: readonly [number, number]) => ({ start: from / step, end: to / step, side });
  return [...LEFT_KERBS.map(on(-1)), ...RIGHT_KERBS.map(on(1))];
}
