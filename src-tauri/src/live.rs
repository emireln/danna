// Mirrors electron/live.cjs: Gemini Live bidirectional WebSocket voice session.
use crate::error::{AppError, AppResult};
use crate::keystore;
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use futures_util::{SinkExt, StreamExt};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::Message;

const URL_BASE: &str = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
pub const LIVE_MODELS: &[&str] = &[
    "gemini-3.8-live",
    "gemini-3.1-flash-live-preview",
    "gemini-2.5-flash-native-audio-latest",
];
const VOICES: &[&str] = &[
    "Kore", "Puck", "Aoede", "Charon", "Fenrir", "Leda", "Orus", "Zephyr", "Callirrhoe", "Autonoe",
    "Enceladus", "Iapetus", "Umbriel", "Algieba", "Despina", "Erinome", "Algenib", "Rasalgethi",
    "Laomedeia", "Achernar", "Alnilam", "Schedar", "Gacrux", "Pulcherrima", "Achird",
    "Zubenelgenubi", "Vindemiatrix", "Sadachbia", "Sadaltager", "Sulafat",
];
const DEFAULT_VOICE: &str = "Kore";
const MAX_INSTRUCTIONS: usize = 12_000;
const MAX_TEXT: usize = 2_000;
const MAX_FRAME_BYTES: usize = 16 * 1024;
const RECONNECT_MS: &[u64] = &[500, 1000, 2000, 4000, 8000];

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveStartOptions {
    pub instructions: String,
    pub voice: Option<String>,
    pub turn_mode: Option<String>,
    pub model: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LiveStartResult {
    pub started: bool,
    pub model: String,
}

enum ClientCmd {
    Json(String),
    Stop(&'static str),
}

struct ActiveSession {
    tx: mpsc::UnboundedSender<ClientCmd>,
    ready: Arc<std::sync::atomic::AtomicBool>,
    turn_mode_manual: bool,
}

pub struct LiveManager {
    inner: Mutex<Option<ActiveSession>>,
}

impl LiveManager {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(None),
        }
    }

    pub fn start(&self, app: AppHandle, options: LiveStartOptions) -> AppResult<LiveStartResult> {
        if options.instructions.len() > MAX_INSTRUCTIONS {
            return Err(AppError::user("The coach could not start. Try again."));
        }
        let key = keystore::get_key("gemini")
            .ok_or_else(|| AppError::user("Add a Gemini key in Settings to talk live."))?;
        let chosen_model = match options.model.as_deref() {
            Some(m) if !m.is_empty() => Some(normalize_model(m)?),
            _ => None,
        };
        let initial_model = chosen_model
            .clone()
            .unwrap_or_else(|| LIVE_MODELS[0].to_string());
        let voice = voice_of(options.voice.as_deref()).to_string();
        let manual = options.turn_mode.as_deref() == Some("manual");

        let (tx, rx) = mpsc::unbounded_channel();
        let ready = Arc::new(std::sync::atomic::AtomicBool::new(false));

        {
            let mut guard = self.inner.lock().unwrap();
            if let Some(prev) = guard.take() {
                let _ = prev.tx.send(ClientCmd::Stop("replaced"));
            }
            *guard = Some(ActiveSession {
                tx,
                ready: ready.clone(),
                turn_mode_manual: manual,
            });
        }

        let model_for_task = initial_model.clone();
        let walk_models = chosen_model.is_none();
        tauri::async_runtime::spawn(run_live_loop(
            app,
            key,
            model_for_task,
            walk_models,
            voice,
            options.instructions,
            manual,
            ready,
            rx,
        ));

        Ok(LiveStartResult {
            started: true,
            model: initial_model,
        })
    }

    pub fn stop(&self) -> bool {
        let mut guard = self.inner.lock().unwrap();
        if let Some(prev) = guard.take() {
            let _ = prev.tx.send(ClientCmd::Stop("ended"));
        }
        true
    }

    pub fn send_text(&self, text: &str) -> AppResult<bool> {
        let guard = self.inner.lock().unwrap();
        let Some(sess) = guard.as_ref() else {
            return Err(AppError::user("The conversation is not ready yet."));
        };
        if !sess.ready.load(std::sync::atomic::Ordering::Relaxed) {
            return Err(AppError::user("The conversation is not ready yet."));
        }
        let clean = text.trim();
        if clean.is_empty() {
            return Ok(false);
        }
        let msg = build_text_turn(clean).to_string();
        sess.tx
            .send(ClientCmd::Json(msg))
            .map_err(|_| AppError::user("The conversation was interrupted. Try again."))?;
        Ok(true)
    }

    pub fn send_audio(&self, pcm: &[u8]) -> bool {
        if pcm.is_empty() || pcm.len() > MAX_FRAME_BYTES {
            return false;
        }
        let guard = self.inner.lock().unwrap();
        let Some(sess) = guard.as_ref() else {
            return false;
        };
        if !sess.ready.load(std::sync::atomic::Ordering::Relaxed) {
            return false;
        }
        let msg = build_audio_message(pcm).to_string();
        sess.tx.send(ClientCmd::Json(msg)).is_ok()
    }

    pub fn send_activity(&self, kind: &str) -> bool {
        if kind != "start" && kind != "end" {
            return false;
        }
        let guard = self.inner.lock().unwrap();
        let Some(sess) = guard.as_ref() else {
            return false;
        };
        if !sess.turn_mode_manual || !sess.ready.load(std::sync::atomic::Ordering::Relaxed) {
            return false;
        }
        let msg = build_activity_message(kind).to_string();
        sess.tx.send(ClientCmd::Json(msg)).is_ok()
    }
}

