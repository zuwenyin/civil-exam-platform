import type {
  Attempt,
  GradeSubmission,
  LevelStatus,
  PaperDetail,
  PaperMeta,
  Question,
  Stats,
  WrongEntry,
  YearStat,
} from '@cep/shared';
import { extractJson, parseWrongAnalysis } from '@cep/shared';

const BASE = '/api';

/** 会话是否已建立（用于 401 时自动回登录页，避免死循环） */
let sessionActive = false;

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!res.ok) {
    // 会话中途失效（过期/被顶号）：回登录页重新认证
    if (
      res.status === 401 &&
      sessionActive &&
      !path.startsWith('/auth/') &&
      typeof window !== 'undefined'
    ) {
      sessionActive = false;
      window.location.reload();
    }
    const text = await res.text().catch(() => '');
    throw new Error(`请求失败 (${res.status}): ${text || res.statusText}`);
  }
  return res.json() as Promise<T>;
}

export interface CurrentUser {
  id: string;
  username: string;
  /** 是否为题库管理员（可在「题库管理」按年份启停题目） */
  admin: boolean;
}

/** 服务端认证端点统一返回 { user, admin }，这里合并成 CurrentUser */
function toCurrentUser(r: { user: { id: string; username: string }; admin?: boolean }): CurrentUser {
  return { ...r.user, admin: Boolean(r.admin) };
}

export const api = {
  // ---- 登录与会话 ----
  me: () =>
    request<{ user: CurrentUser; admin?: boolean }>('/auth/me').then((r) => {
      sessionActive = true;
      return toCurrentUser(r);
    }),

  register: (username: string, password: string) =>
    request<{ user: CurrentUser; admin?: boolean }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }).then(toCurrentUser),

  login: (username: string, password: string) =>
    request<{ user: CurrentUser; admin?: boolean }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }).then(toCurrentUser),

  logout: () =>
    request<{ ok: boolean }>('/auth/logout', { method: 'POST' }).then(() => {
      sessionActive = false;
    }),

  listPapers: (params: {
    province?: string;
    year?: number;
    keyword?: string;
    page?: number;
    pageSize?: number;
  } = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    }
    const q = qs.toString();
    return request<{ items: PaperMeta[]; total: number }>(`/papers${q ? `?${q}` : ''}`);
  },

  getPaper: (id: string) => request<PaperDetail>(`/papers/${encodeURIComponent(id)}`),

  listQuestions: (params: {
    province?: string;
    year?: number;
    module?: string;
    type?: string;
    keyword?: string;
    page?: number;
    pageSize?: number;
  }) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    }
    return request<{ items: Question[]; total: number }>(`/questions?${qs}`);
  },

  listModules: () =>
    request<{
      provinces: string[];
      modules: string[];
      types: string[];
    }>('/modules'),

  submitAttempt: (body: GradeSubmission) =>
    request<Attempt>('/attempts', { method: 'POST', body: JSON.stringify(body) }),

  listAttempts: () => request<{ attempts: Attempt[] }>('/attempts'),

  listWrongs: (page = 1, pageSize = 10) =>
    request<{ items: WrongEntry[]; total: number }>(`/wrongs?page=${page}&pageSize=${pageSize}`),

  /** AI 智能分析错题（流式：边生成边通过 onChunk 推送文本增量；force=true 强制重新调用大模型） */
  analyzeWrongs: (onChunk?: (text: string) => void, force?: boolean) =>
    fetch('/api/ai/wrong-analysis' + (force ? '?force=1' : ''), {
      method: 'POST',
      credentials: 'include',
      headers: force ? { 'X-Force-Regenerate': 'true' } : undefined,
    })
      .then(async (res) => {
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          throw new Error(`请求失败 (${res.status}): ${text || res.statusText}`);
        }
        if (!res.body) throw new Error('响应体为空');
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        const MARK_ERROR = '\n[ERROR]:';
        const MARK_DONE = '\n[DONE]';
        let fullText = '';
        /** 尾部不足一个标记长度的残余，避免把被切断的标记当成正文 */
        let tail = '';
        /** 收到错误标记后的完整错误文案（可能继续分片到达） */
        let errText = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = decoder.decode(value, { stream: true });
          if (errText) {
            errText += chunk;
            continue;
          }
          tail += chunk;
          const errIdx = tail.indexOf(MARK_ERROR);
          if (errIdx >= 0) {
            errText = tail.slice(errIdx + MARK_ERROR.length);
            tail = '';
            continue;
          }
          const doneIdx = tail.indexOf(MARK_DONE);
          if (doneIdx >= 0) {
            const rest = tail.slice(0, doneIdx);
            fullText += rest;
            if (rest) onChunk?.(rest);
            tail = '';
            break;
          }
          // 只推送安全前缀，末尾保留可能是半个标记的字符
          const safe = Math.max(0, tail.length - MARK_ERROR.length + 1);
          if (safe > 0) {
            fullText += tail.slice(0, safe);
            onChunk?.(tail.slice(0, safe));
            tail = tail.slice(safe);
          }
        }
        if (errText) throw new Error(errText.trim() || '分析失败');
        fullText += tail;
        return parseWrongAnalysis(extractJson(fullText));
      }),

  listFavorites: () => request<{ items: Question[] }>('/favorites'),

  addFavorite: (questionId: string) =>
    request<{ ok: boolean }>('/favorites', { method: 'POST', body: JSON.stringify({ questionId }) }),

  removeFavorite: (questionId: string) =>
    request<{ ok: boolean }>(`/favorites/${encodeURIComponent(questionId)}`, { method: 'DELETE' }),

  getStats: () => request<Stats>('/stats'),

  composePaper: (body: { seed?: string; modules?: string[]; count?: number }) =>
    request<PaperDetail>('/papers/random', { method: 'POST', body: JSON.stringify(body) }),

  /** 错题专项组卷（需登录：从本人错题抽题） */
  composeWrongPaper: (body: { seed?: string; count?: number }) =>
    request<PaperDetail>('/papers/random/wrong', { method: 'POST', body: JSON.stringify(body) }),

  getProgress: () => request<LevelStatus[]>('/progress'),

  /** 题库管理：按年份的题量与启用情况（需管理员） */
  listYearStats: () => request<{ items: YearStat[] }>('/admin/years'),

  setYearActive: (year: number, active: boolean) =>
    request<{ ok: boolean; year: number; active: boolean; changed: number }>('/admin/years/active', {
      method: 'POST',
      body: JSON.stringify({ year, active }),
    }),

  completeLevel: (body: { key: string; correct: number; total: number }) =>
    request<{ passed: boolean; unlocked: number; newRankLabel: string | null }>('/levels/complete', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};
