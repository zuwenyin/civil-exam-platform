import { rolldown } from 'rolldown';

// 用 rolldown 把 TS 服务端打包成单个 ESM bundle（零运行时依赖，node dist/index.js 直接跑）
const bundle = await rolldown({
  input: 'src/index.ts',
  cwd: import.meta.dirname,
  platform: 'node',
  // hono 包由 rolldown 打包时符号丢失，改为运行时从 node_modules 解析
  external: ['hono'],
});

await bundle.write({
  dir: 'dist',
  format: 'esm',
  entryFileNames: 'index.js',
  chunkFileNames: 'chunks/[name]-[hash].js',
});

console.log('[server] rolldown build done -> dist/index.js');
