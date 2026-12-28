'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Button } from '@/components/Button';
import { CornerBadge } from '@/components/CornerBadge';
import { CornerList } from '@/components/CornerList';
import { ExternalLink } from '@/components/ExternalLink';
import { ReaderHost } from '@/components/reader/ReaderHost';
import { TRACK, VIEWBOX, turnLabel } from '@/lib/circuit';
import { holdIntro } from '@/lib/intro';
import { CORNER_STAGE } from '@/lib/scene/corners';
import type { Pace, StageHandle } from '@/lib/scene/stage';
import type { SceneData } from '@/lib/scene/types';
import { EMAIL, GITHUB_URL, LINKEDIN_URL } from '@/lib/site';
import type { OnboardMedia, ProjectSummary } from '@/lib/types';
import styles from './HomeStage.module.css';
import { AdvanceBar } from './AdvanceBar';
import { AdvanceCursor } from './AdvanceCursor';
import { LapPlayer } from './LapPlayer';
import { PlayIcon } from './PlayIcon';
import { ProjectPanel } from './ProjectPanel';

type Props = {
  projects: ProjectSummary[];
  scene: SceneData;
  lap: OnboardMedia;
  intro: ReactNode;
  nav: ReactNode;
  footer: ReactNode;
  /** Détail complet de chaque projet (ProjectReader). */
  readers: ReactNode;
};

/** Le code de la scène est demandé dès le chargement de la page, avant l'hydratation. */
const importStage = () => import('@/lib/scene/stage');
if (typeof window !== 'undefined') importStage().catch(() => undefined);

/** loading : la scène se prépare ; ready : elle est affichée ; flat : pas de WebGL, page classique. */
type State = 'loading' | 'ready' | 'flat';

const LAP_FACTS = [
  { label: 'Vitesse maximale', value: '249 km/h' },
  { label: 'Au plus lent, à Adélaïde', value: '52 km/h' },
  { label: 'Dénivelé du circuit', value: '29 m' },
];

/** Hauteurs d'une section, en % de la fenêtre : le plan fixe, puis le trajet vers la section suivante. */
const span = (hold: number, tail: number) => ({ '--hold': hold, '--tail': tail }) as CSSProperties;

/** Trajet d'un virage au suivant : d'autant plus de défilement que la route est longue. */
function tailAfter(projects: ProjectSummary[], i: number): number {
  const next = projects[i + 1];
  if (!next) return 80;
  const meters = CORNER_STAGE[next.corner.id].apex - CORNER_STAGE[projects[i].corner.id].apex;
  return Math.round(Math.min(150, Math.max(70, 40 + meters * 0.06)));
}

/**
 * Accueil : la maquette 3D de Magny-Cours, parcourue d'étape en étape. Le contenu est du HTML classique, rendu
 * côté serveur ; lib/scene/stage.ts dessine la scène derrière lui et suit le défilement, que conduit un bouton.
 */
