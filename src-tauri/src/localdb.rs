// Mirrors electron/localdb.cjs: offline SQLite database at %APPDATA%\danna\danna.db.
// Preserves all 14 tables, in-place migrations, validation limits (matching src/lib/data/rules.ts),
// and exact JSON shapes so existing Electron databases open with zero data loss.
use crate::error::{AppError, AppResult};
use crate::paths;
use chrono::{DateTime, Duration, SecondsFormat, Utc};
use regex::Regex;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use uuid::Uuid;

const SKILLS: &[&str] = &["reading", "listening", "speaking", "writing", "language"];
const TEST_SKILLS: &[&str] = &["reading", "listening", "speaking", "writing", "language", "mixed"];
const LEVELS: &[&str] = &["A1", "A2", "B1", "B2", "C1"];
const GOALS: &[&str] = &["english", "toefl"];
const ATTEMPT_KINDS: &[&str] = &["diagnostic", "lesson", "checkpoint", "mock", "practice", "review"];
const LOOKS: &[&str] = &["classic", "playful"];
const TAB_LAYOUTS: &[&str] = &["bottom", "top", "sidebar"];
const ATTACHMENT_KINDS: &[&str] = &["image", "document", "library"];
const LIBRARY_KINDS: &[&str] = &["pdf", "txt", "md"];
const DECK_COLOURS: &[&str] = &["green", "blue", "violet", "sun", "red", "slate"];
const CARD_STATES: &[&str] = &["new", "learning", "review"];