pub fn normalize_model(model: &str) -> AppResult<String> {
    let name = model.strip_prefix("models/").unwrap_or(model);
    static RE: OnceLock<Regex> = OnceLock::new();
    if !RE
        .get_or_init(|| Regex::new(r"^[a-z0-9][a-z0-9.-]{2,60}$").unwrap())
        .is_match(name)
    {
        return Err(AppError::user("That live model is not available."));
    }
    Ok(name.to_string())
}

fn voice_of(voice: Option<&str>) -> &'static str {
    voice
        .and_then(|v| VOICES.iter().copied().find(|&ok| ok == v))
        .unwrap_or(DEFAULT_VOICE)
}

pub fn duration_ms(value: Option<&str>) -> Option<i64> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let cap = RE
        .get_or_init(|| Regex::new(r"^(\d+(?:\.\d+)?)s$").unwrap())
        .captures(value?)?;
    cap.get(1)?.as_str().parse::<f64>().ok().map(|s| (s * 1000.0).round() as i64)
}

fn build_setup(model: &str, voice: &str, instructions: &str, manual: bool, handle: Option<&str>) -> Value {
    let detection = if manual {
        json!({ "disabled": true })
    } else {
        json!({
            "startOfSpeechSensitivity": "START_SENSITIVITY_HIGH",
            "endOfSpeechSensitivity": "END_SENSITIVITY_LOW",
            "silenceDurationMs": 700
        })
    };
    let clean_inst: String = instructions.chars().take(MAX_INSTRUCTIONS).collect();
    let resumption = match handle {
        Some(h) => json!({ "handle": h }),
        None => json!({}),
    };
    json!({
        "setup": {
            "model": format!("models/{model}"),
            "generationConfig": {
                "responseModalities": ["AUDIO"],
                "speechConfig": { "voiceConfig": { "prebuiltVoiceConfig": { "voiceName": voice } } }
            },
            "systemInstruction": { "parts": [{ "text": clean_inst }] },
            "realtimeInputConfig": {
                "automaticActivityDetection": detection,
                "activityHandling": "START_OF_ACTIVITY_INTERRUPTS"
            },
            "inputAudioTranscription": {},
            "outputAudioTranscription": {},
            "contextWindowCompression": { "slidingWindow": {} },
            "sessionResumption": resumption,
        }
    })
}

