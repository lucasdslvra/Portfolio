import { RUNOFFS, type Runoff } from './kerbs';
import { mix, smoothstep } from './math';
import { M, N, type Track } from './track';
import type { Decor } from './types';

/** Demi-largeur de la piste (m). */
export const HALF_WIDTH = 6.5;
/** Largeur d'un vibreur (m). */
export const KERB_WIDTH = 1.15;

/** Bord relevé à la distance `m`, angles arrondis sur quelques mètres. */
function rounded(points: Runoff['points'], column: 1 | 2, m: number): number {
  const read = (x: number) => {
    const i = points.findIndex((p) => p[0] >= x);
    if (i <= 0) return points[i ? points.length - 1 : 0][column];
    const [a, b] = [points[i - 1], points[i]];
    return mix(a[column], b[column], (x - a[0]) / (b[0] - a[0]));
  };
  const reach = Math.min(4, m - points[0][0], points[points.length - 1][0] - m);
  return reach > 0.01 ? (read(m - reach) + 2 * read(m) + read(m + reach)) / 4 : read(m);
}

/** Abords de la piste, en mètres depuis l'axe : dessinés par realWorld, ressentis par drive. */
export function trackEdges({ index, step, trackHeight, groundHeight }: Track, decor: Decor) {
  /** Largeur libre entre l'axe de la piste et le rail (m). */
  const freeWidth = (u: number, side: number) => {
    const x = index(u) / 4;
    const i = Math.floor(x);
    const n = decor.free.length / 2;
    const column = side > 0 ? 1 : 0;
    return mix(decor.free[(i % n) * 2 + column], decor.free[((i + 1) % n) * 2 + column], x - i);
  };

  /** Dégagements, positions en `u` ; `inner` et `outer` : écarts à l'axe (m), selon l'avancée de 0 à 1. */
  const runoffs = RUNOFFS.map(({ kind, side, points }) => {
    const [first, last] = [points[0][0], points[points.length - 1][0]];
    return {
      kind,
      side,
      from: first / step,
      to: last / step,
      inner: (k: number) => HALF_WIDTH + rounded(points, 1, mix(first, last, k)),
      outer: (k: number) => HALF_WIDTH + rounded(points, 2, mix(first, last, k)),
    };
  });

  const fromTop = [...runoffs].reverse();

  /** Ce qu'il y a au bord de la piste à cet endroit. `offset` : écart à l'axe, positif à droite. */
  const surfaceAt = (u: number, offset: number): 'gravel' | 'paved' | 'grass' => {
    const away = Math.abs(offset);
    const top = fromTop.find(({ side, from, to, inner, outer }) => {
      const k = index(u - from) / (to - from);
      return offset * side > 0 && k <= 1 && away >= inner(k) && away < outer(k);
    });
    if (!top) return 'grass';
    return top.kind === 'gravel' ? 'gravel' : 'paved';
  };

  /** Hauteur du sol à `offset` mètres de l'axe : la piste, puis le terrain. */
  const heightAt = (u: number, offset: number, x: number, z: number) => {
    const away = smoothstep(7.5, 13, Math.abs(offset));
    return away ? mix(trackHeight(u), groundHeight(x / M, z / M), away) : trackHeight(u);
  };

  return { freeWidth, runoffs, surfaceAt, heightAt };
}

export type TrackEdges = ReturnType<typeof trackEdges>;

/** Passages d'une passerelle [ax, az, bx, bz] au-dessus de la piste : position sur le tour, et écart à son milieu (m). */
export function crossings({ path }: Track, [ax, az, bx, bz]: number[]) {
  const length = Math.hypot(bx - ax, bz - az);
  const [dx, dz] = [(bx - ax) / length, (bz - az) / length];
  const local = path.map(([x, z]) => {
    const [px, pz] = [x * M - (ax + bx) / 2, z * M - (az + bz) / 2];
    return { along: px * dx + pz * dz, across: pz * dx - px * dz };
  });
  return local.flatMap((a, i) => {
    const b = local[(i + 1) % N];
    if (a.across * b.across > 0 || a.across === b.across) return [];
    const k = a.across / (a.across - b.across);
    const along = mix(a.along, b.along, k);
    return Math.abs(along) < length / 2 ? [{ u: i + k, along }] : [];
  });
}

