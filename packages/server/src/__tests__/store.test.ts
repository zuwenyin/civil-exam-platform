import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Attempt, Question } from '@cep/shared';
import { grade } from '../grading.js';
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

describe('用户与会话', () => {
  it('注册：用户可查询；用户名重复被拒绝', async () => {
    const store = await freshStore();
    const u1 = (await store.createUser('alice', 'pw-hash-1', 'salt-1'))!;
    expect(u1.username).toBe('alice');
    const again = await store.createUser('alice', 'pw-hash-2', 'salt-2');
    expect(again).toBeNull();
    expect((await store.getUserByUsername('alice'))?.id).toBe(u1.id);
    expect(await store.getUserById('nope')).toBeNull();
  });

  it('会话：创建后可查、删除后失效、过期会话惰性删除', async () => {
    const store = await freshStore();
    const u = (await store.createUser('bob', 'pw', 'salt'))!;
    const s1 = await store.createSession(u.id);
    expect(s1.token).toBeTruthy();
    expect((await store.getSession(s1.token))?.userId).toBe(u.id);
    await store.deleteSession(s1.token);
    expect(await store.getSession(s1.token)).toBeNull();

    // 过期会话：手动把 expires_at 改到过去
    const s2 = await store.createSession(u.id);
    await store.db
      .prepare('UPDATE sessions SET expires_at = datetime(\'now\', \'-1 hour\') WHERE token = ?')
      .run(s2.token);
    expect(await store.getSession(s2.token)).toBeNull();
  });
});

describe('收藏夹（按用户隔离）', () => {
  it('不同用户收藏互不可见；同一用户去重且按时间倒序', async () => {
    const store = await freshStore();
    await store.addFavorite('q-a', 'u1');
    await store.addFavorite('q-b', 'u1');
    await store.addFavorite('q-a', 'u1'); // 重复
    await store.addFavorite('q-c', 'u2');

    const fav1 = await store.listFavorites('u1');
    expect(fav1.questionIds).toEqual(['q-b', 'q-a']);
    const fav2 = await store.listFavorites('u2');
    expect(fav2.questionIds).toEqual(['q-c']);
    expect((await store.listFavorites('u3')).questionIds).toEqual([]);

    // u2 删除不影响 u1
    await store.removeFavorite('q-c', 'u2');
    expect((await store.listFavorites('u2')).questionIds).toEqual([]);
    expect((await store.listFavorites('u1')).questionIds).toEqual(['q-b', 'q-a']);
  });
});

describe('错题本（自动归集，按用户隔离）', () => {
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
    ]), 'u1');
    await store.saveAttempt(attempt('a2', [
      { questionId: 'q1', selected: ['C'], correct: false, answer: ['A'], stem: 's1', options: [], explanation: '', module: '常识判断' },
      { questionId: 'q2', selected: ['A'], correct: true, answer: ['A'], stem: 's2', options: [], explanation: '', module: '言语理解' },
    ]), 'u1');
    const { items, total } = await store.listWrongs('u1', 1, 50);
    expect(total).toBe(1);
    expect(items[0].wrongCount).toBe(2);
    expect(items[0].question.id).toBe('q1');
    expect(items[0].paperTitle).toBe('国考-2025');
    // u2 看不到 u1 的错题
    expect((await store.listWrongs('u2', 1, 50)).total).toBe(0);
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
    await store.saveAttempt(attempt('a1', details), 'u1');
    const p1 = await store.listWrongs('u1', 1, 3);
    const p2 = await store.listWrongs('u1', 2, 3);
    expect(p1.total).toBe(5);
    expect(p1.items).toHaveLength(3);
    expect(p2.items).toHaveLength(2);
    expect([...p1.items, ...p2.items].map((w) => w.question.id)).toEqual(['q0', 'q1', 'q2', 'q3', 'q4'].reverse());
  });
});

