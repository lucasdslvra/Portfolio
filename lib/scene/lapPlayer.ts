import { TRACK_LENGTH_M } from '../circuit';
import { formatLapTime } from '../format';
import { LAP_TURNS, lapTurnAt } from '../lap';
import { turnLabel } from '../circuit';
import { gearLabel } from '../telemetry';
import type { CarPose } from './drive';
import type { DriveSession } from './driveSession';
import type { Lap, LapFrame } from './lapData';
import { clamp } from './math';
import type { Track } from './track';
import type { SceneProject } from './types';

export type LapView = 'chase' | 'heli' | 'board';

/** Écart toléré entre la vidéo et le chrono avant de recaler franchement (s). */
const MAX_DRIFT = 0.4;
/** Volume de la vidéo : l'enregistrement est mixé fort. */
const FILM_VOLUME = 0.7;
/** Le visiteur a coupé le son : on s'en souvient d'une visite à l'autre. */
const MUTED_KEY = 'ld-son-coupe';

type Options = {
  /** Racine rendue par components/home/LapPlayer.tsx, pilotée ici à chaque image. */
  root: HTMLElement;
  lap: Lap;
  track: Track;
  projects: SceneProject[];
  /** Conduite au clavier, créée avec les éléments de l'habillage. */
  createDrive: (get: (name: string) => HTMLElement) => DriveSession;
  signal: AbortSignal;
  onOpen: () => void;
  onClose: () => void;
  /** Coupure dans la lecture (saut, changement de vue) : la caméra se replace d'un coup. */
  onCut: () => void;
};

/**
 * Lecteur du hot lap : lecture, vues, barre de temps et habillage TV, synchronisés avec la vidéo embarquée.
 * Le DOM est mis à jour directement, sans passer par React : tout change à chaque image.
 */
