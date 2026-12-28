import * as THREE from 'three';
import { TRACK, turnLabel } from '../circuit';
import { formatLapTime } from '../format';
import { gearLabel, LED_COUNT } from '../telemetry';
import { CORNER_STAGE } from './corners';
import { ledColor, type Lap, type LapFrame } from './lapData';
import { clamp, ease } from './math';
import { loadTexture, mergeStatic, tvFont } from './meshes';
import { addMesh, type Model, type Stand } from './model';
import type { Track } from './track';
import type { Quality, SceneProject } from './types';

const SCREEN_WIDTH = 5.2;
const SCREEN_HEIGHT = (SCREEN_WIDTH * 9) / 16;
const SCREEN_CENTER = 0.75 + SCREEN_HEIGHT / 2;
/** Distance entre l'écran et la piste. */
const SETBACK = 2.9;
const CARD_WIDTH = 4.2;
const CARD_HEIGHT = (CARD_WIDTH * 9) / 16;
/** Emplacement des captures, à droite de l'écran. */
const CARDS: { position: [number, number, number]; turn: number }[] = [
  { position: [5.5, 0.55, 1.1], turn: -0.2 },
  { position: [7.9, 1.75, -0.9], turn: -0.3 },
];
/** Retour en arrière de la vidéo pris pour une reprise du clip au début, pas pour un calage (s). */
const REPLAY_GAP = 1;

/**
 * Ce que fait l'écran d'un virage :
 * - off   : personne ne le regarde, le clip revient au début une fois l'écran rentré ;
 * - ready : le clip attend, sur l'image où il est ;
 * - once  : le clip joue et s'arrête sur sa dernière image, pour que la voiture en route ne revienne pas au début ;
 * - loop  : le clip tourne en boucle.
 */
export type Airing = 'off' | 'ready' | 'once' | 'loop';

/** L'habillage TV n'est redessiné que 15 fois par seconde. */
const OVERLAY_INTERVAL = 66;

/** Capture d'origine, convertie en WebP par Next.js à la définition utile. */
const optimized = (src: string, lite: boolean) => `/_next/image?url=${encodeURIComponent(src)}&w=${lite ? 1200 : 1920}&q=90`;

const unlit = (color: string) => new THREE.MeshBasicMaterial({ color, toneMapped: false });

/** Affiche la texture en 16/9 : le haut de la capture, sans la déformer. */
function coverTop(texture: THREE.Texture): void {
  const { width, height } = texture.image as HTMLImageElement;
  const k = width / height / (16 / 9);
  if (k < 1) {
    texture.repeat.y = k;
    texture.offset.y = 1 - k;
  } else {
    texture.repeat.x = 1 / k;
    texture.offset.x = (1 - 1 / k) / 2;
  }
}

function createVideo({ clip, clipWebm }: SceneProject): HTMLVideoElement {
  const video = document.createElement('video');
  video.muted = video.loop = video.playsInline = true;
  video.preload = 'none';
  for (const [src, type] of [[clipWebm, 'video/webm'], [clip, 'video/mp4']]) {
    if (!src) continue;
    const source = document.createElement('source');
    source.src = src;
    source.type = type ?? '';
    video.append(source);
  }
  return video;
}

/**
 * Un virage de la maquette : l'écran géant qui rejoue le clip embarqué avec l'habillage TV,
 * et les captures du projet à côté.
 */