export function HomeStage({ projects, scene, lap, intro, nav, footer, readers }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<StageHandle | null>(null);
  const [state, setState] = useState<State>('loading');
  const [picked, setPicked] = useState(0);
  const [place, setPlace] = useState<{ section: number; pace: Pace }>({ section: 0, pace: 'still' });

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let cancelled = false;
    const start = async () => {
      const { loadStage } = await importStage();
      const stage = await loadStage(scene);
      if (cancelled) return;
      handleRef.current = stage.attach({
        root,
        onPlace: (section, pace) => setPlace({ section, pace }),
        onPick: setPicked,
        onLost: () => setState('flat'),
      });
      setState('ready');
      // La voiture et le premier clip finissent d'arriver derrière les feux.
      await stage.settled;
    };
    const task = start().catch((error) => {
      console.warn('[scène 3D] affichage classique', error);
      if (!cancelled) setState('flat');
    });
    // Les feux de départ restent allumés le temps de préparer la scène.
    holdIntro(task);
    return () => {
      cancelled = true;
      handleRef.current?.detach();
      handleRef.current = null;
    };
  }, [scene]);

  useEffect(() => {
    handleRef.current?.select(picked);
  }, [picked, state]);

  const peek = useCallback(
    (id: string) => {
      const index = projects.findIndex((p) => p.corner.id === id);
      setPicked(index);
      if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) handleRef.current?.peek(index);
    },
    [projects],
  );
  const leave = useCallback(() => handleRef.current?.peek(-1), []);
  const openLap = (slug?: string) => handleRef.current?.openLap(scene.projects.find((p) => p.slug === slug));
  const preloadLap = () => handleRef.current?.preloadLap();

  const lapButton = (variant: 'primary' | 'secondary') => (
    <Button
      variant={variant}
      className={`${styles.button} ${styles.needsStage}`}
      onClick={() => openLap()}
      onPointerEnter={preloadLap}
      onFocus={preloadLap}
    >
      <PlayIcon />
      Lancer un hot lap
    </Button>
  );

  return (
    <div ref={rootRef} className={styles.root} data-state={state}>
      <div className={styles.canvas} data-stage="canvas" aria-hidden="true" />
      <div className={styles.veil} data-stage="veil" aria-hidden="true" />
      {nav}

      <main id="contenu" className={styles.main}>
        <section id="accueil" className={styles.section} style={span(100, 70)} data-stage="section">
          <div className={`${styles.stage} ${styles.hero}`}>
            <div className={styles.intro}>{intro}</div>
            <div className={styles.list}>
              <CornerList projects={projects} selectedId={projects[picked]?.corner.id ?? ''} onPick={peek} onLeave={leave} />
            </div>
            <div
              className={styles.map}
              data-stage="map"
              role="img"
              aria-label={`Le circuit de Nevers Magny-Cours en 3D, avec les virages des projets : ${projects
                .map((p) => `${p.corner.name} (${p.title})`)
                .join(', ')}`}
            >
              <svg className={styles.flatMap} viewBox={VIEWBOX} aria-hidden="true" focusable="false">
                <path d={TRACK} fill="none" stroke="#141414" strokeWidth="12" strokeLinejoin="round" />
              </svg>
            </div>
            <div className={styles.lapBar}>
              <p>
                Mon record <b>{lap.record}</b>
              </p>
              {lapButton('secondary')}
            </div>
          </div>
        </section>

        {projects.map((project, i) => (
          <section
            key={project.slug}
            id={project.slug}
            className={styles.section}
            style={span(240, tailAfter(projects, i))}
            data-stage="section"
          >
            <div className={styles.stage}>
              <ProjectPanel project={project} onBoard={() => openLap(project.slug)} />
            </div>
          </section>
        ))}

        <section id="tour" className={styles.section} style={span(200, 80)} data-stage="section" aria-labelledby="tour-titre">
          <div className={styles.stage}>
            <div className={styles.article}>
              <h2 id="tour-titre">Le tour en {lap.record}</h2>
              <p>
                Chaque barre est une mesure de ma télémétrie dans Assetto Corsa. Sa hauteur suit la vitesse, le rouge marque les
                freinages.
              </p>
              <dl className={styles.figures}>
                {LAP_FACTS.map(({ label, value }) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              <div className={styles.actions}>
                {lapButton('primary')}
              </div>
            </div>
          </div>
        </section>

        <section id="contact" className={styles.section} style={span(130, 0)} data-stage="section" aria-labelledby="contact-titre">
          <div className={styles.stage}>
            <div className={styles.article}>
              <h2 id="contact-titre">Arrivée : me contacter</h2>
              <ul className={styles.contacts}>
                <li>
                  <a href={`mailto:${EMAIL}`}>{EMAIL}</a>
                </li>
                <li>
                  <ExternalLink href={LINKEDIN_URL}>LinkedIn</ExternalLink>
                </li>
                <li>
                  <ExternalLink href={GITHUB_URL}>GitHub</ExternalLink>
                </li>
              </ul>
              <div className={`${styles.actions} ${styles.again}`}>
                <Button href="#accueil" className={styles.button}>
                  C’est reparti pour un tour <span aria-hidden="true">↺</span>
                </Button>
              </div>
            </div>
          </div>
        </section>
      </main>

      <div className={styles.footer} data-arrived={place.section === projects.length + 2 && place.pace === 'still'}>{footer}</div>

      <div className={styles.pins} data-stage="pins">
        {projects.map((project, i) => (
          <a
            key={project.slug}
            href={`#${project.slug}`}
            aria-label={`${turnLabel(project.corner.turn)}, ${project.corner.name} : ${project.title}`}
          >
            <CornerBadge n={project.corner.turn} state={i === picked ? 'active' : 'inactive'} size={36} />
          </a>
        ))}
      </div>

      <AdvanceBar projects={projects} {...place} />
      <AdvanceCursor rootRef={rootRef} projects={projects} {...place} ready={state === 'ready'} />
      <LapPlayer media={lap} projectCount={projects.length} />
      <ReaderHost>{readers}</ReaderHost>
    </div>
  );
}
