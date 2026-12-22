import { formatDelta, formatLapTime, plural } from '../format';
import type { Gearbox } from '../telemetry';
import { createDrive } from './drive';
import type { DriveSound } from './driveSound';
import { trackEdges } from './edges';
import type { Lap, LapFrame } from './lapData';
import type { Track } from './track';
import type { Decor } from './types';

/** Touches par position physique : ZQSD sur un clavier français, WASD ailleurs. */
const KEYS: Record<string, 'throttle' | 'brake' | 'left' | 'right'> = {
  ArrowUp: 'throttle',
  KeyW: 'throttle',
  ArrowDown: 'brake',
  KeyS: 'brake',
  Space: 'brake',
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
};

/** Place de la voiture au départ : quelques mètres avant la ligne. */
const GRID_M = -8;
/** Écart entre deux feux, puis attente feux allumés (s). */
const LIGHT_STEP = 0.45;
const HOLD_MIN = 0.4;
const HOLD_SPREAD = 0.9;
/** Durée d'affichage du résultat d'un tour (s). */
const RESULT_TIME = 9;

type Options = {
  get: (name: string) => HTMLElement;
  track: Track;
  decor: Decor;
  gearbox: Gearbox;
  lap: Lap;
  sound: DriveSound;
  /** La voiture vient d'être déplacée : la caméra se replace d'un coup. */
  onCut: () => void;
};

/**
 * Tour conduit par le visiteur : feux de départ, commandes au clavier, chrono et comparaison au record.
 * La physique est dans drive.ts, le rendu dans race.ts.
 */
export function createDriveSession({ get, track, decor, gearbox, lap, sound, onCut }: Options) {
  const drive = createDrive(track, trackEdges(track, decor), gearbox);
  const lights = get('lights');
  const lamps = Array.from(lights.children) as HTMLElement[];
  const hint = get('hint');
  const result = get('result');
  const best = get('best');
  const pressed = new Set<string>();

  let active = false;
  /** Temps écoulé depuis l'allumage du premier feu, et instant de l'extinction (s). */
  let countdown = 0;
  let go = 0;
  /** Feux allumés. */
  let lit = 0;
  let time = 0;
  let laps = 0;
  let bestTime = Infinity;
  let resultLeft = 0;

  const holds = (action: string) => Array.from(pressed).some((code) => KEYS[code] === action);
  const finishLap = () => {
    const exits = drive.takeExits();
    const gap = time - lap.duration;
    result.textContent = [
      `Ton tour : ${formatLapTime(time)}`,
      gap < 0 ? `tu bats mon record de ${formatDelta(-gap)}` : `à ${formatDelta(gap)} de mon record`,
      ...(exits ? [plural(exits, 'sortie de piste', 'sorties de piste')] : []),
    ].join(' · ');
    result.hidden = false;
    resultLeft = RESULT_TIME;
    if (time < bestTime) {
      bestTime = time;
      best.textContent = formatLapTime(time);
      best.parentElement?.removeAttribute('hidden');
    }
    time = 0;
    laps += 1;
  };

  /** Envoie l'image au moteur sonore, puis la renvoie à l'affichage. */
  const heard = (frame: LapFrame, dt: number, held: boolean): LapFrame => {
    sound.update({ ...frame, ...drive.feel(), throttle: Number(holds('throttle')), held }, dt);
    return frame;
  };

  const restart = () => {
    drive.reset(GRID_M);
    countdown = time = laps = resultLeft = lit = 0;
    go = LIGHT_STEP * lamps.length + HOLD_MIN + Math.random() * HOLD_SPREAD;
    lights.hidden = hint.hidden = false;
    result.hidden = true;
    onCut();
  };

  return {
    isActive: () => active,
    start() {
      active = true;
      pressed.clear();
      sound.start();
      restart();
    },
    stop() {
      active = false;
      sound.stop();
      pressed.clear();
      lights.hidden = hint.hidden = result.hidden = true;
    },
    restart,
    recover() {
      drive.recover();
      onCut();
    },
    /** Plus aucune touche enfoncée : la fenêtre a perdu le clavier. */
    release: () => pressed.clear(),
    /** Onglet masqué. */
    sleep() {
      pressed.clear();
      sound.sleep();
    },
    mute: sound.mute,
    /** Traite une touche de conduite ; renvoie faux si elle ne sert pas ici. */
    press(code: string, down: boolean): boolean {
      if (!(code in KEYS)) return false;
      if (down) pressed.add(code);
      else pressed.delete(code);
      return true;
    },
    /** Chrono du tour en cours (s). */
    time: () => time,
    lit: () => lit,
    pose: drive.pose,
    /** Avance d'une image et renvoie la télémétrie à afficher. */
    advance(dt: number): LapFrame {
      if (countdown < go) {
        countdown += dt;
        lit = countdown < go ? Math.min(Math.floor(countdown / LIGHT_STEP), lamps.length) : 0;
        lamps.forEach((lamp, i) => {
          lamp.dataset.on = String(i < lit);
        });
        lights.hidden = countdown >= go;
        return heard(drive.frame(), dt, true);
      }
      const steer = Number(holds('right')) - Number(holds('left'));
      drive.advance(dt, { throttle: Number(holds('throttle')), brake: Number(holds('brake')), steer }, (seconds) => {
        time += seconds;
        if (drive.laps() > laps) finishLap();
      });
      if (!hint.hidden && time > 6) hint.hidden = true;
      if (resultLeft > 0) {
        resultLeft -= dt;
        if (resultLeft <= 0) result.hidden = true;
      }
      return heard(drive.frame(), dt, false);
    },
  };
}

export type DriveSession = ReturnType<typeof createDriveSession>;
