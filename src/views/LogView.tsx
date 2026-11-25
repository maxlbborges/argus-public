import { useMemo, useState } from 'react';
import type { ActivityEvent } from '../../shared/types.ts';
import { useStore } from '../store.tsx';
import { Panel } from '../components/bits.tsx';
import { cx, stamp } from '../lib.ts';

const KINDS: (ActivityEvent['kind'] | 'all')[] = ['all', 'petition', 'project', 'task', 'agent', 'skill', 'scan', 'system'];

export function LogView() {
  const { state, openProject } = useStore();
  const [kind, setKind] = useState<(typeof KINDS)[number]>('all');
  const events = useMemo(() => (state?.activity ?? []).filter((e) => kind === 'all' || e.kind === kind), [state, kind]);

  const groups = useMemo(() => {
    const m = new Map<string, ActivityEvent[]>();
    for (const e of events) {
      const day = stamp(e.at).slice(0, 10);
      m.set(day, [...(m.get(day) ?? []), e]);
    }
    return [...m.entries()];
  }, [events]);

  return (
    <div className="view log rise">
      <div className="toolbar">
        <div className="seg">
          {KINDS.map((k) => (
            <button key={k} className={cx('seg-btn', kind === k && 'on')} onClick={() => setKind(k)}>
              {k}
            </button>
          ))}
        </div>
      </div>
      <Panel title="Chronicle" gr="χρονικά" right={<span className="label">{events.length} entries</span>}>
        {groups.length === 0 && <div className="empty">THE CHRONICLE IS STILL BLANK</div>}
        {groups.map(([day, list]) => (
          <div key={day} className="log-day">
            <div className="log-date mono">
              <span className="red">⁘</span> {day}
            </div>
            <ul className="timeline">
              {list.map((e) => (
                <li key={e.id} className={cx('tl', e.kind)} onClick={() => e.projectId && openProject(e.projectId)} style={{ cursor: e.projectId ? 'pointer' : 'default' }}>
                  <span className="mono tl-time">{stamp(e.at).slice(11)}</span>
                  <span className="tl-node" />
                  <span className="mono tl-kind">{e.kind}</span>
                  <span className="tl-msg">{e.message}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </Panel>
    </div>
  );
}
