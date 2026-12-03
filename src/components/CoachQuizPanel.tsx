// Gemini-style interactive quiz canvas for Coach AI: segmented progress bar, live right/wrong counters,
// one question at a time with instant per-option grading & explanation, gap hints, and a results summary.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Lightbulb, RotateCcw, Sparkles, X } from 'lucide-react';
import {
  BLANK,
  gapMatches,
  gradeItem,
  type Exercise,
  type ExerciseItem,
  type ItemResponse,
} from '../lib/coachReply';
import { canRevealClozeHint, nextClozeHint } from '../lib/grading';
import { clearDraft, localDrafts, readDraft, writeDraft, type DraftStore } from '../lib/drafts';
import { useT } from '../lib/i18n/react';

export interface ActiveCoachQuiz {
  /** Stable identifier for this exercise instance (e.g. `${messageId}:${partIndex}`). */
  key: string;
  exercise: Exercise;
  /** Where answers are kept on this device, or null when not persisted. */
  storeKey: string | null;
}

/** Per-question quiz state persisted in localStorage. Backward-compatible with older ExerciseState drafts. */
export interface QuizProgress {
  responses: Record<string, ItemResponse>;
  /** Per-item graded flag so choice/gap items reveal feedback immediately one question at a time. */
  revealed: Record<string, boolean>;
  /** Kept for compatibility with earlier drafts. */
  checked?: boolean;
}

export function isQuizProgress(value: unknown): value is QuizProgress {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<QuizProgress>;
  return typeof candidate.responses === 'object' && candidate.responses !== null;
}

export function readQuizProgress(store: DraftStore | null, storeKey: string | null, itemCount: number): QuizProgress {
  const empty: QuizProgress = { responses: {}, revealed: {} };
  if (!store || !storeKey) return empty;
  const raw = readDraft(store, storeKey, isQuizProgress);
  if (!raw) return empty;
  const revealed: Record<string, boolean> =
    raw.revealed && typeof raw.revealed === 'object' ? { ...raw.revealed } : {};
  if (raw.checked) {
    for (let i = 0; i < itemCount; i += 1) revealed[String(i)] = true;
  }
  return { responses: raw.responses, revealed };
}

/** Counts how many items have been graded so far (right vs wrong). */
export function quizTally(
  items: readonly ExerciseItem[],
  progress: QuizProgress,
): { total: number; answered: number; correct: number; wrong: number; wrongIndexes: number[] } {
  let answered = 0;
  let correct = 0;
  let wrong = 0;
  const wrongIndexes: number[] = [];
  items.forEach((item, index) => {
    const key = String(index);
    if (!progress.revealed[key]) return;
    const result = gradeItem(item, progress.responses[key]);
    if (result === null) {
      answered += 1;
      return;
    }
    answered += 1;
    if (result) correct += 1;
    else {
      wrong += 1;
      wrongIndexes.push(index);
    }
  });
  return { total: items.length, answered, correct, wrong, wrongIndexes };
}

function rightAnswer(item: ExerciseItem): string {
  if (item.type === 'choice') return item.options[item.answer];
  if (item.type === 'gap') return item.answers.map((answer) => answer.split('|')[0]).join(', ');
  return '';
}

function givenAnswer(item: ExerciseItem, response: ItemResponse | undefined, noAnswer: string): string {
  if (item.type === 'choice') return typeof response === 'number' && item.options[response] ? item.options[response] : noAnswer;
  if (item.type === 'gap') {
    const words = Array.isArray(response) ? response.filter((word) => word.trim().length > 0) : [];
    return words.length > 0 ? words.join(', ') : noAnswer;
  }
  return typeof response === 'string' && response.trim() ? response.trim() : noAnswer;
}

export interface CoachQuizPanelProps {
  quiz: ActiveCoachQuiz;
  busy: boolean;
  onSend: (text: string) => void;
  onClose: () => void;
  /** Called whenever the learner answers or resets so launch cards in the chat can reflect live progress. */
  onProgressChange?: () => void;
}

