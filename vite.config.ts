import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5173, open: false },
  optimizeDeps: {
    // Rapier ships its wasm inline; MediaPipe loads its wasm from /public at runtime.
    exclude: ['@dimforge/rapier3d-compat'],
  },
  test: {
    environment: 'node',
  },
} as any);
