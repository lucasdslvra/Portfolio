import { TRACK_LENGTH_M } from '../circuit';
import { BRAKING, type Lap } from './lapData';
import { mix } from './math';

/** Virage d'un projet, vu de la voiture de l'accueil (mètres de télémétrie). */
export type RoamCorner = { from: number; to: number; apex: number };

/** La voiture lancée vers un virage se pose un peu avant la corde, pour le prendre sous les yeux du visiteur. */
const RUN_UP = 90;
/** Marge après le début du clip (m) : le replay démarre un peu avant que la voiture n'arrive. */
const CLIP_LEAD = 25;
/** Accélération, freinage et vitesse de pointe d'une course vers un virage (m/s², m/s) : le tour entier en 2 s. */
const RUSH_PACE = 6000;
const RUSH_TOP_SPEED = 4200;

/** Distance à parcourir dans le sens de la piste. */
const forward = (from: number, to: number) => (((to - from) % TRACK_LENGTH_M) + TRACK_LENGTH_M) % TRACK_LENGTH_M;

/**
 * Voiture de l'accueil : elle tourne au rythme de la télémétrie, et file jusqu'au virage d'un projet
 * quand on le survole. Elle roule toujours dans le sens de la piste et repart de là où elle est.
 */
export function createRoam(lap: Lap, corners: RoamCorner[]) {
  const entries = corners.map(({ from, apex }) => Math.max(from + CLIP_LEAD, apex - RUN_UP));
  /** Chrono de la voiture dans le tour (s). */
  let time = 0;
  let distance = lap.at(0).distance;
  let braking = false;
  let rush: { goal: number; speed: number } | null = null;

  /** La voiture est dans le virage, entre son entrée et la fin du secteur. */
  const isIn = (i: number) => forward(entries[i], distance) <= corners[i].to - entries[i];
  const left = () => (rush ? forward(distance, entries[rush.goal]) : 0);
  const settle = (at: number) => {
    rush = null;
    time = at;
    const frame = lap.at(time);
    distance = frame.distance;
    braking = frame.brake > BRAKING;
  };

  return {
    distance: () => distance,
    time: () => time,
    isBraking: () => braking,
    isRushing: () => rush !== null,
    /** Temps restant avant l'arrivée au virage visé (s), estimé sur le freinage ; 0 si la voiture y est. */
    arrivesIn: () => Math.sqrt((2 * left()) / RUSH_PACE),
    /** Chrono du tour à l'entrée d'un virage. */
    entryTime: (i: number) => lap.timeAt(entries[i]),
    /** Virage dont la voiture parcourt le secteur, −1 entre deux projets. */
    corner: () => corners.findIndex(({ from, to }) => distance >= from && distance <= to),
    /** Lance la voiture vers un virage, sauf si elle y est déjà. */
    rushTo(goal: number) {
      if (rush?.goal === goal) return;
      if (isIn(goal)) settle(rush ? lap.timeAt(distance) : time);
      else rush = { goal, speed: rush?.speed ?? 0 };
    },
    /** Cale la voiture sur un chrono du tour. */
    settle,
    advance(dt: number) {
      if (!rush) {
        settle((time + dt) % lap.duration);
        return;
      }
      const remaining = left();
      const cruising = lap.at(lap.timeAt(entries[rush.goal])).speed / 3.6;
      const limit = Math.sqrt(2 * RUSH_PACE * remaining) + cruising;
      const speed = Math.min(rush.speed + RUSH_PACE * dt, limit, RUSH_TOP_SPEED);
      braking = speed === limit;
      const step = mix(rush.speed, speed, 0.5) * dt;
      rush.speed = speed;
      if (step >= remaining) settle(lap.timeAt(entries[rush.goal]));
      else distance = (distance + step) % TRACK_LENGTH_M;
    },
  };
}
