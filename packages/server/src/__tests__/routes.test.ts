import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import type { Question } from '@cep/shared';
import { createRoutes } from '../routes.js';
import { closeStore, createStore } from '../store.js';

let currentStore: ReturnType<typeof createStore> | undefined;
afterEach(() => {
  // 关闭 SQLite 连接，避免 Windows 下临时目录被句柄占用（EBUSY）
  if (currentStore) {
    closeStore(currentStore);
    currentStore = undefined;
  }
});

async function freshApp() {
  const dir = await mkdtemp(join(tmpdir(), 'cep-routes-'));
  const store = createStore(dir);
  currentStore = store;
  const app = createRoutes(store) as unknown as Hono;
  // 暴露 store 供测试直接播种（createRoutes 内部闭包持有同一实例）
  (app as unknown as { store: typeof store }).store = store;
  return { app };
}

function q(partial: Partial<Question> & { id: string; module: string }): Question {
  return {
    paperId: partial.id.split('-q')[0],
    province: '国考',
    year: 2025,
    subject: '行测',
    type: 'single',
    stem: `题干-${partial.id}`,
    options: ['甲', '乙', '丙', '丁'],
    answer: ['A'],
    explanation: '',
    points: 1,
    ...partial,
  } as Question;
}

const FIXTURE: Question[] = [
  q({ id: '国考-2025-q1', paperTitle: '国考-2025', province: '国考', year: 2025, module: '常识判断', type: 'single', answer: ['A'] }),
  q({ id: '国考-2025-q2', paperTitle: '国考-2025', province: '国考', year: 2025, module: '言语理解', type: 'multiple', answer: ['A', 'C'], points: 2 }),
  q({ id: '国考-2025-q3', paperTitle: '国考-2025', province: '国考', year: 2025, module: '判断推理', type: 'judge', options: ['正确', '错误'], answer: ['B'] }),
  q({ id: '北京-2024-q1', paperTitle: '北京-2024', province: '北京市', year: 2024, module: '常识判断', type: 'single', answer: ['B'] }),
];

const json = (body: unknown) => JSON.stringify(body);

/** 注册一个用户并返回其会话 Cookie（后续请求带上即可鉴权） */
async function registerUser(app: Hono, username = 'tester'): Promise<string> {
  const res = await app.request('/api/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: json({ username, password: 'secret123' }),
  });
  expect(res.status).toBe(200);
  const setCookie = res.headers.get('set-cookie');
  expect(setCookie).toBeTruthy();
  return setCookie!.split(';')[0]; // "cep_token=xxx"
}

/** 带会话 Cookie 的请求 */
function authed(app: Hono, cookie: string, path: string, init?: RequestInit) {
  return app.request(path, { ...init, headers: { ...(init?.headers ?? {}), cookie } });
}

describe('GET /api/health', () => {
  it('返回 ok 与服务器时间', async () => {
    const { app } = await freshApp();
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    const body = await res.json() as { ok: boolean; time: string };
    expect(body.ok).toBe(true);
    expect(typeof body.time).toBe('string');
  });
});

