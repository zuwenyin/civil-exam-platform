import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import type { PaperMeta } from '@cep/shared';

const PAGE_SIZE = 24;

export default function PapersPage() {
  const [papers, setPapers] = useState<PaperMeta[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [provinces, setProvinces] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [filters, setFilters] = useState({
    province: '',
    year: '',
    keyword: '',
  });

  async function load(p: number) {
    setError(null);
    setBusy(true);
    try {
      const result = await api.listPapers({
        province: filters.province || undefined,
        year: filters.year ? Number(filters.year) : undefined,
        keyword: filters.keyword || undefined,
        page: p,
        pageSize: PAGE_SIZE,
      });
      setPapers(result.items);
      setTotal(result.total);
      setPage(p);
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
      (meta) => setProvinces(meta.provinces),
      () => {},
    );
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 首屏只加载一次
  }, []);

  function applyFilters() {
    load(1);
  }

  function resetFilters() {
    setFilters({ province: '', year: '', keyword: '' });
    load(1);
  }

  if (error && !papers) return <div className="empty">加载失败：{error}</div>;
  if (!papers) return <div className="loading">正在加载试卷…</div>;

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <>
      <h1 className="page-title">试卷中心</h1>
      <p className="page-sub">
        收录国考与各省市考公考编真题（行测），在线作答、即时自动批改。当前共 {total} 套试卷。
      </p>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="filters">
          <select
            value={filters.province}
            onChange={(e) => setFilters({ ...filters, province: e.target.value })}
          >
            <option value="">全部地区</option>
            {provinces.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <input
            type="text"
            placeholder="年份，如 2024"
            value={filters.year}
            onChange={(e) => setFilters({ ...filters, year: e.target.value })}
            style={{ minWidth: 90 }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') applyFilters();
            }}
          />
          <input
            type="search"
            placeholder="搜索试卷关键词，如 国考 / 副省级 / 选调"
            value={filters.keyword}
            onChange={(e) => setFilters({ ...filters, keyword: e.target.value })}
            style={{ flex: 1 }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') applyFilters();
            }}
          />
          <button className="btn" onClick={applyFilters}>
            检索
          </button>
          <button className="btn secondary" onClick={resetFilters}>
            重置
          </button>
        </div>
      </div>

      {papers.length === 0 ? (
        <div className="empty">没有符合条件的试卷，请调整筛选条件。</div>
      ) : (
        <>
          <div key={page} className={`grid papers-grid page-fade${busy ? ' busy' : ''}`}>
            {papers.map((p) => (
              <Link key={p.id} to={`/papers/${encodeURIComponent(p.id)}`} className="paper-card">
                <span className="tag">
                  {p.province} · {p.year} · {p.subject}
                </span>
                <h3>{p.title ?? p.id}</h3>
                <div className="meta">
                  共 {p.questionCount} 题{p.materials.length > 0 ? ` · 含 ${p.materials.length} 份资料分析材料` : ''}
                </div>
                <div className="meta" style={{ marginTop: 8 }}>
                  <span className="btn secondary" style={{ display: 'inline-flex', padding: '6px 14px', fontSize: 13 }}>
                    开始作答 →
                  </span>
                </div>
              </Link>
            ))}
          </div>

          <div className="pager">
            <button
              className="btn secondary"
              disabled={page <= 1 || busy}
              onClick={() => load(page - 1)}
            >
              上一页
            </button>
            <span className="muted">
              第 {page} / {totalPages} 页 · 共 {total} 套
            </span>
            <button
              className="btn secondary"
              disabled={page >= totalPages || busy}
              onClick={() => load(page + 1)}
            >
              下一页
            </button>
          </div>
        </>
      )}
    </>
  );
}
