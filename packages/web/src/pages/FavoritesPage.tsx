import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { StemView } from '../components/StemView.js';
import type { Question } from '@cep/shared';

const PAGE_SIZE = 10;

export default function FavoritesPage() {
  const [items, setItems] = useState<Question[]>([]);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // oxlint-disable-next-line react(set-state-in-effect) -- 分页加载
    setLoading(true);
    api
      .listFavorites()
      .then((r) => setItems(r.items))
      .finally(() => setLoading(false));
  }, []);

  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const visible = items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  async function remove(questionId: string) {
    await api.removeFavorite(questionId);
    setItems((prev) => prev.filter((q) => q.id !== questionId));
  }

  return (
    <>
      <h1 className="page-title">收藏夹</h1>
      <p className="page-sub">收藏的题目（共 {items.length} 题），可集中重做。</p>

      {loading ? (
        <div className="loading">加载中…</div>
      ) : items.length === 0 ? (
        <div className="empty">暂无收藏。在题库浏览或试卷作答页点"收藏"即可加入。</div>
      ) : (
        <>
          <div key={page} className="page-fade">
            {visible.map((q, idx) => (
              <div key={q.id} className="question">
                <div className="question-head">
                  <span className="q-index">{idx + 1}</span>
                  <span className="q-module">{q.module}</span>
                  <span className="muted" style={{ fontSize: 12 }}>
                    {q.province} · {q.year}
                  </span>
                  <button
                    className="btn secondary"
                    style={{ marginLeft: 'auto', padding: '4px 10px', fontSize: 12 }}
                    onClick={() => remove(q.id)}
                  >
                    取消收藏
                  </button>
                </div>
                <StemView text={q.stem} />
                <div className="muted" style={{ fontSize: 13 }}>
                  正确答案：{q.answer.join('')}
                </div>
              </div>
            ))}
          </div>

          {totalPages > 1 && (
            <div className="pager">
              <button className="btn secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                上一页
              </button>
              <span className="muted">
                第 {page}/{totalPages} 页
              </span>
              <button className="btn secondary" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
                下一页
              </button>
            </div>
          )}
        </>
      )}
    </>
  );
}
