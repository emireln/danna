// Shared domain types. Row shapes mirror supabase/schema.sql (snake_case) so the
// Supabase and offline backends can return the same objects.

export type Skill = 'reading' | 'listening' | 'speaking' | 'writing' | 'language';

export const SKILLS: readonly Skill[] = ['reading', 'listening', 'speaking', 'writing', 'language'];

export const SKILL_LABEL: Record<Skill, string> = {
  reading: 'Reading',
  listening: 'Listening',
  speaking: 'Speaking',
  writing: 'Writing',
  language: 'Language',
};

export type Level = 'A1' | 'A2' | 'B1' | 'B2' | 'C1';
export const LEVELS: readonly Level[] = ['A1', 'A2', 'B1', 'B2', 'C1'];

/** What the learner is practicing for. General English is the default; TOEFL is an optional warm-up. */
export type Goal = 'english' | 'toefl';
export const GOALS: readonly Goal[] = ['english', 'toefl'];

/** The look of the app: Classic (the current look) or Playful (the friendly look with 3D buttons, from 2.0.0). */
export type LookId = 'classic' | 'playful';
export const LOOKS: readonly LookId[] = ['classic', 'playful'];

/** Where the tabs sit: under the screen, in the title bar beside the wordmark, or in a column of icons at the left. Danna
 *  has the first and the last; a profile that chose the title bar in Botdanna (the same account) keeps its tabs under the screen here. */
export type TabLayout = 'bottom' | 'top' | 'sidebar';
export const TAB_LAYOUTS: readonly TabLayout[] = ['bottom', 'top', 'sidebar'];

export type Accent = 'blue' | 'teal' | 'amber' | 'ink';

interface QuestionBase {
  id: string;
  skill: Skill;
  prompt: string;
  explanation?: string;
  passageId?: string;
  /** Transcript that is read aloud with the browser speech engine. */
  listen?: string;
  /** Bundled scene image id (see src/lib/lessonArt.ts), shown above the question. */
  image?: string;
}

export interface ChoiceQuestion extends QuestionBase {
  type: 'choice';
  options: string[];
  answer: number;
}

/** Text with blanks written as {{word}} or {{word:2}} (the number of letters shown). */
export interface ClozeQuestion extends QuestionBase {
  type: 'cloze';
  text: string;
  /** Short clue shown above the sentence (e.g., the meaning of the missing word or grammar cue). */
  hint?: string;
}

/** Words are shuffled for the learner; `answer` is the correct sentence. */
export interface ReorderQuestion extends QuestionBase {
  type: 'reorder';
  answer: string;
}

export interface WritingQuestion extends QuestionBase {
  type: 'writing';
  minWords: number;
  rubric: string[];
}

export interface SpeakingQuestion extends QuestionBase {
  type: 'speaking';
  seconds: number;
  rubric: string[];
}

export type Question = ChoiceQuestion | ClozeQuestion | ReorderQuestion | WritingQuestion | SpeakingQuestion;
export type QuestionType = Question['type'];

export interface Passage {
  id: string;
  title: string;
  text: string;
}

export interface TestContent {
  passages: Passage[];
  questions: Question[];
}

export type RunKind = 'diagnostic' | 'lesson' | 'checkpoint' | 'mock' | 'practice' | 'review';

/** A test ready to be played, whether bundled, generated or shared. */
export interface TestDef extends TestContent {
  id: string;
  title: string;
  subtitle: string;
  kind: RunKind;
  skill: Skill | 'mixed';
  minutes: number;
}

export interface AnswerRecord {
  id: string;
  skill: Skill;
  /** 0..1 credit for the item. */
  fraction: number;
  response: string | number | string[] | null;
}

export type AttemptKind = 'diagnostic' | 'lesson' | 'checkpoint' | 'mock' | 'practice' | 'review';

export interface ProfileRow {
  id: string;
  username: string;
  display_name: string;
  avatar_color: string;
  goal: Goal;
  /** The look chosen in Settings. Kept on the account, or on this device when there is no account. */
  ui_style: LookId;
  /** Where the tabs sit. Kept on the account, or on this device when there is no account. */
  tab_layout: TabLayout;
  target_score: number;
  exam_date: string | null;
  /** The exam the learner is preparing for, named as they wrote it. Null when they have not named one. */
  exam_name: string | null;
  /** True while the learner is not planning an exam for now. The name and date are kept, and the exam is hidden. */
  exam_paused: boolean;
  daily_minutes: number;
  level: Level;
  xp: number;
  streak: number;
  last_active: string | null;
  onboarding_done: boolean;
  /** Storage path of the picture on an online account; always null on this device. */
  avatar_path: string | null;
  /** When the picture last changed (its version). Null when there is no picture. */
  avatar_updated_at: string | null;
  /** Storage path of the profile banner on an online account; always null on this device. */
  banner_path: string | null;
  /** When the banner last changed (its version). Null when there is no banner. */
  banner_updated_at: string | null;
  /** The salt that turns the account password into the key that seals the AI keys. Null until a key is saved. */
  ai_salt: string | null;
  created_at: string;
}

export interface AttemptRow {
  id: string;
  user_id: string;
  kind: AttemptKind;
  ref_id: string;
  title: string;
  score_pct: number;
  predicted: number | null;
  skills: Partial<Record<Skill, number>>;
  answers: AnswerRecord[];
  duration_s: number;
  /** The XP this run earned. The weekly league adds these up. Runs saved before 2.0.0 are 0. */
  xp: number;
  created_at: string;
}

