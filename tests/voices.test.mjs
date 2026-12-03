// Tests the natural voices: the voice choices of the interface (src/lib/voices.ts) stay in sync with
// the Rust speech engine (src-tauri/src/speech/mod.rs), plus device voice selection and volume clamping.
// Rust-side planning, WAV headers, WinRT voices, and Kokoro inference are tested via `npm run test:rust`.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
let server;
let voices;

before(async () => {
  server = await createServer({ root, configFile: false, logLevel: 'silent', appType: 'custom', server: { middlewareMode: true, hmr: false } });
  voices = await server.ssrLoadModule('/src/lib/voices.ts');
});

after(async () => {
  await server?.close();
});

test('the interface offers exactly the voice choices the desktop backend supports', () => {
  const rustSpeech = readFileSync(join(root, 'src-tauri', 'src', 'speech', 'mod.rs'), 'utf8');
  const openai = JSON.parse(rustSpeech.match(/pub const OPENAI_VOICES:\s*&\[&str\]\s*=\s*&(\[[^\]]*\]);/)[1]);
  const gemini = JSON.parse(rustSpeech.match(/pub const GEMINI_VOICES:\s*&\[&str\]\s*=\s*&(\[[^\]]*\]);/)[1]);
  const builtin = [...rustSpeech.matchAll(/BuiltinVoiceDef\s*\{\s*id:\s*"([^"]+)"/g)].map((m) => m[1]);

  const backendChoices = [
    'auto',
    ...builtin.map((id) => `builtin:${id}`),
    ...openai.map((v) => `openai:${v}`),
    ...gemini.map((v) => `gemini:${v}`),
  ];
  assert.deepEqual([...voices.LISTED_CHOICES].sort(), backendChoices.sort());
  assert.deepEqual(
    voices.BUILTIN_VOICES.map((voice) => voice.id),
    builtin,
    'the list in the interface has every built-in voice in the same order',
  );
});

test('the device voice is the most natural English voice on the device', () => {
  const found = voices.pickDeviceVoice([
    { name: 'Microsoft David', lang: 'en-US' },
    { name: 'Microsoft Zira', lang: 'en-US' },
    { name: 'Microsoft Aria Online (Natural)', lang: 'en-US' },
    { name: 'Google português', lang: 'pt-BR' },
  ]);
  assert.equal(found.name, 'Microsoft Aria Online (Natural)');
  assert.equal(voices.pickDeviceVoice([{ name: 'Microsoft David', lang: 'en-GB' }, { name: 'Microsoft Zira', lang: 'en-US' }]).name, 'Microsoft Zira');
  assert.equal(voices.pickDeviceVoice([{ name: 'Voz', lang: 'pt-BR' }]), null);
});

test('the listening volume is a whole number from 0 to 100; full when nothing valid is given', () => {
  assert.equal(voices.DEFAULT_VOLUME, 100);
  assert.equal(voices.volumeLevel(55.4), 55);
  assert.equal(voices.volumeLevel(-5), 0);
  assert.equal(voices.volumeLevel(180), 100);
  assert.equal(voices.volumeLevel(0), 0);
  assert.equal(voices.volumeLevel('loud'), 100);
  assert.equal(voices.volumeLevel(Number.NaN), 100);
  assert.equal(voices.volumeLevel(undefined), 100);
});
