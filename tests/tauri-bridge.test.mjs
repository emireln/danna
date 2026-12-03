// Verifies the Tauri bridge surface and Kokoro text normalization/splitting helpers.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
let server;
let kokoroPhonemes;
let tauriBridge;

before(async () => {
  server = await createServer({
    root,
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false },
  });
  kokoroPhonemes = await server.ssrLoadModule('/src/lib/kokoroPhonemes.ts');
  tauriBridge = await server.ssrLoadModule('/src/lib/tauriBridge.ts');
});

after(async () => {
  await server?.close();
});

test('normalizeText handles titles, years, times, currency and decimals', () => {
  assert.match(kokoroPhonemes.normalizeText('Dr. Smith arrived at 3:05.'), /Doctor Smith arrived at 3 oh 5/);
  assert.match(kokoroPhonemes.normalizeText('It cost $12.50 in 1998.'), /12 dollars and 50 cents in 19 98/);
  assert.match(kokoroPhonemes.normalizeText('The score was 3.14.'), /3 point 1 4/);
});

test('speechPieces splits long passages into bounded chunks', () => {
  const long = 'This is a sentence. '.repeat(25);
  const pieces = kokoroPhonemes.speechPieces(long, 120);
  assert.ok(pieces.length >= 4);
  for (const piece of pieces) assert.ok(piece.length <= 120);
});

test('createTauriBridge exposes every top-level DannaBridge namespace and reports non-host in Node', () => {
  assert.equal(tauriBridge.isTauriHost(), false);
  const api = tauriBridge.createTauriBridge();
  for (const key of ['info', 'keys', 'ai', 'speech', 'live', 'local', 'settings', 'session', 'window', 'update', 'auth', 'onNavigate', 'openExternal']) {
    assert.ok(key in api, `DannaBridge exposes ${key}`);
  }
});
