import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Attempt, Question } from '@cep/shared';
import { closeStore, createStore } from '../store.js';

let currentStore: ReturnType<typeof createStore> | undefined;
afterEach(() => {
  // 关闭 SQLite 连接，避免 Windows 下临时目录被句柄占用（EBUSY）
  if (currentStore) {
    closeStore(currentStore);
    currentStore = undefined;
  }
});

/** 每轮测试独立数据目录，互不污染（临时目录由系统 tmpdir 回收） */
async function freshStore(): Promise<ReturnType<typeof createStore>> {
  const dir = await mkdtemp(join(tmpdir(), 'cep-store-'));
  currentStore = createStore(dir);
  return currentStore;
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
  q({ id: '北京-2024-q1', paperTitle: '北京-2024', province: '北京市', year: 2024, module: '常识判断', type: 'judge', options: ['正确', '错误'], answer: ['A'], points: 0.5 }),
  q({ id: '北京-2024-q2', paperTitle: '北京-2024', province: '北京市', year: 2024, module: '数量关系', type: 'single', answer: ['B'] }),
  q({ id: '上海-2023-q1', paperTitle: '上海-2023', province: '上海市', year: 2023, module: '判断推理', type: 'single', answer: ['D'] }),
];

describe('试卷与题库查询', () => {
  it('writeSeed 覆盖式写入：同 paperId 第二次写入替换第一次', async () => {
    const store = await freshStore();
    await store.writeSeed('国考-2025', [FIXTURE[0]], []);
    await store.writeSeed('国考-2025', [q({ id: '国考-2025-q9', module: '常识判断' })], []);
    const { items } = await store.listPapers();
    expect(items).toHaveLength(1);
    expect(items[0].questionCount).toBe(1);
    const detail = await store.getPaper('国考-2025');
    expect(detail?.questions[0].id).toBe('国考-2025-q9');
  });

  it('listPapers 按年份降序、省份升序排列；过滤与分页', async () => {
    const store = await freshStore();
    await store.writeSeed('国考-2025', FIXTURE.slice(0, 2), []);
    await store.writeSeed('北京-2024', FIXTURE.slice(2, 4), []);
    await store.writeSeed('上海-2023', [FIXTURE[4]], []);

    const all = await store.listPapers();
    expect(all.total).toBe(3);
    expect(all.items.map((p) => p.year)).toEqual([2025, 2024, 2023]);

    const bj = await store.listPapers({ province: '北京市' });
    expect(bj.total).toBe(1);
    expect(bj.items[0].id).toBe('北京-2024');

    const kw = await store.listPapers({ keyword: '国考' });
    expect(kw.total).toBe(1);

    const paged = await store.listPapers({ page: 2, pageSize: 2 });
    expect(paged.items).toHaveLength(1);
    expect(paged.items[0].year).toBe(2023);
  });

  it('getPaper 附带该卷的材料；未知试卷返回 null', async () => {
    const store = await freshStore();
    const withMaterial = q({ id: '国考-2025-q1', module: '常识判断', materialId: 'm1' });
    await store.writeSeed('国考-2025', [withMaterial], [{ id: 'm1', title: '材料一', text: '...' }]);
    const paper = await store.getPaper('国考-2025');
    expect(paper?.materials).toHaveLength(1);
    expect(paper?.materials[0].id).toBe('m1');
    expect(paper?.questionCount).toBe(1);
    expect(await store.getPaper('不存在')).toBeNull();
  });

  it('listQuestions 按模块/题型/关键词过滤并分页', async () => {
    const store = await freshStore();
    await store.writeSeed('国考-2025', FIXTURE, []);
    const all = await store.listQuestions({ page: 1, pageSize: 50 });
    expect(all.total).toBe(5);
    const cs = await store.listQuestions({ module: '常识判断', page: 1, pageSize: 50 });
    expect(cs.total).toBe(2);
    const multi = await store.listQuestions({ type: 'multiple', page: 1, pageSize: 50 });
    expect(multi.total).toBe(1);
    const kw = await store.listQuestions({ keyword: '北京', page: 1, pageSize: 50 });
    expect(kw.total).toBe(2);
    const paged = await store.listQuestions({ page: 2, pageSize: 2 });
    expect(paged.items).toHaveLength(2);
  });
});

