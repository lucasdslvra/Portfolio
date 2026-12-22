type Props = { size?: number };

/** Logo : un L en forme de virage, avec le vibreur rouge à la corde. Version petite taille : app/icon.svg. */
export function Logo({ size = 28 }: Props) {
  return (
    <svg width={size} height={size} viewBox="24 20 212 212" aria-hidden="true" focusable="false">
      <path d="M28 24H88V104A64 64 0 0 0 152 168H232V228H152A124 124 0 0 1 28 104Z" fill="var(--ink)" />
      <path d="M100 104A52 52 0 0 0 152 156V128A24 24 0 0 1 128 104Z" fill="var(--red)" />
    </svg>
  );
}
