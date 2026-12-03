import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, Check, Star, X } from 'lucide-react';
import { QuestionView, type ItemState } from '../components/Question';
import { CountUp } from '../components/charts';
import { ConfirmSheet, Notice, ProgressBar, Spinner, formatClock } from '../components/ui';
import { Fireworks } from '../components/Fireworks';
import { bundledTest, diagnosticTest } from '../content';
import { errorText } from '../lib/bridge';
import { playSound } from '../lib/sound';
import {
  clearDraft,
  createSessionTimer,
  draftElapsedSeconds,
  draftKey,
  localDrafts,
  readSessionDraft,
  writeSessionDraft,
  type SessionDraft,
} from '../lib/drafts';
import { gradeChoice, gradeCloze, gradeReorder, isWritingLongEnough, shuffleWords } from '../lib/grading';
import { nextStreak, localDate } from '../lib/progress';
import { tn } from '../lib/i18n';
import { useT, type Translate } from '../lib/i18n/react';
import { isReviewable, newReviewItem, scheduleReview } from '../lib/srs';
import { createSteps, type Steps } from '../lib/steps';
import { enterPressesPrimary } from '../lib/keyboard';
import { overallPercent, skillPercents, starsFor, toeflEstimate, XP, type SkillMap } from '../lib/scoring';
import { useAuth } from '../state/auth';
import { useAppData } from '../state/appData';
import { useToast } from '../state/toast';
import {
  SKILL_LABEL,
  SKILLS,
  type AnswerRecord,
  type AttemptKind,
  type Passage,
  type Question,
  type ReviewRow,
  type TestDef,
} from '../lib/types';

interface Summary {
  kind: TestDef['kind'];
  title: string;
  pct: number;
  predicted: number | null;
  skills: SkillMap;
  correct: number;
  total: number;
  stars: number;
  xp: number;
  attemptId: string | null;
}

function uniquePassages(rows: ReviewRow[]): Passage[] {
  const found = new Map<string, Passage>();
  for (const row of rows) {
    if (row.payload.passage) found.set(row.payload.passage.id, row.payload.passage);
  }
  return [...found.values()];
}

function wordsFor(question: Question): string[] {
  return question.type === 'reorder' ? shuffleWords(question.answer, question.id) : [];
}

function isObjective(question: Question): boolean {
  return question.type === 'choice' || question.type === 'cloze' || question.type === 'reorder';
}

function isAnswered(question: Question, state: ItemState, words: string[]): boolean {
  switch (question.type) {
    case 'choice':
      return typeof state.choice === 'number';
    case 'cloze':
      return (state.cloze ?? []).some((value) => value.length > 0);
    case 'reorder':
      return (state.order ?? []).length === words.length && words.length > 0;
    case 'writing':
      return isWritingLongEnough(state.text ?? '') && (state.feedback !== undefined || state.selfScore !== undefined);
    case 'speaking':
      return state.feedback !== undefined || state.selfScore !== undefined;
  }
}

function recordFor(question: Question, state: ItemState, words: string[]): { record: AnswerRecord; blanks?: boolean[] } {
  switch (question.type) {
    case 'choice': {
      const fraction = gradeChoice(question, state.choice ?? null);
      return { record: { id: question.id, skill: question.skill, fraction, response: state.choice ?? null } };
    }
    case 'cloze': {
      const response = state.cloze ?? [];
      const graded = gradeCloze(question, response);
      return { record: { id: question.id, skill: question.skill, fraction: graded.fraction, response }, blanks: graded.correct };
    }
    case 'reorder': {
      const response = (state.order ?? []).map((index) => words[index]);
      return {
        record: { id: question.id, skill: question.skill, fraction: gradeReorder(question, response), response: response.join(' ') },
      };
    }
    case 'writing': {
      const score = state.feedback?.score ?? state.selfScore ?? 0;
      return { record: { id: question.id, skill: question.skill, fraction: score / 5, response: state.text ?? '' } };
    }
    case 'speaking': {
      const score = state.feedback?.score ?? state.selfScore ?? 0;
      return { record: { id: question.id, skill: question.skill, fraction: score / 5, response: state.transcript ?? '[recording]' } };
    }
  }
}

