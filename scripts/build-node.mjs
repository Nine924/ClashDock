import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

fs.mkdirSync('dist/desktop', { recursive: true });
fs.mkdirSync('dist/mcp-server', { recursive: true });

await build({
  entryPoints: ['desktop/main.ts'],
  outfile: 'dist/desktop/main.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['electron']
});

await build({
  entryPoints: ['desktop/preload.ts'],
  outfile: 'dist/desktop/preload.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['electron']
});

await build({
  entryPoints: ['mcp-server/index.ts'],
  outfile: 'dist/mcp-server/index.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20'
});

const wasmSrc = path.resolve('node_modules/sql.js/dist/sql-wasm.wasm');
if (fs.existsSync(wasmSrc)) {
  fs.copyFileSync(wasmSrc, 'dist/sql-wasm.wasm');
}
console.log('Node bundles built.');
