import styles from './DriveControls.module.css';

/** Conduite au clavier, par-dessus la vue Poursuite : bouton d'entrée, feux de départ, aide et résultat du tour. */
export function DriveOverlay() {
  return (
    <>
      <button type="button" className={styles.take} data-lap="drive">
        <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
          <circle cx="10" cy="10" r="8" />
          <path d="M2.4 8.6h15.2M10 12v6M7 12h6" />
        </svg>
        Prendre le volant
      </button>
      <div className={styles.center}>
        <div className={styles.lights} data-lap="lights" aria-hidden="true" hidden>
          {Array.from({ length: 5 }, (_, i) => (
            <i key={i} />
          ))}
        </div>
        <p className={styles.hint} data-lap="hint" hidden>
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> <kbd>←</kbd> <kbd>→</kbd> ou <kbd>Z</kbd> <kbd>Q</kbd> <kbd>S</kbd> <kbd>D</kbd> pour conduire
          </span>
          <span>
            <kbd>R</kbd> pour revenir sur la piste
          </span>
        </p>
        <p className={styles.result} data-lap="result" role="status" hidden />
      </div>
    </>
  );
}

/** Commandes de la barre du bas pendant la conduite. */
export function DriveControls() {
  return (
    <div className={styles.controls}>
      <button type="button" data-lap="restart">
        Recommencer
      </button>
      <button type="button" data-lap="recover">
        Remettre sur la piste
      </button>
      <button type="button" data-lap="replay">
        Rendre le volant
      </button>
    </div>
  );
}
