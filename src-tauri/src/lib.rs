// Danna desktop shell in Rust (Tauri v2): custom frameless window, tray, offline SQLite,
// Windows DPAPI keystore & session, AI providers & Gemini Live, WinRT + Kokoro ONNX TTS,
// deep-link Google OAuth, and auto-updater.
pub mod ai;
pub mod auth_link;
pub mod crypto;
pub mod error;
pub mod i18n;
pub mod keystore;
pub mod live;
pub mod localdb;
pub mod paths;
pub mod session;
pub mod settings;
pub mod speech;
pub mod tray;
pub mod updater;

use crate::ai::{MessageInput, ModelInfo};
use crate::error::{AppError, AppResult};
use crate::keystore::{ConnectionInfo, Selection};
use crate::live::{LiveManager, LiveStartOptions, LiveStartResult};
use crate::localdb::LocalDb;
use crate::settings::AppSettings;
use crate::speech::service::{SpeechService, SpeechStartReply, SpeechVoicesReply};
use crate::updater::{UpdateManager, UpdateStatus};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use chrono::Utc;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_opener::OpenerExt;
use tokio_util::sync::CancellationToken;

pub struct AppState {
    pub db: LocalDb,
    pub speech: SpeechService,
    pub live: LiveManager,
    pub updates: Arc<UpdateManager>,
    pub reply_streams: Mutex<HashMap<String, CancellationToken>>,
    pub google_sign_in_started_at: AtomicI64,
    pub tray_hint_shown: AtomicBool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    version: String,
    platform: &'static str,
    packaged: bool,
    secure_storage: bool,
}

#[derive(Serialize)]
struct KeysStateReply {
    connections: Vec<EnrichedConnection>,
    selection: Option<Selection>,
}

#[derive(Serialize)]
struct EnrichedConnection {
    provider: String,
    masked: String,
    #[serde(rename = "addedAt")]
    added_at: String,
    source: String,
    label: &'static str,
    hint: &'static str,
}

#[derive(Serialize)]
struct KeysAddReply {
    provider: String,
    label: &'static str,
    models: Vec<ModelInfo>,
    connections: Vec<EnrichedConnection>,
    selection: Option<Selection>,
}

fn build_keys_state() -> KeysStateReply {
    let connections = keystore::list_connections()
        .into_iter()
        .map(|c: ConnectionInfo| {
            let meta = ai::provider_meta(&c.provider);
            EnrichedConnection {
                label: meta.map(|m| m.label).unwrap_or("AI"),
                hint: meta.map(|m| m.hint).unwrap_or(""),
                provider: c.provider,
                masked: c.masked,
                added_at: c.added_at,
                source: c.source,
            }
        })
        .collect();
    KeysStateReply {
        connections,
        selection: keystore::get_selection(),
    }
}

fn resolve_kokoro_dir(app: &AppHandle) -> PathBuf {
    if !cfg!(debug_assertions) {
        if let Ok(res_dir) = app.path().resource_dir() {
            let candidate = res_dir.join("tts").join("kokoro");
            if candidate.exists() {
                return candidate;
            }
            // Tauri may preserve `../resources/tts/kokoro` under `_up_/resources/tts/kokoro`.
            let up_candidate = res_dir.join("_up_").join("resources").join("tts").join("kokoro");
            if up_candidate.exists() {
                return up_candidate;
            }
        }
    }
    // Dev checkout: `src-tauri/` sits inside repo root.
    if let Ok(cwd) = std::env::current_dir() {
        let direct = cwd.join("resources").join("tts").join("kokoro");
        if direct.exists() {
            return direct;
        }
        let parent = cwd.join("..").join("resources").join("tts").join("kokoro");
        if parent.exists() {
            return parent;
        }
    }
    PathBuf::from("resources").join("tts").join("kokoro")
}