fn build_audio_message(pcm: &[u8]) -> Value {
    json!({
        "realtimeInput": {
            "audio": { "data": B64.encode(pcm), "mimeType": "audio/pcm;rate=16000" }
        }
    })
}

fn build_activity_message(kind: &str) -> Value {
    if kind == "start" {
        json!({ "realtimeInput": { "activityStart": {} } })
    } else {
        json!({ "realtimeInput": { "activityEnd": {} } })
    }
}

fn build_text_turn(text: &str) -> Value {
    let clean: String = text.chars().take(MAX_TEXT).collect();
    json!({
        "clientContent": {
            "turns": [{ "role": "user", "parts": [{ "text": clean }] }],
            "turnComplete": true
        }
    })
}

fn is_model_error(err: &Value) -> bool {
    let msg = err["message"].as_str().unwrap_or("").to_ascii_lowercase();
    let status = err["status"].as_str().unwrap_or("");
    (msg.contains("model")
        && (msg.contains("not found")
            || msg.contains("not supported")
            || msg.contains("does not exist")
            || msg.contains("unavailable")
            || msg.contains("not available")
            || msg.contains("unsupported")))
        || status.contains("NOT_FOUND")
}

fn friendly_live_error(err: &Value) -> &'static str {
    let combined = format!(
        "{} {}",
        err["status"].as_str().unwrap_or(""),
        err["message"].as_str().unwrap_or("")
    )
    .to_ascii_lowercase();
    if combined.contains("api key")
        || combined.contains("api_key")
        || combined.contains("permission_denied")
        || combined.contains("unauthenticated")
    {
        return "Google did not accept the Gemini key. Check that it is still active.";
    }
    if combined.contains("resource_exhausted")
        || combined.contains("quota")
        || combined.contains("rate limit")
        || combined.contains("429")
    {
        return "Google is busy right now. Please try again in a moment.";
    }
    if is_model_error(err) {
        return "That live model is not available for this key.";
    }
    "The live conversation stopped. Try again."
}