export function buildStation(
  project: SceneProject,
  { track, model, lap, record, quality, onChange }: {
    track: Track;
    model: Model;
    lap: Lap;
    record: string;
    quality: Quality;
    /** Une image vient d'arriver : la scène est à redessiner. */
    onChange: () => void;
  },
) {
  const { scene, ink, white, ground, heightAt } = model;
  const { apex, out } = CORNER_STAGE[project.corner.id];
  const u = track.evenly(apex);
  const anchor = track.at(track.path, u);
  const base = heightAt(u);
  const length = Math.hypot(...out);
  const [ox, oz] = [out[0] / length, out[1] / length];

  const group = new THREE.Group();
  scene.add(group);
  group.position.set(anchor[0] + ox * SETBACK, 0, anchor[1] + oz * SETBACK);
  group.rotation.y = Math.atan2(-ox, -oz);
  group.updateMatrixWorld();
  // Le socle se cale sur le point le plus haut du terrain sous l'écran et les captures ;
  // les poteaux descendent jusqu'au sol.
  let top = base;
  for (let x = -2.6; x <= (project.shots.length > 1 ? 10 : 7.6); x += 0.5) {
    for (const z of [-1, 0, 1.4]) {
      const p = group.localToWorld(new THREE.Vector3(x, 0, z));
      top = Math.max(top, ground(p.x, p.z) - (x > 2.7 ? 0.45 : 0.6));
    }
  }
  group.position.y = top;

  /* ——— Écran géant ——— */
  const screen = new THREE.Group();
  group.add(screen);
  addMesh(screen, new THREE.BoxGeometry(SCREEN_WIDTH + 0.16, SCREEN_HEIGHT + 0.16, 0.16), ink, [0, SCREEN_CENTER, 0]);
  for (const x of [-1.7, 1.7]) addMesh(screen, new THREE.BoxGeometry(0.12, 2.8, 0.12), ink, [x, -0.6, 0]);
  const picture = unlit('#141414');
  const canvas = document.createElement('canvas');
  canvas.width = quality.lite ? 960 : 1280;
  canvas.height = (canvas.width * 9) / 16;
  const overlay = new THREE.CanvasTexture(canvas);
  overlay.colorSpace = THREE.SRGBColorSpace;
  overlay.anisotropy = quality.anisotropy;
  const face = new THREE.PlaneGeometry(SCREEN_WIDTH, SCREEN_HEIGHT);
  addMesh(screen, face, picture, [0, SCREEN_CENTER, 0.085], false);
  addMesh(
    screen,
    face.clone(),
    new THREE.MeshBasicMaterial({ map: overlay, transparent: true, toneMapped: false }),
    [0, SCREEN_CENTER, 0.089],
    false,
  ).renderOrder = 2;

  /* ——— Captures ——— */
  const cards = project.shots.slice(0, CARDS.length).map((src, i) => {
    const { position, turn } = CARDS[i];
    const card = new THREE.Group();
    group.add(card);
    card.position.set(...position);
    card.rotation.y = turn;
    addMesh(card, new THREE.BoxGeometry(CARD_WIDTH + 0.08, CARD_HEIGHT + 0.08, 0.08), white, [0, CARD_HEIGHT / 2, 0]);
    const material = unlit('#eceae5');
    addMesh(card, new THREE.PlaneGeometry(CARD_WIDTH, CARD_HEIGHT), material, [0, CARD_HEIGHT / 2, 0.042], false);
    for (const x of [-1.3, 1.3]) {
      addMesh(card, new THREE.BoxGeometry(0.06, position[1] + 2, 0.06), ink, [x, -position[1] / 2 - 1, 0]);
    }
    return { src, group: card, material };
  });
  group.updateMatrixWorld(true);

  /** Tige entre la piste et la pastille numérotée de l'accueil. */
  const stem = addMesh(scene, new THREE.CylinderGeometry(0.03, 0.03, 1, 8), ink, [anchor[0], base, anchor[1]]);

  mergeStatic(screen);
  for (const card of cards) mergeStatic(card.group);

  const show = async (src: string, material: THREE.MeshBasicMaterial, crop: boolean) => {
    const texture = await loadTexture(src, quality.anisotropy);
    if (crop) coverTop(texture);
    material.color.set('#fff');
    material.map = texture;
    material.needsUpdate = true;
    onChange();
    return texture;
  };

  const video = createVideo(project);
  const lapStart = lap.timeAt(project.from);
  /** Durée du virage dans le tour (s) : celle du clip, connue avant qu'il soit chargé. */
  const span = lap.timeAt(project.to) - lapStart;
  const paint = overlayPainter(canvas, project, track, record);
  let poster: THREE.Texture | null = null;
  let film: THREE.VideoTexture | null = null;
  let dressed: Promise<unknown> | null = null;
  let clock = 0;
  /** La vidéo a pris le relais du chrono estimé pendant son chargement. */
  let rolling = false;
  let painted = 0;
  let frame = lap.at(lapStart);
  /** Hauteur de l'écran et des captures, de 0 (sous terre) à 1. */
  const raised = { screen: 0, cards: 0 };

  const loadVideo = () => {
    if (video.preload !== 'none') return;
    video.preload = 'auto';
    video.load();
  };

  /** Avance le chrono du clip : celui de la vidéo dès qu'elle est là, sinon une estimation. */
  const advance = (looping: boolean, dt: number) => {
    loadVideo();
    if (!rolling) {
      if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
        clock = looping ? (clock + dt) % span : Math.min(clock + dt, span);
        return;
      }
      // La vidéo démarre où en est déjà la voiture, au lieu de la ramener au début du virage.
      rolling = true;
      if (clock > 0) video.currentTime = Math.min(clock, video.duration - 0.1);
    }
    const ended = video.ended;
    video.loop = looping;
    if (ended && looping) video.currentTime = 0;
    if (video.paused && (looping || !ended)) video.play().catch(() => undefined);
    // Une vidéo qui se cale peut rendre une image un peu ancienne : la voiture l'attend, sans reculer.
    const { currentTime } = video;
    if (currentTime > clock || clock - currentTime > REPLAY_GAP) clock = currentTime;
  };

  const dress = () => {
    dressed ??= Promise.allSettled([
      ...(project.poster ? [show(project.poster, picture, false).then((texture) => (poster = texture))] : []),
      ...cards.map((card) => show(optimized(card.src, quality.lite), card.material, true)),
    ]);
    return dressed;
  };

  return {
    project,
    apex,
    anchor,
    base,
    group,
    video,
    raised,
    stem,
    sector: model.sector(project.from, project.to),
    hasCards: cards.length > 1,
    /** Tribunes placées devant l'écran : elles s'effacent quand il se lève. */
    hides: model.stands.filter((stand: Stand) => {
      const p = group.worldToLocal(new THREE.Vector3(stand.x, 0, stand.z));
      return p.x > -5 && p.x < 11 && p.z > -3 && p.z < 11;
    }),
    /** Télémétrie de l'instant affiché à l'écran. */
    frame: () => frame,
    /** Chrono du tour à cet instant (s). */
    time: () => lapStart + clock,
    /** Cale le replay sur un chrono du tour. */
    cue(lapTime: number) {
      clock = Math.max(0, lapTime - lapStart);
      video.currentTime = clock;
      frame = lap.at(lapStart + clock);
    },
    toWorld: (x: number, y: number, z: number) => group.localToWorld(new THREE.Vector3(x, y, z)),
    /** Charge les images du virage (une seule fois). */
    dress,
    /** Lance le chargement du clip (une seule fois). */
    loadVideo,
    /** Charge le clip d'avance ; se résout quand il peut être lu. */
    warm(): Promise<void> {
      loadVideo();
      if (video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) return Promise.resolve();
      return new Promise((resolve) => video.addEventListener('canplay', () => resolve(), { once: true }));
    },
    /** Fait avancer le replay ; `still` : animations réduites. */
    play(airing: Airing, still: boolean, dt: number, now: number) {
      const on = airing === 'once' || airing === 'loop';
      if (on && !still) {
        advance(airing === 'loop', dt);
      } else {
        if (!video.paused) video.pause();
        if (airing === 'off' && clock > 0 && !raised.screen) {
          clock = 0;
          video.currentTime = 0;
        }
      }
      const time = lapStart + (still ? 0 : clock);
      frame = lap.at(time);
      if (!on) return;

      void dress();
      if (!still && !film && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        film = new THREE.VideoTexture(video);
        film.colorSpace = THREE.SRGBColorSpace;
        film.anisotropy = quality.anisotropy;
      }
      // Tant que la vidéo n'a pas livré sa première image, l'affiche reste à l'écran.
      film?.update();
      const map = !still && film && film.version > 0 ? film : poster;
      if (map && picture.map !== map) {
        picture.map = map;
        picture.color.set('#fff');
        // three.js décode les couleurs d'une vidéo dans le nuanceur, pas celles d'une image.
        picture.needsUpdate = true;
      }
      if (!painted || now < painted || now - painted > OVERLAY_INTERVAL) {
        painted = now || 1;
        paint(frame, time);
        overlay.needsUpdate = true;
      }
    },
    /** Fait sortir du sol l'écran et les captures. */
    raise(screenLift: number, cardsLift: number) {
      raised.screen = screenLift;
      raised.cards = cardsLift;
      const hiding = ease(Math.max(screenLift, cardsLift) * 1.6);
      for (const stand of this.hides) stand.down = Math.max(stand.down, hiding);
      group.visible = screenLift > 0.001 || cardsLift > 0.001;
      screen.visible = screenLift > 0.02;
      screen.scale.y = Math.max(ease(screenLift), 0.001);
      cards.forEach((card, i) => {
        const k = ease(clamp(cardsLift * 1.3 - i * 0.3));
        card.group.visible = k > 0.001;
        card.group.scale.y = Math.max(k, 0.001);
      });
    },
  };
}

