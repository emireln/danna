// Database tests. The real schema runs on PostgreSQL (PGlite, in-process), and each test checks
// what one kind of person can and cannot do. Supabase's auth schema, storage, roles and default
// grants are recreated below, because the schema depends on them. Run with: npm run test:db
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const here = dirname(fileURLToPath(import.meta.url));
const schemaSql = await readFile(join(here, '..', 'schema.sql'), 'utf8');
// PGlite does not ship the pgcrypto extension. Version 1 uses only built-in functions, so that line is skipped.
const legacySql = (await readFile(join(here, 'legacy', 'schema-v1.sql'), 'utf8')).replace(
  'create extension if not exists pgcrypto;',
  '',
);

// The migration that the app's current version needs, run on top of the schema, as the dashboard would run it.
const migrationSql = await readFile(join(here, '..', 'migrations', '0006_release_0_7_0.sql'), 'utf8');
const migration0007Sql = await readFile(join(here, '..', 'migrations', '0007_account_ai_keys.sql'), 'utf8');
const migration0009Sql = await readFile(join(here, '..', 'migrations', '0009_feedback.sql'), 'utf8');
const migration0011Sql = await readFile(join(here, '..', 'migrations', '0011_release_1_0_0.sql'), 'utf8');
const migration0013Sql = await readFile(join(here, '..', 'migrations', '0013_coach_modes.sql'), 'utf8');
const migration0014Sql = await readFile(join(here, '..', 'migrations', '0014_release_1_2_0.sql'), 'utf8');
const migration0015Sql = await readFile(join(here, '..', 'migrations', '0015_exam_paused.sql'), 'utf8');
const migration0016Sql = await readFile(join(here, '..', 'migrations', '0016_release_1_3_0.sql'), 'utf8');
const migration0017Sql = await readFile(join(here, '..', 'migrations', '0017_feedback_limit.sql'), 'utf8');
const migration0018Sql = await readFile(join(here, '..', 'migrations', '0018_release_1_4_0.sql'), 'utf8');
const migration0020Sql = await readFile(join(here, '..', 'migrations', '0020_v2_schema.sql'), 'utf8');
const migration0021Sql = await readFile(join(here, '..', 'migrations', '0021_v2_league.sql'), 'utf8');
const migration0022Sql = await readFile(join(here, '..', 'migrations', '0022_v2_decks.sql'), 'utf8');
const migration0023Sql = await readFile(join(here, '..', 'migrations', '0023_release_2_0_0.sql'), 'utf8');
const migration0028Sql = await readFile(join(here, '..', 'migrations', '0028_security_hardening.sql'), 'utf8');
const migration0029Sql = await readFile(join(here, '..', 'migrations', '0029_storage_usage.sql'), 'utf8');
const migration0030Sql = await readFile(join(here, '..', 'migrations', '0030_tab_layout.sql'), 'utf8');

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const CAROL = '33333333-3333-4333-8333-333333333333';
const DAVE = '44444444-4444-4444-8444-444444444444';
const EVE = '55555555-5555-4555-8555-555555555555';
const FRANK = '66666666-6666-4666-8666-666666666666';
const GRACE = '77777777-7777-4777-8777-777777777777';

// What a new Supabase project provides before any of our SQL runs.
const SUPABASE_BASE = `
  create schema if not exists auth;
  create table auth.users (
    id uuid primary key,
    email text,
    raw_user_meta_data jsonb not null default '{}'::jsonb
  );
  create or replace function auth.uid() returns uuid language sql stable as $$
    select (nullif(nullif(current_setting('request.jwt.claims', true), ''), '')::jsonb ->> 'sub')::uuid
  $$;

  create schema if not exists storage;
  create table storage.buckets (
    id text primary key,
    name text not null,
    public boolean not null default false,
    file_size_limit bigint,
    allowed_mime_types text[]
  );
  create table storage.objects (
    id uuid primary key default gen_random_uuid(),
    bucket_id text not null references storage.buckets (id),
    name text not null,
    owner uuid,
    metadata jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now(),
    unique (bucket_id, name)
  );
  alter table storage.objects enable row level security;

  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
  end $$;

  grant usage on schema public, auth, storage to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated;
  grant select, insert, update, delete on storage.objects to authenticated;
  grant select on storage.buckets to anon, authenticated;

  -- A new project grants everything on the public schema to these roles by default.
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on functions to anon, authenticated;
  alter default privileges in schema public grant all on sequences to anon, authenticated;
`;

const PERMISSION_DENIED = '42501'; // no privilege, or row-level security refused the write
const CHECK_FAILED = '23514';
const QUOTA_REACHED = '54000';

async function newDatabase() {
  const db = new PGlite();
  await db.exec(SUPABASE_BASE);
  return db;
}

// Runs one statement the way the API does: as a signed-in person, or as an anonymous visitor (who = null).
async function as(db, who, sql, params = []) {
  const claims = who ? JSON.stringify({ sub: who, role: 'authenticated' }) : '';
  await db.query("select set_config('request.jwt.claims', $1, false)", [claims]);
  await db.exec(who ? 'set role authenticated' : 'set role anon');
  try {
    return await db.query(sql, params);
  } finally {
    await db.exec('reset role');
  }
}

// Returns the error a statement raised, and fails the test if the statement was allowed.
async function refused(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('The statement was allowed, but it should have been refused.');
}

async function addUser(db, id, email, meta) {
  await db.query('insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)', [id, email, JSON.stringify(meta)]);
}

let db;

before(async () => {
  db = await newDatabase();
  await db.exec(schemaSql);
  await addUser(db, ALICE, 'alice@example.test', { username: 'alice', display_name: 'Alice' });
  await addUser(db, BOB, 'bob@example.test', { username: 'bob', display_name: 'Bob' });
  await addUser(db, CAROL, 'carol@example.test', { username: 'carol', display_name: 'Carol' });
});

test('row-level security is on for every table in the public schema', async () => {
  const { rows } = await db.query(`
    select c.relname, c.relrowsecurity
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'`);
  const open = rows.filter((row) => !row.relrowsecurity).map((row) => row.relname);
  assert.deepEqual(open, [], `tables without row-level security: ${open.join(', ')}`);
  assert.ok(rows.length >= 10);
});

test('signed-out visitors cannot read any table or call any function', async () => {
  const tables = ['profiles', 'friendships', 'attempts', 'tests', 'shares', 'skill_scores', 'lesson_progress', 'review_items', 'tutor_messages', 'announcements', 'feedback'];
  for (const table of tables) {
    const error = await refused(as(db, null, `select 1 from public.${table} limit 1`));
    assert.equal(error.code, PERMISSION_DENIED, table);
  }
  const search = await refused(as(db, null, `select * from public.search_people('alice')`));
  assert.equal(search.code, PERMISSION_DENIED);
});

test('a profile is created at sign-up with a safe username', async () => {
  const profile = async (id) =>
    (await db.query('select username, display_name from public.profiles where id = $1', [id])).rows[0];
  assert.equal((await profile(ALICE)).username, 'alice');

  await addUser(db, DAVE, 'dave@example.test', { username: 'Dave Smith!' });
  assert.equal((await profile(DAVE)).username, 'davesmith');

  await addUser(db, EVE, 'eve@example.test', { username: 'alice' });
  assert.match((await profile(EVE)).username, /^alice_[0-9a-f]{4}$/);

  await addUser(db, FRANK, 'frank@example.test', { username: 'x' });
  assert.equal((await profile(FRANK)).username, 'learner');

  await addUser(db, GRACE, 'grace@example.test', { username: 'grace', display_name: 'G'.repeat(60) });
  assert.equal((await profile(GRACE)).display_name.length, 40);
});

