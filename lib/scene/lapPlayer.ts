import { TRACK_LENGTH_M } from '../circuit';
import { formatLapTime } from '../format';
import { LAP_TURNS, lapTurnAt } from '../lap';
import { turnLabel } from '../circuit';
import { gearLabel } from '../telemetry';
import type { Lap, LapFrame } from './lapData';
import { clamp } from './math';
import type { Track } from './track';
import type { SceneProject } from './types';

export type LapView = 'chase' | 'heli' | 'board';

/** Écart toléré entre la vidéo et le chrono avant de recaler franchement (s). */
const MAX_DRIFT = 0.4;

type Options = {
  /** Racine rendue par components/home/LapPlayer.tsx, pilotée ici à chaque image. */
  root: HTMLElement;
  lap: Lap;
  track: Track;
  projects: SceneProject[];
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
export function createLapPlayer({ root, lap, track, projects, signal, onOpen, onClose, onCut }: Options) {
  const get = <T extends Element = HTMLElement>(name: string) => {
    const element = root.querySelector<T>(`[data-lap="${name}"]`);
    if (!element) throw new Error(`[hot lap] élément « ${name} » introuvable`);
    return element;
  };
  const film = get<HTMLVideoElement>('film');
  const seek = get<HTMLInputElement>('seek');
  const play = get<HTMLButtonElement>('play');
  const quit = get<HTMLButtonElement>('quit');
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
  const views = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-view-button]'));

  let open = false;
  let playing = false;
  let time = 0;
  let view: LapView = 'chase';
  let turnIndex = -1;
  let projectIndex = -2;
  let opener: Element | null = null;

  const setText = (element: Element, value: string) => {
    if (element.textContent !== value) element.textContent = value;
  };
  const playFilm = () => film.play().catch(() => undefined);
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
  const updateHud = (frame: LapFrame) => {
    const u = track.uOf(frame.distance);
    setText(fields.chrono, formatLapTime(time));
    setText(fields.speed, String(Math.round(frame.speed)));
    setText(fields.gear, gearLabel(frame.gear));
    setText(fields.altitude, `${Math.round(200 + track.trackHeight(u))} m`);
    throttle.style.transform = `scaleY(${frame.throttle.toFixed(3)})`;
    brake.style.transform = `scaleY(${frame.brake.toFixed(3)})`;
    leds.forEach((led, i) => {
      led.dataset.on = String(i < frame.leds);
    });
    const [x, y] = track.svg(u);
    dot.setAttribute('cx', x.toFixed(1));
    dot.setAttribute('cy', y.toFixed(1));
    // Au clavier, la barre de temps garde la valeur choisie tant que la lecture est en pause.
    if (document.activeElement !== seek || playing) seek.value = String(time);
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
    root.hidden = true;
    onClose();
    if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
  };
  const togglePlay = () => {
    if (!playing && time >= lap.duration - 0.05) jump(0);
    setPlaying(!playing);
  };

  const on = <E extends HTMLElement>(element: E, type: string, listener: () => void) =>
    element.addEventListener(type, listener, { signal });
  on(quit, 'click', close);
  on(play, 'click', togglePlay);
  on(inset, 'click', () => setView('board'));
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
      if (event.key === 'Escape') close();
      else if (event.key === ' ' && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault();
        togglePlay();
      } else if (event.key === 'Tab') {
        const items = Array.from(root.querySelectorAll<HTMLElement>('button:not(:disabled), input'));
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

  return {
    isOpen: () => open,
    view: () => view,
    preload: loadFilm,
    pause: () => setPlaying(false),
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
      const filmReady = film.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA && !film.seeking;
      // À bord, le chrono attend l'image ; dans les vues 3D, c'est la vidéo qui rattrape le chrono.
      const waiting = view === 'board' && !filmReady;
      if (playing && !waiting) {
        time += dt;
        if (filmReady && !film.paused) {
          const drift = film.currentTime - time;
          if (Math.abs(drift) <= MAX_DRIFT) time += drift * 0.12;
          else if (view === 'board') time = film.currentTime;
          else film.currentTime = time;
        }
        if (time >= lap.duration) {
          time = lap.duration;
          setPlaying(false);
        }
      }
      const frame = lap.at(time);
      updateHud(frame);
      return frame;
    },
  };
}

export type LapPlayer = ReturnType<typeof createLapPlayer>;
