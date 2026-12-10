import { useEffect, useState } from 'react';
import { api } from '../api.js';
import ConfirmDialog from '../components/ConfirmDialog.js';
import type { YearStat } from '@cep/shared';

/**
 * 题库管理（仅管理员可见）：
 * 按年份批量激活/停用题目。停用的题不参与组卷、闯关、题库浏览与试卷列表，
 * 但数据仍在库里、可随时重新启用——这就是「题目随年份动态调整」的开关。
 */
export default function AdminPage() {
  const [items, setItems] = useState<YearStat[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyYear, setBusyYear] = useState<number | null>(null);
  const [pending, setPending] = useState<{ year: number; active: boolean } | null>(null);

  async function load() {
    setError(null);
    try {
      const r = await api.listYearStats();
      setItems(r.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  useEffect(() => {
    // oxlint-disable-next-line react(set-state-in-effect) -- 首屏加载
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function ask(year: number, active: boolean) {
    setNotice(null);
    // 启用是无害操作，直接执行；停用会让题目立即从所有用户视野消失，先二次确认
    if (active) {
      void apply(year, true);
    } else {
      setPending({ year, active: false });
    }
  }

  async function apply(year: number, active: boolean) {
    setPending(null);
    setBusyYear(year);
    setError(null);
    try {
      const r = await api.setYearActive(year, active);
      setNotice(`${year} 年已${active ? '启用' : '停用'} ${r.changed} 道题。`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyYear(null);
    }
  }

  if (error && !items) return <div className="empty">加载失败：{error}</div>;
  if (!items) return <div className="loading">正在加载题库统计…</div>;

  const totalAll = items.reduce((s, i) => s + i.total, 0);
  const activeAll = items.reduce((s, i) => s + i.active, 0);

  return (
    <>
      <h1 className="page-title">题库管理</h1>
      <p className="page-sub">
        按年份批量启用或停用题目。停用的题不会出现在组卷、闯关与题库浏览中，但数据保留，可随时恢复。
      </p>

      <div className="card" style={{ padding: '12px 16px', marginBottom: 16 }}>
        <span className="muted">
          全部 <b>{totalAll}</b> 题 · 已启用 <b>{activeAll}</b> 题 · 已停用{' '}
          <b>{totalAll - activeAll}</b> 题
        </span>
      </div>

      {notice && (
        <div className="card" style={{ padding: '10px 16px', marginBottom: 16 }}>
          <span className="badge-ok">{notice}</span>
        </div>
      )}
      {error && (
        <div className="card" style={{ padding: '10px 16px', marginBottom: 16 }}>
          <span className="badge-bad">{error}</span>
        </div>
      )}

      {items.length === 0 ? (
        <div className="empty">题库还没有题目。</div>
      ) : (
        <div className="card" style={{ padding: 8 }}>
          <div className="table-scroll">
            <table className="attempts">
              <thead>
                <tr>
                  <th>年份</th>
                  <th>总题数</th>
                  <th>已启用</th>
                  <th>状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {items.map((row) => {
                  const allOn = row.active === row.total;
                  const allOff = row.active === 0;
                  return (
                    <tr key={row.year}>
                      <td>
                        <b>{row.year}</b>
                      </td>
                      <td>{row.total}</td>
                      <td>
                        {row.active} / {row.total}
                      </td>
                      <td>
                        {allOn ? (
                          <span className="badge-ok">全部启用</span>
                        ) : allOff ? (
                          <span className="badge-bad">已停用</span>
                        ) : (
                          <span className="muted">部分启用</span>
                        )}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                          <button
                            className="btn small secondary"
                            type="button"
                            disabled={allOn || busyYear === row.year}
                            onClick={() => ask(row.year, true)}
                          >
                            启用
                          </button>
                          <button
                            className="btn small danger"
                            type="button"
                            disabled={allOff || busyYear === row.year}
                            onClick={() => ask(row.year, false)}
                          >
                            停用
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {pending && (
        <ConfirmDialog
          title={`停用 ${pending.year} 年题目`}
          message={`停用后，${pending.year} 年的题目将立即从所有用户的组卷、闯关与题库浏览中消失（数据保留，可随时重新启用）。确定继续吗？`}
          confirmText="停用"
          danger
          onConfirm={() => void apply(pending.year, false)}
          onCancel={() => setPending(null)}
        />
      )}
    </>
  );
}