const AVATAR_MAX_BYTES: usize = 300 * 1024;
const BANNER_MAX_BYTES: usize = 480 * 1024;
const LIBRARY_FILE_MAX_BYTES: usize = 20 * 1024 * 1024;
const LIBRARY_TEXT_MAX: usize = 400_000;
const MAX_ANSWERS: usize = 300;
const MAX_RESPONSE_LENGTH: usize = 2000;
const MAX_JSON_LENGTH: usize = 200_000;
const MAX_CHATS: i64 = 500;
const CHAT_TITLE_MAX: usize = 120;
const MAX_ATTACHMENTS: usize = 10;
const DECK_LIMIT: i64 = 100;
const CARD_LIMIT: i64 = 5000;
const CARD_BATCH_LIMIT: usize = 500;

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS profile (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  avatar_color TEXT NOT NULL DEFAULT '#2f6bff',
  target_score INTEGER NOT NULL DEFAULT 100,
  exam_date TEXT,
  exam_name TEXT,
  exam_paused INTEGER NOT NULL DEFAULT 0,
  daily_minutes INTEGER NOT NULL DEFAULT 15,
  level TEXT NOT NULL DEFAULT 'B1',
  goal TEXT NOT NULL DEFAULT 'english',
  ui_style TEXT NOT NULL DEFAULT 'classic',
  tab_layout TEXT NOT NULL DEFAULT 'bottom',
  xp INTEGER NOT NULL DEFAULT 0,
  streak INTEGER NOT NULL DEFAULT 0,
  last_active TEXT,
  onboarding_done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS attempts (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  ref_id TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  score_pct INTEGER NOT NULL,
  predicted INTEGER,
  skills TEXT NOT NULL DEFAULT '{}',
  answers TEXT NOT NULL DEFAULT '[]',
  duration_s INTEGER NOT NULL DEFAULT 0,
  xp INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS attempts_recent ON attempts (created_at);
CREATE TABLE IF NOT EXISTS decks (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  colour TEXT NOT NULL DEFAULT 'green',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cards (
  id TEXT PRIMARY KEY,
  deck_id TEXT NOT NULL,
  owner_id TEXT NOT NULL DEFAULT '',
  front TEXT NOT NULL,
  back TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'new',
  ease REAL NOT NULL DEFAULT 2.5,
  interval_days INTEGER NOT NULL DEFAULT 0,
  reps INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  due_at TEXT NOT NULL,
  last_review_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS cards_deck ON cards (deck_id, created_at);
CREATE INDEX IF NOT EXISTS cards_due ON cards (due_at);
CREATE TABLE IF NOT EXISTS skill_scores (
  skill TEXT PRIMARY KEY,
  score INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lesson_progress (
  lesson_id TEXT PRIMARY KEY,
  stars INTEGER NOT NULL DEFAULT 0,
  best_pct INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  completed_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS review_items (
  item_key TEXT PRIMARY KEY,
  skill TEXT NOT NULL,
  payload TEXT NOT NULL,
  ease REAL NOT NULL DEFAULT 2.5,
  interval_days INTEGER NOT NULL DEFAULT 0,
  reps INTEGER NOT NULL DEFAULT 0,
  due_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tests (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL,
  skill TEXT NOT NULL,
  level TEXT NOT NULL,
  minutes INTEGER NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tutor_messages (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tutor_chats (
  id TEXT PRIMARY KEY,
  title TEXT,
  archived INTEGER NOT NULL DEFAULT 0,
  mode TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS avatar (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data BLOB NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS banner (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data BLOB NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS library_files (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  data BLOB NOT NULL,
  extracted_text TEXT NOT NULL DEFAULT '',
  pages INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS library_links (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT 'other',
  category TEXT NOT NULL DEFAULT 'General',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
"#;

pub struct LocalDb {
    path: PathBuf,
    conn: Mutex<Option<Connection>>,
}

impl LocalDb {
    pub fn new(path: PathBuf) -> Self {
        Self {
            path,
            conn: Mutex::new(None),
        }
    }

    pub fn default_instance() -> Self {
        Self::new(paths::user_data_dir().join("danna.db"))
    }

    fn with_conn<F, R>(&self, f: F) -> AppResult<R>
    where
        F: FnOnce(&mut Connection) -> AppResult<R>,
    {
        let mut guard = self
            .conn
            .lock()
            .map_err(|_| AppError::internal("Local database mutex poisoned."))?;
        if guard.is_none() {
            let conn = open_and_migrate(&self.path)?;
            *guard = Some(conn);
        }
        f(guard.as_mut().unwrap())
    }

    /// True if a profile already exists with onboarding_done = 1 (used for first-launch origin bootstrap).
    pub fn has_onboarded_profile(&self) -> bool {
        if !self.path.exists() {
            return false;
        }
        self.with_conn(|conn| {
            let done: Option<i64> = conn
                .query_row("SELECT onboarding_done FROM profile LIMIT 1", [], |row| row.get(0))
                .optional()?;
            Ok(done.unwrap_or(0) != 0)
        })
        .unwrap_or(false)
    }

    pub fn call(&self, method: &str, args: &[Value]) -> AppResult<Value> {
        self.with_conn(|conn| dispatch(conn, method, args))
    }

    pub fn get_avatar_bytes(&self) -> AppResult<Option<Vec<u8>>> {
        self.with_conn(|conn| {
            let row: Option<Vec<u8>> = conn
                .query_row("SELECT data FROM avatar WHERE id = 1", [], |r| r.get(0))
                .optional()?;
            Ok(row)
        })
    }

    pub fn set_avatar_bytes(&self, bytes: &[u8]) -> AppResult<Value> {
        self.with_conn(|conn| set_avatar_inner(conn, bytes))
    }

    pub fn get_banner_bytes(&self) -> AppResult<Option<Vec<u8>>> {
        self.with_conn(|conn| {
            let row: Option<Vec<u8>> = conn
                .query_row("SELECT data FROM banner WHERE id = 1", [], |r| r.get(0))
                .optional()?;
            Ok(row)
        })
    }

    pub fn set_banner_bytes(&self, bytes: &[u8]) -> AppResult<Value> {
        self.with_conn(|conn| set_banner_inner(conn, bytes))
    }

    pub fn get_library_file_bytes(&self, id: &str) -> AppResult<Option<Vec<u8>>> {
        self.with_conn(|conn| {
            let row: Option<Vec<u8>> = conn
                .query_row(
                    "SELECT data FROM library_files WHERE id = ?1",
                    params![id],
                    |r| r.get(0),
                )
                .optional()?;
            Ok(row)
        })
    }

    pub fn insert_library_file_bytes(&self, meta: &Value, bytes: &[u8]) -> AppResult<Value> {
        self.with_conn(|conn| insert_library_file_inner(conn, meta, bytes))
    }

    pub fn update_library_file_bytes(
        &self,
        id: &str,
        extracted_text: &str,
        bytes: &[u8],
    ) -> AppResult<Value> {
        self.with_conn(|conn| update_library_file_inner(conn, id, extracted_text, bytes))
    }
}

fn open_and_migrate(path: &Path) -> AppResult<Connection> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let conn = Connection::open(path)?;
    conn.execute_batch("PRAGMA journal_mode = WAL;")?;
    conn.execute_batch(SCHEMA)?;

    let profile_cols = table_columns(&conn, "profile")?;
    if !profile_cols.contains("avatar_updated_at") {
        conn.execute_batch("ALTER TABLE profile ADD COLUMN avatar_updated_at TEXT;")?;
    }
    if !profile_cols.contains("banner_updated_at") {
        conn.execute_batch("ALTER TABLE profile ADD COLUMN banner_updated_at TEXT;")?;
    }
    if !profile_cols.contains("exam_name") {
        conn.execute_batch("ALTER TABLE profile ADD COLUMN exam_name TEXT;")?;
    }
    if !profile_cols.contains("exam_paused") {
        conn.execute_batch("ALTER TABLE profile ADD COLUMN exam_paused INTEGER NOT NULL DEFAULT 0;")?;
    }
    if !profile_cols.contains("goal") {
        conn.execute_batch(
            "ALTER TABLE profile ADD COLUMN goal TEXT NOT NULL DEFAULT 'english'; UPDATE profile SET goal = 'toefl';",
        )?;
    }
    if !profile_cols.contains("ui_style") {
        conn.execute_batch("ALTER TABLE profile ADD COLUMN ui_style TEXT NOT NULL DEFAULT 'classic';")?;
    }
    if !profile_cols.contains("tab_layout") {
        conn.execute_batch("ALTER TABLE profile ADD COLUMN tab_layout TEXT NOT NULL DEFAULT 'bottom';")?;
    }

    let attempt_cols = table_columns(&conn, "attempts")?;
    if !attempt_cols.contains("xp") {
        conn.execute_batch("ALTER TABLE attempts ADD COLUMN xp INTEGER NOT NULL DEFAULT 0;")?;
    }

    let chat_cols = table_columns(&conn, "tutor_chats")?;
    if !chat_cols.contains("mode") {
        conn.execute_batch("ALTER TABLE tutor_chats ADD COLUMN mode TEXT;")?;
    }

    let msg_cols = table_columns(&conn, "tutor_messages")?;
    if !msg_cols.contains("chat_id") {
        conn.execute_batch("ALTER TABLE tutor_messages ADD COLUMN chat_id TEXT;")?;
    }
    if !msg_cols.contains("attachments") {
        conn.execute_batch("ALTER TABLE tutor_messages ADD COLUMN attachments TEXT NOT NULL DEFAULT '[]';")?;
    }
    conn.execute_batch(
        "CREATE INDEX IF NOT EXISTS tutor_messages_chat ON tutor_messages (chat_id, created_at);",
    )?;

    let (first, last, count): (Option<String>, Option<String>, i64) = conn.query_row(
        "SELECT MIN(created_at), MAX(created_at), COUNT(*) FROM tutor_messages WHERE chat_id IS NULL",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    if count > 0 {
        let chat_id = Uuid::new_v4().to_string();
        let fallback = now_iso();
        conn.execute(
            "INSERT INTO tutor_chats (id, title, archived, created_at, updated_at) VALUES (?1, NULL, 0, ?2, ?3)",
            params![chat_id, first.unwrap_or_else(|| fallback.clone()), last.unwrap_or(fallback)],
        )?;
        conn.execute(
            "UPDATE tutor_messages SET chat_id = ?1 WHERE chat_id IS NULL",
            params![chat_id],
        )?;
    }
    Ok(conn)
}

fn table_columns(conn: &Connection, table: &str) -> AppResult<HashSet<String>> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let rows = stmt.query_map([], |row| row.get::<_, String>(1))?;
    let mut cols = HashSet::new();
    for col in rows {
        cols.insert(col?);
    }
    Ok(cols)
}

fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn take_chars(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}

fn collapse_spaces(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn parse_json(raw: &str, fallback: Value) -> Value {
    serde_json::from_str(raw).unwrap_or(fallback)
}

fn as_i64(value: Option<&Value>) -> Option<i64> {
    let v = value?;
    if let Some(i) = v.as_i64() {
        Some(i)
    } else if let Some(u) = v.as_u64() {
        i64::try_from(u).ok()
    } else if let Some(f) = v.as_f64() {
        if f.is_finite() {
            Some(f.round() as i64)
        } else {
            None
        }
    } else if let Some(s) = v.as_str() {
        s.parse::<f64>().ok().filter(|f| f.is_finite()).map(|f| f.round() as i64)
    } else {
        None
    }
}

fn clamp_i64(value: Option<&Value>, min: i64, max: i64, fallback: i64) -> i64 {
    as_i64(value).map(|n| n.clamp(min, max)).unwrap_or(fallback)
}

fn iso_time(value: Option<&Value>, fallback: String) -> String {
    let Some(s) = value.and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else {
        return fallback;
    };
    DateTime::parse_from_rfc3339(s)
        .map(|dt| dt.with_timezone(&Utc).to_rfc3339_opts(SecondsFormat::Millis, true))
        .unwrap_or(fallback)
}

fn optional_text(value: Option<&Value>) -> Option<String> {
    match value {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) if s.is_empty() => None,
        Some(Value::String(s)) => Some(s.clone()),
        Some(other) => {
            let text = other.to_string();
            if text.is_empty() { None } else { Some(text) }
        }
    }
}

fn val_str<'a>(value: Option<&'a Value>) -> &'a str {
    value.and_then(|v| v.as_str()).unwrap_or("")
}

fn val_to_string(value: Option<&Value>) -> String {
    match value {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(v) => v.to_string(),
    }
}

fn bytes_from_json_value(value: Option<&Value>) -> Option<Vec<u8>> {
    let v = value?;
    if let Some(arr) = v.as_array() {
        let mut out = Vec::with_capacity(arr.len());
        for item in arr {
            out.push(item.as_u64()? as u8);
        }
        return Some(out);
    }
    if let Some(s) = v.as_str() {
        use base64::engine::general_purpose::STANDARD as B64;
        use base64::Engine;
        return B64.decode(s).ok();
    }
    None
}

fn is_webp(bytes: &[u8]) -> bool {
    bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP"
}

fn date_ok(s: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^\d{4}-\d{2}-\d{2}$").unwrap()).is_match(s)
}

fn hex_color_ok(s: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^#[0-9a-fA-F]{6}$").unwrap()).is_match(s)
}

fn username_ok(s: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^[a-z0-9_]{3,20}$").unwrap()).is_match(s)
}

fn chat_mode_ok(s: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^[a-z-]{1,40}$").unwrap()).is_match(s)
}

fn https_url_ok(s: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^https://[^\s]+$").unwrap()).is_match(s)
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

fn dispatch(conn: &mut Connection, method: &str, args: &[Value]) -> AppResult<Value> {
    let a0 = args.first();
    let a1 = args.get(1);
    let a2 = args.get(2);
    let a3 = args.get(3);
    let a4 = args.get(4);
    let a5 = args.get(5);

    match method {
        "getProfile" => get_profile(conn),
        "updateProfile" => update_profile(conn, a0.unwrap_or(&Value::Null)),
        "listLeague" => list_league(conn, a0),
        "listDecks" => list_decks(conn),
        "createDeck" => create_deck(conn, a0.unwrap_or(&Value::Null)),
        "updateDeck" => update_deck(conn, &val_to_string(a0), a1.unwrap_or(&Value::Null)),
        "deleteDeck" => {
            delete_deck(conn, &val_to_string(a0))?;
            Ok(Value::Null)
        }
        "listCards" => list_cards(conn, &val_to_string(a0)),
        "createCards" => create_cards(conn, &val_to_string(a0), a1.unwrap_or(&Value::Null)),
        "updateCard" => update_card(conn, &val_to_string(a0), a1.unwrap_or(&Value::Null)),
        "deleteCard" => {
            delete_card(conn, &val_to_string(a0))?;
            Ok(Value::Null)
        }
        "listDueCards" => list_due_cards(conn, a0, a1),
        "listAttempts" => list_attempts(conn, a0, a1),
        "countAttempts" => count_attempts(conn, a0),
        "getAttempt" => get_attempt(conn, &val_to_string(a0)),
        "insertAttempt" => insert_attempt(conn, a0.unwrap_or(&Value::Null)),
        "getSkillScores" => get_skill_scores(conn),
        "setSkillScores" => {
            set_skill_scores(conn, a0.unwrap_or(&Value::Null))?;
            Ok(Value::Null)
        }
        "listLessonProgress" => list_lesson_progress(conn),
        "upsertLessonProgress" => {
            upsert_lesson_progress(conn, a0.unwrap_or(&Value::Null))?;
            Ok(Value::Null)
        }
        "upsertLessonProgressMany" => {
            upsert_lesson_progress_many(conn, a0.unwrap_or(&Value::Null))?;
            Ok(Value::Null)
        }
        "listReviewItems" => list_review_items(conn),
        "upsertReviewItems" => {
            upsert_review_items(conn, a0.unwrap_or(&Value::Null))?;
            Ok(Value::Null)
        }
        "listMyTests" => list_my_tests(conn),
        "getTest" => get_test(conn, &val_to_string(a0)),
        "insertTest" => insert_test(conn, a0.unwrap_or(&Value::Null)),
        "listTutorChats" => list_tutor_chats(conn),
        "createTutorChat" => create_tutor_chat(conn, a0, a1, a2),
        "renameTutorChat" => rename_tutor_chat(conn, &val_to_string(a0), a1),
        "setTutorChatArchived" => set_tutor_chat_archived(conn, &val_to_string(a0), a1),
        "deleteTutorChat" => {
            delete_tutor_chat(conn, &val_to_string(a0))?;
            Ok(Value::Null)
        }
        "deleteTutorMessage" => {
            delete_tutor_message(conn, &val_to_string(a0))?;
            Ok(Value::Null)
        }
        "searchTutorChats" => search_tutor_chats(conn, a0),
        "listTutor" => list_tutor(conn, &val_to_string(a0), a1),
        "addTutor" => add_tutor(conn, &val_to_string(a0), a1, a2, a3, a4, a5),
        "getAvatar" => {
            let row: Option<Vec<u8>> = conn
                .query_row("SELECT data FROM avatar WHERE id = 1", [], |r| r.get(0))
                .optional()?;
            Ok(row.map(|b| Value::Array(b.into_iter().map(Value::from).collect())).unwrap_or(Value::Null))
        }
        "setAvatar" => {
            let bytes = bytes_from_json_value(a0).unwrap_or_default();
            set_avatar_inner(conn, &bytes)
        }
        "clearAvatar" => {
            conn.execute("DELETE FROM avatar", [])?;
            conn.execute("UPDATE profile SET avatar_updated_at = NULL", [])?;
            get_profile(conn)
        }
        "getBanner" => {
            let row: Option<Vec<u8>> = conn
                .query_row("SELECT data FROM banner WHERE id = 1", [], |r| r.get(0))
                .optional()?;
            Ok(row.map(|b| Value::Array(b.into_iter().map(Value::from).collect())).unwrap_or(Value::Null))
        }
        "setBanner" => {
            let bytes = bytes_from_json_value(a0).unwrap_or_default();
            set_banner_inner(conn, &bytes)
        }
        "clearBanner" => {
            conn.execute("DELETE FROM banner", [])?;
            conn.execute("UPDATE profile SET banner_updated_at = NULL", [])?;
            get_profile(conn)
        }
        "listLibraryFiles" => list_library_files(conn),
        "getLibraryFileData" => {
            let row: Option<Vec<u8>> = conn
                .query_row("SELECT data FROM library_files WHERE id = ?1", params![val_to_string(a0)], |r| r.get(0))
                .optional()?;
            Ok(row.map(|b| Value::Array(b.into_iter().map(Value::from).collect())).unwrap_or(Value::Null))
        }
        "getLibraryText" => {
            let row: Option<String> = conn
                .query_row("SELECT extracted_text FROM library_files WHERE id = ?1", params![val_to_string(a0)], |r| r.get(0))
                .optional()?;
            Ok(Value::String(row.unwrap_or_default()))
        }
        "insertLibraryFile" => {
            let input = a0.unwrap_or(&Value::Null);
            let bytes = bytes_from_json_value(input.get("data")).unwrap_or_default();
            insert_library_file_inner(conn, input, &bytes)
        }
        "updateLibraryFile" => {
            let input = a1.unwrap_or(&Value::Null);
            let bytes = bytes_from_json_value(input.get("data")).unwrap_or_default();
            let text = val_str(input.get("extracted_text"));
            update_library_file_inner(conn, &val_to_string(a0), text, &bytes)
        }
        "deleteLibraryFile" => {
            conn.execute("DELETE FROM library_files WHERE id = ?1", params![val_to_string(a0)])?;
            Ok(Value::Bool(true))
        }
        "listLibraryLinks" => list_library_links(conn),
        "insertLibraryLink" => insert_library_link(conn, a0.unwrap_or(&Value::Null)),
        "updateLibraryLink" => update_library_link(conn, &val_to_string(a0), a1.unwrap_or(&Value::Null)),
        "deleteLibraryLink" => {
            conn.execute("DELETE FROM library_links WHERE id = ?1", params![val_to_string(a0)])?;
            Ok(Value::Bool(true))
        }
        _ => Err(AppError::user("That action is not available right now.")),
    }
}

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------

fn read_profile_row(conn: &Connection) -> AppResult<Option<Value>> {
    let row = conn
        .query_row(
            "SELECT id, username, display_name, avatar_color, target_score, exam_date, exam_name, exam_paused,
                    daily_minutes, level, goal, ui_style, tab_layout, xp, streak, last_active,
                    onboarding_done, created_at, avatar_updated_at, banner_updated_at
             FROM profile LIMIT 1",
            [],
            |r| {
                Ok(json!({
                    "id": r.get::<_, String>(0)?,
                    "username": r.get::<_, String>(1)?,
                    "display_name": r.get::<_, String>(2)?,
                    "avatar_color": r.get::<_, String>(3)?,
                    "target_score": r.get::<_, i64>(4)?,
                    "exam_date": r.get::<_, Option<String>>(5)?,
                    "exam_name": r.get::<_, Option<String>>(6)?,
                    "exam_paused": r.get::<_, i64>(7)? != 0,
                    "daily_minutes": r.get::<_, i64>(8)?,
                    "level": r.get::<_, String>(9)?,
                    "goal": r.get::<_, String>(10)?,
                    "ui_style": r.get::<_, String>(11)?,
                    "tab_layout": r.get::<_, String>(12)?,
                    "xp": r.get::<_, i64>(13)?,
                    "streak": r.get::<_, i64>(14)?,
                    "last_active": r.get::<_, Option<String>>(15)?,
                    "onboarding_done": r.get::<_, i64>(16)? != 0,
                    "created_at": r.get::<_, String>(17)?,
                    "avatar_path": Value::Null,
                    "avatar_updated_at": r.get::<_, Option<String>>(18)?,
                    "banner_path": Value::Null,
                    "banner_updated_at": r.get::<_, Option<String>>(19)?,
                    "ai_salt": Value::Null,
                }))
            },
        )
        .optional()?;
    Ok(row)
}

fn get_profile(conn: &Connection) -> AppResult<Value> {
    if let Some(p) = read_profile_row(conn)? {
        return Ok(p);
    }
    let id = Uuid::new_v4().to_string();
    let suffix = 1000 + (Uuid::new_v4().as_u128() % 9000) as u32;
    conn.execute(
        "INSERT INTO profile (id, username, display_name, created_at) VALUES (?1, ?2, 'Learner', ?3)",
        params![id, format!("learner{suffix}"), now_iso()],
    )?;
    read_profile_row(conn)?
        .ok_or_else(|| AppError::internal("Failed to create local profile."))
}

fn update_profile(conn: &Connection, patch: &Value) -> AppResult<Value> {
    let current = get_profile(conn)?;
    let Some(map) = patch.as_object() else {
        return Ok(current);
    };
    let id = current["id"].as_str().unwrap_or_default().to_string();
    for (key, value) in map {
        match key.as_str() {
            "username" => {
                let s = val_to_string(Some(value));
                if !username_ok(&s) {
                    return Err(AppError::user(
                        "Usernames use 3 to 20 lowercase letters, numbers or underscores.",
                    ));
                }
                conn.execute("UPDATE profile SET username = ?1 WHERE id = ?2", params![s, id])?;
            }
            "display_name" => {
                let s = take_chars(&val_to_string(Some(value)), 40);
                conn.execute("UPDATE profile SET display_name = ?1 WHERE id = ?2", params![s, id])?;
            }
            "avatar_color" => {
                let s = val_to_string(Some(value));
                if hex_color_ok(&s) {
                    conn.execute("UPDATE profile SET avatar_color = ?1 WHERE id = ?2", params![s, id])?;
                }
            }
            "target_score" => {
                let cur = current["target_score"].as_i64().unwrap_or(100);
                let v = clamp_i64(Some(value), 60, 120, cur);
                conn.execute("UPDATE profile SET target_score = ?1 WHERE id = ?2", params![v, id])?;
            }
            "daily_minutes" => {
                let cur = current["daily_minutes"].as_i64().unwrap_or(15);
                let v = clamp_i64(Some(value), 5, 180, cur);
                conn.execute("UPDATE profile SET daily_minutes = ?1 WHERE id = ?2", params![v, id])?;
            }
            "level" => {
                if let Some(s) = value.as_str() {
                    if LEVELS.contains(&s) {
                        conn.execute("UPDATE profile SET level = ?1 WHERE id = ?2", params![s, id])?;
                    }
                }
            }
            "goal" => {
                if let Some(s) = value.as_str() {
                    if GOALS.contains(&s) {
                        conn.execute("UPDATE profile SET goal = ?1 WHERE id = ?2", params![s, id])?;
                    }
                }
            }
            "ui_style" => {
                if let Some(s) = value.as_str() {
                    if LOOKS.contains(&s) {
                        conn.execute("UPDATE profile SET ui_style = ?1 WHERE id = ?2", params![s, id])?;
                    }
                }
            }
            "tab_layout" => {
                if let Some(s) = value.as_str() {
                    if TAB_LAYOUTS.contains(&s) {
                        conn.execute("UPDATE profile SET tab_layout = ?1 WHERE id = ?2", params![s, id])?;
                    }
                }
            }
            "xp" => {
                let cur = current["xp"].as_i64().unwrap_or(0);
                let v = cur.max(clamp_i64(Some(value), 0, 10_000_000, cur));
                conn.execute("UPDATE profile SET xp = ?1 WHERE id = ?2", params![v, id])?;
            }
            "streak" => {
                let cur = current["streak"].as_i64().unwrap_or(0);
                let v = clamp_i64(Some(value), 0, 36_500, cur);
                conn.execute("UPDATE profile SET streak = ?1 WHERE id = ?2", params![v, id])?;
            }
            "exam_date" => {
                let v = value.as_str().filter(|s| date_ok(s)).map(|s| s.to_string());
                conn.execute("UPDATE profile SET exam_date = ?1 WHERE id = ?2", params![v, id])?;
            }
            "last_active" => {
                let v = value.as_str().filter(|s| date_ok(s)).map(|s| s.to_string());
                conn.execute("UPDATE profile SET last_active = ?1 WHERE id = ?2", params![v, id])?;
            }
            "exam_name" => {
                let v = value
                    .as_str()
                    .map(|s| take_chars(s.trim(), 80))
                    .filter(|s| !s.is_empty());
                conn.execute("UPDATE profile SET exam_name = ?1 WHERE id = ?2", params![v, id])?;
            }
            "exam_paused" => {
                let v = if truthy(value) { 1i64 } else { 0i64 };
                conn.execute("UPDATE profile SET exam_paused = ?1 WHERE id = ?2", params![v, id])?;
            }
            "onboarding_done" => {
                let v = if truthy(value) { 1i64 } else { 0i64 };
                conn.execute("UPDATE profile SET onboarding_done = ?1 WHERE id = ?2", params![v, id])?;
            }
            _ => {}
        }
    }
    get_profile(conn)
}

fn truthy(value: &Value) -> bool {
    match value {
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().unwrap_or(0.0) != 0.0,
        Value::String(s) => !s.is_empty(),
        Value::Null => false,
        _ => true,
    }
}

// ---------------------------------------------------------------------------
// Attempts & League
// ---------------------------------------------------------------------------

fn row_to_attempt(r: &rusqlite::Row<'_>) -> rusqlite::Result<Value> {
    let skills_raw: String = r.get(6)?;
    let answers_raw: String = r.get(7)?;
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "kind": r.get::<_, String>(1)?,
        "ref_id": r.get::<_, String>(2)?,
        "title": r.get::<_, String>(3)?,
        "score_pct": r.get::<_, i64>(4)?,
        "predicted": r.get::<_, Option<i64>>(5)?,
        "skills": parse_json(&skills_raw, json!({})),
        "answers": parse_json(&answers_raw, json!([])),
        "duration_s": r.get::<_, i64>(8)?,
        "xp": r.get::<_, i64>(9)?,
        "created_at": r.get::<_, String>(10)?,
    }))
}

fn clean_response(value: Option<&Value>) -> Value {
    match value {
        None | Some(Value::Null) => Value::Null,
        Some(Value::Number(_)) => Value::from(clamp_i64(value, -1, 1000, 0)),
        Some(Value::String(s)) => Value::String(take_chars(s, MAX_RESPONSE_LENGTH)),
        Some(Value::Array(arr)) => Value::Array(
            arr.iter()
                .take(50)
                .map(|item| Value::String(take_chars(&val_to_string(Some(item)), 200)))
                .collect(),
        ),
        _ => Value::Null,
    }
}

fn clean_answers(value: Option<&Value>) -> Value {
    let Some(arr) = value.and_then(|v| v.as_array()) else {
        return json!([]);
    };
    let cleaned: Vec<Value> = arr
        .iter()
        .take(MAX_ANSWERS)
        .filter_map(|item| {
            let obj = item.as_object()?;
            let skill = obj
                .get("skill")
                .and_then(|v| v.as_str())
                .filter(|s| SKILLS.contains(s))
                .unwrap_or("language");
            let frac = obj
                .get("fraction")
                .and_then(|v| v.as_f64())
                .filter(|f| f.is_finite())
                .unwrap_or(0.0)
                .clamp(0.0, 1.0);
            Some(json!({
                "id": take_chars(&val_to_string(obj.get("id")), 120),
                "skill": skill,
                "fraction": frac,
                "response": clean_response(obj.get("response")),
            }))
        })
        .collect();
    Value::Array(cleaned)
}

fn clean_skills(value: Option<&Value>) -> Value {
    let mut out = Map::new();
    if let Some(obj) = value.and_then(|v| v.as_object()) {
        for &skill in SKILLS {
            if let Some(v) = obj.get(skill) {
                if !v.is_null() {
                    out.insert(skill.to_string(), Value::from(clamp_i64(Some(v), 0, 100, 0)));
                }
            }
        }
    }
    Value::Object(out)
}

fn list_attempts(conn: &Connection, limit: Option<&Value>, kind: Option<&Value>) -> AppResult<Value> {
    let size = clamp_i64(limit, 1, 500, 60);
    let kind_str = kind.and_then(|v| v.as_str()).filter(|k| ATTEMPT_KINDS.contains(k));
    let mut rows_out = Vec::new();
    if let Some(k) = kind_str {
        let mut stmt = conn.prepare(
            "SELECT id, kind, ref_id, title, score_pct, predicted, skills, answers, duration_s, xp, created_at
             FROM attempts WHERE kind = ?1 ORDER BY created_at DESC LIMIT ?2",
        )?;
        for r in stmt.query_map(params![k, size], row_to_attempt)? {
            rows_out.push(r?);
        }
    } else {
        let mut stmt = conn.prepare(
            "SELECT id, kind, ref_id, title, score_pct, predicted, skills, answers, duration_s, xp, created_at
             FROM attempts ORDER BY created_at DESC LIMIT ?1",
        )?;
        for r in stmt.query_map(params![size], row_to_attempt)? {
            rows_out.push(r?);
        }
    }
    Ok(Value::Array(rows_out))
}

fn count_attempts(conn: &Connection, kind: Option<&Value>) -> AppResult<Value> {
    let Some(k) = kind.and_then(|v| v.as_str()).filter(|k| ATTEMPT_KINDS.contains(k)) else {
        return Ok(Value::from(0));
    };
    let total: i64 = conn.query_row(
        "SELECT COUNT(*) FROM attempts WHERE kind = ?1",
        params![k],
        |r| r.get(0),
    )?;
    Ok(Value::from(total))
}

fn get_attempt(conn: &Connection, id: &str) -> AppResult<Value> {
    let row = conn
        .query_row(
            "SELECT id, kind, ref_id, title, score_pct, predicted, skills, answers, duration_s, xp, created_at
             FROM attempts WHERE id = ?1",
            params![id],
            row_to_attempt,
        )
        .optional()?;
    Ok(row.unwrap_or(Value::Null))
}

fn insert_attempt(conn: &Connection, input: &Value) -> AppResult<Value> {
    let id = input
        .get("id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let kind = input
        .get("kind")
        .and_then(|v| v.as_str())
        .filter(|k| ATTEMPT_KINDS.contains(k))
        .unwrap_or("practice");
    let ref_id = take_chars(&val_to_string(input.get("ref_id")), 120);
    let title = take_chars(
        input.get("title").and_then(|v| v.as_str()).unwrap_or("Practice"),
        200,
    );
    let score_pct = clamp_i64(input.get("score_pct"), 0, 100, 0);
    let predicted = match input.get("predicted") {
        None | Some(Value::Null) => None,
        v => Some(clamp_i64(v, 0, 120, 0)),
    };
    let skills = serde_json::to_string(&clean_skills(input.get("skills")))?;
    let answers = serde_json::to_string(&clean_answers(input.get("answers")))?;
    let duration_s = clamp_i64(input.get("duration_s"), 0, 86_400, 0);
    let xp = clamp_i64(input.get("xp"), 0, 100_000, 0);
    let created_at = iso_time(input.get("created_at"), now_iso());

    conn.execute(
        "INSERT OR IGNORE INTO attempts (id, kind, ref_id, title, score_pct, predicted, skills, answers, duration_s, xp, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![id, kind, ref_id, title, score_pct, predicted, skills, answers, duration_s, xp, created_at],
    )?;
    get_attempt(conn, &id)
}

fn list_league(conn: &Connection, days: Option<&Value>) -> AppResult<Value> {
    let size = clamp_i64(days, 1, 31, 7);
    let profile = get_profile(conn)?;
    let since = (Utc::now() - Duration::days(size)).to_rfc3339_opts(SecondsFormat::Millis, true);
    let xp: i64 = conn.query_row(
        "SELECT COALESCE(SUM(xp), 0) FROM attempts WHERE created_at >= ?1",
        params![since],
        |r| r.get(0),
    )?;
    Ok(json!([{
        "user_id": profile["id"],
        "username": profile["username"],
        "display_name": profile["display_name"],
        "avatar_color": profile["avatar_color"],
        "avatar_path": Value::Null,
        "avatar_updated_at": Value::Null,
        "week_xp": xp.max(0),
    }]))
}

// ---------------------------------------------------------------------------
// Skills, Lesson Progress, Review Items, Tests
// ---------------------------------------------------------------------------

fn get_skill_scores(conn: &Connection) -> AppResult<Value> {
    let mut stmt = conn.prepare("SELECT skill, score FROM skill_scores")?;
    let mut out = Map::new();
    for r in stmt.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)))? {
        let (skill, score) = r?;
        out.insert(skill, Value::from(score));
    }
    Ok(Value::Object(out))
}

fn set_skill_scores(conn: &Connection, scores: &Value) -> AppResult<()> {
    let Some(obj) = scores.as_object() else {
        return Ok(());
    };
    let stamp = now_iso();
    for (skill, score) in obj {
        if SKILLS.contains(&skill.as_str()) {
            conn.execute(
                "INSERT INTO skill_scores (skill, score, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT(skill) DO UPDATE SET score = excluded.score, updated_at = excluded.updated_at",
                params![skill, clamp_i64(Some(score), 0, 100, 0), stamp],
            )?;
        }
    }
    Ok(())
}

fn list_lesson_progress(conn: &Connection) -> AppResult<Value> {
    let mut stmt = conn.prepare(
        "SELECT lesson_id, stars, best_pct, attempts, completed_at FROM lesson_progress",
    )?;
    let mut out = Vec::new();
    for r in stmt.query_map([], |row| {
        Ok(json!({
            "lesson_id": row.get::<_, String>(0)?,
            "stars": row.get::<_, i64>(1)?,
            "best_pct": row.get::<_, i64>(2)?,
            "attempts": row.get::<_, i64>(3)?,
            "completed_at": row.get::<_, Option<String>>(4)?,
        }))
    })? {
        out.push(r?);
    }
    Ok(Value::Array(out))
}

fn upsert_lesson_progress(conn: &Connection, row: &Value) -> AppResult<()> {
    let lesson_id = take_chars(val_str(row.get("lesson_id")), 80);
    if lesson_id.is_empty() {
        return Err(AppError::user("That lesson could not be saved."));
    }
    conn.execute(
        "INSERT INTO lesson_progress (lesson_id, stars, best_pct, attempts, completed_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(lesson_id) DO UPDATE SET
           stars = excluded.stars, best_pct = excluded.best_pct,
           attempts = excluded.attempts, completed_at = excluded.completed_at, updated_at = excluded.updated_at",
        params![
            lesson_id,
            clamp_i64(row.get("stars"), 0, 3, 0),
            clamp_i64(row.get("best_pct"), 0, 100, 0),
            clamp_i64(row.get("attempts"), 0, 100_000, 0),
            optional_text(row.get("completed_at")),
            now_iso(),
        ],
    )?;
    Ok(())
}

fn upsert_lesson_progress_many(conn: &mut Connection, rows: &Value) -> AppResult<()> {
    let list = rows.as_array().map(|a| a.as_slice()).unwrap_or(&[]);
    let tx = conn.transaction()?;
    for row in list.iter().take(500) {
        upsert_lesson_progress(&tx, row)?;
    }
    tx.commit()?;
    Ok(())
}

fn list_review_items(conn: &Connection) -> AppResult<Value> {
    let mut stmt = conn.prepare(
        "SELECT item_key, skill, payload, ease, interval_days, reps, due_at FROM review_items",
    )?;
    let mut out = Vec::new();
    for r in stmt.query_map([], |row| {
        let payload_raw: String = row.get(2)?;
        Ok(json!({
            "item_key": row.get::<_, String>(0)?,
            "skill": row.get::<_, String>(1)?,
            "payload": parse_json(&payload_raw, json!({})),
            "ease": row.get::<_, f64>(3)?,
            "interval_days": row.get::<_, i64>(4)?,
            "reps": row.get::<_, i64>(5)?,
            "due_at": row.get::<_, String>(6)?,
        }))
    })? {
        out.push(r?);
    }
    Ok(Value::Array(out))
}

fn upsert_review_items(conn: &Connection, rows: &Value) -> AppResult<()> {
    let Some(list) = rows.as_array() else {
        return Ok(());
    };
    let stamp = now_iso();
    for raw in list {
        let key = take_chars(val_str(raw.get("item_key")), 200);
        let Some(payload_val) = raw.get("payload").filter(|p| p.is_object() && p.get("question").is_some()) else {
            continue;
        };
        if key.is_empty() {
            continue;
        }
        let payload = serde_json::to_string(payload_val)?;
        if payload.len() > MAX_JSON_LENGTH {
            continue;
        }
        let skill = raw
            .get("skill")
            .and_then(|v| v.as_str())
            .filter(|s| SKILLS.contains(s))
            .unwrap_or("language");
        let ease = raw
            .get("ease")
            .and_then(|v| v.as_f64())
            .filter(|f| f.is_finite() && *f > 0.0)
            .unwrap_or(2.5)
            .clamp(1.3, 5.0);
        let interval_days = clamp_i64(raw.get("interval_days"), 0, 36_500, 0);
        let reps = clamp_i64(raw.get("reps"), 0, 100_000, 0);
        let due_at = iso_time(raw.get("due_at"), stamp.clone());
        conn.execute(
            "INSERT INTO review_items (item_key, skill, payload, ease, interval_days, reps, due_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(item_key) DO UPDATE SET
               skill = excluded.skill, payload = excluded.payload, ease = excluded.ease,
               interval_days = excluded.interval_days, reps = excluded.reps,
               due_at = excluded.due_at, updated_at = excluded.updated_at",
            params![key, skill, payload, ease, interval_days, reps, due_at, stamp],
        )?;
    }
    Ok(())
}

fn row_to_test(r: &rusqlite::Row<'_>) -> rusqlite::Result<Value> {
    let content_raw: String = r.get(7)?;
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "title": r.get::<_, String>(1)?,
        "description": r.get::<_, String>(2)?,
        "kind": r.get::<_, String>(3)?,
        "skill": r.get::<_, String>(4)?,
        "level": r.get::<_, String>(5)?,
        "minutes": r.get::<_, i64>(6)?,
        "content": parse_json(&content_raw, json!({ "passages": [], "questions": [] })),
        "created_at": r.get::<_, String>(8)?,
    }))
}

fn list_my_tests(conn: &Connection) -> AppResult<Value> {
    let mut stmt = conn.prepare(
        "SELECT id, title, description, kind, skill, level, minutes, content, created_at FROM tests ORDER BY created_at DESC",
    )?;
    let mut out = Vec::new();
    for r in stmt.query_map([], row_to_test)? {
        out.push(r?);
    }
    Ok(Value::Array(out))
}

fn get_test(conn: &Connection, id: &str) -> AppResult<Value> {
    let row = conn
        .query_row(
            "SELECT id, title, description, kind, skill, level, minutes, content, created_at FROM tests WHERE id = ?1",
            params![id],
            row_to_test,
        )
        .optional()?;
    Ok(row.unwrap_or(Value::Null))
}

fn insert_test(conn: &Connection, input: &Value) -> AppResult<Value> {
    let id = input
        .get("id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let content_val = input
        .get("content")
        .cloned()
        .unwrap_or_else(|| json!({ "passages": [], "questions": [] }));
    let content = serde_json::to_string(&content_val)?;
    if content.len() > MAX_JSON_LENGTH {
        return Err(AppError::user("That practice set is too large to keep."));
    }
    let title = take_chars(
        input.get("title").and_then(|v| v.as_str()).unwrap_or("Practice set"),
        120,
    );
    let description = take_chars(val_str(input.get("description")), 300);
    let kind = if input.get("kind").and_then(|v| v.as_str()) == Some("custom") {
        "custom"
    } else {
        "ai"
    };
    let skill = input
        .get("skill")
        .and_then(|v| v.as_str())
        .filter(|s| TEST_SKILLS.contains(s))
        .unwrap_or("mixed");
    let level = input
        .get("level")
        .and_then(|v| v.as_str())
        .filter(|l| LEVELS.contains(l))
        .unwrap_or("B1");
    let minutes = clamp_i64(input.get("minutes"), 1, 240, 10);
    let created_at = iso_time(input.get("created_at"), now_iso());

    conn.execute(
        "INSERT OR IGNORE INTO tests (id, title, description, kind, skill, level, minutes, content, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![id, title, description, kind, skill, level, minutes, content, created_at],
    )?;
    get_test(conn, &id)
}

// ---------------------------------------------------------------------------
// Coach Chats & Messages
// ---------------------------------------------------------------------------

fn clean_attachments(value: Option<&Value>) -> Value {
    let Some(arr) = value.and_then(|v| v.as_array()) else {
        return json!([]);
    };
    let list: Vec<Value> = arr
        .iter()
        .take(MAX_ATTACHMENTS)
        .filter_map(|item| {
            let obj = item.as_object()?;
            let name = take_chars(&collapse_spaces(&val_to_string(obj.get("name"))), 160);
            if name.is_empty() {
                return None;
            }
            let kind = obj
                .get("kind")
                .and_then(|v| v.as_str())
                .filter(|k| ATTACHMENT_KINDS.contains(k))
                .unwrap_or("document");
            let size = clamp_i64(obj.get("size"), 0, 1i64 << 40, 0);
            Some(json!({ "name": name, "kind": kind, "size": size }))
        })
        .collect();
    Value::Array(list)
}

fn row_to_chat(r: &rusqlite::Row<'_>) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "mode": r.get::<_, Option<String>>(1)?,
        "title": r.get::<_, Option<String>>(2)?,
        "archived": r.get::<_, i64>(3)? != 0,
        "created_at": r.get::<_, String>(4)?,
        "updated_at": r.get::<_, String>(5)?,
    }))
}

fn row_to_message(r: &rusqlite::Row<'_>) -> rusqlite::Result<Value> {
    let role_raw: String = r.get(2)?;
    let att_raw: String = r.get(4)?;
    let parsed_att = parse_json(&att_raw, json!([]));
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "chat_id": r.get::<_, Option<String>>(1)?,
        "role": if role_raw == "assistant" { "assistant" } else { "user" },
        "content": r.get::<_, String>(3)?,
        "attachments": clean_attachments(Some(&parsed_att)),
        "created_at": r.get::<_, String>(5)?,
    }))
}

