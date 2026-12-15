import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base를 './'로 두면 GitHub Pages의 하위 경로(/posting-list/)에서도 그대로 동작합니다.
export default defineConfig({
  base: './',
  plugins: [react()],
  // 개발 중(npm run dev) 개발자도구 Styles 탭에 styles.css의 줄 번호가 보이게 함 (배포 파일에는 영향 없음)
  css: { devSourcemap: true },
  server: { port: 5173, open: true },
  preview: { port: 4173 },
});
