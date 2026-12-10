import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: '/kwale-ecological-recovery_monitoring_tool/',
  server: { port: 5173, open: false },
  build: { outDir: 'dist', sourcemap: true },
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
