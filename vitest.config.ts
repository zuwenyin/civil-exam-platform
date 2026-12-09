import { defineConfig } from 'vitest/config';

/**
 * 三层测试：
 * - shared  : 纯函数单元测试（职级/关卡配置）
 * - server  : store 单元测试 + routes 集成测试（Hono app.request）+ e2e（真实 HTTP）
 * - web     : 组件渲染单元测试（react-dom/server，无需 DOM）
 */
export default defineConfig({
  esbuild: { jsx: 'automatic' },
  test: {
    projects: [
      {
        test: {
          name: 'shared',
          environment: 'node',
          include: ['packages/shared/src/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'server',
          environment: 'node',
          include: ['packages/server/src/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'web',
          environment: 'node',
          include: ['packages/web/src/**/*.test.tsx'],
        },
      },
    ],
  },
});
