import { Hono, type Context, type MiddlewareHandler } from 'hono';
import type { Question, WrongAnalysis, WrongEntry } from '@cep/shared';
import type { Store } from './store.js';
import { grade } from './grading.js';
import { getSeedDataset, listSeedPapers } from './seed-data.js';
import { AiNotConfiguredError, getAiConfig, streamWrongsAnalysis } from './ai.js';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  clearCookie,
  hashPasswordOnce,
  newSalt,
  sessionCookie,
  verifyPassword,
  COOKIE_NAME,
} from './auth.js';

/**
 * API 路由：
 * - 免登录（题库浏览）：GET /api/health /papers /papers/:id /questions /modules /papers/random
 * - 登录/注册：POST /api/auth/register /login /logout；GET /api/auth/me
 * - 需登录（按用户隔离）：POST /api/attempts /papers/random/wrong /ai/wrong-analysis；GET /api/attempts /wrongs /favorites /stats /progress；
 *   POST /api/favorites /levels/complete；DELETE /api/favorites/:questionId
 */

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

function toLetters(answer: string[]): string[] {
  return answer.map((a) => {
    const idx = LETTERS.indexOf(a);
    return idx >= 0 ? String.fromCharCode(65 + idx) : a;
  });
}

export interface AuthUser {
  id: string;
  username: string;
}

/** 从 Cookie 头解析指定 cookie 值（避免依赖不同 Hono 版本的 req.cookie API） */
function readCookie(c: Context, name: string): string | undefined {
  const header = c.req.header('cookie');
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return part.slice(eq + 1).trim();
      }
    }
  }
  return undefined;
}