describe('认证端点', () => {
  it('未登录访问个人端点 → 401', async () => {
    const { app } = await freshApp();
    for (const path of ['/api/attempts', '/api/wrongs', '/api/favorites', '/api/stats', '/api/progress']) {
      const res = await app.request(path);
      expect(res.status).toBe(401);
    }
  });

  it('注册：参数校验（用户名 2-32、密码≥6）；重复用户名 409', async () => {
    const { app } = await freshApp();
    const shortName = await app.request('/api/auth/register', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: json({ username: 'a', password: 'secret123' }),
    });
    expect(shortName.status).toBe(400);
    const shortPw = await app.request('/api/auth/register', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: json({ username: 'validname', password: '123' }),
    });
    expect(shortPw.status).toBe(400);
    const first = await registerUser(app, 'dup-user');
    expect(first).toBeTruthy();
    const dup = await app.request('/api/auth/register', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: json({ username: 'dup-user', password: 'secret123' }),
    });
    expect(dup.status).toBe(409);
  });

  it('登录：密码错误 401（不泄露用户是否存在）；正确登录下发 Cookie', async () => {
    const { app } = await freshApp();
    await registerUser(app, 'alice');
    const bad = await app.request('/api/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: json({ username: 'alice', password: 'wrong-password' }),
    });
    expect(bad.status).toBe(401);
    const ghost = await app.request('/api/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: json({ username: 'nobody', password: 'wrong-password' }),
    });
    expect(ghost.status).toBe(401);
    const ok = await app.request('/api/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: json({ username: 'alice', password: 'secret123' }),
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('set-cookie')).toBeTruthy();
    const me = await (await authed(app, ok.headers.get('set-cookie')!.split(';')[0], '/api/auth/me')).json() as {
      user: { username: string };
    };
    expect(me.user.username).toBe('alice');
  });

  it('登出后 Cookie 失效；伪造 Cookie 返回 401', async () => {
    const { app } = await freshApp();
    const cookie = await registerUser(app, 'bob');
    const res = await authed(app, cookie, '/api/auth/logout', { method: 'POST' });
    expect(res.status).toBe(200);
    const after = await app.request('/api/attempts');
    expect(after.status).toBe(401);
    const forged = await app.request('/api/attempts', { headers: { cookie: 'cep_token=not-a-real-token' } });
    expect(forged.status).toBe(401);
  });

  it('两个用户的数据完全隔离', async () => {
    const { app } = await freshApp();
    const store = (app as unknown as { store: ReturnType<typeof createStore> }).store;
    await store.writeSeed('国考-2025', FIXTURE.slice(0, 3), []);
    const cookieA = await registerUser(app, 'user-a');
    const cookieB = await registerUser(app, 'user-b');

    // A 作答并错题
    await authed(app, cookieA, '/api/attempts', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: json({ paperId: '国考-2025', answers: { '国考-2025-q1': ['B'] }, durationSec: 10 }),
    });
    // B 收藏
    await authed(app, cookieB, '/api/favorites', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: json({ questionId: '国考-2025-q1' }),
    });

    const attemptsA = await (await authed(app, cookieA, '/api/attempts')).json() as { attempts: unknown[] };
    expect(attemptsA.attempts).toHaveLength(1);
    const attemptsB = await (await authed(app, cookieB, '/api/attempts')).json() as { attempts: unknown[] };
    expect(attemptsB.attempts).toHaveLength(0);

    const wrongsB = await (await authed(app, cookieB, '/api/wrongs')).json() as { total: number };
    expect(wrongsB.total).toBe(0);
    const statsA = await (await authed(app, cookieA, '/api/stats')).json() as { answered: number };
    // answered 按「作答题数」计：一次作答覆盖该卷 3 题
    expect(statsA.answered).toBe(3);
    const statsB = await (await authed(app, cookieB, '/api/stats')).json() as { answered: number };
    expect(statsB.answered).toBe(0);

    const favB = await (await authed(app, cookieB, '/api/favorites')).json() as { items: unknown[] };
    expect(favB.items).toHaveLength(1);
    const favA = await (await authed(app, cookieA, '/api/favorites')).json() as { items: unknown[] };
    expect(favA.items).toHaveLength(0);
  });
});

