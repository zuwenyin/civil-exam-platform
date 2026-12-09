import type {
  Attempt,
  GradeSubmission,
  LevelStatus,
  PaperDetail,
  PaperMeta,
  Question,
  Stats,
  WrongEntry,
} from '@cep/shared';

const BASE = '/api';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`请求失败 (${res.status}): ${text || res.statusText}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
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

  listFavorites: () => request<{ items: Question[] }>('/favorites'),

  addFavorite: (questionId: string) =>
    request<{ ok: boolean }>('/favorites', { method: 'POST', body: JSON.stringify({ questionId }) }),

  removeFavorite: (questionId: string) =>
    request<{ ok: boolean }>(`/favorites/${encodeURIComponent(questionId)}`, { method: 'DELETE' }),

  getStats: () => request<Stats>('/stats'),

  composePaper: (body: { seed?: string; modules?: string[]; count?: number }) =>
    request<PaperDetail>('/papers/random', { method: 'POST', body: JSON.stringify(body) }),

  getProgress: () => request<LevelStatus[]>('/progress'),

  completeLevel: (body: { key: string; correct: number; total: number }) =>
    request<{ passed: boolean; unlocked: number; newRankLabel: string | null }>('/levels/complete', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};
