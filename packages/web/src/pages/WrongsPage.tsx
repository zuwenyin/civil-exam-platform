import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { StemView, OptionText } from '../components/StemView.js';
import type { Question, WrongEntry } from '@cep/shared';

const PAGE_SIZE = 10;

export default function WrongsPage() {
  const [items, setItems] = useState<WrongEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  /** 已掌握的题 id（从列表移除） */
  const [mastered, setMastered] = useState<Set<string>>(new Set());
  const [picked, setPicked] = useState<Record<string, string[]>>({});

  useEffect(() => {
    // oxlint-disable-next-line react(set-state-in-effect) -- 分页加载
    setLoading(true);
    api
      .listWrongs(page, PAGE_SIZE)
      .then((r) => {
        setItems(r.items);
        setTotal(r.total);
      })
      .finally(() => setLoading(false));
  }, [page]);

  const visible = items.filter((w) => !mastered.has(w.question.id));
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  function toggleOption(w: WrongEntry, letter: string) {
    const q = w.question;
    setPicked((prev) => {
      const cur = prev[q.id] ?? [];
      return { ...prev, [q.id]: cur.includes(letter) ? cur.filter((l) => l !== letter) : [...cur, letter] };
    });
  }

  async function markMastered(questionId: string) {
    setMastered((prev) => new Set(prev).add(questionId));
  }

  return (
    <>
      <h1 className="page-title">错题本</h1>
      <p className="page-sub">
        自动归集所有作答记录中的错题（共 {total} 题）。重做答对后可标记"已掌握"移出列表。
      </p>

      {loading ? (
        <div className="loading">加载中…</div>
      ) : visible.length === 0 ? (
        <div className="empty">暂无错题。多去刷题吧，错题会自动归集到这里。</div>
      ) : (
        <>
          {visible.map((w, idx) => {
            const q = w.question as Question;
            const selected = picked[q.id] ?? [];
            return (
              <div key={q.id} className="question">
                <div className="question-head">
                  <span className="q-index">{idx + 1}</span>
                  <span className="q-module">{q.module}</span>
                  <span className="muted" style={{ fontSize: 12 }}>
                    错 {w.wrongCount} 次 · {w.paperTitle}
                  </span>
                </div>
                <StemView text={q.stem} />
                {q.options.map((opt, i) => {
                  const letter = String.fromCharCode(65 + i);
                  const isSelected = selected.includes(letter);
                  const isCorrect = q.answer.includes(letter);
                  return (
                    <div
                      key={letter}
                      className={`option${isSelected ? ' selected' : ''}${isCorrect ? ' correct' : ''}`}
                      onClick={() => toggleOption(w, letter)}
                      role="button"
                      tabIndex={0}
                    >
                      <span className="letter">{letter}</span>
                      <OptionText text={opt} />
                    </div>
                  );
                })}
                <div className="explain-box">
                  <b>正确答案：{q.answer.join('')}</b>
                  <StemView text={q.explanation} />
                </div>
                <div style={{ marginTop: 10 }}>
                  <button className="btn secondary" onClick={() => markMastered(q.id)}>
                    已掌握，移出错题本
                  </button>
                </div>
              </div>
            );
          })}

          <div className="pager">
            <button className="btn secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              上一页
            </button>
            <span className="muted">
              第 {page}/{totalPages} 页 · 共 {total} 题
            </span>
            <button className="btn secondary" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
              下一页
            </button>
          </div>
        </>
      )}
    </>
  );
}
