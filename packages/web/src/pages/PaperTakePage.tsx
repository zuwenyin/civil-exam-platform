import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { StemView, renderRich } from '../components/StemView.js';
import type { MaterialRef, PaperDetail, Question } from '@cep/shared';

const TYPE_LABEL: Record<string, string> = {
  single: '单选',
  multiple: '多选',
  judge: '判断',
};

/**
 * 材料跟随题目：在与上一题材料不同处插入材料卡，同材料的连续题只显示一次。
 * 用「上一题」而不是全局去重 —— 少数真题卷（上海-B类等）里同材料的题并不严格相邻，
 * 全局去重会让后面那几题彻底看不到材料。
 * 同一份材料再次出现时只给标题 +「同上」，不重复正文（那几张卷正文会重复 3-4 倍）。
 */
export function withMaterials(
  questions: Question[],
  materialById: Map<string, MaterialRef>,
): { question: Question; idx: number; material?: MaterialRef; repeat?: boolean }[] {
  let prev: string | null = null;
  const shown = new Set<string>();
  return questions.map((question, idx) => {
    const id = question.materialId ?? null;
    if (!id || id === prev) {
      prev = id;
      return { question, idx };
    }
    prev = id;
    const material = materialById.get(id);
    if (!material) return { question, idx };
    const repeat = shown.has(id);
    shown.add(id);
    return { question, idx, material, repeat };
  });
}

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
  const materialById = new Map(materials.map((m) => [m.id, m]));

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

      {withMaterials(paper.questions, materialById).map(({ question: q, idx, material, repeat }) => {
        const selected = answers[q.id] ?? [];
        return (
          <div key={q.id}>
            {material && (
              <div className="card" style={{ marginBottom: 14 }}>
                <b>资料材料</b>
                <div className="muted" style={{ marginTop: 6 }}>
                  {material.title}
                </div>
                {repeat ? (
                  <div className="muted" style={{ marginTop: 6, fontSize: 13 }}>
                    本段材料同上（见上方同名材料）
                  </div>
                ) : (
                  <div
                    style={{
                      whiteSpace: 'pre-wrap',
                      fontSize: 14,
                      lineHeight: 1.8,
                      color: 'var(--ink-mid)',
                      marginTop: 6,
                    }}
                  >
                    {renderRich(material.text)}
                  </div>
                )}
              </div>
            )}
            <div className="question">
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
              {!q.materialId && q.module === '资料分析' && (
                <div className="muted" style={{ marginBottom: 6, fontSize: 13 }}>
                  本题原始材料缺失，仅供题干练习
                </div>
              )}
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
