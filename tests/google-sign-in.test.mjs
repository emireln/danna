// Google sign-in: the address the browser returns to and the session parsed from it.
// Host-side URL validation and pending sign-in window checks live in src-tauri/src/auth_link.rs.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
let server;
let signIn;

before(async () => {
  server = await createServer({ root, configFile: false, logLevel: 'silent', appType: 'custom', server: { middlewareMode: true, hmr: false } });
  signIn = await server.ssrLoadModule('/src/lib/googleSignIn.ts');
});

after(async () => {
  await server?.close();
});

test('a session comes back in the fragment of the return address', () => {
  const result = signIn.readSignInCallback(
    'danna://auth-callback#access_token=eyJ.a.b&expires_in=3600&refresh_token=refresh-1&token_type=bearer',
  );
  assert.deepEqual(result, { kind: 'session', accessToken: 'eyJ.a.b', refreshToken: 'refresh-1' });
});

test('a session is also read from the query of the return address', () => {
  const result = signIn.readSignInCallback('danna://auth-callback?access_token=a&refresh_token=b');
  assert.deepEqual(result, { kind: 'session', accessToken: 'a', refreshToken: 'b' });
});

test('an error that comes back is reported without its detail', () => {
  const result = signIn.readSignInCallback('danna://auth-callback#error=access_denied&error_description=User+cancelled+the+sign-in');
  assert.deepEqual(result, { kind: 'error' });
});

test('an address with neither a session nor an error is not read', () => {
  assert.equal(signIn.readSignInCallback('danna://auth-callback'), null);
  assert.equal(signIn.readSignInCallback('danna://auth-callback#access_token=only-one'), null, 'a session needs both tokens');
  assert.equal(signIn.readSignInCallback('not a web address'), null);
  assert.equal(signIn.GOOGLE_RETURN_URL, 'https://hub.danna.run/app-danna');
});