describe('收藏夹', () => {
  it('重复收藏去重；按收藏时间倒序；删除后为空', async () => {
    const store = await freshStore();
    await store.addFavorite('q-a');
    await store.addFavorite('q-b');
    await store.addFavorite('q-a'); // 重复
    let favs = await store.listFavorites();
    expect(favs.questionIds).toEqual(['q-b', 'q-a']);
    await store.removeFavorite('q-a');
    favs = await store.listFavorites();
    expect(favs.questionIds).toEqual(['q-b']);
    await store.removeFavorite('q-b');
    expect((await store.listFavorites()).questionIds).toEqual([]);
  });
});

describe('错题本（自动归集）', () => {
  function attempt(id: string, details: Attempt['details']): Attempt {
    return {
      id,
      paperId: '国考-2025',
      paperTitle: '国考-2025',
      answers: {},
      score: 0,
      totalScore: 1,
      correctCount: 0,
      totalCount: details.length,
      durationSec: 60,
      createdAt: `2026-01-01T00:00:${id.slice(-1) === '2' ? '30' : '00'}.000Z`,
      details,
    };
  }

  it('同一题错两次 → wrongCount=2，只保留最近一次；答对的不进错题本', async () => {
    const store = await freshStore();
    await store.saveAttempt(attempt('a1', [
      { questionId: 'q1', selected: ['B'], correct: false, answer: ['A'], stem: 's1', options: [], explanation: '', module: '常识判断' },
    ]));
    await store.saveAttempt(attempt('a2', [
      { questionId: 'q1', selected: ['C'], correct: false, answer: ['A'], stem: 's1', options: [], explanation: '', module: '常识判断' },
      { questionId: 'q2', selected: ['A'], correct: true, answer: ['A'], stem: 's2', options: [], explanation: '', module: '言语理解' },
    ]));
    const { items, total } = await store.listWrongs(1, 50);
    expect(total).toBe(1);
    expect(items[0].wrongCount).toBe(2);
    expect(items[0].question.id).toBe('q1');
    expect(items[0].paperTitle).toBe('国考-2025');
  });

  it('分页：第一页与第二页拼接等于全量', async () => {
    const store = await freshStore();
    const details = Array.from({ length: 5 }, (_, i) => ({
      questionId: `q${i}`,
      selected: ['B'],
      correct: false,
      answer: ['A'],
      stem: `s${i}`,
      options: [],
      explanation: '',
      module: '常识判断',
    }));
    await store.saveAttempt(attempt('a1', details));
    const p1 = await store.listWrongs(1, 3);
    const p2 = await store.listWrongs(2, 3);
    expect(p1.total).toBe(5);
    expect(p1.items).toHaveLength(3);
    expect(p2.items).toHaveLength(2);
    expect([...p1.items, ...p2.items].map((w) => w.question.id)).toEqual(['q0', 'q1', 'q2', 'q3', 'q4'].reverse());
  });
});

describe('模块统计', () => {
  it('汇总作答数/正确数/正确率/试卷数/错题数，模块按正确率升序', async () => {
    const store = await freshStore();
    await store.saveAttempt({
      id: 'a1', paperId: '国考-2025', paperTitle: '国考-2025', answers: {},
      score: 1, totalScore: 3, correctCount: 1, totalCount: 2, durationSec: 60,
      createdAt: '2026-01-01T00:00:00.000Z',
      details: [
        { questionId: 'q1', selected: ['A'], correct: true, answer: ['A'], stem: '', options: [], explanation: '', module: '常识判断' },
        { questionId: 'q2', selected: ['A'], correct: false, answer: ['B'], stem: '', options: [], explanation: '', module: '言语理解' },
      ],
    });
    const stats = await store.getStats();
    expect(stats.answered).toBe(2);
    expect(stats.correct).toBe(1);
    expect(stats.rate).toBe(50);
    expect(stats.papers).toBe(1);
    expect(stats.wrongs).toBe(1);
    expect(stats.modules[0]).toEqual({ module: '言语理解', answered: 1, correct: 0, rate: 0 });
    expect(stats.modules[1].module).toBe('常识判断');
  });
});

