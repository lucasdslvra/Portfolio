import { HomeStage } from '@/components/home/HomeStage';
import { SceneCredits } from '@/components/home/SceneCredits';
import { ScenePreloads } from '@/components/home/ScenePreloads';
import { ProjectReader } from '@/components/reader/ProjectReader';
import { SiteFooter } from '@/components/SiteFooter';
import { SiteNav } from '@/components/SiteNav';
import { versioned } from '@/lib/assets';
import { HOT_LAP } from '@/lib/lap';
import { getProjectDetails, getProjects } from '@/lib/projects';
import { getSceneData } from '@/lib/scene/content';
import { personJsonLd, projectsJsonLd } from '@/lib/site';
import styles from './page.module.css';

export default function HomePage() {
  const projects = getProjects();
  const scene = getSceneData(projects);
  const lap = {
    ...HOT_LAP,
    clip: versioned(HOT_LAP.clip),
    clipWebm: versioned(HOT_LAP.clipWebm),
    poster: versioned(HOT_LAP.poster),
  };

  const intro = (
    <div className={styles.intro}>
      <h1 className="h1">
        <span>Lucas</span> <span>Da Silveira</span>
      </h1>
      <p className={`lead ${styles.lead}`}>
        Étudiant en informatique. Je développe des applis et des sites, et je roule sur Assetto Corsa. Sur ce tour de
        Magny-Cours, chaque virage numéroté mène à un projet.
      </p>
    </div>
  );

  return (
    <>
      <ScenePreloads assets={scene.assets} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(personJsonLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(projectsJsonLd(projects)) }} />
      <HomeStage
        projects={projects}
        scene={scene}
        lap={lap}
        intro={intro}
        nav={<SiteNav home />}
        footer={
          <SiteFooter>
            <SceneCredits />
          </SiteFooter>
        }
        readers={getProjectDetails().map((project) => (
          <ProjectReader key={project.slug} project={project} />
        ))}
      />
    </>
  );
}
