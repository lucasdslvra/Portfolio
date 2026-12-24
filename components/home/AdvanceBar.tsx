import type { Pace } from '@/lib/scene/stage';
import type { ProjectSummary } from '@/lib/types';
import styles from './HomeStage.module.css';

type Props = {
  projects: ProjectSummary[];
  /** Étape affichée, ou visée pendant un trajet : accueil, un virage par projet, le tour, l'arrivée. */
  section: number;
  pace: Pace;
};

/**
 * Téléphone : le bouton qui fait avancer sur le circuit, à la place du défilement. Ce sont des liens vers
 * les sections ; lib/scene/stage.ts conduit la voiture pour `data-stage="advance"`, et fait voler la caméra sinon.
 */
export function AdvanceBar({ projects, section, pace }: Props) {
  const moving = pace !== 'still';
  const steps = [
    { id: 'accueil', go: 'Refaire un tour' },
    ...projects.map(({ slug, title }, i) => ({ id: slug, go: i ? `Vers ${title}` : 'Démarrer le tour' })),
    { id: 'tour', go: 'Boucler le tour' },
    { id: 'contact', go: 'Franchir l’arrivée' },
  ];
  const finished = section === steps.length - 1;
  const next = steps[finished ? 0 : section + 1];
  const previous = steps[section - 1];

  return (
    <nav className={styles.advance} aria-label="Avancer sur le circuit">
      {previous && (
        <a href={`#${previous.id}`} className={styles.back} aria-label="Étape précédente">
          <span aria-hidden="true">←</span>
        </a>
      )}
      <a
        href={`#${next.id}`}
        className={styles.forward}
        data-stage={finished ? undefined : 'advance'}
        aria-disabled={moving}
      >
        {pace === 'fast' ? 'En accéléré…' : moving ? 'En route…' : next.go}
        {!moving && <span aria-hidden="true">{finished ? '↺' : '→'}</span>}
      </a>
    </nav>
  );
}