fn get_chat(conn: &Connection, id: &str) -> AppResult<Value> {
    conn.query_row(
        "SELECT id, mode, title, archived, created_at, updated_at FROM tutor_chats WHERE id = ?1",
        params![id],
        row_to_chat,
    )
    .optional()?
    .ok_or_else(|| AppError::user("This chat could not be found."))
}

fn list_tutor_chats(conn: &Connection) -> AppResult<Value> {
    let mut stmt = conn.prepare(
        "SELECT id, mode, title, archived, created_at, updated_at FROM tutor_chats ORDER BY updated_at DESC",
    )?;
    let mut out = Vec::new();
    for r in stmt.query_map([], row_to_chat)? {
        out.push(r?);
    }
    Ok(Value::Array(out))
}

fn create_tutor_chat(
    conn: &Connection,
    id: Option<&Value>,
    created_at: Option<&Value>,
    mode: Option<&Value>,
) -> AppResult<Value> {
    let wanted = id.and_then(|v| v.as_str()).filter(|s| !s.is_empty());
    if let Some(w) = wanted {
        if let Ok(existing) = get_chat(conn, w) {
            return Ok(existing);
        }
    }
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM tutor_chats", [], |r| r.get(0))?;
    if count >= MAX_CHATS {
        return Err(AppError::user(
            "You have reached the limit for chats. Delete some chats and try again.",
        ));
    }
    let chat_id = wanted
        .map(|s| s.to_string())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let time = iso_time(created_at, now_iso());
    let clean_mode = mode
        .and_then(|v| v.as_str())
        .filter(|m| chat_mode_ok(m))
        .map(|s| s.to_string());
    conn.execute(
        "INSERT INTO tutor_chats (id, title, archived, mode, created_at, updated_at) VALUES (?1, NULL, 0, ?2, ?3, ?4)",
        params![chat_id, clean_mode, time, time],
    )?;
    get_chat(conn, &chat_id)
}