test('people see and change only their own profile', async () => {
  const seen = await as(db, BOB, 'select id from public.profiles where id = $1', [ALICE]);
  assert.equal(seen.rows.length, 0);

  const edited = await as(db, BOB, "update public.profiles set display_name = 'hacked' where id = $1", [ALICE]);
  assert.equal(edited.affectedRows, 0);
  const own = await as(db, ALICE, 'select display_name from public.profiles where id = $1', [ALICE]);
  assert.equal(own.rows[0].display_name, 'Alice');

  const inserted = await refused(as(db, BOB, "insert into public.profiles (id, username) values ($1, 'mallory')", [CAROL]));
  assert.equal(inserted.code, PERMISSION_DENIED);

  const reassigned = await refused(as(db, ALICE, 'update public.profiles set id = $1 where id = $2', [BOB, ALICE]));
  assert.equal(reassigned.code, PERMISSION_DENIED);
});

test('the look is one of two values, and only its owner can change it', async () => {
  const chosen = await as(db, ALICE, "update public.profiles set ui_style = 'playful' where id = $1 returning ui_style", [ALICE]);
  assert.equal(chosen.rows[0].ui_style, 'playful');

  const unknown = await refused(as(db, ALICE, "update public.profiles set ui_style = 'neon' where id = $1", [ALICE]));
  assert.equal(unknown.code, CHECK_FAILED);

  const borrowed = await as(db, BOB, "update public.profiles set ui_style = 'classic' where id = $1", [ALICE]);
  assert.equal(borrowed.affectedRows, 0);
  const kept = await as(db, ALICE, 'select ui_style from public.profiles where id = $1', [ALICE]);
  assert.equal(kept.rows[0].ui_style, 'playful');
});

test('the tabs are one of three layouts, and only the owner can change them', async () => {
  const chosen = await as(db, ALICE, "update public.profiles set tab_layout = 'sidebar' where id = $1 returning tab_layout", [ALICE]);
  assert.equal(chosen.rows[0].tab_layout, 'sidebar');

  const unknown = await refused(as(db, ALICE, "update public.profiles set tab_layout = 'left' where id = $1", [ALICE]));
  assert.equal(unknown.code, CHECK_FAILED);

  const borrowed = await as(db, BOB, "update public.profiles set tab_layout = 'bottom' where id = $1", [ALICE]);
  assert.equal(borrowed.affectedRows, 0);
  const kept = await as(db, ALICE, 'select tab_layout from public.profiles where id = $1', [ALICE]);
  assert.equal(kept.rows[0].tab_layout, 'sidebar');
});

test('migration 0030 runs on a current database, and again, without changing the tabs already chosen', async () => {
  await db.exec(migration0030Sql);
  await db.exec(migration0030Sql);
  const kept = await as(db, ALICE, 'select tab_layout from public.profiles where id = $1', [ALICE]);
  assert.equal(kept.rows[0].tab_layout, 'sidebar');
});

test('each run keeps its XP, and XP is never negative', async () => {
  const saved = await as(
    db,
    ALICE,
    "insert into public.attempts (user_id, kind, ref_id, title, score_pct, xp, duration_s) values ($1, 'practice', 'flashcards', 'Flashcards', 80, 42, 60) returning xp",
    [ALICE],
  );
  assert.equal(saved.rows[0].xp, 42);

  const negative = await refused(
    as(db, ALICE, "insert into public.attempts (user_id, kind, ref_id, title, score_pct, xp, duration_s) values ($1, 'practice', 'flashcards', 'Flashcards', 80, -1, 60)", [ALICE]),
  );
  assert.equal(negative.code, CHECK_FAILED);
});

test('migration 0020 runs on a current database, and again, without changing what is there', async () => {
  await db.exec(migration0020Sql);
  await db.exec(migration0020Sql);
  const kept = await as(db, ALICE, 'select ui_style from public.profiles where id = $1', [ALICE]);
  assert.equal(kept.rows[0].ui_style, 'playful');
});

test('the league shows the caller and accepted friends, with their week of XP and nothing else', async () => {
  const OWNER = '88888888-8888-4888-8888-888888888888';
  const FRIEND = '99999999-9999-4999-8999-999999999999';
  const PENDING = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const STRANGER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  await addUser(db, OWNER, 'owner@example.test', { username: 'league_owner', display_name: 'Owner' });
  await addUser(db, FRIEND, 'friend@example.test', { username: 'league_friend', display_name: 'Friend' });
  await addUser(db, PENDING, 'pending@example.test', { username: 'league_pending', display_name: 'Pending' });
  await addUser(db, STRANGER, 'stranger@example.test', { username: 'league_stranger', display_name: 'Stranger' });
  await db.query("insert into public.friendships (requester_id, addressee_id, status) values ($1, $2, 'accepted')", [OWNER, FRIEND]);
  await db.query('insert into public.friendships (requester_id, addressee_id) values ($1, $2)', [OWNER, PENDING]);
  const run = (user, xp, when) =>
    db.query(
      `insert into public.attempts (user_id, kind, ref_id, title, score_pct, xp, duration_s, created_at)
       values ($1, 'practice', 'x', 'X', 50, $2, 60, ${when})`,
      [user, xp],
    );
  await run(OWNER, 30, 'now()');
  await run(OWNER, 20, "now() - interval '20 days'");
  await run(FRIEND, 45, 'now()');
  await run(PENDING, 99, 'now()');
  await run(STRANGER, 99, 'now()');

  const rows = (await as(db, OWNER, 'select user_id, week_xp from public.friends_week_xp(7)')).rows;
  const ids = rows.map((row) => row.user_id);
  assert.ok(ids.includes(OWNER) && ids.includes(FRIEND), 'the caller and the accepted friend are listed');
  assert.ok(!ids.includes(PENDING) && !ids.includes(STRANGER), 'a pending request and a stranger are not listed');
  assert.equal(rows.find((row) => row.user_id === OWNER).week_xp, 30, 'runs older than the window are left out');
  assert.equal(rows.find((row) => row.user_id === FRIEND).week_xp, 45);

  const signedOut = await refused(as(db, null, 'select * from public.friends_week_xp(7)'));
  assert.equal(signedOut.code, PERMISSION_DENIED, 'the league cannot be read without signing in');
});

test('migration 0021 runs on a current database, and again, without changing what is there', async () => {
  await db.exec(migration0021Sql);
  await db.exec(migration0021Sql);
  const rows = (await as(db, ALICE, 'select user_id from public.friends_week_xp(7)')).rows;
  assert.ok(rows.some((row) => row.user_id === ALICE), 'the caller is still listed');
});

test('decks and cards belong to their owner: nobody else sees, changes or adds to them', async () => {
  const deck = await as(db, ALICE, "insert into public.decks (owner_id, title) values ($1, 'Travel words') returning id", [ALICE]);
  const deckId = deck.rows[0].id;
  await as(db, ALICE, "insert into public.cards (deck_id, owner_id, front, back) values ($1, $2, 'gate', 'porta de embarque')", [deckId, ALICE]);

  const seen = await as(db, BOB, 'select id from public.decks where id = $1', [deckId]);
  assert.equal(seen.rows.length, 0, 'another person cannot see the deck');
  const cardsSeen = await as(db, BOB, 'select id from public.cards where deck_id = $1', [deckId]);
  assert.equal(cardsSeen.rows.length, 0, 'another person cannot see the cards');

  const edited = await as(db, BOB, "update public.decks set title = 'hacked' where id = $1", [deckId]);
  assert.equal(edited.affectedRows, 0);

  const stolen = await refused(as(db, BOB, "insert into public.decks (owner_id, title) values ($1, 'mine')", [ALICE]));
  assert.equal(stolen.code, PERMISSION_DENIED, 'a deck cannot be made for someone else');
  const intruder = await refused(as(db, BOB, "insert into public.cards (deck_id, owner_id, front, back) values ($1, $2, 'x', 'y')", [deckId, BOB]));
  assert.equal(intruder.code, PERMISSION_DENIED, 'a card cannot go into a deck of another person');
});

