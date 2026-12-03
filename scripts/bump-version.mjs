// Bumps the app version across package.json, package-lock.json, src-tauri/tauri.conf.json, and src-tauri/Cargo.toml.
// Runs as a pre-commit hook (see .husky/pre-commit):
//  - On every commit the patch number goes up by one, and the new version is staged.
//  - If the commit already changes the version by hand, that version is kept.
//  - Manual bumps: `npm run bump -- minor` or `npm run bump -- major` (lower numbers reset).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE = join(root, 'package.json');
const LOCK = join(root, 'package-lock.json');
const TAURI_CONF = join(root, 'src-tauri', 'tauri.conf.json');
const CARGO_TOML = join(root, 'src-tauri', 'Cargo.toml');
const CARGO_LOCK = join(root, 'src-tauri', 'Cargo.lock');

const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

function bump(version, part) {
  const [major, minor, patch] = version.split('.').map(Number);
  if (part === 'major') return `${major + 1}.0.0`;
  if (part === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

function writeVersion(next) {
  const pkg = JSON.parse(readFileSync(PACKAGE, 'utf8'));
  pkg.version = next;
  writeFileSync(PACKAGE, `${JSON.stringify(pkg, null, 2)}\n`);

  const lock = JSON.parse(readFileSync(LOCK, 'utf8'));
  lock.version = next;
  if (lock.packages && lock.packages['']) lock.packages[''].version = next;
  writeFileSync(LOCK, `${JSON.stringify(lock, null, 2)}\n`);

  if (existsSync(TAURI_CONF)) {
    const conf = JSON.parse(readFileSync(TAURI_CONF, 'utf8'));
    conf.version = next;
    writeFileSync(TAURI_CONF, `${JSON.stringify(conf, null, 2)}\n`);
  }

  if (existsSync(CARGO_TOML)) {
    const cargo = readFileSync(CARGO_TOML, 'utf8');
    const updated = cargo.replace(/^version = "[^"]+"$/m, `version = "${next}"`);
    writeFileSync(CARGO_TOML, updated);
  }

  if (existsSync(CARGO_LOCK)) {
    const lockfile = readFileSync(CARGO_LOCK, 'utf8');
    const updated = lockfile.replace(
      /(name = "danna"\r?\nversion = ")[^"]+(")/,
      `$1${next}$2`,
    );
    writeFileSync(CARGO_LOCK, updated);
  }
}

const argument = process.argv[2];

if (argument === 'minor' || argument === 'major') {
  const current = JSON.parse(readFileSync(PACKAGE, 'utf8')).version;
  const next = bump(current, argument);
  writeVersion(next);
  console.log(`Version ${current} -> ${next}. Commit it; later commits keep counting from here.`);
} else {
  let committed = null;
  try {
    committed = JSON.parse(git(['show', 'HEAD:package.json'])).version;
  } catch {
    // No commit yet: nothing to compare with.
  }
  const staged = JSON.parse(git(['show', ':package.json'])).version;

  if (committed === null) {
    console.log(`First commit: version ${staged} is kept.`);
  } else if (staged !== committed) {
    console.log(`Version ${staged} is kept for this commit.`);
  } else {
    const next = bump(staged, 'patch');
    writeVersion(next);
    const files = ['package.json', 'package-lock.json'];
    if (existsSync(TAURI_CONF)) files.push('src-tauri/tauri.conf.json');
    if (existsSync(CARGO_TOML)) files.push('src-tauri/Cargo.toml');
    if (existsSync(CARGO_LOCK)) files.push('src-tauri/Cargo.lock');
    execFileSync('git', ['add', ...files], { cwd: root });
    console.log(`Version ${staged} -> ${next}`);
  }
}
