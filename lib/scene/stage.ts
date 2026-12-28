import * as THREE from 'three';
import { TRACK_LENGTH_M } from '../circuit';
import { canPreloadMedia } from '../intro';
import { readGearbox, type Telemetry } from '../telemetry';
import { blendShots, frameShot, HALF_FOV, zoomOut, type Rect, type Shot } from './camera';
import { buildCar } from './car';
import { BRAKING, buildLap } from './lapData';
import { createDriveSession } from './driveSession';
import { createDriveSound } from './driveSound';
import { HALF_WIDTH } from './edges';
import { createLapPlayer, type LapPlayer } from './lapPlayer';
import { clamp, ease, hump, mix, type Pt } from './math';
import { addModelTrees, buildModel, freezeModel } from './model';
import { createRace } from './race';
import { createRoam } from './roam';
import { buildStation, type Airing } from './stations';
import { buildTrack, M } from './track';
import type { Decor, Quality, SceneData, SceneProject } from './types';

/** Sous cette largeur, le texte passe sous la scène (même valeur que HomeStage.module.css). */
const NARROW = 820;
/** Téléphone (même condition que HomeStage.module.css). */
const TOUCH = `(max-width: ${NARROW}px) and (pointer: coarse)`;
/** Ordinateur (même condition que AdvanceCursor.tsx). */
const MOUSE = '(hover: hover) and (pointer: fine)';
/** Un bouton fait avancer d'étape en étape, à la place du défilement (même condition que app/globals.css). */
const GUIDED = `${TOUCH}, ${MOUSE}`;
/** Au-delà de ce saut (en sections), la caméra s'envole au lieu de suivre la piste à toute allure. */
const JUMP = 1.6;
/** Durée d'une image au-dessus de laquelle la définition baisse d'un cran (ms) : sous 45 images par seconde. */
const SLOW_FRAME = 22;

type Attachment = {
  root: HTMLElement;
  /** Étape affichée, ou étape visée quand la voiture est en route. */
  onPlace: (section: number, pace: Pace) => void;
  /** Projet à mettre en avant : la voiture entre dans son virage, ou le pointeur est sur sa pastille. */
  onPick: (index: number) => void;
  /** Le contexte WebGL est perdu : la page continue sans la 3D. */
  onLost: () => void;
};

export type StageHandle = {
  /** Survol de la liste de l'accueil : la voiture file au virage du projet, où l'écran se lève ; −1 pour le ranger. */
  peek: (index: number) => void;
  /** Projet mis en avant sur la carte de l'accueil. */
  select: (index: number) => void;
  openLap: (project?: SceneProject) => void;
  preloadLap: () => void;
  detach: () => void;
};

/** Grand déplacement : la caméra décolle du plan quitté et se pose sur le plan visé. */
type Trip = {
  from: Shot;
  car: { distance: number; scale: number };
  raised: { screen: number; cards: number }[];
  /** Tribune cachée à l'arrivée : où elle en était. */
  sunk: number;
  progress: number;
  duration: number;
  /** Le texte s'efface d'abord : la caméra attend. */
  waiting: boolean;
};

/** still : à l'étape ; moving : en route ; fast : en accéléré, sur une longue portion sans projet. */
export type Pace = 'still' | 'moving' | 'fast';

/**
 * Trajet lancé par le bouton : c'est lui qui fait défiler la page. Il rejoint vite `start`, la fin
 * de l'étape quittée (part `lead` de la durée), puis suit la route jusqu'à `to`.
 */
type Leg = { section: number; from: number; start: number; to: number; lead: number; progress: number; duration: number; pace: Pace };

type Moment = { section: number; travel: number; plan: number };

/**
 * Part du trajet vers le premier virage où la voiture de l'accueil roule encore toute seule : la section n'a pas
 * de temps d'arrêt, donc un pixel de défilement ou un arrondi de mise en page suffit à entamer le trajet.
 */
const HOME_REST = 0.06;
/** La caméra plonge vers le virage survolé quand la voiture en est à ce temps (s). */
const DIVE_AHEAD = 0.4;
/** Temps passé devant l'écran géant avant de glisser vers les captures, puis durée du glissement (s). */
const SCREEN_TIME = 6;
const GLIDE_TIME = 2.5;
/** Téléphone : hauteur à garder pour la scène, en part de la largeur, et crans de texte resserré pour y arriver. */
const SCENE_SHARE = 0.42;
const DENSEST = 4;
/**
 * Avec le bouton, les textes ne défilent pas par-dessus la scène, ils s'effacent et apparaissent sur place. Part de la
 * fenêtre à parcourir pour qu'un texte disparaisse en partant, apparaisse en arrivant, et pour que les pastilles
 * de la carte s'éteignent : avant que la caméra ne les emmène sur la liste.
 */
const TEXT_LEAVE = 0.12;
const TEXT_ENTER = 0.22;
const PINS_LEAVE = 0.05;
/** Rayon d'une pastille de la carte (px), et vide à garder autour. */
const PIN_RADIUS = 18;
const PIN_GAP = 2;
/** Hauteur de carte (px) à partir de laquelle les pastilles ont leur taille normale. */
const PIN_MAP = 210;
/** Trajet au bouton : au-delà de cette distance entre deux étapes (m), la voiture passe en accéléré. */
const FAST_FROM = 1000;
/**
 * Marge (px) pour reconnaître le début d'une section : le téléphone arrondit le défilement au pixel physique,
 * et peut s'arrêter une fraction de pixel avant l'endroit demandé.
 */
const SCROLL_SLACK = 2;
/**
 * Tribune du Complexe du Lycée, en travers derrière celle de la ligne droite : vues de l'arrivée, l'une semble
 * traverser l'autre. Elle rentre dans le sol pour ce plan-là.
 */
const STAND_BEHIND_FINISH = 'B';
/** Durée du mouvement de caméra autour du tour complet (s). */
const ORBIT_TIME = 14;
/** Attente la plus longue du premier clip une fois la voiture prête (ms). */
const FIRST_CLIP_WAIT = 1500;
/** Passé ce délai depuis l'arrivée sur la page, le circuit du hot lap attend un moment calme (ms). */
const RACE_DEADLINE = 3000;
/** Attente la plus longue des nuanceurs avant une première image (ms). */
const COMPILE_WAIT = 2000;
/** Temps laissé à un clip pour se charger avant de passer au suivant (ms). */
const CLIP_TURN = 6000;

/** Les feux de départ cachent encore la page. */
const behindLights = () => document.documentElement.dataset.intro === '';

