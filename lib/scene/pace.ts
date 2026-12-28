import { clamp } from './math';

/** Attend un moment calme du navigateur, entre deux images. */
export const whenIdle = () =>
  new Promise<void>((resolve) => {
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(() => resolve(), { timeout: 4000 });
    else window.setTimeout(resolve, 200);
  });

/** Images observées avant de décider, ou durée (ms) sur une machine très lente. */
const WINDOW = 30;
const WINDOW_TIME = 1500;
/** Une image plus longue (chargement, onglet en pause) ne dit rien de la carte graphique (ms). */
const HITCH = 400;
const SIXTY = 1000 / 60;

/** Durée d'une image sur cet écran : 60 images par seconde, ou mieux si on l'a déjà vu. */
let refresh = SIXTY;

/** Effets à enlever avant de toucher à la définition, et à remettre s'ils n'y étaient pour rien. */
type Extras = {
  /** `all` : la machine est très loin du compte. Faux s'il n'y a plus rien à enlever. */
  lighten: (all: boolean) => boolean;
  restore: () => void;
};
/** Une image plus longue que ça (ms) emporte tous les effets d'un coup. */
const CRAWL = 70;
/** Les effets restent tant que la définition peut baisser sans se voir ; en dessous, ils partent avant elle. */
const KEPT = 1.2;

/**
 * Règle la définition de l'image sur ce que la machine tient sans perdre d'images : elle part d'un nombre de pixels
 * raisonnable, baisse vite si la cadence tombe et remonte par paliers tant que tout reste fluide.
 */
export function createPace(sharpest: number, budget: number, extras?: Extras) {
  const softest = Math.min(1, sharpest) * 0.8;
  let ratio = 0;
  let ceiling = sharpest;
  /** Dernière définition tenue sans perdre d'images. */
  let held = 0;
  /** Cadence imposée par autre chose que nos pixels, un mode économie d'énergie par exemple. */
  let imposed = 0;
  let times: number[] = [];
  let total = 0;
  let smooth = 0;
  let calm = 0;
  /** La netteté d'avant a déjà été rendue une fois : si la cadence retombe, c'est bien nos pixels qui coûtent. */
  let settled = false;
  /** Avant la dernière série de baisses : définition, durée d'une image, et baisses restées sans effet. */
  let before: { ratio: number; time: number; useless: number } | null = null;

  const judge = () => {
    const sorted = times.sort((a, b) => a - b);
    const time = sorted[Math.floor(sorted.length / 2)];
    // Au-delà de 60 images par seconde, on ne sacrifie pas la netteté de l'écran.
    const target = Math.max(ratio > 1 ? refresh : SIXTY, imposed);
    const late = sorted.filter((t) => t > target * 1.6).length / sorted.length;
    refresh = Math.min(refresh, Math.max(time, 1000 / 240));

    if (time > target * 1.3 || late > 0.2) {
      smooth = calm = 0;
      if (before && time > before.time * 0.93) before.useless += 1;
      else before = { ratio: before?.ratio ?? ratio, time, useless: 0 };
      if (before.useless >= 3 && !settled) {
        settled = true;
        // Moins de pixels n'y change rien : la netteté revient, à cette cadence.
        imposed = time;
        ratio = before.ratio;
        extras?.restore();
        before = null;
        return;
      }
      if (time > SIXTY * 1.3 && (ratio < KEPT || time > CRAWL) && extras?.lighten(time > CRAWL)) return;
      ceiling = Math.max(softest, Math.min(ceiling, ratio * 0.94));
      // Un palier de trop : retour au précédent. Sinon, baisse à la mesure du retard.
      ratio = held && held < ratio ? held : Math.max(softest, ratio * clamp(Math.sqrt(target / time), 0.72, 0.92));
      held = 0;
      return;
    }
    before = null;
    if (late > 0.05) {
      smooth = 0;
      return;
    }
    held = ratio;
    smooth += 1;
    calm += 1;
    // Un ralentissement passager ne condamne pas la suite.
    if (calm % 240 === 0) ceiling = Math.min(sharpest, ceiling * 1.12);
    if (smooth < 4 || ratio >= ceiling) return;
    smooth = 0;
    ratio = Math.min(ceiling, ratio * 1.12);
  };

  return {
    /** Définition à utiliser pour une image de `area` pixels de page. */
    ratio(area: number) {
      ratio ||= clamp(Math.sqrt(budget / Math.max(area, 1)), Math.min(1, sharpest), sharpest);
      return ratio;
    },
    /** Compte une image affichée en `ms` ; vrai si la définition vient de changer. */
    frame(ms: number): boolean {
      if (ms <= 0 || ms > HITCH) return false;
      times.push(ms);
      total += ms;
      if (times.length < WINDOW && (total < WINDOW_TIME || times.length < 5)) return false;
      const previous = ratio;
      judge();
      times = [];
      total = 0;
      return ratio !== previous;
    },
  };
}
