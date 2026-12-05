// electron-builder afterPack hook: copies the Next.js standalone server to resources/standalone.
// Done here instead of extraResources because electron-builder always drops node_modules folders there.
// Source maps, type declarations and Markdown are left out (never read at runtime).
const fs = require('node:fs');
const path = require('node:path');

const SKIP = /\.(map|d\.ts|d\.mts|d\.cts|md|markdown)$/i;

exports.default = async function afterPack(context) {
  const source = path.join(context.packager.projectDir, '.next', 'standalone');
  const target = path.join(context.appOutDir, 'resources', 'standalone');
  if (!fs.existsSync(path.join(source, 'server.js'))) {
    throw new Error(`Next.js standalone build missing (${source}) – run "npm run build" first.`);
  }
  fs.rmSync(target, { recursive: true, force: true });
  fs.cpSync(source, target, { recursive: true, dereference: true, filter: src => !SKIP.test(src) });
};
