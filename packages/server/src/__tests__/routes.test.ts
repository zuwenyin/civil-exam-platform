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
  const app = createRoutes(store);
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

describe('试卷与题库端点', () => {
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

describe('POST /api/attempts 提交批改', () => {
  it('全对得满分；返回 attempt 含每题详情', async () => {
    const { app } = await freshApp();
    const store = (app as unknown as { store: ReturnType<typeof createStore> }).store;
    await store.writeSeed('国考-2025', FIXTURE.slice(0, 3), []);

    const res = await app.request('/api/attempts', {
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
    const res = await app.request('/api/attempts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ paperId: '国考-2025', answers: { '国考-2025-q1': ['A'], '国考-2025-q2': ['A'], '国考-2025-q3': ['A'] }, durationSec: 60 }),
    });
    const body = await res.json() as { correctCount: number; score: number };
    expect(body.correctCount).toBe(1);
    expect(body.score).toBe(1);
  });

  it('未作答题计为错误；缺 paperId → 400；试卷不存在 → 404', async () => {
    const { app } = await freshApp();
    const store = (app as unknown as { store: ReturnType<typeof createStore> }).store;
    await store.writeSeed('国考-2025', FIXTURE.slice(0, 3), []);

    const noPaper = await app.request('/api/attempts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ answers: {}, durationSec: 1 }),
    });
    expect(noPaper.status).toBe(400);

    const bad = await app.request('/api/attempts', {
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
    const res = await app.request('/api/attempts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ paperId: 'random-abc', answers, durationSec: 120, modules: ['常识判断'], count: 2 }),
    });
    const body = await res.json() as { correctCount: number; details: { correct: boolean }[] };
    expect(body.correctCount).toBe(2);
    expect(body.details.every((d) => d.correct)).toBe(true);
  });
});

describe('作答记录 / 错题 / 收藏 / 统计', () => {
  it('GET /api/attempts 按时间倒序', async () => {
    const { app } = await freshApp();
    const store = (app as unknown as { store: ReturnType<typeof createStore> }).store;
    await store.writeSeed('国考-2025', FIXTURE.slice(0, 3), []);
    await app.request('/api/attempts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ paperId: '国考-2025', answers: { '国考-2025-q1': ['A'] }, durationSec: 10 }),
    });
    await app.request('/api/attempts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ paperId: '国考-2025', answers: { '国考-2025-q1': ['B'] }, durationSec: 20 }),
    });
    const list = await (await app.request('/api/attempts')).json() as { attempts: { createdAt: string }[] };
    expect(list.attempts).toHaveLength(2);
    expect(list.attempts[0].createdAt >= list.attempts[1].createdAt).toBe(true);
  });

  it('GET /api/wrongs 自动归集错题（含未作答）', async () => {
    const { app } = await freshApp();
    const store = (app as unknown as { store: ReturnType<typeof createStore> }).store;
    await store.writeSeed('国考-2025', FIXTURE.slice(0, 3), []);
    await app.request('/api/attempts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ paperId: '国考-2025', answers: { '国考-2025-q1': ['B'], '国考-2025-q2': ['A'] }, durationSec: 10 }),
    });
    const wrongs = await (await app.request('/api/wrongs')).json() as {
      total: number; items: { question: { id: string }; wrongCount: number }[];
    };
    expect(wrongs.total).toBe(3); // q1 错、q2 漏选错、q3 未作答错
    expect(wrongs.items[0].wrongCount).toBe(1);
  });

  it('收藏：POST 去重、GET 返回题目、DELETE 按路径参数删除', async () => {
    const { app } = await freshApp();
    const store = (app as unknown as { store: ReturnType<typeof createStore> }).store;
    await store.writeSeed('国考-2025', FIXTURE, []);

    const add = await app.request('/api/favorites', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ questionId: '国考-2025-q1' }),
    });
    expect(add.status).toBe(200);
    await app.request('/api/favorites', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ questionId: '国考-2025-q1' }),
    });
    const list = await (await app.request('/api/favorites')).json() as { items: { id: string }[] };
    expect(list.items).toHaveLength(1);

    const del = await app.request('/api/favorites/%E5%9B%BD%E8%80%83-2025-q1', { method: 'DELETE' });
    expect(del.status).toBe(200);
    const after = await (await app.request('/api/favorites')).json() as { items: unknown[] };
    expect(after.items).toHaveLength(0);
  });

  it('GET /api/stats 汇总（含未作答题）', async () => {
    const { app } = await freshApp();
    const store = (app as unknown as { store: ReturnType<typeof createStore> }).store;
    await store.writeSeed('国考-2025', FIXTURE.slice(0, 3), []);
    await app.request('/api/attempts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ paperId: '国考-2025', answers: { '国考-2025-q1': ['A'], '国考-2025-q2': ['A', 'C'] }, durationSec: 30 }),
    });
    const stats = await (await app.request('/api/stats')).json() as {
      answered: number; correct: number; rate: number; wrongs: number; papers: number;
    };
    expect(stats.answered).toBe(3);
    expect(stats.correct).toBe(2);
    expect(stats.rate).toBe(67); // round(2/3)
    expect(stats.wrongs).toBe(1);
    expect(stats.papers).toBe(1);
  });
});

describe('闯关端点', () => {
  it('GET /api/progress 初始 1008 关', async () => {
    const { app } = await freshApp();
    const levels = await (await app.request('/api/progress')).json() as unknown[];
    expect(levels).toHaveLength(1008);
    expect((levels[0] as { unlocked: boolean }).unlocked).toBe(true);
    expect((levels[1] as { unlocked: boolean }).unlocked).toBe(false);
  });

  it('POST /api/levels/complete 通过解锁下一关', async () => {
    const { app } = await freshApp();
    const res = await app.request('/api/levels/complete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({ key: '0', correct: 7, total: 10 }),
    });
    const body = await res.json() as { passed: boolean; unlocked: number };
    expect(body.passed).toBe(true);
    expect(body.unlocked).toBe(1);

    const levels = await (await app.request('/api/progress')).json() as { unlocked: boolean }[];
    expect(levels[1].unlocked).toBe(true);
  });

  it('POST /api/levels/complete 缺 key → 400', async () => {
    const { app } = await freshApp();
    const res = await app.request('/api/levels/complete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json({}),
    });
    expect(res.status).toBe(400);
  });
});

describe('POST /api/papers/random 组卷', () => {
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
