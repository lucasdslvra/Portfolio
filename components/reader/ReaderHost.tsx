'use client';

import { useEffect, useRef, type ReactNode } from 'react';

const DURATION = 420;
const EASE = 'cubic-bezier(0.5, 0, 0.2, 1)';

/**
 * Ouvre et ferme les volets des projets. L'adresse suit (#projet-…) : un volet se partage par son lien,
 * et le bouton Retour du navigateur le ferme. La scène, derrière, se met en pause (data-reading).
 */
export function ReaderHost({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = ref.current;
    const root = host?.parentElement;
    if (!host || !root) return;
    const controller = new AbortController();
    const { signal } = controller;
    const html = document.documentElement;
    const dialogs = Array.from(host.querySelectorAll<HTMLDialogElement>('dialog'));
    let current: HTMLDialogElement | null = null;
    let leaving = false;

    const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const sheetOf = (dialog: HTMLDialogElement) => dialog.querySelector<HTMLElement>('[data-reader-sheet]');
    /** L'état du routeur est conservé, pour que le bouton Retour continue de marcher. */
    const setHash = (hash: string, method: 'pushState' | 'replaceState') => window.history[method](window.history.state, '', hash);

    const slide = (dialog: HTMLDialogElement, direction: PlaybackDirection) => {
      const options: KeyframeAnimationOptions = { duration: DURATION, easing: EASE, direction, fill: 'backwards' };
      dialog.querySelector('[data-reader-close]')?.animate([{ opacity: 0 }, { opacity: 1 }], options);
      return sheetOf(dialog)?.animate([{ transform: 'translateX(100%)' }, { transform: 'none' }], options);
    };

    /** Derrière le volet, la page se place sur le virage du projet. */
    const showSection = (slug: string) => {
      const section = document.getElementById(slug);
      if (!section) return;
      const { top, bottom } = section.getBoundingClientRect();
      if (top <= 1 && bottom > window.innerHeight / 2) return;
      html.style.scrollBehavior = 'auto';
      window.scrollTo(0, section.offsetTop);
      html.style.scrollBehavior = '';
    };

    const release = () => {
      if (!current) return;
      const dialog = current;
      current = null;
      leaving = false;
      if (dialog.open) dialog.close();
      delete root.dataset.reading;
      html.style.overflow = '';
    };

    const open = (dialog: HTMLDialogElement) => {
      if (current === dialog && !leaving) return;
      const swap = current !== null;
      release();
      current = dialog;
      showSection(dialog.dataset.reader ?? '');
      root.dataset.reading = 'true';
      html.style.overflow = 'hidden';
      dialog.showModal();
      const sheet = sheetOf(dialog);
      if (sheet) sheet.scrollTop = 0;
      if (!swap && !still()) slide(dialog, 'normal');
    };

    const close = async () => {
      const dialog = current;
      if (!dialog || leaving) return;
      if (window.location.hash === `#${dialog.id}`) setHash(`#${dialog.dataset.reader}`, 'replaceState');
      if (!still()) {
        leaving = true;
        await slide(dialog, 'reverse')?.finished.catch(() => undefined);
        if (current !== dialog || !leaving) return;
      }
      release();
    };

    const fromHash = () => dialogs.find((dialog) => `#${dialog.id}` === window.location.hash);
    const sync = () => {
      const dialog = fromHash();
      if (dialog) open(dialog);
      else void close();
    };

    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target : null;
      if (current && target?.closest('[data-reader-close]')) {
        event.preventDefault();
        void close();
        return;
      }
      const hash = target?.closest('a[href^="#"]')?.getAttribute('href');
      if (!hash) return;
      const dialog = dialogs.find(({ id }) => `#${id}` === hash);
      if (dialog) {
        event.preventDefault();
        setHash(hash, 'pushState');
        open(dialog);
        return;
      }
      if (!current?.contains(target)) return;
      const part = current.querySelector<HTMLElement>(`[id="${hash.slice(1)}"]`);
      if (part) {
        // Sommaire : on défile dans le volet, l'adresse reste celle du projet.
        event.preventDefault();
        part.scrollIntoView({ behavior: still() ? 'auto' : 'smooth' });
        part.tabIndex = -1;
        part.focus({ preventScroll: true });
      } else {
        // Lien vers une section de la page : le volet se ferme, la caméra prend le relais.
        release();
      }
    };

    // Phase de capture sur window : avant le gestionnaire du <Link> de Next et celui de la scène.
    window.addEventListener('click', onClick, { signal, capture: true });
    window.addEventListener('popstate', sync, { signal });
    window.addEventListener('hashchange', sync, { signal });
    for (const dialog of dialogs) {
      dialog.addEventListener(
        'cancel',
        (event) => {
          if (event.target !== dialog) return;
          event.preventDefault();
          // Une image agrandie est ouverte : Échap ne ferme qu'elle.
          if (!dialog.querySelector('[role="dialog"]')) void close();
        },
        { signal },
      );
      // Fermeture décidée par le navigateur (second Échap).
      dialog.addEventListener(
        'close',
        () => {
          if (current !== dialog) return;
          setHash(`#${dialog.dataset.reader}`, 'replaceState');
          release();
        },
        { signal },
      );
    }
    sync();

    return () => {
      controller.abort();
      release();
    };
  }, []);

  return <div ref={ref}>{children}</div>;
}
