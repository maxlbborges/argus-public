import { useMemo, useState } from 'react';
import type { AgentUnit, Project, SkillUnit } from '../../shared/types.ts';
import { useStore } from '../store.tsx';
import { ago, cx, isFire, PRIO_WEIGHT, progress, sessionHeroName } from '../lib.ts';

const W = 900;
const H = 560;
const CX = W / 2;
const CY = H / 2 + 6;
const R1 = { x: 215, y: 160 };
const R2 = { x: 395, y: 238 };
const MAX_SHARED = 34;
const WEEK = 7 * 24 * 3600 * 1000;

type Unit = (AgentUnit & { kind: 'agent' }) | (SkillUnit & { kind: 'skill' });

interface PNode {
  id: string;
  x: number;
  y: number;
  a: number;
  p: Project;
}
interface UNode {
  id: string;
  x: number;
  y: number;
  u: Unit;
  parent?: string;
  hot: boolean;
}

const pt = (a: number, r: { x: number; y: number }) => ({ x: CX + r.x * Math.cos(a), y: CY + r.y * Math.sin(a) });
const statusColor: Record<string, string> = {
  active: 'var(--st-active)',
  queued: 'var(--st-queued)',
  paused: 'var(--st-paused)',
  done: 'var(--st-done)',
};

/** `showShared`: also draw heroes and relics that don't belong to a labor (user, plugin, manual). Off by default to keep the map readable. */
/** One line on what a hero is doing now, or what it last did. */
function HeroDoing({ u }: { u: Unit }) {
  const { liveByHero, liveByRelic, employment } = useStore();
  if (u.kind === 'skill') {
    const r = liveByRelic.get(u.id);
    return r ? <div className="tip-doing live">⚡ In use {ago(r.at)} ago</div> : null;
  }
  const e = employment.get(u.id);
  if (e?.state === 'working')
    return (
      <div className="tip-doing live">
        <b>Now:</b> {e.task}
        {e.step && <span className="tip-step"> · {e.step}</span>}
      </div>
    );
  const l = liveByHero.get(u.id);
  if (l?.status === 'working')
    return (
      <div className="tip-doing live">
        <b>Now:</b> {l.description}
        {l.lastAction && <span className="tip-step"> · {l.lastAction}</span>}
      </div>
    );
  const last = l ? { description: l.description, at: l.lastAt } : u.lastTask;
  return last ? (
    <div className="tip-doing">
      <b>Last:</b> {last.description} <span className="tip-step">· {ago(last.at)} ago</span>
    </div>
  ) : null;
}

