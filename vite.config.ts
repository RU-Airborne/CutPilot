import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { randomBytes } from 'node:crypto';
export default defineConfig(({ command, isPreview }) => {
  const nonce = command === 'serve' && !isPreview ? randomBytes(18).toString('base64') : undefined;
  return {
    plugins: [
      react(),
      ...(nonce
        ? [
            {
              name: 'development-csp',
              transformIndexHtml: {
                order: 'pre' as const,
                handler: (html: string) =>
                  html.replace("script-src 'self'", `script-src 'self' 'nonce-${nonce}'`),
              },
            },
          ]
        : []),
    ],
    html: nonce ? { cspNonce: nonce } : undefined,
    base: './',
    server: { host: '127.0.0.1', port: 1420, strictPort: true },
    build: {
      chunkSizeWarningLimit: 700,
      rollupOptions: { output: { manualChunks: { three: ['three'] } } },
    },
  };
});
