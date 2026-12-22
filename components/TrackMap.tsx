import { GRAVEL_TRAP, START_LINE, TRACK, VIEWBOX, turnLabel } from '@/lib/circuit';
import type { Point } from '@/lib/types';
import { StartLine } from './CheckeredFlag';
import styles from './TrackMap.module.css';

/** Ce dont la carte a besoin pour un projet : son virage (numéro officiel) et sa position dans le tour. */
export type MapCorner = {
  id: string;
  name: string;
  position: number;
  /** Numéro officiel du virage, affiché dans la pastille. */
  turn: string;
  segment: string;
  marker: Point;
};

type MiniProps = { variant: 'mini'; corner: MapCorner };
type OfftrackProps = { variant: 'offtrack' };

export type TrackMapProps = (MiniProps | OfftrackProps) & {
  className?: string;
};

function Track({ color, width = 12 }: { color: string; width?: number }) {
  return <path d={TRACK} fill="none" stroke={color} strokeWidth={width} strokeLinejoin="round" strokeLinecap="round" />;
}

function Segment({ d, color, width }: { d: string; color: string; width: number }) {
  return <path d={d} fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />;
}

function Badge({ corner, r, fill, text, fontSize }: {
  corner: MapCorner; r: number; fill: string; text: string; fontSize: number;
}) {
  const [x, y] = corner.marker;
  return (
    <g className={styles.pin}>
      <circle cx={x} cy={y} r={r} fill={fill} />
      <text x={x} y={y + fontSize * 0.35} textAnchor="middle" fontSize={badgeFontSize(corner.turn, fontSize)} fontWeight="700" fill={text} className={styles.label}>
        {corner.turn}
      </text>
    </g>
  );
}

/** Les numéros à deux chiffres ou doubles (« 12-13 ») rétrécissent pour rester dans la pastille. */
export function badgeFontSize(turn: string, base: number): number {
  if (turn.length >= 4) return base * 0.55;
  if (turn.length >= 2) return base * 0.8;
  return base;
}

export function TrackMap(props: TrackMapProps) {
  const className = [styles.map, props.className].filter(Boolean).join(' ');

  if (props.variant === 'mini') {
    const { corner } = props;
    return (
      <svg viewBox={VIEWBOX} role="img" aria-label={`Mini-carte de Magny-Cours : ${turnLabel(corner.turn).toLowerCase()}, ${corner.name}, est mis en évidence`} className={className}>
        <Track color="#D6D5D1" />
        <Segment d={corner.segment} color="#141414" width={14} />
        <Badge corner={corner} r={22} fill="#C4161C" text="#FFFFFF" fontSize={20} />
      </svg>
    );
  }

  const { x, y } = GRAVEL_TRAP;
  return (
    <svg viewBox={VIEWBOX} role="img" aria-label="Le circuit de Magny-Cours, avec un point rouge sorti de la piste dans le bac à graviers de l'épingle d'Adélaïde" className={className}>
      <ellipse cx={x} cy={y - 2} rx="66" ry="24" fill="#EFE7D6" stroke="#C9BFA8" strokeWidth="2" strokeDasharray="4 6" />
      <Track color="#141414" />
      <path d={`M250 404 C200 420 160 436 ${x + 8} ${y - 3}`} fill="none" stroke="#C4161C" strokeWidth="3" strokeDasharray="6 6" />
      <circle cx={x} cy={y} r="11" fill="#C4161C" />
      <g className={styles.caption}>
        <text x="232" y="474" fontSize="15" fill="#6A6A66" className={styles.label}>
          vous êtes ici · graviers d&apos;Adélaïde
        </text>
        <path d={`M228 469 L${x + 16} ${y + 2}`} stroke="#6A6A66" strokeWidth="1.5" />
      </g>
      <StartLine {...START_LINE} />
    </svg>
  );
}