fn rename_tutor_chat(conn: &Connection, id: &str, title: Option<&Value>) -> AppResult<Value> {
    get_chat(conn, id)?;
    let clean = take_chars(&collapse_spaces(&val_to_string(title)), CHAT_TITLE_MAX);
    let title_opt = if clean.is_empty() { None } else { Some(clean) };
    conn.execute(
        "UPDATE tutor_chats SET title = ?1 WHERE id = ?2",
        params![title_opt, id],
    )?;
    get_chat(conn, id)
}

fn set_tutor_chat_archived(conn: &Connection, id: &str, archived: Option<&Value>) -> AppResult<Value> {
    get_chat(conn, id)?;
    let flag = if archived.is_some_and(truthy) { 1i64 } else { 0i64 };
    conn.execute(
        "UPDATE tutor_chats SET archived = ?1 WHERE id = ?2",
        params![flag, id],
    )?;
    get_chat(conn, id)
}

fn delete_tutor_message(conn: &Connection, id: &str) -> AppResult<()> {
    let exists: Option<String> = conn
        .query_row("SELECT id FROM tutor_messages WHERE id = ?1", params![id], |r| r.get(0))
        .optional()?;
    if exists.is_none() {
        return Err(AppError::user("This message could not be found."));
    }
    conn.execute("DELETE FROM tutor_messages WHERE id = ?1", params![id])?;
    Ok(())
}

