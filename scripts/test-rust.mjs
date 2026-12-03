// Runs the Rust backend test suite (cargo test) with ~/.cargo/bin on PATH.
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
execFileSync('cargo', ['test', '--manifest-path', 'src-tauri/Cargo.toml'], {
  cwd: root,
  env,
  stdio: 'inherit',
});
