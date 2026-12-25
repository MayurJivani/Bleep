import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwind()],
  // inlined fonts land in the CSS for every subset and fallback format; as files only the used ones load
  build: { assetsInlineLimit: f => (/\.woff2?$/.test(f) ? false : undefined) },
  server: { host: true, port: 5180, proxy: { '/socket.io': { target: 'http://localhost:4410', ws: true }, '/auth/club': 'http://localhost:4410' } },
  test: { include: ['shared/**/*.test.ts', 'server/**/*.test.ts', 'src/**/*.test.ts'] },
});