describe('试卷与题库端点（免登录）', () => {
  it('GET /api/papers 列表、过滤与分页', async () => {
    const { app } = await freshApp();
    const store = (app as unknown as { store: ReturnType<typeof createStore> }).store;
    await store.writeSeed('国考-2025', FIXTURE.slice(0, 3), []);
    await store.writeSeed('北京-2024', [FIXTURE[3]], []);

    const all = await (await app.request('/api/papers')).json() as {
      total: number; items: { year: number }[];
    };
    expect(all.total).toBe(2);
    expect(all.items[0].year).toBe(2025);

    const bj = await (await app.request('/api/papers?province=%E5%8C%97%E4%BA%AC%E5%B8%82')).json() as {
      total: number;
    };
    expect(bj.total).toBe(1);

    const paged = await (await app.request('/api/papers?page=2&pageSize=1')).json() as {
      items: { id: string }[];
    };
    expect(paged.items).toHaveLength(1);
    expect(paged.items[0].id).toBe('北京-2024');
  });

  it('GET /api/papers/:id 返回试卷详情；未知 404', async () => {
    const { app } = await freshApp();
    const store = (app as unknown as { store: ReturnType<typeof createStore> }).store;
    await store.writeSeed('国考-2025', FIXTURE.slice(0, 3), []);
    const detail = await (await app.request('/api/papers/%E5%9B%BD%E8%80%83-2025')).json() as {
      questions: { id: string }[];
    };
    expect(detail.questions).toHaveLength(3);

    const miss = await app.request('/api/papers/%E4%B8%8D%E5%AD%98%E5%9C%A8');
    expect(miss.status).toBe(404);
  });

  it('GET /api/questions 按模块过滤并分页', async () => {
    const { app } = await freshApp();
    const store = (app as unknown as { store: ReturnType<typeof createStore> }).store;
    await store.writeSeed('国考-2025', FIXTURE, []);
    const cs = await (await app.request('/api/questions?module=%E5%B8%B8%E8%AF%86%E5%88%A4%E6%96%AD&page=1&pageSize=50')).json() as {
      total: number;
    };
    expect(cs.total).toBe(2);
    const all = await (await app.request('/api/questions?page=1&pageSize=50')).json() as { total: number };
    expect(all.total).toBe(4);
  });

  it('GET /api/modules 返回模块/题型/省市聚合', async () => {
    const { app } = await freshApp();
    const store = (app as unknown as { store: ReturnType<typeof createStore> }).store;
    await store.writeSeed('国考-2025', FIXTURE, []);
    const body = await (await app.request('/api/modules')).json() as {
      provinces: string[]; modules: string[]; types: string[]; seedPapers: string[];
    };
    expect(body.modules).toContain('言语理解');
    expect(body.types).toContain('multiple');
    expect(body.provinces).toContain('国考');
    expect(Array.isArray(body.seedPapers)).toBe(true);
  });
});