test('a card has a front and a back, and its grades stay in range', async () => {
  const deck = await as(db, ALICE, "select id from public.decks where owner_id = $1 limit 1", [ALICE]);
  const deckId = deck.rows[0].id;
  const empty = await refused(as(db, ALICE, "insert into public.cards (deck_id, owner_id, front, back) values ($1, $2, '', 'y')", [deckId, ALICE]));
  assert.equal(empty.code, CHECK_FAILED);
  const ease = await refused(as(db, ALICE, "insert into public.cards (deck_id, owner_id, front, back, ease) values ($1, $2, 'x', 'y', 5)", [deckId, ALICE]));
  assert.equal(ease.code, CHECK_FAILED);
  const state = await refused(as(db, ALICE, "insert into public.cards (deck_id, owner_id, front, back, state) values ($1, $2, 'x', 'y', 'mastered')", [deckId, ALICE]));
  assert.equal(state.code, CHECK_FAILED);
});

test('decks are limited to 100 per person, and deleting a deck deletes its cards', async () => {
  await as(db, CAROL, "insert into public.decks (owner_id, title) select $1, 'deck ' || g from generate_series(1, 100) g", [CAROL]);
  const over = await refused(as(db, CAROL, "insert into public.decks (owner_id, title) values ($1, 'one too many')", [CAROL]));
  assert.equal(over.code, QUOTA_REACHED);

  const own = await as(db, CAROL, 'select id from public.decks where owner_id = $1 limit 1', [CAROL]);
  const first = own.rows[0].id;
  await as(db, CAROL, "insert into public.cards (deck_id, owner_id, front, back) values ($1, $2, 'a', 'b')", [first, CAROL]);
  await as(db, CAROL, 'delete from public.decks where id = $1', [first]);
  const left = await as(db, CAROL, 'select id from public.cards where deck_id = $1', [first]);
  assert.equal(left.rows.length, 0, 'the cards go with their deck');
});

test('migration 0022 runs on a current database, and again, without changing what is there', async () => {
  await db.exec(migration0022Sql);
  await db.exec(migration0022Sql);
  const kept = await as(db, CAROL, 'select count(*)::int as total from public.decks where owner_id = $1', [CAROL]);
  assert.equal(kept.rows[0].total, 99, 'the decks are still there after the second run');
});

test('XP never goes down, and streak stays in range', async () => {
  await as(db, ALICE, 'update public.profiles set xp = 50 where id = $1', [ALICE]);
  await as(db, ALICE, 'update public.profiles set xp = 10 where id = $1', [ALICE]);
  const xp = await as(db, ALICE, 'select xp from public.profiles where id = $1', [ALICE]);
  assert.equal(xp.rows[0].xp, 50);

  const streak = await refused(as(db, ALICE, 'update public.profiles set streak = 40000 where id = $1', [ALICE]));
  assert.equal(streak.code, CHECK_FAILED);
});

test('a profile picture can only point at your own file, with its time', async () => {
  const someoneElse = await refused(
    as(db, ALICE, 'update public.profiles set avatar_path = $1, avatar_updated_at = now() where id = $2', [`${BOB}/avatar.webp`, ALICE]),
  );
  assert.equal(someoneElse.code, CHECK_FAILED);

  const withoutTime = await refused(
    as(db, ALICE, 'update public.profiles set avatar_path = $1 where id = $2', [`${ALICE}/avatar.webp`, ALICE]),
  );
  assert.equal(withoutTime.code, CHECK_FAILED);

  await as(db, ALICE, 'update public.profiles set avatar_path = $1, avatar_updated_at = now() where id = $2', [`${ALICE}/avatar.webp`, ALICE]);
});

test('friend requests cannot be forged, self-addressed, or accepted by others', async () => {
  await as(db, BOB, 'insert into public.friendships (requester_id, addressee_id) values ($1, $2)', [BOB, ALICE]);

  const forged = await refused(as(db, CAROL, 'insert into public.friendships (requester_id, addressee_id) values ($1, $2)', [BOB, ALICE]));
  assert.equal(forged.code, PERMISSION_DENIED);

  const self = await refused(as(db, BOB, 'insert into public.friendships (requester_id, addressee_id) values ($1, $1)', [BOB]));
  assert.equal(self.code, CHECK_FAILED);

  const stranger = await as(db, CAROL, "update public.friendships set status = 'accepted' where requester_id = $1", [BOB]);
  assert.equal(stranger.affectedRows, 0);

  const hijack = await refused(as(db, ALICE, 'update public.friendships set requester_id = $1 where requester_id = $2', [CAROL, BOB]));
  assert.equal(hijack.code, PERMISSION_DENIED);

  await as(
    db,
    ALICE,
    "update public.friendships set status = 'accepted', responded_at = now() where requester_id = $1 and addressee_id = $2",
    [BOB, ALICE],
  );
  const carolSees = await as(db, CAROL, 'select id from public.friendships');
  assert.equal(carolSees.rows.length, 0);
});

test('search finds people by username, needs three letters, and never returns the caller or XP', async () => {
  const short = await as(db, CAROL, "select * from public.search_people('bo')");
  assert.equal(short.rows.length, 0);

  const found = await as(db, CAROL, "select * from public.search_people('bob')");
  assert.ok(found.rows.some((row) => row.username === 'bob'));
  assert.equal('xp' in found.rows[0], false);

  const own = await as(db, BOB, "select * from public.search_people('bob')");
  assert.equal(own.rows.filter((row) => row.username === 'bob').length, 0);
});

test('list_friends shows XP only for accepted friends', async () => {
  await as(db, BOB, 'insert into public.friendships (requester_id, addressee_id) values ($1, $2)', [BOB, CAROL]);
  const rows = (await as(db, BOB, 'select status, xp from public.list_friends()')).rows;
  const accepted = rows.find((row) => row.status === 'accepted');
  const pending = rows.find((row) => row.status === 'pending');
  assert.equal(typeof accepted.xp, 'number');
  assert.equal(pending.xp, null);
});

test('shares reach only friends, and only items the sender owns', async () => {
  const mine = await as(
    db,
    ALICE,
    `insert into public.attempts (user_id, kind, ref_id, title, score_pct, predicted, skills, answers, duration_s)
     values ($1, 'diagnostic', 'd1', 'Diagnostic', 70, 84, '{"reading": 70}', '[]', 900) returning id`,
    [ALICE],
  );
  const attemptId = mine.rows[0].id;
  const theirs = await as(
    db,
    BOB,
    `insert into public.attempts (user_id, kind, title, score_pct) values ($1, 'practice', 'Bob practice', 40) returning id`,
    [BOB],
  );
  const bobAttemptId = theirs.rows[0].id;

  const toStranger = await refused(
    as(db, ALICE, "insert into public.shares (sender_id, recipient_id, kind, attempt_id, note) values ($1, $2, 'result', $3, 'hi')", [ALICE, CAROL, attemptId]),
  );
  assert.equal(toStranger.code, PERMISSION_DENIED);

  const notMine = await refused(
    as(db, ALICE, "insert into public.shares (sender_id, recipient_id, kind, attempt_id) values ($1, $2, 'result', $3)", [ALICE, BOB, bobAttemptId]),
  );
  assert.equal(notMine.code, PERMISSION_DENIED);

  await as(
    db,
    ALICE,
    "insert into public.shares (sender_id, recipient_id, kind, attempt_id, note) values ($1, $2, 'result', $3, 'Check this')",
    [ALICE, BOB, attemptId],
  );

  assert.equal((await as(db, BOB, 'select id from public.attempts where id = $1', [attemptId])).rows.length, 1);
  assert.equal((await as(db, CAROL, 'select id from public.attempts where id = $1', [attemptId])).rows.length, 0);

  const inbox = await as(db, BOB, 'select kind, note, direction from public.list_shares()');
  assert.equal(inbox.rows.length, 1);
  assert.equal(inbox.rows[0].note, 'Check this');
  assert.equal(inbox.rows[0].direction, 'received');
});

