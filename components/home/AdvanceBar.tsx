import type { Pace } from '@/lib/scene/stage';
import type { ProjectSummary } from '@/lib/types';
import styles from './HomeStage.module.css';

type Props = {
  projects: ProjectSummary[];
  /** Étape affichée, ou visée pendant un trajet : accueil, un virage par projet, le tour, l'arrivée. */
  section: number;
  pace: Pace;
};

/** Ce que le bouton propose à chaque étape : son texte, et où il mène. */
export function advanceState({ projects, section, pace }: Props) {
  const steps = [
    { id: 'accueil', go: 'Refaire un tour' },
    ...projects.map(({ slug, title }, i) => ({ id: slug, go: i ? `Vers ${title}` : 'Démarrer le tour' })),
    { id: 'tour', go: 'Boucler le tour' },
    { id: 'contact', go: 'Franchir l’arrivée' },
  ];
  const finished = section === steps.length - 1;
  const next = steps[finished ? 0 : section + 1];
  const moving = pace !== 'still';
  const label = pace === 'fast' ? 'En accéléré…' : moving ? 'En route…' : next.go;
  return { finished, moving, label, next, previous: steps[section - 1] };
}

/**
 * Le bouton qui fait avancer sur le circuit, à la place du défilement. Ce sont des liens vers les sections ;
 * lib/scene/stage.ts conduit la voiture pour `data-stage="advance"`, et fait voler la caméra sinon.
 * Avec une souris, c'est le curseur qui le remplace (AdvanceCursor) : il ne se montre alors qu'au clavier.
 */
export function AdvanceBar(props: Props) {
  const { finished, moving, label, next, previous } = advanceState(props);

  return (
    <nav className={styles.advance} aria-label="Avancer sur le circuit" data-arrived={finished && !moving}>
      {previous && (
        <a href={`#${previous.id}`} className={styles.back} data-stage="back" aria-label="Étape précédente">
          <span aria-hidden="true">←</span>
        </a>
      )}
      <a
        href={`#${next.id}`}
        className={styles.forward}
        data-stage={finished ? undefined : 'advance'}
        aria-disabled={moving}
      >
        {label}
        {!moving && <span aria-hidden="true">{finished ? '↺' : '→'}</span>}
      </a>
    </nav>
  );
}