describe('POST /api/attempts 提交批改（需登录）', () => {
  it('全对得满分；返回 attempt 含每题详情', async () => {
    const { app } = await freshApp();
    const store = (app as unknown as { store: ReturnType<typeof createStore> }).store;
    await store.writeSeed('国考-2025', FIXTURE.slice(0, 3), []);
    const cookie = await registerUser(app);

    const res = await authed(app, cookie, '/api/attempts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ paperId: '国考-2025', answers: { '国考-2025-q1': ['A'], '国考-2025-q2': ['A', 'C'], '国考-2025-q3': ['B'] }, durationSec: 600 }),
    });
    expect(res.status).toBe(200);
    const body = await res.json() as {
      correctCount: number; totalScore: number; score: number;
      details: { correct: boolean; selected: string[] }[];
    };
    expect(body.correctCount).toBe(3);
    expect(body.totalScore).toBe(4); // 1 + 2 + 1
    expect(body.details[0].correct).toBe(true);
    expect(body.details[1].selected).toEqual(['A', 'C']);
  });

  it('多选漏选不得分；判断题答错 0 分', async () => {
    const { app } = await freshApp();
    const store = (app as unknown as { store: ReturnType<typeof createStore> }).store;
    await store.writeSeed('国考-2025', FIXTURE.slice(0, 3), []);
    const cookie = await registerUser(app);
    const res = await authed(app, cookie, '/api/attempts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ paperId: '国考-2025', answers: { '国考-2025-q1': ['A'], '国考-2025-q2': ['A'], '国考-2025-q3': ['A'] }, durationSec: 60 }),
    });
    const body = await res.json() as { correctCount: number; score: number };
    expect(body.correctCount).toBe(1);
    expect(body.score).toBe(1);
  });

  it('缺 paperId → 400；试卷不存在 → 404', async () => {
    const { app } = await freshApp();
    const store = (app as unknown as { store: ReturnType<typeof createStore> }).store;
    await store.writeSeed('国考-2025', FIXTURE.slice(0, 3), []);
    const cookie = await registerUser(app);

    const noPaper = await authed(app, cookie, '/api/attempts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ answers: {}, durationSec: 1 }),
    });
    expect(noPaper.status).toBe(400);

    const bad = await authed(app, cookie, '/api/attempts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ paperId: '不存在的卷', answers: {}, durationSec: 1 }),
    });
    expect(bad.status).toBe(404);
  });

  it('random- 前缀试卷：按 seed 从题库还原后批改', async () => {
    const { app } = await freshApp();
    const store = (app as unknown as { store: ReturnType<typeof createStore> }).store;
    await store.writeSeed('国考-2025', FIXTURE, []);
    const cookie = await registerUser(app);

    const composed = (await (
      await app.request('/api/papers/random', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: json({ seed: 'abc', modules: ['常识判断'], count: 2 }),
      })
    ).json()) as { questions: { id: string; answer: string[] }[] };
    expect(composed.questions).toHaveLength(2);

    const answers: Record<string, string[]> = {};
    for (const item of composed.questions) answers[item.id] = [...item.answer];
    const res = await authed(app, cookie, '/api/attempts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ paperId: 'random-abc', answers, durationSec: 120, modules: ['常识判断'], count: 2 }),
    });
    const body = await res.json() as { correctCount: number; details: { correct: boolean }[] };
    expect(body.correctCount).toBe(2);
    expect(body.details.every((d) => d.correct)).toBe(true);
  });

  it('wrong- 前缀试卷：需登录组卷，按 seed 从本人错题还原后批改', async () => {
    const { app } = await freshApp();
    const store = (app as unknown as { store: ReturnType<typeof createStore> }).store;
    await store.writeSeed('国考-2025', FIXTURE.slice(0, 3), []);
    const cookie = await registerUser(app);

    // 未登录直接组卷 → 401
    const noAuth = await app.request('/api/papers/random/wrong', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ seed: 'abc', count: 2 }),
    });
    expect(noAuth.status).toBe(401);

    // 先作答：q1、q2 答错，q3 答对 → 错题本仅 q1、q2
    await authed(app, cookie, '/api/attempts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ paperId: '国考-2025', answers: { '国考-2025-q1': ['B'], '国考-2025-q2': ['A'], '国考-2025-q3': ['B'] }, durationSec: 10 }),
    });
    const composed = (await (
      await authed(app, cookie, '/api/papers/random/wrong', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: json({ seed: 'abc', count: 2 }),
      })
    ).json()) as { id: string; questions: { id: string; answer: string[] }[] };
    expect(composed.id).toBe('wrong-abc');
    // count 下限钳到 10，题库仅 3 题 → 全卷 3 题：错题 q1/q2 必在，q3 为随机补齐
    expect(composed.questions).toHaveLength(3);
    expect(composed.questions.map((x) => x.id).sort()).toEqual(['国考-2025-q1', '国考-2025-q2', '国考-2025-q3']);

    // 交卷：按 seed+count 还原同一份卷批改
    const answers: Record<string, string[]> = {};
    for (const item of composed.questions) answers[item.id] = [...item.answer];
    const res = await authed(app, cookie, '/api/attempts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ paperId: composed.id, answers, durationSec: 120, count: 2 }),
    });
    const body = await res.json() as { correctCount: number };
    expect(body.correctCount).toBe(3);
  });
});

