import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { StemView, renderRich } from '../components/StemView.js';
import type { PaperDetail, Question } from '@cep/shared';

const TYPE_LABEL: Record<string, string> = {
  single: '单选',
  multiple: '多选',
  judge: '判断',
};

export default function PaperTakePage() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [paper, setPaper] = useState<PaperDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  /** questionId -> 所选字母 */
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [submitting, setSubmitting] = useState(false);
  const [startedAt] = useState(() => Date.now());
  /** 已收藏的题 id */
  const [favorites, setFavorites] = useState<Set<string>>(new Set());

  const isRandom = id?.startsWith('random-') ?? false;
  const isWrong = id?.startsWith('wrong-') ?? false;
  const seed = isWrong
    ? id?.slice('wrong-'.length) ?? ''
    : isRandom
      ? id?.slice('random-'.length) ?? ''
      : '';
  // 必须 memo：否则每次渲染都是新数组引用，useEffect 会无限重跑导致页面闪烁
  const modules = useMemo(() => (searchParams.get('modules') ?? '').split(',').filter(Boolean), [searchParams]);
  const count = Number(searchParams.get('count') ?? 120);

  useEffect(() => {
    if (!id) return;
    // oxlint-disable-next-line react(set-state-in-effect) -- 切换试卷时重置加载态
    setLoading(true);
    const load = isWrong
      ? api.composeWrongPaper({ seed, count })
      : isRandom
        ? api.composePaper({ seed, modules, count })
        : api.getPaper(encodeURIComponent(id));
    load
      .then((p) => {
        setPaper(p);
        const init: Record<string, string[]> = {};
        for (const q of p.questions) init[q.id] = [];
        setAnswers(init);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, [id, isRandom, isWrong, seed, modules, count]);

  const answeredCount = useMemo(
    () => (paper ? paper.questions.filter((q) => (answers[q.id] ?? []).length > 0).length : 0),
    [paper, answers],
  );

  function toggle(question: Question, letter: string) {
    setAnswers((prev) => {
      const current = prev[question.id] ?? [];
      if (question.type === 'multiple') {
        return { ...prev, [question.id]: current.includes(letter) ? current.filter((l) => l !== letter) : [...current, letter] };
      }
      return { ...prev, [question.id]: [letter] };
    });
  }

  async function toggleFavorite(q: Question) {
    if (favorites.has(q.id)) {
      await api.removeFavorite(q.id);
      setFavorites((prev) => {
        const next = new Set(prev);
        next.delete(q.id);
        return next;
      });
    } else {
      await api.addFavorite(q.id);
      setFavorites((prev) => new Set(prev).add(q.id));
    }
  }

  async function submit() {
    if (!paper) return;
    setSubmitting(true);
    try {
      const attempt = await api.submitAttempt({
        paperId: paper.id,
        answers,
        durationSec: Math.round((Date.now() - startedAt) / 1000),
        // random-/wrong- 试卷按 seed+count 还原同一份卷再批改
        ...(isRandom || isWrong ? { count } : {}),
        ...(isRandom ? { modules } : {}),
      });
      navigate(`/result/${attempt.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSubmitting(false);
    }
  }

  if (loading) return <div className="loading">正在加载试卷…</div>;
  if (error) return <div className="empty">加载失败：{error}</div>;
  if (!paper) return <div className="empty">试卷不存在</div>;

  const materials = paper.materials;

  return (
    <>
      <div className="row-between take-header">
        <div>
          <h1 className="page-title">{paper.title ?? paper.id}</h1>
          <p className="page-sub" style={{ marginBottom: 0 }}>
            {paper.province} · {paper.year} · {paper.subject} · 共 {paper.questions.length} 题
          </p>
        </div>
        <button className="btn lg" onClick={submit} disabled={submitting}>
          {submitting ? '批改中…' : '交卷并批改'}
        </button>
      </div>

      {answeredCount > 0 && (
        <div className="muted" style={{ margin: '10px 0 16px' }}>
          已作答 {answeredCount}/{paper.questions.length} 题
        </div>
      )}

      {materials.length > 0 && (
        <div className="card" style={{ marginBottom: 14 }}>
          <b>资料材料</b>
          {materials.map((m) => (
            <div key={m.id} style={{ marginTop: 10 }}>
              <div className="muted">{m.title}</div>
              <div style={{ whiteSpace: 'pre-wrap', fontSize: 14, lineHeight: 1.8, color: 'var(--ink-mid)' }}>
                {renderRich(m.text)}
              </div>
            </div>
          ))}
        </div>
      )}

      {paper.questions.map((q, idx) => {
        const selected = answers[q.id] ?? [];
        return (
          <div key={q.id} className="question">
            <div className="question-head">
              <span className="q-index">{idx + 1}</span>
              <span className="q-type">{TYPE_LABEL[q.type]}</span>
              <span className="q-module">{q.module}</span>
              <button
                className={`star${favorites.has(q.id) ? ' on' : ''}`}
                onClick={() => toggleFavorite(q)}
                title={favorites.has(q.id) ? '取消收藏' : '收藏本题'}
                type="button"
              >
                {favorites.has(q.id) ? '★' : '☆'}
              </button>
            </div>
            <StemView text={q.stem} />
            {q.options.map((opt, i) => {
              const letter = String.fromCharCode(65 + i);
              const isSelected = selected.includes(letter);
              return (
                <div
                  key={letter}
                  className={`option${isSelected ? ' selected' : ''}`}
                  onClick={() => toggle(q, letter)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') toggle(q, letter);
                  }}
                >
                  <span className="letter">{letter}</span>
                  <span>{renderRich(opt)}</span>
                </div>
              );
            })}
          </div>
        );
      })}

      {/* 底部操作条：手机端悬浮固定（单手够得着），PC 端正常流式居中 */}
      <div className="take-actions" style={{ marginTop: 20 }}>
        <button className="btn" onClick={submit} disabled={submitting}>
          {submitting ? '批改中…' : '交卷并批改'}
        </button>
        <button className="btn secondary" onClick={() => navigate('/')}>
          返回试卷中心
        </button>
      </div>
    </>
  );
}
