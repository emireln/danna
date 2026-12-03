// Clean, airy Coach home: centered greeting, compact quick-action pills (including one-click Interactive quiz),
// a minimal starter row, and an optional drawer for extra modes and role-play scenes only when opened.
import { useState, type ComponentType } from 'react';
import { BookOpen, ChevronDown, ChevronUp, ListChecks, Languages, MessageCircle, Mic, PenLine, Radio, RefreshCw, Sparkles, Target, Users } from 'lucide-react';
import { coachMode, COACH_MODES, type CoachModeId, type ModeIcon } from '../lib/coachModes';
import { LIVE_TALK_ENABLED } from '../lib/features';
import { roleplayModeId, SCENARIOS } from '../lib/scenarios';
import { useT } from '../lib/i18n/react';
import type { Goal, Level, TutorChatRow } from '../lib/types';

const ICONS: Record<ModeIcon, ComponentType<{ 'aria-hidden'?: boolean }>> = {
  chat: MessageCircle,
  people: Users,
  pen: PenLine,
  mic: Mic,
  live: Radio,
  target: Target,
  rule: ListChecks,
  words: Languages,
  book: BookOpen,
  repeat: RefreshCw,
};

/** Compact primary mode pills shown directly on the clean home. */
const QUICK_MODES: readonly CoachModeId[] = ['writing', 'speaking', 'grammar', 'exam'];

export interface CoachHomeProps {
  level: Level;
  goal: Goal;
  targetScore: number;
  /** How many answers are waiting for review. */
  reviewCount: number;
  /** The newest chats that are not archived. */
  recentChats: TutorChatRow[];
  /** A few questions to start from, picked for this visit. */
  starters: string[];
  busy: boolean;
  onMode: (id: CoachModeId) => void;
  onOpenChat: (id: string) => void;
  onStarter: (text: string) => void;
}

export function CoachHome({
  level,
  goal,
  targetScore,
  reviewCount,
  recentChats,
  starters,
  busy,
  onMode,
  onOpenChat,
  onStarter,
}: CoachHomeProps) {
  const t = useT();
  const [moreOpen, setMoreOpen] = useState(false);
  const goalText = goal === 'toefl' ? t('the TOEFL iBT, target {score}', { score: targetScore }) : t('general English');
  const quickModes = QUICK_MODES.map((id) => coachMode(id));
  const extraModes = COACH_MODES.filter(
    (mode) => mode.id !== 'chat' && !QUICK_MODES.includes(mode.id) && (mode.id !== 'live' || LIVE_TALK_ENABLED),
  );

  return (
    <section className="coach-home" aria-label={t('Your coach')}>
      <div className="coach-home__hero">
        <span className="coach-home__badge">{t('Level {level}, studying for {goal}.', { level, goal: goalText })}</span>
        <h2 className="coach-home__title">{t('What would you like to work on?')}</h2>
      </div>

      <div className="coach-pills" role="group" aria-label={t('Quick modes')}>
        <button
          type="button"
          className="coach-pill coach-pill--accent"
          onClick={() => onStarter(t('Give me an interactive 6-question quiz at my level.'))}
          disabled={busy}
        >
          <Sparkles aria-hidden="true" />
          <span>{t('Interactive quiz')}</span>
        </button>
        {quickModes.map((mode) => {
          const Icon = ICONS[mode.icon];
          return (
            <button key={mode.id} type="button" className="coach-pill" onClick={() => onMode(mode.id)} disabled={busy}>
              <Icon aria-hidden={true} />
              <span>{t(mode.title)}</span>
            </button>
          );
        })}
        {reviewCount > 0 && (
          <button type="button" className="coach-pill" onClick={() => onMode('review')} disabled={busy}>
            <RefreshCw aria-hidden="true" />
            <span>{t('Practise my mistakes')}</span>
          </button>
        )}
        <button
          type="button"
          className="coach-pill coach-pill--subtle"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((open) => !open)}
        >
          <span>{moreOpen ? t('Less') : t('More')}</span>
          {moreOpen ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
        </button>
      </div>

      {moreOpen && (
        <div className="coach-more">
          <div className="coach-more__group">
            <p className="coach-home__label">{t('More ways to work')}</p>
            <div className="coach-pills">
              {extraModes.map((mode) => {
                const Icon = ICONS[mode.icon];
                return (
                  <button key={mode.id} type="button" className="coach-pill" onClick={() => onMode(mode.id)} disabled={busy}>
                    <Icon aria-hidden={true} />
                    <span>{t(mode.title)}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="coach-more__group">
            <p className="coach-home__label">{t('Role-play scenes')}</p>
            <div className="coach-pills">
              {SCENARIOS.map((scene) => (
                <button
                  key={scene.id}
                  type="button"
                  className="coach-pill"
                  onClick={() => onMode(roleplayModeId(scene.id))}
                  disabled={busy}
                  title={t(scene.goal)}
                >
                  <Users aria-hidden="true" />
                  <span>{t(scene.title)}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {starters.length > 0 && (
        <div className="coach-starters">
          {starters.map((suggestion) => (
            <button key={suggestion} type="button" className="coach-starter" onClick={() => onStarter(t(suggestion))} disabled={busy}>
              {t(suggestion)}
            </button>
          ))}
        </div>
      )}

      {recentChats.length > 0 && (
        <div className="coach-recent">
          <span className="coach-recent__label">{t('Recent')}</span>
          <div className="coach-recent__list">
            {recentChats.map((chat) => (
              <button key={chat.id} type="button" className="coach-recent__chip" onClick={() => onOpenChat(chat.id)} disabled={busy}>
                {chat.title || t('Untitled chat')}
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
