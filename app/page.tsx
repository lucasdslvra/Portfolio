import { HomeStage } from '@/components/home/HomeStage';
import { SceneCredits } from '@/components/home/SceneCredits';
import { SiteFooter } from '@/components/SiteFooter';
import { SiteNav } from '@/components/SiteNav';
import { versioned } from '@/lib/assets';
import { numberToWords } from '@/lib/format';
import { HOT_LAP } from '@/lib/lap';
import { getProjects } from '@/lib/projects';
import { getSceneData } from '@/lib/scene/content';
import { personJsonLd } from '@/lib/site';
import styles from './page.module.css';

export default function HomePage() {
  const projects = getProjects();
  const n = projects.length;
  const words = numberToWords(n);
  const corners = n > 1 ? `${words} virages` : `${words} virage`;
  const items = n > 1 ? `${words} projets` : `${words} projet`;
  const lap = {
    ...HOT_LAP,
    clip: versioned(HOT_LAP.clip),
    clipWebm: versioned(HOT_LAP.clipWebm),
    poster: versioned(HOT_LAP.poster),
  };

  const intro = (
    <div className={styles.intro}>
      <div className={styles.titles}>
        <h1 className="h1">Lucas Da Silveira</h1>
        <p className={styles.role}>Étudiant en informatique</p>
      </div>
      <p className={`lead ${styles.lead}`}>
        Moi c&apos;est Lucas, étudiant en informatique passionné de développement. Un tour de Magny-Cours,{' '}
        <span className={styles.hoverOnly}>
          {corners}, {items} : {n > 1 ? 'survolez-en un' : 'survolez-le'} pour monter à bord.
        </span>
        <span className={styles.touchOnly}>{corners} : mes projets.</span>
      </p>
    </div>
  );

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(personJsonLd) }} />
      <HomeStage
        projects={projects}
        scene={getSceneData(projects)}
        lap={lap}
        intro={intro}
        nav={<SiteNav current="accueil" />}
        footer={
          <SiteFooter>
            <SceneCredits />
          </SiteFooter>
        }
      />
    </>
  );
}
