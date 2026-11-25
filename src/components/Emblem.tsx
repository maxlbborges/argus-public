/**
 * Original TENSHU mark: an abstracted castle keep — three stacked angular roofs inside a split diamond.
 * (Deliberately not any real corporation's logo.)
 */
export function Emblem({ size = 40, animate = false }: { size?: number; animate?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={animate ? 'emblem draw' : 'emblem'} aria-label="TENSHU">
      <path className="em-frame" d="M32 2 62 32 32 62 2 32Z" fill="none" stroke="var(--red)" strokeWidth="2" />
      <path className="em-frame" d="M32 9 55 32 32 55 9 32Z" fill="none" stroke="var(--red)" strokeWidth="0.75" opacity="0.6" />
      <g className="em-keep" fill="var(--red)">
        <path d="M32 15 42 22H22Z" />
        <path d="M32 23 46 31H18Z" />
        <path d="M32 32 50 41H14Z" />
        <rect x="26" y="41" width="12" height="7" />
      </g>
      <path d="M32 48v6" stroke="var(--red)" strokeWidth="2" />
    </svg>
  );
}