fn delete_tutor_chat(conn: &Connection, id: &str) -> AppResult<()> {
    get_chat(conn, id)?;
    conn.execute("DELETE FROM tutor_messages WHERE chat_id = ?1", params![id])?;
    conn.execute("DELETE FROM tutor_chats WHERE id = ?1", params![id])?;
    Ok(())
}

fn search_tutor_chats(conn: &Connection, query: Option<&Value>) -> AppResult<Value> {
    let needle = val_to_string(query).trim().to_lowercase();
    let mut ids = Vec::new();
    let mut seen = HashSet::new();
    {
        let mut stmt = conn.prepare("SELECT id, title FROM tutor_chats")?;
        for r in stmt.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?)))? {
            let (id, title) = r?;
            if needle.is_empty() || title.unwrap_or_default().to_lowercase().contains(&needle) {
                if seen.insert(id.clone()) {
                    ids.push(Value::String(id));
                }
            }
        }
    }
    if !needle.is_empty() {
        let mut stmt = conn.prepare("SELECT chat_id, content FROM tutor_messages WHERE chat_id IS NOT NULL")?;
        for r in stmt.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))? {
            let (chat_id, content) = r?;
            if content.to_lowercase().contains(&needle) && seen.insert(chat_id.clone()) {
                ids.push(Value::String(chat_id));
            }
        }
    }
    Ok(Value::Array(ids))
}

