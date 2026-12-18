import { defineConfig } from 'vite';

// base: './' 이면 GitHub Pages 하위 주소에서도 그대로 동작한다.
export default defineConfig({
  base: './',
  server: { host: true },
  build: { chunkSizeWarningLimit: 1500 },
});
