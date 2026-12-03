// Deterministic grading for every question type that does not need AI.
import type { ChoiceQuestion, ClozeQuestion, ReorderQuestion } from './types';

export type ClozeSegment = { kind: 'text'; value: string } | { kind: 'blank'; index: number; answer: string; reveal: number };

const BLANK = /\{\{([^{}:]+?)(?::(\d+))?\}\}/g;

export function normalizeWord(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9']/g, '');
}

export function parseCloze(text: string): ClozeSegment[] {
  const segments: ClozeSegment[] = [];
  let last = 0;
  let index = 0;
  for (const match of text.matchAll(BLANK)) {
    const start = match.index ?? 0;
    if (start > last) segments.push({ kind: 'text', value: text.slice(last, start) });
    const answer = match[1].trim();
    const reveal = Math.max(0, Math.min(Number(match[2] ?? 0) || 0, answer.length - 1));
    segments.push({ kind: 'blank', index, answer, reveal });
    index += 1;
    last = start + match[0].length;
  }
  if (last < text.length) segments.push({ kind: 'text', value: text.slice(last) });
  return segments;
}

export function clozeAnswers(text: string): string[] {
  return parseCloze(text).flatMap((segment) => (segment.kind === 'blank' ? [segment.answer] : []));
}

export function gradeChoice(question: ChoiceQuestion, response: number | null): number {
  return response === question.answer ? 1 : 0;
}

/** Returns the fraction of blanks filled correctly and which blanks were right. */
export function gradeCloze(question: ClozeQuestion, response: string[]): { fraction: number; correct: boolean[] } {
  const answers = clozeAnswers(question.text);
  const correct = answers.map((answer, index) => normalizeWord(response[index] ?? '') === normalizeWord(answer));
  const hits = correct.filter(Boolean).length;
  return { fraction: answers.length ? hits / answers.length : 0, correct };
}

export function gradeReorder(question: ReorderQuestion, response: string[]): number {
  const expected = question.answer.split(/\s+/).map(normalizeWord).filter(Boolean);
  const actual = response.map(normalizeWord).filter(Boolean);
  const same = expected.length === actual.length && expected.every((word, index) => word === actual[index]);
  return same ? 1 : 0;
}

function hash(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Shuffles the words of a sentence, deterministically per question, never in the original order. */
export function shuffleWords(sentence: string, seed: string): string[] {
  const words = sentence.split(/\s+/).filter(Boolean);
  let state = hash(seed) || 1;
  const next = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
  const out = words.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  if (words.length > 1 && out.join(' ') === words.join(' ')) out.reverse();
  return out;
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

/** Minimum trimmed characters required in a writing task before the learner can rate or submit it. */
export const MIN_WRITING_CHARS = 20;

export function isWritingLongEnough(text: string): boolean {
  return text.trim().length >= MIN_WRITING_CHARS;
}

/**
 * Computes the next revealed prefix for a cloze blank when the learner clicks the help button.
 * - Multi-word answers reveal one additional word (and trailing space) per click until the last word, then reveal characters of the last word.
 * - Single-word answers reveal ~25% more characters per click (at least 1).
 * - Always leaves at least 1 character unrevealed for answers of length >= 2 so the learner still finishes typing the gap.
 */
export function nextClozeHint(answer: string, current: string, minReveal = 0): string {
  const maxReveal = Math.max(minReveal, answer.length > 1 ? answer.length - 1 : answer.length);
  if (maxReveal <= 0) return current;

  // Find how many leading characters of `answer` already match `current` (case-insensitive).
  let matched = 0;
  const lowerAnswer = answer.toLowerCase();
  const lowerCurrent = current.toLowerCase();
  while (matched < maxReveal && matched < lowerCurrent.length && lowerCurrent[matched] === lowerAnswer[matched]) {
    matched += 1;
  }
  const base = Math.max(minReveal, matched);
  if (base >= maxReveal) return answer.slice(0, maxReveal);

  // If the answer has spaces ahead of `base`, reveal up to the end of the next word (including the space).
  const nextSpace = answer.indexOf(' ', base);
  if (nextSpace !== -1 && nextSpace + 1 <= maxReveal) {
    return answer.slice(0, nextSpace + 1);
  }

  // Otherwise reveal a chunk of characters from the remaining part of the word.
  const remainingWord = answer.slice(base);
  const step = Math.max(1, Math.ceil(remainingWord.length / 3));
  const target = Math.min(maxReveal, base + step);
  return answer.slice(0, target);
}

/** True when `nextClozeHint` can still reveal at least one more character of `answer`. */
export function canRevealClozeHint(answer: string, current: string, minReveal = 0): boolean {
  const maxReveal = Math.max(minReveal, answer.length > 1 ? answer.length - 1 : answer.length);
  let matched = 0;
  const lowerAnswer = answer.toLowerCase();
  const lowerCurrent = current.toLowerCase();
  while (matched < maxReveal && matched < lowerCurrent.length && lowerCurrent[matched] === lowerAnswer[matched]) {
    matched += 1;
  }
  return Math.max(minReveal, matched) < maxReveal;
}
