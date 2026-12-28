import { TRACK_LENGTH_M } from '../circuit';
import { LED_COUNT, LED_START_RPM, type Gearbox } from '../telemetry';
import { HALF_WIDTH, KERB_WIDTH, type TrackEdges } from './edges';
import type { LapFrame } from './lapData';
import { clamp, mix, smoothstep, wrapAngle } from './math';
import { M, N, type Track } from './track';

/** Commandes du pilote : pédales de 0 à 1, volant de −1 (gauche) à 1 (droite). */
export type DriveInput = { throttle: number; brake: number; steer: number };

/** Pose d'une voiture sur le circuit à l'échelle 1 (m, radians). */
export type CarPose = {
  position: [number, number, number];
  heading: number;
  pitch: number;
  /** Courbure suivie, positive à droite (1/m). */
  curvature: number;
  u: number;
  /** 1 dans le sens de la course, −1 à contresens. */
  along: number;
  /** Distance parcourue par les roues (m). */
  rolled: number;
  /** Secousses : vibreurs, herbe, graviers (0 à 1). */
  rough: number;
};

/** Pas de calcul de la physique (s) : le même résultat quelle que soit la fluidité. */
const STEP = 1 / 120;
/** Demi-largeur de la voiture (m). */
const HALF_CAR = 1;
const HALF_LENGTH = 2.3;
/** Temps minimal entre deux passages de rapport (s). */
const SHIFT_TIME = 0.18;
/** Distance gardée entre la carrosserie et l'axe du rail (m) : demi-épaisseur des murs de pneus et arrondi du relevé. */
const RAIL_MARGIN = 0.6;
const GRAVITY = 9.81;

/* Performances calées sur la télémétrie du tour : accélérations et freinages relevés de 50 à 249 km/h. */
const POWER = 224;
const TRACTION = 8;
const DRAG = 0.00042;
const BRAKES = 15.3;
const BRAKES_AERO = 0.00065;
const GRIP = 17.5;
const GRIP_AERO = 0.003;
/** Rayon de braquage le plus court (m). */
const TIGHTEST = 8.5;

/**
 * Voiture conduite par le visiteur. Modèle volontairement simple : elle suit ses roues avant tant que
 * l'adhérence le permet, élargit au-delà, et perd du temps dans l'herbe, les graviers et contre les rails.
 */
