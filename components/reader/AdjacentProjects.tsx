import type { Adjacent } from '@/lib/types';
import styles from './AdjacentProjects.module.css';

/** Virage précédent / suivant. Aux extrémités du tour : la ligne d'arrivée (contact). */
export function AdjacentProjects({ previous, next }: Adjacent) {
  return (
    <nav aria-label="Projets voisins" className={styles.nav}>
      <a href={previous?.href ?? '#contact'} className={styles.link} rel="prev">
        <span className={styles.label}>{previous ? 'Virage précédent' : 'Ligne d’arrivée'}</span>
        <span className={styles.title}>{previous?.title ?? 'Me contacter'}</span>
      </a>
      <a href={next?.href ?? '#contact'} className={`${styles.link} ${styles.next}`} rel="next">
        <span className={styles.label}>{next ? 'Virage suivant' : 'Ligne d’arrivée'}</span>
        <span className={styles.title}>{next?.title ?? 'Me contacter'}</span>
      </a>
    </nav>
  );
}