fn take_sign_in_callback(app: &AppHandle, state: &AppState, args: &[String]) {
    let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let Some(address) = auth_link::find_auth_callback(refs, auth_link::AUTH_SCHEME) else {
        return;
    };
    let mem_start = state.google_sign_in_started_at.load(Ordering::SeqCst);
    let disk_start = auth_link::read_sign_in_start(&auth_link::sign_in_file());
    let started_at = mem_start.max(disk_start);
    let now = Utc::now().timestamp_millis();
    if !auth_link::sign_in_is_pending(started_at, now) {
        let _ = app.emit("auth:rejected", Value::Null);
        return;
    }
    state.google_sign_in_started_at.store(0, Ordering::SeqCst);
    auth_link::clear_sign_in_start(&auth_link::sign_in_file());
    let _ = app.emit("auth:callback", address);
}

// ---------------------------------------------------------------------------
// App & Bootstrap Commands
// ---------------------------------------------------------------------------

#[tauri::command]
fn app_info(app: AppHandle) -> AppInfo {
    AppInfo {
        version: app.package_info().version.to_string(),
        platform: if cfg!(windows) {
            "win32"
        } else if cfg!(target_os = "macos") {
            "darwin"
        } else {
            "linux"
        },
        packaged: !cfg!(debug_assertions),
        secure_storage: crypto::is_encryption_available(),
    }
}

