import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';

const MODULES = ['常识判断', '言语理解', '数量关系', '判断推理', '资料分析'];

export default function ComposePage() {
  const navigate = useNavigate();
  const [modules, setModules] = useState<string[]>(MODULES);
  const [count, setCount] = useState(120);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggle(m: string) {
    setModules((prev) => (prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m]));
  }

  async function compose() {
    if (modules.length === 0) {
      setError('请至少选择一个模块');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const paper = await api.composePaper({ seed: Date.now().toString(), modules, count });
      navigate(`/papers/${paper.id}?modules=${modules.join(',')}&count=${count}`);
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
          {busy ? '组卷中…' : '开始作答'}
        </button>
      </div>
    </>
  );
}