test('a recipient can mark a share seen, but cannot re-point it or edit the note', async () => {
  const seen = await as(db, BOB, 'update public.shares set seen = true where recipient_id = $1', [BOB]);
  assert.equal(seen.affectedRows, 1);

  const attempts = await as(db, ALICE, 'select id from public.attempts where user_id = $1 limit 1', [ALICE]);
  const otherAttempt = await as(
    db,
    ALICE,
    "insert into public.attempts (user_id, kind, title, score_pct) values ($1, 'practice', 'Second', 60) returning id",
    [ALICE],
  );
  assert.ok(attempts.rows.length > 0 && otherAttempt.rows.length === 1);

  const repoint = await refused(as(db, BOB, 'update public.shares set attempt_id = $1 where recipient_id = $2', [otherAttempt.rows[0].id, BOB]));
  assert.equal(repoint.code, PERMISSION_DENIED);

  const editNote = await refused(as(db, BOB, "update public.shares set note = 'changed' where recipient_id = $1", [BOB]));
  assert.equal(editNote.code, PERMISSION_DENIED);
});

test('private study data stays private to its owner', async () => {
  await as(db, ALICE, "insert into public.tests (owner_id, title, content) values ($1, 'Set', '{\"passages\": [], \"questions\": []}')", [ALICE]);
  await as(db, ALICE, "insert into public.lesson_progress (user_id, lesson_id, stars) values ($1, 'u1-l1', 2)", [ALICE]);
  await as(db, ALICE, "insert into public.review_items (user_id, item_key, skill, payload, due_at) values ($1, 'k1', 'reading', '{\"question\": {}}', now())", [ALICE]);
  await as(db, ALICE, "insert into public.tutor_messages (user_id, role, content) values ($1, 'user', 'hello')", [ALICE]);
  await as(db, ALICE, "insert into public.skill_scores (user_id, skill, score) values ($1, 'reading', 60)", [ALICE]);

  for (const table of ['tests', 'lesson_progress', 'review_items', 'tutor_messages', 'skill_scores']) {
    const rows = await as(db, BOB, `select 1 from public.${table}`);
    assert.equal(rows.rows.length, 0, table);
  }
  const edited = await as(db, BOB, "update public.lesson_progress set stars = 0 where user_id = $1", [ALICE]);
  assert.equal(edited.affectedRows, 0);
});

test('sizes and formats are limited', async () => {
  const longTitle = await refused(
    as(db, ALICE, "insert into public.attempts (user_id, kind, title, score_pct, answers) values ($1, 'practice', $2, 50, '[]')", [ALICE, 'x'.repeat(201)]),
  );
  assert.equal(longTitle.code, CHECK_FAILED);

  const bigAnswers = await refused(
    as(db, ALICE, "insert into public.attempts (user_id, kind, title, score_pct, answers) values ($1, 'practice', 'T', 50, $2)", [ALICE, JSON.stringify(['x'.repeat(270000)])]),
  );
  assert.equal(bigAnswers.code, CHECK_FAILED);

  // A coach message keeps up to 24000 characters (migration 0012), so one character more is refused.
  const longTutor = await refused(as(db, ALICE, "insert into public.tutor_messages (user_id, role, content) values ($1, 'user', $2)", [ALICE, 'x'.repeat(24001)]));
  assert.equal(longTutor.code, CHECK_FAILED);

  const notAnObject = await refused(as(db, ALICE, "insert into public.tests (owner_id, title, content) values ($1, 'T', '[]')", [ALICE]));
  assert.equal(notAnObject.code, CHECK_FAILED);

  const bigReview = await refused(
    as(db, ALICE, "insert into public.review_items (user_id, item_key, skill, payload, due_at) values ($1, 'big', 'reading', $2, now())", [ALICE, JSON.stringify({ text: 'x'.repeat(70000) })]),
  );
  assert.equal(bigReview.code, CHECK_FAILED);

  const unsafeLink = await refused(db.query("insert into public.announcements (kind, title, cta_url) values ('news', 'Hi', 'javascript:alert(1)')"));
  assert.equal(unsafeLink.code, CHECK_FAILED);
  const plainHttp = await refused(db.query("insert into public.announcements (kind, title, image_url) values ('banner', 'Hi', 'http://example.test/a.png')"));
  assert.equal(plainHttp.code, CHECK_FAILED);
});

test('announcements: signed-in people read published rows only, and cannot write', async () => {
  await db.query("insert into public.announcements (kind, title, body, published) values ('banner', 'Draft banner', 'Not yet', false)");
  const visible = await as(db, ALICE, 'select title from public.announcements');
  assert.equal(visible.rows.some((row) => row.title === 'Draft banner'), false);
  assert.equal(visible.rows.some((row) => row.title === 'Danna 0.2.0'), true);

  const write = await refused(as(db, ALICE, "insert into public.announcements (kind, title) values ('news', 'Mine')"));
  assert.equal(write.code, PERMISSION_DENIED);
});

test('functions: only signed-in people can run the app functions', async () => {
  const check = async (role, signature) =>
    (await db.query('select has_function_privilege($1, $2, $3) as ok', [role, signature, 'execute'])).rows[0].ok;

  assert.equal(await check('anon', 'public.search_people(text)'), false);
  assert.equal(await check('authenticated', 'public.search_people(text)'), true);
  assert.equal(await check('anon', 'public.list_friends()'), false);
  assert.equal(await check('authenticated', 'public.list_shares()'), true);
  assert.equal(await check('anon', 'public.are_friends(uuid,uuid)'), false);
  assert.equal(await check('authenticated', 'public.are_friends(uuid,uuid)'), true);
  assert.equal(await check('authenticated', 'public.handle_new_user()'), false);
  assert.equal(await check('authenticated', 'public.enforce_quota()'), false);
});

test('table and column privileges match what the app does', async () => {
  const table = async (role, name, privilege) =>
    (await db.query('select has_table_privilege($1, $2, $3) as ok', [role, name, privilege])).rows[0].ok;
  const column = async (role, name, col, privilege) =>
    (await db.query('select has_column_privilege($1, $2, $3, $4) as ok', [role, name, col, privilege])).rows[0].ok;

  assert.equal(await table('anon', 'public.profiles', 'SELECT'), false);
  assert.equal(await table('authenticated', 'public.profiles', 'DELETE'), false);
  assert.equal(await column('authenticated', 'public.profiles', 'id', 'UPDATE'), false);
  assert.equal(await column('authenticated', 'public.profiles', 'xp', 'UPDATE'), true);
  assert.equal(await column('authenticated', 'public.profiles', 'ui_style', 'UPDATE'), true);
  assert.equal(await column('authenticated', 'public.profiles', 'tab_layout', 'UPDATE'), true);
  assert.equal(await column('authenticated', 'public.shares', 'attempt_id', 'UPDATE'), false);
  assert.equal(await column('authenticated', 'public.shares', 'seen', 'UPDATE'), true);
  assert.equal(await column('authenticated', 'public.friendships', 'requester_id', 'UPDATE'), false);
  assert.equal(await table('authenticated', 'public.announcements', 'INSERT'), false);
});

test('row quotas are enforced, also for people who cannot run the counting function', async () => {
  // The same trigger the real tables use, with a limit of two rows.
  await db.exec(`
    create table public.quota_probe (owner_id uuid not null);
    create trigger quota_probe_limit before insert on public.quota_probe
      for each row execute function public.enforce_quota('owner_id', '2');
    grant insert on public.quota_probe to authenticated;`);
  await as(db, ALICE, 'insert into public.quota_probe (owner_id) values ($1)', [ALICE]);
  await as(db, ALICE, 'insert into public.quota_probe (owner_id) values ($1)', [ALICE]);
  const over = await refused(as(db, ALICE, 'insert into public.quota_probe (owner_id) values ($1)', [ALICE]));
  assert.equal(over.code, QUOTA_REACHED);
});

