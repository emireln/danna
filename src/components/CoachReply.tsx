// One reply of the coach as the learner sees it: its text, compact quiz launch cards (opening the split
// interactive quiz panel), feedback, vocabulary, app actions, quick replies, and subtle hover tools.
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import { ArrowRight, BookOpen, BookmarkCheck, BookmarkPlus, Copy, FileText, Image as ImageIcon, Pencil, RotateCcw, Sparkles, Square, Volume2 } from 'lucide-react';
import { bundledTest } from '../content';
import {
  averageScore,
  isAppRoute,
  parseCoachReply,
  spokenText,
  type AppAction,
  type CoachPart,
  type Exercise,
  type Feedback,
  type VocabItem,
} from '../lib/coachReply';
import { vocabCloze, vocabKey } from '../lib/coachVocab';
import { localDrafts, type DraftStore } from '../lib/drafts';
import { getLocale, tn } from '../lib/i18n';
import { useT } from '../lib/i18n/react';
import { narrate, type Narration } from '../lib/speech';
import type { TextStore } from '../lib/textStore';
import type { TutorAttachment } from '../lib/types';
import { quizTally, readQuizProgress, type ActiveCoachQuiz } from './CoachQuizPanel';

// The coach's text is shown as Markdown. Links are shown as plain words: the coach does not open web pages.
const replyParts: Components = {
  a: ({ children }) => <span>{children}</span>,
};

/** Whether the app can open a path the coach suggests: a known page, and a lesson or test that exists. */
export function canOpen(path: string): boolean {
  if (!isAppRoute(path)) return false;
  const item = /^\/play\/(lesson|test)\/(.+)$/.exec(path);
  return item ? bundledTest(item[2]) !== null : true;
}

