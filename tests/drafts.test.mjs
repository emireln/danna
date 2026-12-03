// Tests the drafts that keep an unfinished lesson or test on this device: a draft belongs to one learner and one page,
// it comes back only for the same test and a question that exists, and a store that fails never stops a session.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
let server;
let drafts;

before(async () => {
  server = await createServer({ root, configFile: false, logLevel: 'silent', appType: 'custom', server: { middlewareMode: true, hmr: false } });
  drafts = await server.ssrLoadModule('/src/lib/drafts.ts');
});

after(async () => {
  await server?.close();
});

/** A store that keeps its values in memory, the way the browser's storage does. */
function memoryStore() {
  const values = new Map();
  return {
    values,
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

const session = {
  testId: 'mock-b1-reading-listening',
  index: 3,
  startedAt: 1_700_000_000_000,
  elapsedSeconds: 95,
  items: { q1: { choice: 2 }, q2: { cloze: ['goes'] } },
  results: { q1: { id: 'q1', skill: 'reading', fraction: 1, response: 2 } },
  revealed: { q1: true },
  blankMarks: { q2: [true] },
};

test('a session is kept for one learner and one page, and comes back whole', () => {
  const store = memoryStore();
  const key = drafts.draftKey('profile-1', '/play/lesson/a1-first');
  drafts.writeSessionDraft(store, key, session);
  assert.deepEqual(drafts.readSessionDraft(store, key, session.testId, 10), session);
  assert.notEqual(drafts.draftKey('profile-2', '/play/lesson/a1-first'), key, 'another learner has a draft of their own');
  assert.notEqual(drafts.draftKey('profile-1', '/play/lesson/a1-second'), key, 'another page has a draft of its own');
});

test('a draft comes back only for the same test, on a question that exists', () => {
  const store = memoryStore();
  drafts.writeSessionDraft(store, 'k', session);
  assert.equal(drafts.readSessionDraft(store, 'k', 'mock-b1-writing-speaking', 10), null, 'another test');
  assert.equal(drafts.readSessionDraft(store, 'k', session.testId, 3), null, 'the question is past the end of the test');
  assert.equal(drafts.readSessionDraft(store, 'k', session.testId, 4)?.index, 3);
});

test('a draft that is not valid JSON, or has a broken part, is ignored', () => {
  const store = memoryStore();
  store.setItem('bad', '{not json');
  assert.equal(drafts.readSessionDraft(store, 'bad', session.testId, 10), null);
  store.setItem('broken', JSON.stringify({ ...session, items: 'none' }));
  assert.equal(drafts.readSessionDraft(store, 'broken', session.testId, 10), null);
  store.setItem('negative', JSON.stringify({ ...session, index: -1 }));
  assert.equal(drafts.readSessionDraft(store, 'negative', session.testId, 10), null);
  assert.equal(drafts.readSessionDraft(store, 'missing', session.testId, 10), null);
});

test('a finished or restarted session removes its draft', () => {
  const store = memoryStore();
  drafts.writeSessionDraft(store, 'k', session);
  drafts.clearDraft(store, 'k');
  assert.equal(drafts.readSessionDraft(store, 'k', session.testId, 10), null);
  assert.equal(store.values.size, 0);
});

test('a store that refuses or fails never stops a session', () => {
  const broken = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('full');
    },
    removeItem: () => {
      throw new Error('blocked');
    },
  };
  assert.doesNotThrow(() => drafts.writeSessionDraft(broken, 'k', session));
  assert.equal(drafts.readSessionDraft(broken, 'k', session.testId, 10), null);
  assert.doesNotThrow(() => drafts.clearDraft(broken, 'k'));
  assert.equal(drafts.readSessionDraft(null, 'k', session.testId, 10), null, 'no store at all');
  assert.doesNotThrow(() => drafts.writeSessionDraft(null, 'k', session));
  assert.equal(drafts.localDrafts(), null, 'outside the browser there is no local storage');
});

test('a draft keeps active elapsedSeconds, and legacy drafts without it resume from zero instead of wall-clock time', () => {
  const store = memoryStore();
  const legacy = { ...session };
  delete legacy.elapsedSeconds;
  store.setItem('legacy', JSON.stringify(legacy));
  const readLegacy = drafts.readSessionDraft(store, 'legacy', session.testId, 10);
  assert.ok(readLegacy, 'legacy draft without elapsedSeconds is still accepted');
  assert.equal(drafts.draftElapsedSeconds(readLegacy), 0, 'legacy draft does not count hours spent away');

  drafts.writeSessionDraft(store, 'current', session);
  const readCurrent = drafts.readSessionDraft(store, 'current', session.testId, 10);
  assert.equal(drafts.draftElapsedSeconds(readCurrent), 95);

  store.setItem('negative-elapsed', JSON.stringify({ ...session, elapsedSeconds: -10 }));
  assert.equal(drafts.readSessionDraft(store, 'negative-elapsed', session.testId, 10), null);
});

test('createSessionTimer runs only while inside the lesson and ignores away time or laptop sleep', () => {
  const timer = drafts.createSessionTimer(0);
  assert.equal(timer.running(), false);
  assert.equal(timer.seconds(10_000), 0);

  // Active inside the lesson for 3 seconds.
  timer.start(1_000);
  assert.equal(timer.running(), true);
  assert.equal(timer.tick(2_000), 1);
  assert.equal(timer.tick(3_000), 2);
  timer.pause(4_000);
  assert.equal(timer.running(), false);
  assert.equal(timer.seconds(4_000), 3);

  // User leaves the lesson for 100 hours (360,000,000 ms).
  const hundredHoursLater = 4_000 + 100 * 3600 * 1000;
  assert.equal(timer.seconds(hundredHoursLater), 3, 'paused timer never adds away time');

  // User returns and spends 2 more active seconds.
  timer.start(hundredHoursLater);
  assert.equal(timer.tick(hundredHoursLater + 1_000), 4);
  assert.equal(timer.tick(hundredHoursLater + 2_000), 5);

  // Laptop sleeps for 18 hours while the lesson screen stays mounted: single huge tick is clamped to 1 s.
  const eighteenHoursLater = hundredHoursLater + 2_000 + 18 * 3600 * 1000;
  assert.equal(timer.tick(eighteenHoursLater), 6);

  // Resetting to 0 starts fresh cleanly.
  timer.reset(0, eighteenHoursLater);
  assert.equal(timer.seconds(eighteenHoursLater), 0);
  assert.equal(timer.tick(eighteenHoursLater + 1_000), 1);
});
