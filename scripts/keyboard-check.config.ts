// The keyboard check's page (check-keyboard.mjs): the app's own styles and sheets, with the
// data hooks answered by made-up people (m-*.ts).
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const root = path.resolve(import.meta.dirname, '..');
const here = (file: string) => path.resolve(root, 'src/test/keyboard-check', file);

export default defineConfig({
  root,
  envDir: root,
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      { find: /^@\/lib\/chat\/threads$/, replacement: here('m-threads.ts') },
      { find: /^@\/lib\/members$/, replacement: here('m-members.ts') },
      { find: /^@\/lib\/account$/, replacement: here('m-account.ts') },
      { find: /^@\/lib\/chat\/authors$/, replacement: here('m-authors.ts') },
      { find: '@', replacement: path.resolve(root, 'src') },
    ],
  },
  server: { strictPort: false },
  logLevel: 'error',
});