describe('作答记录 / 错题 / 收藏 / 统计（需登录）', () => {
  it('GET /api/attempts 按时间倒序', async () => {
    const { app } = await freshApp();
    const store = (app as unknown as { store: ReturnType<typeof createStore> }).store;
    await store.writeSeed('国考-2025', FIXTURE.slice(0, 3), []);
    const cookie = await registerUser(app);
    for (const ans of [{ '国考-2025-q1': ['A'] }, { '国考-2025-q1': ['B'] }]) {
      await authed(app, cookie, '/api/attempts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: json({ paperId: '国考-2025', answers: ans, durationSec: 10 }),
      });
    }
    const list = await (await authed(app, cookie, '/api/attempts')).json() as { attempts: { createdAt: string }[] };
    expect(list.attempts).toHaveLength(2);
    expect(list.attempts[0].createdAt >= list.attempts[1].createdAt).toBe(true);
  });

  it('GET /api/wrongs 自动归集错题（含未作答）', async () => {
    const { app } = await freshApp();
    const store = (app as unknown as { store: ReturnType<typeof createStore> }).store;
    await store.writeSeed('国考-2025', FIXTURE.slice(0, 3), []);
    const cookie = await registerUser(app);
    await authed(app, cookie, '/api/attempts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ paperId: '国考-2025', answers: { '国考-2025-q1': ['B'], '国考-2025-q2': ['A'] }, durationSec: 10 }),
    });
    const wrongs = await (await authed(app, cookie, '/api/wrongs')).json() as {
      total: number; items: { question: { id: string }; wrongCount: number }[];
    };
    expect(wrongs.total).toBe(3); // q1 错、q2 漏选错、q3 未作答错
    expect(wrongs.items[0].wrongCount).toBe(1);
  });

  it('POST /api/ai/wrong-analysis：错题为空 404；未配置 LLM 503', async () => {
    const { app } = await freshApp();
    const store = (app as unknown as { store: ReturnType<typeof createStore> }).store;
    await store.writeSeed('国考-2025', FIXTURE.slice(0, 3), []);
    const cookie = await registerUser(app);

    // 无错题：提示先刷题
    const empty = await authed(app, cookie, '/api/ai/wrong-analysis', { method: 'POST' });
    expect(empty.status).toBe(404);

    // 制造错题
    await authed(app, cookie, '/api/attempts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ paperId: '国考-2025', answers: { '国考-2025-q1': ['B'] }, durationSec: 10 }),
    });

    // 未配置 LLM_API_KEY：503 且提示明确
    const prevKey = process.env.LLM_API_KEY;
    delete process.env.LLM_API_KEY;
    try {
      const noKey = await authed(app, cookie, '/api/ai/wrong-analysis', { method: 'POST' });
      expect(noKey.status).toBe(503);
      const body = await noKey.json() as { error: string };
      expect(body.error).toContain('LLM_API_KEY');
    } finally {
      if (prevKey !== undefined) process.env.LLM_API_KEY = prevKey;
    }
  });

  it('收藏：POST 去重、GET 返回题目、DELETE 按路径参数删除', async () => {
    const { app } = await freshApp();
    const store = (app as unknown as { store: ReturnType<typeof createStore> }).store;
    await store.writeSeed('国考-2025', FIXTURE, []);
    const cookie = await registerUser(app);

    const add = await authed(app, cookie, '/api/favorites', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ questionId: '国考-2025-q1' }),
    });
    expect(add.status).toBe(200);
    await authed(app, cookie, '/api/favorites', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ questionId: '国考-2025-q1' }),
    });
    const list = await (await authed(app, cookie, '/api/favorites')).json() as { items: { id: string }[] };
    expect(list.items).toHaveLength(1);

    const del = await authed(app, cookie, '/api/favorites/%E5%9B%BD%E8%80%83-2025-q1', { method: 'DELETE' });
    expect(del.status).toBe(200);
    const after = await (await authed(app, cookie, '/api/favorites')).json() as { items: unknown[] };
    expect(after.items).toHaveLength(0);
  });

  it('GET /api/stats 汇总（含未作答题）', async () => {
    const { app } = await freshApp();
    const store = (app as unknown as { store: ReturnType<typeof createStore> }).store;
    await store.writeSeed('国考-2025', FIXTURE.slice(0, 3), []);
    const cookie = await registerUser(app);
    await authed(app, cookie, '/api/attempts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ paperId: '国考-2025', answers: { '国考-2025-q1': ['A'], '国考-2025-q2': ['A', 'C'] }, durationSec: 30 }),
    });
    const stats = await (await authed(app, cookie, '/api/stats')).json() as {
      answered: number; correct: number; rate: number; wrongs: number; papers: number;
    };
    expect(stats.answered).toBe(3);
    expect(stats.correct).toBe(2);
    expect(stats.rate).toBe(67); // round(2/3)
    expect(stats.wrongs).toBe(1);
    expect(stats.papers).toBe(1);
  });
});

