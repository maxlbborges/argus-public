/**
 * Mark for the realm that "presents" ARGUS (default TERRA / ΓΑΙΑ, the earth):
 * a laurel wreath around the globe of the earth.
 */
const LEAVES = Array.from({ length: 6 }, (_, i) => i);

function Branch({ side }: { side: 1 | -1 }) {
  return (
    <g transform={side === -1 ? 'translate(64 0) scale(-1 1)' : undefined}>
      <path className="rm-stem" d="M30 58C14 54 6 40 9 22" fill="none" stroke="var(--hl-c)" strokeWidth="1.4" />
      {LEAVES.map((i) => {
        const t = i / (LEAVES.length - 1);
        const x = 29 - 19 * t + 4 * Math.sin(t * Math.PI);
        const y = 57 - 34 * t;
        const rot = -60 - 60 * t;
        return <ellipse key={i} className="rm-leaf" cx={x} cy={y} rx="4.4" ry="1.9" transform={`rotate(${rot} ${x} ${y})`} fill="var(--hl-c)" />;
      })}
    </g>
  );
}

export function RealmMark({ size = 40, animate = false }: { size?: number; animate?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={animate ? 'realmmark draw' : 'realmmark'} aria-hidden>
      <Branch side={1} />
      <Branch side={-1} />
      <g className="rm-globe">
        <circle className="rm-frame" cx="32" cy="30" r="13" fill="none" stroke="var(--red)" strokeWidth="2" />
        <path d="M19 30h26M32 17v26" stroke="var(--red)" strokeWidth="1" opacity="0.7" />
        <ellipse cx="32" cy="30" rx="6" ry="13" fill="none" stroke="var(--red)" strokeWidth="1" opacity="0.7" />
      </g>
    </svg>
  );
}
