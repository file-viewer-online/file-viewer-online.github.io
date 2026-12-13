import fs from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vite';

const PDFJS_SUBDIRS = ['cmaps', 'standard_fonts', 'wasm', 'iccs'] as const;

function pdfjsAssetsPlugin(): Plugin {
  const pdfjsRoot = path.resolve(process.cwd(), 'node_modules/pdfjs-dist');
  let outDir = path.resolve(process.cwd(), 'dist');

  return {
    name: 'copy-pdfjs-runtime-assets',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rawUrl = (req.url ?? '').split('?')[0];
        const match = rawUrl.match(/^\/pdf\/(cmaps|standard_fonts|wasm|iccs)\/(.+)$/);
        if (!match) {
          next();
          return;
        }
        const [, sub, relPath] = match;
        const safeRel = path.normalize(decodeURIComponent(relPath)).replace(/^(\.\.(\/|\\|$))+/, '');
        const fullPath = path.join(pdfjsRoot, sub, safeRel);
        if (!fullPath.startsWith(path.join(pdfjsRoot, sub)) || !fs.existsSync(fullPath)) {
          next();
          return;
        }
        if (fullPath.endsWith('.wasm')) res.setHeader('Content-Type', 'application/wasm');
        else if (fullPath.endsWith('.js') || fullPath.endsWith('.mjs')) {
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        } else {
          res.setHeader('Content-Type', 'application/octet-stream');
        }
        fs.createReadStream(fullPath).pipe(res);
      });
    },
    closeBundle() {
      const targetPdfDir = path.join(outDir, 'pdf');
      fs.mkdirSync(targetPdfDir, { recursive: true });

      const workerSrc = path.join(pdfjsRoot, 'build/pdf.worker.min.mjs');
      if (fs.existsSync(workerSrc)) {
        fs.copyFileSync(workerSrc, path.join(targetPdfDir, 'pdf.worker.min.mjs'));
      }

      for (const sub of PDFJS_SUBDIRS) {
        const srcDir = path.join(pdfjsRoot, sub);
        if (!fs.existsSync(srcDir)) continue;
        const dstDir = path.join(targetPdfDir, sub);
        fs.cpSync(srcDir, dstDir, {
          recursive: true,
          force: true,
          filter: (src) => {
            const base = path.basename(src);
            // Skip QuickJS scripting engine (AcroForm JS is not executed)
            return !base.startsWith('quickjs-eval');
          },
        });
      }
    },
  };
}

function libarchiveAssetsPlugin(): Plugin {
  const libarchiveRoot = path.resolve(process.cwd(), 'node_modules/libarchive.js/dist');
  let outDir = path.resolve(process.cwd(), 'dist');

  return {
    name: 'copy-libarchive-runtime-assets',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rawUrl = (req.url ?? '').split('?')[0];
        const match = rawUrl.match(/^\/libarchive\/(.+)$/);
        if (!match) {
          next();
          return;
        }
        const safeRel = path.normalize(decodeURIComponent(match[1])).replace(/^(\.\.(\/|\\|$))+/, '');
        const fullPath = path.join(libarchiveRoot, safeRel);
        if (!fullPath.startsWith(libarchiveRoot) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
          next();
          return;
        }
        if (fullPath.endsWith('.wasm')) res.setHeader('Content-Type', 'application/wasm');
        else if (fullPath.endsWith('.js') || fullPath.endsWith('.mjs')) {
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        } else {
          res.setHeader('Content-Type', 'application/octet-stream');
        }
        fs.createReadStream(fullPath).pipe(res);
      });
    },
    closeBundle() {
      if (!fs.existsSync(libarchiveRoot)) return;
      const targetDir = path.join(outDir, 'libarchive');
      fs.mkdirSync(targetDir, { recursive: true });
      for (const fileName of ['worker-bundle.js', 'libarchive.wasm', 'libarchive.js']) {
        const srcFile = path.join(libarchiveRoot, fileName);
        if (fs.existsSync(srcFile)) {
          fs.copyFileSync(srcFile, path.join(targetDir, fileName));
        }
      }
    },
  };
}