/// Helps first launch on Tauri's new WebView origin restore `danna.mode` automatically
/// from existing `%APPDATA%\danna` files (`danna-session.bin` or `danna.db`).
#[tauri::command]
fn app_bootstrap_mode(state: State<'_, AppState>) -> Option<&'static str> {
    if session::has_saved_session() {
        Some("supabase")
    } else if state.db.has_onboarded_profile() {
        Some("local")
    } else {
        None
    }
}

// ---------------------------------------------------------------------------
// Keys Commands
// ---------------------------------------------------------------------------

#[tauri::command]
fn keys_state() -> KeysStateReply {
    build_keys_state()
}

#[tauri::command]
async fn keys_add(key: String) -> AppResult<KeysAddReply> {
    let clean = key.trim();
    if clean.is_empty() {
        return Err(AppError::user("Paste your AI key to connect it."));
    }
    if clean.len() > 300 || clean.chars().any(|c| c.is_whitespace()) {
        return Err(AppError::user("Paste the whole key. It should not contain spaces."));
    }
    let candidates = ai::detect_candidates(clean);
    if candidates.is_empty() {
        return Err(AppError::user(
            "We do not recognize this key yet. Try an OpenAI, Anthropic, Gemini, OpenRouter or DeepSeek key.",
        ));
    }
    let mut matched: Option<(&'static str, Vec<ModelInfo>)> = None;
    let mut last_err: Option<AppError> = None;
    for candidate in &candidates {
        match ai::list_models(candidate, clean).await {
            Ok(models) if !models.is_empty() => {
                matched = Some((*candidate, models));
                break;
            }
            Ok(_) => {}
            Err(err) => last_err = Some(err),
        }
    }
    let Some((provider, models)) = matched else {
        if candidates.len() == 1 {
            if let Some(err) = last_err {
                return Err(err);
            }
        }
        return Err(AppError::user(
            "This key was not accepted. Check that it is complete and still active.",
        ));
    };
    let meta = ai::assert_provider(provider)?;
    if models.is_empty() {
        return Err(AppError::user(format!(
            "{} did not return any chat models for this key.",
            meta.label
        )));
    }
    keystore::save_key(provider, clean, "device")?;
    let current = keystore::get_selection();
    if current.as_ref().is_none_or(|sel| !keystore::has_key(&sel.provider)) {
        keystore::set_selection(Some(Selection {
            provider: provider.to_string(),
            model: models[0].id.clone(),
        }))?;
    }
    let state = build_keys_state();
    Ok(KeysAddReply {
        provider: provider.to_string(),
        label: meta.label,
        models,
        connections: state.connections,
        selection: state.selection,
    })
}

#[tauri::command]
fn keys_remove(provider: String) -> AppResult<KeysStateReply> {
    ai::assert_provider(&provider)?;
    keystore::remove_key(&provider)?;
    Ok(build_keys_state())
}

#[tauri::command]
fn keys_export(provider: String) -> AppResult<Value> {
    ai::assert_provider(&provider)?;
    let key = keystore::get_key(&provider).ok_or_else(|| AppError::user("Connect this provider first."))?;
    Ok(json!({ "key": key }))
}

#[tauri::command]
fn keys_import(provider: String, key: String) -> AppResult<KeysStateReply> {
    ai::assert_provider(&provider)?;
    let clean = key.trim();
    if clean.is_empty() || clean.len() > 300 || clean.chars().any(|c| c.is_whitespace()) {
        return Err(AppError::user(
            "A key saved in your account could not be opened. Add it again in Settings.",
        ));
    }
    keystore::save_key(&provider, clean, "account")?;
    Ok(build_keys_state())
}

#[tauri::command]
fn keys_mark_account(provider: String) -> AppResult<KeysStateReply> {
    ai::assert_provider(&provider)?;
    keystore::set_source(&provider, "account")?;
    Ok(build_keys_state())
}

#[tauri::command]
fn keys_forget_account() -> AppResult<KeysStateReply> {
    keystore::forget_account_keys()?;
    Ok(build_keys_state())
}

#[tauri::command]
fn keys_release_account() -> AppResult<KeysStateReply> {
    keystore::move_source("account", "device")?;
    Ok(build_keys_state())
}

// ---------------------------------------------------------------------------
// AI Commands
// ---------------------------------------------------------------------------

#[tauri::command]
async fn ai_models(provider: String) -> AppResult<Vec<ModelInfo>> {
    ai::assert_provider(&provider)?;
    let key = keystore::get_key(&provider).ok_or_else(|| AppError::user("Connect this provider first."))?;
    ai::list_models(&provider, &key).await
}

#[tauri::command]
fn ai_select(provider: String, model: String) -> AppResult<Option<Selection>> {
    ai::assert_provider(&provider)?;
    if !keystore::has_key(&provider) {
        return Err(AppError::user("Connect this provider first."));
    }
    if model.is_empty() || model.len() > 200 {
        return Err(AppError::user("Choose a model from the list."));
    }
    keystore::set_selection(Some(Selection { provider, model }))?;
    Ok(keystore::get_selection())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CompletionPayload {
    system: Option<String>,
    messages: Vec<MessageInput>,
    json: Option<bool>,
    max_tokens: Option<u32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StreamPayload {
    id: String,
    system: Option<String>,
    messages: Vec<MessageInput>,
    json: Option<bool>,
    max_tokens: Option<u32>,
}

#[tauri::command]
async fn ai_complete(request: CompletionPayload) -> AppResult<Value> {
    if request.messages.is_empty() || request.messages.len() > 60 {
        return Err(AppError::user("That message could not be sent. Try again."));
    }
    let selection = keystore::get_selection()
        .ok_or_else(|| AppError::user("Add an AI key in Settings to use this feature."))?;
    let key = keystore::get_key(&selection.provider)
        .ok_or_else(|| AppError::user("Your AI key is missing. Add it again in Settings."))?;
    let system: String = request
        .system
        .unwrap_or_default()
        .chars()
        .take(20_000)
        .collect();
    let text = ai::complete(
        &selection.provider,
        &key,
        &selection.model,
        &system,
        &request.messages,
        request.json.unwrap_or(false),
        request.max_tokens.unwrap_or(2048),
    )
    .await?;
    Ok(json!({ "text": text, "provider": selection.provider, "model": selection.model }))
}

#[tauri::command]
async fn ai_stream(
    app: AppHandle,
    state: State<'_, AppState>,
    request: StreamPayload,
) -> AppResult<Value> {
    static ID_RE: OnceLock<Regex> = OnceLock::new();
    if !ID_RE
        .get_or_init(|| Regex::new(r"^[\w-]{8,64}$").unwrap())
        .is_match(&request.id)
    {
        return Err(AppError::user("That reply could not be started. Try again."));
    }
    if request.messages.is_empty() || request.messages.len() > 60 {
        return Err(AppError::user("That message could not be sent. Try again."));
    }
    let selection = keystore::get_selection()
        .ok_or_else(|| AppError::user("Add an AI key in Settings to use this feature."))?;
    let key = keystore::get_key(&selection.provider)
        .ok_or_else(|| AppError::user("Your AI key is missing. Add it again in Settings."))?;

    let token = CancellationToken::new();
    {
        let mut map = state.reply_streams.lock().unwrap();
        map.insert(request.id.clone(), token.clone());
    }
    let stream_id = request.id.clone();
    let app_clone = app.clone();
    let res = ai::stream_complete(
        &selection.provider,
        &key,
        &selection.model,
        request.system.as_deref().unwrap_or(""),
        &request.messages,
        request.json.unwrap_or(false),
        request.max_tokens.unwrap_or(2048),
        token,
        |delta| {
            let _ = app_clone.emit("ai:chunk", json!({ "id": stream_id, "text": delta }));
        },
    )
    .await;

    {
        let mut map = state.reply_streams.lock().unwrap();
        map.remove(&request.id);
    }

    let outcome = res?;
    Ok(json!({
        "text": outcome.text,
        "cut": outcome.cut,
        "aborted": outcome.aborted,
        "provider": selection.provider,
        "model": selection.model,
    }))
}

#[tauri::command]
fn ai_stop(state: State<'_, AppState>, id: String) -> Value {
    let stopped = if let Some(token) = state.reply_streams.lock().unwrap().get(&id) {
        token.cancel();
        true
    } else {
        false
    };
    json!({ "stopped": stopped })
}

#[tauri::command]
async fn ai_transcribe(request: Request<'_>) -> AppResult<Value> {
    let has_openai = keystore::has_key("openai");
    let has_gemini = keystore::has_key("gemini");
    if !has_openai && !has_gemini {
        return Err(AppError::user(
            "Add an OpenAI or Gemini key in Settings to transcribe speaking answers.",
        ));
    }
    let bytes = match request.body() {
        InvokeBody::Raw(b) => b.as_slice(),
        _ => return Err(AppError::user("No recording was found. Try again.")),
    };
    if bytes.is_empty() {
        return Err(AppError::user("No recording was found. Try again."));
    }
    if bytes.len() > 24 * 1024 * 1024 {
        return Err(AppError::user("That recording is too long. Try a shorter answer."));
    }
    let raw_mime = request
        .headers()
        .get("x-danna-mime")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("audio/webm");
    static MIME_RE: OnceLock<Regex> = OnceLock::new();
    let mime = if MIME_RE
        .get_or_init(|| Regex::new(r"(?i)^audio/[a-z0-9.+-]{1,40}$").unwrap())
        .is_match(raw_mime)
    {
        raw_mime
    } else {
        "audio/webm"
    };
    let text = if has_openai {
        let key = keystore::get_key("openai").unwrap_or_default();
        ai::transcribe_openai(&key, bytes, mime).await?
    } else {
        let key = keystore::get_key("gemini").unwrap_or_default();
        ai::transcribe_gemini(&key, bytes, mime).await?
    };
    Ok(json!({ "text": text }))
}

// ---------------------------------------------------------------------------
// Speech & Live Commands
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SpeechStartPayload {
    id: String,
    text: String,
    voice: String,
    #[serde(default)]
    phonemes_us: Vec<String>,
    #[serde(default)]
    phonemes_uk: Vec<String>,
}

#[tauri::command]
fn speech_start(
    app: AppHandle,
    state: State<'_, AppState>,
    payload: SpeechStartPayload,
) -> AppResult<SpeechStartReply> {
    state.speech.start(
        app,
        payload.id,
        payload.text,
        payload.voice,
        payload.phonemes_us,
        payload.phonemes_uk,
    )
}

#[tauri::command]
fn speech_stop(state: State<'_, AppState>, id: String) -> Value {
    json!({ "stopped": state.speech.stop(&id) })
}

#[tauri::command]
async fn speech_voices(state: State<'_, AppState>) -> AppResult<SpeechVoicesReply> {
    Ok(state.speech.voices().await)
}

#[tauri::command]
fn live_start(
    app: AppHandle,
    state: State<'_, AppState>,
    options: LiveStartOptions,
) -> AppResult<LiveStartResult> {
    state.live.start(app, options)
}

#[tauri::command]
fn live_stop(state: State<'_, AppState>) -> Value {
    json!({ "stopped": state.live.stop() })
}

#[tauri::command]
fn live_text(state: State<'_, AppState>, text: String) -> AppResult<bool> {
    state.live.send_text(&text)
}

#[tauri::command]
fn live_audio(state: State<'_, AppState>, request: Request<'_>) -> bool {
    if let InvokeBody::Raw(bytes) = request.body() {
        state.live.send_audio(bytes)
    } else {
        false
    }
}

#[tauri::command]
fn live_activity(state: State<'_, AppState>, kind: String) -> bool {
    state.live.send_activity(&kind)
}

// ---------------------------------------------------------------------------
// Local SQLite Commands (JSON + Zero-JSON Binary Blobs)
// ---------------------------------------------------------------------------

#[tauri::command]
fn local_call(state: State<'_, AppState>, method: String, args: Option<Vec<Value>>) -> AppResult<Value> {
    if method.len() > 40 {
        return Err(AppError::user("That action is not available right now."));
    }
    let list = args.unwrap_or_default();
    if list.len() > 8 {
        return Err(AppError::user("That action is not available right now."));
    }
    state.db.call(&method, &list)
}

#[tauri::command]
fn local_get_avatar(state: State<'_, AppState>) -> AppResult<Response> {
    Ok(Response::new(state.db.get_avatar_bytes()?.unwrap_or_default()))
}

#[tauri::command]
fn local_set_avatar(state: State<'_, AppState>, request: Request<'_>) -> AppResult<Value> {
    let bytes = match request.body() {
        InvokeBody::Raw(b) => b.as_slice(),
        _ => &[],
    };
    state.db.set_avatar_bytes(bytes)
}

#[tauri::command]
fn local_get_banner(state: State<'_, AppState>) -> AppResult<Response> {
    Ok(Response::new(state.db.get_banner_bytes()?.unwrap_or_default()))
}

#[tauri::command]
fn local_set_banner(state: State<'_, AppState>, request: Request<'_>) -> AppResult<Value> {
    let bytes = match request.body() {
        InvokeBody::Raw(b) => b.as_slice(),
        _ => &[],
    };
    state.db.set_banner_bytes(bytes)
}

#[tauri::command]
fn local_get_library_file(state: State<'_, AppState>, id: String) -> AppResult<Response> {
    Ok(Response::new(state.db.get_library_file_bytes(&id)?.unwrap_or_default()))
}

#[tauri::command]
fn local_insert_library_file(state: State<'_, AppState>, request: Request<'_>) -> AppResult<Value> {
    let bytes = match request.body() {
        InvokeBody::Raw(b) => b.as_slice(),
        _ => &[],
    };
    let meta_b64 = request
        .headers()
        .get("x-danna-meta")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| AppError::user("That file could not be saved."))?;
    let meta_bytes = B64
        .decode(meta_b64)
        .map_err(|_| AppError::user("That file could not be saved."))?;
    let meta: Value = serde_json::from_slice(&meta_bytes)?;
    state.db.insert_library_file_bytes(&meta, bytes)
}

#[tauri::command]
fn local_update_library_file(state: State<'_, AppState>, request: Request<'_>) -> AppResult<Value> {
    let bytes = match request.body() {
        InvokeBody::Raw(b) => b.as_slice(),
        _ => &[],
    };
    let meta_b64 = request
        .headers()
        .get("x-danna-meta")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| AppError::user("That file could not be saved."))?;
    let meta_bytes = B64
        .decode(meta_b64)
        .map_err(|_| AppError::user("That file could not be saved."))?;
    let meta: Value = serde_json::from_slice(&meta_bytes)?;
    let id = meta["id"].as_str().unwrap_or_default();
    let text = meta["extracted_text"].as_str().unwrap_or_default();
    state.db.update_library_file_bytes(id, text, bytes)
}

// ---------------------------------------------------------------------------
// Settings, Session, Window, Updates, External Links & Auth
// ---------------------------------------------------------------------------

#[tauri::command]
fn settings_get() -> AppSettings {
    settings::get()
}

#[tauri::command]
fn settings_set(app: AppHandle, patch: Value) -> AppSettings {
    let had_lang = patch.as_object().is_some_and(|m| m.contains_key("language"));
    let next = settings::set(&patch);
    if had_lang {
        tray::refresh_tray_menu(&app);
    }
    next
}

#[tauri::command]
fn session_get(key: String) -> AppResult<Option<String>> {
    session::get(&key)
}

#[tauri::command]
fn session_set(key: String, value: String) -> AppResult<bool> {
    session::set(&key, &value)
}

#[tauri::command]
fn session_remove(key: String) -> AppResult<()> {
    session::remove(&key)
}

#[tauri::command]
fn window_minimize(app: AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.minimize();
    }
}

#[tauri::command]
fn window_toggle_maximize(app: AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        if win.is_maximized().unwrap_or(false) {
            let _ = win.unmaximize();
        } else {
            let _ = win.maximize();
        }
        let max = win.is_maximized().unwrap_or(false);
        let _ = app.emit("window:state", json!({ "maximized": max }));
    }
}

