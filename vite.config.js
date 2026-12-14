import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base를 './'로 두면 GitHub Pages의 하위 경로(/posting-list/)에서도 그대로 동작합니다.
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { port: 5173, open: true },
  preview: { port: 4173 },
});
