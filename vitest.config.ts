import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      include: ['src/**/*.test.{ts,tsx}', 'electron/**/*.test.mjs'],
      exclude: [
        '**/node_modules/**',
        '**/dist/**',
        '**/.agents/**',
        '**/.agent/**',
        '**/.git/**',
        '**/bidocs.worktrees/**',
        'bidocs.worktrees/**',
        '**/release/**',
        '**/android/**',
        '**/build/**',
      ],
    },
  })
);
