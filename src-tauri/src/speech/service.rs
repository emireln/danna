// Mirrors electron/speech-service.cjs: chooses engine (cloud / windows / builtin Kokoro),
// streams audio chunks to the renderer, caches up to 48 MB / 24 readings, and falls back gracefully.
use crate::ai;
use crate::error::{AppError, AppResult};
use crate::keystore;
use crate::speech::{
    self,
    kokoro::KokoroEngine,
    winvoices::{WindowsVoice, WindowsVoices},
    SpeechAvailability, SpeechPlan,
};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use regex::Regex;
use serde::Serialize;
use serde_json::json;
use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use tauri::{AppHandle, Emitter};
use tokio_util::sync::CancellationToken;

const MAX_CACHED_BYTES: usize = 48 * 1024 * 1024;
const MAX_CACHED_TEXTS: usize = 24;

#[derive(Debug, Clone, Serialize)]
pub struct SpeechStartReply {
    pub engine: String,
    pub voice: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct BuiltinVoiceStatus {
    pub id: &'static str,
    pub name: &'static str,
    pub accent: &'static str,
    pub gender: &'static str,
    pub ready: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeechVoicesReply {
    pub builtin: Vec<BuiltinVoiceStatus>,
    pub windows: Vec<WindowsVoice>,
    pub windows_error: Option<String>,
    pub recommended: Option<String>,
    pub cloud: CloudVoicesStatus,
}

#[derive(Debug, Clone, Serialize)]
pub struct CloudVoicesStatus {
    pub openai: bool,
    pub gemini: bool,
}

#[derive(Clone)]
struct CachedChunk {
    audio: Vec<u8>,
    mime: &'static str,
}

struct AudioCache {
    entries: HashMap<String, Vec<CachedChunk>>,
    order: VecDeque<String>,
    total_bytes: usize,
}

impl AudioCache {
    fn new() -> Self {
        Self {
            entries: HashMap::new(),
            order: VecDeque::new(),
            total_bytes: 0,
        }
    }

    fn get(&self, key: &str) -> Option<Vec<CachedChunk>> {
        self.entries.get(key).cloned()
    }

    fn insert(&mut self, key: String, chunks: Vec<CachedChunk>) {
        if let Some(old) = self.entries.remove(&key) {
            let old_bytes: usize = old.iter().map(|c| c.audio.len()).sum();
            self.total_bytes = self.total_bytes.saturating_sub(old_bytes);
            self.order.retain(|k| k != &key);
        }
        let added: usize = chunks.iter().map(|c| c.audio.len()).sum();
        self.entries.insert(key.clone(), chunks);
        self.order.push_back(key);
        self.total_bytes += added;
        while self.entries.len() > MAX_CACHED_TEXTS || self.total_bytes > MAX_CACHED_BYTES {
            let Some(oldest) = self.order.pop_front() else { break };
            if let Some(removed) = self.entries.remove(&oldest) {
                let b: usize = removed.iter().map(|c| c.audio.len()).sum();
                self.total_bytes = self.total_bytes.saturating_sub(b);
            }
        }
    }
}

pub struct SpeechService {
    kokoro: Arc<KokoroEngine>,
    windows: Arc<WindowsVoices>,
    jobs: Arc<Mutex<HashMap<String, CancellationToken>>>,
    cache: Arc<Mutex<AudioCache>>,
}

impl SpeechService {
    pub fn new(kokoro_dir: PathBuf) -> Self {
        Self {
            kokoro: Arc::new(KokoroEngine::new(kokoro_dir)),
            windows: Arc::new(WindowsVoices::new()),
            jobs: Arc::new(Mutex::new(HashMap::new())),
            cache: Arc::new(Mutex::new(AudioCache::new())),
        }
    }

    fn availability(&self) -> SpeechAvailability {
        SpeechAvailability {
            openai: keystore::has_key("openai"),
            gemini: keystore::has_key("gemini"),
            windows: self
                .windows
                .known()
                .map(|list| list.into_iter().map(|v| v.id).collect()),
        }
    }

    pub async fn voices(&self) -> SpeechVoicesReply {
        let win = self.windows.clone();
        let found = tokio::task::spawn_blocking(move || win.list())
            .await
            .unwrap_or_else(|_| crate::speech::winvoices::WindowsVoicesList {
                voices: vec![],
                recommended: None,
                error: Some("Could not read the voices on this PC.".into()),
            });
        let builtin = speech::BUILTIN_VOICES
            .iter()
            .map(|v| BuiltinVoiceStatus {
                id: v.id,
                name: v.name,
                accent: v.accent,
                gender: v.gender,
                ready: self.kokoro.available(Some(v.id)),
            })
            .collect();
        SpeechVoicesReply {
            builtin,
            windows: found.voices,
            windows_error: found.error,
            recommended: found.recommended,
            cloud: CloudVoicesStatus {
                openai: keystore::has_key("openai"),
                gemini: keystore::has_key("gemini"),
            },
        }
    }

    pub fn stop(&self, id: &str) -> bool {
        let guard = self.jobs.lock().unwrap();
        if let Some(token) = guard.get(id) {
            token.cancel();
            true
        } else {
            false
        }
    }

    pub fn start(
        &self,
        app: AppHandle,
        id: String,
        text: String,
        choice: String,
        phonemes_us: Vec<String>,
        phonemes_uk: Vec<String>,
    ) -> AppResult<SpeechStartReply> {
        static ID_RE: OnceLock<Regex> = OnceLock::new();
        if !ID_RE
            .get_or_init(|| Regex::new(r"^[\w-]{8,64}$").unwrap())
            .is_match(&id)
        {
            return Err(AppError::user("That reading could not be started. Try again."));
        }
        let input = speech::speech_text(&text);
        if input.is_empty() {
            return Err(AppError::user("There is nothing to read aloud."));
        }

        let plan = speech::plan_speech(&choice, &self.availability());
        let reply = SpeechStartReply {
            engine: plan.engine().to_string(),
            voice: Some(plan.voice_id()),
            note: plan.note(),
        };

        let token = CancellationToken::new();
        {
            let mut guard = self.jobs.lock().unwrap();
            if guard.contains_key(&id) {
                return Err(AppError::user("That reading is already running."));
            }
            guard.insert(id.clone(), token.clone());
        }

        let kokoro = self.kokoro.clone();
        let windows = self.windows.clone();
        let jobs = self.jobs.clone();
        let cache = self.cache.clone();

        tauri::async_runtime::spawn(async move {
            run_speech_job(
                app,
                id.clone(),
                input,
                plan,
                phonemes_us,
                phonemes_uk,
                kokoro,
                windows,
                cache,
                token,
            )
            .await;
            let mut guard = jobs.lock().unwrap();
            guard.remove(&id);
        });

        Ok(reply)
    }
}

#[allow(clippy::too_many_arguments)]
async fn run_speech_job(
    app: AppHandle,
    id: String,
    text: String,
    plan: SpeechPlan,
    phonemes_us: Vec<String>,
    phonemes_uk: Vec<String>,
    kokoro: Arc<KokoroEngine>,
    windows: Arc<WindowsVoices>,
    cache: Arc<Mutex<AudioCache>>,
    cancel: CancellationToken,
) {
    let cache_key = format!("{}:{}\n{}", plan.engine(), plan.voice_id(), text);
    if let Some(hit) = cache.lock().unwrap().get(&cache_key) {
        for chunk in hit {
            let _ = app.emit(
                "speech:chunk",
                json!({ "id": id, "audioB64": B64.encode(&chunk.audio), "mime": chunk.mime }),
            );
        }
        let _ = app.emit("speech:chunk", json!({ "id": id, "done": true }));
        return;
    }

    let mut made: Vec<CachedChunk> = Vec::new();
    let result = produce_plan(
        &app,
        &id,
        &text,
        &plan,
        &phonemes_us,
        &phonemes_uk,
        &kokoro,
        &windows,
        &cancel,
        &mut made,
    )
    .await;

    let mut used_primary = true;
    if let Err(err) = result {
        if cancel.is_cancelled() {
            let _ = app.emit("speech:chunk", json!({ "id": id, "done": true }));
            return;
        }
        if !made.is_empty() || matches!(plan, SpeechPlan::Builtin { .. }) {
            let msg = err.wire_message().replace("@@user@@", "");
            let _ = app.emit("speech:chunk", json!({ "id": id, "done": true, "error": msg }));
            return;
        }
        let note = match plan {
            SpeechPlan::Cloud { .. } => speech::NOTE_CLOUD_FAILED,
            _ => speech::NOTE_WINDOWS_FAILED,
        };
        let _ = app.emit("speech:chunk", json!({ "id": id, "note": note }));
        used_primary = false;
        let fallback = SpeechPlan::Builtin {
            voice: speech::DEFAULT_BUILTIN.into(),
            note: None,
        };
        if let Err(err2) = produce_plan(
            &app,
            &id,
            &text,
            &fallback,
            &phonemes_us,
            &phonemes_uk,
            &kokoro,
            &windows,
            &cancel,
            &mut made,
        )
        .await
        {
            if !cancel.is_cancelled() {
                let msg = err2.wire_message().replace("@@user@@", "");
                let _ = app.emit("speech:chunk", json!({ "id": id, "done": true, "error": msg }));
                return;
            }
        }
    }

    if used_primary && !cancel.is_cancelled() && !made.is_empty() {
        cache.lock().unwrap().insert(cache_key, made);
    }
    let _ = app.emit("speech:chunk", json!({ "id": id, "done": true }));
}

#[allow(clippy::too_many_arguments)]
async fn produce_plan(
    app: &AppHandle,
    id: &str,
    text: &str,
    plan: &SpeechPlan,
    phonemes_us: &[String],
    phonemes_uk: &[String],
    kokoro: &Arc<KokoroEngine>,
    windows: &Arc<WindowsVoices>,
    cancel: &CancellationToken,
    made: &mut Vec<CachedChunk>,
) -> AppResult<()> {
    match plan {
        SpeechPlan::Cloud { provider, voice } => {
            let key = keystore::get_key(provider)
                .ok_or_else(|| AppError::internal("Missing AI key for cloud voice."))?;
            let (bytes, mime) = ai::speak(provider, &key, text, voice).await?;
            if cancel.is_cancelled() {
                return Ok(());
            }
            let _ = app.emit(
                "speech:chunk",
                json!({ "id": id, "audioB64": B64.encode(&bytes), "mime": mime }),
            );
            made.push(CachedChunk { audio: bytes, mime });
            Ok(())
        }
        SpeechPlan::Windows { id: voice_id } => {
            let win = windows.clone();
            let txt = text.to_string();
            let vid = voice_id.clone();
            let bytes = tokio::task::spawn_blocking(move || win.synthesize(&txt, &vid))
                .await
                .map_err(|_| AppError::internal("Windows voice task failed."))??;
            if cancel.is_cancelled() {
                return Ok(());
            }
            let _ = app.emit(
                "speech:chunk",
                json!({ "id": id, "audioB64": B64.encode(&bytes), "mime": "audio/wav" }),
            );
            made.push(CachedChunk {
                audio: bytes,
                mime: "audio/wav",
            });
            Ok(())
        }
        SpeechPlan::Builtin { voice, .. } => {
            if !kokoro.available(Some(voice)) {
                return Err(AppError::internal("The built-in voice is not installed."));
            }
            let pieces = if voice.starts_with('b') && !phonemes_uk.is_empty() {
                phonemes_uk
            } else {
                phonemes_us
            };
            if pieces.is_empty() {
                return Err(AppError::internal("The built-in voice could not prepare this text."));
            }
            for ph in pieces {
                if cancel.is_cancelled() {
                    return Ok(());
                }
                let eng = kokoro.clone();
                let ph_owned = ph.clone();
                let v_owned = voice.clone();
                let wav = tokio::task::spawn_blocking(move || {
                    eng.synthesize_phonemes(&ph_owned, &v_owned)
                })
                .await
                .map_err(|_| AppError::internal("Kokoro speech task failed."))??;
                if cancel.is_cancelled() {
                    return Ok(());
                }
                let _ = app.emit(
                    "speech:chunk",
                    json!({ "id": id, "audioB64": B64.encode(&wav), "mime": "audio/wav" }),
                );
                made.push(CachedChunk {
                    audio: wav,
                    mime: "audio/wav",
                });
            }
            Ok(())
        }
    }
}
