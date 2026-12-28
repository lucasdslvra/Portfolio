import { versioned } from '../assets';
import { CORNERS } from '../circuit';
import { formatMonthYear } from '../format';
import { HOT_LAP } from '../lap';
import type { ProjectSummary } from '../types';
import type { CarAssets, SceneData } from './types';

const car = (suffix: string): CarAssets => ({
  mesh: versioned(`/3d/car${suffix}.bin`),
  body: versioned(`/3d/car-body${suffix}.webp`),
  trim: versioned(`/3d/car-trim${suffix}.webp`),
  surface: versioned('/3d/car-mr.webp'),
});

/** Données de la scène 3D de l'accueil, préparées au build. */
export function getSceneData(projects: ProjectSummary[]): SceneData {
  return {
    record: HOT_LAP.record,
    assets: {
      telemetry: versioned(HOT_LAP.telemetry),
      decor: versioned('/3d/decor.json'),
      terrain: versioned('/3d/terrain.json'),
      engine: versioned('/3d/moteur.mp3'),
      sky: versioned('/3d/ciel.webp'),
      skyLite: versioned('/3d/ciel-lite.webp'),
      car: car(''),
      carLite: car('-lite'),
    },
    projects: projects.map((project) => {
      const corner = CORNERS.find((c) => c.id === project.corner.id);
      if (!corner) throw new Error(`[scène 3D] virage « ${project.corner.id} » inconnu`);
      const [from, to] = corner.distance;
      return {
        slug: project.slug,
        title: project.title,
        meta: `${project.categoryLabel} · ${formatMonthYear(project.date)}`,
        short: project.short,
        corner: { id: corner.id, name: corner.name, turn: corner.turn },
        from,
        to,
        clip: project.onboard?.clip,
        clipWebm: project.onboard?.clipWebm,
        poster: project.onboard?.poster,
        shots: project.shots,
      };
    }),
  };
}
