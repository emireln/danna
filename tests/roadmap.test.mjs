// Tests roadmap progress and read-time placement (src/lib/roadmap.ts): missing below-level rows added after setup,
// stored 0-star and 3-star rows, A1/missing levels, non-path rows, and agreement with reports and achievements.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
let server;
let content;
let roadmap;
let overallReport;
let statsOf;

before(async () => {
  server = await createServer({ root, configFile: false, logLevel: 'silent', appType: 'custom', server: { middlewareMode: true, hmr: false } });
  content = await server.ssrLoadModule('/src/content/index.ts');
  roadmap = await server.ssrLoadModule('/src/lib/roadmap.ts');
  ({ overallReport } = await server.ssrLoadModule('/src/lib/overallReport.ts'));
  ({ statsOf } = await server.ssrLoadModule('/src/lib/achievements.ts'));
});

after(async () => {
  await server?.close();
});

test('a C1 learner with older placement rows (missing newer A1–B2 lessons) still starts at c1-u1-l1', () => {
  const missing = new Set(['a1-u1-reading-2', 'a2-u1-reading-2', 'b2-u1-reading-2']);
  const realAttempt = {
    lesson_id: 'a1-u1-l1',
    stars: 3,
    best_pct: 100,
    attempts: 1,
    completed_at: '2026-11-26T12:00:00.000Z',
  };
  const oldRows = roadmap
    .placementRows('C1')
    .filter((row) => !missing.has(row.lesson_id) && row.lesson_id !== 'a1-u1-l1')
    .concat(realAttempt);

  const effective = roadmap.effectiveProgress(oldRows, 'C1');
  const nodes = roadmap.nodeStates(effective);

  for (const node of nodes.filter((entry) => entry.item.unit.level !== 'C1')) {
    assert.equal(node.state, 'done', `${node.item.lesson.id} should be done for C1`);
  }
  const current = nodes.find((node) => node.state === 'current');
  assert.equal(current?.item.lesson.id, 'c1-u1-l1');
  assert.deepEqual(effective.get('a1-u1-l1'), realAttempt, 'a real 3-star result is kept intact');
});

test('a newly added A1 extra lesson counts as done for B1 and C1 learners even with no stored rows', () => {
  for (const [level, firstId] of [
    ['B1', 'b1-u1-l1'],
    ['C1', 'c1-u1-l1'],
  ]) {
    const effective = roadmap.effectiveProgress([], level);
    const extra = effective.get('a1-u1-reading-2');
    assert.ok(extra && extra.stars >= 1 && extra.completed_at, `a1-u1-reading-2 is done for ${level}`);
    const nodes = roadmap.nodeStates(effective);
    assert.equal(nodes.find((node) => node.state === 'current')?.item.lesson.id, firstId);
  }
});

test('a stored 0-star below-level row becomes done while a real 3-star row keeps its stars and score', () => {
  const rows = [
    { lesson_id: 'a1-u1-reading-2', stars: 0, best_pct: 20, attempts: 1, completed_at: null },
    { lesson_id: 'a1-u1-l1', stars: 3, best_pct: 100, attempts: 2, completed_at: '2026-11-20T10:00:00.000Z' },
  ];
  const effective = roadmap.effectiveProgress(rows, 'C1');

  const lifted = effective.get('a1-u1-reading-2');
  assert.equal(lifted.stars, 1);
  assert.equal(lifted.best_pct, 80);
  assert.equal(lifted.attempts, 1);
  assert.ok(Boolean(lifted.completed_at), 'completed_at is filled so achievements and reports agree');

  const kept = effective.get('a1-u1-l1');
  assert.deepEqual(kept, rows[1]);

  const nodes = roadmap.nodeStates(effective);
  assert.equal(nodes.find((node) => node.state === 'current')?.item.lesson.id, 'c1-u1-l1');
});

test('an A1 learner or a missing level gets no placement and starts at the first A1 lesson', () => {
  const firstA1 = content.PATH[0].lesson.id;
  for (const level of ['A1', null, undefined]) {
    const effective = roadmap.effectiveProgress([], level);
    assert.equal(effective.size, 0);
    const nodes = roadmap.nodeStates(effective);
    assert.equal(nodes.find((node) => node.state === 'current')?.item.lesson.id, firstA1);
  }
});

test('non-path rows such as TOEFL warm-up lessons are preserved', () => {
  const toeflRow = {
    lesson_id: 'tf-u1-l1',
    stars: 2,
    best_pct: 85,
    attempts: 1,
    completed_at: '2026-11-22T09:00:00.000Z',
  };
  const effective = roadmap.effectiveProgress([toeflRow], 'B1');
  assert.deepEqual(effective.get('tf-u1-l1'), toeflRow);
});

test('overallReport and statsOf both see the placed rows and lifted below-level rows', () => {
  const rows = [
    { lesson_id: 'a1-u1-l1', stars: 3, best_pct: 100, attempts: 1, completed_at: '2026-11-26T12:00:00.000Z' },
    { lesson_id: 'a1-u1-reading-2', stars: 0, best_pct: 20, attempts: 1, completed_at: null },
  ];
  const expectedDone = roadmap.placementRows('C1').length;
  const effective = [...roadmap.effectiveProgress(rows, 'C1').values()];

  const report = overallReport({ skills: {}, attempts: [], lessons: effective });
  assert.equal(report.lessonsDone, expectedDone);
  assert.equal(report.stars, expectedDone + 2, '228 one-star placed rows plus one 3-star real row');

  const stats = statsOf({ profile: { streak: 1, xp: 152 }, lessons: effective, runs: [], decks: 0, savedWords: 0 });
  assert.equal(stats.lessonsDone, expectedDone);
});