test('profile pictures are private: the owner writes, friends look, everyone else is refused', async () => {
  const bucket = (await db.query("select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'avatars'")).rows[0];
  assert.equal(bucket.public, false);
  assert.equal(bucket.file_size_limit, 307200);
  assert.deepEqual(bucket.allowed_mime_types, ['image/webp']);

  await as(db, ALICE, "insert into storage.objects (bucket_id, name, owner) values ('avatars', $1, $2)", [`${ALICE}/avatar.webp`, ALICE]);

  const onBehalf = await refused(as(db, ALICE, "insert into storage.objects (bucket_id, name, owner) values ('avatars', $1, $2)", [`${BOB}/avatar.webp`, ALICE]));
  assert.equal(onBehalf.code, PERMISSION_DENIED);
  const extraFile = await refused(as(db, ALICE, "insert into storage.objects (bucket_id, name, owner) values ('avatars', $1, $2)", [`${ALICE}/other.webp`, ALICE]));
  assert.equal(extraFile.code, PERMISSION_DENIED);

  const friendSees = await as(db, BOB, "select name from storage.objects where bucket_id = 'avatars'");
  assert.equal(friendSees.rows.length, 1);
  const strangerSees = await as(db, CAROL, "select name from storage.objects where bucket_id = 'avatars'");
  assert.equal(strangerSees.rows.length, 0);
  const anonymousSees = await refused(as(db, null, "select name from storage.objects where bucket_id = 'avatars'"));
  assert.equal(anonymousSees.code, PERMISSION_DENIED);

  const replaced = await as(db, ALICE, "update storage.objects set owner = $1 where bucket_id = 'avatars' and name = $2", [ALICE, `${ALICE}/avatar.webp`]);
  assert.equal(replaced.affectedRows, 1);
  const friendReplace = await as(db, BOB, "update storage.objects set owner = $1 where bucket_id = 'avatars' and name = $2", [BOB, `${ALICE}/avatar.webp`]);
  assert.equal(friendReplace.affectedRows, 0);
});

test('profile banners are private too: the owner writes, friends look once the profile points at it, everyone else is refused', async () => {
  const bucket = (await db.query("select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'profile-banners'")).rows[0];
  assert.equal(bucket.public, false);
  assert.equal(bucket.file_size_limit, 491520);
  assert.deepEqual(bucket.allowed_mime_types, ['image/webp']);

  await as(db, ALICE, "insert into storage.objects (bucket_id, name, owner) values ('profile-banners', $1, $2)", [`${ALICE}/banner.webp`, ALICE]);
  const onBehalf = await refused(as(db, ALICE, "insert into storage.objects (bucket_id, name, owner) values ('profile-banners', $1, $2)", [`${BOB}/banner.webp`, ALICE]));
  assert.equal(onBehalf.code, PERMISSION_DENIED);
  const extraFile = await refused(as(db, ALICE, "insert into storage.objects (bucket_id, name, owner) values ('profile-banners', $1, $2)", [`${ALICE}/other.webp`, ALICE]));
  assert.equal(extraFile.code, PERMISSION_DENIED);

  // A banner is shown to others only once the profile points at it, and only at the owner's own file.
  assert.equal((await as(db, BOB, "select name from storage.objects where bucket_id = 'profile-banners'")).rows.length, 0);
  const borrowed = await refused(as(db, ALICE, 'update public.profiles set banner_path = $1, banner_updated_at = now() where id = $2', [`${BOB}/banner.webp`, ALICE]));
  assert.equal(borrowed.code, CHECK_FAILED);
  await as(db, ALICE, 'update public.profiles set banner_path = $1, banner_updated_at = now() where id = $2', [`${ALICE}/banner.webp`, ALICE]);

  const friendSees = await as(db, BOB, "select name from storage.objects where bucket_id = 'profile-banners'");
  assert.equal(friendSees.rows.length, 1, 'a friend sees the banner');
  const friendBanner = (await as(db, BOB, 'select banner_path, banner_updated_at from public.list_friends() where id = $1', [ALICE])).rows[0];
  assert.equal(friendBanner.banner_path, `${ALICE}/banner.webp`, 'the friends list gives the banner path');
  assert.equal((await as(db, CAROL, "select name from storage.objects where bucket_id = 'profile-banners'")).rows.length, 0, 'a stranger does not');
  const anonymousSees = await refused(as(db, null, "select name from storage.objects where bucket_id = 'profile-banners'"));
  assert.equal(anonymousSees.code, PERMISSION_DENIED);

  const friendReplace = await as(db, BOB, "update storage.objects set owner = $1 where bucket_id = 'profile-banners' and name = $2", [BOB, `${ALICE}/banner.webp`]);
  assert.equal(friendReplace.affectedRows, 0, 'a friend cannot change the banner');
});

test('migration 0006 runs on a current database, and again, without changing what is there', async () => {
  await db.exec(migrationSql);
  await db.exec(migrationSql);
  assert.equal((await db.query("select count(*)::int as n from public.announcements where version = '0.7.0'")).rows[0].n, 1, 'one note for 0.7.0');
  assert.equal((await db.query("select id from storage.buckets where id = 'profile-banners'")).rows.length, 1, 'the banner bucket is there');
  assert.equal((await as(db, ALICE, 'select banner_path from public.profiles where id = $1', [ALICE])).rows.length, 1, 'the profile still has its banner columns');
});

test('unfriending ends access to shared results and to profile pictures', async () => {
  const visible = (await as(db, BOB, "select name from storage.objects where bucket_id = 'avatars'")).rows.length;
  assert.equal(visible, 1, 'friends can see the picture before unfriending');
  assert.equal((await as(db, BOB, "select name from storage.objects where bucket_id = 'profile-banners'")).rows.length, 1, 'and the banner');

  await as(db, ALICE, 'delete from public.friendships where requester_id = $1 and addressee_id = $2 or requester_id = $2 and addressee_id = $1', [ALICE, BOB]);

  const sharedAttempt = (await as(db, BOB, 'select id from public.attempts where user_id = $1', [ALICE])).rows;
  assert.equal(sharedAttempt.length, 0);
  assert.equal((await as(db, BOB, 'select id from public.list_shares()')).rows.length, 0);
  assert.equal((await as(db, BOB, "select name from storage.objects where bucket_id = 'avatars'")).rows.length, 0);
  assert.equal((await as(db, BOB, "select name from storage.objects where bucket_id = 'profile-banners'")).rows.length, 0, 'and the banner');
});

test('an existing version 1 database upgrades in place, keeps its data, and can be upgraded twice', async () => {
  const upgrade = await newDatabase();
  await upgrade.exec(legacySql);
  await addUser(upgrade, ALICE, 'alice@example.test', { username: 'alice', display_name: 'Alice' });
  await addUser(upgrade, BOB, 'bob@example.test', { username: 'bob', display_name: 'Bob' });
  await upgrade.query("insert into public.attempts (user_id, kind, title, score_pct) values ($1, 'diagnostic', 'Diagnostic', 70)", [ALICE]);
  await upgrade.query("insert into public.friendships (requester_id, addressee_id, status) values ($1, $2, 'accepted')", [ALICE, BOB]);

  await upgrade.exec(schemaSql);
  const kept = (await upgrade.query('select count(*)::int as n from public.attempts')).rows[0].n;
  assert.equal(kept, 1);
  const friends = (await upgrade.query("select count(*)::int as n from public.friendships where status = 'accepted'")).rows[0].n;
  assert.equal(friends, 1);

  const oldSharing = (
    await upgrade.query(
      "select policyname from pg_policies where schemaname = 'public' and policyname in ('attempts: shared with me', 'tests: shared with me')",
    )
  ).rows;
  assert.deepEqual(oldSharing, [], 'version 1 sharing rules must be gone');

  const newColumns = (
    await upgrade.query(
      "select column_name from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name in ('avatar_path', 'avatar_updated_at')",
    )
  ).rows;
  assert.equal(newColumns.length, 2);

  // Learners from the TOEFL-only app keep the TOEFL track. Profiles created from now on start as General English.
  const oldGoals = (await upgrade.query('select goal from public.profiles where id in ($1, $2) order by id', [ALICE, BOB])).rows;
  assert.deepEqual(
    oldGoals.map((row) => row.goal),
    ['toefl', 'toefl'],
  );
  await addUser(upgrade, CAROL, 'carol@example.test', { username: 'carol', display_name: 'Carol' });
  const newGoal = (await upgrade.query('select goal from public.profiles where id = $1', [CAROL])).rows[0].goal;
  assert.equal(newGoal, 'english');
  await upgrade.query("update public.profiles set level = 'A1' where id = $1", [ALICE]);
  await assert.rejects(upgrade.query("update public.profiles set goal = 'other' where id = $1", [ALICE]));

  await upgrade.exec(schemaSql);
  const again = (await upgrade.query('select count(*)::int as n from public.attempts')).rows[0].n;
  assert.equal(again, 1);
  const stillToefl = (await upgrade.query('select goal from public.profiles where id in ($1, $2) order by id', [ALICE, BOB])).rows;
  assert.deepEqual(
    stillToefl.map((row) => row.goal),
    ['toefl', 'toefl'],
  );
  await upgrade.close();
});

