// Covers the Gemini-style interactive quiz panel, its compact launch card in the chat stream,
// the progress tally helpers (including compatibility with earlier drafts), and the decluttered Coach home.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';

const root = fileURLToPath(new URL('..', import.meta.url));
let server;
let quizPanel;
let coachReplyUi;
let coachHome;

before(async () => {
  server = await createServer({
    root,
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false },
  });
  quizPanel = await server.ssrLoadModule('/src/components/CoachQuizPanel.tsx');
  coachReplyUi = await server.ssrLoadModule('/src/components/CoachReply.tsx');
  coachHome = await server.ssrLoadModule('/src/components/CoachHome.tsx');
});

after(async () => {
  await server?.close();
});

const h = React.createElement;
const render = (element) => renderToStaticMarkup(h(MemoryRouter, null, element));
const noop = () => {};
const asyncFalse = async () => false;

const SAMPLE_ITEMS = [
  {
    type: 'choice',
    prompt: 'Choose the correct preposition: "She arrived ___ the station on time."',
    options: ['at', 'on', 'to', 'by'],
    answer: 0,
    explain: 'Use "at" for a specific point or building like a station.',
  },
  {
    type: 'gap',
    prompt: 'We have lived here ___ five years.',
    answers: ['for'],
    hint: 'Duration of time',
    explain: '"For" introduces a duration of time.',
  },
  {
    type: 'free',
    prompt: 'Write one sentence using "since".',
  },
];

function memoryStore(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, value),
    removeItem: (key) => map.delete(key),
  };
}

test('quizTally counts only revealed items and tracks right, wrong and wrongIndexes', () => {
  const progress = {
    responses: { '0': 0, '1': ['since'], '2': 'I have lived here since 2020.' },
    revealed: { '0': true, '1': true },
  };
  const tally = quizPanel.quizTally(SAMPLE_ITEMS, progress);
  assert.deepEqual(tally, {
    total: 3,
    answered: 2,
    correct: 1,
    wrong: 1,
    wrongIndexes: [1],
  });
});

test('readQuizProgress restores per-item state and upgrades legacy checked drafts', () => {
  const legacyKey = 'danna:draft:local:coach:c1:m1:0';
  const legacyPayload = JSON.stringify({
    responses: { '0': 0, '1': ['for'] },
    checked: true,
  });
  const store = memoryStore({ [legacyKey]: legacyPayload });
  const restored = quizPanel.readQuizProgress(store, legacyKey, 2);
  assert.equal(restored.revealed['0'], true);
  assert.equal(restored.revealed['1'], true);
  assert.equal(restored.responses['0'], 0);

  const empty = quizPanel.readQuizProgress(store, 'missing-key', 2);
  assert.deepEqual(empty, { responses: {}, revealed: {} });
});

test('CoachQuizPanel renders the segmented progress bar, live counters, options and navigation', () => {
  const quiz = {
    key: 'm1:1',
    storeKey: null,
    exercise: {
      title: 'Prepositions practice',
      items: SAMPLE_ITEMS.slice(0, 2),
    },
  };
  const html = render(
    h(quizPanel.CoachQuizPanel, {
      quiz,
      busy: false,
      onSend: noop,
      onClose: noop,
    }),
  );
  assert.match(html, /class="quiz-panel"/);
  assert.match(html, /Prepositions practice/);
  assert.match(html, /class="quiz-segments"/);
  assert.match(html, /1 \/ 2/);
  assert.match(html, /Question 1/);
  assert.match(html, /quiz-option__letter">A\.<\/span>/);
  assert.match(html, /quiz-option__letter">D\.<\/span>/);
  assert.match(html, /aria-label="Close quiz"/);
  assert.match(html, /Back/);
  assert.match(html, /Next/);
});

test('CoachQuizPanel renders gap questions with tip and progressive hint button', () => {
  const quiz = {
    key: 'm2:0',
    storeKey: null,
    exercise: {
      title: 'Gap check',
      items: [SAMPLE_ITEMS[1]],
    },
  };
  const html = render(
    h(quizPanel.CoachQuizPanel, {
      quiz,
      busy: false,
      onSend: noop,
      onClose: noop,
    }),
  );
  assert.match(html, /class="quiz-tip"/);
  assert.match(html, /Duration of time/);
  assert.match(html, /Show hint/);
  assert.match(html, /Check/);
});

test('AssistantReply renders a compact interactive quiz launch card instead of an inline exercise list', () => {
  const replyText = [
    'Here is a short quiz for you.',
    '```exercise',
    JSON.stringify({ title: 'Prepositions quiz', items: SAMPLE_ITEMS.slice(0, 2) }),
    '```',
  ].join('\n');

  const closedHtml = render(
    h(coachReplyUi.AssistantReply, {
      id: 'm1',
      text: replyText,
      latest: true,
      busy: false,
      cut: false,
      draftPrefix: 'danna:draft:local:coach:c1:m1',
      reviewKeys: new Set(),
      onSend: noop,
      onCopy: noop,
      onContinue: noop,
      onRegenerate: noop,
      onSaveWord: asyncFalse,
      onNavigate: noop,
      onOpenQuiz: noop,
      activeQuizKey: null,
    }),
  );
  assert.match(closedHtml, /class="quiz-launch"/);
  assert.match(closedHtml, /Prepositions quiz/);
  assert.match(closedHtml, /2 questions · Interactive quiz/);
  assert.match(closedHtml, /quiz-launch__cta">Start /);
  assert.match(closedHtml, /turn turn--coach is-latest/);

  const openHtml = render(
    h(coachReplyUi.AssistantReply, {
      id: 'm1',
      text: replyText,
      latest: false,
      busy: false,
      cut: false,
      draftPrefix: 'danna:draft:local:coach:c1:m1',
      reviewKeys: new Set(),
      onSend: noop,
      onCopy: noop,
      onContinue: noop,
      onRegenerate: noop,
      onSaveWord: asyncFalse,
      onNavigate: noop,
      onOpenQuiz: noop,
      activeQuizKey: 'm1:1',
    }),
  );
  assert.match(openHtml, /quiz-launch is-active/);
  assert.match(openHtml, /quiz-launch__cta">Open /);
});

test('CoachHome renders the clean centered home with the Interactive quiz pill, starters and recent strip', () => {
  const html = render(
    h(coachHome.CoachHome, {
      level: 'B2',
      goal: 'general',
      targetScore: 100,
      reviewCount: 3,
      starters: ['Explain when to use make and do, with examples'],
      recentChats: [
        { id: 'c1', title: 'Past tenses', archived: false, created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z' },
      ],
      busy: false,
      onMode: noop,
      onStarter: noop,
      onOpenChat: noop,
    }),
  );
  assert.match(html, /class="coach-home"/);
  assert.match(html, /Interactive quiz/);
  assert.match(html, /Practise my mistakes/);
  assert.match(html, /Past tenses/);
  assert.match(html, /coach-starters/);
});
