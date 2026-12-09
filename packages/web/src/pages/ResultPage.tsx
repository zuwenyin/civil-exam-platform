import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { StemView, OptionText } from '../components/StemView.js';
import type { Attempt } from '@cep/shared';

export default function ResultPage() {
  const { attemptId } = useParams();
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!attemptId) return;
    (async () => {
      try {
        const { attempts } = await api.listAttempts();
        const found = attempts.find((a) => a.id === attemptId);
        if (!found) {
          setError('未找到该次作答记录');
        } else {
          setAttempt(found);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
      }
    })();
  }, [attemptId]);

  if (loading) return <div className="loading">正在加载批改结果…</div>;
  if (error) return <div className="empty">{error}</div>;
  if (!attempt) return <div className="empty">记录不存在</div>;

  const rate = attempt.totalCount > 0 ? Math.round((attempt.correctCount / attempt.totalCount) * 100) : 0;
  const minutes = Math.floor(attempt.durationSec / 60);
  const seconds = attempt.durationSec % 60;

  return (
    <>
      <div className="card score-panel">
        <div className="muted">{attempt.paperTitle}</div>
        <div style={{ marginTop: 6 }}>
          <span className="score-num">{attempt.score}</span>
          <span className="score-total"> / {attempt.totalScore} 分</span>
        </div>
        <div className="score-stats">
          <span>正确率 {rate}%</span>
          <span>答对 {attempt.correctCount}/{attempt.totalCount} 题</span>
          <span>用时 {minutes}分{seconds}秒</span>
        </div>
        <div style={{ marginTop: 18 }}>
          <Link className="btn secondary" to="/history">查看我的记录</Link>{' '}
          <Link className="btn" to="/">再做一套</Link>
        </div>
      </div>

      <h2 className="page-title" style={{ fontSize: 18, marginTop: 24 }}>逐题解析</h2>
      {attempt.details.map((d, idx) => (
        <div key={d.questionId} className={`question result-question ${d.correct ? 'correct' : 'wrong'}`}>
          <div className="question-head">
            <span className="q-index">{idx + 1}</span>
            <span className="q-type">{d.module}</span>
            <span className={d.correct ? 'badge-ok' : 'badge-bad'}>
              {d.correct ? '回答正确' : '回答错误'}
            </span>
          </div>
          <StemView text={d.stem} />
          {d.options.map((opt, i) => {
            const letter = String.fromCharCode(65 + i);
            const isAnswer = d.answer.includes(letter);
            const isPicked = d.selected.includes(letter);
            const cls = isAnswer ? 'option selected' : isPicked ? 'option selected' : 'option';
            const style = isAnswer
              ? { borderColor: 'var(--ok)', background: 'var(--ok-soft)' }
              : isPicked
                ? { borderColor: 'var(--bad)', background: 'var(--bad-soft)' }
                : {};
            return (
              <div key={letter} className={cls} style={style}>
                <span className="letter" style={isAnswer ? { background: 'var(--ok)', borderColor: 'var(--ok)', color: '#fff' } : undefined}>
                  {letter}
                </span>
                <OptionText text={opt} />
                {isAnswer && <span className="badge-ok" style={{ marginLeft: 'auto' }}>正确答案</span>}
                {isPicked && !isAnswer && <span className="badge-bad" style={{ marginLeft: 'auto' }}>你的选择</span>}
              </div>
            );
          })}
          <div className="explanation">
            <b>解析：</b>
            {d.explanation ? <StemView text={d.explanation} /> : '（暂无解析）'}
          </div>
        </div>
      ))}
    </>
  );
}