export function createDrive(track: Track, edges: TrackEdges, box: Gearbox) {
  const { path, at, dir, index, step } = track;
  let x = 0;
  let z = 0;
  let heading = 0;
  let speed = 0;
  let steer = 0;
  let curvature = 0;
  let u = 0;
  let offset = 0;
  let rolled = 0;
  let travelled = 0;
  let gear = 1;
  /** Temps depuis le dernier passage de rapport (s). */
  let engaged = 0;
  let rough = 0;
  let rest = 0;
  let off = false;
  let slip = 0;
  /** Choc le plus fort contre un rail depuis la dernière lecture (0 à 1). */
  let hit = 0;
  let exits = 0;
  let pedals = { throttle: 0, brake: 0 };

  /** Un rapport à la fois, aux vitesses où je les passe ; plus tôt en descente si on ne freine pas. */
  const changeGear = (braking: boolean) => {
    const kmh = Math.abs(speed) * 3.6;
    engaged += STEP;
    if (engaged < SHIFT_TIME) return;
    const highest = box.up.get(gear - 1) ?? 0;
    const slowest = braking ? Math.min(box.down.get(gear) ?? 0, highest) * 0.96 : highest * 0.8;
    if (gear < box.top && kmh > (box.up.get(gear) ?? Infinity)) gear += 1;
    else if (gear > 1 && kmh < slowest) gear -= 1;
    else return;
    engaged = 0;
  };

  /** Retrouve la position sur le tour, en cherchant autour de la précédente. */
  const locate = () => {
    let best = Infinity;
    let nearest = Math.round(u);
    for (let i = nearest - 14, end = nearest + 14; i <= end; i++) {
      const p = path[index(i)];
      const d = (p[0] * M - x) ** 2 + (p[1] * M - z) ** 2;
      if (d < best) {
        best = d;
        nearest = i;
      }
    }
    const p = path[index(nearest)];
    const t = dir(path, nearest);
    const next = nearest + clamp(((x - p[0] * M) * t[0] + (z - p[1] * M) * t[1]) / step, -1, 1);
    travelled += (next - u) * step;
    u = next;
    const q = at(path, u);
    const n = dir(path, u);
    offset = -n[1] * (x - q[0] * M) + n[0] * (z - q[1] * M);
    return Math.atan2(n[1], n[0]);
  };

  const tick = ({ throttle, brake, steer: wanted }: DriveInput) => {
    // Le volant revient plus vite qu'il ne tourne.
    const turning = wanted !== 0 && wanted * steer >= 0;
    steer += clamp(wanted - steer, -STEP * (turning ? 3 : 6), STEP * (turning ? 3 : 6));

    const outside = smoothstep(HALF_WIDTH + KERB_WIDTH - 0.4, HALF_WIDTH + KERB_WIDTH + HALF_CAR, Math.abs(offset));
    const under = outside ? edges.surfaceAt(u, offset) : 'paved';
    const gravel = under === 'gravel';
    // Un dégagement goudronné ou peint accroche comme la piste.
    const dirt = under === 'paved' ? 0 : outside;
    const surface = mix(1, gravel ? 0.42 : 0.52, dirt);
    const v = Math.abs(speed);
    const v2 = Math.max(v * v, 1);

    // Au volant tourné à fond, on demande un peu plus que l'adhérence disponible.
    const grip = (GRIP + GRIP_AERO * v2) * surface;
    const demand = steer * Math.min(1 / TIGHTEST, (1.06 * grip) / v2);
    const left = grip * Math.sqrt(1 - (0.6 * brake) ** 2);
    curvature = clamp(demand, -left / v2, left / v2);
    slip = dirt ? 0 : clamp(((Math.abs(demand) * v2) / left - 0.98) / 0.2);

    let force = throttle * Math.min(TRACTION * mix(1, 0.5, dirt), POWER / Math.max(v, 8));
    const slope = track.trackHeight(u + 2) - track.trackHeight(u - 2);
    force -= (GRAVITY * slope) / (4 * step);
    let resistance = 0.2 + DRAG * v2 + 1.3 * ((curvature * v2) / grip) ** 2 + dirt * (gravel ? 3 + 0.1 * v : 2.4);
    if (!throttle) resistance += 1.6;
    if (brake && speed > 0) resistance += brake * (BRAKES + BRAKES_AERO * v2) * surface;
    speed += force * STEP;
    speed -= clamp(speed, -resistance * STEP, resistance * STEP);
    // À l'arrêt, le frein enclenche la marche arrière.
    if (brake && !throttle && speed <= 0.01) speed = Math.max(speed - (4 + resistance) * STEP, -6);

    changeGear(brake > 0);

    heading += speed * curvature * STEP;
    x += Math.cos(heading) * speed * STEP;
    z += Math.sin(heading) * speed * STEP;
    rolled += speed * STEP;
    const road = locate();

    // Rails : la voiture glisse le long et y laisse de la vitesse.
    const side = Math.sign(offset) || 1;
    const angle = wrapAngle(heading - road);
    // De travers, ce sont les coins de la voiture qui touchent.
    const reach = HALF_CAR * Math.abs(Math.cos(angle)) + HALF_LENGTH * Math.abs(Math.sin(angle));
    const room = edges.freeWidth(u, side) - reach - RAIL_MARGIN;
    if (Math.abs(offset) > room) {
      const excess = Math.abs(offset) - room;
      x += Math.sin(road) * side * excess;
      z -= Math.cos(road) * side * excess;
      offset = side * room;
      const outwards = Math.sin(angle) * side * Math.sign(speed || 1);
      if (outwards > 0) {
        hit = Math.max(hit, clamp((outwards * v) / 14));
        speed *= 1 - Math.min(0.8, outwards * 0.9);
        heading = road + (Math.cos(angle) >= 0 ? -side * 0.02 : Math.PI + side * 0.02);
      }
      speed -= clamp(speed, -5 * STEP, 5 * STEP);
    }

    const out = Math.abs(offset) > HALF_WIDTH + KERB_WIDTH + HALF_CAR;
    if (out && !off) exits += 1;
    if (out || Math.abs(offset) < HALF_WIDTH) off = out;
    const onKerb = Math.abs(offset) > HALF_WIDTH - HALF_CAR ? 0.25 : 0;
    rough = clamp(v / 30) * Math.max(onKerb, dirt);
  };

  const place = (position: number) => {
    u = position;
    const p = at(path, u);
    const t = dir(path, u);
    x = p[0] * M;
    z = p[1] * M;
    heading = Math.atan2(t[1], t[0]);
    speed = steer = curvature = offset = rough = rest = slip = hit = 0;
    gear = 1;
    off = false;
    pedals = { throttle: 0, brake: 0 };
  };

  return {
    /** Pose la voiture à l'arrêt, `distance` mètres après la ligne (négatif : avant), et remet le tour à zéro. */
    reset(distance: number) {
      place(distance / step);
      travelled = distance;
      rolled = 0;
      exits = 0;
    },
    /** Remet la voiture au milieu de la piste, à l'endroit où elle est. */
    recover: () => place(u),
    /** Avance de `dt` secondes ; `onStep` est appelé à chaque pas de calcul. */
    advance(dt: number, input: DriveInput, onStep: (seconds: number) => void) {
      pedals = { throttle: input.throttle, brake: input.brake };
      for (rest += dt; rest >= STEP; rest -= STEP) {
        tick(input);
        onStep(STEP);
      }
    },
    /** Tours complets depuis la ligne. */
    laps: () => Math.floor(travelled / (N * step)),
    /** Sorties de piste depuis la dernière lecture. */
    takeExits() {
      const count = exits;
      exits = 0;
      return count;
    },
    /** Ce que la voiture subit, pour le son. */
    feel() {
      const felt = { slip, rough, hit };
      hit = 0;
      return felt;
    },
    frame(): LapFrame {
      const kmh = Math.abs(speed) * 3.6;
      const rpm = kmh * (box.ratio.get(gear) ?? 0);
      const meters = track.distanceOf(index(u));
      return {
        ...pedals,
        speed: kmh,
        gear: speed < -0.1 ? -1 : gear,
        distance: meters % TRACK_LENGTH_M,
        leds: Math.round(clamp((rpm - LED_START_RPM) / (box.maxRpm - LED_START_RPM)) * LED_COUNT),
      };
    },
    pose(): CarPose {
      const y = edges.heightAt(u, offset, x, z);
      const t = dir(path, u);
      const along = Math.cos(heading) * t[0] + Math.sin(heading) * t[1];
      const slope = (track.trackHeight(u + 1.6) - track.trackHeight(u - 1.6)) / (3.2 * step);
      return { position: [x, y, z], heading, pitch: Math.atan(slope * along), curvature, u, along, rolled, rough };
    },
  };
}

export type Drive = ReturnType<typeof createDrive>;
