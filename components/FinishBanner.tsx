import { Button } from './Button';
import styles from './FinishBanner.module.css';

/** Bandeau de fin de la page Projets, vers le contact. */
export function FinishBanner() {
  return (
    <section className={styles.banner} aria-labelledby="fin-projets">
      <div className={`container ${styles.inner}`}>
        <h2 id="fin-projets" className={styles.question}>
          Un projet vous parle ?
        </h2>
        <Button href="/contact" variant="secondary">
          Arrivée : me contacter
        </Button>
      </div>
    </section>
  );
}