function avbridgeLibavAssetsPlugin(): Plugin {
  const libavRoot = path.resolve(process.cwd(), 'node_modules/avbridge/vendor/libav');
  let outDir = path.resolve(process.cwd(), 'dist');

  return {
    name: 'copy-avbridge-libav-runtime-assets',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rawUrl = (req.url ?? '').split('?')[0];
        const match = rawUrl.match(/^\/libav\/(avbridge|webcodecs)\/(.+)$/);
        if (!match) {
          next();
          return;
        }
        const [, variant, relPath] = match;
        const safeRel = path.normalize(decodeURIComponent(relPath)).replace(/^(\.\.(\/|\\|$))+/, '');
        const variantDir = path.join(libavRoot, variant);
        const fullPath = path.join(variantDir, safeRel);
        if (
          !fullPath.startsWith(variantDir) ||
          !fs.existsSync(fullPath) ||
          fs.statSync(fullPath).isDirectory()
        ) {
          next();
          return;
        }

        if (fullPath.endsWith('.wasm')) {
          res.setHeader('Content-Type', 'application/wasm');
        } else if (fullPath.endsWith('.js') || fullPath.endsWith('.mjs')) {
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        } else {
          res.setHeader('Content-Type', 'application/octet-stream');
        }

        const totalSize = fs.statSync(fullPath).size;
        res.setHeader('Accept-Ranges', 'bytes');

        const rangeHeader = req.headers.range;
        if (typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
          const [startStr, endStr] = rangeHeader.replace('bytes=', '').split('-');
          const start = startStr ? Number.parseInt(startStr, 10) : 0;
          const end = endStr ? Number.parseInt(endStr, 10) : totalSize - 1;
          if (
            Number.isFinite(start) &&
            Number.isFinite(end) &&
            start >= 0 &&
            start <= end &&
            end < totalSize
          ) {
            res.statusCode = 206;
            res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
            res.setHeader('Content-Length', String(end - start + 1));
            fs.createReadStream(fullPath, { start, end }).pipe(res);
            return;
          }
          res.statusCode = 416;
          res.setHeader('Content-Range', `bytes */${totalSize}`);
          res.end();
          return;
        }

        res.setHeader('Content-Length', String(totalSize));
        fs.createReadStream(fullPath).pipe(res);
      });
    },
    closeBundle() {
      if (!fs.existsSync(libavRoot)) return;
      const targetRoot = path.join(outDir, 'libav');
      fs.mkdirSync(targetRoot, { recursive: true });
      for (const variant of ['avbridge', 'webcodecs'] as const) {
        const srcDir = path.join(libavRoot, variant);
        if (!fs.existsSync(srcDir)) continue;
        const dstDir = path.join(targetRoot, variant);
        fs.cpSync(srcDir, dstDir, {
          recursive: true,
          force: true,
          filter: (src) => {
            const base = path.basename(src);
            return !base.endsWith('.d.ts') && base !== 'README.md';
          },
        });
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), pdfjsAssetsPlugin(), libarchiveAssetsPlugin(), avbridgeLibavAssetsPlugin()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          minSize: 16384,
          groups: [
            {
              name: 'react-vendor',
              test: /node_modules\/(react|react-dom|scheduler)\//,
              priority: 30,
            },
            {
              name: 'lucide-icons',
              test: /node_modules\/lucide-react/,
              minShareCount: 2,
              priority: 20,
            },
            {
              name: 'viewer-shared',
              test: /src\/(components\/FormatEncodingControls|utils\/(clipboard|highlightText|domSearch))/,
              minShareCount: 2,
              priority: 15,
            },
          ],
        },
      },
    },
  },
});