describe('智能组卷（确定性随机）', () => {
  it('同 seed 同卷：两次组卷题目完全一致', async () => {
    const store = await freshStore();
    await store.writeSeed('国考-2025', FIXTURE, []);
    const a = await store.composeRandomPaper('seed-abc', ['常识判断'], 2);
    const b = await store.composeRandomPaper('seed-abc', ['常识判断'], 2);
    expect(a).not.toBeNull();
    expect(a?.questions.map((x) => x.id)).toEqual(b?.questions.map((x) => x.id));
    expect(a?.id).toBe('random-seed-abc');
  });

  it('不同 seed 不同卷；modules 限定题库范围；count 不超过池子', async () => {
    const store = await freshStore();
    await store.writeSeed('国考-2025', FIXTURE, []);
    // 全模块池 4 题，seed 's1'/'s2' 的洗牌序列已验证不同（mulberry32 确定性）
    const a = await store.composeRandomPaper('s1', [], 4);
    const b = await store.composeRandomPaper('s2', [], 4);
    expect(a?.questions.map((x) => x.id)).not.toEqual(b?.questions.map((x) => x.id));
    expect(a?.questions).toHaveLength(4);

    const cs = await store.composeRandomPaper('s1', ['常识判断'], 1);
    expect(cs?.questions.every((x) => x.module === '常识判断')).toBe(true);
    expect(cs?.questions.length).toBe(1); // count=1，池子 2 题取 1
    const none = await store.composeRandomPaper('s1', ['不存在的模块'], 5);
    expect(none).toBeNull();
  });
});

describe('闯关进度', () => {
  it('初始状态：仅第 1 关解锁，共 1008 关', async () => {
    const store = await freshStore();
    const levels = await store.getLevelProgress();
    expect(levels).toHaveLength(1008);
    expect(levels[0].unlocked).toBe(true);
    expect(levels[1].unlocked).toBe(false);
    expect(levels[0].title).toBe('见习职员 · 第 1 关');
    expect(levels[111].title).toBe('见习职员 · 第 112 关');
    expect(levels[112].rankLabel).toBe('科员');
  });

  it('通过当前关解锁下一关；未通过不解锁', async () => {
    const store = await freshStore();
    const first = await store.completeLevel('0', 7, 10);
    expect(first.passed).toBe(true);
    expect(first.unlocked).toBe(1);
    const levels = await store.getLevelProgress();
    expect(levels[1].unlocked).toBe(true);
    expect(levels[2].unlocked).toBe(false);

    const fail = await store.completeLevel('1', 5, 10);
    expect(fail.passed).toBe(false);
    expect(fail.unlocked).toBe(1); // 未解锁第 2 关
  });

  it('bestCorrect 取历史最高；重复通过不降级', async () => {
    const store = await freshStore();
    await store.completeLevel('0', 6, 10);
    await store.completeLevel('0', 9, 10);
    const levels = await store.getLevelProgress();
    expect(levels[0].bestCorrect).toBe(9);
    expect(levels[0].passed).toBe(true);
  });

  it('打通见习职员最后一关（第 112 关）→ 晋升「科员」', async () => {
    const store = await freshStore();
    // 先把进度推进到第 112 关
    for (let i = 0; i < 111; i++) {
      const r = await store.completeLevel(String(i), 10, 10);
      expect(r.unlocked).toBe(i + 1);
    }
    const last = await store.completeLevel('111', 12, 15);
    expect(last.passed).toBe(true);
    expect(last.newRankLabel).toBe('科员');
    expect(last.unlocked).toBe(112);
    const levels = await store.getLevelProgress();
    expect(levels[112].unlocked).toBe(true);
    expect(levels[112].rankLabel).toBe('科员');
  });

  it('非法关卡 key：passed=false，不动进度', async () => {
    const store = await freshStore();
    const r = await store.completeLevel('99999', 10, 10);
    expect(r.passed).toBe(false);
    expect(r.unlocked).toBe(0);
  });
});

describe('writeSeedMerge 追加模式', () => {
  it('追加保留该卷已有题目', async () => {
    const store = await freshStore();
    await store.writeSeed('国考-2025', [FIXTURE[0]], []);
    await store.writeSeedMerge('国考-2025', [FIXTURE[1]], []);
    const detail = await store.getPaper('国考-2025');
    expect(detail?.questions.map((x) => x.id)).toEqual(['国考-2025-q1', '国考-2025-q2']);
    const all = await store.listQuestions({ page: 1, pageSize: 50 });
    expect(all.total).toBe(2);
  });
});

describe('数据目录初始化', () => {
  it('空目录可创建 store 并正常读写', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cep-fresh-'));
    try {
      const store = createStore(dir);
      await store.writeSeed('国考-2025', [FIXTURE[0]], []);
      expect((await store.listPapers()).total).toBe(1);
      closeStore(store);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