/** Reads text aloud with the voice the learner chose. A press stops it. */
export function ListenButton({ text, label, compact = false }: { text: string; label?: string; compact?: boolean }) {
  const t = useT();
  const [playing, setPlaying] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const narration = useRef<Narration | null>(null);

  useEffect(() => () => narration.current?.stop(), []);

  const toggle = () => {
    if (narration.current) {
      narration.current.stop();
      return;
    }
    setNotice(null);
    narration.current = narrate(text, {
      onStart: () => setPlaying(true),
      onEnd: () => {
        narration.current = null;
        setPlaying(false);
      },
      onNotice: (message) => setNotice(message),
    });
  };

  const name = label ?? (playing ? t('Stop reading') : t('Read aloud'));
  return (
    <span className={compact ? 'coach-listen coach-listen--compact' : 'coach-listen'}>
      <button type="button" className={compact ? 'btn btn--ghost btn--icon btn--sm' : 'turn__tool'} onClick={toggle} aria-pressed={playing} aria-label={name} title={name}>
        {playing ? <Square aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
        {!compact && <span>{playing ? t('Stop reading') : t('Read aloud')}</span>}
      </button>
      {notice && <span className="coach-listen__notice small muted">{notice}</span>}
    </span>
  );
}

/** Compact Gemini-style card inside a chat turn that launches (or focuses) the split Interactive Quiz Panel. */
function QuizLaunchCard({
  quizKey,
  exercise,
  storeKey,
  active,
  quizVersion,
  onOpen,
}: {
  quizKey: string;
  exercise: Exercise;
  storeKey: string | null;
  active: boolean;
  quizVersion: number;
  onOpen?: (quiz: ActiveCoachQuiz) => void;
}) {
  const t = useT();
  const store = useMemo<DraftStore | null>(() => localDrafts(), []);
  const tally = useMemo(() => {
    const progress = readQuizProgress(store, storeKey, exercise.items.length);
    return quizTally(exercise.items, progress);
  }, [store, storeKey, exercise.items, quizVersion]);

  const title = exercise.title || t('Interactive quiz');
  const countText = tn('{count} question', '{count} questions', exercise.items.length, { count: exercise.items.length });
  const meta =
    tally.answered > 0
      ? t('{count} · {correct} of {answered} correct', { count: countText, correct: tally.correct, answered: tally.answered })
      : t('{count} · Interactive quiz', { count: countText });

  return (
    <button
      type="button"
      className={active ? 'quiz-launch is-active' : 'quiz-launch'}
      onClick={() => onOpen?.({ key: quizKey, exercise, storeKey })}
      aria-label={t('Open quiz: {title}', { title })}
    >
      <span className="quiz-launch__icon" aria-hidden="true">
        <Sparkles />
      </span>
      <span className="quiz-launch__body">
        <span className="quiz-launch__title">{title}</span>
        <span className="quiz-launch__meta">{meta}</span>
      </span>
      <span className="quiz-launch__cta">
        {active ? t('Open') : t('Start')} <ArrowRight aria-hidden="true" />
      </span>
    </button>
  );
}

function FeedbackCard({ feedback }: { feedback: Feedback }) {
  const t = useT();
  const average = averageScore(feedback.scores);
  const number = (value: number) => value.toLocaleString(getLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return (
    <section className="reply-card reply-card--feedback" aria-label={feedback.title || t('Feedback')}>
      <header className="reply-card__head">
        <p className="reply-card__title">{feedback.title || t('Feedback')}</p>
        {average !== null && <span className="score-pill">{t('{score} of 5', { score: number(average) })}</span>}
      </header>
      {feedback.scores.length > 0 && (
        <ul className="score-list">
          {feedback.scores.map((item) => (
            <li key={item.label} className="score-row">
              <span className="score-row__label">{item.label}</span>
              <span className="score-row__bar" aria-hidden="true">
                <span style={{ width: `${(item.score / 5) * 100}%` }} />
              </span>
              <span className="score-row__value">{number(item.score)}</span>
            </li>
          ))}
        </ul>
      )}
      {feedback.summary && <p className="reply-card__summary">{feedback.summary}</p>}
      {feedback.corrections.length > 0 && (
        <div className="corrections">
          <p className="reply-card__label">{t('Corrections')}</p>
          <ol className="corrections__list">
            {feedback.corrections.map((item, index) => (
              <li key={index} className="correction">
                <p className="correction__line">
                  <del className="correction__before">{item.before}</del> <span className="correction__after">{item.after}</span>
                </p>
                {item.why && <p className="correction__why">{item.why}</p>}
              </li>
            ))}
          </ol>
        </div>
      )}
      {feedback.model && (
        <details className="reply-card__model">
          <summary>{t('A model version')}</summary>
          <p>{feedback.model}</p>
        </details>
      )}
    </section>
  );
}

function VocabCard({ item, saved, onSave }: { item: VocabItem; saved: boolean; onSave: (item: VocabItem) => Promise<boolean> }) {
  const t = useT();
  const [saving, setSaving] = useState(false);
  const usable = vocabCloze(item) !== null;
  const keep = async () => {
    setSaving(true);
    try {
      await onSave(item);
    } finally {
      setSaving(false);
    }
  };
  return (
    <article className="vocab-card">
      <div className="vocab-card__head">
        <span className="vocab-card__word">{item.word}</span>
        <ListenButton text={item.word} label={t('Listen to the word')} compact />
      </div>
      <p className="vocab-card__meaning">{item.meaning}</p>
      {item.example && <p className="vocab-card__example">{item.example}</p>}
      {item.note && <p className="vocab-card__note">{item.note}</p>}
      <div className="vocab-card__foot">
        {saved ? (
          <span className="vocab-card__saved">
            <BookmarkCheck aria-hidden="true" /> {t('In your review')}
          </span>
        ) : usable ? (
          <button type="button" className="btn btn--ghost btn--sm" onClick={keep} disabled={saving}>
            <BookmarkPlus aria-hidden="true" /> {t('Save to review')}
          </button>
        ) : (
          <span className="small muted">{t('This example does not use the word, so it cannot be saved.')}</span>
        )}
      </div>
    </article>
  );
}

function ActionRow({ actions, onNavigate }: { actions: AppAction[]; onNavigate: (to: string) => void }) {
  const usable = actions.filter((action) => canOpen(action.to));
  if (usable.length === 0) return null;
  return (
    <div className="action-row">
      {usable.map((action) => (
        <button key={`${action.to}-${action.label}`} type="button" className="action-row__item" onClick={() => onNavigate(action.to)}>
          {action.label} <ArrowRight aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}

export interface AssistantReplyProps {
  id: string;
  text: string;
  /** The reply is still being written: no tools yet, and a cursor at its end. */
  streaming?: boolean;
  /** The newest message of the chat: its quick replies and its tools show. */
  latest: boolean;
  /** A reply or a file is on its way: buttons that would start another one wait. */
  busy: boolean;
  /** The reply stopped because it ran out of room, so it can be continued. */
  cut: boolean;
  /** Where the answers of this reply's exercises are kept on this device. Null when they are not kept. */
  draftPrefix: string | null;
  /** The keys of the review items the learner already has, so a saved word shows as saved. */
  reviewKeys: ReadonlySet<string>;
  /** Currently open quiz key in the side panel, if any. */
  activeQuizKey?: string | null;
  /** Incremented when quiz progress changes so launch cards refresh their score summary. */
  quizVersion?: number;
  onOpenQuiz?: (quiz: ActiveCoachQuiz) => void;
  onSend: (text: string) => void;
  onSaveWord: (item: VocabItem) => Promise<boolean>;
  onNavigate: (to: string) => void;
  onRegenerate: () => void;
  onContinue: () => void;
  onCopy: (text: string) => void;
}

/** A reply of the coach: its parts in order, the quick replies under the newest one, and its tools. */
function AssistantReplyView({
  id,
  text,
  streaming = false,
  latest,
  busy,
  cut,
  draftPrefix,
  reviewKeys,
  activeQuizKey = null,
  quizVersion = 0,
  onOpenQuiz,
  onSend,
  onSaveWord,
  onNavigate,
  onRegenerate,
  onContinue,
  onCopy,
}: AssistantReplyProps) {
  const t = useT();
  const parts = useMemo(() => parseCoachReply(text), [text]);
  const chips = [...new Set(parts.flatMap((part) => (part.kind === 'chips' ? part.chips : [])))];
  const spoken = spokenText(parts);
  const plain = parts.flatMap((part) => (part.kind === 'text' ? [part.text] : [])).join('\n\n');

  const renderPart = (part: CoachPart, index: number) => {
    switch (part.kind) {
      case 'text':
        return (
          <div key={`text-${index}`} className="reply-text">
            <ReactMarkdown components={replyParts}>{part.text}</ReactMarkdown>
          </div>
        );
      case 'exercise': {
        const quizKey = `${id}:${index}`;
        return (
          <QuizLaunchCard
            key={`${id}-exercise-${index}`}
            quizKey={quizKey}
            exercise={part.exercise}
            storeKey={draftPrefix ? `${draftPrefix}:${index}` : null}
            active={activeQuizKey === quizKey}
            quizVersion={quizVersion}
            onOpen={onOpenQuiz}
          />
        );
      }
      case 'feedback':
        return <FeedbackCard key={`${id}-feedback-${index}`} feedback={part.feedback} />;
      case 'vocab':
        return (
          <div key={`${id}-vocab-${index}`} className="vocab-grid">
            {part.items.map((item) => (
              <VocabCard key={item.word} item={item} saved={reviewKeys.has(vocabKey(item.word))} onSave={onSaveWord} />
            ))}
          </div>
        );
      case 'actions':
        return <ActionRow key={`${id}-actions-${index}`} actions={part.actions} onNavigate={onNavigate} />;
      case 'chips':
        return null;
    }
  };

  return (
    <div className={`turn turn--coach${streaming ? ' is-writing' : ''}${latest ? ' is-latest' : ''}`}>
      <span className="turn__avatar" aria-hidden="true">
        <span className="turn__mark" />
      </span>
      <div className="turn__body">
        {parts.map(renderPart)}
        {streaming && <span className="turn__cursor" aria-hidden="true" />}
        {!streaming && latest && chips.length > 0 && (
          <div className="suggest suggest--replies" role="group" aria-label={t('Quick replies')}>
            {chips.map((chip) => (
              <button key={chip} type="button" onClick={() => onSend(chip)} disabled={busy}>
                {chip}
              </button>
            ))}
          </div>
        )}
        {!streaming && text.trim() && (
          <div className="turn__tools">
            <button type="button" className="turn__tool" onClick={() => onCopy(plain || text)} title={t('Copy')}>
              <Copy aria-hidden="true" /> <span>{t('Copy')}</span>
            </button>
            {spoken && <ListenButton text={spoken} />}
            {latest && cut && (
              <button type="button" className="turn__tool" onClick={onContinue} disabled={busy}>
                <ArrowRight aria-hidden="true" /> <span>{t('Continue')}</span>
              </button>
            )}
            {latest && (
              <button type="button" className="turn__tool" onClick={onRegenerate} disabled={busy}>
                <RotateCcw aria-hidden="true" /> <span>{t('Write it again')}</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// A reply that has been written does not change, so the chat draws it again only when its own text or its own state changes.
export const AssistantReply = memo(AssistantReplyView);

/** The learner's own message: a bubble, its files, and the actions under it. */
function LearnerTurnView({
  text,
  attachments,
  editable,
  busy,
  onCopy,
  onEdit,
  children,
}: {
  text: string;
  attachments: TutorAttachment[];
  editable: boolean;
  busy: boolean;
  onCopy: (text: string) => void;
  onEdit: () => void;
  children?: ReactNode;
}) {
  const t = useT();
  return (
    <div className="turn turn--user">
      {attachments.length > 0 && (
        <div className="turn__files">
          {attachments.map((file, index) => (
            <span key={`${file.name}-${index}`} className="file-chip file-chip--static">
              {file.kind === 'library' ? <BookOpen aria-hidden="true" /> : file.kind === 'image' ? <ImageIcon aria-hidden="true" /> : <FileText aria-hidden="true" />}
              <span className="file-chip__name">{file.name}</span>
            </span>
          ))}
        </div>
      )}
      {text && <div className="turn__bubble">{text}</div>}
      {children}
      {text && (
        <div className="turn__tools turn__tools--user">
          {editable && (
            <button type="button" className="turn__tool" onClick={onEdit} disabled={busy}>
              <Pencil aria-hidden="true" /> <span>{t('Edit and send again')}</span>
            </button>
          )}
          <button type="button" className="turn__tool" onClick={() => onCopy(text)} title={t('Copy')}>
            <Copy aria-hidden="true" /> <span>{t('Copy')}</span>
          </button>
        </div>
      )}
    </div>
  );
}

export const LearnerTurn = memo(LearnerTurnView);

const doNothing = () => undefined;
const saveNothing = async () => false;

/** The reply being written. Its text comes from the store, so each piece draws this reply, and not the whole chat. */
export function WritingReply({
  store,
  reviewKeys,
  onNavigate,
  onCopy,
  onFollow,
}: {
  store: TextStore;
  reviewKeys: ReadonlySet<string>;
  onNavigate: (to: string) => void;
  onCopy: (text: string) => void;
  /** Called after each piece, so the chat can follow the newest text while the learner is at its end. */
  onFollow: () => void;
}) {
  const text = useSyncExternalStore(store.subscribe, store.get, store.get);
  useEffect(() => {
    onFollow();
  }, [text, onFollow]);
  return (
    <AssistantReply
      id="writing"
      text={text}
      streaming
      latest={false}
      busy
      cut={false}
      draftPrefix={null}
      reviewKeys={reviewKeys}
      onSend={doNothing}
      onSaveWord={saveNothing}
      onNavigate={onNavigate}
      onRegenerate={doNothing}
      onContinue={doNothing}
      onCopy={onCopy}
    />
  );
}