/** Distances (m) où la droite partant de `from` dans la direction `towards` coupe les barrières ; négatives derrière elle. */
export function railsAcross(rails: number[][], [x, z]: [number, number], [dx, dz]: [number, number]): number[] {
  const out: number[] = [];
  for (const l of rails) {
    for (let i = 0; i + 3 < l.length; i += 2) {
      const [ax, az] = [l[i] - x, l[i + 1] - z];
      const [ex, ez] = [l[i + 2] - l[i], l[i + 3] - l[i + 1]];
      const cross = dx * ez - dz * ex;
      if (Math.abs(cross) < 1e-6) continue;
      const along = (ax * dz - az * dx) / cross;
      if (along >= 0 && along <= 1) out.push((ax * ez - az * ex) / cross);
    }
  }
  return out;
}

/** Un point (x, z), en mètres, est-il hors du circuit, avec une barrière entre lui et la piste ? */
export function offTrack({ path }: Track, rails: number[][]) {
  return (x: number, z: number) => {
    let best = Infinity;
    let towards: [number, number] = [0, 0];
    for (let i = 0; i < N; i += 4) {
      const [dx, dz] = [path[i][0] * M - x, path[i][1] * M - z];
      const d = Math.hypot(dx, dz);
      if (d < best) [best, towards] = [d, [dx / d, dz / d]];
    }
    return railsAcross(rails, [x, z], towards).some((d) => d > 0 && d < best);
  };
}

/** Piles d'une passerelle : derrière les barrières de part et d'autre de la piste, puis au milieu des longues travées. */
export function piersOf([ax, az, bx, bz]: number[], over: { along: number }[], rails: number[][]): number[] {
  const length = Math.hypot(bx - ax, bz - az);
  const walls = railsAcross(rails, [(ax + bx) / 2, (az + bz) / 2], [(bx - ax) / length, (bz - az) / length]);
  const beside = over
    .flatMap(({ along }) => [-1, 1].map((side) => {
      const barrier = Math.min(...walls.map((wall) => (wall - along) * side).filter((d) => d > HALF_WIDTH));
      return along + side * Math.max(10.6, barrier < 30 ? barrier + 1.2 : 0);
    }))
    .sort((a, b) => a - b);
  const inside = beside.filter((at) => Math.abs(at) < length / 2 - 4);
  const spans = inside.slice(1).flatMap((at, i) => {
    const overTrack = over.some(({ along }) => along > inside[i] && along < at);
    return at - inside[i] > 34 && !overTrack ? [(at + inside[i]) / 2] : [];
  });
  return [...inside, ...spans];
}

/** Un mur de normale `out`, dont le milieu est en (x, z) mètres, donne-t-il sur la piste ? */
export function facesTrack({ path }: Track) {
  return (x: number, z: number, out: [number, number, number]) => {
    let best = Infinity;
    let facing = 0;
    for (let i = 0; i < N; i += 6) {
      const [dx, dz] = [path[i][0] * M - x, path[i][1] * M - z];
      const d = Math.hypot(dx, dz);
      if (d >= best) continue;
      best = d;
      facing = (dx * out[0] + dz * out[2]) / d;
    }
    return best < 70 && facing > 0.6;
  };
}

/** Peint l'emprise au sol, en mètres, de ce qui assombrit le terrain autour de lui (voir bakeOcclusion). */
export function drawFootprints(ctx: CanvasRenderingContext2D, { rails, build, stands, trees }: Pick<Decor, 'rails' | 'build' | 'stands' | 'trees'>): void {
  const trace = (points: number[]) => {
    for (let i = 0; i < points.length; i += 2) ctx[i ? 'lineTo' : 'moveTo'](points[i], points[i + 1]);
  };
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  rails.forEach(trace);
  ctx.stroke();
  for (const { p } of build) {
    ctx.beginPath();
    trace(p);
    ctx.fill();
  }
  for (const { x, z, l, d, a } of stands) {
    const [c, e] = [Math.cos(a) / 2, Math.sin(a) / 2];
    ctx.beginPath();
    trace([[1, 1], [1, -1], [-1, -1], [-1, 1]].flatMap(([i, j]) => [x + c * d * i - e * l * j, z + e * d * i + c * l * j]));
    ctx.fill();
  }
  ctx.beginPath();
  for (let i = 0; i < trees.length; i += 3) {
    const radius = trees[i + 2] * 0.24;
    ctx.moveTo(trees[i] + radius, trees[i + 1]);
    ctx.arc(trees[i], trees[i + 1], radius, 0, Math.PI * 2);
  }
  ctx.fill();
}
