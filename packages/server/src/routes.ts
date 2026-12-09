import { Hono } from 'hono';
import type { Question } from '@cep/shared';
import type { Store } from './store.js';
import { grade } from './grading.js';
import { getSeedDataset, listSeedPapers } from './seed-data.js';

/**
 * API 路由：
 * - GET  /api/health            健康检查
 * - GET  /api/papers             试卷列表（近十年省市真题元信息）
 * - GET  /api/papers/:id         试卷详情（含全部题目）
 * - GET  /api/questions          题库浏览（按省市/年份/模块/题型过滤、分页、搜索）
 * - GET  /api/modules            模块与题型聚合（供前端筛选器）
 * - POST /api/attempts           提交作答，自动批改
 * - GET  /api/attempts           我的作答记录
 */

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

function toLetters(answer: string[]): string[] {
  return answer.map((a) => {
    const idx = LETTERS.indexOf(a);
    return idx >= 0 ? String.fromCharCode(65 + idx) : a;
  });
}

export function createRoutes(store: Store): Hono {
  const app = new Hono();

  app.get('/api/health', (c) =>
    c.json({ ok: true, time: new Date().toISOString() }),
  );

  app.get('/api/papers', async (c) => {
    const q = c.req.query();
    const filter = {
      province: q.province || undefined,
      year: q.year ? Number(q.year) : undefined,
      keyword: q.keyword || undefined,
      page: Math.max(1, Number(q.page ?? 1)),
      pageSize: Math.min(100, Math.max(1, Number(q.pageSize ?? 24))),
    };
    return c.json(await store.listPapers(filter));
  });

  app.get('/api/papers/:id', async (c) => {
    // 容忍二次编码（地址栏手动粘贴 %25E5... 这类情况）
    let paperId = c.req.param('id');
    if (paperId.includes('%')) {
      try {
        paperId = decodeURIComponent(paperId);
      } catch {
        // 保持原值
      }
    }
    const paper = await store.getPaper(paperId);
    if (!paper) return c.json({ error: '试卷不存在' }, 404);
    return c.json(paper);
  });

  app.get('/api/questions', async (c) => {
    const q = c.req.query();
    const filter = {
      province: q.province || undefined,
      year: q.year ? Number(q.year) : undefined,
      module: q.module || undefined,
      type: q.type || undefined,
      keyword: q.keyword || undefined,
      page: Math.max(1, Number(q.page ?? 1)),
      pageSize: Math.min(50, Math.max(1, Number(q.pageSize ?? 10))),
    };
    const result = await store.listQuestions(filter);
    return c.json({ ...result, filters: filter });
  });

  app.get('/api/modules', async (c) => {
    const modules = new Set<string>();
    const types = new Set<string>();
    const { items } = await store.listQuestions({ page: 1, pageSize: Number.MAX_SAFE_INTEGER });
    for (const item of items) {
      modules.add(item.module);
      types.add(item.type);
    }
    const { items: allPapers } = await store.listPapers();
    return c.json({
      provinces: [...new Set(allPapers.map((p) => p.province))].sort((a, b) =>
        a.localeCompare(b, 'zh'),
      ),
      modules: [...modules],
      types: [...types],
      seedPapers: listSeedPapers(),
    });
  });

  app.post('/api/attempts', async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== 'object' || !('paperId' in body) || !('answers' in body)) {
      return c.json({ error: '请求体须包含 paperId 与 answers' }, 400);
    }
    let paper = await store.getPaper(String(body.paperId));
    // 智能组卷：按 seed 还原同一份卷再批改
    if (!paper && String(body.paperId).startsWith('random-')) {
      paper = await store.composeRandomPaper(
        String(body.paperId).slice('random-'.length),
        Array.isArray(body.modules) ? (body.modules as string[]) : [],
        Number(body.count ?? 120),
      );
    }
    if (!paper) return c.json({ error: '试卷不存在' }, 404);

    // 过滤非法选项（只接受 A-F 字母）
    const answers: Record<string, string[]> = {};
    for (const [qid, picked] of Object.entries(body.answers ?? {})) {
      if (!Array.isArray(picked)) continue;
      answers[qid] = toLetters(picked.filter((p) => typeof p === 'string'));
    }

    const attempt = grade(
      {
        paperId: paper.id,
        answers,
        durationSec: Number(body.durationSec ?? 0),
      },
      paper,
    );
    await store.saveAttempt(attempt);
    return c.json(attempt);
  });

  app.get('/api/attempts', async (c) =>
    c.json({ attempts: await store.listAttempts() }),
  );

  // ---- 错题本（自动归集） ----
  app.get('/api/wrongs', async (c) => {
    const q = c.req.query();
    return c.json(await store.listWrongs(Math.max(1, Number(q.page ?? 1)), Math.min(50, Math.max(1, Number(q.pageSize ?? 10)))));
  });

  // ---- 收藏夹 ----
  app.get('/api/favorites', async (c) => {
    const { questionIds } = await store.listFavorites();
    const all = await store.listQuestions({ page: 1, pageSize: Number.MAX_SAFE_INTEGER });
    const byId = new Map(all.items.map((item) => [item.id, item]));
    return c.json({ items: questionIds.map((id) => byId.get(id)).filter(Boolean) as Question[] });
  });

  app.post('/api/favorites', async (c) => {
    const body = await c.req.json().catch(() => null);
    const questionId = body && typeof body === 'object' ? String(body.questionId ?? '') : '';
    if (!questionId) return c.json({ error: '请求体须包含 questionId' }, 400);
    await store.addFavorite(questionId);
    return c.json({ ok: true });
  });

  app.delete('/api/favorites/:questionId', async (c) => {
    await store.removeFavorite(c.req.param('questionId'));
    return c.json({ ok: true });
  });

  // ---- 模块统计（弱项诊断） ----
  app.get('/api/stats', async (c) => c.json(await store.getStats()));

  // ---- 闯关模式 ----
  app.get('/api/progress', async (c) => c.json(await store.getLevelProgress()));
  app.post('/api/levels/complete', async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== 'object' || !('key' in body)) {
      return c.json({ error: '请求体须包含 key' }, 400);
    }
    const result = await store.completeLevel(String(body.key), Number(body.correct ?? 0), Number(body.total ?? 0));
    return c.json(result);
  });

  // ---- 智能组卷 ----
  app.post('/api/papers/random', async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== 'object') return c.json({ error: '请求体须为 JSON 对象' }, 400);
    const seed = String(body.seed ?? Math.random().toString(36).slice(2, 10));
    const modules = Array.isArray(body.modules) ? (body.modules.filter((m: unknown) => typeof m === 'string')) : [];
    const count = Math.min(200, Math.max(10, Number(body.count ?? 120)));
    const paper = await store.composeRandomPaper(seed, modules, count);
    if (!paper) return c.json({ error: '所选模块暂无题目' }, 404);
    return c.json(paper);
  });

  return app;
}

/** 把种子数据写入 data/（首次启动或 pnpm seed 时调用） */
export async function seedIfEmpty(store: Store): Promise<void> {
  const { items: papers } = await store.listPapers();
  if (papers.length > 0) return;
  for (const paperId of listSeedPapers()) {
    const dataset = getSeedDataset(paperId);
    if (!dataset) continue;
    const questions = dataset.questions.map((q) => ({ ...q }));
    // 确保判断题选项为标准两选项
    for (const q of questions) {
      if (q.type === 'judge') q.options = ['正确', '错误'];
    }
    await store.writeSeed(paperId, questions, dataset.materials);
  }
}
