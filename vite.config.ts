import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import tailwindcss from '@tailwindcss/vite';

// `--mode https` adds a self-signed certificate so phones on the LAN get a
// secure context (required for getUserMedia and motion sensors).
export default defineConfig(({ mode }) => ({
  // Relative base so the build works from any static HTTPS host or subpath.
  base: './',
  plugins: [react(), tailwindcss(), ...(mode === 'https' ? [basicSsl()] : [])],
  // three.js (3D floor plan) is split into its own lazily loaded chunk.
  build: { chunkSizeWarningLimit: 700 },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
}));