export function Topology({ showShared = false }: { showShared?: boolean }) {
  const { state, agents, skills, openProject, liveByHero, liveByLabor, liveByRelic, employment, sessionNames } = useStore();
  const [hover, setHover] = useState<string | null>(null);

  const graph = useMemo(() => {
    const projects = [...(state?.projects ?? [])].sort(
      (a, b) => (a.status === 'done' ? 1 : 0) - (b.status === 'done' ? 1 : 0) || PRIO_WEIGHT[a.priority] - PRIO_WEIGHT[b.priority],
    );
    const n = Math.max(projects.length, 1);
    const pnodes: PNode[] = projects.map((p, i) => {
      const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
      return { id: p.id, a, ...pt(a, R1), p };
    });
    const byName = new Map(pnodes.map((pn) => [pn.p.name.toLowerCase(), pn]));
    const byPathTail = new Map(pnodes.filter((pn) => pn.p.path).map((pn) => [pn.p.path!.replace(/\\/g, '/').split('/').pop()!.toLowerCase(), pn]));

    const units: Unit[] = [
      ...agents.map((a) => ({ ...a, kind: 'agent' as const })),
      ...skills.map((s) => ({ ...s, kind: 'skill' as const })),
    ];
    const now = Date.now();
    const isHot = (u: Unit) => !!u.usage?.last && now - new Date(u.usage.last).getTime() < WEEK;

    const unodes: UNode[] = [];
    const attached = new Map<string, Unit[]>();
    const shared: Unit[] = [];
    for (const u of units) {
      // a hero stands beside a labor only while it works there or just came back (≤30 min); idle heroes go back to the ring
      const emp = u.kind === 'agent' ? employment.get(u.id) : undefined;
      const employedOn = emp && emp.state !== 'last' ? emp.projectId : undefined;
      const parent =
        (employedOn ? pnodes.find((pn) => pn.id === employedOn) : undefined) ??
        (u.scope === 'project' && u.owner ? byName.get(u.owner.toLowerCase()) ?? byPathTail.get(u.owner.toLowerCase()) : undefined);
      if (parent) attached.set(parent.id, [...(attached.get(parent.id) ?? []), u]);
      else shared.push(u);
    }
    for (const [pid, list] of attached) {
      const pn = pnodes.find((x) => x.id === pid)!;
      list.forEach((u, i) => {
        const spread = 0.11;
        const a = pn.a + (i - (list.length - 1) / 2) * spread;
        unodes.push({ id: u.id, ...pt(a, R2), u, parent: pid, hot: isHot(u) });
      });
    }
    // anything at work is always on the map, even while shared heroes and relics are hidden
    const guildNames = new Set((state?.config.guild ?? []).map((g) => g.name.toLowerCase()));
    // anything at work, and every guild hero, is always on the map
    const isLive = (u: Unit) => (u.kind === 'agent' ? (liveByHero.get(u.id)?.status === 'working' || employment.get(u.id)?.state === 'working') || guildNames.has(u.name.toLowerCase()) : liveByRelic.has(u.id));
    const top = (showShared ? shared : shared.filter(isLive))
      .sort((a, b) => (b.usage?.count ?? 0) - (a.usage?.count ?? 0) || a.name.localeCompare(b.name))
      .slice(0, MAX_SHARED);
    // Place shared units in the gaps between project spokes so edges don't stack on top of each other.
    // Keep shared units out of the wedge right behind each project, where its label sits.
    const clear = (a: number) => {
      for (let k = 0; k < 6; k++) {
        const hit = pnodes.find((pn) => Math.abs(Math.atan2(Math.sin(a - pn.a), Math.cos(a - pn.a))) < 0.2);
        if (!hit) return a;
        a = hit.a + (Math.sin(a - hit.a) >= 0 ? 0.21 : -0.21);
      }
      return a;
    };
    top.forEach((u, i) => {
      const a = clear(-Math.PI / 2 + ((i + 0.5) / Math.max(top.length, 1)) * Math.PI * 2 + Math.PI / n);
      unodes.push({ id: u.id, ...pt(a, { x: R2.x * 0.93, y: R2.y * 0.93 }), u, hot: isHot(u) });
    });
    return { pnodes, unodes, hidden: shared.length - top.length };
  }, [state, agents, skills, showShared, liveByHero, liveByRelic, employment]);

  const linked = useMemo(() => {
    if (!hover) return null;
    const set = new Set<string>([hover, 'core']);
    for (const u of graph.unodes) {
      if (u.id === hover && u.parent) set.add(u.parent);
      if (u.parent === hover) set.add(u.id);
    }
    return set;
  }, [hover, graph]);

  const operator = (state?.config.operator ?? '—').slice(0, 14);
  const dim = (id: string) => (linked ? !linked.has(id) : false);
  const hovered =
    graph.pnodes.find((p) => p.id === hover) ?? graph.unodes.find((u) => u.id === hover) ?? null;

  return (
    <div className="topo">
      <svg viewBox={`0 0 ${W} ${H}`} className="topo-svg" onMouseLeave={() => setHover(null)}>
        <defs>
          <radialGradient id="coreGlow">
            <stop offset="0%" style={{ stopColor: 'var(--red-hot)', stopOpacity: 0.55 }} />
            <stop offset="100%" style={{ stopColor: 'var(--red-hot)', stopOpacity: 0 }} />
          </radialGradient>
          <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="3" result="b" />
            <feMerge>
              <feMergeNode in="b" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* rings */}
        <ellipse cx={CX} cy={CY} rx={R1.x} ry={R1.y} className="ring" />
        <ellipse cx={CX} cy={CY} rx={R2.x * 0.93} ry={R2.y * 0.93} className="ring faint-ring" />
        <ellipse cx={CX} cy={CY} rx={R2.x} ry={R2.y} className="ring ticks" />
        <text x={CX + R1.x + 8} y={CY - 6} className="ring-label">ἆθλοι · LABORS</text>
        <text x={CX - R2.x} y={CY - R2.y + 4} className="ring-label">{showShared ? 'HEROES · RELICS · ἥρωες' : 'COMPANIES · ἑταιρεῖαι'}</text>
        <line x1={CX - R2.x - 20} y1={CY} x2={CX + R2.x + 20} y2={CY} className="axis" />
        <line x1={CX} y1={CY - R2.y - 16} x2={CX} y2={CY + R2.y + 16} className="axis" />

        {/* core → shared units */}
        {graph.unodes
          .filter((u) => !u.parent)
          .map((u) => (
            <line key={`e-${u.id}`} x1={CX} y1={CY} x2={u.x} y2={u.y} className={cx('edge shared', u.hot && 'hot', dim(u.id) && 'faded')} />
          ))}

        {/* core → projects */}
        {graph.pnodes.map((pn) => {
          const d = `M${CX},${CY} L${pn.x},${pn.y}`;
          return (
            <g key={`pe-${pn.id}`} className={cx(dim(pn.id) && 'faded')}>
              <path d={d} className={cx('edge proj', `st-${pn.p.status}`)} />
              {pn.p.status === 'active' && (
                <circle r="2.6" className="packet">
                  <animateMotion dur={`${2.4 + (pn.id.length % 5) * 0.3}s`} repeatCount="indefinite" path={d} />
                </circle>
              )}
            </g>
          );
        })}

        {/* project → attached units */}
        {graph.unodes
          .filter((u) => u.parent)
          .map((u) => {
            const pn = graph.pnodes.find((p) => p.id === u.parent)!;
            return <line key={`ue-${u.id}`} x1={pn.x} y1={pn.y} x2={u.x} y2={u.y} className={cx('edge attached', u.hot && 'hot', dim(u.id) && 'faded')} />;
          })}

        {/* unit nodes */}
        {graph.unodes.map((u) => {
          const s = u.u.kind === 'agent' ? 5.5 : 4.5;
          return (
            <g
              key={u.id}
              transform={`translate(${u.x},${u.y})`}
              className={cx('unode', u.u.kind, isFire(u.id) && 'fire', u.hot && 'hot', ((liveByHero.get(u.id)?.status === 'working' || employment.get(u.id)?.state === 'working') || liveByRelic.has(u.id)) && 'live', dim(u.id) && 'faded')}
              onMouseEnter={() => setHover(u.id)}
            >
              {/* only live work pulses; recent use is a quiet outline */}
              {(liveByHero.get(u.id)?.status === 'working' || employment.get(u.id)?.state === 'working' || liveByRelic.has(u.id)) && <circle r="6" className="pulse" />}
              {u.u.kind === 'agent' ? (
                <path d={`M0,${-s - 1} L${s},${s} L${-s},${s}Z`} />
              ) : (
                <rect x={-s} y={-s} width={s * 2} height={s * 2} />
              )}
              <rect x="-12" y="-12" width="24" height="24" fill="transparent" />
            </g>
          );
        })}

        {/* project nodes */}
        {graph.pnodes.map((pn) => {
          const size = [17, 14, 12, 10][PRIO_WEIGHT[pn.p.priority]];
          const below = Math.sin(pn.a) > 0.2;
          // rotated square → half-diagonal; leave room for the dashed halo on active nodes
          const reach = size * Math.SQRT2 + (pn.p.status === 'active' ? 10 : 5);
          const pr = progress(pn.p);
          const col = statusColor[pn.p.status];
          return (
            <g
              key={pn.id}
              transform={`translate(${pn.x},${pn.y})`}
              className={cx('pnode', `st-${pn.p.status}`, liveByLabor.has(pn.id) && 'live', dim(pn.id) && 'faded')}
              onMouseEnter={() => setHover(pn.id)}
              onClick={() => openProject(pn.id)}
            >
              {liveByLabor.has(pn.id) && <circle r={size * Math.SQRT2 + 12} className="pulse labor-pulse" />}
              {pn.p.status === 'active' && <rect x={-size - 7} y={-size - 7} width={(size + 7) * 2} height={(size + 7) * 2} className="halo" transform="rotate(45)" />}
              <rect x={-size} y={-size} width={size * 2} height={size * 2} transform="rotate(45)" style={{ stroke: col }} className="pn-body" />
              <rect
                x={-size * 0.55}
                y={-size * 0.55}
                width={size * 1.1}
                height={size * 1.1}
                transform="rotate(45)"
                style={{ fill: col, opacity: 0.25 + pr.pct * 0.75 }}
              />
              <text y={below ? reach + 11 : -reach - 17} className="pn-code" textAnchor="middle">
                {pn.p.codename}
              </text>
              <text y={below ? reach + 26 : -reach - 3} className="pn-name" textAnchor="middle">
                {pn.p.name.length > 24 ? pn.p.name.slice(0, 23) + '…' : pn.p.name}
              </text>
            </g>
          );
        })}

        {/* core */}
        <g transform={`translate(${CX},${CY})`} className={cx('core', dim('core') && 'faded')}>
          <circle r="90" fill="url(#coreGlow)" />
          <g className="core-spin">
            <circle r="68" className="core-ring" />
          </g>
          <g className="core-spin rev">
            <circle r="58" className="core-ring b" />
          </g>
          {/* the omphalos stone: r=48 → 96px wide; every label below stays inside it */}
          <circle r="48" className="core-hex" filter="url(#glow)" />
          <text
            y="-3"
            textAnchor="middle"
            className="core-name"
            {...(operator.length > 6 ? { textLength: 66, lengthAdjust: 'spacingAndGlyphs' } : {})}
          >
            {operator}
          </text>
          <line x1="-22" x2="22" y1="7" y2="7" className="core-rule" />
          <text y="20" textAnchor="middle" className="core-sub">
            OMPHALOS
          </text>
          <text y="33" textAnchor="middle" className="core-gr">
            ὀμφαλός
          </text>
        </g>
      </svg>

      {hovered && (
        <div
          className={cx('topo-tip cut', hovered.y < H * 0.34 && 'below')}
          style={{ left: `${Math.min(84, Math.max(16, (hovered.x / W) * 100))}%`, top: `${(hovered.y / H) * 100}%` }}
        >
          {'p' in hovered ? (
            <>
              <div className="label red">{hovered.p.codename}</div>
              <div className="tip-name">{hovered.p.name}</div>
              <div className="mono dim tip-meta">
                {hovered.p.status.toUpperCase()} · {hovered.p.priority.toUpperCase()} · {progress(hovered.p).done}/{progress(hovered.p).total} trials
              </div>
              {liveByLabor.has(hovered.p.id) && <div className="tip-next">⚡ {sessionNames.get(liveByLabor.get(hovered.p.id)!.id) ?? sessionHeroName(state)} at work · {liveByLabor.get(hovered.p.id)!.task ?? liveByLabor.get(hovered.p.id)!.lastAction ?? 'working'}</div>}
              {hovered.p.nextAction && <div className="tip-next">❧ {hovered.p.nextAction}</div>}
            </>
          ) : (
            <>
              <div className="label red">
                {hovered.u.kind === 'agent' ? (isFire(hovered.u.id) ? '🔥 FIRE' : 'HERO') : 'RELIC'} · {hovered.u.scope}
                {hovered.u.owner ? `:${hovered.u.owner}` : ''}
              </div>
              <div className="tip-name">{hovered.u.name}</div>
              <HeroDoing u={hovered.u} />
              {hovered.u.description && <div className="tip-desc clamp-2">{hovered.u.description}</div>}
              <div className="mono dim tip-meta">
                {hovered.u.usage ? `${hovered.u.usage.count} summonings · last ${ago(hovered.u.usage.last)} ago` : 'never summoned'}
              </div>
            </>
          )}
        </div>
      )}

      <div className="topo-legend mono">
        <span><i className="lg-diamond" /> labor</span>
        <span><i className="lg-tri" /> hero</span>
        <span><i className="lg-sq" /> relic</span>
        <span><i className="lg-hot" /> used this week</span>
        <span><i className="lg-live" /> at work now</span>
        {graph.hidden > 0 && <span className="faint">+{graph.hidden} shared {showShared ? 'not shown' : 'hidden'}</span>}
      </div>
    </div>
  );
}
