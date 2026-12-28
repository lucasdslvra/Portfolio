import { clamp, mix, smoothstep } from './math';
import { M, N, type Track } from './track';
import type { Decor } from './types';

/** Demi-largeur de la piste (m). */
export const HALF_WIDTH = 6.5;
/** Largeur d'un vibreur (m). */
export const KERB_WIDTH = 1.15;

/** Bac à graviers à l'extérieur d'un virage ; `outer` : écart de son bord au rail, le long du bac (0 à 1). */
export type GravelBed = { from: number; to: number; side: number; inner: number; outer: (k: number) => number };

/** Abords de la piste, en mètres depuis l'axe : dessinés par realWorld, ressentis par drive. */
export function trackEdges({ bends, index, step, trackHeight, groundHeight }: Track, decor: Decor) {
  /** Largeur libre entre l'axe de la piste et le rail (m). */
  const freeWidth = (u: number, side: number) => {
    const x = index(u) / 4;
    const i = Math.floor(x);
    const n = decor.free.length / 2;
    const column = side > 0 ? 1 : 0;
    return mix(decor.free[(i % n) * 2 + column], decor.free[((i + 1) % n) * 2 + column], x - i);
  };

  const beds = bends
    .filter((b) => b.peak > 1 / 150)
    .map((b): GravelBed => {
      const slow = b.peak > 1 / 90;
      const from = b.start - (slow ? 34 : 10) / step;
      const to = b.end + (slow ? 38 : 20) / step;
      const length = (to - from) * step;
      const side = -b.side;
      const inner = HALF_WIDTH + 4;
      const outer = (k: number) => {
        const room = Math.min(freeWidth(mix(from, to, k), side) - HALF_WIDTH - 5.4, 34);
        return inner + Math.max(0.02, room * smoothstep(0, 26, Math.min(k, 1 - k) * length));
      };
      return { from, to, side, inner, outer };
    });

  /** La position est-elle dans un bac à graviers ? `offset` : écart à l'axe, positif à droite. */
  const inGravel = (u: number, offset: number) =>
    beds.some(({ from, to, side, inner, outer }) => {
      if (offset * side < inner) return false;
      const k = index(u - from) / (to - from);
      return k <= 1 && offset * side < outer(clamp(k));
    });

  /** Hauteur du sol à `offset` mètres de l'axe : la piste, puis le terrain. */
  const heightAt = (u: number, offset: number, x: number, z: number) => {
    const away = smoothstep(8, 19, Math.abs(offset));
    return away ? mix(trackHeight(u), groundHeight(x / M, z / M) + 0.07, away) : trackHeight(u);
  };

  return { freeWidth, beds, inGravel, heightAt };
}

export type TrackEdges = ReturnType<typeof trackEdges>;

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