fn list_tutor(conn: &Connection, chat_id: &str, limit: Option<&Value>) -> AppResult<Value> {
    let size = clamp_i64(limit, 1, 200, 40);
    let mut stmt = conn.prepare(
        "SELECT id, chat_id, role, content, attachments, created_at
         FROM (SELECT * FROM tutor_messages WHERE chat_id = ?1 ORDER BY created_at DESC LIMIT ?2)
         ORDER BY created_at ASC",
    )?;
    let mut out = Vec::new();
    for r in stmt.query_map(params![chat_id, size], row_to_message)? {
        out.push(r?);
    }
    Ok(Value::Array(out))
}

fn add_tutor(
    conn: &Connection,
    chat_id: &str,
    role: Option<&Value>,
    content: Option<&Value>,
    id: Option<&Value>,
    created_at: Option<&Value>,
    attachments: Option<&Value>,
) -> AppResult<Value> {
    get_chat(conn, chat_id)?;
    let msg_id = id
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    if let Some(existing) = conn
        .query_row(
            "SELECT id, chat_id, role, content, attachments, created_at FROM tutor_messages WHERE id = ?1",
            params![msg_id],
            row_to_message,
        )
        .optional()?
    {
        return Ok(existing);
    }
    let role_str = if role.and_then(|v| v.as_str()) == Some("assistant") {
        "assistant"
    } else {
        "user"
    };
    let clean_content = take_chars(&val_to_string(content), 24_000);
    let clean_att = clean_attachments(attachments);
    let att_json = serde_json::to_string(&clean_att)?;
    let created = iso_time(created_at, now_iso());
    conn.execute(
        "INSERT INTO tutor_messages (id, chat_id, role, content, attachments, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![msg_id, chat_id, role_str, clean_content, att_json, created],
    )?;
    conn.execute(
        "UPDATE tutor_chats SET updated_at = ?1 WHERE id = ?2",
        params![now_iso(), chat_id],
    )?;
    Ok(json!({
        "id": msg_id,
        "chat_id": chat_id,
        "role": role_str,
        "content": clean_content,
        "attachments": clean_att,
        "created_at": created,
    }))
}

// ---------------------------------------------------------------------------
// Avatar, Banner & Library
// ---------------------------------------------------------------------------

fn set_avatar_inner(conn: &Connection, bytes: &[u8]) -> AppResult<Value> {
    get_profile(conn)?;
    if bytes.is_empty() || bytes.len() > AVATAR_MAX_BYTES {
        return Err(AppError::user("That picture is too large. Choose a smaller one."));
    }
    if !is_webp(bytes) {
        return Err(AppError::user("That picture could not be saved. Try another one."));
    }
    let stamp = now_iso();
    conn.execute(
        "INSERT INTO avatar (id, data, updated_at) VALUES (1, ?1, ?2)
         ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
        params![bytes, stamp],
    )?;
    conn.execute("UPDATE profile SET avatar_updated_at = ?1", params![stamp])?;
    get_profile(conn)
}

fn set_banner_inner(conn: &Connection, bytes: &[u8]) -> AppResult<Value> {
    get_profile(conn)?;
    if bytes.is_empty() || bytes.len() > BANNER_MAX_BYTES {
        return Err(AppError::user("That banner is too large. Choose a smaller picture."));
    }
    if !is_webp(bytes) {
        return Err(AppError::user("That banner could not be saved. Try another picture."));
    }
    let stamp = now_iso();
    conn.execute(
        "INSERT INTO banner (id, data, updated_at) VALUES (1, ?1, ?2)
         ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
        params![bytes, stamp],
    )?;
    conn.execute("UPDATE profile SET banner_updated_at = ?1", params![stamp])?;
    get_profile(conn)
}

fn row_to_library_file(r: &rusqlite::Row<'_>) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "name": r.get::<_, String>(1)?,
        "kind": r.get::<_, String>(2)?,
        "mime_type": r.get::<_, String>(3)?,
        "size_bytes": r.get::<_, i64>(4)?,
        "pages": r.get::<_, Option<i64>>(5)?,
        "created_at": r.get::<_, String>(6)?,
        "updated_at": r.get::<_, String>(7)?,
    }))
}

fn list_library_files(conn: &Connection) -> AppResult<Value> {
    let mut stmt = conn.prepare(
        "SELECT id, name, kind, mime_type, size_bytes, pages, created_at, updated_at FROM library_files ORDER BY created_at DESC",
    )?;
    let mut out = Vec::new();
    for r in stmt.query_map([], row_to_library_file)? {
        out.push(r?);
    }
    Ok(Value::Array(out))
}

fn insert_library_file_inner(conn: &Connection, input: &Value, bytes: &[u8]) -> AppResult<Value> {
    let kind = val_str(input.get("kind"));
    if !LIBRARY_KINDS.contains(&kind) {
        return Err(AppError::user(
            "Only PDF, TXT and Markdown files can be kept in the library.",
        ));
    }
    if bytes.is_empty() || bytes.len() > LIBRARY_FILE_MAX_BYTES {
        return Err(AppError::user("That file is too large. Choose one under 20 MB."));
    }
    let mime = match kind {
        "pdf" => "application/pdf",
        "txt" => "text/plain",
        _ => "text/markdown",
    };
    let id = input
        .get("id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let name_raw = input.get("name").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).unwrap_or("File");
    let name = take_chars(name_raw, 200);
    let extracted = take_chars(val_str(input.get("extracted_text")), LIBRARY_TEXT_MAX);
    let pages = match input.get("pages") {
        None | Some(Value::Null) => None,
        v => Some(clamp_i64(v, 0, 5000, 0)),
    };
    let created_at = input
        .get("created_at")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(now_iso);
    let updated_at = now_iso();

    conn.execute(
        "INSERT OR IGNORE INTO library_files (id, name, kind, mime_type, size_bytes, data, extracted_text, pages, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![id, name, kind, mime, bytes.len() as i64, bytes, extracted, pages, created_at, updated_at],
    )?;
    let row = conn.query_row(
        "SELECT id, name, kind, mime_type, size_bytes, pages, created_at, updated_at FROM library_files WHERE id = ?1",
        params![id],
        row_to_library_file,
    )?;
    Ok(row)
}

fn update_library_file_inner(
    conn: &Connection,
    id: &str,
    extracted_text: &str,
    bytes: &[u8],
) -> AppResult<Value> {
    let kind: Option<String> = conn
        .query_row("SELECT kind FROM library_files WHERE id = ?1", params![id], |r| r.get(0))
        .optional()?;
    let Some(kind) = kind else {
        return Err(AppError::user("That file is no longer in your library."));
    };
    if kind == "pdf" {
        return Err(AppError::user(
            "A PDF keeps its pages, so its text is saved as a new file.",
        ));
    }
    if bytes.len() > LIBRARY_FILE_MAX_BYTES {
        return Err(AppError::user("That file is too large. Choose one under 20 MB."));
    }
    if bytes.is_empty() {
        return Err(AppError::user("The text is empty. Write something before you save."));
    }
    let clean_text = take_chars(extracted_text, LIBRARY_TEXT_MAX);
    conn.execute(
        "UPDATE library_files SET data = ?1, size_bytes = ?2, extracted_text = ?3, updated_at = ?4 WHERE id = ?5",
        params![bytes, bytes.len() as i64, clean_text, now_iso(), id],
    )?;
    let row = conn.query_row(
        "SELECT id, name, kind, mime_type, size_bytes, pages, created_at, updated_at FROM library_files WHERE id = ?1",
        params![id],
        row_to_library_file,
    )?;
    Ok(row)
}

fn row_to_library_link(r: &rusqlite::Row<'_>) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "url": r.get::<_, String>(1)?,
        "title": r.get::<_, String>(2)?,
        "platform": r.get::<_, String>(3)?,
        "category": r.get::<_, String>(4)?,
        "note": r.get::<_, String>(5)?,
        "created_at": r.get::<_, String>(6)?,
        "updated_at": r.get::<_, String>(7)?,
    }))
}

fn list_library_links(conn: &Connection) -> AppResult<Value> {
    let mut stmt = conn.prepare(
        "SELECT id, url, title, platform, category, note, created_at, updated_at FROM library_links ORDER BY created_at DESC",
    )?;
    let mut out = Vec::new();
    for r in stmt.query_map([], row_to_library_link)? {
        out.push(r?);
    }
    Ok(Value::Array(out))
}

