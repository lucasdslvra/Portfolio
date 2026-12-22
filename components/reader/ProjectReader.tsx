import { CornerBadge } from '@/components/CornerBadge';
import { Mdx } from '@/components/mdx/Mdx';
import { TableOfContents } from '@/components/TableOfContents';
import { turnLabel } from '@/lib/circuit';
import { readerId } from '@/lib/reader';
import { getAdjacent, toSummary } from '@/lib/projects';
import type { ProjectDetail } from '@/lib/types';
import { AdjacentProjects } from './AdjacentProjects';
import styles from './ProjectReader.module.css';
import { ReaderHeader } from './ReaderHeader';

/**
 * Détail complet d'un projet, dans un volet par-dessus la scène. Rendu côté serveur, donc lisible par
 * les moteurs de recherche et sans JavaScript (:target) ; ReaderHost l'ouvre et le ferme.
 */
export function ProjectReader({ project }: { project: ProjectDetail }) {
  const id = readerId(project.slug);
  const titleId = `${id}-titre`;
  const toc = project.toc.map((entry) => ({ ...entry, id: `${project.slug}-${entry.id}` }));
  return (
    <dialog id={id} className={styles.dialog} aria-labelledby={titleId} data-reader={project.slug}>
      <div className={styles.scrim} data-reader-close />
      <div className={styles.sheet} data-reader-sheet>
        <div className={styles.bar}>
          <CornerBadge n={project.corner.turn} state="active" size={32} />
          <p>
            <span className="visually-hidden">{turnLabel(project.corner.turn)}, </span>
            {project.corner.name}
          </p>
          <a href={`#${project.slug}`} className={styles.close} data-reader-close>
            Fermer
          </a>
        </div>
        <ReaderHeader project={toSummary(project)} titleId={titleId} />
        <div className={`container ${styles.body}`}>
          <div className={styles.aside}>
            <div className={styles.sticky}>
              <TableOfContents toc={toc} variant="desktop" />
            </div>
          </div>
          <div className={styles.mobileToc}>
            <TableOfContents toc={toc} variant="mobile" />
          </div>
          <article className={styles.article} aria-labelledby={titleId}>
            <Mdx code={project.code} idPrefix={project.slug} />
            <AdjacentProjects {...getAdjacent(project.slug)} />
          </article>
        </div>
      </div>
    </dialog>
  );
}
