import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { assertSafeTurnstileBuildConfig } from './src/lib/security/turnstileConfig';

// https://vitejs.dev/config/
export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), '');

  return {
    plugins: [
      react(),
      {
        name: 'maha-agri-turnstile-build-guard',
        configResolved() {
          if (command === 'build') {
            assertSafeTurnstileBuildConfig({ mode, env });
          }
        },
      },
    ],
    optimizeDeps: {
      exclude: ['lucide-react'],
    },
  };
});
