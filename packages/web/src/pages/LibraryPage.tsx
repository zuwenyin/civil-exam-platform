import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { StemView, OptionText } from '../components/StemView.js';
import type { Question } from '@cep/shared';

const TYPE_LABEL: Record<string, string> = {
  single: '单选',
  multiple: '多选',
  judge: '判断',
};

interface LibraryState {
  items: Question[];
  total: number;
  page: number;
  pageSize: number;
}

const PAGE_SIZES = [10, 20, 50];

export default function LibraryPage() {
  const [state, setState] = useState<LibraryState | null>(null);
  const [pageSize, setPageSize] = useState(10);
  const [jump, setJump] = useState('');
  const [provinces, setProvinces] = useState<string[]>([]);
  const [modules, setModules] = useState<string[]>([]);
  const [types, setTypes] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [filters, setFilters] = useState({
    province: '',
    year: '',
    module: '',
    type: '',
    keyword: '',
  });

  async function load(page: number, size = pageSize) {
    setError(null);
    setBusy(true);
    try {
      const result = await api.listQuestions({
        province: filters.province || undefined,
        year: filters.year ? Number(filters.year) : undefined,
        module: filters.module || undefined,
        type: filters.type || undefined,
        keyword: filters.keyword || undefined,
        page,
        pageSize: size,
      });
      setState({ items: result.items, total: result.total, page, pageSize: size });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    // oxlint-disable-next-line react(set-state-in-effect) -- 首屏加载
    load(1);
    // 筛选项元数据与分页无关（服务端要扫全库，慢），只取一次，别跟着翻页重复拉
    api.listModules().then(
      (meta) => {
        setProvinces(meta.provinces);
        setModules(meta.modules);
        setTypes(meta.types);
      },
      () => {},
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function applyFilters() {
    load(1);
  }

  function resetFilters() {
    setFilters({ province: '', year: '', module: '', type: '', keyword: '' });
    load(1);
  }

  if (error && !state) return <div className="empty">加载失败：{error}</div>;
  if (!state) return <div className="loading">正在加载题库…</div>;

  const totalPages = Math.max(1, Math.ceil(state.total / state.pageSize));

  return (
    <>
      <h1 className="page-title">题库浏览</h1>
      <p className="page-sub">按省市、年份、模块、题型检索真题，共 {state.total} 题。</p>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="filters">
          <select value={filters.province} onChange={(e) => setFilters({ ...filters, province: e.target.value })}>
            <option value="">全部省市</option>
            {provinces.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
          <input
            type="text"
            placeholder="年份，如 2024"
            value={filters.year}
            onChange={(e) => setFilters({ ...filters, year: e.target.value })}
            style={{ minWidth: 90 }}
          />
          <select value={filters.module} onChange={(e) => setFilters({ ...filters, module: e.target.value })}>
            <option value="">全部模块</option>
            {modules.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
          <select value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value })}>
            <option value="">全部题型</option>
            {types.map((t) => (
              <option key={t} value={t}>{TYPE_LABEL[t] ?? t}</option>
            ))}
          </select>
          <input
            type="search"
            placeholder="搜索题干关键词"
            value={filters.keyword}
            onChange={(e) => setFilters({ ...filters, keyword: e.target.value })}
            style={{ flex: 1, minWidth: 160 }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') applyFilters();
            }}
          />
          <button className="btn" onClick={applyFilters}>检索</button>
          <button className="btn secondary" onClick={resetFilters}>重置</button>
        </div>
      </div>

      {state.items.length === 0 ? (
        <div className="empty">没有符合条件的题目，请调整筛选条件。</div>
      ) : (
        <>
          <div key={state.page} className={`page-fade${busy ? ' busy' : ''}`}>
            {state.items.map((q, idx) => (
              <div key={q.id} className="question">
                <div className="question-head">
                  <span className="q-index">{(state.page - 1) * state.pageSize + idx + 1}</span>
                  <span className="q-type">{TYPE_LABEL[q.type] ?? q.type}</span>
                  <span className="q-module">{q.province} · {q.year} · {q.module}</span>
                </div>
                <StemView text={q.stem} />
                <div className="options-row" style={{ display: 'grid', gap: 6, marginTop: 10 }}>
                  {q.options.map((opt, i) => {
                    const letter = String.fromCharCode(65 + i);
                    const isAnswer = q.answer.includes(letter);
                    return (
                      <div
                        key={letter}
                        className={`option${isAnswer ? ' selected' : ''}`}
                        style={isAnswer ? { cursor: 'default', borderColor: 'var(--ok)', background: 'var(--ok-soft)' } : { cursor: 'default' }}
                      >
                        <span className="letter" style={isAnswer ? { background: 'var(--ok)', borderColor: 'var(--ok)', color: '#fff' } : undefined}>
                          {letter}
                        </span>
                        <OptionText text={opt} />
                        {isAnswer && <span className="badge-ok" style={{ marginLeft: 'auto' }}>正确答案</span>}
                      </div>
                    );
                  })}
                </div>
                {q.explanation && (
                  <div className="explanation">
                    <b>解析：</b>
                    <StemView text={q.explanation} />
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="pager">
            <button className="btn secondary" disabled={state.page <= 1 || busy} onClick={() => load(state.page - 1)}>
              上一页
            </button>
            <span className="muted">
              第 {state.page} / {totalPages} 页 · 共 {state.total} 题
            </span>
            <input
              type="number"
              min={1}
              max={totalPages}
              value={jump}
              onChange={(e) => setJump(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  const n = parseInt(jump, 10);
                  if (Number.isFinite(n) && n >= 1 && n <= totalPages) load(n);
                  setJump('');
                }
              }}
              style={{ width: 64 }}
              title="输入页码回车跳转"
            />
            <select
              value={state.pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                load(1, Number(e.target.value));
              }}
            >
              {PAGE_SIZES.map((s) => (
                <option key={s} value={s}>
                  {s} 题/页
                </option>
              ))}
            </select>
            <button className="btn secondary" disabled={state.page >= totalPages || busy} onClick={() => load(state.page + 1)}>
              下一页
            </button>
          </div>
        </>
      )}
    </>
  );
}
