import { useEffect, useState } from 'react';
import { Emblem } from './Emblem.tsx';
import { RealmMark } from './RealmMark.tsx';
import { useStore } from '../store.tsx';

const LINES = (archon: string, labors: number) => [
  ['ARGUS', 'v0.2 · Ἄργος Πανόπτης, the all-seeing'],
  ['EYES', 'one hundred opened ......... OK'],
  ['SCROLLS', `${labors} labors unrolled from the archive`],
  ['HEROES', 'the roll of heroes is called'],
  ['RELICS', 'relics brought up from the treasury'],
  ['ARCHON', `the watch is yours, ${archon}`],
];

/** Stage 1 duration: the realm "presents" the product. */
const REALM_MS = 3200;

export function Boot({ onDone }: { onDone: () => void }) {
  const { state } = useStore();
  const [stage, setStage] = useState<'realm' | 'product'>('realm');
  const [shown, setShown] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const realm = state?.config.realm ?? 'TERRA';
  const realmGr = state?.config.realmGr ?? 'ΓΑΙΑ';
  const lines = LINES(state?.config.operator ?? 'ARCHON', state?.projects.length ?? 0);

  useEffect(() => {
    if (stage !== 'realm') return;
    const t = setTimeout(() => setStage('product'), REALM_MS);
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

  // Any key / click: first skips the realm card, second skips the boot entirely.
  useEffect(() => {
    const skip = () => (stage === 'realm' ? setStage('product') : onDone());
    window.addEventListener('keydown', skip);
    return () => window.removeEventListener('keydown', skip);
  }, [stage, onDone]);

  return (
    <div className={`boot ${leaving ? 'leaving' : ''}`} onClick={() => (stage === 'realm' ? setStage('product') : onDone())}>
      {stage === 'realm' ? (
        <div className="realm-card" key="realm">
          <RealmMark size={112} animate />
          <div className="realm-word">
            <span className="realm-name">{realm}</span>
            <span className="realm-rule meander" />
            <span className="realm-sub">
              <span className="gr">{realmGr}</span>
            </span>
          </div>
          <div className="realm-presents label">presents</div>
        </div>
      ) : (
        <div className="boot-inner" key="product">
          <div className="label boot-from">A {realm} work</div>
          <Emblem size={120} animate />
          <div className="boot-word">
            <span className="boot-greek gr">ΑΡΓΟΣ</span>
            <span className="boot-name">ARGUS</span>
            <span className="label">The hundred-eyed watch over your labors</span>
          </div>
          <div className="boot-lines">
            {lines.slice(0, shown).map(([k, v], i) => (
              <div key={i} className="boot-line">
                <span className="red">❧</span> <span className="bk">{k}</span> <span className="bv">{v}</span>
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