describe('模块统计（按用户隔离）', () => {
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
    }, 'u1');
    const stats = await store.getStats('u1');
    expect(stats.answered).toBe(2);
    expect(stats.correct).toBe(1);
    expect(stats.rate).toBe(50);
    expect(stats.papers).toBe(1);
    expect(stats.wrongs).toBe(1);
    expect(stats.modules[0]).toEqual({ module: '言语理解', answered: 1, correct: 0, rate: 0 });
    expect(stats.modules[1].module).toBe('常识判断');
    // u2 统计为空
    expect((await store.getStats('u2')).answered).toBe(0);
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

  it('资料分析：无材料的裸题不进卷（否则卷面材料时有时无）', async () => {
    const store = await freshStore();
    const M = { id: 'm-da', title: '材料一', text: '2020年某市GDP为100亿元，同比增长5%。' };
    await store.writeSeed(
      '山东-2020',
      [
        q({ id: '山东-2020-q1', module: '资料分析', materialId: 'm-da' }),
        q({ id: '山东-2020-q2', module: '资料分析', materialId: 'm-da' }),
        q({ id: '山东-2020-q3', module: '资料分析' }), // 裸题：无 materialId
      ],
      [M],
    );
    const paper = await store.composeRandomPaper('da-seed', ['资料分析'], 10);
    expect(paper).not.toBeNull();
    expect(paper?.questions.map((x) => x.id).sort()).toEqual(['山东-2020-q1', '山东-2020-q2']);
    expect(paper?.materials.map((m) => m.id)).toEqual(['m-da']);
  });

  it('资料分析：同一材料的题整组出现，材料不与其他材料错配', async () => {
    const store = await freshStore();
    const mA = { id: 'm-a', title: '材料A', text: 'A 的统计数据' };
    const mB = { id: 'm-b', title: '材料B', text: 'B 的统计数据' };
    const mk = (i: number, mat: string, stem: string) =>
      q({ id: `卷-2020-q${i}`, module: '资料分析', materialId: mat, stem });
    await store.writeSeed(
      '卷-2020',
      [
        // 材料 A 三题、材料 B 两题；题干互不相同（同材料同题干会被去重成同一题）
        mk(1, 'm-a', 'A 问一：2019 年总产值约为？'),
        mk(2, 'm-a', 'A 问二：同比增长率约为？'),
        mk(3, 'm-a', 'A 问三：下列判断正确的是：'),
        mk(4, 'm-b', 'B 问一：2019 年出口额约为？'),
        mk(5, 'm-b', 'B 问二：下列判断正确的是：'),
      ],
      [mA, mB],
    );
    // count=4 装不下 A+B（5 题），必须整组进整组出，不能截半组
    for (const count of [3, 4, 5]) {
      const paper = await store.composeRandomPaper(`g${count}`, ['资料分析'], count);
      expect(paper).not.toBeNull();
      const byMat = new Map<string, number>();
      for (const x of paper!.questions) byMat.set(x.materialId!, (byMat.get(x.materialId!) ?? 0) + 1);
      // 每组要么整组进（A=3、B=2），要么完全不进
      for (const [mat, n] of byMat) {
        expect(n).toBe(mat === 'm-a' ? 3 : 2);
      }
      // 回带的材料与卷内题目一一对应，没有多余材料
      expect(paper!.materials.map((m) => m.id).sort()).toEqual([...byMat.keys()].sort());
    }
  });

  it('模板化题干不误删：不同材料的同名题干可共存', async () => {
    const store = await freshStore();
    await store.writeSeed(
      '卷-2020',
      [
        q({ id: '卷-2020-q1', module: '资料分析', materialId: 'm-a', stem: '下列说法正确的是：' }),
        q({ id: '卷-2020-q2', module: '资料分析', materialId: 'm-b', stem: '下列说法正确的是：' }),
      ],
      [
        { id: 'm-a', title: '材料A', text: 'A' },
        { id: 'm-b', title: '材料B', text: 'B' },
      ],
    );
    const paper = await store.composeRandomPaper('dup', ['资料分析'], 10);
    expect(paper?.questions.map((x) => x.id).sort()).toEqual(['卷-2020-q1', '卷-2020-q2']);
  });

  it('其他模块的无材料题照常进卷', async () => {
    const store = await freshStore();
    await store.writeSeed('国考-2025', FIXTURE, []);
    const paper = await store.composeRandomPaper('keep', ['常识判断'], 10);
    expect(paper?.questions.every((x) => x.module === '常识判断')).toBe(true);
    expect(paper?.questions.length).toBeGreaterThan(0);
  });
});

