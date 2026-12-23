import { Button } from '@/components/Button';
import { ExternalLink } from '@/components/ExternalLink';
import { MetaList } from '@/components/MetaList';
import { primaryExternal } from '@/components/ProjectLinks';
import { TrackMap } from '@/components/TrackMap';
import { formatDate } from '@/lib/format';
import { toMapCorner } from '@/lib/map';
import type { ProjectSummary } from '@/lib/types';
import styles from './ReaderHeader.module.css';

export function ReaderHeader({ project, titleId }: { project: ProjectSummary; titleId: string }) {
  const external = primaryExternal(project);
  const codeLink = project.links.demo && project.links.code ? project.links.code : null;
  return (
    <header className={styles.header}>
      <div className={`container ${styles.inner}`}>
        <div className={styles.main}>
          <h2 id={titleId} className={styles.title}>
            {project.title}
          </h2>
          <p className={`lead ${styles.lead}`}>{project.description}</p>
          {(external || codeLink) && (
            <div className={styles.actions}>
              {external && (
                <Button href={external.href} external className={styles.primary}>
                  {external.label}
                </Button>
              )}
              {codeLink && <ExternalLink href={codeLink} className={styles.secondary}>Code source sur GitHub</ExternalLink>}
            </div>
          )}
        </div>
        <div className={styles.side}>
          <div className={styles.map}>
            <TrackMap variant="mini" corner={toMapCorner(project)} />
          </div>
          <div className={styles.meta}>
            <MetaList
              compact
              items={[
                { label: 'Date', value: project.dateLabel ?? formatDate(project.date) },
                { label: 'Type', value: project.categoryLabel },
                { label: 'Statut', value: project.status },
                { label: 'Stack', value: project.stack.join(', ') },
              ]}
            />
          </div>
        </div>
      </div>
    </header>
  );
}
