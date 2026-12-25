import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import packageJson from './package.json' with { type: 'json' };

const backend = process.env.KADERBLICK_BACKEND ?? 'http://localhost:8080';

export default defineConfig({
  plugins: [react()],
  define: {
    // Im Image kommt die Version aus dem Git-Tag (siehe Dockerfile).
    __APP_VERSION__: JSON.stringify(process.env.APP_VERSION ?? packageJson.version),
  },
  // Wie im Betrieb liegen Frontend und Backend unter derselben Adresse (Session-Cookie, 6.1.2).
  server: { proxy: { '/api': backend } },
  preview: { proxy: { '/api': backend } },
  test: { environment: 'jsdom', include: ['test/**/*.test.{ts,tsx}'] },
});