/** The colours a deck can have. The look paints each one. */
export const DECK_COLOURS = ['green', 'blue', 'violet', 'sun', 'red', 'slate'] as const;
export type DeckColour = (typeof DECK_COLOURS)[number];

/** A card is new until it is first graded, learning while it comes back soon, and in review once it is kept for later. */
export const CARD_STATES = ['new', 'learning', 'review'] as const;
export type CardState = (typeof CARD_STATES)[number];

export interface DeckRow {
  id: string;
  owner_id: string;
  title: string;
  description: string;
  colour: DeckColour;
  created_at: string;
  updated_at: string;
}

export interface CardRow {
  id: string;
  deck_id: string;
  owner_id: string;
  front: string;
  back: string;
  note: string;
  state: CardState;
  /** How much the interval grows at each good answer, from 1.3 to 4. */
  ease: number;
  interval_days: number;
  reps: number;
  lapses: number;
  due_at: string;
  last_review_at: string | null;
  created_at: string;
  updated_at: string;
}

/** One person in the weekly league: the caller, or an accepted friend, with the XP of the last days. */
export interface LeagueRow {
  user_id: string;
  username: string;
  display_name: string;
  avatar_color: string;
  avatar_path: string | null;
  avatar_updated_at: string | null;
  week_xp: number;
}

export interface TestRow {
  id: string;
  owner_id: string;
  title: string;
  description: string;
  kind: 'ai' | 'custom';
  skill: Skill | 'mixed';
  level: Level;
  minutes: number;
  content: TestContent;
  created_at: string;
}

export interface LessonProgressRow {
  lesson_id: string;
  stars: number;
  best_pct: number;
  attempts: number;
  completed_at: string | null;
}

export interface ReviewPayload {
  question: Question;
  passage?: Passage;
}

export interface ReviewRow {
  item_key: string;
  skill: Skill;
  payload: ReviewPayload;
  ease: number;
  interval_days: number;
  reps: number;
  due_at: string;
}

export interface PersonRow {
  id: string;
  username: string;
  display_name: string;
  avatar_color: string;
  avatar_path: string | null;
  avatar_updated_at: string | null;
}

export interface FriendRow extends PersonRow {
  friendship_id: string;
  status: 'pending' | 'accepted';
  direction: 'incoming' | 'outgoing';
  /** Shown for accepted friends only; null while a request is pending. */
  xp: number | null;
  streak: number | null;
  /** The banner's storage path and version, shown on a friend's profile. */
  banner_path: string | null;
  banner_updated_at: string | null;
  created_at: string;
}

export interface ShareRow {
  id: string;
  direction: 'sent' | 'received';
  kind: 'result' | 'test';
  note: string;
  seen: boolean;
  created_at: string;
  other_id: string;
  other_username: string;
  other_display_name: string;
  attempt_id: string | null;
  test_id: string | null;
  item_title: string | null;
  item_score: number | null;
  item_predicted: number | null;
}

export interface AnnouncementRow {
  id: string;
  kind: 'banner' | 'release_note' | 'news';
  title: string;
  body: string;
  version: string | null;
  image_url: string | null;
  cta_label: string | null;
  cta_url: string | null;
  accent: Accent;
  priority: number;
  created_at: string;
}

/** A file sent with a message, or a library file mentioned in it. Only its name, kind and size are kept. */
export interface TutorAttachment {
  name: string;
  kind: 'image' | 'document' | 'library';
  size: number;
}

export interface TutorRow {
  id: string;
  chat_id: string | null;
  role: 'user' | 'assistant';
  content: string;
  attachments: TutorAttachment[];
  created_at: string;
}

export interface TutorChatRow {
  id: string;
  /** Null until the chat has a name. The first question gives it one. */
  title: string | null;
  archived: boolean;
  /** The coach mode the chat was started in, such as "writing". Null for a free chat and for chats from before modes. */
  mode: string | null;
  created_at: string;
  updated_at: string;
}

/** A picture sent to the model with one message, as base64. It is not kept in the history. */
export interface ChatImage {
  mime: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
  data: string;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  images?: ChatImage[];
}

// AI connections (renderer view; keys themselves never reach the renderer).
export type Provider = 'openai' | 'anthropic' | 'gemini' | 'openrouter' | 'deepseek';

export interface AIModel {
  id: string;
  label: string;
  latest: boolean;
  createdAt: number;
}

export interface AIConnection {
  provider: Provider;
  label: string;
  hint: string;
  masked: string;
  addedAt: string;
  /** 'account' when the key is also saved, sealed, in the signed-in account. */
  source: 'device' | 'account';
}

/** A key saved in the account. The sealed text is useless without the password that sealed it. */
export interface AiKeyRow {
  provider: Provider;
  sealed: string;
  masked: string;
  updated_at: string;
}

export interface AISelection {
  provider: Provider;
  model: string;
}

// My library
export type LibraryKind = 'pdf' | 'txt' | 'md';

export interface LibraryFileRow {
  id: string;
  name: string;
  kind: LibraryKind;
  mime_type: string;
  size_bytes: number;
  pages: number | null;
  created_at: string;
  updated_at: string;
}

export interface LibraryLinkRow {
  id: string;
  url: string;
  title: string;
  platform: string;
  category: string;
  note: string;
  created_at: string;
  updated_at: string;
}
