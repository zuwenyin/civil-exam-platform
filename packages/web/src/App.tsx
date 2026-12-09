import { useEffect, useState } from 'react';
import { NavLink, Route, Routes } from 'react-router-dom';
import PapersPage from './pages/PapersPage.js';
import PaperTakePage from './pages/PaperTakePage.js';
import ResultPage from './pages/ResultPage.js';
import HistoryPage from './pages/HistoryPage.js';
import LibraryPage from './pages/LibraryPage.js';
import WrongsPage from './pages/WrongsPage.js';
import FavoritesPage from './pages/FavoritesPage.js';
import StatsPage from './pages/StatsPage.js';
import ComposePage from './pages/ComposePage.js';
import LevelsPage from './pages/LevelsPage.js';
import LevelPlayPage from './pages/LevelPlayPage.js';

const THEMES = [
  { id: 'light', label: '默认', icon: '☀' },
  { id: 'green', label: '护眼', icon: '🌿' },
  { id: 'sepia', label: '暖纸', icon: '📜' },
  { id: 'dark', label: '暗黑', icon: '🌙' },
] as const;

type ThemeId = (typeof THEMES)[number]['id'];

function useTheme() {
  const [theme, setThemeState] = useState<ThemeId>(() => {
    const saved = localStorage.getItem('theme');
    return saved === 'green' || saved === 'sepia' || saved === 'dark' ? saved : 'light';
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme === 'light' ? '' : theme;
    localStorage.setItem('theme', theme);
  }, [theme]);

  return [theme, setThemeState] as const;
}

export default function App() {
  const [theme, setTheme] = useTheme();

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <span className="logo">题</span>
            真题通
          </div>
          <nav className="nav-links">
            <NavLink to="/" end>试卷中心</NavLink>
            <NavLink to="/compose">智能组卷</NavLink>
            <NavLink to="/levels">体制闯关</NavLink>
            <NavLink to="/library">题库浏览</NavLink>
            <NavLink to="/stats">学习统计</NavLink>
            <NavLink to="/wrongs">错题本</NavLink>
            <NavLink to="/favorites">收藏夹</NavLink>
            <NavLink to="/history">我的记录</NavLink>
          </nav>
          <div className="theme-switch" role="group" aria-label="界面风格">
            {THEMES.map((t) => (
              <button
                key={t.id}
                className={`theme-btn${theme === t.id ? ' on' : ''}`}
                onClick={() => setTheme(t.id)}
                title={t.label}
                type="button"
              >
                {t.icon}
              </button>
            ))}
          </div>
        </div>
      </header>
      <main className="container">
        <Routes>
          <Route path="/" element={<PapersPage />} />
          <Route path="/compose" element={<ComposePage />} />
          <Route path="/levels" element={<LevelsPage />} />
          <Route path="/level/:key" element={<LevelPlayPage />} />
          <Route path="/papers/:id" element={<PaperTakePage />} />
          <Route path="/result/:attemptId" element={<ResultPage />} />
          <Route path="/library" element={<LibraryPage />} />
          <Route path="/stats" element={<StatsPage />} />
          <Route path="/wrongs" element={<WrongsPage />} />
          <Route path="/favorites" element={<FavoritesPage />} />
          <Route path="/history" element={<HistoryPage />} />
          <Route path="*" element={<div className="empty">页面不存在，<a href="/">返回试卷中心</a></div>} />
        </Routes>
      </main>
    </>
  );
}