export function createLapPlayer({ root, lap, track, projects, createDrive, signal, onOpen, onClose, onCut }: Options) {
  const get = <T extends Element = HTMLElement>(name: string) => {
    const element = root.querySelector<T>(`[data-lap="${name}"]`);
    if (!element) throw new Error(`[hot lap] élément « ${name} » introuvable`);
    return element;
  };
  const film = get<HTMLVideoElement>('film');
  const seek = get<HTMLInputElement>('seek');
  const play = get<HTMLButtonElement>('play');
  const quit = get<HTMLButtonElement>('quit');
  const sound = get<HTMLButtonElement>('sound');
  const inset = get<HTMLButtonElement>('inset');
  const dot = get<SVGCircleElement>('dot');
  const fields = {
    chrono: get('chrono'),
    speed: get('speed'),
    gear: get('gear'),
    altitude: get('altitude'),
    turn: get('turn'),
    number: get('number'),
    title: get('title'),
    meta: get('meta'),
    short: get('short'),
  };
  /** Textes de la bande basse hors des virages à projet, tels que rendus par React. */
  const idleTexts = { title: fields.title.textContent, meta: fields.meta.textContent, short: fields.short.textContent };
  const throttle = get('throttle');
  const brake = get('brake');
  const sector = get<SVGPathElement>('sector');
  const leds = Array.from(get('leds').children) as HTMLElement[];
  const drive = createDrive(get);
  const badge = get('badge');
  const views = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-view-button]'));

  let open = false;
  let playing = false;
  let time = 0;
  let view: LapView = 'chase';
  let turnIndex = -1;
  let projectIndex = -2;
  let litLeds = -1;
  let opener: Element | null = null;

  const setText = (element: Element, value: string) => {
    if (element.textContent !== value) element.textContent = value;
  };
  const showSound = (on: boolean) => {
    sound.setAttribute('aria-pressed', String(on));
    film.muted = !on;
    drive.mute(!on);
  };
  /** Certains navigateurs refusent le son sans geste récent : la vidéo joue alors en silence. */
  const playFilm = () =>
    film.play().catch((error: unknown) => {
      if (film.muted || !(error instanceof DOMException) || error.name !== 'NotAllowedError') return;
      showSound(false);
      void film.play().catch(() => undefined);
    });
  const toggleSound = () => {
    const on = film.muted;
    showSound(on);
    try {
      if (on) window.localStorage.removeItem(MUTED_KEY);
      else window.localStorage.setItem(MUTED_KEY, '1');
    } catch {
      // Stockage bloqué : le choix vaut pour cette visite.
    }
  };
  const setPlaying = (on: boolean) => {
    playing = on;
    play.setAttribute('aria-label', on ? 'Pause' : 'Lecture');
    play.dataset.playing = String(on);
    if (on) void playFilm();
    else film.pause();
  };
  const setView = (next: LapView) => {
    view = next;
    root.dataset.view = next;
    inset.disabled = next === 'board';
    for (const button of views) button.setAttribute('aria-pressed', String(button.dataset.viewButton === next));
    onCut();
  };
  /** Passe du replay à la conduite ; le replay reprendra où il en était. */
  const startDrive = () => {
    setPlaying(false);
    setView('chase');
    root.dataset.mode = 'drive';
    badge.textContent = 'Au volant';
    drive.start();
    // Le focus quitte le bouton : la barre d'espace freine, elle ne clique pas.
    root.focus({ preventScroll: true });
  };
  const stopDrive = () => {
    if (!drive.isActive()) return;
    drive.stop();
    root.dataset.mode = 'replay';
    badge.textContent = 'Onboard';
    onCut();
  };
  const jump = (to: number) => {
    time = clamp(to, 0, lap.duration);
    if (film.readyState) film.currentTime = Math.min(time, (film.duration || lap.duration) - 0.1);
    onCut();
  };
  const loadFilm = () => {
    if (film.preload === 'auto') return;
    film.preload = 'auto';
    film.load();
  };

  const updateTurn = (distance: number) => {
    const turn = lapTurnAt(distance);
    if (turn.index === turnIndex) return;
    turnIndex = turn.index;
    setText(fields.turn, `${turnLabel(turn.turn)}${turn.name ? ` · ${turn.name}` : ''}`);
    sector.setAttribute('d', track.svgPath(turn.from, LAP_TURNS[turn.index + 1]?.from ?? TRACK_LENGTH_M));
  };
  const updateProject = (distance: number) => {
    const i = projects.findIndex((p) => distance >= p.from && distance <= p.to);
    if (i === projectIndex) return;
    projectIndex = i;
    const project = projects[i];
    root.dataset.project = project ? 'true' : 'false';
    setText(fields.number, project?.corner.turn ?? '');
    setText(fields.title, project?.title ?? idleTexts.title ?? '');
    setText(fields.meta, project?.meta ?? idleTexts.meta ?? '');
    setText(fields.short, project?.short ?? idleTexts.short ?? '');
  };
  const updateHud = (frame: LapFrame, chrono: number) => {
    const u = track.uOf(frame.distance);
    setText(fields.chrono, formatLapTime(chrono));
    setText(fields.speed, String(Math.round(frame.speed)));
    setText(fields.gear, gearLabel(frame.gear));
    setText(fields.altitude, `${Math.round(200 + track.trackHeight(u))} m`);
    throttle.style.transform = `scaleY(${frame.throttle.toFixed(3)})`;
    brake.style.transform = `scaleY(${frame.brake.toFixed(3)})`;
    if (frame.leds !== litLeds) {
      litLeds = frame.leds;
      leds.forEach((led, i) => {
        led.dataset.on = String(i < litLeds);
      });
    }
    const [x, y] = track.svg(u);
    dot.setAttribute('cx', x.toFixed(1));
    dot.setAttribute('cy', y.toFixed(1));
    // Au clavier, la barre de temps garde la valeur choisie tant que la lecture est en pause.
    if (!drive.isActive() && (document.activeElement !== seek || playing)) seek.value = String(time);
    updateTurn(frame.distance);
    updateProject(frame.distance);
  };

  /** Profil de vitesse du tour et secteurs des projets, sous la barre de temps (1000 × 40). */
  const drawProfile = () => {
    const x = (t: number) => ((t / lap.duration) * 1000).toFixed(1);
    const line = lap.samples
      .filter((_, i) => i % 22 === 0)
      .map((s) => `L${x(s.t)} ${(40 - (s.speed / lap.topSpeed) * 36).toFixed(1)}`)
      .join('');
    get('profile').setAttribute('d', `M0 40${line}L1000 40z`);
    const sectors = projects.map((p) => `M${x(lap.timeAt(p.from))} 37H${x(lap.timeAt(p.to))}v3H${x(lap.timeAt(p.from))}z`);
    get('sectors').setAttribute('d', sectors.join(''));
  };

  const close = () => {
    if (!open) return;
    open = false;
    setPlaying(false);
    stopDrive();
    root.hidden = true;
    onClose();
    if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
  };
  const togglePlay = () => {
    setPlaying(!playing);
  };

  /* Conduite : proposée avec une souris (donc un ordinateur), sinon dès qu'une vraie touche est pressée. */
  const offerDrive = () => {
    root.dataset.keyboard = 'true';
  };
  if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) offerDrive();
  // Un clavier tactile n'indique pas la position de ses touches.
  else window.addEventListener('keydown', (event) => event.code && offerDrive(), { signal });

  const on = <E extends HTMLElement>(element: E, type: string, listener: () => void) =>
    element.addEventListener(type, listener, { signal });
  on(quit, 'click', close);
  on(play, 'click', togglePlay);
  on(sound, 'click', toggleSound);
  on(inset, 'click', () => setView('board'));
  on(get('drive'), 'click', startDrive);
  on(get('replay'), 'click', () => {
    stopDrive();
    setPlaying(true);
  });
  for (const [name, action] of [['restart', drive.restart], ['recover', drive.recover]] as const) {
    on(get(name), 'click', () => {
      action();
      root.focus({ preventScroll: true });
    });
  }
  window.addEventListener('blur', drive.release, { signal });
  window.addEventListener('keyup', (event) => drive.isActive() && drive.press(event.code, false) && event.preventDefault(), { signal });
  on(seek, 'input', () => jump(Number(seek.value)));
  for (const button of views) on(button, 'click', () => setView(button.dataset.viewButton as LapView));
  // La vidéo rejoint le chrono dès qu'elle peut se positionner.
  film.addEventListener(
    'loadedmetadata',
    () => {
      if (!open) return;
      jump(time);
      if (playing) void playFilm();
    },
    { signal },
  );
  window.addEventListener(
    'keydown',
    (event) => {
      if (!open) return;
      if (drive.isActive() && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (drive.press(event.code, true)) {
          event.preventDefault();
          return;
        }
        if (event.code === 'KeyR') drive.recover();
      }
      if (event.key === 'Escape' && drive.isActive()) {
        stopDrive();
        setPlaying(true);
      } else if (event.key === 'Escape') close();
      else if (event.key.toLowerCase() === 'm' && !event.ctrlKey && !event.metaKey && !event.altKey) toggleSound();
      else if (event.key === ' ' && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault();
        togglePlay();
      } else if (event.key === 'Tab') {
        const items = Array.from(root.querySelectorAll<HTMLElement>('button:not(:disabled), input')).filter(
          (item) => item.getClientRects().length,
        );
        const i = items.indexOf(document.activeElement as HTMLElement);
        if (event.shiftKey ? i <= 0 : i === items.length - 1) {
          event.preventDefault();
          items[event.shiftKey ? items.length - 1 : 0].focus();
        }
      }
    },
    { signal },
  );
  drawProfile();
  film.volume = FILM_VOLUME;
  let muted = false;
  try {
    muted = window.localStorage.getItem(MUTED_KEY) !== null;
  } catch {
    // Stockage bloqué : le son reste actif.
  }
  showSound(!muted);

  return {
    isOpen: () => open,
    view: () => view,
    preload: loadFilm,
    pause() {
      setPlaying(false);
      drive.sleep();
    },
    /** Voiture conduite par le visiteur ; null pendant le replay. */
    pose: (): CarPose | null => (drive.isActive() ? drive.pose() : null),
    /** Feux de départ allumés, à montrer aussi sur le portique du circuit. */
    lit: () => (drive.isActive() ? drive.lit() : 0),
    close,
    /** Ouvre le tour complet, ou monte à bord au début du virage d'un projet. */
    open(project?: SceneProject) {
      open = true;
      opener = document.activeElement;
      root.hidden = false;
      turnIndex = -1;
      projectIndex = -2;
      setView(project ? 'board' : 'chase');
      loadFilm();
      jump(project ? lap.timeAt(project.from) : 0);
      setPlaying(true);
      onOpen();
      quit.focus({ preventScroll: true });
    },
    /** Avance d'une image et renvoie la télémétrie à afficher. */
    advance(dt: number): LapFrame {
      if (drive.isActive()) {
        const driven = drive.advance(dt);
        updateHud(driven, drive.time());
        return driven;
      }
      const filmReady = film.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA && !film.seeking;
      // À bord, le chrono attend l'image ; dans les vues 3D, c'est la vidéo qui rattrape le chrono.
      const waiting = view === 'board' && !filmReady;
      if (playing && !waiting) {
        time += dt;
        if (filmReady && !film.paused) {
          // La vidéo boucle elle aussi : autour de la ligne, l'une peut être passée au tour suivant avant l'autre.
          let drift = film.currentTime - time;
          if (Math.abs(drift) > lap.duration / 2) drift -= Math.sign(drift) * lap.duration;
          if (Math.abs(drift) <= MAX_DRIFT) time += drift * 0.12;
          else if (view === 'board') time = film.currentTime;
          else film.currentTime = time;
        }
        // Tour bouclé : on repart pour un tour, sans arrêt ni saut de caméra.
        time = (time + lap.duration) % lap.duration;
      }
      const frame = lap.at(time);
      updateHud(frame, time);
      return frame;
    },
  };
}

export type LapPlayer = ReturnType<typeof createLapPlayer>;