fn insert_library_link(conn: &Connection, input: &Value) -> AppResult<Value> {
    let url = val_to_string(input.get("url"));
    if !https_url_ok(&url) || url.len() > 2000 {
        return Err(AppError::user("Paste a web link that starts with https://."));
    }
    let title = take_chars(&val_to_string(input.get("title")), 200);
    let platform = take_chars(
        input.get("platform").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).unwrap_or("other"),
        40,
    );
    let category = take_chars(
        input.get("category").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).unwrap_or("General"),
        40,
    );
    let note = take_chars(&val_to_string(input.get("note")), 500);
    let id = input
        .get("id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let created_at = input
        .get("created_at")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(now_iso);
    conn.execute(
        "INSERT OR IGNORE INTO library_links (id, url, title, platform, category, note, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![id, url, title, platform, category, note, created_at, now_iso()],
    )?;
    let row = conn.query_row(
        "SELECT id, url, title, platform, category, note, created_at, updated_at FROM library_links WHERE id = ?1",
        params![id],
        row_to_library_link,
    )?;
    Ok(row)
}

fn update_library_link(conn: &Connection, id: &str, patch: &Value) -> AppResult<Value> {
    let current = conn
        .query_row(
            "SELECT id, url, title, platform, category, note, created_at, updated_at FROM library_links WHERE id = ?1",
            params![id],
            row_to_library_link,
        )
        .optional()?
        .ok_or_else(|| AppError::user("That link is no longer in your library."))?;
    let title = match patch.get("title") {
        None => current["title"].as_str().unwrap_or_default().to_string(),
        v => take_chars(&val_to_string(v), 200),
    };
    let category = match patch.get("category") {
        None => current["category"].as_str().unwrap_or("General").to_string(),
        v => {
            let s = val_to_string(v);
            take_chars(if s.is_empty() { "General" } else { &s }, 40)
        }
    };
    let note = match patch.get("note") {
        None => current["note"].as_str().unwrap_or_default().to_string(),
        v => take_chars(&val_to_string(v), 500),
    };
    conn.execute(
        "UPDATE library_links SET title = ?1, category = ?2, note = ?3, updated_at = ?4 WHERE id = ?5",
        params![title, category, note, now_iso(), id],
    )?;
    let row = conn.query_row(
        "SELECT id, url, title, platform, category, note, created_at, updated_at FROM library_links WHERE id = ?1",
        params![id],
        row_to_library_link,
    )?;
    Ok(row)
}

// ---------------------------------------------------------------------------
// Decks & Flashcards
// ---------------------------------------------------------------------------

fn row_to_deck(r: &rusqlite::Row<'_>) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "owner_id": r.get::<_, String>(1)?,
        "title": r.get::<_, String>(2)?,
        "description": r.get::<_, String>(3)?,
        "colour": r.get::<_, String>(4)?,
        "created_at": r.get::<_, String>(5)?,
        "updated_at": r.get::<_, String>(6)?,
    }))
}

fn row_to_card(r: &rusqlite::Row<'_>) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "deck_id": r.get::<_, String>(1)?,
        "owner_id": r.get::<_, String>(2)?,
        "front": r.get::<_, String>(3)?,
        "back": r.get::<_, String>(4)?,
        "note": r.get::<_, String>(5)?,
        "state": r.get::<_, String>(6)?,
        "ease": r.get::<_, f64>(7)?,
        "interval_days": r.get::<_, i64>(8)?,
        "reps": r.get::<_, i64>(9)?,
        "lapses": r.get::<_, i64>(10)?,
        "due_at": r.get::<_, String>(11)?,
        "last_review_at": r.get::<_, Option<String>>(12)?,
        "created_at": r.get::<_, String>(13)?,
        "updated_at": r.get::<_, String>(14)?,
    }))
}

fn get_deck(conn: &Connection, id: &str) -> AppResult<Option<Value>> {
    Ok(conn
        .query_row(
            "SELECT id, owner_id, title, description, colour, created_at, updated_at FROM decks WHERE id = ?1",
            params![id],
            row_to_deck,
        )
        .optional()?)
}

fn get_card(conn: &Connection, id: &str) -> AppResult<Option<Value>> {
    Ok(conn
        .query_row(
            "SELECT id, deck_id, owner_id, front, back, note, state, ease, interval_days, reps, lapses, due_at, last_review_at, created_at, updated_at FROM cards WHERE id = ?1",
            params![id],
            row_to_card,
        )
        .optional()?)
}

fn clean_deck_fields(input: &Value, current: Option<&Value>) -> AppResult<(String, String, String)> {
    let title = match (input.get("title"), current) {
        (None, Some(cur)) => cur["title"].as_str().unwrap_or_default().to_string(),
        (v, _) => take_chars(val_to_string(v).trim(), 80),
    };
    if title.is_empty() {
        return Err(AppError::user("Give the deck a name of 1 to 80 characters."));
    }
    let description = match (input.get("description"), current) {
        (None, Some(cur)) => cur["description"].as_str().unwrap_or_default().to_string(),
        (v, _) => take_chars(&val_to_string(v), 300),
    };
    let default_colour = current
        .and_then(|c| c["colour"].as_str())
        .unwrap_or("green");
    let colour = match input.get("colour").and_then(|v| v.as_str()) {
        Some(c) if DECK_COLOURS.contains(&c) => c.to_string(),
        _ => default_colour.to_string(),
    };
    Ok((title, description, colour))
}

fn clean_card_text(input: &Value, current: Option<&Value>) -> AppResult<(String, String, String)> {
    let front = match (input.get("front"), current) {
        (None, Some(cur)) => cur["front"].as_str().unwrap_or_default().to_string(),
        (v, _) => take_chars(val_to_string(v).trim(), 300),
    };
    let back = match (input.get("back"), current) {
        (None, Some(cur)) => cur["back"].as_str().unwrap_or_default().to_string(),
        (v, _) => take_chars(val_to_string(v).trim(), 600),
    };
    if front.is_empty() || back.is_empty() {
        return Err(AppError::user("A card needs a front and a back."));
    }
    let note = match (input.get("note"), current) {
        (None, Some(cur)) => cur["note"].as_str().unwrap_or_default().to_string(),
        (v, _) => take_chars(val_to_string(v).trim(), 300),
    };
    Ok((front, back, note))
}

fn list_decks(conn: &Connection) -> AppResult<Value> {
    let mut stmt = conn.prepare(
        "SELECT id, owner_id, title, description, colour, created_at, updated_at FROM decks ORDER BY created_at DESC",
    )?;
    let mut out = Vec::new();
    for r in stmt.query_map([], row_to_deck)? {
        out.push(r?);
    }
    Ok(Value::Array(out))
}

fn create_deck(conn: &Connection, input: &Value) -> AppResult<Value> {
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM decks", [], |r| r.get(0))?;
    if count >= DECK_LIMIT {
        return Err(AppError::user("You can have 100 decks. Delete one to make another."));
    }
    let wanted_id = input.get("id").and_then(|v| v.as_str()).filter(|s| !s.is_empty());
    if let Some(id) = wanted_id {
        if let Some(existing) = get_deck(conn, id)? {
            return Ok(existing);
        }
    }
    let profile = get_profile(conn)?;
    let owner_id = profile["id"].as_str().unwrap_or_default();
    let (title, description, colour) = clean_deck_fields(input, None)?;
    let at = iso_time(input.get("created_at"), now_iso());
    let id = wanted_id
        .map(|s| s.to_string())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    conn.execute(
        "INSERT INTO decks (id, owner_id, title, description, colour, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![id, owner_id, title, description, colour, at, at],
    )?;
    Ok(get_deck(conn, &id)?.unwrap_or(Value::Null))
}

fn update_deck(conn: &Connection, id: &str, patch: &Value) -> AppResult<Value> {
    let current = get_deck(conn, id)?.ok_or_else(|| AppError::user("That deck could not be found."))?;
    let (title, description, colour) = clean_deck_fields(patch, Some(&current))?;
    conn.execute(
        "UPDATE decks SET title = ?1, description = ?2, colour = ?3, updated_at = ?4 WHERE id = ?5",
        params![title, description, colour, now_iso(), id],
    )?;
    Ok(get_deck(conn, id)?.unwrap_or(Value::Null))
}

fn delete_deck(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM cards WHERE deck_id = ?1", params![id])?;
    conn.execute("DELETE FROM decks WHERE id = ?1", params![id])?;
    Ok(())
}

fn list_cards(conn: &Connection, deck_id: &str) -> AppResult<Value> {
    let mut stmt = conn.prepare(
        "SELECT id, deck_id, owner_id, front, back, note, state, ease, interval_days, reps, lapses, due_at, last_review_at, created_at, updated_at
         FROM cards WHERE deck_id = ?1 ORDER BY created_at ASC",
    )?;
    let mut out = Vec::new();
    for r in stmt.query_map(params![deck_id], row_to_card)? {
        out.push(r?);
    }
    Ok(Value::Array(out))
}

