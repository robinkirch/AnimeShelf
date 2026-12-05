// Bundles the Electron main process and preload with esbuild.
// Everything is bundled into electron/dist so the packaged app needs no node_modules for it, except the native
// better-sqlite3 module (and electron itself).
import { build } from 'esbuild';

const common = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  sourcemap: true,
  logLevel: 'warning',
};

await build({
  ...common,
  entryPoints: ['electron/main.ts'],
  format: 'esm',
  outfile: 'electron/dist/main.js',
  external: ['electron', 'better-sqlite3'],
  // Bundled CommonJS dependencies (winston, electron-updater, ...) call require(); ESM has none by default.
  banner: { js: "import { createRequire as __createRequire } from 'module'; const require = __createRequire(import.meta.url);" },
});

await build({
  ...common,
  entryPoints: ['electron/preload.ts'],
  format: 'cjs',
  outfile: 'electron/dist/preload.cjs',
  external: ['electron'],
});
