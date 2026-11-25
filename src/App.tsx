import { useCallback, useEffect, useState } from 'react';
import { useStore } from './store.tsx';
import { Atmosphere, Rail, Ticker, Toasts, TopBar } from './components/Shell.tsx';
import { Boot } from './components/Boot.tsx';
import { CommandPalette } from './components/CommandPalette.tsx';
import { NewProjectModal, ProjectDrawer } from './components/ProjectDrawer.tsx';
import { CommandView } from './views/CommandView.tsx';
import { OperationsView } from './views/OperationsView.tsx';
import { UnitsView } from './views/UnitsView.tsx';
import { LogView } from './views/LogView.tsx';
import { SystemView } from './views/SystemView.tsx';

const BOOT_KEY = 'argus.booted';

function bootedThisSession(): boolean {
  try {
    return sessionStorage.getItem(BOOT_KEY) === '1';
  } catch {
    return false;
  }
}

export function App() {
  const { view, state, online } = useStore();
  const [palette, setPalette] = useState(false);
  const [booting, setBooting] = useState(() => !bootedThisSession() && !new URLSearchParams(location.search).has('noboot'));

  const endBoot = useCallback(() => {
    setBooting(false);
    try {
      sessionStorage.setItem(BOOT_KEY, '1');
    } catch {
      /* storage blocked */
    }
  }, []);

  useEffect(() => {
    if (state && !state.config.bootSequence) endBoot();
  }, [state, endBoot]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette((p) => !p);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <Atmosphere />
      <div className="shell">
        <Rail />
        <div className="main">
          <TopBar onPalette={() => setPalette(true)} />
          <main className="content" key={view}>
            {!online && !state && (
              <div className="offline cut">
                <div className="label red">ARGUS IS ASLEEP</div>
                <p>
                  The local API isn&apos;t answering. Start it with <kbd>npm run dev</kbd> (or <b>start.command</b> on macOS, <b>start.bat</b> on Windows) and he&apos;ll wake up here on his own.
                </p>
              </div>
            )}
            {state && view === 'command' && <CommandView />}
            {state && view === 'operations' && <OperationsView />}
            {state && view === 'agents' && <UnitsView kind="agents" />}
            {state && view === 'skills' && <UnitsView kind="skills" />}
            {state && view === 'log' && <LogView />}
            {state && view === 'system' && <SystemView />}
          </main>
          <Ticker />
        </div>
      </div>
      <ProjectDrawer />
      <NewProjectModal />
      <CommandPalette open={palette} onClose={() => setPalette(false)} />
      <Toasts />
      {booting && <Boot onDone={endBoot} />}
    </>
  );
}
