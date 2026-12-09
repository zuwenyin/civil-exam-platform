import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Attempt, Question } from '@cep/shared';
import { createStore } from '../store.js';

/**
 * 旧版 JSON → SQLite 一次性迁移：
 * 首次打开自动导入，原文件移入 data/legacy/，且只执行一次（meta 标记防重复导入）。
 */

const q = (over: Partial<Question>): Question => ({
  id: '国考-2025-q1',
  paperId: '国考-2025',
  province: '国考',
  year: 2025,
  subject: '行测',
  module: '常识判断',
  type: 'single',
  stem: '题干',
  options: ['甲', '乙'],
  answer: ['A'],
  explanation: '解析',
  points: 1,
  ...over,
});

const attempt: Attempt = {
  id: 'att-1',
  paperId: '国考-2025',
  paperTitle: '国考-2025',
  answers: { '国考-2025-q1': ['B'] },
  score: 0,
  totalScore: 1,
  correctCount: 0,
  totalCount: 1,
  durationSec: 60,
  createdAt: '2026-01-01T00:00:00.000Z',
  details: [
    {
      questionId: '国考-2025-q1',
      selected: ['B'],
      correct: false,
      answer: ['A'],
      stem: '题干',
      options: ['甲', '乙'],
      explanation: '解析',
      module: '常识判断',
    },
  ],
};

async function seedLegacyJson(dir: string): Promise<void> {
  const questions = [q({ id: '国考-2025-q1' }), q({ id: '国考-2025-q2', module: '言语理解与表达' })];
  await writeFile(join(dir, 'questions.json'), JSON.stringify(questions), 'utf8');
  await writeFile(
    join(dir, 'materials.json'),
    JSON.stringify([{ id: 'm1', title: '材料一', text: '...' }]),
    'utf8',
  );
  await writeFile(join(dir, 'attempts.json'), JSON.stringify([attempt]), 'utf8');
  await writeFile(
    join(dir, 'favorites.json'),
    JSON.stringify([{ questionId: '国考-2025-q1', addedAt: '2026-01-02T00:00:00.000Z' }]),
    'utf8',
  );
  await writeFile(
    join(dir, 'progress.json'),
    JSON.stringify({ unlocked: 3, levels: { '2': { passed: true, bestCorrect: 9 } } }),
    'utf8',
  );
}

describe('旧版 JSON → SQLite 迁移', () => {
  it('首次打开自动导入五类数据，原 JSON 移入 legacy/', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cep-migrate-'));
    await seedLegacyJson(dir);

    const store = createStore(dir);

    // 题库
    const papers = await store.listPapers();
    expect(papers.total).toBe(1);
    expect(papers.items[0].questionCount).toBe(2);

    // 材料：被引用才保留
    const paper = await store.getPaper('国考-2025');
    expect(paper?.materials).toHaveLength(0); // 示例题未引用 m1 → 被清理

    // 作答记录
    const attempts = await store.listAttempts();
    expect(attempts).toHaveLength(1);
    expect(attempts[0].details[0].correct).toBe(false);

    // 收藏
    expect((await store.listFavorites()).questionIds).toEqual(['国考-2025-q1']);

    // 闯关进度
    const levels = await store.getLevelProgress();
    expect(levels[2].passed).toBe(true);
    expect(levels[2].bestCorrect).toBe(9);
    expect(levels[3].unlocked).toBe(true); // unlocked = 3 → key<=3 解锁

    // 原 JSON 已移入 legacy/
    const { existsSync } = await import('node:fs');
    expect(existsSync(join(dir, 'questions.json'))).toBe(false);
    expect(existsSync(join(dir, 'legacy', 'questions.json'))).toBe(true);
  });

  it('迁移只执行一次：二次打开不重复导入', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cep-migrate-'));
    await seedLegacyJson(dir);

    createStore(dir); // 第一次：导入 + 移文件
    // legacy 里再放一份"旧数据"，若二次打开重新导入，题目会重复（主键冲突报错）或数量翻倍
    await writeFile(
      join(dir, 'legacy', 'questions.json'),
      JSON.stringify([q({ id: '国考-2025-q1' }), q({ id: '国考-2025-q2' }), q({ id: '国考-2025-q3' })]),
      'utf8',
    );

    const store = createStore(dir); // 第二次：应直接跳过迁移
    const papers = await store.listPapers();
    expect(papers.total).toBe(1);
    expect(papers.items[0].questionCount).toBe(2); // 仍是首次导入的 2 题，未被 legacy 里的 3 题污染
  });

  it('无旧 JSON 的全新目录：正常建库，不报错', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cep-migrate-'));
    const store = createStore(dir);
    expect((await store.listPapers()).total).toBe(0);
    expect((await store.listAttempts())).toHaveLength(0);
  });
});