#[tauri::command]
fn window_close(app: AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.close();
    }
}

#[tauri::command]
fn window_show(app: AppHandle) {
    tray::show_main_window(&app);
}

#[tauri::command]
fn window_state(app: AppHandle) -> Value {
    let max = app
        .get_webview_window("main")
        .and_then(|w| w.is_maximized().ok())
        .unwrap_or(false);
    json!({ "maximized": max })
}

#[tauri::command]
fn update_status(state: State<'_, AppState>) -> UpdateStatus {
    state.updates.status()
}

#[tauri::command]
async fn update_check(app: AppHandle, state: State<'_, AppState>) -> AppResult<UpdateStatus> {
    Ok(state.updates.check(&app).await)
}

#[tauri::command]
async fn update_download(app: AppHandle, state: State<'_, AppState>) -> AppResult<UpdateStatus> {
    Ok(state.updates.download(&app).await)
}

#[tauri::command]
fn update_install(app: AppHandle, state: State<'_, AppState>) {
    state.updates.install(&app);
}

#[tauri::command]
fn auth_open_sign_in(app: AppHandle, state: State<'_, AppState>, url: String) -> AppResult<()> {
    if !auth_link::is_google_sign_in_url(&url) {
        return Err(AppError::user("That sign-in link cannot be opened."));
    }
    let now = Utc::now().timestamp_millis();
    state.google_sign_in_started_at.store(now, Ordering::SeqCst);
    auth_link::write_sign_in_start(&auth_link::sign_in_file(), now);
    app.opener()
        .open_url(&url, None::<&str>)
        .map_err(|_| AppError::user("That sign-in link cannot be opened."))?;
    Ok(())
}