test('my library is private: only its owner can read or change it', async () => {
  await as(db, ALICE, "insert into public.library_links (user_id, url, title, platform, category) values ($1, 'https://youtu.be/abc', 'Listening', 'youtube', 'Listening')", [ALICE]);
  await as(db, ALICE, "insert into public.library_files (user_id, name, kind, mime_type, size_bytes, storage_path, extracted_text) values ($1, 'Unit.md', 'md', 'text/markdown', 10, $2, 'Hello')", [ALICE, `${ALICE}/doc.md`]);

  assert.equal((await as(db, BOB, 'select id from public.library_links')).rows.length, 0);
  assert.equal((await as(db, BOB, 'select id from public.library_files')).rows.length, 0);
  const changed = await as(db, BOB, "update public.library_files set name = 'x' where user_id = $1", [ALICE]);
  assert.equal(changed.affectedRows, 0);
  const anonymous = await refused(as(db, null, 'select id from public.library_files'));
  assert.equal(anonymous.code, PERMISSION_DENIED);
});

test('a library row belongs to the caller, uses https, and points into the owner folder', async () => {
  const otherOwner = await refused(as(db, BOB, "insert into public.library_links (user_id, url) values ($1, 'https://example.org/a')", [ALICE]));
  assert.equal(otherOwner.code, PERMISSION_DENIED);

  const plainHttp = await refused(as(db, BOB, "insert into public.library_links (user_id, url) values ($1, 'http://example.org/a')", [BOB]));
  assert.equal(plainHttp.code, CHECK_FAILED);

  const wrongFolder = await refused(
    as(db, BOB, "insert into public.library_files (user_id, name, kind, mime_type, size_bytes, storage_path) values ($1, 'x.md', 'md', 'text/markdown', 1, $2)", [BOB, `${ALICE}/x.md`]),
  );
  assert.equal(wrongFolder.code, CHECK_FAILED);
});

test('library bucket: private, 20 MB limit, three file types, and each person writes only to their own folder', async () => {
  const bucket = (await db.query("select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'library'")).rows[0];
  assert.equal(bucket.public, false);
  assert.equal(bucket.file_size_limit, 20971520);
  assert.deepEqual([...bucket.allowed_mime_types].sort(), ['application/pdf', 'text/markdown', 'text/plain']);

  await as(db, ALICE, "insert into storage.objects (bucket_id, name, owner) values ('library', $1, $2)", [`${ALICE}/doc.md`, ALICE]);
  const intrude = await refused(as(db, BOB, "insert into storage.objects (bucket_id, name, owner) values ('library', $1, $2)", [`${ALICE}/other.md`, BOB]));
  assert.equal(intrude.code, PERMISSION_DENIED);
  assert.equal((await as(db, BOB, "select name from storage.objects where bucket_id = 'library'")).rows.length, 0);
});

test('coach chats belong to their owner, their names and file lists are limited, and deleting a chat deletes its messages', async () => {
  const chat = (await as(db, ALICE, "insert into public.tutor_chats (user_id, title) values ($1, 'Verb tenses') returning id", [ALICE])).rows[0];
  await as(
    db,
    ALICE,
    "insert into public.tutor_messages (user_id, chat_id, role, content, attachments) values ($1, $2, 'user', 'hello', '[{\"name\": \"notes.pdf\", \"kind\": \"document\", \"size\": 42}]')",
    [ALICE, chat.id],
  );

  assert.equal((await as(db, BOB, 'select 1 from public.tutor_chats')).rows.length, 0, 'other people cannot see a chat');
  assert.equal((await as(db, BOB, 'select 1 from public.tutor_messages where chat_id = $1', [chat.id])).rows.length, 0);
  const renamed = await as(db, BOB, 'update public.tutor_chats set title = $2 where id = $1', [chat.id, 'Mine now']);
  assert.equal(renamed.affectedRows, 0, 'nor rename it');

  const longName = await refused(as(db, ALICE, 'insert into public.tutor_chats (user_id, title) values ($1, $2)', [ALICE, 'x'.repeat(121)]));
  assert.equal(longName.code, CHECK_FAILED, 'a name is at most 120 characters');
  const manyFiles = Array.from({ length: 200 }, (_, index) => ({ name: `file-${index}-${'n'.repeat(40)}.pdf`, kind: 'document', size: 1 }));
  const bigList = await refused(
    as(db, ALICE, "insert into public.tutor_messages (user_id, chat_id, role, content, attachments) values ($1, $2, 'user', 'x', $3)", [
      ALICE,
      chat.id,
      JSON.stringify(manyFiles),
    ]),
  );
  assert.equal(bigList.code, CHECK_FAILED, 'the list of file names has a size limit');

  await as(db, ALICE, 'delete from public.tutor_chats where id = $1', [chat.id]);
  assert.equal((await as(db, ALICE, 'select 1 from public.tutor_messages where chat_id = $1', [chat.id])).rows.length, 0, 'its messages go with it');
});

test('AI keys are private: only the owner reads, adds, changes or removes a sealed key', async () => {
  await as(db, ALICE, "insert into public.ai_keys (user_id, provider, sealed, masked) values ($1, 'openai', $2, 'sk-proj…abcd')", [ALICE, 'c2VhbGVkLXRleHQtZm9yLWFsaWNlLWtleQ==']);

  assert.equal((await as(db, BOB, 'select provider from public.ai_keys')).rows.length, 0, 'other people see no keys');
  const changed = await as(db, BOB, "update public.ai_keys set masked = 'x' where user_id = $1", [ALICE]);
  assert.equal(changed.affectedRows, 0, 'other people cannot change a key');
  const removed = await as(db, BOB, 'delete from public.ai_keys where user_id = $1', [ALICE]);
  assert.equal(removed.affectedRows, 0, 'other people cannot remove a key');
  assert.equal((await as(db, ALICE, 'select provider from public.ai_keys')).rows.length, 1, 'the owner still has the key');
  const anonymous = await refused(as(db, null, 'select provider from public.ai_keys'));
  assert.equal(anonymous.code, PERMISSION_DENIED);
});

test('an AI key row belongs to its owner, names a known provider, and holds sealed text of a real size', async () => {
  const otherOwner = await refused(
    as(db, BOB, "insert into public.ai_keys (user_id, provider, sealed, masked) values ($1, 'openai', $2, 'sk-…abcd')", [ALICE, 'c2VhbGVkLWtleS1ieS1ib2I=']),
  );
  assert.equal(otherOwner.code, PERMISSION_DENIED);

  const unknownProvider = await refused(
    as(db, BOB, "insert into public.ai_keys (user_id, provider, sealed, masked) values ($1, 'unknown', $2, 'x')", [BOB, 'c2VhbGVkLWtleS1ieS1ib2I=']),
  );
  assert.equal(unknownProvider.code, CHECK_FAILED);

  const tooShort = await refused(as(db, BOB, "insert into public.ai_keys (user_id, provider, sealed, masked) values ($1, 'openai', 'short', 'x')", [BOB]));
  assert.equal(tooShort.code, CHECK_FAILED);
});

