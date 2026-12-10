import { createServer, type Server } from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import { createImageRoutes } from '../index.js';
import { createRoutes } from '../routes.js';
import { closeStore, createStore } from '../store.js';
import type { Question } from '@cep/shared';

/**
 * e2e：真实 TCP（node:http + fetch）打通「注册 → 组卷 → 作答 → 批改 → 错题 → 闯关」全链路。
 * 与集成测试的区别：请求经过真实 HTTP 解析层，而非 Hono 内存 request。
 */

const fixtures: Question[] = [
  {
    id: '国考-2025-q1', paperId: '国考-2025', paperTitle: '国考-2025', province: '国考', year: 2025,
    subject: '行测', module: '常识判断', type: 'single', stem: '单选题1', options: ['甲', '乙'], answer: ['A'], explanation: '解析1', points: 1,
  },
  {
    id: '国考-2025-q2', paperId: '国考-2025', paperTitle: '国考-2025', province: '国考', year: 2025,
    subject: '行测', module: '言语理解', type: 'multiple', stem: '多选题2', options: ['甲', '乙', '丙'], answer: ['A', 'C'], explanation: '解析2', points: 2,
  },
  {
    id: '国考-2025-q3', paperId: '国考-2025', paperTitle: '国考-2025', province: '国考', year: 2025,
    subject: '行测', module: '判断推理', type: 'judge', stem: '判断3', options: ['正确', '错误'], answer: ['B'], explanation: '解析3', points: 1,
  },
];

let server: Server;
let base: string;
let dir: string;
let imagesDir: string;
let store: ReturnType<typeof createStore>;
let cookie = ''; // 会话 Cookie（e2e-user）
let adminCookie = ''; // 会话 Cookie（admin，在 CEP_ADMIN_USERS 名单内）

// 题库管理端点要求管理员：把 admin 加进名单（路由在 createRoutes 时才读这个变量）
process.env.CEP_ADMIN_USERS = 'admin';