/** Animations réduites : les écrans restent sur une image fixe. */
const stillPage = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
/** Rend la main au navigateur entre deux étapes de la construction. */
const breathe = () => wait(0);
const whenIdle = () =>
  new Promise<void>((resolve) => {
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(() => resolve(), { timeout: 4000 });
    else window.setTimeout(resolve, 200);
  });

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} : ${response.status}`);
  return response.json() as Promise<T>;
}

let shared: Promise<Stage> | null = null;

/** La scène est construite une seule fois : revenir sur l'accueil la retrouve prête. */
export function loadStage(data: SceneData): Promise<Stage> {
  shared ??= createStage(data).catch((error) => {
    shared = null;
    throw error;
  });
  return shared;
}

type Stage = {
  attach: (attachment: Attachment) => StageHandle;
  /** Voiture prête à dessiner et premier virage chargé : les feux de départ peuvent s'éteindre. */
  settled: Promise<unknown>;
};

/**
 * Accueil en 3D : une maquette blanche de Magny-Cours, parcourue au défilement.
 * Une étape par section : accueil, un virage par projet, le tour, l'arrivée. Dans une section,
 * la caméra tient un plan ; à la fin de la section, elle suit la voiture jusqu'à l'étape suivante.
 */
async function createStage({ projects, assets, record }: SceneData): Promise<Stage> {
  const lite = !window.matchMedia('(hover: hover) and (pointer: fine)').matches || window.innerWidth < 760;
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  // Au moins 1,5 sur ordinateur, même sur un écran standard : les écrans et les captures restent nets.
  let pixelRatio = Math.min(lite ? window.devicePixelRatio : Math.max(window.devicePixelRatio, 1.5), 2);
  renderer.setPixelRatio(pixelRatio);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  const quality: Quality = { lite, anisotropy: renderer.capabilities.getMaxAnisotropy() };

  // La voiture se télécharge en même temps que le reste, sans retenir la construction du circuit.
  const car = buildCar(lite ? assets.carLite : assets.car, quality);
  const [telemetry, decor, terrain] = await Promise.all([
    fetchJson<Telemetry>(assets.telemetry),
    fetchJson<Decor>(assets.decor),
    fetchJson<string>(assets.terrain).then((data) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0)).buffer),
    // L'habillage TV est dessiné dans un canvas : il lui faut la police.
    Promise.race([loadTvFont(), wait(2500)]),
  ]);

  await breathe();
  const lap = buildLap(telemetry);
  const track = buildTrack(decor.track, terrain);
  const model = buildModel(renderer, track, decor, lap.samples, quality);
  await breathe();
  const { scene, sun, fog } = model;
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 400);

  /** Dernier état dessiné : rien n'est redessiné si rien n'a bougé. */
  let drawnKey = '';
  let shadowKey = '';
  const invalidate = () => {
    drawnKey = '';
  };

  const stations = projects.map((project) =>
    buildStation(project, { track, model, lap, record, quality, onChange: invalidate }),
  );
  const sightLines = stations.flatMap(({ toWorld }): [THREE.Vector3, THREE.Vector3][] => [
    [toWorld(-3, 0, 0), toWorld(-1.5, 0, 15)],
    [toWorld(9, 0, 0), toWorld(3, 0, 15)],
    [toWorld(5.5, 0, 0), toWorld(2, 0, 15)],
    [toWorld(2, 0, 0), toWorld(1, 0, 15)],
    [toWorld(-3, 0, 0.2), toWorld(10, 0, 0)],
  ]);
  addModelTrees(model, track, decor, sightLines, quality);
  freezeModel(model);

  scene.add(car.group);
  const gearbox = readGearbox(telemetry);
  const driveSound = createDriveSound(assets.engine, gearbox);
  const race = createRace(renderer, track, decor, car, quality);

  /* ——— Étapes ——— */
  const count = stations.length;
  const TOUR = count + 1;
  const FINISH = count + 2;
  /** Position de la voiture (m) à chaque étape ; à l'arrivée, elle s'arrête juste après la ligne et la passerelle. */
  const stops = [0, ...stations.map((s) => s.apex), TRACK_LENGTH_M - 25, TRACK_LENGTH_M + track.distanceOf(36 / track.step)];

  /** Où la voiture s'est arrêtée pour le tour complet (m) : l'étape, ou plus loin si le replay l'y a menée. */
  let tourCar = stops[TOUR];

  const roam = createRoam(lap, projects.map(({ from, to }, i) => ({ from, to, apex: stations[i].apex })));

  /* ——— État lié à la page affichée ——— */
  let width = 0;
  let height = 0;
  let canvasHeight = 0;
  let narrow = false;
  /** Zone libre de la fenêtre pour chaque étape, texte déduit. */
  let areas: Rect[] = [];
  /** Zone donnée à la caméra pour la carte de l'accueil : celle de la page, corrigée par `fitMap` sur écran étroit. */
  let mapArea: Rect = { x: 0, y: 0, w: 1, h: 1 };
  let pinScale = 1;
  let calm = false;
  /** Trajet au bouton en cours : la caméra reste derrière la voiture d'un bout à l'autre. */
  let following = false;
  let picked = 0;
  /** Projet survolé dans la liste. */
  let peeked = -1;
  /** Projet dont l'écran se lève sur l'accueil ; il ne change qu'une fois la caméra revenue sur la carte. */
  let shown = -1;
  /** La caméra est sur l'écran levé, ou en route vers lui. */
  let diving = false;
  let peekLevel = 0;
  /** Projet dont le pointeur survole la pastille. */
  let pinned = -1;
  /** Dernier virage de projet où la voiture est passée. */
  let passed = -1;
  let trip: Trip | null = null;
  let lastShot: Shot | null = null;
  let lastCar = { distance: 0, scale: 0.1 };
  /** Enfoncement de la tribune cachée à l'arrivée, de 0 à 1. */
  let sunk = 0;
  let pins: HTMLElement[] = [];
  let pinLayer: HTMLElement | null = null;
  let veil: HTMLElement | null = null;
  /** Opacité du voile demandée par le texte de la section affichée. */
  let textVeil = 0;
  /** Opacité des pastilles demandée par le départ de l'accueil au bouton. */
  let pinVeil = 1;
  const projected = new THREE.Vector3();

  /** Même trajectoire que le hot lap, ramenée à la largeur que cette grosse voiture laisse sur la piste. */
  const homePoint = (u: number): Pt => {
    const p = track.at(track.path, u);
    const t = track.dir(track.path, u, 5);
    const offset = clamp((track.lineAt(u) / HALF_WIDTH) * 0.1, -0.1, 0.1);
    return [p[0] - t[1] * offset, p[1] + t[0] * offset];
  };

  /** Conduit la voiture sur la maquette ; `scale` : sa taille par rapport au circuit. */
  const drive = (distance: number, scale: number) => {
    const u = track.uOf(distance);
    const bend = track.bendAt(u);
    const p = homePoint(u);
    const [behind, ahead] = [homePoint(u - 5), homePoint(u + 5)];
    if (car.group.parent !== scene) {
      scene.add(car.group);
      // Sur la maquette, l'ombre de la voiture est un simple dégradé : celle du décor n'est pas à recalculer.
      car.castShadow(false);
      car.blob.visible = true;
      car.contact.visible = false;
    }
    car.group.scale.setScalar(scale);
    car.group.position.set(p[0], model.heightAt(u) + 0.032, p[1]);
    car.pose(-Math.atan2(ahead[1] - behind[1], ahead[0] - behind[0]), model.slopeAt(u), 0, 0);
    car.roll(distance / (scale * M), clamp(-bend * 0.3, -0.35, 0.35));
  };

  /** Plan de caméra d'une étape ; `q` : avancement dans l'étape, `time` : dérive lente de l'accueil. */
  const planShot = (section: number, q: number, time = 0): Shot => {
    const viewport = { width, height };
    const area = areas[section];
    if (section === 0) {
      return frameShot(viewport, {
        target: new THREE.Vector3(-0.2, 0.9, 0.2),
        azimuth: narrow ? 0 : Math.sin(time * 0.12) * 0.05,
        elevation: narrow ? 1.06 : 0.8,
        width: 32.5,
        height: narrow ? 23 : 21.5,
        area: mapArea,
        fog: 9,
        shadow: 24,
      });
    }
    if (section <= count) {
      const station = stations[section - 1];
      const facing = station.group.rotation.y;
      const wide = station.hasCards;
      const screen = frameShot(viewport, {
        target: station.toWorld(0, 1.45, 1.5),
        azimuth: facing + mix(0.24, 0.06, q),
        elevation: 0.3,
        width: 5.9 - q * 0.4,
        height: 4.9,
        area,
      });
      const cards = frameShot(viewport, {
        target: wide ? station.toWorld(6.6, 2.05, 0) : station.toWorld(5.5, 1.75, 0.8),
        azimuth: facing + mix(-0.12, -0.26, q),
        elevation: 0.13,
        width: wide ? 7.6 : 5.4,
        height: 4.3,
        area,
      });
      return blendShots(screen, cards, ease((q - 0.42) / 0.3));
    }
    if (section === TOUR) {
      return frameShot(viewport, {
        target: new THREE.Vector3(0, 1.3, 0.6),
        azimuth: -0.5 + q * 0.55,
        elevation: 0.56,
        width: 33,
        height: 19,
        area,
        fog: 9,
        shadow: 24,
      });
    }
    const p = track.at(track.path, 0);
    const t = track.dir(track.path, 0, 12);
    return frameShot(viewport, {
      target: new THREE.Vector3(p[0] + t[0] * 0.3, (narrow ? 0.5 : 0.35) + model.heightAt(0), p[1] + t[1] * 0.3),
      azimuth: Math.atan2(t[0], t[1]) + 0.12 - q * 0.1,
      elevation: 0.27,
      width: narrow ? 2.4 : 3,
      height: 2,
      area,
      fog: 2.6,
      shadow: 5,
    });
  };

  /** Plan en poursuite derrière la voiture, entre deux virages. */
  const chaseShot = (distance: number, back: number, up: number): Shot => {
    const u = track.uOf(distance);
    const t = track.dir(track.wide, u, 34);
    const { x, y, z } = car.group.position;
    const ahead = 1.3;
    return {
      position: new THREE.Vector3(x - t[0] * back, y + up, z - t[1] * back),
      target: new THREE.Vector3(x + t[0] * ahead, model.heightAt(u + ahead / track.unit) + 0.12, z + t[1] * ahead),
      shiftX: 0,
      shiftY: narrow ? -0.18 : -0.05,
      fog: 22,
      shadow: 8,
    };
  };

  const aim = (shot: Shot) => {
    const { position, target } = shot;
    camera.position.copy(position);
    camera.position.y = Math.max(position.y, model.ground(position.x, position.z) + 0.55);
    camera.lookAt(target);
    camera.setViewOffset(width, height, -shot.shiftX * width, -shot.shiftY * height, width, height);
    camera.updateMatrixWorld();
    fog.near = shot.fog;
    fog.far = shot.fog * 2.4;
    sun.position.set(target.x - 9, target.y + 20, target.z + 7);
    sun.target.position.copy(target);
    sun.target.updateMatrixWorld();
    const shadow = sun.shadow.camera;
    if (Math.abs(shadow.right - shot.shadow) > 0.01) {
      shadow.left = shadow.bottom = -shot.shadow;
      shadow.right = shadow.top = shot.shadow;
      shadow.near = 1;
      shadow.far = 70;
      shadow.updateProjectionMatrix();
    }
    // Les ombres ne sont recalculées que si la zone éclairée ou les écrans ont bougé.
    const key = [target.x, target.y, target.z, shot.shadow, ...stations.map((s) => s.raised.screen + s.raised.cards)]
      .map((v) => v.toFixed(3))
      .join();
    if (key !== shadowKey) {
      shadowKey = key;
      renderer.shadowMap.needsUpdate = true;
    }
  };

  /** Dessine un instant de la page. */
  const draw = ({ section, travel, plan }: Moment, time: number, dt: number) => {
    const eased = ease(travel);
    const from = stops[section];
    const to = stops[section + 1] ?? from;
    const isStation = section >= 1 && section <= count;

    /* Écran à l'antenne : celui du virage, celui survolé sur l'accueil, ou le prochain à l'approche. */
    let live = -1;
    if (isStation) live = section - 1;
    else if (section === 0 && (peekLevel > 0 || diving)) live = shown;
    const next = section < count ? section : -1;
    const resting = travel <= (section === 0 ? HOME_REST : 0);
    const settledIn = resting && !trip;
    stations.forEach((station, i) => {
      let airing: Airing = 'off';
      if (i === live) airing = settledIn ? 'loop' : 'once';
      else if (i === next) airing = travel > 0.5 ? 'once' : 'ready';
      station.play(airing, calm, dt, time * 1000);
    });

    // Le clip du virage suivant se charge pendant qu'on regarde celui-ci.
    if (isStation && section < count && !calm && canPreloadMedia()) stations[section].loadVideo();

    /*
     * Voiture : elle rejoue le virage à l'écran, puis prend la route avec le défilement. Elle vise
     * l'endroit où en est déjà la vidéo du virage suivant : rien à rattraper en arrivant.
     */
    const arrival = next >= 0 && !calm ? stations[next].frame().distance : to;
    let distance = mix(from, arrival, eased);
    let free: number | null = null;
    if (section === 0) {
      free = calm ? TRACK_LENGTH_M - 40 : diving && !roam.isRushing() ? stations[shown].frame().distance : roam.distance();
      // Déjà passée au-delà du premier virage, elle finit son tour pour le rejoindre, sans faire demi-tour.
      if (free > projects[0].to) free -= TRACK_LENGTH_M;
      distance = mix(free, arrival, ease((travel - HOME_REST) / 0.14));
    } else if (live >= 0) {
      free = calm ? from : stations[live].frame().distance;
      // Le replay du dernier virage passe la ligne, où la télémétrie repart de zéro : la voiture, elle, continue.
      if (free < from - TRACK_LENGTH_M / 2) free += TRACK_LENGTH_M;
      // Vers le tour complet, elle ne recule pas si elle est déjà plus loin que l'étape.
      if (section === count) tourCar = Math.max(to, Math.min(free, stops[FINISH]));
      distance = mix(free, section === count ? tourCar : arrival, eased);
    } else if (section === TOUR) {
      distance = mix(tourCar, to, eased);
    }
    let scale = section ? 0.1 : mix(0.17, 0.1, ease(travel / 0.4));
    let landed = 1;
    if (trip) {
      landed = ease(trip.progress);
      distance = mix(trip.car.distance, distance, landed);
      scale = mix(trip.car.scale, scale, landed);
    }
    lastCar = { distance, scale };
    car.marker.visible = scale > 0.125 && peekLevel < 0.33;
    car.marker.scale.setScalar(clamp((scale - 0.125) / 0.02) * (1 - clamp(peekLevel * 3)));
    car.marker.rotation.y = time * 1.5;
    drive(distance, scale);
    const braking = live >= 0 && (section || diving) ? stations[live].frame().brake > BRAKING : roam.isBraking();
    car.brake(free !== null && resting && braking);

    /* Caméra. */
    let shot = planShot(section, plan, time);
    if (section === 0 && peekLevel > 0 && shown >= 0) {
      const station = stations[shown];
      const close = frameShot(
        { width, height },
        { target: station.toWorld(0, 1.45, 1.5), azimuth: station.group.rotation.y + 0.08, elevation: 0.3, width: 5.7, height: 4.8, area: areas[0] },
      );
      shot = blendShots(shot, close, ease(peekLevel));
    }
    if (travel > 0 && section < FINISH) {
      const landing = planShot(section + 1, 0, time);
      if (following && section === count) {
        shot = zoomOut(shot, landing, eased);
      } else if (following && section > 0 && section < count) {
        const far = Math.abs(to - from) / TRACK_LENGTH_M;
        const chase = chaseShot(distance, 2.6 + hump(travel) * far * 4, 1 + hump(travel) * (0.3 + far * 4));
        shot = blendShots(blendShots(shot, chase, ease(travel / 0.3)), landing, ease((travel - 0.72) / 0.28));
      } else if (section === count || section === TOUR) {
        shot = blendShots(shot, landing, eased);
      } else {
        const far = Math.abs(to - from) / TRACK_LENGTH_M;
        const chase = chaseShot(distance, 2.6 + hump(travel) * far * 7, 1 + hump(travel) * (0.4 + far * 8));
        shot = blendShots(blendShots(shot, chase, ease(travel / 0.42)), landing, ease((travel - 0.6) / 0.4));
      }
    }
    if (trip) {
      const far = trip.from.target.distanceTo(shot.target);
      shot = blendShots(trip.from, shot, clamp(landed, 0.0001, 0.9999));
      shot.position.y += hump(landed) * (1.2 + far * 0.3);
    }
    lastShot = shot;

    /* Écrans, captures et tribunes. */
    sunk = section === FINISH ? 1 : section === TOUR ? eased : 0;
    if (trip) sunk = mix(trip.sunk, sunk, landed);
    for (const stand of model.stands) stand.down = stand.name === STAND_BEHIND_FINISH ? sunk : 0;
    stations.forEach((station, i) => {
      const current = i === section - 1;
      let present = 0;
      if (current) present = 1 - ease((travel - 0.25) / 0.3);
      else if (i === section && section < count) present = clamp((travel - 0.45) / 0.4);
      const faded = current ? clamp((plan - 0.45) / 0.25) : 0;
      let screen = Math.min(present, 1 - faded);
      if (section === 0 && i === shown) screen = Math.max(screen, clamp(peekLevel * 1.6));
      let cards = current ? Math.min(clamp((plan - 0.3) / 0.35), 1 - ease((travel - 0.2) / 0.3)) : 0;
      if (trip) {
        const leaving = 1 - clamp(trip.progress * 2.4);
        const arriving = clamp((trip.progress - 0.45) / 0.45);
        screen = Math.max(screen * arriving, trip.raised[i].screen * leaving);
        cards = Math.max(cards * arriving, trip.raised[i].cards * leaving);
      }
      station.raise(screen, cards);

      station.stem.visible = section === 0 && travel < 0.4 && peekLevel < 0.4;
      station.stem.scale.y = 1.5 * (1 - ease(travel / 0.3)) + 0.001;
      station.stem.position.y = station.base + station.stem.scale.y / 2;
      let highlighted: boolean;
      if (section === 0) highlighted = i === (travel >= 0.5 ? 0 : peeked >= 0 ? peeked : picked);
      else if (section < TOUR) highlighted = i === (travel > 0.6 ? section : section - 1);
      else highlighted = section === TOUR && travel > 0.5;
      station.sector.visible = highlighted;
    });
    model.applyStands();
    if (section === TOUR) model.bars.grow(1 - ease(travel / 0.5));
    else model.bars.grow(section === count ? clamp((travel - 0.45) / 0.55) : 0);
    model.lamps.emissiveIntensity = section === FINISH || (section === TOUR && travel > 0.5) ? 1.6 : 0.05;

    // L'écran levé depuis l'accueil passe derrière le texte : le voile le garde lisible.
    if (veil) veil.style.opacity = String(Math.max(textVeil, section === 0 && !narrow ? ease(peekLevel * 1.5) : 0));

    aim(shot);
    placePins(section === 0 ? pinVeil * clamp(1 - travel * 4) * clamp(1 - peekLevel * 3) * (trip ? clamp((trip.progress - 0.8) / 0.2) : 1) : 0);
    renderer.render(scene, camera);
  };

  const placePins = (opacity: number) => {
    if (!pinLayer) return;
    pinLayer.style.opacity = String(opacity);
    pinLayer.style.visibility = opacity ? 'visible' : 'hidden';
    if (!opacity) return;
    const spots = pinSpots();
    pins.forEach((pin, i) => {
      pin.style.transform = `translate(${spots[i][0]}px, ${spots[i][1]}px)`;
    });
  };

  /** Point de la maquette, en pixels dans la fenêtre. */
  const toScreen = (x: number, y: number, z: number): Pt => {
    projected.set(x, y, z).project(camera);
    return [(projected.x * 0.5 + 0.5) * width, (0.5 - projected.y * 0.5) * canvasHeight];
  };

  /** Centre des pastilles à l'écran ; deux virages trop proches s'écartent juste assez pour rester lisibles. */
  const pinSpots = (): Pt[] => {
    const spots = stations.map(({ anchor, base }) => toScreen(anchor[0], base + 1.6, anchor[1]));
    const apart = 2 * PIN_RADIUS * pinScale + PIN_GAP;
    for (let pass = 0; pass < 3; pass++) {
      spots.forEach((a, i) => {
        for (const b of spots.slice(i + 1)) {
          const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
          const distance = Math.hypot(dx, dy) || 1;
          const push = (apart - distance) / 2 / distance;
          if (push <= 0) continue;
          a[0] -= dx * push;
          a[1] -= dy * push;
          b[0] += dx * push;
          b[1] += dy * push;
        }
      });
    }
    return spots;
  };

  /** Écran étroit : cadre la carte pour que le tracé et ses pastilles entières tiennent dans la zone `area`. */
  const fitMap = (area: Rect) => {
    mapArea = area;
    if (!narrow) return;
    const margin = PIN_RADIUS * pinScale + PIN_GAP;
    for (let pass = 0; pass < 4; pass++) {
      aim(planShot(0, 0));
      let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
      const include = ([x, y]: Pt, pad: number) => {
        left = Math.min(left, x - pad);
        right = Math.max(right, x + pad);
        top = Math.min(top, y - pad);
        bottom = Math.max(bottom, y + pad);
      };
      for (const spot of pinSpots()) include(spot, margin);
      for (let meters = 0; meters < TRACK_LENGTH_M; meters += 50) {
        const u = track.uOf(meters);
        const [x, z] = track.at(track.path, u);
        include(toScreen(x, model.heightAt(u), z), 4);
      }
      const zoom = Math.min(area.w / (right - left), area.h / (bottom - top));
      const w = mapArea.w * zoom;
      const h = mapArea.h * zoom;
      // Le contenu se recentre dans la zone, en gardant son décalage par rapport au point visé.
      const x = area.x + area.w / 2 - ((left + right) / 2 - (mapArea.x + mapArea.w / 2)) * zoom;
      const y = area.y + area.h / 2 - ((top + bottom) / 2 - (mapArea.y + mapArea.h / 2)) * zoom;
      mapArea = { x: x - w / 2, y: y - h / 2, w, h };
    }
  };

  /** Nuanceurs compilés à part quand la carte graphique le permet : les premières images ne figent pas les feux. */
  const compile = () => Promise.race([renderer.compileAsync(scene, camera).catch(() => undefined), wait(COMPILE_WAIT)]);

  /* La voiture peut arriver après le reste. */
  const carReady = car.ready
    .then(compile)
    .then(invalidate)
    .catch((error) => console.warn('[scène 3D] voiture non chargée', error));

  /* Premier virage vu : celui de l'adresse, sinon le premier du tour. Son clip part après la voiture. */
  const first = Math.max(0, projects.findIndex(({ slug }) => window.location.hash.endsWith(slug)));
  const loadFirst = async () => {
    await car.ready.catch(() => undefined);
    if (!canPreloadMedia()) return;
    const { dress, warm } = stations[first];
    await Promise.race([Promise.all([dress(), stillPage() ? null : warm()]), wait(FIRST_CLIP_WAIT)]);
  };
  /** S'il reste du temps derrière les feux, le circuit du hot lap se construit là, où sa pause ne se voit pas. */
  const prepareRace = async () => {
    await breathe();
    if (behindLights() && canPreloadMedia() && performance.now() < RACE_DEADLINE) race.prepare();
  };
  const settled = Promise.all([carReady, loadFirst()])
    .then(prepareRace)
    .catch((error) => console.warn('[scène 3D] préparation du hot lap', error));

  // Contexte WebGL perdu : la scène sera reconstruite à la prochaine visite de l'accueil.
  canvas.addEventListener('webglcontextlost', () => {
    shared = null;
  });

  /** Branche la scène sur la page d'accueil affichée. */
  const attach = ({ root, onPlace, onPick, onLost }: Attachment): StageHandle => {
    const controller = new AbortController();
    const { signal } = controller;
    const find = (selector: string) => {
      const element = root.querySelector<HTMLElement>(selector);
      if (!element) throw new Error(`[scène 3D] élément « ${selector} » introuvable`);
      return element;
    };
    const host = find('[data-stage="canvas"]');
    const main = find('main');
    const map = find('[data-stage="map"]');
    const sections = Array.from(root.querySelectorAll<HTMLElement>('[data-stage="section"]'));
    const texts = sections.map((section) => section.firstElementChild as HTMLElement);
    const curtain = find('[data-stage="veil"]');
    veil = curtain;
    pinLayer = find('[data-stage="pins"]');
    pins = Array.from(pinLayer.children) as HTMLElement[];
    calm = stillPage();
    picked = 0;
    peeked = shown = pinned = passed = -1;
    diving = false;
    peekLevel = 0;
    trip = null;
    host.append(canvas);
    const guided = window.matchMedia(GUIDED);
    const touch = window.matchMedia(TOUCH);
    /** Le curseur-bouton, dont l'anneau se remplit pendant les trajets. */
    const cursor = root.querySelector<HTMLElement>('[data-stage="cursor"]');

    /* ——— Mise en page ——— */
    /** Début, hauteur et part de chaque section avant le départ vers la suivante. */
    let bounds: { top: number; height: number; hold: number }[] = [];
    /** Téléphone : resserre le texte de chaque étape jusqu'à ce que la scène ait assez de place. */
    const makeRoom = () => {
      texts.forEach((text, i) => {
        if (!touch.matches) {
          delete text.dataset.dense;
          return;
        }
        const article = text.firstElementChild as HTMLElement;
        for (let dense = 0; dense <= DENSEST; dense++) {
          text.dataset.dense = String(dense);
          const room = i === 0 ? map.offsetHeight : article.offsetTop - 78;
          if (room >= width * SCENE_SHARE) break;
        }
      });
      pinScale = touch.matches ? clamp(map.offsetHeight / PIN_MAP, 0.75, 1) : 1;
      pinLayer?.style.setProperty('--pin-scale', String(pinScale));
    };
    const layout = () => {
      width = document.documentElement.clientWidth;
      height = window.innerHeight;
      narrow = width <= NARROW;
      canvasHeight = host.clientHeight;
      const current = renderer.getSize(new THREE.Vector2());
      if (current.x !== width || current.y !== canvasHeight || renderer.getPixelRatio() !== pixelRatio) {
        renderer.setPixelRatio(pixelRatio);
        renderer.setSize(width, canvasHeight, false);
      }
      // Sur mobile, le canvas peut dépasser la fenêtre (barre d'adresse) : on garde la même échelle.
      camera.fov = (2 * Math.atan((HALF_FOV * canvasHeight) / height) * 180) / Math.PI;
      camera.aspect = width / canvasHeight;
      camera.updateProjectionMatrix();
      makeRoom();
      areas = texts.map((text, i) => {
        if (i === 0) return { x: map.offsetLeft, y: map.offsetTop, w: map.offsetWidth, h: Math.max(map.offsetHeight, 120) };
        if (!narrow) return { x: width * 0.46, y: 84, w: width * 0.52, h: height - 110 };
        const article = text.firstElementChild as HTMLElement;
        return { x: 12, y: 70, w: width - 24, h: Math.max(article.offsetTop - 78, 140) };
      });
      fitMap(areas[0]);
      bounds = sections.map((section) => {
        const h = section.offsetHeight;
        const tail = parseFloat(getComputedStyle(section).paddingBottom);
        return { top: section.offsetTop, height: h, hold: (h - tail - height) / h };
      });
      stayInPlace();
      fade();
      invalidate();
    };

    /** Textes : ils s'effacent en quittant l'écran, avec le voile blanc qui les porte. */
    /** Décalage (px) qui retient chaque texte à sa place, avec le bouton. */
    const held = texts.map(() => 0);
    const fade = () => {
      const inPlace = guided.matches && !calm;
      pinVeil = 1;
      let strongest = 0;
      let index = 0;
      texts.forEach((text, i) => {
        const offset = text.getBoundingClientRect().top - held[i];
        const away = Math.abs(offset) / height;
        let opacity = calm ? Number(away < 1) : 1 - clamp((away - 0.06) / 0.42);
        if (inPlace) opacity = 1 - clamp(away / (offset < 0 ? TEXT_LEAVE : TEXT_ENTER));
        if (inPlace && i === 0) pinVeil = 1 - clamp(away / PINS_LEAVE);
        const hold = inPlace && opacity > 0 ? -offset : 0;
        if (hold !== held[i]) {
          held[i] = hold;
          text.style.transform = hold ? `translateY(${hold}px)` : '';
        }
        // Opacité seule : les liens restent accessibles au clavier, le focus fait défiler jusqu'à eux.
        text.style.opacity = String(opacity);
        if (i && opacity > strongest) {
          strongest = opacity;
          index = i;
        }
      });
      textVeil = strongest;
      curtain.style.opacity = String(strongest);
      if (narrow && index) {
        const article = texts[index].firstElementChild as HTMLElement;
        const scrolled = index === FINISH ? Math.max(0, -texts[index].getBoundingClientRect().top) : 0;
        curtain.style.setProperty('--text-height', `${height - article.offsetTop + 20 + scrolled}px`);
      }
    };

    /* ——— Défilement ——— */
    /** Position dans la page : numéro de section et avancement dans la section. */
    const readScroll = () => {
      const y = window.scrollY;
      let position = 0;
      bounds.forEach(({ top, height: h }, i) => {
        if (y >= top - SCROLL_SLACK) position = i + clamp((y - top) / h, 0, 0.9999);
      });
      return position;
    };
    const momentAt = (position: number): Moment => {
      const section = Math.min(Math.floor(position), FINISH);
      const p = position - section;
      const { hold } = bounds[section];
      if (section === FINISH) return { section, travel: 0, plan: clamp(p / Math.max(hold, 0.01)) };
      if (p <= hold) return { section, travel: 0, plan: hold > 0.001 ? p / hold : 0 };
      return { section, travel: (p - hold) / (1 - hold), plan: 1 };
    };

    let position = 0;
    const takeOff = (duration: number): Trip => {
      main.dataset.away = 'true';
      const from = lastShot ?? planShot(0, 0);
      return {
        from: { ...from, position: camera.position.clone(), target: from.target.clone() },
        car: lastCar,
        raised: stations.map((s) => ({ ...s.raised })),
        sunk,
        progress: 0,
        duration,
        waiting: false,
      };
    };
    const scrollToNow = (top: number) => {
      const html = document.documentElement;
      html.style.scrollBehavior = 'auto';
      window.scrollTo(0, top);
      html.style.scrollBehavior = '';
      // Tout de suite, sans attendre l'événement : les textes retenus sur place ne tremblent pas.
      fade();
    };
    /** Navigation : le texte s'efface, la caméra vole jusqu'à la section, le nouveau texte arrive avec elle. */
    const travelTo = async (section: HTMLElement) => {
      const top = section.offsetTop;
      if (calm) {
        scrollToNow(top);
        return;
      }
      if (Math.abs(top - window.scrollY) < 4) return;
      peeked = -1;
      const flight = takeOff(1.2);
      flight.waiting = true;
      trip = flight;
      await wait(190);
      if (signal.aborted) return;
      peekLevel = 0;
      scrollToNow(top);
      position = readScroll();
      const target = planShot(sections.indexOf(section), 0).target;
      flight.duration = clamp(1.15 + flight.from.target.distanceTo(target) * 0.045, 1.2, 2.1);
      flight.waiting = false;
    };

    /* ——— Avancer au bouton ——— */
    let leg: Leg | null = null;
    /** Avancement de l'étape quittée par un dézoom : elle reste figée ainsi pendant qu'on s'éloigne. */
    let departPlan: number | null = null;
    /** Temps passé à l'étape affichée (s). */
    let stay = 0;
    /** Dernier défilement connu à une étape : on n'y corrige rien. */
    let parked = -1;
    /** Même endroit, en position dans les sections : leur hauteur suit celle de la fenêtre. */
    let parkedAt = -1;
    const park = () => {
      parked = window.scrollY;
      parkedAt = readScroll();
    };
    /** Fenêtre redimensionnée : on reste à la même étape, ou on arrive tout de suite à celle qu'on visait. */
    const stayInPlace = () => {
      if (!guided.matches || trip || parkedAt < 0) return;
      const goal = leg ? leg.section : parkedAt;
      const section = Math.floor(goal);
      const top = bounds[section].top + (goal - section) * bounds[section].height;
      if (Math.abs(top - (leg?.to ?? parked)) <= SCROLL_SLACK) return;
      leg = null;
      scrollToNow(top);
      position = goal;
      park();
    };
    let placeKey = '';
    const scrollRoom = (section: number) => bounds[section].hold * bounds[section].height;
    const driveTo = (section: number, top = bounds[section].top) => {
      const previous = section - 1;
      const start = previous >= 0 ? bounds[previous].top + scrollRoom(previous) : window.scrollY;
      departPlan = null;
      if (section === TOUR && top > window.scrollY) {
        // Boucler le tour : un dézoom depuis ce qu'on regarde, écran ou captures, sans passer de l'un à l'autre.
        departPlan = momentAt(readScroll()).plan;
        if (window.scrollY < start) {
          scrollToNow(start);
          position = readScroll();
        }
      }
      const from = window.scrollY;
      const lead = from < start - SCROLL_SLACK ? 0.6 : 0;
      // En arrière : simple retour au bord de l'étape.
      const meters = top < from ? 0 : stops[section] - (stops[previous] ?? 0);
      const duration = top < from ? 0.8 : lead + Math.min(2.6 + meters / 900, 4.6);
      leg = {
        section,
        from,
        start: lead ? start : from,
        to: top,
        lead: lead / duration,
        progress: 0,
        duration,
        pace: meters > FAST_FROM ? 'fast' : 'moving',
      };
    };
    /** Fait avancer le trajet en cours ; à l'arrêt, montre l'écran du virage puis ses captures. */
    const guide = (elapsed: number) => {
      const seconds = Math.min(elapsed, 0.5);
      if (leg) {
        leg.progress = calm ? 1 : leg.progress + seconds / leg.duration;
        const { from, start, to, lead, progress } = leg;
        // La route est déjà adoucie au départ et à l'arrivée par `draw`.
        if (progress < lead) scrollToNow(mix(from, start, ease(progress / lead)));
        else scrollToNow(mix(start, to, clamp((progress - lead) / (1 - lead))));
        if (progress >= 1) {
          leg = null;
          park();
        }
        stay = 0;
        return;
      }
      if (!guided.matches || trip) {
        stay = 0;
        return;
      }
      const { section, travel } = momentAt(readScroll());
      if (travel > 0 && Math.abs(window.scrollY - parked) > SCROLL_SLACK) {
        // Entre deux étapes (rotation de l'écran, adresse restaurée) : le doigt ne peut pas en sortir, la voiture si.
        if (travel > 0.5) driveTo(section + 1);
        else driveTo(section, bounds[section].top + scrollRoom(section));
        return;
      }
      park();
      if (calm || section === 0 || section === FINISH) return;
      stay += seconds;
      const reveal = section === TOUR ? stay / ORBIT_TIME : ease((stay - SCREEN_TIME) / GLIDE_TIME);
      const top = bounds[section].top + clamp(reveal) * scrollRoom(section);
      if (top <= window.scrollY + 0.5) return;
      scrollToNow(top);
      park();
    };
    const reportPlace = () => {
      if (leg || trip) cursor?.style.setProperty('--progress', (leg?.progress ?? trip?.progress ?? 0).toFixed(3));
      const section = leg?.section ?? momentAt(readScroll()).section;
      const pace = leg?.pace ?? (trip ? 'moving' : 'still');
      const key = `${section},${pace}`;
      if (key === placeKey) return;
      placeKey = key;
      onPlace(section, pace);
    };

    document.addEventListener(
      'click',
      (event) => {
        if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href^="#"]') : null;
        const hash = link?.getAttribute('href') ?? '';
        const section = sections.find((s) => `#${s.id}` === hash);
        if (!section) return;
        event.preventDefault();
        const advancing = link?.dataset.stage === 'advance';
        if (advancing && (leg || trip)) return;
        // L'état du routeur est conservé, pour que le bouton Retour du navigateur continue de marcher.
        window.history.pushState(window.history.state, '', hash);
        if (advancing) {
          driveTo(sections.indexOf(section));
          return;
        }
        leg = null;
        void travelTo(section).then(() => {
          section.tabIndex = -1;
          section.focus({ preventScroll: true });
        });
      },
      { signal },
    );

    // Au clavier, Tab peut mener dans une autre étape : la caméra y va aussi.
    main.addEventListener(
      'focusin',
      ({ target }) => {
        if (!guided.matches || leg || trip || !(target instanceof Element) || !target.matches(':focus-visible')) return;
        const section = sections.find((s) => s !== target && s.contains(target));
        if (section && sections.indexOf(section) !== Math.floor(parkedAt)) void travelTo(section);
      },
      { signal },
    );

    /* ——— Hot lap ——— */
    const player: LapPlayer = createLapPlayer({
      root: find('[data-stage="player"]'),
      lap,
      track,
      projects,
      createDrive: (get) => createDriveSession({ get, track, decor, gearbox, lap, sound: driveSound, onCut: race.resetCamera }),
      signal,
      onOpen() {
        root.dataset.lap = 'true';
        document.documentElement.style.overflow = 'hidden';
        for (const { video } of stations) video.pause();
      },
      onClose() {
        delete root.dataset.lap;
        document.documentElement.style.overflow = '';
        shadowKey = '';
        invalidate();
      },
      onCut: race.resetCamera,
    });

    /* ——— Boucle ——— */
    let request = 0;
    let last = 0;
    let slowTime = 0;
    let slowFrames = 0;
    /** Si les images arrivent trop lentement, on baisse la définition par paliers plutôt que la fluidité. */
    const watchPace = (now: number) => {
      if (!last) return;
      // Une image isolée très longue (chargement, onglet en pause) ne compte pas plus qu'une image lente.
      slowTime += Math.min(now - last, 100);
      slowFrames += 1;
      if (slowFrames < 50 && slowTime < 2000) return;
      if (slowTime / slowFrames > SLOW_FRAME && pixelRatio > 1) {
        pixelRatio = Math.max(1, pixelRatio - 0.25);
        layout();
      }
      slowTime = slowFrames = 0;
    };
    /** Le visiteur a quitté la carte de l'accueil. */
    let away = true;
    /** Accueil : la voiture tourne et met en avant le projet du virage, ou file à celui qu'on survole. */
    const advanceHome = (dt: number, elapsed: number) => {
      const wanted = position < 0.1 ? peeked : -1;
      if (calm) {
        shown = wanted;
        peekLevel = Number(wanted >= 0);
        return;
      }
      if (wanted >= 0 && !diving) roam.rushTo(wanted);
      // Temps réel : sur une machine lente, la voiture ne roule pas au ralenti.
      // Dès qu'on quitte l'accueil, c'est le défilement qui la conduit.
      const { section, travel } = momentAt(position);
      const leaving = section > 0 || travel > HOME_REST;
      if (!leaving) roam.advance(Math.min(elapsed, 0.5));
      else if (!away) {
        // Si elle est déjà dans le premier virage, le clip la prend où elle est ; sinon il part du début.
        const { from, to } = projects[0];
        const at = roam.distance();
        stations[0].cue(lap.timeAt(at >= from && at <= to ? at : from));
      }
      away = leaving;
      // D'un projet à l'autre, la caméra repasse par la carte.
      if (shown !== wanted && peekLevel === 0) shown = wanted;
      const dive = wanted >= 0 && shown === wanted && roam.arrivesIn() < DIVE_AHEAD;
      if (dive) {
        const station = stations[shown];
        if (!diving) station.cue(roam.isRushing() ? roam.entryTime(shown) - roam.arrivesIn() : roam.time());
        // Une fois arrivée, la voiture suit l'image de l'écran.
        else if (!roam.isRushing()) roam.settle(station.time());
      }
      diving = dive;
      const switching = wanted >= 0 && shown !== wanted;
      peekLevel = clamp(peekLevel + (dive ? dt / 0.9 : -dt / (switching ? 0.45 : 0.7)));

      if (wanted >= 0 || position >= 0.1 || roam.isRushing()) return;
      const corner = roam.corner();
      if (corner >= 0) passed = corner;
      const focus = pinned >= 0 ? pinned : passed;
      if (focus < 0 || focus === picked) return;
      picked = focus;
      onPick(focus);
    };
    const tick = (now: number) => {
      request = window.requestAnimationFrame(tick);
      // Derrière les feux, une image suffit : le processeur reste libre pour le chargement.
      if (drawnKey && behindLights()) {
        last = 0;
        return;
      }
      watchPace(now);
      const elapsed = last ? (now - last) / 1000 : 0;
      const dt = Math.min(elapsed, 0.1);
      last = now;
      if (player.isOpen()) {
        const frame = player.advance(dt);
        const view = player.view();
        if (view === 'board') return;
        car.brake(frame.brake > BRAKING);
        race.render(frame, dt, view, { width, height, canvasHeight, narrow }, player.pose(), player.lit());
        return;
      }
      if (!root.dataset.reading) guide(elapsed);
      else {
        leg = null;
        park();
      }
      reportPlace();
      following = leg !== null || (following && Math.abs(readScroll() - position) > 1e-3);
      const goal = readScroll();
      // Un projet est ouvert par-dessus : une fois en place, la scène se met en pause.
      if (root.dataset.reading && drawnKey && !trip && Math.abs(goal - position) < 1e-3) {
        for (const { video } of stations) if (!video.paused) video.pause();
        return;
      }
      if (trip && !trip.waiting) {
        // Temps réel : sur une machine lente, le texte ne reste pas caché plus longtemps.
        trip.progress += Math.min(elapsed, 0.5) / trip.duration;
        if (trip.progress > 0.68) delete main.dataset.away;
        if (trip.progress >= 1) trip = null;
        invalidate();
      }
      // Saut direct : barre de défilement, touche Fin, retour arrière.
      if (!calm && !trip && Math.abs(goal - position) > JUMP) trip = takeOff(1.5);
      if (!trip?.waiting) position = calm || trip ? goal : mix(position, goal, 1 - Math.exp(-dt * 7));
      if (Math.abs(goal - position) < 1e-4) position = goal;
      advanceHome(dt, elapsed);

      let moment = momentAt(position);
      if (calm) {
        // Animations réduites : un plan fixe par section.
        const section = moment.travel > 0.5 ? moment.section + 1 : moment.section;
        moment = { section, travel: 0, plan: section ? 0.2 : 0 };
      }
      if (following && departPlan !== null && moment.section === count) moment.plan = departPlan;
      const live = !calm && (moment.section <= count || trip !== null);
      const key = [position, peekLevel, width, height, picked, peeked].join();
      if (!live && key === drawnKey) return;
      drawnKey = key;
      draw(moment, calm ? 0 : now / 1000, dt);
    };

    window.addEventListener('resize', layout, { signal });
    window.addEventListener('scroll', fade, { signal, passive: true });
    const observer = new ResizeObserver(layout);
    observer.observe(main);
    // La hauteur visible ou la taille du texte peut changer sans que la fenêtre le signale (navigateurs intégrés aux applis).
    observer.observe(host);
    for (const text of texts) if (text.firstElementChild) observer.observe(text.firstElementChild);
    document.addEventListener(
      'visibilitychange',
      () => {
        window.cancelAnimationFrame(request);
        last = 0;
        if (!document.hidden) request = window.requestAnimationFrame(tick);
        else if (player.isOpen()) player.pause();
      },
      { signal },
    );
    pins.forEach((pin, i) => {
      pin.addEventListener(
        'pointerenter',
        () => {
          pinned = i;
          onPick(i);
        },
        { signal },
      );
      pin.addEventListener('pointerleave', () => (pinned = -1), { signal });
    });
    canvas.addEventListener('webglcontextlost', onLost, { signal });

    layout();
    position = readScroll();
    draw(momentAt(position), 0, 0);
    request = window.requestAnimationFrame(tick);

    /** Au calme : images et clips des virages, puis circuit du hot lap sur ordinateur, sans gêner le défilement. */
    const prefetch = async () => {
      if (!canPreloadMedia()) return;
      await settled;
      for (const station of stations) {
        await whenIdle();
        if (signal.aborted) return;
        await station.dress();
        // Sur mobile, les clips se chargent un par un pendant la visite (voir `draw`), pour ménager le forfait.
        if (!lite && !calm) await Promise.race([station.warm(), wait(CLIP_TURN)]);
      }
      if (lite) return;
      await wait(1200);
      while (!signal.aborted && !race.isReady()) {
        await whenIdle();
        const busy = player.isOpen() || trip !== null || document.hidden || Math.abs(readScroll() - position) > 0.001;
        if (!busy && !signal.aborted) race.prepare();
        else await wait(900);
      }
    };
    void prefetch();

    return {
      peek(index) {
        peeked = index;
        if (index < 0 || calm) return;
        void stations[index].dress();
      },
      select(index) {
        picked = index;
      },
      openLap: player.open,
      preloadLap: player.preload,
      detach() {
        controller.abort();
        observer.disconnect();
        window.cancelAnimationFrame(request);
        if (player.isOpen()) player.close();
        for (const { video } of stations) video.pause();
        trip = null;
        pinLayer = null;
        veil = null;
        pins = [];
        canvas.remove();
      },
    };
  };

  await compile();
  await breathe();

  return { attach, settled };
}

function loadTvFont(): Promise<unknown> {
  const family = getComputedStyle(document.documentElement).getPropertyValue('--font-barlow').split(',')[0].trim();
  if (!family) return Promise.resolve();
  return Promise.all([600, 700].map((weight) => document.fonts.load(`${weight} 30px ${family}`))).catch(() => undefined);
}
