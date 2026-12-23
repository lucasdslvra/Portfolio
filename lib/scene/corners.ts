import type { CornerId } from '../circuit';
import type { Pt } from './math';

/**
 * Mise en scène de chaque virage.
 * apex : point du replay où se place la caméra (m de télémétrie), en général le plus lent du virage.
 * out  : direction, vue de dessus, où se dresse l'écran géant : vers l'extérieur de la piste, là où
 *        ni une autre portion du circuit ni les captures (à droite de l'écran) ne se gênent.
 * Les virages encore libres ont une valeur de départ, à ajuster quand un projet s'y installe.
 */
export const CORNER_STAGE: Record<CornerId, { apex: number; out: Pt }> = {
  'grande-courbe': { apex: 400, out: [-0.5, -0.87] },
  estoril: { apex: 775.6, out: [0.62, -0.78] },
  golf: { apex: 1180, out: [0.83, 0.56] },
  adelaide: { apex: 1800.9, out: [-0.1, 1] },
  nurburgring: { apex: 2330, out: [0.9, 0.45] },
  '180': { apex: 2669.9, out: [0.05, -1] },
  imola: { apex: 3230, out: [-0.6, -0.8] },
  'chateau-deau': { apex: 3561.7, out: [-0.72, 0.7] },
  lycee: { apex: 4214.6, out: [-0.6, -0.8] },
  'complexe-lycee': { apex: 4314.6, out: [-0.35, -0.94] },
};
