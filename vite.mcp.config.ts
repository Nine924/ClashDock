import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import path from 'node:path';

export default defineConfig({
  root: path.resolve(__dirname, 'ui'),
  plugins: [react(), viteSingleFile()],
  resolve: {
    alias: { '@shared': path.resolve(__dirname, 'shared') }
  },
  build: {
    outDir: path.resolve(__dirname, 'dist/mcp-ui'),
    emptyOutDir: true,
    rollupOptions: {
      input: path.resolve(__dirname, 'ui/mcp.html')
    }
  }
});
