import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../store.tsx';
import { NAV } from './Shell.tsx';
import { cx, fuzzy, isEcho } from '../lib.ts';
import { THEMES } from '../../shared/types.ts';
import { IconArrow } from './Icons.tsx';

interface Cmd {
  id: string;
  group: string;
  label: string;
  hint?: string;
  run: () => void;
}

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { state, agents, skills, setView, openProject, setCreating, rescanAll, setTheme } = useStore();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQ('');
      setSel(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  const commands = useMemo<Cmd[]>(() => {
    const cmds: Cmd[] = [
      { id: 'new', group: 'Deed', label: 'New labor', hint: 'create project', run: () => { setView('operations'); setCreating(true); } },
      { id: 'sweep', group: 'Deed', label: 'Full survey', hint: 'rescan everything', run: () => void rescanAll() },
      ...THEMES.map((t) => ({ id: `theme-${t.id}`, group: 'Glaze', label: `Glaze: ${t.name}`, hint: t.gr, run: () => setTheme(t.id) })),
      ...NAV.map((n) => ({ id: `nav-${n.id}`, group: 'Go to', label: n.label, hint: n.gr, run: () => setView(n.id) })),
    ];
    for (const p of state?.projects ?? []) {
      cmds.push({ id: `p-${p.id}`, group: 'Labor', label: p.name, hint: p.codename, run: () => { setView('operations'); openProject(p.id); } });
    }
    for (const a of agents.filter((x) => !isEcho(x.id))) cmds.push({ id: `a-${a.id}`, group: 'Hero', label: a.name, hint: a.scope, run: () => setView('agents') });
    for (const s of skills) cmds.push({ id: `s-${s.id}`, group: 'Relic', label: s.name, hint: s.scope, run: () => setView('skills') });
    return cmds;
  }, [state, agents, skills, setView, openProject, setCreating, rescanAll, setTheme]);

  const results = useMemo(
    () =>
      commands
        .map((c) => ({ c, score: Math.max(fuzzy(q, c.label), fuzzy(q, c.hint ?? '') * 0.8) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 12)
        .map((x) => x.c),
    [commands, q],
  );

  if (!open) return null;

  const run = (c?: Cmd) => {
    if (!c) return;
    c.run();
    onClose();
  };

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="palette cut" onMouseDown={(e) => e.stopPropagation()}>
        <div className="palette-head">
          <span className="red gr palette-omega">Ω</span>
          <input
            ref={inputRef}
            className="palette-input mono"
            value={q}
            placeholder="ask the oracle: labors, heroes, relics, deeds…"
            onChange={(e) => {
              setQ(e.target.value);
              setSel(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSel((s) => Math.min(results.length - 1, s + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSel((s) => Math.max(0, s - 1));
              } else if (e.key === 'Enter') run(results[sel]);
              else if (e.key === 'Escape') onClose();
            }}
          />
          <kbd>ESC</kbd>
        </div>
        <div className="palette-list">
          {results.length === 0 && <div className="empty">THE ORACLE IS SILENT</div>}
          {results.map((c, i) => (
            <button key={c.id} className={cx('palette-item', i === sel && 'on')} onMouseEnter={() => setSel(i)} onClick={() => run(c)}>
              <span className="label pg">{c.group}</span>
              <span className="grow ellipsis">{c.label}</span>
              {c.hint && <span className="mono faint ph">{c.hint}</span>}
              <IconArrow size={14} />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