test('the salt for the key sits on the profile: its owner sets it, and it has a size limit', async () => {
  await as(db, ALICE, 'update public.profiles set ai_salt = $2 where id = $1', [ALICE, 'AAAAAAAAAAAAAAAAAAAAAA==']);
  assert.equal((await as(db, ALICE, 'select ai_salt from public.profiles where id = $1', [ALICE])).rows[0].ai_salt, 'AAAAAAAAAAAAAAAAAAAAAA==');

  const other = await as(db, BOB, 'update public.profiles set ai_salt = $2 where id = $1', [ALICE, 'BBBBBBBBBBBBBBBBBBBBBB==']);
  assert.equal(other.affectedRows, 0, 'other people cannot set it');

  const tooLong = await refused(as(db, ALICE, 'update public.profiles set ai_salt = $2 where id = $1', [ALICE, 'A'.repeat(70)]));
  assert.equal(tooLong.code, CHECK_FAILED);
});

test('migration 0007 runs on a current database, and again, without changing the keys already saved', async () => {
  await as(db, ALICE, "insert into public.ai_keys (user_id, provider, sealed, masked) values ($1, 'anthropic', $2, 'sk-ant…wxyz')", [ALICE, 'c2VhbGVkLWFudGhyb3BpYy1rZXk=']);
  await db.exec(migration0007Sql);
  await db.exec(migration0007Sql);
  assert.equal(
    (await as(db, ALICE, "select masked from public.ai_keys where provider = 'anthropic'")).rows[0].masked,
    'sk-ant…wxyz',
    'the saved key is untouched',
  );
});

test('feedback: a signed-in person sends their own message, with a rating from 1 to 5 and a comment of up to 1000 characters', async () => {
  await as(db, ALICE, 'insert into public.feedback (user_id, rating, comment, app_version) values ($1, 5, $2, $3)', [ALICE, 'Clear lessons', '0.9.0']);
  // Bob has no message yet, so these checks are about the values, not about the hourly limit.
  const rating = await refused(as(db, BOB, 'insert into public.feedback (user_id, rating) values ($1, 6)', [BOB]));
  assert.equal(rating.code, CHECK_FAILED);
  const comment = await refused(as(db, BOB, 'insert into public.feedback (user_id, rating, comment) values ($1, 3, $2)', [BOB, 'x'.repeat(1001)]));
  assert.equal(comment.code, CHECK_FAILED);
});

test('feedback: nobody reads it through the app, changes it, or sends it for someone else', async () => {
  const forOther = await refused(as(db, BOB, 'insert into public.feedback (user_id, rating) values ($1, 4)', [ALICE]));
  assert.equal(forOther.code, PERMISSION_DENIED);
  const anonymous = await refused(as(db, null, 'insert into public.feedback (user_id, rating) values ($1, 4)', [BOB]));
  assert.equal(anonymous.code, PERMISSION_DENIED);
  assert.equal((await refused(as(db, ALICE, 'select id from public.feedback'))).code, PERMISSION_DENIED);
  assert.equal((await refused(as(db, ALICE, 'update public.feedback set rating = 1'))).code, PERMISSION_DENIED);
  assert.equal((await refused(as(db, ALICE, 'delete from public.feedback'))).code, PERMISSION_DENIED);
});

test('feedback: an account keeps up to 50 messages, and the limit holds', async () => {
  // Alice has one message from the test above, sent a moment ago. The others are older, so the hourly limit does not stop them.
  for (let sent = 1; sent < 50; sent += 1) {
    await db.query("insert into public.feedback (user_id, rating, created_at) values ($1, 4, now() - interval '2 hours')", [ALICE]);
  }
  const over = await refused(db.query("insert into public.feedback (user_id, rating, created_at) values ($1, 4, now() - interval '2 hours')", [ALICE]));
  assert.equal(over.code, QUOTA_REACHED);
  assert.equal((await db.query('select count(*)::int as n from public.feedback where user_id = $1', [ALICE])).rows[0].n, 50);
});

test('feedback: one message an hour for each account, and the wait is counted in seconds', async () => {
  // Alice sent her first message a moment ago, so she must wait about an hour. Her account is also at its 50 messages.
  const wait = (await as(db, ALICE, 'select public.feedback_wait_seconds() as seconds')).rows[0].seconds;
  assert.ok(wait > 3500 && wait <= 3600, `about an hour: ${wait}`);
  // Bob has sent nothing yet: he can send one now, a second one within the hour is refused, and he must wait.
  assert.equal((await as(db, BOB, 'select public.feedback_wait_seconds() as seconds')).rows[0].seconds, 0);
  await as(db, BOB, 'insert into public.feedback (user_id, rating) values ($1, 4)', [BOB]);
  assert.ok((await as(db, BOB, 'select public.feedback_wait_seconds() as seconds')).rows[0].seconds > 0);
  assert.equal((await refused(as(db, BOB, 'insert into public.feedback (user_id, rating) values ($1, 4)', [BOB]))).code, PERMISSION_DENIED);
});

test('the exam name is the learner’s: up to 80 characters, and nobody else can change it', async () => {
  await as(db, ALICE, 'update public.profiles set exam_name = $2 where id = $1', [ALICE, 'IELTS']);
  assert.equal((await as(db, ALICE, 'select exam_name from public.profiles where id = $1', [ALICE])).rows[0].exam_name, 'IELTS');
  await as(db, ALICE, 'update public.profiles set exam_name = $2 where id = $1', [ALICE, 'x'.repeat(80)]);
  const tooLong = await refused(as(db, ALICE, 'update public.profiles set exam_name = $2 where id = $1', [ALICE, 'x'.repeat(81)]));
  assert.equal(tooLong.code, CHECK_FAILED);
  await as(db, BOB, 'update public.profiles set exam_name = $2 where id = $1', [ALICE, 'Changed by someone else']);
  assert.equal(
    (await as(db, ALICE, 'select exam_name from public.profiles where id = $1', [ALICE])).rows[0].exam_name,
    'x'.repeat(80),
    'another person cannot change the exam name',
  );
});

test('migration 0011 runs on a current database, and again, without changing the exam name or the 1.0.0 note', async () => {
  await db.exec(migration0011Sql);
  await db.exec(migration0011Sql);
  assert.equal((await as(db, ALICE, 'select exam_name from public.profiles where id = $1', [ALICE])).rows[0].exam_name, 'x'.repeat(80));
  const notes = await db.query("select title from public.announcements where version = '1.0.0' and kind = 'release_note'");
  assert.deepEqual(
    notes.rows.map((row) => row.title),
    ['danna 1.0.0'],
    'the note is there once',
  );
});

test('coach modes: a chat keeps the mode it was started in, and a mode is a short lower-case name', async () => {
  const chat = await as(db, ALICE, "insert into public.tutor_chats (user_id, title, mode) values ($1, 'Essay', 'writing') returning id, mode", [ALICE]);
  assert.equal(chat.rows[0].mode, 'writing');
  const odd = await refused(as(db, ALICE, "insert into public.tutor_chats (user_id, title, mode) values ($1, 'Essay', 'Not A Mode')", [ALICE]));
  assert.equal(odd.code, CHECK_FAILED);
});

