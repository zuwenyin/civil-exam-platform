import { useState } from 'react';
import { api, type CurrentUser } from '../api.js';

interface Props {
  onSuccess: (user: CurrentUser) => void;
}

/**
 * 登录/注册页：两种模式切换；成功后由 App 接管渲染主界面。
 * 会话 token 由服务端写入 HttpOnly Cookie，浏览器 JS 不可读（防 XSS 窃取）。
 */
export default function LoginPage({ onSuccess }: Props) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const data =
        mode === 'login'
          ? await api.login(username.trim(), password)
          : await api.register(username.trim(), password);
      onSuccess(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败，请重试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <form className="card login-card" onSubmit={submit}>
        <h2>题 真题通</h2>
        <p className="login-sub">
          {mode === 'login' ? '登录后同步你的作答记录、错题本与收藏夹' : '注册账号，开始你的备考记录'}
        </p>

        <label className="field">
          <span>用户名</span>
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            placeholder="2-32 个字符"
            required
          />
        </label>
        <label className="field">
          <span>密码</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            placeholder="至少 6 位"
            required
          />
        </label>

        {error && <div className="login-error">{error}</div>}

        <button className="btn block lg" type="submit" disabled={busy}>
          {busy ? '请稍候…' : mode === 'login' ? '登录' : '注册并登录'}
        </button>

        <button
          className="btn ghost block"
          type="button"
          onClick={() => {
            setMode(mode === 'login' ? 'register' : 'login');
            setError(null);
          }}
        >
          {mode === 'login' ? '没有账号？去注册' : '已有账号？去登录'}
        </button>
      </form>
    </div>
  );
}