describe('错题专项组卷（错题底 + 随机补齐）', () => {
  /** u1 答错 q1（常识判断）、q2（言语理解），答对 q3 */
  async function seedWrongs(store: ReturnType<typeof createStore>) {
    await store.saveAttempt(
      {
        id: 'a1',
        paperId: '国考-2025',
        paperTitle: '国考-2025',
        answers: {},
        score: 1,
        totalScore: 3,
        correctCount: 1,
        totalCount: 3,
        durationSec: 60,
        createdAt: '2026-01-01T00:00:00.000Z',
        details: [
          { questionId: '国考-2025-q1', selected: ['B'], correct: false, answer: ['A'], stem: '', options: [], explanation: '', module: '常识判断' },
          { questionId: '国考-2025-q2', selected: ['A'], correct: false, answer: ['A', 'C'], stem: '', options: [], explanation: '', module: '言语理解' },
          { questionId: '国考-2025-q3', selected: ['A'], correct: true, answer: ['A'], stem: '', options: [], explanation: '', module: '常识判断' },
        ],
      },
      'u1',
    );
  }

  it('抽到的题优先来自本人错题；同 seed 同卷', async () => {
    const store = await freshStore();
    await store.writeSeed('国考-2025', FIXTURE, []);
    await seedWrongs(store);

    const a = await store.composeWrongPaper('w-seed', 'u1', 2);
    expect(a).not.toBeNull();
    expect(a?.id).toBe('wrong-w-seed');
    expect(a?.title).toContain('错题专项训练');
    const ids = new Set(a?.questions.map((x) => x.id));
    expect(ids.has('国考-2025-q1')).toBe(true);
    expect(ids.has('国考-2025-q2')).toBe(true);

    const b = await store.composeWrongPaper('w-seed', 'u1', 2);
    expect(b?.questions.map((x) => x.id)).toEqual(a?.questions.map((x) => x.id));
  });

  it('错题不足时从全题库补齐至目标题量；无错题返回 null；按用户隔离', async () => {
    const store = await freshStore();
    await store.writeSeed('国考-2025', FIXTURE, []);
    // 仅 q1 一道错题 → count=3 需补齐 2 道非错题
    await store.saveAttempt(
      {
        id: 'a1',
        paperId: '国考-2025',
        paperTitle: '国考-2025',
        answers: {},
        score: 0,
        totalScore: 3,
        correctCount: 2,
        totalCount: 3,
        durationSec: 60,
        createdAt: '2026-01-01T00:00:00.000Z',
        details: [
          { questionId: '国考-2025-q1', selected: ['B'], correct: false, answer: ['A'], stem: '', options: [], explanation: '', module: '常识判断' },
          { questionId: '国考-2025-q2', selected: ['A', 'C'], correct: true, answer: ['A', 'C'], stem: '', options: [], explanation: '', module: '言语理解' },
          { questionId: '国考-2025-q3', selected: ['A'], correct: true, answer: ['A'], stem: '', options: [], explanation: '', module: '常识判断' },
        ],
      },
      'u1',
    );

    const paper = await store.composeWrongPaper('w2', 'u1', 3);
    expect(paper?.questions).toHaveLength(3);
    expect(paper?.questions.filter((x) => x.id === '国考-2025-q1')).toHaveLength(1); // 错题在卷且无重复
    // u2 从未作答 → 无错题可组卷
    expect(await store.composeWrongPaper('w2', 'u2', 3)).toBeNull();
  });
});

