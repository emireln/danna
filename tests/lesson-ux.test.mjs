// Tests the writing minimum guard, progressive cloze hints, tips on every bundled cloze question,
// and bundled WebP scenes for dynamic visual lessons (including PT-BR translations for alt texts).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
let server;
let grading;
let content;
let lessonArt;
let PT;

before(async () => {
  server = await createServer({ root, configFile: false, logLevel: 'silent', appType: 'custom', server: { middlewareMode: true, hmr: false } });
  grading = await server.ssrLoadModule('/src/lib/grading.ts');
  content = await server.ssrLoadModule('/src/content/index.ts');
  lessonArt = await server.ssrLoadModule('/src/lib/lessonArt.ts');
  ({ PT } = await server.ssrLoadModule('/src/lib/i18n/pt/index.ts'));
});

after(async () => {
  await server?.close();
});

test('writing tasks require at least MIN_WRITING_CHARS trimmed characters before rating or proceeding', () => {
  assert.equal(grading.MIN_WRITING_CHARS, 20);
  assert.equal(grading.isWritingLongEnough(''), false);
  assert.equal(grading.isWritingLongEnough('   short text   '), false);
  assert.equal(grading.isWritingLongEnough('a'.repeat(19)), false);
  assert.equal(grading.isWritingLongEnough('a'.repeat(20)), true);
  assert.equal(grading.isWritingLongEnough('My best friend is very kind.'), true);
});

test('nextClozeHint progressively reveals single words and multi-word phrases while leaving the final letter', () => {
  // Single long word: "experience" (10 chars)
  const step1 = grading.nextClozeHint('experience', '');
  assert.ok(step1.length >= 2 && step1.length < 'experience'.length);
  assert.ok('experience'.startsWith(step1));
  const step2 = grading.nextClozeHint('experience', step1);
  assert.ok(step2.length > step1.length && step2.length < 'experience'.length);
  assert.ok('experience'.startsWith(step2));

  // Keep calling until capped at length - 1
  let current = '';
  for (let i = 0; i < 10; i += 1) current = grading.nextClozeHint('experience', current);
  assert.equal(current, 'experienc');
  assert.equal(grading.canRevealClozeHint('experience', current), false);

  // Short 2-letter word: "at" reveals "a" and leaves "t"
  assert.equal(grading.nextClozeHint('at', ''), 'a');
  assert.equal(grading.canRevealClozeHint('at', 'a'), false);

  // Multi-word phrase: reveals word by word first
  assert.equal(grading.nextClozeHint('break the ice', ''), 'break ');
  assert.equal(grading.nextClozeHint('break the ice', 'break '), 'break the ');
  const finalStep = grading.nextClozeHint('break the ice', 'break the ');
  assert.ok(finalStep.startsWith('break the ') && finalStep.length <= 'break the ic'.length);
});

test('every bundled cloze question across all paths has a non-empty tip (hint)', () => {
  const allLessons = [...content.PATH.map((item) => item.lesson), ...content.toeflLessons()];
  const missing = [];
  for (const lesson of allLessons) {
    for (const q of lesson.questions) {
      if (q.type === 'cloze' && (!q.hint || !q.hint.trim())) missing.push(q.id);
    }
  }
  assert.deepEqual(missing, [], `cloze questions without a tip: ${missing.join(', ')}`);
});

test('every unit across A1–C1 has a dynamic visual lesson and every scene resolves to a bundled WebP with PT-BR alt text', () => {
  const seenImages = new Set();
  for (const unit of content.UNITS) {
    const id = `${unit.id}-visual`;
    const lesson = content.getLesson(id);
    assert.ok(lesson, `${id} exists on the roadmap`);
    assert.ok(lesson.questions.length >= 6, `${id} has at least 6 dynamic questions`);
    const types = new Set(lesson.questions.map((q) => q.type));
    assert.ok(types.has('choice') && types.has('cloze') && types.has('reorder'), `${id} mixes choice, cloze and reorder`);
    for (const q of lesson.questions) {
      const scene = lessonArt.lessonImage(q.image);
      assert.ok(scene, `${q.id} resolves its bundled image (${q.image})`);
      seenImages.add(q.image);
      assert.ok(Object.hasOwn(PT, scene.alt), `alt text for ${q.image} has a PT-BR translation`);
      assert.ok(existsSync(join(root, 'src', 'assets', 'lessons', `${q.image}.webp`)), `${q.image}.webp exists on disk`);
    }
  }
  assert.equal(seenImages.size, 42, 'all 42 bundled scenes are used across the 21 units');
});