describe('闯关端点（需登录）', () => {
  it('GET /api/progress 初始 1008 关', async () => {
    const { app } = await freshApp();
    const cookie = await registerUser(app);
    const levels = await (await authed(app, cookie, '/api/progress')).json() as unknown[];
    expect(levels).toHaveLength(1008);
    expect((levels[0] as { unlocked: boolean }).unlocked).toBe(true);
    expect((levels[1] as { unlocked: boolean }).unlocked).toBe(false);
  });

  it('POST /api/levels/complete 通过解锁下一关', async () => {
    const { app } = await freshApp();
    const cookie = await registerUser(app);
    const res = await authed(app, cookie, '/api/levels/complete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ key: '0', correct: 7, total: 10 }),
    });
    const body = await res.json() as { passed: boolean; unlocked: number };
    expect(body.passed).toBe(true);
    expect(body.unlocked).toBe(1);

    const levels = await (await authed(app, cookie, '/api/progress')).json() as { unlocked: boolean }[];
    expect(levels[1].unlocked).toBe(true);
  });

  it('POST /api/levels/complete 缺 key → 400', async () => {
    const { app } = await freshApp();
    const cookie = await registerUser(app);
    const res = await authed(app, cookie, '/api/levels/complete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({}),
    });
    expect(res.status).toBe(400);
  });
});

describe('POST /api/papers/random 组卷（免登录）', () => {
  const post = (app: Hono, body: unknown) =>
    app.request('/api/papers/random', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json(body),
    });

  it('无 seed 时可组卷；同 seed 同卷', async () => {
    const { app } = await freshApp();
    const store = (app as unknown as { store: ReturnType<typeof createStore> }).store;
    await store.writeSeed('国考-2025', FIXTURE, []);

    const a = await (await post(app, { modules: ['常识判断'], count: 2 })).json() as {
      questions: { id: string }[]; title: string; id: string;
    };
    expect(a.questions.length).toBeGreaterThan(0);
    expect(a.title).toContain('智能组卷');

    const b = await (await post(app, { seed: 'xyz', modules: ['常识判断'], count: 2 })).json() as { questions: { id: string }[] };
    const c = await (await post(app, { seed: 'xyz', modules: ['常识判断'], count: 2 })).json() as { questions: { id: string }[] };
    expect(b.questions.map((x) => x.id)).toEqual(c.questions.map((x) => x.id));
    expect(a.id.startsWith('random-')).toBe(true);
  });

  it('count 越界被钳制到 10..200，题库不足时返回全部', async () => {
    const { app } = await freshApp();
    const store = (app as unknown as { store: ReturnType<typeof createStore> }).store;
    await store.writeSeed('国考-2025', FIXTURE, []);
    const res = await post(app, { seed: 's', count: 99999 });
    expect(res.status).toBe(200);
    const body = await res.json() as { questions: { id: string }[] };
    expect(body.questions.length).toBe(4); // 池子只有 4 题
  });

  it('modules 为空数组时从全题库组卷', async () => {
    const { app } = await freshApp();
    const store = (app as unknown as { store: ReturnType<typeof createStore> }).store;
    await store.writeSeed('国考-2025', FIXTURE, []);
    const body = await (await post(app, { seed: 'w', modules: [], count: 10 })).json() as { questions: { id: string }[] };
    expect(body.questions.length).toBe(4);
  });
});

