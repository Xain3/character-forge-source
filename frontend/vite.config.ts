import {defineConfig} from 'vitest/config';

export default defineConfig({
  test: {css: {include: [/(generation-controls|style|character-sidebar)\.css\?raw$/]}},
  server: {proxy: {'/api': 'http://127.0.0.1:8000'}},
  build: {
    rollupOptions: {
      input: {index: 'index.html', providerSetup: 'provider-setup.html'},
      output: {
        manualChunks(id) {
          if (!id.includes('/node_modules/')) return;
          if (
            id.includes('/node_modules/react/') ||
            id.includes('/node_modules/react-dom/') ||
            id.includes('/node_modules/scheduler/')
          )
            return 'react-vendor';
          if (id.includes('/node_modules/i18next/') || id.includes('/node_modules/react-i18next/'))
            return 'i18n-vendor';
          if (id.includes('/node_modules/lucide-react/')) return 'icons-vendor';
        },
      },
    },
  },
});
