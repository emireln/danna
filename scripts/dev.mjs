// Launches Danna in Tauri v2 development mode (Vite + Rust/WebView2), adding ~/.cargo/bin to PATH on Windows.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cargoBin = join(homedir(), '.cargo', 'bin');
const env = { ...process.env };
if (existsSync(cargoBin) && !(env.PATH || '').includes(cargoBin)) {
  env.PATH = `${cargoBin}${process.platform === 'win32' ? ';' : ':'}${env.PATH || ''}`;
}
const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
execFileSync(npxCmd, ['tauri', 'dev'], { cwd: root, env, stdio: 'inherit', shell: process.platform === 'win32' });