#[allow(clippy::too_many_arguments)]
async fn run_live_loop(
    app: AppHandle,
    key: String,
    mut model: String,
    walk_models: bool,
    voice: String,
    instructions: String,
    manual: bool,
    ready: Arc<std::sync::atomic::AtomicBool>,
    mut rx: mpsc::UnboundedReceiver<ClientCmd>,
) {
    let mut model_idx: usize = 0;
    let mut handle: Option<String> = None;
    let mut attempts: usize = 0;
    let end_reason: &'static str;

    'outer: loop {
        let url = format!("{URL_BASE}?key={key}");
        let connected = tokio_tungstenite::connect_async(&url).await;
        let Ok((ws, _)) = connected else {
            let _ = app.emit("live:event", json!({ "type": "error", "message": "Could not reach Google. Check your internet connection." }));
            end_reason = "connection failed";
            break;
        };

        let (mut sink, mut stream) = ws.split();
        let setup_msg = build_setup(&model, &voice, &instructions, manual, handle.as_deref()).to_string();
        if sink.send(Message::Text(setup_msg.into())).await.is_err() {
            end_reason = "connection failed";
            break;
        }

        let mut setup_done = false;
        let mut try_next_model = false;

        loop {
            tokio::select! {
                cmd = rx.recv() => {
                    match cmd {
                        Some(ClientCmd::Json(txt)) => {
                            if sink.send(Message::Text(txt.into())).await.is_err() {
                                break;
                            }
                        }
                        Some(ClientCmd::Stop(reason)) => {
                            let _ = sink.close().await;
                            end_reason = reason;
                            break 'outer;
                        }
                        None => {
                            end_reason = "ended";
                            break 'outer;
                        }
                    }
                }
                incoming = stream.next() => {
                    let Some(Ok(frame)) = incoming else {
                        break;
                    };
                    let raw = match frame {
                        Message::Text(t) => t.to_string(),
                        Message::Binary(b) => String::from_utf8_lossy(&b).to_string(),
                        Message::Close(_) => break,
                        _ => continue,
                    };
                    let Ok(msg) = serde_json::from_str::<Value>(&raw) else { continue; };

                    if msg.get("setupComplete").is_some() && !setup_done {
                        setup_done = true;
                        attempts = 0;
                        ready.store(true, std::sync::atomic::Ordering::Relaxed);
                        let _ = app.emit("live:event", json!({ "type": "ready", "model": model }));
                    }
                    if let Some(content) = msg.get("serverContent") {
                        if let Some(parts) = content.pointer("/modelTurn/parts").and_then(|v| v.as_array()) {
                            for p in parts {
                                if let Some(b64) = p.pointer("/inlineData/data").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
                                    let mime = p.pointer("/inlineData/mimeType").and_then(|v| v.as_str()).unwrap_or("");
                                    let _ = app.emit("live:event", json!({
                                        "type": "audio",
                                        "mimeType": mime,
                                        "dataB64": b64,
                                    }));
                                }
                            }
                        }
                        if let Some(t) = content.pointer("/inputTranscription/text").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
                            let _ = app.emit("live:event", json!({ "type": "transcript", "role": "user", "text": t }));
                        }
                        if let Some(t) = content.pointer("/outputTranscription/text").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
                            let _ = app.emit("live:event", json!({ "type": "transcript", "role": "model", "text": t }));
                        }
                        if content.get("interrupted").and_then(|v| v.as_bool()).unwrap_or(false) {
                            let _ = app.emit("live:event", json!({ "type": "interrupted" }));
                        }
                        if content.get("turnComplete").and_then(|v| v.as_bool()).unwrap_or(false) {
                            let _ = app.emit("live:event", json!({ "type": "turn-complete" }));
                        }
                    }
                    if let Some(go_away) = msg.get("goAway") {
                        let ms = duration_ms(go_away.get("timeLeft").and_then(|v| v.as_str()));
                        let _ = app.emit("live:event", json!({ "type": "go-away", "timeLeftMs": ms }));
                    }
                    if let Some(upd) = msg.get("sessionResumptionUpdate") {
                        if upd.get("resumable").and_then(|v| v.as_bool()).unwrap_or(false) {
                            if let Some(h) = upd.get("newHandle").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
                                handle = Some(h.to_string());
                            }
                        }
                    }
                    if let Some(va) = msg.get("voiceActivity").and_then(|v| v.get("type")).and_then(|v| v.as_str()) {
                        if va == "ACTIVITY_START" || va == "ACTIVITY_END" {
                            let _ = app.emit("live:event", json!({ "type": "activity", "speaking": va == "ACTIVITY_START" }));
                        }
                    }
                    if let Some(err) = msg.get("error") {
                        if !setup_done && walk_models && is_model_error(err) && model_idx + 1 < LIVE_MODELS.len() {
                            model_idx += 1;
                            model = LIVE_MODELS[model_idx].to_string();
                            try_next_model = true;
                            break;
                        }
                        let _ = app.emit("live:event", json!({ "type": "error", "message": friendly_live_error(err) }));
                        if !setup_done {
                            end_reason = "error";
                            break 'outer;
                        }
                    }
                }
            }
        }

        ready.store(false, std::sync::atomic::Ordering::Relaxed);
        if try_next_model {
            continue;
        }
        if !setup_done {
            let _ = app.emit("live:event", json!({ "type": "error", "message": "Could not reach Google. Check your internet connection." }));
            end_reason = "connection failed";
            break;
        }
        if handle.is_some() && attempts < RECONNECT_MS.len() {
            let delay = RECONNECT_MS[attempts];
            attempts += 1;
            let _ = app.emit("live:event", json!({ "type": "reconnecting", "attempt": attempts }));
            tokio::time::sleep(Duration::from_millis(delay)).await;
            continue;
        }
        end_reason = "connection lost";
        break;
    }

    ready.store(false, std::sync::atomic::Ordering::Relaxed);
    if end_reason != "replaced" {
        let _ = app.emit("live:event", json!({ "type": "closed", "reason": end_reason }));
    }
}