export function createRoutes(store: Store): Hono<{ Variables: { user: AuthUser } }> {
  const app = new Hono<{ Variables: { user: AuthUser } }>();

  /** 从 Cookie 解析会话并挂到上下文；无效返回 401 */
  const requireAuth: MiddlewareHandler = async (c, next) => {
    const token = readCookie(c, COOKIE_NAME);
    if (!token) {
      return c.json({ error: '未登录或会话已过期' }, 401);
    }
    const session = await store.getSession(token);
    if (!session) {
      return c.json({ error: '未登录或会话已过期' }, 401);
    }
    const user = await store.getUserById(session.userId);
    if (!user) {
      return c.json({ error: '未登录或会话已过期' }, 401);
    }
    c.set('user', { id: user.id, username: user.username } satisfies AuthUser);
    await next();
  };
  const auth = requireAuth;

  /**
   * 题库管理权限：题库全体用户共享，批量启停影响所有人，所以只放给管理名单。
   * 名单来自 CEP_ADMIN_USERS（逗号分隔，默认 admin）——没有独立的角色表，
   * 改名单要重启服务；要做角色管理再升级成 users 表的 is_admin 列。
   */
  const adminUsers = (process.env.CEP_ADMIN_USERS ?? 'admin')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const isAdmin = (username: string): boolean => adminUsers.includes(username);
  const requireAdmin: MiddlewareHandler = async (c, next) => {
    if (!isAdmin(c.get('user').username)) return c.json({ error: '需要管理员权限' }, 403);
    await next();
  };

/** 校验注册/登录表单（用户名 2-32 位，密码 >= 6 位） */
function validateCredentials(body: unknown): { username: string; password: string } | { error: string } {
  if (!body || typeof body !== 'object') return { error: '请求体须为 JSON 对象' };
  const { username, password } = body as Record<string, unknown>;
  if (typeof username !== 'string' || username.trim().length < 2 || username.trim().length > 32) {
    return { error: '用户名须为 2-32 个字符' };
  }
  if (typeof password !== 'string' || password.length < 6) {
    return { error: '密码至少 6 位' };
  }
  return { username: username.trim(), password };
}

  app.get('/api/health', (c) =>
    c.json({ ok: true, time: new Date().toISOString() }),
  );

  // ---- 登录 / 注册 / 会话 ----
  app.post('/api/auth/register', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = validateCredentials(body);
    if ('error' in parsed) return c.json({ error: parsed.error }, 400);
    const { username, password } = parsed;
    if (await store.getUserByUsername(username)) {
      return c.json({ error: '用户名已被占用' }, 409);
    }
    const salt = newSalt();
    const user = await store.createUser(username, hashPasswordOnce(password, salt), salt);
    if (!user) return c.json({ error: '用户名已被占用' }, 409);
    const session = await store.createSession(user.id);
    c.header('Set-Cookie', sessionCookie(session.token));
    return c.json({ user: { id: user.id, username: user.username }, admin: isAdmin(user.username) });
  });

  app.post('/api/auth/login', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = validateCredentials(body);
    if ('error' in parsed) return c.json({ error: parsed.error }, 400);
    const { username, password } = parsed;
    const record = await store.getUserByUsername(username);
    // 用户不存在与密码错误统一 401（不泄露账号是否注册）
    if (!record || !verifyPassword(password, record.passwordHash, record.salt)) {
      return c.json({ error: '用户名或密码错误' }, 401);
    }
    const session = await store.createSession(record.id);
    c.header('Set-Cookie', sessionCookie(session.token));
    return c.json({ user: { id: record.id, username }, admin: isAdmin(username) });
  });

  app.post('/api/auth/logout', async (c) => {
    const token = readCookie(c, COOKIE_NAME);
    if (token) await store.deleteSession(token);
    c.header('Set-Cookie', clearCookie());
    return c.json({ ok: true });
  });

  app.get('/api/auth/me', auth, (c) =>
    c.json({ user: c.get('user'), admin: isAdmin(c.get('user').username) }),
  );

  // ---- 免登录题库 ----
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

  // ---- 智能组卷（免登录：组卷本身不落库，交卷才需登录） ----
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

  // ---- 错题专项组卷（需登录：只从本人错题抽题，错题不足自动补齐） ----
  app.post('/api/papers/random/wrong', auth, async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== 'object') return c.json({ error: '请求体须为 JSON 对象' }, 400);
    const seed = String(body.seed ?? Math.random().toString(36).slice(2, 10));
    const count = Math.min(200, Math.max(10, Number(body.count ?? 120)));
    const paper = await store.composeWrongPaper(seed, c.get('user').id, count);
    if (!paper) return c.json({ error: '错题本里暂无错题，先去做几套真题吧' }, 404);
    return c.json(paper);
  });

  // ---- 需登录：作答与个人数据（按用户隔离） ----
  app.post('/api/attempts', auth, async (c) => {
    const userId = c.get('user').id;
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== 'object' || !('paperId' in body) || !('answers' in body)) {
      return c.json({ error: '请求体须包含 paperId 与 answers' }, 400);
    }
    let paper = await store.getPaper(String(body.paperId));
    // 智能组卷 / 错题专项：按 seed 还原同一份卷再批改（题量钳制须与组卷时一致，否则还原不出同一份卷）
    const randCount = Math.min(200, Math.max(10, Number(body.count ?? 120)));
    if (!paper && String(body.paperId).startsWith('random-')) {
      paper = await store.composeRandomPaper(
        String(body.paperId).slice('random-'.length),
        Array.isArray(body.modules) ? (body.modules as string[]) : [],
        randCount,
      );
    }
    if (!paper && String(body.paperId).startsWith('wrong-')) {
      paper = await store.composeWrongPaper(
        String(body.paperId).slice('wrong-'.length),
        userId,
        randCount,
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
    await store.saveAttempt(attempt, userId);
    return c.json(attempt);
  });

  app.get('/api/attempts', auth, async (c) =>
    c.json({ attempts: await store.listAttempts(c.get('user').id) }),
  );

  // ---- 错题本（自动归集，仅本人） ----
  app.get('/api/wrongs', auth, async (c) => {
    const q = c.req.query();
    return c.json(await store.listWrongs(
      c.get('user').id,
      Math.max(1, Number(q.page ?? 1)),
      Math.min(50, Math.max(1, Number(q.pageSize ?? 10))),
    ));
  });

  // ---- AI 智能分析错题（需登录；按错题总数缓存，避免重复消耗 token） ----
  // 文件持久化缓存：服务端重启后缓存不丢失
  const aiCacheFile = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'ai-cache.json');
  let aiCache: Map<string, { total: number; data: WrongAnalysis }> | null = null;
  function loadAiCache(): Map<string, { total: number; data: WrongAnalysis }> {
    if (aiCache) return aiCache;
    try {
      const raw = JSON.parse(readFileSync(aiCacheFile, 'utf8')) as Record<string, { total: number; data: WrongAnalysis }>;
      aiCache = new Map(Object.entries(raw));
    } catch {
      aiCache = new Map();
    }
    return aiCache;
  }
  function saveAiCache() {
    if (!aiCache) return;
    try {
      mkdirSync(dirname(aiCacheFile), { recursive: true });
      writeFileSync(aiCacheFile, JSON.stringify(Object.fromEntries(aiCache)));
    } catch { /* ignore */ }
  }
  app.post('/api/ai/wrong-analysis', auth, async (c) => {
    const userId = c.get('user').id;
    /** force=true 跳过缓存，强制重新调用大模型（重新生成） */
    const force = c.req.query('force') === '1' || c.req.header('X-Force-Regenerate') === 'true';
    const all: WrongEntry[] = [];
    for (let page = 1; all.length < 100; page++) {
      const r = await store.listWrongs(userId, page, 50);
      all.push(...r.items);
      if (r.items.length < 50 || all.length >= r.total) break;
    }
    if (all.length === 0) return c.json({ error: '错题本为空，先去刷题积累错题再分析' }, 404);
    // 未配置 LLM：必须在开始流式响应之前返回 503，否则状态码已是 200，
    // 错误只能塞进响应体，前端拿不到明确的 503 语义
    if (!getAiConfig().apiKey) return c.json({ error: new AiNotConfiguredError().message }, 503);
    const cache = loadAiCache();
    const cached = cache.get(userId);
    // 缓存命中：仍走流式响应（前端统一按流解析），直接推送缓存数据后 [DONE]
    if (!force && cached && cached.total === all.length) {
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(JSON.stringify(cached.data)));
          controller.enqueue(encoder.encode('\n[DONE]'));
          controller.close();
        },
      });
      return new Response(stream, {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-cache',
        },
      });
    }
    const modules: Record<string, number> = {};
    for (const w of all) modules[w.question.module] = (modules[w.question.module] ?? 0) + 1;
    const input = {
      modules,
      total: all.length,
      samples: all.slice(0, 12).map((w) => ({
        stem: w.question.stem,
        options: w.question.options,
        answer: w.question.answer,
        module: w.question.module,
      })),
    };

    // 流式响应：边生成边推送 token，客户端实时渲染
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        try {
          const data = await streamWrongsAnalysis(input, (text) => {
            controller.enqueue(encoder.encode(text));
          });
          controller.enqueue(encoder.encode('\n[DONE]'));
          cache.set(userId, { total: all.length, data });
          saveAiCache();
          controller.close();
        } catch (err) {
          const msg = err instanceof AiNotConfiguredError
            ? err.message
            : err instanceof Error ? err.message : String(err);
          controller.enqueue(encoder.encode(`\n[ERROR]:${msg}`));
          controller.close();
        }
      },
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      },
    });
  });

  // ---- 收藏夹（仅本人） ----
  app.get('/api/favorites', auth, async (c) => {
    const { questionIds } = await store.listFavorites(c.get('user').id);
    const all = await store.listQuestions({ page: 1, pageSize: Number.MAX_SAFE_INTEGER });
    const byId = new Map(all.items.map((item) => [item.id, item]));
    return c.json({ items: questionIds.map((id) => byId.get(id)).filter(Boolean) as Question[] });
  });

  app.post('/api/favorites', auth, async (c) => {
    const body = await c.req.json().catch(() => null);
    const questionId = body && typeof body === 'object' ? String(body.questionId ?? '') : '';
    if (!questionId) return c.json({ error: '请求体须包含 questionId' }, 400);
    await store.addFavorite(questionId, c.get('user').id);
    return c.json({ ok: true });
  });

  app.delete('/api/favorites/:questionId', auth, async (c) => {
    await store.removeFavorite(c.req.param('questionId'), c.get('user').id);
    return c.json({ ok: true });
  });

  // ---- 题库管理（需登录 + 管理名单；按年份批量启停） ----
  app.get('/api/admin/years', auth, requireAdmin, async (c) =>
    c.json({ items: await store.listYearStats() }),
  );

  app.post('/api/admin/years/active', auth, requireAdmin, async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== 'object' || !('year' in body) || !('active' in body)) {
      return c.json({ error: '请求体须包含 year 与 active' }, 400);
    }
    const year = Number(body.year);
    if (!Number.isInteger(year)) return c.json({ error: 'year 须为整数年份' }, 400);
    const changed = await store.setYearActive(year, Boolean(body.active));
    return c.json({ ok: true, year, active: Boolean(body.active), changed });
  });

  // ---- 模块统计（弱项诊断，仅本人） ----
  app.get('/api/stats', auth, async (c) => c.json(await store.getStats(c.get('user').id)));

  // ---- 闯关模式（进度仅本人） ----
  app.get('/api/progress', auth, async (c) => c.json(await store.getLevelProgress(c.get('user').id)));
  app.post('/api/levels/complete', auth, async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== 'object' || !('key' in body)) {
      return c.json({ error: '请求体须包含 key' }, 400);
    }
    const result = await store.completeLevel(
      c.get('user').id,
      String(body.key),
      Number(body.correct ?? 0),
      Number(body.total ?? 0),
    );
    return c.json(result);
  });

  return app;
}

/** 首次启动或 pnpm seed 时把种子数据写入 data/ */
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
