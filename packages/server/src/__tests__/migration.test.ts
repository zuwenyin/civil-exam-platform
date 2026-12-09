import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Attempt, Question } from '@cep/shared';
import { migrateToUserScoped } from '../db/schema.js';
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

    // 作答记录（归属默认用户 local）
    const attempts = await store.listAttempts('local');
    expect(attempts).toHaveLength(1);
    expect(attempts[0].details[0].correct).toBe(false);

    // 收藏
    expect((await store.listFavorites('local')).questionIds).toEqual(['国考-2025-q1']);

    // 闯关进度
    const levels = await store.getLevelProgress('local');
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
    expect((await store.listAttempts('local'))).toHaveLength(0);
  });
});

describe('旧 SQLite 库升级（补 user_id）', () => {
  it('无 user_id 的旧表升级后归属 local，且幂等', async () => {
    const { DatabaseSync } = await import('node:sqlite');
    const dir = await mkdtemp(join(tmpdir(), 'cep-upgrade-'));
    const dbPath = join(dir, 'legacy.db');
    const db = new DatabaseSync(dbPath);
    // 手工建"登录功能上线前"的旧表结构
    db.exec(`
      CREATE TABLE questions (id TEXT PRIMARY KEY);
      CREATE TABLE attempts (id TEXT PRIMARY KEY, paper_id TEXT, score REAL, created_at TEXT);
      CREATE TABLE favorites (question_id TEXT PRIMARY KEY, added_at TEXT);
      CREATE TABLE progress (level_key TEXT PRIMARY KEY, passed INTEGER, best_correct INTEGER, updated_at TEXT);
      INSERT INTO attempts (id, paper_id, score) VALUES ('a1', '国考-2025', 3);
      INSERT INTO favorites (question_id, added_at) VALUES ('q1', '2026-01-01T00:00:00.000Z');
      INSERT INTO progress (level_key, passed, best_correct, updated_at) VALUES ('0', 1, 8, '2026-01-01T00:00:00.000Z');
    `);

    // 升级（第一次）
    migrateToUserScoped(db);
    const cols = (db.prepare('PRAGMA table_info(attempts)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).toContain('user_id');
    expect(db.prepare('SELECT user_id FROM attempts').all()).toEqual([{ user_id: 'local' }]);
    expect(db.prepare('SELECT user_id, question_id FROM favorites').all()).toEqual([{ user_id: 'local', question_id: 'q1' }]);
    expect((db.prepare('SELECT user_id, level_key FROM progress').all() as unknown[]).length).toBe(1);
    expect((db.prepare("SELECT id FROM users WHERE username='local'").all() as unknown[]).length).toBe(1);

    // 升级（第二次）：幂等，不报错不重复
    expect(() => migrateToUserScoped(db)).not.toThrow();
    expect(db.prepare('SELECT COUNT(*) AS n FROM attempts').get()).toEqual({ n: 1 });
    db.close();
    await rm(dir, { recursive: true, force: true });
  });
});