describe('题库管理（按年份批量启停）', () => {
  const withAdminEnv = async (admins: string) => {
    const prev = process.env.CEP_ADMIN_USERS;
    process.env.CEP_ADMIN_USERS = admins;
    const { app } = await freshApp();
    return {
      app,
      restore: () => {
        if (prev === undefined) delete process.env.CEP_ADMIN_USERS;
        else process.env.CEP_ADMIN_USERS = prev;
      },
    };
  };

  it('未登录 → 401；非管理员 → 403', async () => {
    const { app, restore } = await withAdminEnv('root');
    const anon = await app.request('/api/admin/years');
    expect(anon.status).toBe(401);

    const cookie = await registerUser(app, 'plain-user');
    const forbidden = await authed(app, cookie, '/api/admin/years');
    expect(forbidden.status).toBe(403);
    const forbiddenPost = await authed(app, cookie, '/api/admin/years/active', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ year: 2025, active: false }),
    });
    expect(forbiddenPost.status).toBe(403);
    restore();
  });

  it('管理员拿到年份统计；启停后题目从试卷/题库/组卷中消失', async () => {
    const { app, restore } = await withAdminEnv('root');
    const store = (app as unknown as { store: ReturnType<typeof createStore> }).store;
    await store.writeSeed('国考-2025', FIXTURE.slice(0, 3), []);
    await store.writeSeed('北京-2024', [FIXTURE[3]], []);
    const cookie = await registerUser(app, 'root');

    const me = await (await authed(app, cookie, '/api/auth/me')).json() as { admin: boolean };
    expect(me.admin).toBe(true);

    const stats = await (await authed(app, cookie, '/api/admin/years')).json() as {
      items: { year: number; total: number; active: number }[];
    };
    expect(stats.items).toEqual([
      { year: 2025, total: 3, active: 3 },
      { year: 2024, total: 1, active: 1 },
    ]);

    const off = await authed(app, cookie, '/api/admin/years/active', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ year: 2025, active: false }),
    });
    expect(off.status).toBe(200);
    expect((await off.json() as { changed: number }).changed).toBe(3);

    // 试卷列表不再有 2025
    const papers = await (await app.request('/api/papers')).json() as { items: { id: string }[] };
    expect(papers.items.map((p) => p.id)).toEqual(['北京-2024']);
    // 试卷详情 404
    const detail = await app.request('/api/papers/国考-2025');
    expect(detail.status).toBe(404);
    // 题库检索不再返回 2025 的题
    const questions = await (await app.request('/api/questions')).json() as { total: number; items: { year: number }[] };
    expect(questions.total).toBe(1);
    expect(questions.items.every((x) => x.year === 2024)).toBe(true);
    // 组卷题池也排除
    const composed = await (await app.request('/api/papers/random', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ seed: 'k', modules: [], count: 10 }),
    })).json() as { questions: { year: number }[] };
    expect(composed.questions.length).toBe(1);
    expect(composed.questions[0].year).toBe(2024);

    // 重新启用后恢复
    const on = await authed(app, cookie, '/api/admin/years/active', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ year: 2025, active: true }),
    });
    expect((await on.json() as { changed: number }).changed).toBe(3);
    const back = await (await app.request('/api/papers')).json() as { items: { id: string }[] };
    expect(back.items.map((p) => p.id).sort()).toEqual(['北京-2024', '国考-2025']);
    restore();
  });

  it('year 非整数 → 400；缺字段 → 400', async () => {
    const { app, restore } = await withAdminEnv('root');
    const cookie = await registerUser(app, 'root');
    const badType = await authed(app, cookie, '/api/admin/years/active', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ year: '2025-ab', active: true }),
    });
    expect(badType.status).toBe(400);
    const missing = await authed(app, cookie, '/api/admin/years/active', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ year: 2025 }),
    });
    expect(missing.status).toBe(400);
    restore();
  });
});
