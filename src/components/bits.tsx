import type { ReactNode } from 'react';
import type { Priority, ProjectStatus, Task, TaskStatus } from '../../shared/types.ts';
import { cx, hash, STATUS_GR } from '../lib.ts';

export function Panel({
  title, gr, right, children, className, style,
}: { title: string; gr?: string; right?: ReactNode; children: ReactNode; className?: string; style?: React.CSSProperties }) {
  return (
    <section className={cx('panel cut', className)} style={style}>
      <div className="panel-head">
        <h3>{title}</h3>
        {gr && <span className="gr">{gr}</span>}
        <span className="spacer" />
        {right}
      </div>
      {children}
    </section>
  );
}

export function StatusChip({ status }: { status: ProjectStatus }) {
  return (
    <span className={cx('chip', `st-${status}`)}>
      <span className="dot" />
      {status}
      <span className="gr" style={{ letterSpacing: 0 }}>{STATUS_GR[status]}</span>
    </span>
  );
}

export function Prio({ p }: { p: Priority }) {
  return <span className={cx('prio', p)}>{p.toUpperCase()}</span>;
}

/** Segmented progress meter, drawn like a row of column drums. */
export function Meter({ value, segments = 24, tone = 'red' }: { value: number; segments?: number; tone?: 'red' | 'cyan' | 'amber' | 'white' }) {
  const on = Math.round(Math.max(0, Math.min(1, value)) * segments);
  return (
    <div className={cx('meter', tone)}>
      {Array.from({ length: segments }, (_, i) => (
        <span key={i} className={i < on ? 'on' : ''} />
      ))}
    </div>
  );
}

const NEXT: Record<TaskStatus, TaskStatus> = { todo: 'doing', doing: 'done', done: 'todo' };

export function TaskBox({ task, onCycle }: { task: Task; onCycle: (next: TaskStatus) => void }) {
  return (
    <button
      className={cx('taskbox', task.status)}
      title={`${task.status.toUpperCase()} → ${NEXT[task.status].toUpperCase()}`}
      onClick={(e) => {
        e.stopPropagation();
        onCycle(NEXT[task.status]);
      }}
    >
      {task.status === 'done' ? '✓' : task.status === 'doing' ? '▶' : ''}
    </button>
  );
}

/** Deterministic 5x5 mirrored seal for heroes/relics (identicon), set in a round signet. */
export function Sigil({ seed, size = 40, kind = 'agent' }: { seed: string; size?: number; kind?: 'agent' | 'skill' }) {
  const h = hash(seed);
  const h2 = hash(seed + '#');
  const cells: [number, number][] = [];
  for (let y = 0; y < 5; y++)
    for (let x = 0; x < 3; x++) {
      const bit = ((y * 3 + x) % 2 ? h2 : h) >>> ((y * 3 + x) % 31);
      if (bit & 1) {
        cells.push([x, y]);
        if (x < 2) cells.push([4 - x, y]);
      }
    }
  const c = size / 7;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className={cx('sigil', kind)}>
      <rect x="0.5" y="0.5" width={size - 1} height={size - 1} className="sg-frame" />
      {cells.map(([x, y], i) => (
        <rect key={i} x={c + x * c} y={c + y * c} width={c - 0.6} height={c - 0.6} className="sg-cell" />
      ))}
    </svg>
  );
}
