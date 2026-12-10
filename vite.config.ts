import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// Royale Roulette is imported from its own source folder (shared, not forked).
const roulette = fileURLToPath(new URL('../royale-roulette/src', import.meta.url));

export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: {
    alias: { '@roulette': roulette },
    // One React for the hub and the roulette module, even though roulette has its own node_modules.
    dedupe: ['react', 'react-dom'],
  },
  server: { fs: { allow: ['..'] } },
  build: { target: 'es2020', chunkSizeWarningLimit: 800 },
  test: { environment: 'node', include: ['tests/**/*.test.ts', 'src/games/coin-dozer/tests/**/*.test.ts'] },
} as any);
