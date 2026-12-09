import { useEffect, useState } from 'react';
import { api } from '../api.js';
import type { Stats } from '@cep/shared';

export default function StatsPage() {
  const [stats, setStats] = useState<Stats | null>(null);

  useEffect(() => {
    // oxlint-disable-next-line react(set-state-in-effect) -- 页面加载
    api.getStats().then(setStats);
  }, []);

  if (!stats) return <div className="loading">加载中…</div>;

  const weak = [...stats.modules].sort((a, b) => a.rate - b.rate);

  return (
    <>
      <h1 className="page-title">学习统计</h1>
      <p className="page-sub">按模块统计正确率，帮你发现薄弱模块（共作答 {stats.answered} 题）。</p>

      <div className="score-panel">
        <div>
          <span className="score-num">{stats.correct}</span>
          <span className="score-total"> / {stats.answered} 题</span>
        </div>
        <div className="score-stats">
          <span>总正确率 {stats.rate}%</span>
          <span>试卷 {stats.papers} 套</span>
          <span>错题 {stats.wrongs} 题</span>
        </div>
      </div>

      <h2 className="section-title">模块正确率（从弱到强）</h2>
      <div className="module-bars">
        {weak.map((m) => (
          <div key={m.module} className="module-bar">
            <span className="module-name">{m.module}</span>
            <div className="bar-track">
              <div
                className="bar-fill"
                style={{ width: `${Math.max(m.rate, 2)}%`, background: m.rate < 60 ? 'var(--bad)' : 'var(--brand)' }}
              />
            </div>
            <span className={`module-rate${m.rate < 60 ? ' weak' : ''}`}>{m.rate}%</span>
          </div>
        ))}
        {stats.modules.length === 0 && <div className="empty">还没有作答记录，去刷几套题再来。</div>}
      </div>
    </>
  );
}
