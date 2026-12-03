// Builds the Windows NSIS installer via Tauri v2 into release/danna-setup-x64.exe,
// plus release/latest.json (signed Tauri updater manifest) and release/latest.yml (bridge manifest for Electron v2.x).
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const releaseDir = join(root, 'release');
const nsisDir = join(root, 'src-tauri', 'target', 'release', 'bundle', 'nsis');

// Ensure Rust cargo bin is on PATH on Windows.
const cargoBin = process.platform === 'win32' ? join(homedir(), '.cargo', 'bin') : join(homedir(), '.cargo', 'bin');
const env = { ...process.env };
if (existsSync(cargoBin) && !(env.PATH || '').includes(cargoBin)) {
  env.PATH = `${cargoBin}${process.platform === 'win32' ? ';' : ':'}${env.PATH || ''}`;
}

// Load signing key automatically from ~/.tauri/danna.key when not passed via env.
const defaultKey = join(homedir(), '.tauri', 'danna.key');
if (!env.TAURI_SIGNING_PRIVATE_KEY && existsSync(defaultKey)) {
  env.TAURI_SIGNING_PRIVATE_KEY = readFileSync(defaultKey, 'utf8').trim();
}
const hasSigningKey = Boolean(env.TAURI_SIGNING_PRIVATE_KEY);

console.log('1/3 Fetching built-in voice (if needed)...');
execSync('npm run tts:fetch', { cwd: root, env, stdio: 'inherit' });

console.log(`2/3 Building Danna ${version} with Tauri v2 (NSIS x64${hasSigningKey ? ', signed' : ''})...`);
// Old installers from earlier versions stay in the bundle folder; remove them so only this build is picked up.
rmSync(nsisDir, { recursive: true, force: true });
let tempConfig = null;
let configArg = '';
if (hasSigningKey) {
  tempConfig = join(tmpdir(), `danna-tauri-updater-${Date.now()}.json`);
  writeFileSync(tempConfig, JSON.stringify({ bundle: { createUpdaterArtifacts: true } }));
  configArg = ` --config "${tempConfig}"`;
}
try {
  // npx is a .cmd shim on Windows, so it runs through the shell as one command string.
  execSync(`npx tauri build --bundles nsis${configArg}`, { cwd: root, env, stdio: 'inherit' });
} finally {
  if (tempConfig) rmSync(tempConfig, { force: true });
}

console.log('3/3 Preparing release/danna-setup-x64.exe and updater manifests...');
mkdirSync(releaseDir, { recursive: true });
const exeName = readdirSync(nsisDir).find((name) => name === `Danna_${version}_x64-setup.exe`);
if (!exeName) throw new Error(`No NSIS installer for ${version} found in ${nsisDir}`);
const srcExe = join(nsisDir, exeName);
const destExe = join(releaseDir, 'danna-setup-x64.exe');
copyFileSync(srcExe, destExe);

// Copy or generate Tauri updater manifest (latest.json) when signed.
const sigPath = `${srcExe}.sig`;
if (hasSigningKey && !existsSync(sigPath)) throw new Error(`The updater signature ${sigPath} is missing.`);
const downloadUrl = `https://github.com/emireln/danna/releases/download/v${version}/danna-setup-x64.exe`;
const pubDate = new Date().toISOString();
if (existsSync(sigPath)) {
  const signature = readFileSync(sigPath, 'utf8').trim();
  const signed = Buffer.from(signature, 'base64').toString('utf8');
  if (!signed.includes(`file:${exeName}`)) throw new Error(`The updater signature does not belong to ${exeName}.`);
  const latestJson = {
    version,
    notes: `Danna ${version}`,
    pub_date: pubDate,
    platforms: {
      'windows-x86_64': {
        signature,
        url: downloadUrl,
      },
    },
  };
  writeFileSync(join(releaseDir, 'latest.json'), `${JSON.stringify(latestJson, null, 2)}\n`);
}

// Bridge latest.yml so existing Electron v2.9.x users can also auto-update into Tauri v3.x.
const bytes = readFileSync(destExe);
const sha512 = createHash('sha512').update(bytes).digest('base64');
const size = statSync(destExe).size;
const latestYml = [
  `version: ${version}`,
  'files:',
  '  - url: danna-setup-x64.exe',
  `    sha512: ${sha512}`,
  `    size: ${size}`,
  'path: danna-setup-x64.exe',
  `sha512: ${sha512}`,
  `releaseDate: '${pubDate}'`,
  '',
].join('\n');
writeFileSync(join(releaseDir, 'latest.yml'), latestYml);

console.log(`Built ${destExe} (${(size / (1024 * 1024)).toFixed(1)} MB)`);