async function start(): Promise<void> {
  dir = await mkdtemp(join(tmpdir(), 'cep-e2e-'));
  imagesDir = join(dir, 'images');
  await mkdir(imagesDir, { recursive: true });
  await writeFile(join(imagesDir, 'a.webp'), Buffer.from([0x52, 0x49, 0x46, 0x46])); // RIFF 头即可
  store = createStore(dir);
  await store.writeSeed('国考-2025', fixtures, []);
  const app: Hono = createRoutes(store) as unknown as Hono;
  app.route('/', createImageRoutes(imagesDir));

  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const bodyChunks: Buffer[] = [];
    req.on('data', (c: Buffer) => bodyChunks.push(c));
    req.on('end', () => {
      const init: RequestInit = {
        method: req.method ?? 'GET',
        headers: req.headers as unknown as Record<string, string>,
        body: bodyChunks.length ? Buffer.concat(bodyChunks).toString() : undefined,
      };
      Promise.resolve(app.fetch(new Request(`http://localhost${url.pathname}${url.search}`, init))).then((r) => {
        res.statusCode = r.status;
        r.headers.forEach((v, k) => res.setHeader(k, v));
        r.text().then((t) => {
          res.end(t);
        });
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('no port');
  base = `http://127.0.0.1:${addr.port}`;

  // 注册 e2e 用户并保存会话 Cookie
  const reg = await fetch(base + '/api/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'e2e-user', password: 'secret123' }),
  });
  expect(reg.status).toBe(200);
  cookie = (reg.headers.get('set-cookie') ?? '').split(';')[0];
  expect(cookie).toBeTruthy();

  // 管理员会话（CEP_ADMIN_USERS=admin）
  const adm = await fetch(base + '/api/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'secret123' }),
  });
  expect(adm.status).toBe(200);
  adminCookie = (adm.headers.get('set-cookie') ?? '').split(';')[0];
  expect(adminCookie).toBeTruthy();
}

async function stop(): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  closeStore(store); // 关闭 SQLite 连接，避免 Windows 下临时目录被句柄占用（EBUSY）
  await rm(dir, { recursive: true, force: true });
}

beforeAll(start);
afterAll(stop);

async function json(path: string, init?: RequestInit): Promise<{ status: number; body: unknown }> {
  const res = await fetch(base + path, init);
  return { status: res.status, body: await res.json() };
}

/** 带会话 Cookie 的请求（个人端点） */
async function authed(path: string, init?: RequestInit): Promise<{ status: number; body: unknown }> {
  return json(path, { ...init, headers: { ...(init?.headers ?? {}), cookie } });
}

describe('e2e 全链路（真实 HTTP + 登录会话）', () => {
  it('health → papers → paper detail → questions（免登录）', async () => {
    const health = await json('/api/health');
    expect(health.status).toBe(200);
    expect((health.body as { ok: boolean }).ok).toBe(true);

    const papers = await json('/api/papers');
    expect(papers.status).toBe(200);
    expect((papers.body as { total: number }).total).toBe(1);

    const detail = await json('/api/papers/%E5%9B%BD%E8%80%83-2025');
    expect(detail.status).toBe(200);
    expect((detail.body as { questions: unknown[] }).questions).toHaveLength(3);

    const questions = await json('/api/questions?page=1&pageSize=10');
    expect((questions.body as { total: number }).total).toBe(3);
  });

  it('组卷 → 全对提交 → 满分；错题自动归集；统计汇总', async () => {
    const composed = await json('/api/papers/random', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ seed: 'e2e1', count: 3 }),
    });
    expect(composed.status).toBe(200);
    const paper = composed.body as { questions: { id: string; answer: string[] }[] };
    expect(paper.questions.length).toBe(3);

    const answers: Record<string, string[]> = {};
    for (const q of paper.questions) answers[q.id] = [...q.answer];
    const graded = await authed('/api/attempts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ paperId: 'random-e2e1', answers, durationSec: 300, count: 3 }),
    });
    expect(graded.status).toBe(200);
    expect((graded.body as { correctCount: number }).correctCount).toBe(3);

    const wrongs = await authed('/api/wrongs');
    expect((wrongs.body as { total: number }).total).toBe(0);

    const stats = await authed('/api/stats');
    const s = stats.body as { answered: number; correct: number; rate: number };
    expect(s.answered).toBe(3);
    expect(s.correct).toBe(3);
    expect(s.rate).toBe(100);
  });

  it('答错 → 错题本出现该题；收藏增删', async () => {
    const wrong = await authed('/api/attempts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        paperId: '国考-2025',
        answers: { '国考-2025-q1': ['B'], '国考-2025-q2': ['A'] },
        durationSec: 60,
      }),
    });
    expect(wrong.status).toBe(200);
    expect((wrong.body as { score: number }).score).toBe(0);

    const wrongs = await authed('/api/wrongs');
    const w = wrongs.body as { total: number; items: { question: { id: string }; wrongCount: number }[] };
    expect(w.total).toBe(3); // q1 错、q2 漏选错、q3 未作答错
    expect(w.items[0].wrongCount).toBe(1);

    const favAdd = await authed('/api/favorites', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ questionId: '国考-2025-q1' }),
    });
    expect(favAdd.status).toBe(200);
    const favList = await authed('/api/favorites');
    expect((favList.body as { items: { id: string }[] }).items).toHaveLength(1);
    const favDel = await authed('/api/favorites/%E5%9B%BD%E8%80%83-2025-q1', { method: 'DELETE' });
    expect(favDel.status).toBe(200);
    const favAfter = await authed('/api/favorites');
    expect((favAfter.body as { items: unknown[] }).items).toHaveLength(0);
  });

  it('闯关：解锁推进 + 晋升职级', async () => {
    const progress = await authed('/api/progress');
    expect((progress.body as unknown[]).length).toBe(1008);

    const pass = await authed('/api/levels/complete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: '0', correct: 7, total: 10 }),
    });
    expect((pass.body as { passed: boolean; unlocked: number }).passed).toBe(true);
    expect((pass.body as { unlocked: number }).unlocked).toBe(1);

    // 快速推进到见习职员最后一关
    for (let i = 1; i <= 110; i++) {
      const r = await authed('/api/levels/complete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key: String(i), correct: 10, total: 10 }),
      });
      expect((r.body as { unlocked: number }).unlocked).toBe(i + 1);
    }
    const last = await authed('/api/levels/complete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: '111', correct: 12, total: 15 }),
    });
    expect((last.body as { newRankLabel?: string }).newRankLabel).toBe('科员');
  });

  it('静态图片端点：200 image/webp；路径穿越 400；不存在 404', async () => {
    const ok = await fetch(base + '/api/images/a.webp');
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('image/webp');
    expect(ok.headers.get('cache-control')).toContain('max-age');

    const traversal = await fetch(base + '/api/images/%2e%2e/%2e%2e/a.webp');
    expect([400, 404]).toContain(traversal.status); // 穿越被拦（400 或找不到）

    const missing = await fetch(base + '/api/images/不存在.webp');
    expect(missing.status).toBe(404);
  });

  it('未知 API 路径返回 404（路由表完整性）', async () => {
    const missing = await fetch(base + '/api/不存在');
    expect(missing.status).toBe(404);
  });

  it('题库管理：非管理员 403 → 按年份停用后试卷/题库同步消失 → 启用复原', async () => {
    const deny = await authed('/api/admin/years');
    expect(deny.status).toBe(403);

    const anon = await fetch(base + '/api/admin/years');
    expect(anon.status).toBe(401);

    const before = await json('/api/admin/years', { headers: { cookie: adminCookie } });
    expect(before.status).toBe(200);
    const stats = (before.body as { items: { year: number; total: number; active: number }[] }).items;
    expect(stats).toEqual([{ year: 2025, total: 3, active: 3 }]);

    const off = await json('/api/admin/years/active', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({ year: 2025, active: false }),
    });
    expect(off.status).toBe(200);
    expect((off.body as { changed: number }).changed).toBe(3);

    // 停用后：试卷列表、题库、组卷题池全部看不到这批题
    expect(((await json('/api/papers')).body as { total: number }).total).toBe(0);
    expect(((await json('/api/questions?page=1&pageSize=10')).body as { total: number }).total).toBe(0);
    expect((await json('/api/papers/%E5%9B%BD%E8%80%83-2025')).status).toBe(404);

    const afterOff = await json('/api/admin/years', { headers: { cookie: adminCookie } });
    expect((afterOff.body as { items: { total: number; active: number }[] }).items[0]).toMatchObject({ total: 3, active: 0 });

    const on = await json('/api/admin/years/active', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({ year: 2025, active: true }),
    });
    expect((on.body as { active: boolean }).active).toBe(true);
    expect(((await json('/api/papers')).body as { total: number }).total).toBe(1);
    expect(((await json('/api/questions?page=1&pageSize=10')).body as { total: number }).total).toBe(3);
  });

  it('题库管理：非法参数 400', async () => {
    const h = { 'content-type': 'application/json', cookie: adminCookie };
    const bad = await json('/api/admin/years/active', { method: 'POST', headers: h, body: JSON.stringify({ year: 'abc', active: true }) });
    expect(bad.status).toBe(400);
    const missing = await json('/api/admin/years/active', { method: 'POST', headers: h, body: JSON.stringify({ year: 2025 }) });
    expect(missing.status).toBe(400);
    const notObj = await json('/api/admin/years/active', { method: 'POST', headers: h, body: JSON.stringify([2025]) });
    expect(notObj.status).toBe(400);
  });
});
