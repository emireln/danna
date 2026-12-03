import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// Writes a Content-Security-Policy into index.html. Development needs inline
// scripts for React Fast Refresh; production allows only the bundled scripts.
function securityPolicy(options: { dev: boolean; supabaseUrl: string; storageUrl: string }): Plugin {
  // The app may contact only its own project address and Tauri's local IPC origin. No wildcard hosts.
  // blob: is read by the 3D loader for the textures of the coach models; the app creates those blob addresses itself.
  const connect = ["'self'", 'blob:', 'ipc:', 'http://ipc.localhost', 'https://ipc.localhost'];
  const images = ["'self'", 'data:', 'blob:'];
  if (options.supabaseUrl) {
    try {
      const parsed = new URL(options.supabaseUrl);
      connect.push(parsed.origin, `wss://${parsed.host}`);
      images.push(parsed.origin); // banner images come from the project's storage
    } catch {
      // An invalid URL is reported by the app at runtime; the policy keeps the defaults.
    }
  }
  // The storage gateway (src/lib/data/storageGateway.ts): files and pictures are fetched from it.
  if (options.storageUrl) {
    try {
      connect.push(new URL(options.storageUrl).origin);
    } catch {
      // An invalid address is reported by the app at runtime; the policy keeps the defaults.
    }
  }
  if (options.dev) connect.push('http://localhost:5173', 'ws://localhost:5173');

  const policy = [
    "default-src 'self'",
    // WebAssembly may be compiled, and nothing else: the coach models are decoded with meshopt, which runs as WebAssembly.
    `script-src 'self' 'wasm-unsafe-eval'${options.dev ? " 'unsafe-inline'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src ${images.join(' ')}`,
    "font-src 'self' data:",
    `connect-src ${connect.join(' ')}`,
    "media-src 'self' blob:",
    // The PDF viewer runs its reader in a worker that is part of the app bundle.
    "worker-src 'self' blob:",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');

  return {
    name: 'danna-security-policy',
    transformIndexHtml: (html) => html.replace('%CSP%', policy),
  };
}

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  return {
    // Electron loads the bundle from disk, so asset URLs must be relative.
    base: './',
    plugins: [
      react(),
      securityPolicy({
        dev: command === 'serve',
        supabaseUrl: env.VITE_SUPABASE_URL ?? '',
        storageUrl: env.VITE_STORAGE_WORKER_URL ?? '',
      }),
    ],
    server: { port: 5173, strictPort: true },
    // Electron loads the bundle from disk, so one script file is fine; no network cost.
    build: { outDir: 'dist', emptyOutDir: true, sourcemap: false, chunkSizeWarningLimit: 1000 },
  };
});