export function CoachQuizPanel({ quiz, busy, onSend, onClose, onProgressChange }: CoachQuizPanelProps) {
  const t = useT();
  const store = useMemo<DraftStore | null>(() => localDrafts(), []);
  const { exercise, storeKey } = quiz;
  const items = exercise.items;
  const title = exercise.title || t('Interactive quiz');
  const noAnswer = t('no answer');

  const [progress, setProgress] = useState<QuizProgress>(() => readQuizProgress(store, storeKey, items.length));
  const [index, setIndex] = useState(() => {
    const saved = readQuizProgress(store, storeKey, items.length);
    const firstUnanswered = items.findIndex((_, i) => !saved.revealed[String(i)]);
    return firstUnanswered === -1 ? 0 : firstUnanswered;
  });
  const [showSummary, setShowSummary] = useState(false);
  const gapInputs = useRef<Array<HTMLInputElement | null>>([]);
  const focusedBlank = useRef<number | null>(null);

  // Reload state whenever the user opens a different quiz card.
  useEffect(() => {
    const saved = readQuizProgress(store, storeKey, items.length);
    setProgress(saved);
    const firstUnanswered = items.findIndex((_, i) => !saved.revealed[String(i)]);
    setIndex(firstUnanswered === -1 ? 0 : firstUnanswered);
    setShowSummary(false);
    focusedBlank.current = null;
  }, [quiz.key, store, storeKey, items.length]);

  // Persist progress on this device.
  useEffect(() => {
    if (!storeKey) return;
    const hasAny = Object.keys(progress.responses).length > 0 || Object.keys(progress.revealed).length > 0;
    if (hasAny) writeDraft(store, storeKey, progress);
    else clearDraft(store, storeKey);
    onProgressChange?.();
  }, [store, storeKey, progress, onProgressChange]);

  const tally = useMemo(() => quizTally(items, progress), [items, progress]);
  const item = items[index] ?? items[0];
  const itemKey = String(index);
  const response = progress.responses[itemKey];
  const isRevealed = Boolean(progress.revealed[itemKey]);
  const isLast = index >= items.length - 1;

  // Selecting an option immediately grades that choice item (just like Gemini's interactive quiz).
  const pickOption = (optionIndex: number) => {
    if (isRevealed) return;
    setProgress((current) => ({
      responses: { ...current.responses, [itemKey]: optionIndex },
      revealed: { ...current.revealed, [itemKey]: true },
    }));
  };

  const typeGap = (blank: number, word: string, totalBlanks: number) => {
    if (isRevealed) return;
    setProgress((current) => {
      const previous = current.responses[itemKey];
      const words = Array.isArray(previous) ? [...previous] : Array.from({ length: totalBlanks }, () => '');
      words[blank] = word;
      return { ...current, responses: { ...current.responses, [itemKey]: words } };
    });
  };

  const checkGap = () => {
    setProgress((current) => ({
      ...current,
      revealed: { ...current.revealed, [itemKey]: true },
    }));
  };

  const typeFree = (text: string) => {
    setProgress((current) => ({
      ...current,
      responses: { ...current.responses, [itemKey]: text },
    }));
  };

  const sendFree = (prompt: string, text: string) => {
    const clean = text.trim();
    if (!clean || busy) return;
    setProgress((current) => ({
      ...current,
      revealed: { ...current.revealed, [itemKey]: true },
    }));
    onSend(t('Please check my answer to “{prompt}”: {answer}', { prompt, answer: clean }));
  };

  const resetQuiz = () => {
    setProgress({ responses: {}, revealed: {} });
    setIndex(0);
    setShowSummary(false);
    focusedBlank.current = null;
  };

  const askAboutMistakes = () => {
    const details = tally.wrongIndexes.map((wrongIndex) => {
      const target = items[wrongIndex];
      return t('“{prompt}” I wrote “{given}”; the answer is “{right}”.', {
        prompt: target.prompt.replace(BLANK, '…'),
        given: givenAnswer(target, progress.responses[String(wrongIndex)], noAnswer),
        right: rightAnswer(target),
      });
    });
    const gradableCount = items.filter((entry) => entry.type !== 'free').length;
    onSend(
      t('I got {correct} of {total} right in “{title}”. Explain my mistakes, one at a time: {details}', {
        correct: tally.correct,
        total: gradableCount,
        title,
        details: details.join(' '),
      }),
    );
  };

  // Progressive hint helper for gap items in the quiz panel.
  const gapWords = item?.type === 'gap' && Array.isArray(response) ? response : [];
  const gapHintIndex =
    item?.type === 'gap' && !isRevealed
      ? (() => {
          const preferred = focusedBlank.current;
          if (preferred !== null && item.answers[preferred]) {
            const target = item.answers[preferred].split('|')[0];
            if (canRevealClozeHint(target, gapWords[preferred] ?? '')) return preferred;
          }
          const first = item.answers.findIndex((accepted, i) => canRevealClozeHint(accepted.split('|')[0], gapWords[i] ?? ''));
          return first === -1 ? null : first;
        })()
      : null;

  const revealGapHint = () => {
    if (item?.type !== 'gap' || isRevealed || gapHintIndex === null) return;
    const target = item.answers[gapHintIndex].split('|')[0];
    const next = nextClozeHint(target, gapWords[gapHintIndex] ?? '');
    typeGap(gapHintIndex, next, item.answers.length);
    gapInputs.current[gapHintIndex]?.focus();
  };

  const goNext = () => {
    focusedBlank.current = null;
    if (isLast) setShowSummary(true);
    else setIndex((value) => Math.min(items.length - 1, value + 1));
  };

  const goBack = () => {
    focusedBlank.current = null;
    if (showSummary) {
      setShowSummary(false);
      setIndex(items.length - 1);
      return;
    }
    setIndex((value) => Math.max(0, value - 1));
  };

  const gradableTotal = items.filter((entry) => entry.type !== 'free').length;
  const pct = gradableTotal > 0 ? Math.round((tally.correct / gradableTotal) * 100) : 100;

  return (
    <aside className="quiz-panel" aria-label={title}>
      <header className="quiz-panel__head">
        <div className="quiz-panel__title-wrap">
          <Sparkles aria-hidden="true" className="quiz-panel__spark" />
          <h2 className="quiz-panel__title">{title}</h2>
        </div>
        <div className="quiz-panel__head-actions">
          <button type="button" className="btn btn--ghost btn--icon btn--sm" onClick={resetQuiz} aria-label={t('Try again')} title={t('Try again')}>
            <RotateCcw aria-hidden="true" />
          </button>
          <button type="button" className="btn btn--ghost btn--icon btn--sm" onClick={onClose} aria-label={t('Close quiz')} title={t('Close quiz')}>
            <X aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className="quiz-panel__meter">
        <div className="quiz-segments" role="tablist" aria-label={t('Quiz progress')}>
          {items.map((entry, step) => {
            const stepRevealed = Boolean(progress.revealed[String(step)]);
            const stepGrade = stepRevealed ? gradeItem(entry, progress.responses[String(step)]) : null;
            const classes = [
              'quiz-segment',
              !showSummary && step === index && 'is-active',
              stepGrade === true && 'is-right',
              stepGrade === false && 'is-wrong',
              stepRevealed && stepGrade === null && 'is-done',
            ]
              .filter(Boolean)
              .join(' ');
            return (
              <button
                key={step}
                type="button"
                role="tab"
                aria-selected={!showSummary && step === index}
                aria-label={t('Question {number}', { number: step + 1 })}
                className={classes}
                onClick={() => {
                  setShowSummary(false);
                  setIndex(step);
                  focusedBlank.current = null;
                }}
              />
            );
          })}
        </div>
        <div className="quiz-panel__counters">
          <span className="quiz-panel__step">
            {showSummary ? items.length : index + 1} / {items.length}
          </span>
          <span className="quiz-pill quiz-pill--wrong" aria-label={t('{count} incorrect', { count: tally.wrong })}>
            <X aria-hidden="true" /> {tally.wrong}
          </span>
          <span className="quiz-pill quiz-pill--right" aria-label={t('{count} correct', { count: tally.correct })}>
            <Check aria-hidden="true" /> {tally.correct}
          </span>
        </div>
      </div>

      <div className="quiz-panel__body">
        {showSummary ? (
          <div className="quiz-summary">
            <div className="quiz-summary__hero">
              <span className="quiz-summary__eyebrow">{t('Quiz complete')}</span>
              <p className="quiz-summary__score">
                {gradableTotal > 0 ? t('{correct} of {total} correct', { correct: tally.correct, total: gradableTotal }) : t('All questions answered')}
              </p>
              {gradableTotal > 0 && <span className="quiz-summary__pct">{pct}%</span>}
            </div>
            <ol className="quiz-summary__list">
              {items.map((entry, step) => {
                const graded = progress.revealed[String(step)] ? gradeItem(entry, progress.responses[String(step)]) : null;
                return (
                  <li key={step}>
                    <button
                      type="button"
                      className={['quiz-summary__row', graded === true && 'is-right', graded === false && 'is-wrong'].filter(Boolean).join(' ')}
                      onClick={() => {
                        setShowSummary(false);
                        setIndex(step);
                      }}
                    >
                      <span className="quiz-summary__num">{step + 1}</span>
                      <span className="quiz-summary__prompt">{entry.prompt.replace(BLANK, '…')}</span>
                      <span className="quiz-summary__mark" aria-hidden="true">
                        {graded === true ? <Check /> : graded === false ? <X /> : null}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
            <div className="quiz-summary__actions">
              <button type="button" className="btn btn--ghost" onClick={resetQuiz}>
                <RotateCcw aria-hidden="true" /> {t('Try again')}
              </button>
              {tally.wrongIndexes.length > 0 && (
                <button type="button" className="btn btn--primary" onClick={askAboutMistakes} disabled={busy}>
                  {t('Ask the coach about my mistakes')}
                </button>
              )}
            </div>
          </div>
        ) : item ? (
          <div className="quiz-stage">
            <p className="quiz-stage__eyebrow">{t('Question {number}', { number: index + 1 })}</p>

            {item.type === 'choice' && (
              <>
                <p className="quiz-stage__prompt">{item.prompt}</p>
                <div className="quiz-options" role="group" aria-label={item.prompt}>
                  {item.options.map((option, optionIndex) => {
                    const selected = response === optionIndex;
                    const isCorrectOption = optionIndex === item.answer;
                    const showRight = isRevealed && isCorrectOption;
                    const showWrong = isRevealed && selected && !isCorrectOption;
                    const classes = [
                      'quiz-option',
                      selected && 'is-selected',
                      showRight && 'is-right',
                      showWrong && 'is-wrong',
                    ]
                      .filter(Boolean)
                      .join(' ');
                    return (
                      <button
                        key={optionIndex}
                        type="button"
                        className={classes}
                        aria-pressed={selected}
                        disabled={isRevealed}
                        onClick={() => pickOption(optionIndex)}
                      >
                        <span className="quiz-option__head">
                          <span className="quiz-option__letter">{String.fromCharCode(65 + optionIndex)}.</span>
                          <span className="quiz-option__text">{option}</span>
                          {selected && isRevealed && <span className="quiz-option__yours">{t('(Your answer)')}</span>}
                          {showRight && (
                            <span className="quiz-badge quiz-badge--right">
                              <Check aria-hidden="true" /> {t('Correct answer')}
                            </span>
                          )}
                          {showWrong && (
                            <span className="quiz-badge quiz-badge--wrong">
                              <X aria-hidden="true" /> {t('Incorrect')}
                            </span>
                          )}
                        </span>
                        {showRight && item.explain && <span className="quiz-option__explain">{item.explain}</span>}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {item.type === 'gap' && (
              <>
                {item.hint && (
                  <p className="quiz-tip">
                    <Lightbulb aria-hidden="true" />
                    <span>
                      <strong>{t('Tip:')}</strong> {item.hint}
                    </span>
                  </p>
                )}
                <p className="quiz-stage__prompt quiz-stage__prompt--gap">
                  {item.prompt.split(BLANK).map((segment, blank, all) => {
                    const blankRight = isRevealed && gapMatches(gapWords[blank] ?? '', item.answers[blank]);
                    const blankWrong = isRevealed && !blankRight;
                    return (
                      <Fragment key={blank}>
                        {segment}
                        {blank < all.length - 1 && (
                          <input
                            ref={(el) => {
                              gapInputs.current[blank] = el;
                            }}
                            className={['exercise__blank', blankRight && 'is-right', blankWrong && 'is-wrong'].filter(Boolean).join(' ')}
                            value={gapWords[blank] ?? ''}
                            onFocus={() => {
                              focusedBlank.current = blank;
                            }}
                            onChange={(event) => typeGap(blank, event.target.value, item.answers.length)}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' && !isRevealed && gapWords.some((word) => word.trim().length > 0)) {
                                event.preventDefault();
                                checkGap();
                              }
                            }}
                            disabled={isRevealed}
                            aria-label={t('Word {number} of the sentence', { number: blank + 1 })}
                            autoComplete="off"
                            autoCapitalize="off"
                            spellCheck={false}
                            size={Math.max(4, Math.min(18, item.answers[blank].split('|')[0].length + 2))}
                          />
                        )}
                      </Fragment>
                    );
                  })}
                </p>
                {!isRevealed && (
                  <div className="quiz-gap-actions">
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={revealGapHint}
                      disabled={gapHintIndex === null}
                    >
                      <Lightbulb aria-hidden="true" /> {t('Show hint')}
                    </button>
                    <button
                      type="button"
                      className="btn btn--primary btn--sm"
                      onClick={checkGap}
                      disabled={!gapWords.some((word) => word.trim().length > 0)}
                    >
                      {t('Check')}
                    </button>
                  </div>
                )}
                {isRevealed && (
                  <div className={['quiz-feedback', gradeItem(item, response) ? 'is-right' : 'is-wrong'].join(' ')}>
                    <p className="quiz-feedback__title">
                      {gradeItem(item, response)
                        ? t('Correct answer')
                        : t('Answer: {answer}', { answer: rightAnswer(item) })}
                    </p>
                    {item.explain && <p className="quiz-feedback__explain">{item.explain}</p>}
                  </div>
                )}
              </>
            )}

            {item.type === 'free' && (
              <>
                <p className="quiz-stage__prompt">{item.prompt}</p>
                <textarea
                  className="exercise__text"
                  rows={4}
                  value={typeof response === 'string' ? response : ''}
                  onChange={(event) => typeFree(event.target.value)}
                  placeholder={t('Write your answer')}
                  aria-label={item.prompt}
                  disabled={busy}
                />
                <div>
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    disabled={!(typeof response === 'string' && response.trim()) || busy}
                    onClick={() => sendFree(item.prompt, typeof response === 'string' ? response : '')}
                  >
                    {t('Send to the coach')}
                  </button>
                </div>
              </>
            )}
          </div>
        ) : null}
      </div>

      <footer className="quiz-panel__foot">
        <button type="button" className="btn btn--ghost" onClick={goBack} disabled={!showSummary && index === 0}>
          <ArrowLeft aria-hidden="true" /> {t('Back')}
        </button>
        {!showSummary && (
          <button type="button" className="btn btn--primary" onClick={goNext}>
            {isLast ? t('See results') : t('Next')} <ArrowRight aria-hidden="true" />
          </button>
        )}
      </footer>
    </aside>
  );
}
