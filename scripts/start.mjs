// Launches the built Tauri release executable (after `npm run dist`).
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const bin = join(root, 'src-tauri', 'target', 'release', process.platform === 'win32' ? 'danna.exe' : 'danna');

if (!existsSync(bin)) {
  console.error(`Release binary not found at ${bin}. Run "npm run dist" first, or "npm run dev" for hot reload.`);
  process.exit(1);
}

const result = spawnSync(bin, process.argv.slice(2), { stdio: 'inherit', cwd: root });
process.exit(result.status ?? 1);
