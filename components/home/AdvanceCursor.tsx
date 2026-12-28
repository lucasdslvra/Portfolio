'use client';

import { useEffect, useRef, type RefObject } from 'react';
import type { Pace } from '@/lib/scene/stage';
import type { ProjectSummary } from '@/lib/types';
import styles from './AdvanceCursor.module.css';
import { advanceState } from './AdvanceBar';

type Props = {
  rootRef: RefObject<HTMLDivElement>;
  projects: ProjectSummary[];
  section: number;
  pace: Pace;
  /** La scène est affichée : sans elle, la page défile et la souris reste normale. */
  ready: boolean;
};

/** Même condition que MOUSE dans lib/scene/stage.ts et que le verrou du défilement dans app/globals.css. */
const MOUSE = '(hover: hover) and (pointer: fine)';
/** Ici, la souris redevient une souris. */
const CONTROLS = 'a, button, input, select, textarea, label, summary, dialog, [role="dialog"], header, footer';
/** Sur du texte, le bouton se fait petit pour le laisser lire. */
const TEXT = 'h1, h2, p, dl';
/** Place à garder à droite de la souris pour le texte du bouton (px) : au-delà, il passe à gauche. */
const LABEL_ROOM = 270;

/**
 * Ordinateur : la souris est le bouton qui fait avancer sur le circuit, à la place du défilement. Un clic hors
 * d'un vrai bouton suit le lien « avancer » d'AdvanceBar ; les flèches, Page et Espace font de même au clavier.
 */
export function AdvanceCursor({ rootRef, projects, section, pace, ready }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const refresh = useRef<() => void>();
  const { finished, moving, label } = advanceState({ projects, section, pace });

  useEffect(() => {
    const root = rootRef.current;
    const cursor = ref.current;
    if (!root || !cursor || !ready) return;
    const mouse = window.matchMedia(MOUSE);
    const controller = new AbortController();
    const { signal } = controller;
    let spot: { x: number; y: number } | null = null;

    /** La scène est au premier plan : ni hot lap, ni projet ouvert. */
    const isFree = () => mouse.matches && !root.dataset.lap && !root.dataset.reading;
    const canAdvance = () => isFree() && root.querySelector('[data-stage="advance"]') !== null;
    const isControl = (target: Element) => !root.contains(target) || target.closest(CONTROLS) !== null;
    const follow = (selector: string) => root.querySelector<HTMLAnchorElement>(selector)?.click();

    const show = (target: Element | null) => {
      const on = spot !== null && target !== null && canAdvance() && !isControl(target);
      if (on) root.dataset.cursor = 'button';
      else delete root.dataset.cursor;
      if (!on || !spot) return;
      cursor.style.transform = `translate(${spot.x}px, ${spot.y}px)`;
      cursor.dataset.side = spot.x > window.innerWidth - LABEL_ROOM ? 'left' : 'right';
      cursor.dataset.small = String(target.closest(TEXT) !== null);
    };
    refresh.current = () => show(spot && document.elementFromPoint(spot.x, spot.y));

    const onPointer = (event: PointerEvent) => {
      spot = event.pointerType === 'touch' ? null : { x: event.clientX, y: event.clientY };
      show(event.target instanceof Element ? event.target : null);
    };
    // Le survol change aussi quand c'est la page qui bouge sous une souris immobile.
    for (const type of ['pointermove', 'pointerover'] as const) window.addEventListener(type, onPointer, { signal, passive: true });
    document.documentElement.addEventListener(
      'pointerleave',
      () => {
        spot = null;
        show(null);
      },
      { signal },
    );

    const press = (event: PointerEvent) => {
      cursor.dataset.pressed = String(event.type === 'pointerdown' && event.button === 0);
    };
    for (const type of ['pointerdown', 'pointerup', 'pointercancel'] as const) window.addEventListener(type, press, { signal });

    root.addEventListener(
      'click',
      (event) => {
        if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        if (!(event.target instanceof Element) || isControl(event.target) || !canAdvance()) return;
        // Un texte vient d'être sélectionné à la souris : ce n'est pas un clic.
        if (window.getSelection()?.isCollapsed === false) return;
        follow('[data-stage="advance"]');
      },
      { signal },
    );

    // La molette ne fait plus défiler : le bouton se signale à la place.
    window.addEventListener(
      'wheel',
      (event) => {
        if (event.ctrlKey || !canAdvance() || cursor.getAnimations({ subtree: true }).some(({ id }) => id === 'nudge')) return;
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        cursor.firstElementChild?.animate([{ scale: 1 }, { scale: 1.22 }, { scale: 1 }], { id: 'nudge', duration: 320, easing: 'ease-out' });
      },
      { signal, passive: true },
    );

    window.addEventListener(
      'keydown',
      (event) => {
        if (event.defaultPrevented || event.repeat || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const target = event.target instanceof Element ? event.target : null;
        if (!isFree() || target?.closest('input, select, textarea, dialog, [role="dialog"]')) return;
        const key = event.key === ' ' ? 'Space' : event.key;
        if (key === 'Space' && target?.closest('a, button, summary')) return;
        const link = {
          ArrowDown: '[data-stage="advance"]',
          PageDown: '[data-stage="advance"]',
          Space: '[data-stage="advance"]',
          ArrowUp: '[data-stage="back"]',
          PageUp: '[data-stage="back"]',
          Home: 'a[href="#accueil"]',
          End: 'a[href="#contact"]',
        }[key];
        if (!link) return;
        event.preventDefault();
        follow(link);
      },
      { signal },
    );

    return () => {
      controller.abort();
      refresh.current = undefined;
      delete root.dataset.cursor;
    };
  }, [rootRef, ready]);

  // Arrivée à une étape : ce qui se trouve sous la souris a changé.
  useEffect(() => refresh.current?.(), [section, pace]);

  return (
    <div ref={ref} className={styles.cursor} data-stage="cursor" data-moving={moving} data-first={section === 0} aria-hidden="true">
      <span className={styles.disc}>
        <svg className={styles.ring} viewBox="0 0 72 72">
          <circle cx="36" cy="36" r="33.5" pathLength="1" />
        </svg>
        <svg className={styles.arrow} viewBox="0 0 24 24">
          <path d="M4 12h15M13 5.5 19.5 12 13 18.5" />
        </svg>
      </span>
      {!finished && <span className={styles.label}>{label}</span>}
    </div>
  );
}
