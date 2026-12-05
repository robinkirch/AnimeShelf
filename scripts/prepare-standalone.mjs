// After `next build` (output: 'standalone'): makes .next/standalone a folder that can be shipped and started on
// its own (server.js) – copies the files Next leaves out (static assets, public/) and replaces symlinks.
import { cpSync, existsSync, lstatSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import path from 'node:path';

const standalone = '.next/standalone';
if (!existsSync(`${standalone}/server.js`)) {
  throw new Error(`${standalone}/server.js not found – run "next build" with output: 'standalone' first.`);
}
cpSync('.next/static', `${standalone}/.next/static`, { recursive: true });
cpSync('public', `${standalone}/public`, { recursive: true });

// Turbopack links external server packages as .next/node_modules/<name>-<hash> -> ../../node_modules/<name>.
// electron-builder cannot pack symlinks on Windows, so they become real copies.
const linkDir = `${standalone}/.next/node_modules`;
if (existsSync(linkDir)) {
  for (const name of readdirSync(linkDir)) {
    const link = path.join(linkDir, name);
    if (!lstatSync(link).isSymbolicLink()) continue;
    const target = realpathSync(link);
    rmSync(link, { recursive: true, force: true });
    cpSync(target, link, { recursive: true, dereference: true });
  }
}
console.log('Standalone server prepared in', standalone);
