/**
 * ARGUS mark: the eye of Argus Panoptes inside a ring of smaller eyes (the "hundred eyes").
 * Original drawing, built from plain shapes.
 */
const RING = Array.from({ length: 16 }, (_, i) => {
  const a = (i / 16) * Math.PI * 2;
  return { x: 32 + Math.cos(a) * 24.5, y: 32 + Math.sin(a) * 24.5 };
});

export function Emblem({ size = 40, animate = false }: { size?: number; animate?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={animate ? 'emblem draw' : 'emblem'} aria-label="ARGUS">
      <circle className="em-frame" cx="32" cy="32" r="30" fill="none" stroke="var(--red)" strokeWidth="2" />
      <circle className="em-frame" cx="32" cy="32" r="20" fill="none" stroke="var(--red)" strokeWidth="0.75" opacity="0.6" />
      <g className="em-ring" fill="var(--red)">
        {RING.map((p, i) => (
          <circle key={i} cx={p.x} cy={p.y} r="1.4" style={{ '--i': i } as React.CSSProperties} />
        ))}
      </g>
      <g className="em-eye">
        <path d="M14 32Q32 16 50 32Q32 48 14 32Z" fill="none" stroke="var(--hl-c)" strokeWidth="2" />
        <circle cx="32" cy="32" r="7" fill="var(--red)" />
        <circle cx="32" cy="32" r="3" fill="var(--bg)" />
      </g>
    </svg>
  );
}
