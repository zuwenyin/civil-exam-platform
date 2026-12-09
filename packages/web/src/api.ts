import type {
  Attempt,
  GradeSubmission,
  LevelStatus,
  PaperDetail,
  PaperMeta,
  Question,
  Stats,
  WrongAnalysis,
  WrongEntry,
} from '@cep/shared';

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
}

export const api = {
  // ---- 登录与会话 ----
  me: () =>
    request<{ user: CurrentUser }>('/auth/me').then((r) => {
      sessionActive = true;
      return r.user;
    }),

  register: (username: string, password: string) =>
    request<{ user: CurrentUser }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),

  login: (username: string, password: string) =>
    request<{ user: CurrentUser }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),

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

  /** AI 智能分析错题（不足点 + 学习方向 + 专项训练计划） */
  analyzeWrongs: () =>
    request<WrongAnalysis>('/ai/wrong-analysis', { method: 'POST' }),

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

  completeLevel: (body: { key: string; correct: number; total: number }) =>
    request<{ passed: boolean; unlocked: number; newRankLabel: string | null }>('/levels/complete', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};
