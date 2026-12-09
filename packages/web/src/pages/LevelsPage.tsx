import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { RANKS, type LevelStatus } from '@cep/shared';

export default function LevelsPage() {
  const navigate = useNavigate();
  const [levels, setLevels] = useState<LevelStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [openRanks, setOpenRanks] = useState<Set<number>>(new Set([0]));

  useEffect(() => {
    // oxlint-disable-next-line react(set-state-in-effect) -- 页面加载
    api
      .getProgress()
      .then((lv) => {
        setLevels(lv);
        const cur = lv.find((l) => l.unlocked && !l.passed);
        if (cur) setOpenRanks(new Set([cur.rankIndex]));
      })
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="loading">加载中…</div>;

  const passedCount = levels.filter((l) => l.passed).length;
  const totalCount = levels.length;
  const currentRank = Math.min(
    Math.floor(levels.find((l) => l.unlocked && !l.passed)?.rankIndex ?? 0),
    RANKS.length - 1,
  );

  function onToggleRank(r: number, e: React.SyntheticEvent<HTMLDetailsElement>) {
    const next = new Set(openRanks);
    if (e.currentTarget.open) next.add(r);
    else next.delete(r);
    setOpenRanks(next);
  }

  return (
    <>
      <h1 className="page-title">体制闯关</h1>
      <p className="page-sub">
        多邻国式闯关：共 {totalCount} 关，从见习职员一路考到厅长。每关答对达标即解锁下一关；职级越高、关卡越靠后，模块越全、题量越大、通过线越高。
      </p>

      <div className="card rank-banner">
        <div className="rank-current">
          <span className="rank-label">当前职级</span>
          <span className="rank-name">{RANKS[currentRank]}</span>
        </div>
        <div className="rank-progress">
          已通过 <b>{passedCount}</b> / {totalCount} 关
        </div>
      </div>

      {RANKS.map((rank, r) => {
        const rankLevels = levels.filter((l) => l.rankIndex === r);
        const rankPassed = rankLevels.filter((l) => l.passed).length;
        const allPassed = rankLevels.length > 0 && rankPassed === rankLevels.length;
        const isCurrent = r === currentRank;
        const isOpen = openRanks.has(r);
        return (
          <details
            key={rank}
            open={isOpen}
            onToggle={(e) => onToggleRank(r, e)}
            className={`rank-section${isCurrent ? ' current' : ''}`}
          >
            <summary className="rank-section-head">
              <span className="rank-section-title">{rank}</span>
              <span className="rank-progress" style={{ marginLeft: 'auto' }}>
                {rankPassed}/{rankLevels.length} 关
              </span>
              {allPassed && <span className="badge-ok">已通关</span>}
              {!allPassed && isCurrent && <span className="badge-ok">进行中</span>}
              {!allPassed && !isCurrent && <span className="muted">🔒 未解锁</span>}
            </summary>
            <div className="level-grid">
              {rankLevels.map((lv) => (
                <button
                  key={lv.key}
                  className={`level-card${lv.passed ? ' passed' : ''}${lv.unlocked ? '' : ' locked'}`}
                  disabled={!lv.unlocked}
                  onClick={() => navigate(`/level/${lv.key}`)}
                  type="button"
                >
                  <div className="level-card-title">{lv.title}</div>
                  <div className="level-card-meta">
                    {lv.passed
                      ? lv.bestCorrect !== null
                        ? `已通过 · 最佳 ${lv.bestCorrect} 题`
                        : '已通过'
                      : lv.unlocked
                        ? '点击挑战'
                        : '未解锁'}
                  </div>
                </button>
              ))}
            </div>
          </details>
        );
      })}
    </>
  );
}
