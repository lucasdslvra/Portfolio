'use client';

import type { FocusEvent } from 'react';
import { turnLabel } from '@/lib/circuit';
import { formatShortDate } from '@/lib/format';
import type { ProjectSummary } from '@/lib/types';
import { CheckeredFlag } from './CheckeredFlag';
import { CornerBadge } from './CornerBadge';
import styles from './CornerList.module.css';

type Props = {
  projects: ProjectSummary[];
  selectedId: string;
  /** Survol ou focus d'une ligne : sélectionne le virage et lève son écran dans la scène. */
  onPick: (id: string) => void;
  /** Sortie de la liste (souris ou focus) : retour à la carte. */
  onLeave: () => void;
};

export function CornerList({ projects, selectedId, onPick, onLeave }: Props) {
  const onBlur = (event: FocusEvent<HTMLOListElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onLeave();
  };

  return (
    <ol
      className={styles.list}
      aria-label="Les virages du tour"
      onMouseLeave={onLeave}
      onBlur={onBlur}
    >
      {projects.map((project) => {
        const selected = project.corner.id === selectedId;
        return (
          <li key={project.slug}>
            <a
              href={`#${project.slug}`}
              className={styles.row}
              data-selected={selected}
              onMouseEnter={() => onPick(project.corner.id)}
              onFocus={() => onPick(project.corner.id)}
            >
              <CornerBadge n={project.corner.turn} state={selected ? 'active' : 'inactive'} />
              <span className={styles.text}>
                <span className={styles.name}>{project.title}</span>
                <span className={styles.corner}>
                  <span className="visually-hidden">{turnLabel(project.corner.turn)}, </span>
                  {project.corner.name}
                </span>
              </span>
              <time className={styles.date} dateTime={project.date.slice(0, 10)}>
                {formatShortDate(project.date)}
              </time>
            </a>
          </li>
        );
      })}
      <li>
        <a href="#contact" className={`${styles.row} ${styles.finish}`} onMouseEnter={onLeave} onFocus={onLeave}>
          <CheckeredFlag />
          <span className={styles.name}>Arrivée : me contacter</span>
        </a>
      </li>
    </ol>
  );
}
