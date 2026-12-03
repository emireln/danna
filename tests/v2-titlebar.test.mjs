// The title bar, sidebar utilities, and profile streak placement:
// no V2 BETA badge, no XP chip, no streak pill in the title bar (the flame lives in the profile's Day streak card),
// and in sidebar mode the Friends, Library and Hub buttons move into the sidebar with hover tooltips.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (...parts) => readFileSync(join(here, '..', ...parts), 'utf8');
const titlebar = read('src', 'components', 'TitleBar.tsx');
const shell = read('src', 'components', 'Shell.tsx');
const profile = read('src', 'screens', 'ProfileScreen.tsx');

test('the title bar has no V2 BETA badge, no XP chip, and no streak badge', () => {
  assert.doesNotMatch(titlebar, /beta-badge|V2 BETA|whats-new/, 'the badge and its link to the release notes are gone');
  assert.doesNotMatch(titlebar, /XpChip|xp-chip/, 'the XP badge is gone from the title bar');
  assert.doesNotMatch(titlebar, /StreakFire/, 'the streak badge is gone from the title bar');
});

test('in sidebar mode, Friends, Library and Hub move to the sidebar with hover tooltips', () => {
  assert.match(titlebar, /const inSidebar = layout === 'sidebar'/, 'title bar checks sidebar layout');
  assert.match(titlebar, /!inSidebar && mode === 'supabase'/, 'Friends moves out of the title bar in sidebar mode');
  assert.match(titlebar, /!inSidebar && \(\s*<Link to="\/library"/, 'Library moves out of the title bar in sidebar mode');
  assert.match(titlebar, /!inSidebar && \(\s*<button[^>]*onClick=\{openHub\}/, 'Hub moves out of the title bar in sidebar mode');

  assert.match(shell, /className="sidenav__utilities"/, 'sidebar has a utility section');
  assert.match(shell, /to="\/friends"/, 'sidebar includes Friends');
  assert.match(shell, /to="\/library"/, 'sidebar includes My library');
  assert.match(shell, /onClick=\{openHub\}/, 'sidebar includes Open the hub');
  assert.match(shell, /className="sidenav__tip"/, 'sidebar buttons include hover popup indicators');
});

test('the profile section renders the clean card layout with the fire icon only in the Day streak stat', () => {
  assert.match(profile, /className="profile-card"/, 'profile uses the redesigned solid card');
  const flames = profile.match(/<StreakFlame\b/g) ?? [];
  assert.equal(flames.length, 1, 'the fire icon appears only in the Day streak section');
});

test('the Playful look keeps the streak styling for friend profiles', () => {
  const playful = read('src', 'styles', 'playful.css');
  assert.match(playful, /:root\[data-look='playful'\] \.streak,\s*:root\[data-look='playful'\] \.streak--ruby/, 'the streak pill stays styled');
  assert.match(playful, /:root\[data-look='playful'\] \.streak[\s\S]*?background: var\(--sun\);/, 'it keeps its sun colour');
});
