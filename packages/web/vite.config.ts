import { defineConfig } from 'rolldown-vite';
import react from '@vitejs/plugin-react';

// rolldown-vite：底层用 Rolldown 打包，启动与构建都更快
export default defineConfig({
  plugins: [react()],
  server: {
    // 监听所有网卡：本机 localhost + 局域网 IP（手机/其他设备可访问）
    host: true,
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://localhost:3106',
        changeOrigin: true,
      },
    },
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
  },
});
