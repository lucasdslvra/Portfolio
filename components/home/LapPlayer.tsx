import { CheckeredFlag } from '@/components/CheckeredFlag';
import { TRACK, VIEWBOX } from '@/lib/circuit';
import { numberToWords } from '@/lib/format';
import { TURN_COUNT } from '@/lib/lap';
import { ledColor } from '@/lib/scene/lapData';
import { LED_COUNT } from '@/lib/telemetry';
import type { OnboardMedia } from '@/lib/types';
import { DriveControls, DriveOverlay } from './DriveControls';
import styles from './LapPlayer.module.css';

const VIEWS = [
  { id: 'chase', label: 'Poursuite' },
  { id: 'heli', label: 'Hélico' },
  { id: 'board', label: 'À bord' },
];

type Props = { media: OnboardMedia; projectCount: number };

/**
 * Hot lap en plein écran : habillage TV par-dessus la scène 3D ou la vidéo embarquée.
 * Ce composant ne rend que la structure ; lib/scene/lapPlayer.ts la pilote à chaque image
 * grâce aux attributs data-lap.
 */
export function LapPlayer({ media, projectCount }: Props) {
  return (
    <div
      className={styles.player}
      data-stage="player"
      data-view="chase"
      data-mode="replay"
      data-project="false"
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Replay du tour"
      hidden
    >
      <div className={styles.inset}>
        <video data-lap="film" muted loop playsInline preload="none" poster={media.poster} disablePictureInPicture tabIndex={-1}>
          {media.clipWebm && <source src={media.clipWebm} type="video/webm" />}
          <source src={media.clip} type="video/mp4" />
        </video>
        <button type="button" data-lap="inset" aria-label="Agrandir la vue embarquée" />
      </div>

      <div className={styles.badge}>
        <span className={styles.live} data-lap="badge">
          Onboard
        </span>
        <span data-lap="turn" />
      </div>

      <div className={styles.times}>
        <div className={styles.chrono}>
          <span>Chrono</span>
          <b data-lap="chrono">0:00.000</b>
        </div>
        <div className={styles.record}>
          <span>Record perso</span>
          <span>{media.record}</span>
        </div>
        <div className={styles.record} hidden>
          <span>Ton meilleur</span>
          <span data-lap="best" />
        </div>
        <div className={styles.map}>
          <svg viewBox={VIEWBOX} aria-hidden="true" focusable="false">
            <path d={TRACK} fill="none" stroke="#141414" strokeWidth="18" strokeLinejoin="round" />
            <path data-lap="sector" fill="none" stroke="#c4161c" strokeWidth="18" strokeLinejoin="round" strokeLinecap="round" />
            <circle data-lap="dot" r="24" fill="#fff" stroke="#c4161c" strokeWidth="10" />
          </svg>
          <p>
            Altitude <b data-lap="altitude" />
          </p>
        </div>
      </div>

      <div className={styles.lower}>
        <div className={styles.name}>
          <span className={styles.number}>
            <span data-lap="number" />
            <CheckeredFlag size="large" />
          </span>
          <span className={styles.titles}>
            <strong data-lap="title">Hot lap</strong>
            <small data-lap="meta">Tour complet · Nevers Magny-Cours · 4,4 km</small>
          </span>
        </div>
        <p data-lap="short">
          {`Un tour complet du circuit dans Assetto Corsa : ${TURN_COUNT} virages, de la ligne à la ligne. ` +
            `${projectCount > 1 ? 'Mes projets sont' : 'Mon projet est'} dans ${numberToWords(projectCount)} d’entre eux.`}
        </p>
      </div>

      <div className={styles.telemetry}>
        <div className={styles.leds} data-lap="leds">
          {Array.from({ length: LED_COUNT }, (_, i) => (
            <i key={i} style={{ background: ledColor(i) }} />
          ))}
        </div>
        <div className={styles.dials}>
          <div className={styles.gear}>
            <small>Rapport</small>
            <b data-lap="gear">2</b>
          </div>
          <div>
            <b data-lap="speed">0</b>
            <small>km/h</small>
          </div>
          <div className={styles.gauge}>
            <span>
              <i className={styles.throttle} data-lap="throttle" />
            </span>
            <small>Gaz</small>
          </div>
          <div className={styles.gauge}>
            <span>
              <i className={styles.brake} data-lap="brake" />
            </span>
            <small>Frein</small>
          </div>
        </div>
      </div>

      <DriveOverlay />

      <div className={styles.bar}>
        <DriveControls />
        <button type="button" className={styles.play} data-lap="play" aria-label="Pause">
          <svg viewBox="0 0 12 12" aria-hidden="true" focusable="false">
            <path className={styles.pauseIcon} d="M1 0h3.5v12H1zM7.5 0H11v12H7.5z" />
            <path className={styles.playIcon} d="M2 0 12 6 2 12z" />
          </svg>
        </button>
        <div className={styles.timeline}>
          <svg viewBox="0 0 1000 40" preserveAspectRatio="none" aria-hidden="true" focusable="false">
            <path data-lap="profile" fill="#e3e2de" />
            <path data-lap="sectors" fill="#c4161c" />
          </svg>
          <input data-lap="seek" type="range" min="0" max="100.2" step="0.05" defaultValue="0" aria-label="Position dans le tour" />
        </div>
        <button type="button" className={styles.sound} data-lap="sound" aria-label="Son" aria-pressed="true" aria-keyshortcuts="M">
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path className={styles.speaker} d="M3 9h4l6-5v16l-6-5H3z" />
            <path className={styles.waves} d="M16.5 8.5a5 5 0 0 1 0 7M19 5.5a9 9 0 0 1 0 13" />
            <path className={styles.crossed} d="m16.5 9 5 6M21.5 9l-5 6" />
          </svg>
        </button>
        <div className={styles.views} role="group" aria-label="Caméra">
          {VIEWS.map(({ id, label }) => (
            <button key={id} type="button" data-view-button={id} aria-pressed={id === 'chase'}>
              {label}
            </button>
          ))}
        </div>
        <button type="button" className={styles.quit} data-lap="quit">
          Quitter
        </button>
      </div>
    </div>
  );
}
