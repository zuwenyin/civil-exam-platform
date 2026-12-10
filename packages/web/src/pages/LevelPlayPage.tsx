import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { StemView, OptionText } from '../components/StemView.js';
import { levelConfig, levelTitle, LEVELS_PER_RANK, RANKS, type PaperDetail, type Question } from '@cep/shared';

export default function LevelPlayPage() {
  const { key } = useParams();
  const navigate = useNavigate();
  const [paper, setPaper] = useState<PaperDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{ passed: boolean; best: number; total: number; newRankLabel: string | null } | null>(null);
  const [startedAt] = useState(() => Date.now());

  const keyNum = Number(key);
  const cfg = useMemo(() => {
    const rankIndex = Math.floor(keyNum / LEVELS_PER_RANK);
    const levelIndex = keyNum % LEVELS_PER_RANK;
    return rankIndex < RANKS.length ? levelConfig(rankIndex, levelIndex) : null;
  }, [keyNum]);

  useEffect(() => {
    if (!cfg) return;
    // oxlint-disable-next-line react(set-state-in-effect) -- 进入关卡加载题目
    setLoading(true);
    api
      .composePaper({
        seed: `level-${key}`,
        modules: cfg.modules,
        count: cfg.count,
      })
      .then((p) => {
        setPaper(p);
        const init: Record<string, string[]> = {};
        for (const q of p.questions) init[q.id] = [];
        setAnswers(init);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, [cfg, key]);

  function toggle(question: Question, letter: string) {
    setAnswers((prev) => {
      const current = prev[question.id] ?? [];
      if (question.type === 'multiple') {
        return { ...prev, [question.id]: current.includes(letter) ? current.filter((l) => l !== letter) : [...current, letter] };
      }
      return { ...prev, [question.id]: [letter] };
    });
  }

  async function submit() {
    if (!paper || !cfg) return;
    setSubmitting(true);
    try {
      const attempt = await api.submitAttempt({
        paperId: `random-level-${key}`,
        answers,
        durationSec: Math.round((Date.now() - startedAt) / 1000),
        modules: cfg.modules,
        count: cfg.count,
      });
      const res = await api.completeLevel({
        key: String(keyNum),
        correct: attempt.correctCount,
        total: attempt.totalCount,
      });
      setResult({
        passed: res.passed,
        best: attempt.correctCount,
        total: attempt.totalCount,
        newRankLabel: res.newRankLabel,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSubmitting(false);
    }
  }

  if (loading) return <div className="loading">正在出题…</div>;
  if (error) return <div className="empty">加载失败：{error}</div>;
  if (!paper || !cfg) return <div className="empty">关卡不存在</div>;

  if (result) {
    const passRatePct = Math.round(cfg.passRate * 100);
    return (
      <>
        <h1 className="page-title">{levelTitle(cfg.rankIndex, cfg.levelIndex)} · 结算</h1>
        <div className={`card result-card${result.passed ? ' pass' : ' fail'}`}>
          <div className="result-emoji">{result.passed ? '🎉' : '😤'}</div>
          <div className="result-score">
            {result.best} / {result.total} 题正确
          </div>
          <div className="muted">
            通过线：答对 {passRatePct}% · 当前职级 {RANKS[cfg.rankIndex]}
          </div>
          {result.passed && result.newRankLabel && (
            <div className="rank-up">🎊 晋升：{result.newRankLabel}！下一关已解锁</div>
          )}
          {!result.passed && <div className="muted">未达通过线，再练一次即可继续挑战（已通过记录会保留）。</div>}
          <div className="row-between" style={{ marginTop: 18 }}>
            <button className="btn secondary" onClick={() => navigate('/levels')}>
              返回地图
            </button>
            <button className="btn primary" onClick={() => navigate(0)} type="button">
              再来一次
            </button>
          </div>
        </div>
      </>
    );
  }

  const answeredCount = paper.questions.filter((q) => (answers[q.id] ?? []).length > 0).length;

  return (
    <>
      <div className="row-between">
        <div>
          <h1 className="page-title">{levelTitle(cfg.rankIndex, cfg.levelIndex)}</h1>
          <p className="page-sub" style={{ marginBottom: 0 }}>
            模块：{cfg.modules.join(' / ')} · 共 {cfg.count} 题 · 答对 {Math.round(cfg.passRate * 100)}% 通过
          </p>
        </div>
        <button className="btn lg" onClick={submit} disabled={submitting}>
          {submitting ? '批改中…' : '交卷结算'}
        </button>
      </div>

      <div className="muted" style={{ margin: '10px 0 16px' }}>
        已作答 {answeredCount}/{paper.questions.length} 题
      </div>

      {paper.questions.map((q, idx) => {
        const selected = answers[q.id] ?? [];
        return (
          <div key={q.id} className="question">
            <div className="question-head">
              <span className="q-index">{idx + 1}</span>
              <span className="q-module">{q.module}</span>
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
                  <OptionText text={opt} />
                </div>
              );
            })}
          </div>
        );
      })}

      <div style={{ textAlign: 'center', marginTop: 20 }}>
        <button className="btn lg" onClick={submit} disabled={submitting}>
          {submitting ? '批改中…' : '交卷结算'}
        </button>{' '}
        <button className="btn secondary" onClick={() => navigate('/levels')}>
          返回地图
        </button>
      </div>
    </>
  );
}
