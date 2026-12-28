import type { CornerId } from '../circuit';

/** Un projet tel que la scène 3D en a besoin (données sérialisables, préparées côté serveur). */
export type SceneProject = {
  slug: string;
  title: string;
  /** « Projet perso · septembre 2026 » */
  meta: string;
  short: string;
  corner: { id: CornerId; name: string; turn: string };
  /** Secteur du clip, en mètres depuis la ligne de chronométrage. */
  from: number;
  to: number;
  clip?: string;
  clipWebm?: string;
  poster?: string;
  /** Captures dressées à côté de l'écran géant (une ou deux). */
  shots: string[];
};

export type SceneAssets = {
  telemetry: string;
  decor: string;
  terrain: string;
  /** Boucles du moteur pour la conduite au clavier. */
  engine: string;
  /** Ciel HDRI du hot lap, chargé avec le circuit à l'échelle 1. */
  sky: string;
  skyLite: string;
  car: CarAssets;
  carLite: CarAssets;
};

export type CarAssets = { mesh: string; body: string; trim: string; surface: string };

export type SceneData = {
  projects: SceneProject[];
  assets: SceneAssets;
  /** Temps au tour affiché, « 1:40.225 ». */
  record: string;
};

/**
 * Décor relevé sur la carte (OpenStreetMap via Overture Maps), en mètres dans le repère du circuit.
 * Les listes de points sont à plat : [x, z, x, z…].
 */
export type Decor = {
  /** Altitude de la piste (cm au-dessus de 200 m), 600 points répartis sur le tour. */
  track: number[];
  stands: { n: string; x: number; z: number; l: number; d: number; a: number }[];
  build: { h: number; pit: 0 | 1; p: number[] }[];
  rails: number[][];
  /** Largeur libre jusqu'au rail, à gauche puis à droite, 600 points répartis sur le tour. */
  free: number[];
  bridges: [number, number, number, number][];
  ways: [number, number[]][];
  /** [x, z, hauteur, x, z, hauteur…] */
  trees: number[];
};

/** Réglages communs selon l'appareil. */
export type Quality = {
  /** Version allégée (mobile, tablette). */
  lite: boolean;
  anisotropy: number;
};
