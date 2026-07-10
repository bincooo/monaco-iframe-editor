import { createReadStream, cpSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

function monacoAmdAssets(): Plugin {
  const projectRoot = fileURLToPath(new URL('.', import.meta.url));
  const monacoVsDir = resolve(projectRoot, 'node_modules/monaco-editor/min/vs');
  const urlPrefix = '/monaco/vs/';
  let outputDir = resolve(projectRoot, 'dist');

  return {
    name: 'monaco-amd-assets',
    configResolved(config) {
      outputDir = resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = decodeURIComponent((req.url || '').split('?')[0]);
        if (!pathname.startsWith(urlPrefix)) return next();

        const relativePath = pathname.slice(urlPrefix.length);
        const filePath = resolve(monacoVsDir, relativePath);
        if (!filePath.startsWith(monacoVsDir)) {
          res.statusCode = 403;
          res.end('Forbidden');
          return;
        }

        if (!existsSync(filePath)) return next();

        const stat = statSync(filePath);
        if (!stat.isFile()) return next();

        res.setHeader('Content-Type', getContentType(filePath));
        res.setHeader('Content-Length', String(stat.size));
        createReadStream(filePath).pipe(res);
      });
    },
    writeBundle() {
      if (!existsSync(monacoVsDir)) return;
      const target = resolve(outputDir, 'monaco/vs');
      rmSync(target, { recursive: true, force: true });
      mkdirSync(target, { recursive: true });
      cpSync(monacoVsDir, target, { recursive: true });
    },
  };
}

function getContentType(filePath: string) {
  const typeMap: Record<string, string> = {
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.map': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.ttf': 'font/ttf',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
  };

  return typeMap[extname(filePath)] || 'application/octet-stream';
}

export default defineConfig({
  base: './',
  plugins: [monacoAmdAssets()],
  server: {
    port: 5173,
  },
});