fn create_cards(conn: &mut Connection, deck_id: &str, rows: &Value) -> AppResult<Value> {
    let deck = get_deck(conn, deck_id)?.ok_or_else(|| AppError::user("That deck could not be found."))?;
    let deck_id_str = deck["id"].as_str().unwrap_or_default().to_string();
    let list = rows.as_array().map(|a| a.as_slice()).unwrap_or(&[]);
    if list.len() > CARD_BATCH_LIMIT {
        return Err(AppError::user("Add up to 500 cards at a time."));
    }
    let existing_total: i64 = conn.query_row("SELECT COUNT(*) FROM cards", [], |r| r.get(0))?;
    if existing_total + (list.len() as i64) > CARD_LIMIT {
        return Err(AppError::user("You can have 5000 cards. Delete some to add more."));
    }
    let profile = get_profile(conn)?;
    let owner_id = profile["id"].as_str().unwrap_or_default().to_string();
    let stamp = now_iso();

    let mut prepared = Vec::with_capacity(list.len());
    for row in list {
        let (front, back, note) = clean_card_text(row, None)?;
        let at = iso_time(row.get("created_at"), stamp.clone());
        let id = row
            .get("id")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let due_at = iso_time(row.get("due_at"), at.clone());
        prepared.push((id, front, back, note, due_at, at));
    }

    let tx = conn.transaction()?;
    for (id, front, back, note, due_at, at) in &prepared {
        tx.execute(
            "INSERT INTO cards (id, deck_id, owner_id, front, back, note, state, ease, interval_days, reps, lapses, due_at, last_review_at, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'new', 2.5, 0, 0, 0, ?7, NULL, ?8, ?9)",
            params![id, deck_id_str, owner_id, front, back, note, due_at, at, at],
        )?;
    }
    tx.commit()?;

    let mut out = Vec::with_capacity(prepared.len());
    for (id, ..) in prepared {
        if let Some(card) = get_card(conn, &id)? {
            out.push(card);
        }
    }
    Ok(Value::Array(out))
}

fn update_card(conn: &Connection, id: &str, patch: &Value) -> AppResult<Value> {
    let current = get_card(conn, id)?.ok_or_else(|| AppError::user("That card could not be found."))?;
    let (front, back, note) = clean_card_text(patch, Some(&current))?;
    let at = now_iso();
    let state = patch
        .get("state")
        .and_then(|v| v.as_str())
        .filter(|s| CARD_STATES.contains(s))
        .unwrap_or_else(|| current["state"].as_str().unwrap_or("new"));
    let ease = patch
        .get("ease")
        .and_then(|v| v.as_f64())
        .filter(|f| f.is_finite())
        .map(|f| ((f * 100.0).round() / 100.0).clamp(1.3, 4.0))
        .unwrap_or_else(|| current["ease"].as_f64().unwrap_or(2.5));
    let interval_days = clamp_i64(
        patch.get("interval_days"),
        0,
        36_500,
        current["interval_days"].as_i64().unwrap_or(0),
    );
    let reps = clamp_i64(patch.get("reps"), 0, 100_000, current["reps"].as_i64().unwrap_or(0));
    let lapses = clamp_i64(patch.get("lapses"), 0, 100_000, current["lapses"].as_i64().unwrap_or(0));
    let due_at = iso_time(
        patch.get("due_at"),
        current["due_at"].as_str().unwrap_or(&at).to_string(),
    );
    let last_review_at = match patch.get("last_review_at") {
        None => current["last_review_at"].as_str().map(|s| s.to_string()),
        Some(Value::Null) => None,
        Some(Value::String(s)) if s.is_empty() => None,
        v => Some(iso_time(v, at.clone())),
    };

    conn.execute(
        "UPDATE cards SET front = ?1, back = ?2, note = ?3, state = ?4, ease = ?5, interval_days = ?6, reps = ?7, lapses = ?8, due_at = ?9, last_review_at = ?10, updated_at = ?11 WHERE id = ?12",
        params![front, back, note, state, ease, interval_days, reps, lapses, due_at, last_review_at, at, id],
    )?;
    Ok(get_card(conn, id)?.unwrap_or(Value::Null))
}

fn delete_card(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM cards WHERE id = ?1", params![id])?;
    Ok(())
}

fn list_due_cards(conn: &Connection, at: Option<&Value>, limit: Option<&Value>) -> AppResult<Value> {
    let cutoff = iso_time(at, now_iso());
    let size = clamp_i64(limit, 1, 500, 50);
    let mut stmt = conn.prepare(
        "SELECT id, deck_id, owner_id, front, back, note, state, ease, interval_days, reps, lapses, due_at, last_review_at, created_at, updated_at
         FROM cards WHERE due_at <= ?1 ORDER BY due_at ASC LIMIT ?2",
    )?;
    let mut out = Vec::new();
    for r in stmt.query_map(params![cutoff, size], row_to_card)? {
        out.push(r?);
    }
    Ok(Value::Array(out))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_db() -> (PathBuf, LocalDb) {
        let dir = std::env::temp_dir().join(format!("danna-localdb-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("danna.db");
        (dir, LocalDb::new(file))
    }

    #[test]
    fn profile_lessons_decks_chats_and_library_work() {
        let (dir, db) = temp_db();

        let p = db.call("getProfile", &[]).unwrap();
        assert_eq!(p["level"], "B1");
        assert_eq!(p["tab_layout"], "bottom");

        let p2 = db
            .call(
                "updateProfile",
                &[json!({ "level": "C1", "tab_layout": "sidebar", "ui_style": "playful", "xp": 500 })],
            )
            .unwrap();
        assert_eq!(p2["level"], "C1");
        assert_eq!(p2["tab_layout"], "sidebar");
        assert_eq!(p2["ui_style"], "playful");
        assert_eq!(p2["xp"], 500);

        // XP never decreases.
        let p3 = db.call("updateProfile", &[json!({ "xp": 100 })]).unwrap();
        assert_eq!(p3["xp"], 500);

        // Decks & cards.
        let deck = db.call("createDeck", &[json!({ "title": "Phrasal verbs", "colour": "violet" })]).unwrap();
        let cards = db
            .call(
                "createCards",
                &[deck["id"].clone(), json!([{ "front": "give up", "back": "stop trying" }])],
            )
            .unwrap();
        assert_eq!(cards.as_array().unwrap().len(), 1);

        // Chats & search.
        let chat = db.call("createTutorChat", &[Value::Null, Value::Null, json!("grammar")]).unwrap();
        assert_eq!(chat["mode"], "grammar");
        db.call("addTutor", &[chat["id"].clone(), json!("user"), json!("Explain conditionals")])
            .unwrap();
        let hits = db.call("searchTutorChats", &[json!("conditionals")]).unwrap();
        assert_eq!(hits.as_array().unwrap().len(), 1);

        // Unknown method refused.
        assert!(db.call("constructor", &[]).is_err());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn upgrades_legacy_database_and_groups_orphan_messages() {
        let dir = std::env::temp_dir().join(format!("danna-legacy-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("danna.db");

        // Seed a minimal pre-v2 database (without goal, ui_style, tab_layout, exam_name, exam_paused,
        // avatar_updated_at, banner_updated_at, or tutor_messages.chat_id).
        {
            let conn = Connection::open(&file).unwrap();
            conn.execute_batch(
                "CREATE TABLE profile (
                   id TEXT PRIMARY KEY,
                   username TEXT NOT NULL,
                   display_name TEXT NOT NULL DEFAULT '',
                   avatar_color TEXT NOT NULL DEFAULT '#2f6bff',
                   target_score INTEGER NOT NULL DEFAULT 100,
                   exam_date TEXT,
                   daily_minutes INTEGER NOT NULL DEFAULT 15,
                   level TEXT NOT NULL DEFAULT 'B1',
                   xp INTEGER NOT NULL DEFAULT 0,
                   streak INTEGER NOT NULL DEFAULT 0,
                   last_active TEXT,
                   onboarding_done INTEGER NOT NULL DEFAULT 1,
                   created_at TEXT NOT NULL
                 );
                 INSERT INTO profile (id, username, display_name, level, xp, onboarding_done, created_at)
                 VALUES ('legacy-1', 'ada', 'Ada', 'B2', 120, 1, '2025-01-01T00:00:00Z');
                 CREATE TABLE tutor_messages (
                   id TEXT PRIMARY KEY,
                   role TEXT NOT NULL,
                   content TEXT NOT NULL,
                   created_at TEXT NOT NULL
                 );
                 INSERT INTO tutor_messages (id, role, content, created_at)
                 VALUES ('m1', 'user', 'Hello coach', '2025-01-02T00:00:00Z');",
            )
            .unwrap();
        }

        let db = LocalDb::new(file);
        let profile = db.call("getProfile", &[]).unwrap();
        assert_eq!(profile["display_name"], "Ada");
        assert_eq!(profile["goal"], "toefl");
        assert_eq!(profile["ui_style"], "classic");
        assert_eq!(profile["tab_layout"], "bottom");

        let chats = db.call("listTutorChats", &[]).unwrap();
        assert_eq!(chats.as_array().unwrap().len(), 1);
        let chat_id = chats[0]["id"].clone();
        let msgs = db.call("listTutor", &[chat_id]).unwrap();
        assert_eq!(msgs.as_array().unwrap().len(), 1);
        assert_eq!(msgs[0]["content"], "Hello coach");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn library_supports_text_editing_and_refuses_pdf_text_edits() {
        let (dir, db) = temp_db();

        let txt = db
            .insert_library_file_bytes(
                &json!({
                    "name": "Notes.txt",
                    "kind": "txt",
                    "mime_type": "text/plain",
                    "extracted_text": "First draft"
                }),
                b"First draft",
            )
            .unwrap();
        let txt_id = txt["id"].as_str().unwrap().to_string();

        let edited = db
            .update_library_file_bytes(&txt_id, "Second draft", b"Second draft")
            .unwrap();
        assert_eq!(edited["size_bytes"], 12);
        let text = db.call("getLibraryText", &[json!(txt_id)]).unwrap();
        assert_eq!(text, "Second draft");

        let bytes = db.get_library_file_bytes(&txt_id).unwrap().unwrap();
        assert_eq!(bytes, b"Second draft");

        let pdf = db
            .insert_library_file_bytes(
                &json!({
                    "name": "Book.pdf",
                    "kind": "pdf",
                    "mime_type": "application/pdf",
                    "extracted_text": "Extracted",
                    "pages": 2
                }),
                b"%PDF-1.4",
            )
            .unwrap();
        let pdf_id = pdf["id"].as_str().unwrap().to_string();
        assert!(db
            .update_library_file_bytes(&pdf_id, "Edited PDF", b"Edited PDF")
            .is_err());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
