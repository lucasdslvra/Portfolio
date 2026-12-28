import { TRACK_LENGTH_M } from '../circuit';
import { gearRanges, litLeds, frameAt, type Telemetry } from '../telemetry';

export type LapFrame = {
  speed: number;
  throttle: number;
  brake: number;
  gear: number;
  distance: number;
  /** LED de régime allumées, de 0 à 12. */
  leds: number;
};

/** Retard de la télémétrie sur l'image de la vidéo (s), mesuré aux passages de rapport affichés au tableau de bord. */
const TELEMETRY_LAG = 0.09;
/** Fin du tour raccordée en douceur au début, quand la lecture boucle (s). */
const SEAM = 0.3;

/** Nombre de relevés de part et d'autre sur lesquels l'écart à la distance relevée est moyenné (deux secondes et demie). */
const DRIFT_REACH = 110;

/**
 * Distances relues sans à-coup, pour un tour qui boucle. Les instants relevés sont irréguliers : d'un relevé au
 * suivant, la distance avance jusqu'à deux fois trop vite ou trop lentement. On suit donc la vitesse affichée, et
 * l'écart à la distance relevée n'est rattrapé qu'en moyenne.
 */
function steadyDistances(samples: Telemetry['samples'], duration: number): Telemetry['samples'] {
  const n = samples.length;
  let run = 0;
  const driven = samples.map((s, i) => {
    if (i) run += ((s.speed + samples[i - 1].speed) / 7.2) * (s.t - samples[i - 1].t);
    return run;
  });
  const [first, last] = [samples[0], samples[n - 1]];
  const lap = run + ((first.speed + last.speed) / 7.2) * (first.t + duration - last.t);
  let drift = samples.map((s, i) => (s.distance ?? 0) - driven[i]);
  for (let pass = 0; pass < 2; pass++) {
    const sums = [0];
    for (let i = -DRIFT_REACH; i < n + DRIFT_REACH; i++) {
      const laps = Math.floor(i / n);
      sums.push(sums[sums.length - 1] + drift[i - laps * n] + laps * (TRACK_LENGTH_M - lap));
    }
    drift = drift.map((_, i) => (sums[i + 2 * DRIFT_REACH + 1] - sums[i]) / (2 * DRIFT_REACH + 1));
  }
  return samples.map((s, i) => ({ ...s, distance: driven[i] + drift[i] }));
}

/** Télémétrie du tour complet, lue à n'importe quel instant. */
export function buildLap(telemetry: Telemetry) {
  const { samples } = telemetry;
  const duration = telemetry.lapTime ?? samples[samples.length - 1].t;
  const ranges = gearRanges(telemetry);
  const steady = steadyDistances(samples.filter((s) => s.t < duration - SEAM), duration);
  /** Le tour, suivi du début du tour suivant : la voiture passe la ligne sans à-coup. */
  const looped: Telemetry = {
    ...telemetry,
    samples: [
      ...steady,
      ...steady
        .filter((s) => s.t >= TELEMETRY_LAG && s.t < 1)
        .map((s) => ({ ...s, t: s.t + duration, distance: (s.distance ?? 0) + TRACK_LENGTH_M })),
    ],
  };
  return {
    samples,
    duration,
    topSpeed: Math.max(...samples.map((s) => s.speed)),
    at(time: number): LapFrame {
      const frame = frameAt(looped, time + TELEMETRY_LAG);
      return {
        speed: frame.speed,
        throttle: frame.throttle,
        brake: frame.brake,
        gear: frame.gear ?? 0,
        distance: (frame.distance ?? 0) % TRACK_LENGTH_M,
        leds: litLeds(frame, telemetry, ranges),
      };
    },
    /** Chrono au passage d'une distance (m). */
    timeAt(distance: number): number {
      return samples.find((s) => (s.distance ?? 0) >= distance)?.t ?? duration;
    },
  };
}

export type Lap = ReturnType<typeof buildLap>;

/** La télémétrie est au freinage à partir de cette pression (feux stop, barres rouges). */
export const BRAKING = 0.08;

/** Couleurs des LED de régime : vertes, jaunes puis rouges. */
export function ledColor(i: number): string {
  if (i < 5) return '#2bb75c';
  return i < 9 ? '#f2c200' : '#e5322b';
}
