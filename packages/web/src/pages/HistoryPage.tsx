import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import type { Attempt } from '@cep/shared';

function formatTime(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function HistoryPage() {
  const [attempts, setAttempts] = useState<Attempt[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .listAttempts()
      .then((r) => setAttempts(r.attempts))
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  if (error) return <div className="empty">加载失败：{error}</div>;
  if (!attempts) return <div className="loading">正在加载记录…</div>;

  return (
    <>
      <h1 className="page-title">我的记录</h1>
      <p className="page-sub">共 {attempts.length} 次作答。点击任意一次可回看逐题解析。</p>

      {attempts.length === 0 ? (
        <div className="empty">
          还没有作答记录。<Link to="/">去试卷中心做一套题</Link>
        </div>
      ) : (
        <div className="card" style={{ padding: 8 }}>
          {/* 手机端窄屏：表格横向滚动，不撑破布局 */}
          <div className="table-scroll">
            <table className="attempts">
            <thead>
              <tr>
                <th>试卷</th>
                <th>得分</th>
                <th>正确率</th>
                <th>用时</th>
                <th>作答时间</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {attempts.map((a) => {
                const rate = a.totalCount > 0 ? Math.round((a.correctCount / a.totalCount) * 100) : 0;
                const minutes = Math.floor(a.durationSec / 60);
                return (
                  <tr key={a.id}>
                    <td>{a.paperTitle}</td>
                    <td>
                      <b>{a.score}</b> / {a.totalScore}
                    </td>
                    <td>{rate}%</td>
                    <td>{minutes}分</td>
                    <td>{formatTime(a.createdAt)}</td>
                    <td>
                      <Link to={`/result/${a.id}`}>查看解析</Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