// A recording's address only works in the page that made it, so a kept session keeps the words and the scores only.
function withoutRecordings(items: Record<string, ItemState>): Record<string, ItemState> {
  const kept: Record<string, ItemState> = {};
  for (const [id, state] of Object.entries(items)) {
    const copy: ItemState = { ...state };
    delete copy.audioUrl;
    kept[id] = copy;
  }
  return kept;
}

function exitPath(kind: TestDef['kind'] | undefined, isReview: boolean): string {
  if (isReview || kind === 'review') return '/review';
  if (kind === 'lesson' || kind === 'checkpoint') return '/roadmap';
  if (kind === 'diagnostic') return '/';
  return '/study';
}

export function RunnerScreen() {
  const navigate = useNavigate();
  const t = useT();
  const location = useLocation();
  const params = useParams();
  const { backend } = useAuth();
  const { profile, patchProfile, skills: currentSkills, reloadSkills } = useAppData();
  const { notify } = useToast();
  const isReview = location.pathname === '/play/review';
  const isDiagnostic = location.pathname === '/play/diagnostic' || params.kind === 'diagnostic';

  const [test, setTest] = useState<TestDef | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [items, setItems] = useState<Record<string, ItemState>>({});
  const [results, setResults] = useState<Record<string, AnswerRecord>>({});
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [blankMarks, setBlankMarks] = useState<Record<string, boolean[]>>({});
  const [summary, setSummary] = useState<Summary | null>(null);
  // A finished lesson or test plays its chime once, when its summary appears.
  useEffect(() => {
    if (summary) playSound('complete');
  }, [summary]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [confirmLeave, setConfirmLeave] = useState(false);
  // True when this session was picked up from the draft kept on this device.
  const [resumed, setResumed] = useState(false);
  const startedAt = useRef(Date.now());
  // Tracks active time inside the lesson only; pauses when leaving or hiding the window.
  const sessionTimer = useRef(createSessionTimer(0));
  const pendingDraft = useRef<{ key: string; draft: Omit<SessionDraft, 'elapsedSeconds'> } | null>(null);
  // The steps of one session's save, and the id its attempt gets, so a retry after a failure never writes twice.
  const steps = useRef<Steps>(createSteps());
  const attemptRef = useRef<string | null>(null);
  // The page whose test is loaded. Until the test of this page is in, the session is not kept, so an old session
  // cannot overwrite the draft of the page that is opening.
  const loadedFor = useRef<string | null>(null);
  const drafts = useMemo(() => localDrafts(), []);
  const profileId = profile?.id ?? null;

  const flushDraft = useCallback(() => {
    const current = pendingDraft.current;
    if (!current) return;
    writeSessionDraft(drafts, current.key, {
      ...current.draft,
      elapsedSeconds: sessionTimer.current.seconds(),
    });
  }, [drafts]);

  useEffect(() => {
    let active = true;
    setTest(null);
    setLoadError(null);
    setSummary(null);
    setIndex(0);
    setItems({});
    setResults({});
    setRevealed({});
    setBlankMarks({});
    setResumed(false);
    sessionTimer.current.pause();
    sessionTimer.current.reset(0);
    setElapsed(0);
    startedAt.current = Date.now();
    pendingDraft.current = null;
    steps.current.reset();
    attemptRef.current = null;
    loadedFor.current = null;

    const load = async (): Promise<TestDef> => {
      if (!backend) throw new Error('Sign in to start a session.');
      if (isReview) {
        const now = Date.now();
        const rows = (await backend.listReviewItems())
          .filter((row) => new Date(row.due_at).getTime() <= now)
          .sort((a, b) => a.due_at.localeCompare(b.due_at))
          .slice(0, 20);
        if (rows.length === 0) throw new Error('Nothing is due right now. Come back after your next lesson.');
        return {
          id: 'review',
          title: 'Daily review',
          subtitle: tn('{count} question due', '{count} questions due', rows.length, { count: rows.length }),
          kind: 'review',
          skill: 'mixed',
          minutes: Math.max(2, rows.length),
          passages: uniquePassages(rows),
          questions: rows.map((row) => {
            const base = row.payload.question;
            const sep = row.item_key.indexOf(':');
            const current =
              sep > 0
                ? bundledTest(row.item_key.slice(0, sep))?.questions.find((item) => item.id === row.item_key.slice(sep + 1))
                : undefined;
            if (!current) return { ...base, id: row.item_key };
            return {
              ...base,
              ...(current.image && !base.image ? { image: current.image } : {}),
              ...(base.type === 'cloze' && current.type === 'cloze' && current.hint && !base.hint ? { hint: current.hint } : {}),
              id: row.item_key,
            } as Question;
          }),
        };
      }
      if (isDiagnostic) return diagnosticTest();
      const bundled = bundledTest(params.id ?? '');
      if (bundled) return bundled;
      if (params.kind === 'test') {
        const row = await backend.getTest(params.id ?? '');
        if (!row) throw new Error('This set could not be found. It may have been removed.');
        return {
          id: row.id,
          title: row.title,
          subtitle: row.description || `${row.level} · ${tn('{count} question', '{count} questions', row.content.questions.length, { count: row.content.questions.length })}`,
          kind: 'practice',
          skill: row.skill,
          minutes: row.minutes,
          passages: row.content.passages,
          questions: row.content.questions,
        };
      }
      throw new Error('This lesson could not be found.');
    };

    const page = location.pathname;
    load()
      .then((loaded) => {
        if (!active) return;
        setTest(loaded);
        loadedFor.current = page;
        // A session left on this page is picked up where the learner stopped, when it is the same test.
        const saved = profileId ? readSessionDraft(drafts, draftKey(profileId, page), loaded.id, loaded.questions.length) : null;
        if (!saved) return;
        setIndex(saved.index);
        setItems(saved.items as Record<string, ItemState>);
        setResults(saved.results as Record<string, AnswerRecord>);
        setRevealed(saved.revealed);
        setBlankMarks(saved.blankMarks);
        const savedSeconds = draftElapsedSeconds(saved);
        sessionTimer.current.reset(savedSeconds);
        setElapsed(savedSeconds);
        startedAt.current = saved.startedAt;
        setResumed(true);
      })
      .catch((error: unknown) => {
        if (active) setLoadError(errorText(error));
      });
    return () => {
      active = false;
    };
  }, [backend, isReview, isDiagnostic, params.kind, params.id, location.pathname, profileId, drafts]);

  // Keeps the session on this device as the learner goes, so leaving the page does not lose it. A finished session
  // removes its draft, and a session with nothing answered keeps none.
  useEffect(() => {
    if (!test || !profileId || loadedFor.current !== location.pathname) return;
    const key = draftKey(profileId, location.pathname);
    const answered = index > 0 || Object.keys(results).length > 0 || Object.keys(items).length > 0;
    if (summary || !answered) {
      pendingDraft.current = null;
      clearDraft(drafts, key);
      return;
    }
    const draftBase: Omit<SessionDraft, 'elapsedSeconds'> = {
      testId: test.id,
      index,
      startedAt: startedAt.current,
      items: withoutRecordings(items),
      results,
      revealed,
      blankMarks,
    };
    pendingDraft.current = { key, draft: draftBase };
    writeSessionDraft(drafts, key, {
      ...draftBase,
      elapsedSeconds: sessionTimer.current.seconds(),
    });
  }, [test, profileId, drafts, location.pathname, summary, index, items, results, revealed, blankMarks]);

  const learn = test !== null && (test.kind === 'lesson' || test.kind === 'checkpoint' || test.kind === 'review' || test.kind === 'practice');
  const questions = test?.questions ?? [];
  const total = questions.length;
  const question = questions[index] ?? null;
  const state: ItemState = question ? items[question.id] ?? {} : {};
  const words = useMemo(() => (question ? wordsFor(question) : []), [question]);
  const passage = question?.passageId && test ? test.passages.find((item) => item.id === question.passageId) : undefined;
  const checked = question ? Boolean(revealed[question.id]) : false;
  const answerable = question ? isAnswered(question, state, words) : false;
  const isLast = index >= total - 1;
  // A word order that was wrong stays open for another check: the words are moved, and the first try is the one that counts.
  const retrying = Boolean(question && learn && question.type === 'reorder' && results[question.id] && !revealed[question.id]);

  // Runs the clock only while the learner is actively inside this lesson and the window is visible.
  useEffect(() => {
    if (!test || summary || confirmLeave) {
      sessionTimer.current.pause();
      return undefined;
    }
    if (!document.hidden) sessionTimer.current.start();
    const onVisibility = () => {
      if (document.hidden) {
        sessionTimer.current.pause();
        setElapsed(sessionTimer.current.seconds());
        flushDraft();
      } else {
        sessionTimer.current.start();
      }
    };
    const onHide = () => {
      sessionTimer.current.pause();
      flushDraft();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onHide);
    const interval = window.setInterval(() => setElapsed(sessionTimer.current.tick()), 1000);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onHide);
      sessionTimer.current.pause();
      flushDraft();
    };
  }, [test, summary, confirmLeave, flushDraft]);

  const update = (patch: ItemState) => {
    if (!question) return;
    setItems((previous) => ({ ...previous, [question.id]: { ...previous[question.id], ...patch } }));
  };

  const finish = async (finalResults: Record<string, AnswerRecord>) => {
    if (!test || !backend || !profile) return;
    setSaving(true);
    setSaveError(null);
    const run = steps.current;
    try {
      const answers = test.questions.map((item) => finalResults[item.id]).filter((item): item is AnswerRecord => Boolean(item));
      const skills = skillPercents(answers);
      const pct = overallPercent(skills);
      const correct = answers.filter((answer) => answer.fraction >= 1).length;
      sessionTimer.current.pause();
      const duration = sessionTimer.current.seconds();
      setElapsed(duration);
      const predicted = test.kind === 'diagnostic' || test.kind === 'mock' ? toeflEstimate(pct) : null;
      const bonus =
        test.kind === 'diagnostic' ? XP.diagnostic : test.kind === 'checkpoint' ? XP.checkpoint : test.kind === 'lesson' ? XP.lesson : 0;
      const xp = correct * (isReview ? XP.review : XP.correct) + answers.length * XP.attempt + bonus;

      // The attempt gets its id once. A retry after a failure finds the same attempt instead of saving it again.
      if (!isReview && !attemptRef.current) attemptRef.current = crypto.randomUUID();
      const attemptId: string | null = isReview ? null : attemptRef.current;
      if (attemptId) {
        const kind: AttemptKind =
          test.kind === 'diagnostic' ? 'diagnostic' : test.kind === 'mock' ? 'mock' : test.kind === 'checkpoint' ? 'checkpoint' : test.kind === 'lesson' ? 'lesson' : 'practice';
        await run.run('attempt', async () => {
          try {
            await backend.insertAttempt({
              id: attemptId,
              kind,
              ref_id: test.id,
              title: test.title,
              score_pct: pct,
              predicted,
              skills,
              answers,
              duration_s: duration,
              xp,
            });
          } catch (error) {
            // A save that reached the database before the connection failed is found again by its id.
            if (!(await backend.getAttempt(attemptId).catch(() => null))) throw error;
          }
        });
      }

      await run.run('skills', async () => {
        if (test.kind === 'diagnostic') {
          await backend.setSkillScores(skills);
        } else if (!isReview && Object.keys(skills).length > 0) {
          const merged: SkillMap = {};
          for (const skill of SKILLS) {
            const fresh = skills[skill];
            const previous = currentSkills[skill];
            if (fresh === undefined) continue;
            merged[skill] = previous === undefined ? fresh : Math.round(previous * 0.7 + fresh * 0.3);
          }
          await backend.setSkillScores(merged);
        }
      });
      if (!isReview) await reloadSkills();

      if (test.kind === 'lesson' || test.kind === 'checkpoint') {
        await run.run('progress', async () => {
          const rows = await backend.listLessonProgress();
          const previous = rows.find((row) => row.lesson_id === test.id);
          const stars = starsFor(pct);
          await backend.upsertLessonProgress({
            lesson_id: test.id,
            stars: Math.max(previous?.stars ?? 0, stars),
            best_pct: Math.max(previous?.best_pct ?? 0, pct),
            attempts: (previous?.attempts ?? 0) + 1,
            completed_at: stars >= 1 ? (previous?.completed_at ?? new Date().toISOString()) : (previous?.completed_at ?? null),
          });
        });
      }

      await run.run('review', async () => {
        const existing = await backend.listReviewItems();
        const byKey = new Map(existing.map((row) => [row.item_key, row]));
        const updates: ReviewRow[] = [];
        for (const item of test.questions) {
          if (!isReviewable(item)) continue;
          const answer = finalResults[item.id];
          if (!answer) continue;
          const correctAnswer = answer.fraction >= 1;
          if (isReview) {
            const row = byKey.get(item.id);
            if (row) updates.push(scheduleReview(row, correctAnswer));
          } else if (!correctAnswer) {
            const key = `${test.id}:${item.id}`;
            const row = byKey.get(key);
            const passageForItem = item.passageId ? test.passages.find((entry) => entry.id === item.passageId) : undefined;
            const payload = { question: item, passage: passageForItem };
            updates.push(row ? scheduleReview(row, false) : newReviewItem(key, item.skill, payload));
          }
        }
        if (updates.length > 0) await backend.upsertReviewItems(updates);
      });

      const today = localDate();
      await run.run('profile', () =>
        patchProfile({
          xp: profile.xp + xp,
          streak: nextStreak(profile.last_active, profile.streak, today),
          last_active: today,
        }),
      );

      pendingDraft.current = null;
      setSummary({
        kind: test.kind,
        title: test.title,
        pct,
        predicted,
        skills,
        correct,
        total: answers.length,
        stars: starsFor(pct),
        xp,
        attemptId,
      });
    } catch (error) {
      setSaveError(t(errorText(error)));
      notify(t('We could not save your progress. Please try again.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const advance = (current: Record<string, AnswerRecord>) => {
    if (index + 1 < total) {
      setIndex((value) => value + 1);
      return;
    }
    void finish(current);
  };

  const primary = () => {
    if (!question || !test || !answerable || saving) return;
    setResumed(false);
    if (retrying) {
      // The words were moved after a wrong check: a right order opens the answer.
      if (recordFor(question, state, words).record.fraction >= 1) setRevealed((previous) => ({ ...previous, [question.id]: true }));
      return;
    }
    if (!results[question.id]) {
      const { record, blanks } = recordFor(question, state, words);
      setResults((previous) => ({ ...previous, [question.id]: record }));
      // Learning shows the answer at once, so that is when it sounds. A test keeps its answers to itself until the end.
      if (learn) playSound(record.fraction >= 1 ? 'correct' : 'wrong');
      if (blanks) setBlankMarks((previous) => ({ ...previous, [question.id]: blanks }));
      if (learn && isObjective(question)) {
        // A wrong word order stays open, so the words can be moved and checked again.
        if (question.type === 'reorder' && record.fraction < 1) return;
        setRevealed((previous) => ({ ...previous, [question.id]: true }));
        return;
      }
      advance({ ...results, [question.id]: record });
      return;
    }
    advance(results);
  };

  const primaryRef = useRef(primary);
  primaryRef.current = primary;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target?.tagName === 'TEXTAREA' || target?.tagName === 'INPUT';
      if (event.key === 'Enter' && enterPressesPrimary(target?.tagName, event.shiftKey)) {
        primaryRef.current();
      }
      if (!typing && question?.type === 'choice' && !checked && /^[1-4]$/.test(event.key)) {
        const option = Number(event.key) - 1;
        if (option < question.options.length) update({ choice: option });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const exit = () => {
    const answered = Object.keys(results).length;
    if (!summary && answered > 0) {
      setConfirmLeave(true);
      return;
    }
    navigate(exitPath(test?.kind, isReview));
  };

  // Starts the session again from its first question. The kept session is forgotten with it.
  const startAgain = () => {
    setIndex(0);
    setItems({});
    setResults({});
    setRevealed({});
    setBlankMarks({});
    sessionTimer.current.reset(0);
    setElapsed(0);
    startedAt.current = Date.now();
    pendingDraft.current = null;
    setResumed(false);
  };

  if (loadError) {
    return (
      <div className="runner">
        <div className="runner__top">
          <button className="btn btn--icon" onClick={() => navigate('/')} aria-label={t('Back')}>
            <X />
          </button>
        </div>
        <div className="runner__body">
          <div className="runner__inner">
            <Notice tone="error">{t(loadError)}</Notice>
            <div>
              <button className="btn btn--ghost" onClick={() => navigate('/')}>
                {t('Back to today')}
              </button>
            </div>
          </div>
        </div>
        <div />
      </div>
    );
  }

  if (!test) {
    return (
      <div className="auth" role="status">
        <Spinner dark />
        <span className="sr-only">{t('Loading session')}</span>
      </div>
    );
  }

  if (summary) {
    return <Completion summary={summary} onExit={() => navigate(exitPath(summary.kind, isReview))} />;
  }

  const correctBlanks = question && checked ? blankMarks[question.id] : undefined;
  const correctNow = question && results[question.id] ? results[question.id].fraction : null;
  // A word order solved on a later check: the first try was wrong, so the answer is partly right.
  const solvedLater = Boolean(question && checked && learn && question.type === 'reorder' && correctNow !== null && correctNow < 1);
  const feedbackText =
    question && retrying
      ? t('Not quite. Change the order, then check again.')
      : question && checked && correctNow !== null
        ? correctNow >= 1
          ? t('Correct. Nice work.')
          : solvedLater
            ? t('Correct now. Keep this order in mind.')
            : correctNow > 0
              ? t('Partly right. Look at the explanation.')
              : t('Not quite. Read the explanation, then continue.')
        : question && results[question.id] && !checked
          ? t('Answer saved.')
          : null;
  const feedbackTone = retrying
    ? 'bad'
    : correctNow !== null && correctNow >= 1
      ? 'good'
      : solvedLater || (correctNow !== null && correctNow > 0)
        ? 'partial'
        : checked
          ? 'bad'
          : 'idle';
  const label = !question
    ? t('Finish')
    : retrying
      ? t('Check again')
      : results[question.id]
        ? isLast
          ? t('Finish')
          : t('Continue')
        : learn && isObjective(question)
          ? t('Check')
          : isLast
            ? t('Finish')
            : t('Next');

  return (
    <div className="runner">
      <div className="runner__top">
        <button className="btn btn--icon" onClick={exit} aria-label={t('Leave session')}>
          <X />
        </button>
        <span className="runner__title">{t(test.title)}</span>
        <span className="runner__timer">{formatClock(elapsed)}</span>
      </div>
      <div className="runner__progress">
        <ProgressBar value={index} max={Math.max(1, total)} label={t('Progress')} />
      </div>

      <div className="runner__body">
        {resumed && (
          <div className="runner__inner">
            <Notice tone="info">
              {t('You picked up where you left off.')}{' '}
              <button className="btn btn--text btn--sm" onClick={startAgain}>
                {t('Start again')}
              </button>
            </Notice>
          </div>
        )}
        <AnimatePresence mode="wait" initial={false}>
          {question && (
            <motion.div
              key={question.id}
              className="runner__inner"
              initial={{ opacity: 0, x: 22 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -22 }}
              transition={{ duration: 0.24, ease: [0.2, 0.8, 0.2, 1] }}
            >
              <span className="small muted runner__count">
                {t('Question {number} of {total} · {skill}', {
                  number: index + 1,
                  total,
                  skill: t(SKILL_LABEL[question.skill]),
                })}
              </span>
              <QuestionView
                question={question}
                passage={passage}
                state={state}
                reveal={checked}
                locked={checked || saving}
                words={words}
                correctBlanks={correctBlanks}
                onChange={update}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <div className="runner__foot">
        <div className="runner__foot-status" aria-live="polite">
          {saveError ? (
            <span className="text-red">{saveError}</span>
          ) : feedbackText ? (
            <span className={`feedback-line--${feedbackTone}`}>{feedbackText}</span>
          ) : (
            <span className="muted small">
              {learn ? t('Answer, then check.') : t('Answer each question. Feedback comes at the end.')}
            </span>
          )}
        </div>
        <button className="btn btn--primary" onClick={primary} disabled={!answerable || saving}>
          {saving ? <Spinner /> : null}
          {label}
          {!saving && (label === t('Check') || label === t('Check again') ? <Check /> : <ArrowRight />)}
        </button>
      </div>
      {confirmLeave && (
        <ConfirmSheet
          title={t('Leave this session?')}
          confirmLabel={t('Leave')}
          onConfirm={() => navigate(exitPath(test?.kind, isReview))}
          onClose={() => setConfirmLeave(false)}
        >
          {t('Your answers stay on this device, so you can carry on later. Finish the session to save your progress.')}
        </ConfirmSheet>
      )}
    </div>
  );
}

function Completion({ summary, onExit }: { summary: Summary; onExit: () => void }) {
  const navigate = useNavigate();
  const t: Translate = useT();
  const isLesson = summary.kind === 'lesson' || summary.kind === 'checkpoint';
  const isDiagnostic = summary.kind === 'diagnostic';
  const score = isDiagnostic && summary.predicted !== null ? summary.predicted : summary.pct;
  const suffix = isDiagnostic && summary.predicted !== null ? ' / 120' : '%';

  return (
    <div className="runner">
      <div className="runner__top">
        <span className="runner__title">{t(summary.title)}</span>
      </div>
      <div className="runner__progress">
        <ProgressBar value={100} max={100} />
      </div>
      <div className="runner__body">
        <motion.div className="runner__inner completion" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}>
          <div className="completion__score" aria-live="polite">
            <CountUp to={score} />
            {suffix}
          </div>
          {isLesson && (
            <div className="stars" aria-label={t('{stars} of 3 stars', { stars: summary.stars })}>
              {[1, 2, 3].map((value) => (
                <motion.span
                  key={value}
                  initial={{ scale: 0, rotate: -30 }}
                  animate={{ scale: 1, rotate: 0 }}
                  transition={{ delay: 0.25 + value * 0.15, type: 'spring', stiffness: 260, damping: 14 }}
                  className={value <= summary.stars ? '' : 'is-off'}
                >
                  <Star fill={value <= summary.stars ? 'currentColor' : 'none'} />
                </motion.span>
              ))}
            </div>
          )}
          <p className="muted">
            {t('+{xp} XP · {correct} of {total} correct', { xp: summary.xp, correct: summary.correct, total: summary.total })}
          </p>
          {Object.keys(summary.skills).length > 0 && (
            <div className="skill-summary">
              {SKILLS.filter((skill) => summary.skills[skill] !== undefined).map((skill) => (
                <div key={skill} className="plan__row">
                  <span className="skill-summary__name">{t(SKILL_LABEL[skill])}</span>
                  <div className="progress skill-summary__bar">
                    <motion.div
                      className="progress__bar"
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: (summary.skills[skill] ?? 0) / 100 }}
                      transition={{ duration: 0.9, ease: [0.2, 0.8, 0.2, 1] }}
                    />
                  </div>
                  <span>{summary.skills[skill]}</span>
                </div>
              ))}
            </div>
          )}
          <div className="row row--wrap row--center">
            {isDiagnostic && summary.attemptId && (
              <button className="btn btn--primary" onClick={() => navigate(`/report/${summary.attemptId}`)}>
                {t('See my report')} <ArrowRight />
              </button>
            )}
            <button className={isDiagnostic ? 'btn btn--ghost' : 'btn btn--primary'} onClick={onExit}>
              {summary.kind === 'lesson' || summary.kind === 'checkpoint'
                ? t('Back to roadmap')
                : summary.kind === 'review'
                  ? t('Back to review')
                  : t('Done')}
            </button>
          </div>
        </motion.div>
      </div>
      {isLesson && summary.stars >= 3 && <Fireworks />}
      <div />
    </div>
  );
}