export type Station = ReturnType<typeof buildStation>;

/** Habillage TV de l'écran géant, dessiné dans un repère de 1280 × 720. */
function overlayPainter(canvas: HTMLCanvasElement, { corner, from, to }: SceneProject, track: Track, record: string) {
  const ctx = canvas.getContext('2d');
  const family = tvFont();
  const label = `${turnLabel(corner.turn)} · ${corner.name}`.toUpperCase();
  const circuit = new Path2D(TRACK);
  const sector = new Path2D(track.svgPath(from, to));

  return (frame: LapFrame, chrono: number) => {
    if (!ctx) return;
    const rect = (x: number, y: number, w: number, h: number, color: string) => {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
    };
    const text = (value: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = 'left', weight = 700) => {
      ctx.font = `${weight} ${size}px ${family}`;
      ctx.fillStyle = color;
      ctx.textAlign = align;
      ctx.textBaseline = 'middle';
      ctx.fillText(value, x, y);
    };
    const k = canvas.width / 1280;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.clearRect(0, 0, 1280, 720);

    // Onboard et nom du virage.
    rect(30, 30, 150, 48, '#c4161c');
    ctx.beginPath();
    ctx.arc(52, 54, 7, 0, 7);
    ctx.fillStyle = '#fff';
    ctx.fill();
    text('ONBOARD', 68, 55, 30, '#fff');
    ctx.font = `700 30px ${family}`;
    rect(180, 30, ctx.measureText(label).width + 34, 48, '#fff');
    text(label, 197, 55, 30, '#141414');

    // Chrono et record.
    rect(975, 30, 275, 56, '#141414');
    text('CHRONO', 990, 59, 21, '#b8b8b4', 'left', 600);
    text(formatLapTime(chrono), 1236, 60, 42, '#fff', 'right');
    rect(975, 86, 275, 38, '#fff');
    text('RECORD PERSO', 990, 106, 21, '#141414', 'left', 600);
    text(record, 1236, 106, 21, '#141414', 'right', 600);

    // Carte du circuit.
    rect(975, 134, 275, 196, 'rgba(255,255,255,.92)');
    ctx.save();
    ctx.translate(988, 138);
    ctx.scale(0.365, 0.365);
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.lineWidth = 18;
    ctx.strokeStyle = '#141414';
    ctx.stroke(circuit);
    ctx.strokeStyle = '#c4161c';
    ctx.stroke(sector);
    const [x, y] = track.svg(track.uOf(frame.distance));
    ctx.beginPath();
    ctx.arc(x, y, 24, 0, 7);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.restore();

    // Télémétrie.
    rect(905, 560, 345, 130, 'rgba(20,20,20,.88)');
    for (let i = 0; i < LED_COUNT; i++) {
      ctx.globalAlpha = i < frame.leds ? 1 : 0.18;
      rect(920 + i * 26.4, 573, 22, 9, ledColor(i));
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 3;
    ctx.strokeRect(921, 596, 72, 80);
    text('RAPPORT', 957, 611, 16, '#b8b8b4', 'center', 600);
    text(gearLabel(frame.gear), 957, 647, 58, '#fff', 'center');
    text(String(Math.round(frame.speed)), 1010, 630, 62, '#fff');
    text('KM/H', 1010, 668, 17, '#b8b8b4', 'left', 600);
    const gauge = (name: string, value: number, color: string, left: number) => {
      rect(left, 594, 20, 64, '#3a3b3e');
      rect(left, 594 + 64 * (1 - value), 20, 64 * value, color);
      text(name, left + 10, 670, 15, '#b8b8b4', 'center', 600);
    };
    gauge('GAZ', frame.throttle, '#2bb75c', 1168);
    gauge('FREIN', frame.brake, '#e5322b', 1210);
  };
}
