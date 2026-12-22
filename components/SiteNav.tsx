import { getProjects } from '@/lib/projects';
import { EMAIL, GITHUB_URL, SITE_NAME } from '@/lib/site';
import { MobileNav } from './MobileNav';
import styles from './SiteNav.module.css';
import { TrackGlyph } from './TrackGlyph';

/** home : la scène occupe tout l'écran, l'en-tête est fixe et les liens font voler la caméra. */
export function SiteNav({ home = false }: { home?: boolean }) {
  const base = home ? '' : '/';
  const projects = getProjects().map((p) => ({
    id: p.corner.id,
    turn: p.corner.turn,
    marker: p.corner.marker,
    title: p.title,
    href: `${base}#${p.slug}`,
  }));

  return (
    <header className={home ? `${styles.header} ${styles.home}` : styles.header}>
      <a href="#contenu" className="skip-link">
        Aller au contenu
      </a>
      <div className={`container ${styles.inner}`}>
        <a href={`${base}#accueil`} className={styles.brand} aria-current={home ? 'page' : undefined}>
          <TrackGlyph />
          <span>{SITE_NAME}</span>
        </a>
        <nav aria-label="Navigation principale" className={styles.links}>
          <a href={projects[0]?.href ?? `${base}#accueil`}>
            Projets
          </a>
          <a href={`${base}#contact`}>
            Contact
          </a>
          <a href={GITHUB_URL} target="_blank" rel="noopener">
            GitHub <span aria-hidden="true">↗</span>
            <span className="visually-hidden"> (nouvel onglet)</span>
          </a>
        </nav>
        <MobileNav base={base} projects={projects} email={EMAIL} github={GITHUB_URL} />
      </div>
    </header>
  );
}
