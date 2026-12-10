import { useEffect, useState } from 'react';
import { NavLink, Route, Routes } from 'react-router-dom';
import { api, type CurrentUser } from './api.js';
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
import LoginPage from './pages/LoginPage.js';
import AdminPage from './pages/AdminPage.js';
import ConfirmDialog from './components/ConfirmDialog.js';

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
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [confirmLogout, setConfirmLogout] = useState(false);

  // 启动时校验会话（Cookie 有效则直接进主界面）
  useEffect(() => {
    api
      .me()
      .then((u) => setUser(u))
      .catch(() => setUser(null))
      .finally(() => setChecking(false));
  }, []);

  function askLogout() {
    setConfirmLogout(true);
  }

  async function doLogout() {
    setConfirmLogout(false);
    await api.logout().catch(() => undefined);
    setUser(null);
  }

  if (checking) {
    return <main className="container"><div className="empty">正在校验登录状态…</div></main>;
  }

  if (!user) {
    return <LoginPage onSuccess={setUser} />;
  }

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
            {/* 题库管理只对管理名单开放（服务端 CEP_ADMIN_USERS，接口仍会二次校验） */}
            {user.admin && <NavLink to="/admin">题库管理</NavLink>}
          </nav>
          <div className="user-chip" title={`已登录：${user.username}`}>
            <span className="user-name">{user.username}</span>
            <button className="btn ghost small" type="button" onClick={askLogout}>
              退出
            </button>
          </div>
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
          <Route
            path="/admin"
            element={user.admin ? <AdminPage /> : <div className="empty">需要管理员权限。</div>}
          />

          <Route path="*" element={<div className="empty">页面不存在，<a href="/">返回试卷中心</a></div>} />
        </Routes>
      </main>
      {confirmLogout && (
        <ConfirmDialog
          title="退出登录"
          message={`确定要退出登录吗？当前账号（${user.username}）的作答记录与收藏均保留，重新登录即可继续。`}
          confirmText="退出登录"
          danger
          onConfirm={doLogout}
          onCancel={() => setConfirmLogout(false)}
        />
      )}
    </>
  );
}
