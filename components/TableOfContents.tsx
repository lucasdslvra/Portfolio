import type { TocEntry } from '@/lib/types';
import styles from './TableOfContents.module.css';

function Links({ toc }: { toc: TocEntry[] }) {
  return (
    <ol className={styles.list}>
      {toc.map((entry) => (
        <li key={entry.id}>
          <a href={`#${entry.id}`}>
            {entry.title}
          </a>
        </li>
      ))}
    </ol>
  );
}

/** Sommaire : liste collante sur desktop, <details> repliable sur mobile. */
export function TableOfContents({ toc, variant }: { toc: TocEntry[]; variant: 'desktop' | 'mobile' }) {
  if (toc.length === 0) return null;
  if (variant === 'mobile') {
    return (
      <details className={styles.details}>
        <summary>Sommaire</summary>
        <nav aria-label="Sommaire">
          <Links toc={toc} />
        </nav>
      </details>
    );
  }
  return (
    <nav aria-label="Sommaire" className={styles.desktop}>
      <p className={styles.heading} aria-hidden="true">
        Sommaire
      </p>
      <Links toc={toc} />
    </nav>
  );
}
