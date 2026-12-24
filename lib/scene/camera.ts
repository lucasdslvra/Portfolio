import * as THREE from 'three';
import { mix } from './math';

/** Demi-angle vertical de la caméra de la maquette. */
export const HALF_FOV = Math.tan((16 * Math.PI) / 180);

export type Rect = { x: number; y: number; w: number; h: number };
export type Viewport = { width: number; height: number };

/** Plan de caméra : position, point visé, décalage du cadre, brouillard et étendue des ombres. */
export type Shot = {
  position: THREE.Vector3;
  target: THREE.Vector3;
  shiftX: number;
  shiftY: number;
  fog: number;
  shadow: number;
};

type Framing = {
  target: THREE.Vector3;
  /** Angle horizontal et hauteur de la caméra (radians). */
  azimuth: number;
  elevation: number;
  /** Taille de ce qui doit tenir dans la zone libre `area` de la fenêtre (unités de la maquette). */
  width: number;
  height: number;
  area: Rect;
  fog?: number;
  shadow?: number;
};

export function frameShot(viewport: Viewport, framing: Framing): Shot {
  const { target, azimuth, elevation, width, height, area, fog = 1.7, shadow = 8 } = framing;
  const distance = (Math.max(width / area.w, height / area.h) * viewport.height) / (2 * HALF_FOV);
  const flat = Math.cos(elevation) * distance;
  return {
    position: new THREE.Vector3(
      target.x + Math.sin(azimuth) * flat,
      target.y + Math.sin(elevation) * distance,
      target.z + Math.cos(azimuth) * flat,
    ),
    target,
    shiftX: (area.x + area.w / 2) / viewport.width - 0.5,
    shiftY: (area.y + area.h / 2) / viewport.height - 0.5,
    fog: distance * fog,
    shadow,
  };
}

/**
 * Dézoom de `a` vers `b` : la distance au sujet est multipliée par le même facteur à chaque instant, pour un recul
 * régulier à l'œil. Un simple mélange partirait très vite, puis semblerait s'arrêter.
 */
export function zoomOut(a: Shot, b: Shot, k: number): Shot {
  const ratio = b.position.distanceTo(b.target) / a.position.distanceTo(a.target);
  return blendShots(a, b, Math.abs(ratio - 1) < 0.01 ? k : (ratio ** k - 1) / (ratio - 1));
}

export function blendShots(a: Shot, b: Shot, k: number): Shot {
  if (k <= 0) return a;
  if (k >= 1) return b;
  return {
    position: a.position.clone().lerp(b.position, k),
    target: a.target.clone().lerp(b.target, k),
    shiftX: mix(a.shiftX, b.shiftX, k),
    shiftY: mix(a.shiftY, b.shiftY, k),
    fog: mix(a.fog, b.fog, k),
    shadow: mix(a.shadow, b.shadow, k),
  };
}