#[tauri::command]
fn shell_open(app: AppHandle, url: String) -> AppResult<()> {
    static RE: OnceLock<Regex> = OnceLock::new();
    if !RE
        .get_or_init(|| Regex::new(r"(?i)^https://\S+$").unwrap())
        .is_match(&url)
    {
        return Err(AppError::user("That link cannot be opened."));
    }
    app.opener()
        .open_url(&url, None::<&str>)
        .map_err(|_| AppError::user("That link cannot be opened."))?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Entrypoint
// ---------------------------------------------------------------------------

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            tray::show_main_window(app);
            let state = app.state::<AppState>();
            take_sign_in_callback(app, &state, &argv);
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let handle = app.handle().clone();
            let _ = paths::ensure_user_data_dir();
            let kokoro_dir = resolve_kokoro_dir(&handle);
            let updates = Arc::new(UpdateManager::new());

            app.manage(AppState {
                db: LocalDb::default_instance(),
                speech: SpeechService::new(kokoro_dir),
                live: LiveManager::new(),
                updates: updates.clone(),
                reply_streams: Mutex::new(HashMap::new()),
                google_sign_in_started_at: AtomicI64::new(0),
                tray_hint_shown: AtomicBool::new(false),
            });

            let _ = tray::setup_tray(&handle);

            // Register deep-link listener for danna://auth-callback.
            let dl_handle = handle.clone();
            app.deep_link().on_open_url(move |event| {
                let urls: Vec<String> = event.urls().into_iter().map(|u| u.to_string()).collect();
                tray::show_main_window(&dl_handle);
                let state = dl_handle.state::<AppState>();
                take_sign_in_callback(&dl_handle, &state, &urls);
            });

            // Handle launch args if Danna was started via a danna://auth-callback link.
            let startup_args: Vec<String> = std::env::args().collect();
            let start_handle = handle.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                let state = start_handle.state::<AppState>();
                take_sign_in_callback(&start_handle, &state, &startup_args);
            });

            // Emit window maximize state changes & intercept close-to-tray.
            if let Some(win) = app.get_webview_window("main") {
                let win_clone = win.clone();
                let ev_handle = handle.clone();
                let last_max = Arc::new(AtomicBool::new(win.is_maximized().unwrap_or(false)));
                win.on_window_event(move |event| match event {
                    WindowEvent::Resized(_) => {
                        let now_max = win_clone.is_maximized().unwrap_or(false);
                        if last_max.swap(now_max, Ordering::SeqCst) != now_max {
                            let _ = ev_handle.emit("window:state", json!({ "maximized": now_max }));
                        }
                    }
                    WindowEvent::CloseRequested { api, .. } => {
                        if !tray::QUITTING.load(Ordering::SeqCst) && settings::get().close_to_tray {
                            api.prevent_close();
                            let _ = win_clone.hide();
                        }
                    }
                    _ => {}
                });
            }

            updates.start_background(handle);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            app_bootstrap_mode,
            keys_state,
            keys_add,
            keys_remove,
            keys_export,
            keys_import,
            keys_mark_account,
            keys_forget_account,
            keys_release_account,
            ai_models,
            ai_select,
            ai_complete,
            ai_stream,
            ai_stop,
            ai_transcribe,
            speech_start,
            speech_stop,
            speech_voices,
            live_start,
            live_stop,
            live_text,
            live_audio,
            live_activity,
            local_call,
            local_get_avatar,
            local_set_avatar,
            local_get_banner,
            local_set_banner,
            local_get_library_file,
            local_insert_library_file,
            local_update_library_file,
            settings_get,
            settings_set,
            session_get,
            session_set,
            session_remove,
            window_minimize,
            window_toggle_maximize,
            window_close,
            window_show,
            window_state,
            update_status,
            update_check,
            update_download,
            update_install,
            auth_open_sign_in,
            shell_open,
        ]);

    builder
        .run(tauri::generate_context!())
        .expect("error while running Danna");
}
