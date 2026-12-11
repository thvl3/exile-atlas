import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Opt-in browser QA against an isolated SQLite database, never the desktop profile.
export default defineConfig({
  // Node's process-wide Web Storage shadows the per-document JSDOM implementation.
  test: { execArgv: ['--no-experimental-webstorage'] },
  plugins: [react(), tailwind(), {
    name: 'atlas-local-preview',
    configureServer(server) {
      if (process.env.ATLAS_PREVIEW !== '1') return;
      server.middlewares.use('/__atlas', (req, res) => {
        const command = req.url?.slice(1) ?? '';
        if (req.method !== 'POST' || req.headers['x-atlas'] !== 'preview' ||
            !['catalog', 'load', 'save', 'connector', 'preview_build', 'preview_item', 'review',
              'approve_proposal', 'dismiss_proposal', 'proposal_waiting', 'pob'].includes(command) ||
            req.headers.origin !== `http://${req.headers.host}`) {
          res.writeHead(403).end(); return;
        }
        let body = '';
        req.setEncoding('utf8');
        req.on('data', chunk => {
          body += chunk;
          if (body.length > 2 * 1024 * 1024) req.destroy();
        });
        req.on('end', () => {
          const cwd = fileURLToPath(new URL('../../', import.meta.url));
          const child = execFile('./target/debug/atlas-preview', [command],
            {cwd, maxBuffer: 8 * 1024 * 1024}, (err, stdout, stderr) => {
              if (err) res.writeHead(400).end(stderr || err.message);
              else res.writeHead(200, {'Content-Type':'application/json'}).end(stdout);
            });
          child.stdin?.on('error', () => {}).end(body);
        });
      });
    },
  }],
});
