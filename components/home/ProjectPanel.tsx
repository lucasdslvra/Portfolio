import Image from 'next/image';
import { Button } from '@/components/Button';
import { CornerBadge } from '@/components/CornerBadge';
import { ExternalLink } from '@/components/ExternalLink';
import { primaryExternal } from '@/components/ProjectLinks';
import { turnLabel } from '@/lib/circuit';
import { formatMonthYear } from '@/lib/format';
import type { ProjectSummary } from '@/lib/types';
import styles from './HomeStage.module.css';
import { PlayIcon } from './PlayIcon';

type Props = { project: ProjectSummary; onBoard: () => void };

/** Texte d'un virage : le projet, à côté de son écran géant. */
export function ProjectPanel({ project, onBoard }: Props) {
  const { corner } = project;
  const external = primaryExternal(project);
  return (
    <>
      <article className={styles.article} aria-labelledby={`${project.slug}-titre`}>
        <p className={styles.corner}>
          <CornerBadge n={corner.turn} state="active" size={32} />
          <span>
            <span className="visually-hidden">{turnLabel(corner.turn)}, </span>
            {corner.name}
          </span>
        </p>
        <h2 id={`${project.slug}-titre`}>
          {project.title}
        </h2>
        <p className={styles.summary}>{project.description}</p>
        <dl className={styles.facts}>
          <dt>Type</dt>
          <dd>
            {project.categoryLabel}, {formatMonthYear(project.date)}
          </dd>
          <dt>Stack</dt>
          <dd>{project.stack.join(', ')}</dd>
          <dt>Statut</dt>
          <dd>{project.status}</dd>
        </dl>
        <div className={styles.actions}>
          <Button href={project.href} className={styles.button}>
            Lire le projet<span className="visually-hidden"> {project.title}</span>
          </Button>
          {project.onboard && (
            <Button variant="secondary" className={`${styles.button} ${styles.needsStage}`} onClick={onBoard}>
              <PlayIcon />
              Monter à bord
            </Button>
          )}
          {external && (
            <ExternalLink href={external.href} className={styles.external}>
              {external.label}
            </ExternalLink>
          )}
        </div>
      </article>
      <div className={styles.still}>
        <Image src={project.cover} alt="" fill sizes="(max-width: 820px) 100vw, 50vw" />
      </div>
    </>
  );
}
