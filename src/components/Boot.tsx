import { useEffect, useState } from 'react';
import { Emblem } from './Emblem.tsx';
import { CorpMark } from './CorpMark.tsx';
import { useStore } from '../store.tsx';

const LINES = (op: string, projects: number) => [
  ['TENSHU CORE', 'v0.1 // 天守 command kernel'],
  ['NEURAL UPLINK', 'handshake ............ OK'],
  ['LEDGER', `${projects} operation dossiers decrypted`],
  ['ROSTER', 'agent manifests indexed'],
  ['CYBERWARE', 'skill modules mounted'],
  ['CLEARANCE', `Ω — OPERATOR ${op}`],
];

/** Stage 1 duration: the parent corporation "presents" the product. */
const CORP_MS = 3200;

export function Boot({ onDone }: { onDone: () => void }) {
  const { state } = useStore();
  const [stage, setStage] = useState<'corp' | 'product'>('corp');
  const [shown, setShown] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const corp = state?.config.corpName ?? 'KOKUSEKI';
  const corpJp = state?.config.corpJp ?? '黒石';
  const lines = LINES(state?.config.operator ?? 'UNKNOWN', state?.projects.length ?? 0);

  useEffect(() => {
    if (stage !== 'corp') return;
    const t = setTimeout(() => setStage('product'), CORP_MS);
    return () => clearTimeout(t);
  }, [stage]);

  useEffect(() => {
    if (stage !== 'product') return;
    if (shown < lines.length) {
      const t = setTimeout(() => setShown((s) => s + 1), shown === 0 ? 700 : 170);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => setLeaving(true), 500);
    const t2 = setTimeout(onDone, 1000);
    return () => {
      clearTimeout(t);
      clearTimeout(t2);
    };
  }, [stage, shown, lines.length, onDone]);

  // Any key / click: first skips the corporate card, second skips the boot entirely.
  useEffect(() => {
    const skip = () => (stage === 'corp' ? setStage('product') : onDone());
    window.addEventListener('keydown', skip);
    return () => window.removeEventListener('keydown', skip);
  }, [stage, onDone]);

  return (
    <div className={`boot ${leaving ? 'leaving' : ''}`} onClick={() => (stage === 'corp' ? setStage('product') : onDone())}>
      {stage === 'corp' ? (
        <div className="corp-card" key="corp">
          <CorpMark size={112} animate />
          <div className="corp-word">
            <span className="corp-name">{corp}</span>
            <span className="corp-rule" />
            <span className="corp-sub">
              <span>CORPORATION</span>
              <span className="jp">{corpJp}株式会社</span>
            </span>
          </div>
          <div className="corp-presents label">presents</div>
        </div>
      ) : (
        <div className="boot-inner" key="product">
          <div className="label boot-from">
            A {corp} {corpJp} SYSTEM
          </div>
          <Emblem size={120} animate />
          <div className="boot-word">
            <span className="boot-kanji jp">天守</span>
            <span className="boot-name">TENSHU</span>
            <span className="label">Orchestration Systems · Command Interface</span>
          </div>
          <div className="boot-lines mono">
            {lines.slice(0, shown).map(([k, v], i) => (
              <div key={i} className="boot-line">
                <span className="red">▸</span> <span className="bk">{k}</span> <span className="bv">{v}</span>
              </div>
            ))}
            <div className="boot-bar">
              <div style={{ width: `${(shown / lines.length) * 100}%` }} />
            </div>
          </div>
          <div className="label boot-skip">press any key to skip</div>
        </div>
      )}
    </div>
  );
}
