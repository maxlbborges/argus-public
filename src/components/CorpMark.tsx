/**
 * Original mark for the fictional parent corporation (default "KOKUSEKI / 黒石", black stone):
 * a faceted stone — hexagonal frame around three isometric facets.
 */
export function CorpMark({ size = 40, animate = false }: { size?: number; animate?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={animate ? 'corpmark draw' : 'corpmark'} aria-hidden>
      <path className="cm-frame" d="M32 3 57 17.5v29L32 61 7 46.5v-29Z" fill="none" stroke="var(--red)" strokeWidth="2.2" />
      <g className="cm-facets">
        <path d="M32 12.5 49 22.5 32 32.2 15 22.5Z" fill="var(--red)" />
        <path d="M14.5 26.4 30 35.4V54L14.5 45Z" fill="var(--red)" opacity="0.72" />
        <path d="M34 35.4 49.5 26.4V45L34 54Z" fill="var(--red)" opacity="0.42" />
      </g>
    </svg>
  );
}
