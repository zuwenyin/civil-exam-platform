import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { StemView, OptionText } from '../components/StemView.js';
import AiDialog from '../components/AiDialog.js';
import { Streamdown } from 'streamdown';
import type { Question, WrongAnalysis, WrongEntry } from '@cep/shared';

const PAGE_SIZE = 10;

export default function WrongsPage() {
  const [items, setItems] = useState<WrongEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  /** 已展开的题 id（二级详情） */
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  /** 已掌握的题 id（从列表移除） */
  const [mastered, setMastered] = useState<Set<string>>(new Set());
  /** AI 智能分析 */
  const [analysis, setAnalysis] = useState<WrongAnalysis | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');
  /** 流式接收中的原始文本（实时展示用） */
  const [streamingText, setStreamingText] = useState('');
  /** 流式文本容器 ref，用于自动滚动到底部 */
  const streamRef = useRef<HTMLDivElement>(null);
  /** 客户端缓存：上次分析时的错题总数，避免重复调用 AI（用 state 而非 ref，渲染期要读它） */
  const [cachedAnalysis, setCachedAnalysis] = useState<{ total: number; data: WrongAnalysis } | null>(null);

  // 尝试将流式文本格式化为可读的 JSON（解析失败则原样显示）
  const streamingDisplay = useMemo(() => {
    if (!streamingText) return '';
    try {
      return JSON.stringify(JSON.parse(streamingText), null, 2);
    } catch {
      return streamingText;
    }
  }, [streamingText]);

  // 流式文本更新时自动滚动到底部
  // oxlint-disable-next-line react(exhaustive-effect-dependencies) -- 依赖流式文本变化触发滚动，effect 内不读派生的 display
  useEffect(() => {
    if (streamRef.current) {
      streamRef.current.scrollTop = streamRef.current.scrollHeight;
    }
  }, [streamingDisplay]);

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

  function toggleExpand(questionId: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(questionId)) next.delete(questionId);
      else next.add(questionId);
      return next;
    });
  }

  async function markMastered(questionId: string) {
    setMastered((prev) => new Set(prev).add(questionId));
  }

  async function runAnalysis(force = false) {
    // 客户端缓存：错题总数未变且非强制时，直接复用上次结果，不调 API
    if (!force && cachedAnalysis && cachedAnalysis.total === total) {
      setAnalysis(cachedAnalysis.data);
      setAiLoading(false);
      return;
    }
    setAiLoading(true);
    setAiError('');
    setStreamingText('');
    setAnalysis(null);
    try {
      const data = await api.analyzeWrongs(
        (chunk) => {
          setStreamingText((prev) => prev + chunk);
        },
        force,
      );
      setStreamingText('');
      setAnalysis(data);
      setCachedAnalysis({ total, data });
    } catch (e) {
      setAiError(e instanceof Error ? e.message : String(e));
    } finally {
      setAiLoading(false);
    }
  }

  return (
    <>
      <h1 className="page-title">错题本</h1>
      <p className="page-sub">
        自动归集所有作答记录中的错题（共 {total} 题）。点击题目展开详情；重做答对后可标记"已掌握"移出列表。
      </p>

      <div className="ai-bar">
        <button className="btn" disabled={total === 0 || aiLoading} onClick={() => runAnalysis()}>
          {aiLoading ? 'AI 分析中…' : cachedAnalysis && cachedAnalysis.total === total ? '✨ 查看分析（缓存）' : '✨ AI 智能分析'}
        </button>
        <span className="muted" style={{ fontSize: 12 }}>
          基于错题类型与内容诊断薄弱点，给出学习方向与专项训练计划
        </span>
      </div>

      {loading && items.length === 0 ? (
        <div className="loading">加载中…</div>
      ) : visible.length === 0 ? (
        <div className="empty">暂无错题。多去刷题吧，错题会自动归集到这里。</div>
      ) : (
        <>
          {/* 换页数据到位才换 key，让淡入跟内容一起发生（此页 page 在请求前就变了） */}
          <div key={items[0]?.question.id ?? page} className={`page-fade${loading ? ' busy' : ''}`}>
            {visible.map((w, idx) => {
              const q = w.question as Question;
              const isOpen = expanded.has(q.id);
              return (
                <div key={q.id} className={`question${isOpen ? ' expanded' : ''}`}>
                  <div
                    className="question-head clickable"
                    onClick={() => toggleExpand(q.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') toggleExpand(q.id);
                    }}
                  >
                    <span className="q-index">{idx + 1}</span>
                    <span className="q-module">{q.module}</span>
                    <span className="muted" style={{ fontSize: 12 }}>
                      错 {w.wrongCount} 次 · {w.paperTitle}
                    </span>
                    <span className="q-expand">{isOpen ? '收起 ▲' : '详情 ▼'}</span>
                  </div>
                  {!isOpen ? (
                    <div className="stem-preview">{q.stem.length > 80 ? q.stem.slice(0, 80) + '…' : q.stem}</div>
                  ) : (
                    <>
                      <StemView text={q.stem} />
                      {q.options.map((opt, i) => {
                        const letter = String.fromCharCode(65 + i);
                        const isCorrect = q.answer.includes(letter);
                        return (
                          <div key={letter} className={`option${isCorrect ? ' correct' : ''}`}>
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
                    </>
                  )}
                </div>
              );
            })}
          </div>

          <div className="pager">
            <button className="btn secondary" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}>
              上一页
            </button>
            <span className="muted">
              第 {page}/{totalPages} 页 · 共 {total} 题
            </span>
            <button className="btn secondary" disabled={page >= totalPages || loading} onClick={() => setPage(page + 1)}>
              下一页
            </button>
          </div>
        </>
      )}

      <AiDialog
        open={!!analysis || aiLoading || !!streamingText}
        onOpenChange={(open) => {
          if (!open && !aiLoading) {
            setAnalysis(null);
            setStreamingText('');
          }
        }}
        title="AI 智能分析报告"
        actions={
          analysis ? (
            <>
              <button className="btn secondary" onClick={() => runAnalysis(true)} disabled={aiLoading}>
                {aiLoading ? '生成中…' : '🔄 重新生成'}
              </button>
              <button className="btn secondary" onClick={() => setAnalysis(null)}>
                关闭
              </button>
            </>
          ) : null
        }
      >
        {analysis ? (
          <>
            <p className="ai-summary">{analysis.summary}</p>

            <h3>薄弱点诊断</h3>
            {analysis.weaknesses.map((w, i) => (
              <div key={i} className="ai-weakness">
                <b>{w.module}</b>：{w.issue}
                <ul>
                  {w.suggestions.map((s, j) => (
                    <li key={j}>{s}</li>
                  ))}
                </ul>
              </div>
            ))}

            <h3>专项错题训练计划（{analysis.plan.length} 天）</h3>
            <table className="ai-plan">
              <tbody>
                {analysis.plan.map((d) => (
                  <tr key={d.day}>
                    <td className="day">第 {d.day} 天</td>
                    <td>
                      <b>{d.focus}</b>
                      <ul>
                        {d.tasks.map((t, j) => (
                          <li key={j}>{t}</li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <h3>学习方向与建议</h3>
            <p className="ai-advice">{analysis.overallAdvice}</p>
          </>
        ) : (
          <>
            {streamingText ? (
              <div className="ai-stream-md" ref={streamRef}>
                <Streamdown>{streamingDisplay}</Streamdown>
              </div>
            ) : (
              <div className="ai-stream-loading">
                <span className="spinner" />
                AI 正在分析你的错题…
              </div>
            )}
          </>
        )}
      </AiDialog>

      {aiError && (
        <AiDialog
          open={!!aiError}
          onOpenChange={(open) => { if (!open) setAiError(''); }}
          title="分析失败"
          actions={<button className="btn secondary" onClick={() => setAiError('')}>关闭</button>}
        >
          <p>分析失败：{aiError}</p>
        </AiDialog>
      )}
    </>
  );
}