describe('闯关进度（按用户隔离）', () => {
  it('初始状态：仅第 1 关解锁，共 1008 关', async () => {
    const store = await freshStore();
    const levels = await store.getLevelProgress('u1');
    expect(levels).toHaveLength(1008);
    expect(levels[0].unlocked).toBe(true);
    expect(levels[1].unlocked).toBe(false);
    expect(levels[0].title).toBe('见习职员 · 第 1 关');
    expect(levels[111].title).toBe('见习职员 · 第 112 关');
    expect(levels[112].rankLabel).toBe('科员');
  });

  it('通过当前关解锁下一关；未通过不解锁', async () => {
    const store = await freshStore();
    const first = await store.completeLevel('u1', '0', 7, 10);
    expect(first.passed).toBe(true);
    expect(first.unlocked).toBe(1);
    const levels = await store.getLevelProgress('u1');
    expect(levels[1].unlocked).toBe(true);
    expect(levels[2].unlocked).toBe(false);

    const fail = await store.completeLevel('u1', '1', 5, 10);
    expect(fail.passed).toBe(false);
    expect(fail.unlocked).toBe(1); // 未解锁第 2 关
  });

  it('bestCorrect 取历史最高；重复通过不降级', async () => {
    const store = await freshStore();
    await store.completeLevel('u1', '0', 6, 10);
    await store.completeLevel('u1', '0', 9, 10);
    const levels = await store.getLevelProgress('u1');
    expect(levels[0].bestCorrect).toBe(9);
    expect(levels[0].passed).toBe(true);
  });

  it('打通见习职员最后一关（第 112 关）→ 晋升「科员」', async () => {
    const store = await freshStore();
    // 先把进度推进到第 112 关
    for (let i = 0; i < 111; i++) {
      const r = await store.completeLevel('u1', String(i), 10, 10);
      expect(r.unlocked).toBe(i + 1);
    }
    const last = await store.completeLevel('u1', '111', 12, 15);
    expect(last.passed).toBe(true);
    expect(last.newRankLabel).toBe('科员');
    expect(last.unlocked).toBe(112);
    const levels = await store.getLevelProgress('u1');
    expect(levels[112].unlocked).toBe(true);
    expect(levels[112].rankLabel).toBe('科员');
  });

  it('非法关卡 key：passed=false，不动进度', async () => {
    const store = await freshStore();
    const r = await store.completeLevel('u1', '99999', 10, 10);
    expect(r.passed).toBe(false);
    expect(r.unlocked).toBe(0);
  });

  it('两个用户进度互不干扰', async () => {
    const store = await freshStore();
    await store.completeLevel('u1', '0', 10, 10);
    const u2levels = await store.getLevelProgress('u2');
    expect(u2levels[1].unlocked).toBe(false); // u2 仍是初始状态
    expect((await store.getLevelProgress('u1'))[1].unlocked).toBe(true);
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

describe('题库管理：按年份启停', () => {
  it('listYearStats 按年份汇总总数与启用数', async () => {
    const store = await freshStore();
    await store.writeSeed('国考-2025', FIXTURE.slice(0, 2), []);
    await store.writeSeed('北京-2024', FIXTURE.slice(2, 4), []);
    const stats = await store.listYearStats();
    expect(stats).toEqual([
      { year: 2025, total: 2, active: 2 },
      { year: 2024, total: 2, active: 2 },
    ]);
  });

  it('setYearActive(false) 让该年题目从试卷/题库/题池消失，改回 true 恢复', async () => {
    const store = await freshStore();
    await store.writeSeed('国考-2025', FIXTURE.slice(0, 2), []);
    await store.writeSeed('北京-2024', FIXTURE.slice(2, 4), []);

    expect(await store.setYearActive(2025, false)).toBe(2);

    // 出现在 listPapers 的卷少了一张
    const papers = await store.listPapers();
    expect(papers.items.map((p) => p.id)).toEqual(['北京-2024']);
    // 详情为 null（等于 404）
    expect(await store.getPaper('国考-2025')).toBeNull();
    // 题库检索与计数同步
    const listed = await store.listQuestions({ page: 1, pageSize: 50 });
    expect(listed.total).toBe(2);
    expect(listed.items.every((x) => x.year === 2024)).toBe(true);

    // 统计里 active 归零
    expect((await store.listYearStats())[0]).toEqual({ year: 2025, total: 2, active: 0 });

    expect(await store.setYearActive(2025, true)).toBe(2);
    expect((await store.listPapers()).items.map((p) => p.id).sort()).toEqual(['北京-2024', '国考-2025']);
    expect((await store.listQuestions({ page: 1, pageSize: 50 })).total).toBe(4);
  });

  it('重复停用幂等：结果不变，返回的仍是该年题数', async () => {
    const store = await freshStore();
    await store.writeSeed('国考-2025', FIXTURE.slice(0, 2), []);
    expect(await store.setYearActive(2025, false)).toBe(2);
    // SQLite 的 changes 统计的是命中行数，不是「值真的变了」的行数
    expect(await store.setYearActive(2025, false)).toBe(2);
    expect((await store.listYearStats())[0]).toEqual({ year: 2025, total: 2, active: 0 });
  });

  it('重新导入同一份卷不会把停用的题目悄悄复活', async () => {
    const store = await freshStore();
    const paper = FIXTURE.slice(0, 2);
    await store.writeSeed('国考-2025', paper, []);
    await store.setYearActive(2025, false);
    expect((await store.listYearStats())[0]).toEqual({ year: 2025, total: 2, active: 0 });

    // import:data 走 writeSeed（删了重建）：停用状态跟着题走
    await store.writeSeed('国考-2025', paper, []);
    expect((await store.listYearStats())[0]).toEqual({ year: 2025, total: 2, active: 0 });

    // --merge 走 writeSeedMerge（纯 INSERT，只追加新题）：原来的停用不受影响
    await store.writeSeedMerge('国考-2025', [q({ id: '国考-2025-q3', module: '常识判断' })], []);
    expect((await store.listYearStats())[0]).toEqual({ year: 2025, total: 3, active: 1 });
  });

  it('停用不影响已提交的作答记录（历史成绩仍可回看）', async () => {
    const store = await freshStore();
    await store.writeSeed('国考-2025', FIXTURE.slice(0, 2), []);
    const paper = (await store.getPaper('国考-2025'))!;
    const attempt = grade(
      { paperId: paper.id, answers: { '国考-2025-q1': ['A'] }, durationSec: 30 },
      paper,
    );
    await store.saveAttempt(attempt, 'u1');
    await store.setYearActive(2025, false);
    const [saved] = await store.listAttempts('u1');
    expect(saved.id).toBe(attempt.id);
    expect(saved.score).toBeGreaterThan(0);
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
