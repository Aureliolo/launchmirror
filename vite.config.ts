import preact from '@preact/preset-vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [preact()],
  build: { outDir: 'dist/web', emptyOutDir: true },
  test: { include: ['test/**/*.test.{ts,tsx}'] },
});