test('coach messages: up to 24000 characters are kept, and only the owner can remove one', async () => {
  const chatId = (await as(db, ALICE, "select id from public.tutor_chats where mode = 'writing' limit 1")).rows[0].id;
  await as(db, ALICE, "insert into public.tutor_messages (user_id, chat_id, role, content) values ($1, $2, 'assistant', $3)", [ALICE, chatId, 'x'.repeat(24000)]);
  const tooLong = await refused(
    as(db, ALICE, "insert into public.tutor_messages (user_id, chat_id, role, content) values ($1, $2, 'assistant', $3)", [ALICE, chatId, 'x'.repeat(24001)]),
  );
  assert.equal(tooLong.code, CHECK_FAILED);
  const kept = (await as(db, ALICE, 'select id from public.tutor_messages where chat_id = $1 and char_length(content) = 24000', [chatId])).rows[0].id;
  await as(db, BOB, 'delete from public.tutor_messages where id = $1', [kept]);
  assert.equal((await as(db, ALICE, 'select count(*)::int as n from public.tutor_messages where id = $1', [kept])).rows[0].n, 1, 'another person cannot remove it');
  await as(db, ALICE, 'delete from public.tutor_messages where id = $1', [kept]);
  assert.equal((await as(db, ALICE, 'select count(*)::int as n from public.tutor_messages where id = $1', [kept])).rows[0].n, 0, 'the owner can');
});

test('migration 0013 runs on a current database, and again, without changing the chats or messages', async () => {
  await db.exec(migration0013Sql);
  await db.exec(migration0013Sql);
  assert.equal((await db.query("select count(*)::int as n from public.tutor_chats where mode = 'writing'")).rows[0].n, 1);
  assert.equal((await db.query("select count(*)::int as n from public.tutor_messages where char_length(content) = 24000")).rows[0].n, 0, 'the message was removed by its owner');
});

test('migration 0014 runs on a current database, and again, with one note for 1.2.0', async () => {
  await db.exec(migration0014Sql);
  await db.exec(migration0014Sql);
  const notes = await db.query("select title, body from public.announcements where version = '1.2.0' and kind = 'release_note'");
  assert.deepEqual(
    notes.rows.map((row) => row.title),
    ['danna 1.2.0'],
    'one note for 1.2.0',
  );
  assert.equal(notes.rows[0].body.split('\n').length, 7, 'the note has its seven lines');
});

test('migration 0015 runs on a current database, and again, and the owner can pause the exam', async () => {
  await db.exec(migration0015Sql);
  await db.exec(migration0015Sql);
  await as(db, ALICE, 'update public.profiles set exam_paused = true where id = $1', [ALICE]);
  assert.equal((await as(db, ALICE, 'select exam_paused from public.profiles where id = $1', [ALICE])).rows[0].exam_paused, true);
  await as(db, ALICE, 'update public.profiles set exam_paused = false where id = $1', [ALICE]);
  assert.equal((await as(db, ALICE, 'select exam_paused from public.profiles where id = $1', [ALICE])).rows[0].exam_paused, false);
});

test('migration 0017 runs on a current database, and again, and the one-an-hour limit holds', async () => {
  // Migration 0009 was run again above, which puts back a feedback policy without the limit. This one puts the limit back.
  await db.exec(migration0017Sql);
  await db.exec(migration0017Sql);
  assert.ok((await as(db, ALICE, 'select public.feedback_wait_seconds() as seconds')).rows[0].seconds > 0);
  assert.equal((await refused(as(db, BOB, 'insert into public.feedback (user_id, rating) values ($1, 4)', [BOB]))).code, PERMISSION_DENIED);
});

test('migration 0018 runs on a current database, and again, with one note for 1.4.0', async () => {
  await db.exec(migration0018Sql);
  await db.exec(migration0018Sql);
  const notes = await db.query("select title, body from public.announcements where version = '1.4.0' and kind = 'release_note'");
  assert.deepEqual(
    notes.rows.map((row) => row.title),
    ['danna 1.4.0'],
    'one note for 1.4.0',
  );
  assert.equal(notes.rows[0].body.split('\n').length, 6, 'the note has its six lines');
});

test('migration 0016 runs on a current database, and again, with one note for 1.3.0', async () => {
  await db.exec(migration0016Sql);
  await db.exec(migration0016Sql);
  const notes = await db.query("select title, body from public.announcements where version = '1.3.0' and kind = 'release_note'");
  assert.deepEqual(
    notes.rows.map((row) => row.title),
    ['danna 1.3.0'],
    'one note for 1.3.0',
  );
  assert.equal(notes.rows[0].body.split('\n').length, 8, 'the note has its eight lines');
});

test('migration 0023 runs on a current database, and again, with one note for 2.0.0', async () => {
  await db.exec(migration0023Sql);
  await db.exec(migration0023Sql);
  const notes = await db.query("select title, body from public.announcements where version = '2.0.0' and kind = 'release_note'");
  assert.deepEqual(
    notes.rows.map((row) => row.title),
    ['danna 2.0.0'],
    'one note for 2.0.0',
  );
  assert.equal(notes.rows[0].body.split('\n').length, 8, 'the note has its eight lines');
});

test('migration 0009 runs on a current database, and again, without changing the feedback already sent', async () => {
  await db.exec(migration0009Sql);
  await db.exec(migration0009Sql);
  assert.equal((await db.query('select count(*)::int as n from public.feedback where user_id = $1', [ALICE])).rows[0].n, 50);
  assert.equal((await refused(as(db, ALICE, 'select id from public.feedback'))).code, PERMISSION_DENIED);
});

test('migration 0028 runs on a current database, and again, with the picture and AI key rules in force', async () => {
  await db.exec(migration0028Sql);
  await db.exec(migration0028Sql);
  await as(db, ALICE, 'update public.profiles set avatar_path = $1, avatar_updated_at = now() where id = $2', [`${ALICE}/avatar.webp`, ALICE]);
  const own = await as(db, ALICE, 'select public.can_read_avatar($1) as ok', [`${ALICE}/avatar.webp`]);
  assert.equal(own.rows[0].ok, true, 'the owner reads her own picture file');
  const someoneElses = await as(db, ALICE, 'select public.can_read_avatar($1) as ok', [`${BOB}/avatar.webp`]);
  assert.equal(someoneElses.rows[0].ok, false, 'a picture file of another person is not read through her profile');
  const rights = await db.query(
    "select has_table_privilege('anon', 'public.ai_keys', 'select') as reads, has_table_privilege('anon', 'public.ai_keys', 'insert') as writes",
  );
  assert.deepEqual(rights.rows[0], { reads: false, writes: false }, 'the anonymous role has no rights on AI keys');
  assert.equal((await refused(as(db, null, 'select user_id from public.ai_keys'))).code, PERMISSION_DENIED, 'a signed-out caller cannot read AI keys');
});

// Runs one statement as a database role, and goes back to the usual role afterwards.
async function asRole(role, sql) {
  await db.exec(`set role ${role}`);
  try {
    return await db.query(sql);
  } finally {
    await db.exec('reset role');
  }
}

test('migration 0029 runs on a current database, and again: the storage in use is counted for the service role only', async () => {
  await db.exec(migration0029Sql);
  await db.exec(migration0029Sql);
  await db.query("insert into storage.objects (bucket_id, name, owner, metadata) values ('avatars', $1, $2, $3)", [
    `${BOB}/avatar.webp`,
    BOB,
    JSON.stringify({ size: 1200 }),
  ]);
  const expected = (
    await db.query("select coalesce(sum((metadata ->> 'size')::bigint), 0)::bigint as total from storage.objects")
  ).rows[0].total;
  const counted = await asRole('service_role', 'select public.storage_used_bytes() as total');
  assert.equal(String(counted.rows[0].total), String(expected), 'the service role counts every stored file');
  assert.equal(
    (await refused(asRole('authenticated', 'select public.storage_used_bytes()'))).code,
    PERMISSION_DENIED,
    'a signed-in person cannot count the storage',
  );
  assert.equal(
    (await refused(asRole('anon', 'select public.storage_used_bytes()'))).code,
    PERMISSION_DENIED,
    'a signed-out caller cannot count the storage',
  );
});
