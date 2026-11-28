// Tests the tab layout. Where the tabs sit is saved on the profile (in the account, or on this device without one). Danna
// draws them under the screen or as a column of icons at the left, so a profile with any other layout keeps them under
// the screen.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
let server;
let layouts;

before(async () => {
  server = await createServer({ root, configFile: false, logLevel: 'silent', appType: 'custom', server: { middlewareMode: true, hmr: false } });
  layouts = await server.ssrLoadModule('/src/lib/tabLayout.ts');
});

after(async () => {
  await server?.close();
});

test('a profile with no layout keeps the tabs under the screen', () => {
  assert.equal(layouts.tabLayoutOf(null), 'bottom');
  assert.equal(layouts.tabLayoutOf(undefined), 'bottom');
  assert.equal(layouts.tabLayoutOf({}), 'bottom');
});

test('a profile that chose the sidebar keeps it', () => {
  assert.equal(layouts.tabLayoutOf({ tab_layout: 'sidebar' }), 'sidebar');
});

test('the title bar layout, which Botdanna draws, and an unknown value keep the tabs under the screen here', () => {
  assert.equal(layouts.tabLayoutOf({ tab_layout: 'top' }), 'bottom');
  assert.equal(layouts.tabLayoutOf({ tab_layout: 'sideways' }), 'bottom');
});
