import { serve } from '@hono/node-server';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
import { createStore } from './store.js';
import { createRoutes, seedIfEmpty } from './routes.js';

const PORT = Number(process.env.PORT ?? 3106);
// 测试/e2e 可用 CEP_DATA_DIR 指向临时数据目录，避免污染真实数据
const DATA_DIR = process.env.CEP_DATA_DIR ? resolve(process.env.CEP_DATA_DIR) : undefined;

const MIME: Record<string, string> = {
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
};

/** 静态图片路由：/api/images/<相对路径>，带 MIME 推断与路径穿越防护（可挂到任意 Hono 实例） */
export function createImageRoutes(imagesDir: string): Hono {
  const images = new Hono();
  images.get('/api/images/*', async (c) => {
    const rel = decodeURIComponent(c.req.path.slice('/api/images/'.length)).replace(/\\/g, '/');
    const file = join(imagesDir, rel);
    // 防路径穿越
    if (!file.startsWith(imagesDir)) return c.json({ error: '非法路径' }, 400);
    try {
      const buf = await readFile(file);
      return new Response(buf, {
        headers: {
          'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    } catch {
      return c.json({ error: '图片不存在' }, 404);
    }
  });
  return images;
}

// 静态图片：/api/images/90-图片/题目图/xxx.webp → packages/server/data/images/...
const here = dirname(fileURLToPath(import.meta.url));
const IMAGES_DIR = join(here, '..', 'data', 'images');

async function main() {
  // createStore 内部已完成建表与旧库 user_id 迁移（幂等）
  const store = createStore(DATA_DIR);
  const app = createRoutes(store);
  app.route('/', createImageRoutes(IMAGES_DIR));
  await seedIfEmpty(store);
  const server = serve({ fetch: app.fetch, port: PORT }, (info) => {
    console.log(`[cep-server] 考公考编真题平台 API 已启动: http://localhost:${info.port}`);
  });
  // 优雅退出
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      server.close(() => process.exit(0));
    });
  }
}

/** 被 vitest import 时不启动服务器；直接执行（dev/build 产物）时启动 */
if (!process.env.VITEST) {
  main().catch((err) => {
    console.error('[cep-server] 启动失败:', err);
    process.exit(1);
  });
}
