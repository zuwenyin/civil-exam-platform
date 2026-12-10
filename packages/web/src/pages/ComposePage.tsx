import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { XINGCE_MODULES } from '@cep/shared';
import { api } from '../api.js';

const MODULES = XINGCE_MODULES;

type Mode = 'modules' | 'wrong';

export default function ComposePage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>('modules');
  const [modules, setModules] = useState<string[]>(MODULES);
  const [count, setCount] = useState(120);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 错题模块分布（进入错题模式时拉取） */
  const [wrongSummary, setWrongSummary] = useState<{ module: string; wrong: number }[] | null>(null);
  const [wrongTotal, setWrongTotal] = useState(0);

  useEffect(() => {
    if (mode !== 'wrong') return;
    let alive = true;
    api
      .listWrongs(1, 50)
      .then(({ items, total }) => {
        if (!alive) return;
        const byModule = new Map<string, number>();
        for (const w of items) byModule.set(w.question.module, (byModule.get(w.question.module) ?? 0) + 1);
        setWrongSummary([...byModule.entries()].map(([module, wrong]) => ({ module, wrong })));
        setWrongTotal(total);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [mode]);

  function toggle(m: string) {
    setModules((prev) => (prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m]));
  }

  async function compose() {
    if (mode === 'modules' && modules.length === 0) {
      setError('请至少选择一个模块');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const paper =
        mode === 'wrong'
          ? await api.composeWrongPaper({ seed: Date.now().toString(), count })
          : await api.composePaper({ seed: Date.now().toString(), modules, count });
      const qs = mode === 'wrong' ? `?count=${count}` : `?modules=${modules.join(',')}&count=${count}`;
      navigate(`/papers/${paper.id}${qs}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <>
      <h1 className="page-title">智能组卷</h1>
      <p className="page-sub">从现有题库按模块随机抽题组卷（同一次生成的题目固定，便于复盘）。</p>

      <div className="compose-box">
        <div className="mode-tabs" role="tablist">
          <button
            className={mode === 'modules' ? 'on' : ''}
            onClick={() => setMode('modules')}
            type="button"
            role="tab"
            aria-selected={mode === 'modules'}
          >
            按模块组卷
          </button>
          <button
            className={mode === 'wrong' ? 'on' : ''}
            onClick={() => setMode('wrong')}
            type="button"
            role="tab"
            aria-selected={mode === 'wrong'}
          >
            错题专项组卷
          </button>
        </div>

        {mode === 'modules' && (
          <>
            <h2 className="section-title">选择模块</h2>
            <div className="module-chips">
              {MODULES.map((m) => (
                <button
                  key={m}
                  className={`chip${modules.includes(m) ? ' on' : ''}`}
                  onClick={() => toggle(m)}
                  type="button"
                >
                  {m}
                </button>
              ))}
            </div>
          </>
        )}

        {mode === 'wrong' && (
          <>
            <h2 className="section-title">错题分布</h2>
            {wrongSummary && wrongSummary.length > 0 ? (
              <div className="wrong-summary">
                <span>
                  共 <b>{wrongTotal}</b> 道错题
                </span>
                {wrongSummary.map((s) => (
                  <span key={s.module} className="wrong-chip">
                    {s.module} {s.wrong}
                  </span>
                ))}
                <span className="muted">（错题优先，错题不足时从全题库随机补齐至目标题量）</span>
              </div>
            ) : (
              <div className="muted">暂无错题记录，先去做几套真题吧。</div>
            )}
          </>
        )}

        <h2 className="section-title">题量</h2>
        <div className="count-row">
          <button className="btn secondary" onClick={() => setCount(Math.max(20, count - 20))} type="button">
            -20
          </button>
          <span className="count-num">{count}</span>
          <button className="btn secondary" onClick={() => setCount(Math.min(200, count + 20))} type="button">
            +20
          </button>
          <span className="muted">（步长 20）</span>
        </div>

        {error && <div className="error-box">{error}</div>}
        <button className="btn primary" disabled={busy} onClick={compose} type="button">
          {busy ? '组卷中…' : mode === 'wrong' ? '错题专项训练' : '开始作答'}
        </button>
      </div>
    </>
  );
}
