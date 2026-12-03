// Mirrors electron/ai.cjs: OpenAI, Anthropic, Google Gemini, OpenRouter and DeepSeek adapters
// (model listing, completions, SSE streaming with cancellation, speaking transcription, cloud TTS).
use crate::error::{AppError, AppResult, USER_MARK};
use crate::speech;
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use futures_util::StreamExt;
use regex::Regex;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue, ACCEPT, AUTHORIZATION, CONTENT_TYPE};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::OnceLock;
use std::time::Duration;
use tokio_util::sync::CancellationToken;

const TIMEOUT_SECS: u64 = 60;
const COMPLETION_TIMEOUT_SECS: u64 = 180;
const STREAM_IDLE_SECS: u64 = 60;
const MAX_CONVERSATION_CHARS: usize = 40_000;
const MAX_IMAGES: usize = 10;
const MAX_IMAGE_CHARS: usize = 7_000_000;
const IMAGE_TYPES: &[&str] = &["image/png", "image/jpeg", "image/webp", "image/gif"];

#[derive(Debug, Clone, Copy)]
pub struct ProviderMeta {
    pub id: &'static str,
    pub label: &'static str,
    pub hint: &'static str,
}

pub const PROVIDERS: &[ProviderMeta] = &[
    ProviderMeta { id: "openai", label: "OpenAI", hint: "sk-…" },
    ProviderMeta { id: "anthropic", label: "Anthropic", hint: "sk-ant-…" },
    ProviderMeta { id: "gemini", label: "Google Gemini", hint: "AIza…" },
    ProviderMeta { id: "openrouter", label: "OpenRouter", hint: "sk-or-v1-…" },
    ProviderMeta { id: "deepseek", label: "DeepSeek", hint: "sk-…" },
];

pub fn provider_meta(id: &str) -> Option<ProviderMeta> {
    PROVIDERS.iter().copied().find(|p| p.id == id)
}

pub fn assert_provider(id: &str) -> AppResult<ProviderMeta> {
    provider_meta(id).ok_or_else(|| AppError::user("That AI provider is not supported."))
}

pub fn detect_candidates(raw_key: &str) -> Vec<&'static str> {
    let key = raw_key.trim();
    if key.starts_with("sk-ant-") {
        return vec!["anthropic"];
    }
    if key.starts_with("sk-or-") {
        return vec!["openrouter"];
    }
    static GEMINI_RE: OnceLock<Regex> = OnceLock::new();
    let gem = GEMINI_RE.get_or_init(|| Regex::new(r"^(AIza[\w-]{30,}|AQ\.[\w-]{30,})$").unwrap());
    if gem.is_match(key) {
        return vec!["gemini"];
    }
    if key.starts_with("sk-proj-") || key.starts_with("sk-svcacct-") || key.starts_with("sk-admin-") {
        return vec!["openai"];
    }
    if key.starts_with("sk-") {
        return vec!["openai", "deepseek"];
    }
    vec![]
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelInfo {
    pub id: String,
    pub label: String,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    pub latest: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ImageInput {
    pub mime: String,
    pub data: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct MessageInput {
    pub role: String,
    pub content: String,
    #[serde(default)]
    pub images: Vec<ImageInput>,
}

#[derive(Debug, Clone, Serialize)]
pub struct StreamOutcome {
    pub text: String,
    pub cut: bool,
    pub aborted: bool,
}

#[derive(Debug)]
struct ProviderHttpError {
    status: Option<u16>,
    message: String,
}

impl ProviderHttpError {
    fn network(reason: &str) -> Self {
        Self {
            status: None,
            message: format!("Network error: {reason}."),
        }
    }
}

fn quote_detail(message: &str) -> String {
    static RE_SK: OnceLock<Regex> = OnceLock::new();
    static RE_AIZA: OnceLock<Regex> = OnceLock::new();
    static RE_AQ: OnceLock<Regex> = OnceLock::new();
    let s1 = RE_SK
        .get_or_init(|| Regex::new(r"sk-[\w-]{8,}").unwrap())
        .replace_all(message, "sk-…");
    let s2 = RE_AIZA
        .get_or_init(|| Regex::new(r"AIza[\w-]{20,}").unwrap())
        .replace_all(&s1, "AIza…");
    let s3 = RE_AQ
        .get_or_init(|| Regex::new(r"AQ\.[\w-]{20,}").unwrap())
        .replace_all(&s2, "AQ.…");
    let clean: String = s3
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(180)
        .collect();
    if clean.is_empty() {
        String::new()
    } else {
        format!(": {clean}")
    }
}

fn map_provider_error(provider: &str, err: ProviderHttpError) -> AppError {
    let label = provider_meta(provider).map(|p| p.label).unwrap_or(provider);
    if err.message.contains(USER_MARK) {
        return AppError::user(err.message);
    }
    let status = err.status;
    let msg_lower = err.message.to_ascii_lowercase();
    if status == Some(401)
        || status == Some(403)
        || (status == Some(400) && (msg_lower.contains("api key") || msg_lower.contains("api_key") || msg_lower.contains("key not valid")))
    {
        return AppError::user(format!(
            "{label} did not accept this key. Check that it is still active."
        ));
    }
    if status == Some(402) {
        return AppError::user(format!(
            "{label} says this account has no credit left. Add credit on {label}, then try again."
        ));
    }
    if status == Some(404)
        || (msg_lower.contains("model")
            && (msg_lower.contains("not exist")
                || msg_lower.contains("not found")
                || msg_lower.contains("unavailable")
                || msg_lower.contains("no longer")))
    {
        return AppError::user(format!(
            "{label} no longer offers the selected model. Choose another model in Settings."
        ));
    }
    if status == Some(400) || status == Some(422) {
        return AppError::user(format!(
            "{label} could not use this request{}. Try a shorter message or another model.",
            quote_detail(&err.message)
        ));
    }
    if status == Some(429) {
        return AppError::user(format!(
            "{label} is busy right now. Please try again in a moment."
        ));
    }
    if err.message.contains("Network error") {
        return AppError::user(format!(
            "We could not reach {label}. Check your internet connection."
        ));
    }
    AppError::user(format!("{label} could not finish that. Please try again."))
}

fn http_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .user_agent("Danna/3")
            .build()
            .expect("reqwest client")
    })
}

async fn read_error_response(res: reqwest::Response) -> ProviderHttpError {
    let status = res.status().as_u16();
    let text = res.text().await.unwrap_or_default();
    let parsed: Value = serde_json::from_str(&text).unwrap_or_else(|_| json!({ "message": &text[..text.len().min(300)] }));
    let detail = parsed
        .pointer("/error/message")
        .and_then(|v| v.as_str())
        .or_else(|| parsed.get("error").and_then(|v| v.as_str()))
        .or_else(|| parsed.get("message").and_then(|v| v.as_str()))
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("HTTP {status}"));
    ProviderHttpError {
        status: Some(status),
        message: detail,
    }
}

async fn request_json(
    method: reqwest::Method,
    url: &str,
    headers: HeaderMap,
    body: Option<Value>,
    timeout_secs: u64,
) -> Result<Value, ProviderHttpError> {
    let mut req = http_client()
        .request(method, url)
        .header(ACCEPT, "application/json")
        .headers(headers)
        .timeout(Duration::from_secs(timeout_secs));
    if let Some(b) = body {
        req = req.json(&b);
    }
    let res = req.send().await.map_err(|e| {
        if e.is_timeout() {
            ProviderHttpError::network("the request timed out")
        } else {
            ProviderHttpError::network("could not reach the server")
        }
    })?;
    if !res.status().is_success() {
        return Err(read_error_response(res).await);
    }
    let text = res.text().await.unwrap_or_default();
    if text.is_empty() {
        return Ok(json!({}));
    }
    Ok(serde_json::from_str(&text).unwrap_or_else(|_| json!({ "message": &text[..text.len().min(300)] })))
}

fn non_chat_model(id: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)(embed|whisper|tts|dall-e|image|audio|realtime|transcri|moderation|search|davinci|babbage|computer-use|instruct|codex|sora|guard)").unwrap()
    })
    .is_match(id)
}

fn gemini_rank(id: &str) -> f64 {
    static VER: OnceLock<Regex> = OnceLock::new();
    let version = VER
        .get_or_init(|| Regex::new(r"gemini-(\d+(?:\.\d+)?)").unwrap())
        .captures(id)
        .and_then(|c| c.get(1))
        .and_then(|m| m.as_str().parse::<f64>().ok())
        .unwrap_or(0.0);
    let lower = id.to_ascii_lowercase();
    let stable = if lower.contains("preview") || lower.contains("exp") { 0.0 } else { 1.0 };
    let tier = if lower.contains("flash-lite") {
        1.0
    } else if lower.contains("flash") {
        2.0
    } else if lower.contains("pro") {
        3.0
    } else {
        0.0
    };
    version * 1000.0 + stable * 100.0 + tier * 10.0
}

pub fn deepseek_rank(id: &str) -> i64 {
    let lower = id.to_ascii_lowercase();
    let (major, minor) = match lower.as_str() {
        "deepseek-flash" => (4, 1),
        "deepseek-v4-pro" | "deepseek-v4-flash" => (4, 0),
        "deepseek-chat" | "deepseek-reasoner" => (3, 2),
        _ => {
            static RE: OnceLock<Regex> = OnceLock::new();
            if let Some(cap) = RE.get_or_init(|| Regex::new(r"(?i)v(\d+)(?:\.(\d+))?").unwrap()).captures(id) {
                let maj = cap.get(1).and_then(|m| m.as_str().parse().ok()).unwrap_or(0);
                let min = cap.get(2).and_then(|m| m.as_str().parse().ok()).unwrap_or(0);
                (maj, min)
            } else {
                (0, 0)
            }
        }
    };
    let tier = if lower.contains("pro") {
        3
    } else if lower.contains("flash") {
        2
    } else {
        1
    };
    (major * 1000 + minor * 100) * 10 + tier
}

fn deepseek_label(id: &str) -> String {
    let stripped = id.strip_prefix("deepseek-").or_else(|| id.strip_prefix("DeepSeek-")).unwrap_or(id);
    let words: Vec<String> = stripped
        .split('-')
        .filter(|w| !w.is_empty())
        .map(|w| {
            if w.len() >= 2 && (w.starts_with('v') || w.starts_with('V')) && w.as_bytes()[1].is_ascii_digit() {
                w.to_ascii_uppercase()
            } else {
                let mut chars = w.chars();
                match chars.next() {
                    Some(c) => format!("{}{}", c.to_uppercase(), chars.as_str()),
                    None => String::new(),
                }
            }
        })
        .collect();
    format!("DeepSeek {}", words.join(" "))
}

pub async fn list_models(provider: &str, key: &str) -> AppResult<Vec<ModelInfo>> {
    assert_provider(provider)?;
    let res: Result<Vec<ModelInfo>, ProviderHttpError> = match provider {
        "openai" => list_openai(key).await,
        "anthropic" => list_anthropic(key).await,
        "gemini" => list_gemini(key).await,
        "openrouter" => list_openrouter(key).await,
        "deepseek" => list_deepseek(key).await,
        _ => return Err(AppError::internal("Unknown AI provider.")),
    };
    let mut models = res.map_err(|e| map_provider_error(provider, e))?;
    models.truncate(40);
    for (i, m) in models.iter_mut().enumerate() {
        m.latest = i == 0;
    }
    Ok(models)
}

async fn list_openai(key: &str) -> Result<Vec<ModelInfo>, ProviderHttpError> {
    let mut h = HeaderMap::new();
    h.insert(AUTHORIZATION, HeaderValue::from_str(&format!("Bearer {key}")).unwrap());
    let data = request_json(reqwest::Method::GET, "https://api.openai.com/v1/models", h, None, TIMEOUT_SECS).await?;
    static CHAT_RE: OnceLock<Regex> = OnceLock::new();
    let re = CHAT_RE.get_or_init(|| Regex::new(r"^(gpt-|o\d|chatgpt-)").unwrap());
    let mut out: Vec<ModelInfo> = data["data"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|m| {
            let id = m["id"].as_str()?.to_string();
            if !re.is_match(&id) || non_chat_model(&id) {
                return None;
            }
            let created = m["created"].as_i64().unwrap_or(0) * 1000;
            Some(ModelInfo { label: id.clone(), id, created_at: created, latest: false })
        })
        .collect();
    out.sort_by(|a, b| b.created_at.cmp(&a.created_at).then_with(|| a.label.cmp(&b.label)));
    Ok(out)
}

async fn list_anthropic(key: &str) -> Result<Vec<ModelInfo>, ProviderHttpError> {
    let mut h = HeaderMap::new();
    h.insert(HeaderName::from_static("x-api-key"), HeaderValue::from_str(key).unwrap());
    h.insert(HeaderName::from_static("anthropic-version"), HeaderValue::from_static("2023-06-01"));
    let data = request_json(reqwest::Method::GET, "https://api.anthropic.com/v1/models?limit=100", h, None, TIMEOUT_SECS).await?;
    let mut out: Vec<ModelInfo> = data["data"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|m| {
            let id = m["id"].as_str()?.to_string();
            if !id.starts_with("claude-") {
                return None;
            }
            let label = m["display_name"].as_str().unwrap_or(&id).to_string();
            let created = m["created_at"]
                .as_str()
                .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
                .map(|dt| dt.timestamp_millis())
                .unwrap_or(0);
            Some(ModelInfo { id, label, created_at: created, latest: false })
        })
        .collect();
    out.sort_by(|a, b| b.created_at.cmp(&a.created_at).then_with(|| a.label.cmp(&b.label)));
    Ok(out)
}

async fn list_gemini(key: &str) -> Result<Vec<ModelInfo>, ProviderHttpError> {
    let mut h = HeaderMap::new();
    h.insert(HeaderName::from_static("x-goog-api-key"), HeaderValue::from_str(key).unwrap());
    let data = request_json(
        reqwest::Method::GET,
        "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
        h,
        None,
        TIMEOUT_SECS,
    )
    .await?;
    static SKIP_RE: OnceLock<Regex> = OnceLock::new();
    let skip = SKIP_RE.get_or_init(|| Regex::new(r"(?i)(embedding|aqa|image|tts|live|audio|robotics|computer-use)").unwrap());
    let mut out: Vec<ModelInfo> = data["models"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|m| {
            let methods = m["supportedGenerationMethods"].as_array()?;
            if !methods.iter().any(|v| v.as_str() == Some("generateContent")) {
                return None;
            }
            let raw_name = m["name"].as_str()?;
            let id = raw_name.strip_prefix("models/").unwrap_or(raw_name).to_string();
            if !id.starts_with("gemini-") || skip.is_match(&id) {
                return None;
            }
            let label = m["displayName"].as_str().unwrap_or(raw_name).to_string();
            Some(ModelInfo { id, label, created_at: 0, latest: false })
        })
        .collect();
    out.sort_by(|a, b| gemini_rank(&b.id).partial_cmp(&gemini_rank(&a.id)).unwrap_or(std::cmp::Ordering::Equal));
    Ok(out)
}

async fn list_openrouter(key: &str) -> Result<Vec<ModelInfo>, ProviderHttpError> {
    let mut h = HeaderMap::new();
    h.insert(AUTHORIZATION, HeaderValue::from_str(&format!("Bearer {key}")).unwrap());
    let data = request_json(reqwest::Method::GET, "https://openrouter.ai/api/v1/models", h, None, TIMEOUT_SECS).await?;
    let mut out: Vec<ModelInfo> = data["data"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|m| {
            if let Some(outputs) = m.pointer("/architecture/output_modalities").and_then(|v| v.as_array()) {
                if !outputs.iter().any(|v| v.as_str() == Some("text")) {
                    return None;
                }
            }
            let id = m["id"].as_str()?.to_string();
            let label = m["name"].as_str().unwrap_or(&id).to_string();
            let created = m["created"].as_i64().unwrap_or(0) * 1000;
            Some(ModelInfo { id, label, created_at: created, latest: false })
        })
        .collect();
    out.sort_by(|a, b| b.created_at.cmp(&a.created_at).then_with(|| a.label.cmp(&b.label)));
    Ok(out)
}

async fn list_deepseek(key: &str) -> Result<Vec<ModelInfo>, ProviderHttpError> {
    let mut h = HeaderMap::new();
    h.insert(AUTHORIZATION, HeaderValue::from_str(&format!("Bearer {key}")).unwrap());
    let data = request_json(reqwest::Method::GET, "https://api.deepseek.com/models", h, None, TIMEOUT_SECS).await?;
    let mut out: Vec<ModelInfo> = data["data"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|m| {
            let id = m["id"].as_str()?.to_string();
            if !id.to_ascii_lowercase().starts_with("deepseek-") || non_chat_model(&id) {
                return None;
            }
            let label = deepseek_label(&id);
            Some(ModelInfo { id, label, created_at: 0, latest: false })
        })
        .collect();
    out.sort_by(|a, b| deepseek_rank(&b.id).cmp(&deepseek_rank(&a.id)));
    Ok(out)
}

// ---------------------------------------------------------------------------
// Message normalization & provider request builders
// ---------------------------------------------------------------------------

struct CleanMessage {
    role: &'static str,
    content: String,
    images: Vec<ImageInput>,
}

fn normalize_messages(messages: &[MessageInput]) -> AppResult<Vec<CleanMessage>> {
    let mut merged: Vec<CleanMessage> = Vec::new();
    for msg in messages.iter().take(60) {
        let content: String = msg.content.chars().take(24_000).collect();
        let images: Vec<ImageInput> = msg
            .images
            .iter()
            .filter(|img| {
                IMAGE_TYPES.contains(&img.mime.as_str())
                    && !img.data.is_empty()
                    && img.data.len() <= MAX_IMAGE_CHARS
            })
            .take(MAX_IMAGES)
            .cloned()
            .collect();
        if content.trim().is_empty() && images.is_empty() {
            continue;
        }
        let role = if msg.role == "assistant" { "assistant" } else { "user" };
        if let Some(last) = merged.last_mut().filter(|l| l.role == role) {
            if !content.is_empty() {
                if !last.content.is_empty() {
                    last.content.push_str("\n\n");
                }
                last.content.push_str(&content);
            }
            for img in images {
                if last.images.len() < MAX_IMAGES {
                    last.images.push(img);
                }
            }
        } else {
            merged.push(CleanMessage { role, content, images });
        }
    }

    let mut kept: Vec<CleanMessage> = Vec::new();
    let mut total = 0usize;
    for msg in merged.into_iter().rev() {
        total += msg.content.len();
        if total > MAX_CONVERSATION_CHARS && !kept.is_empty() {
            break;
        }
        kept.push(msg);
    }
    kept.reverse();
    while kept.first().is_some_and(|m| m.role != "user") {
        kept.remove(0);
    }
    if kept.is_empty() {
        return Err(AppError::user("Write a message first."));
    }
    Ok(kept)
}

fn picture_text(msg: &CleanMessage) -> &str {
    if msg.content.is_empty() { "Look at the pictures." } else { &msg.content }
}

fn openai_msg(msg: &CleanMessage) -> Value {
    if msg.images.is_empty() {
        return json!({ "role": msg.role, "content": msg.content });
    }
    let mut parts = vec![json!({ "type": "text", "text": picture_text(msg) })];
    for img in &msg.images {
        parts.push(json!({
            "type": "image_url",
            "image_url": { "url": format!("data:{};base64,{}", img.mime, img.data) }
        }));
    }
    json!({ "role": msg.role, "content": parts })
}

fn anthropic_msg(msg: &CleanMessage) -> Value {
    if msg.images.is_empty() {
        return json!({ "role": msg.role, "content": msg.content });
    }
    let mut parts: Vec<Value> = msg
        .images
        .iter()
        .map(|img| json!({ "type": "image", "source": { "type": "base64", "media_type": img.mime, "data": img.data } }))
        .collect();
    parts.push(json!({ "type": "text", "text": picture_text(msg) }));
    json!({ "role": msg.role, "content": parts })
}

fn gemini_parts(msg: &CleanMessage) -> Vec<Value> {
    let mut parts: Vec<Value> = msg
        .images
        .iter()
        .map(|img| json!({ "inline_data": { "mime_type": img.mime, "data": img.data } }))
        .collect();
    parts.push(json!({ "text": picture_text(msg) }));
    parts
}

struct RequestSpec {
    url: String,
    headers: HeaderMap,
    body: Value,
}

fn build_request_spec(
    provider: &str,
    key: &str,
    model: &str,
    system: &str,
    messages: &[CleanMessage],
    json_mode: bool,
    max_tokens: u32,
    stream: bool,
) -> AppResult<RequestSpec> {
    let sys: String = system.chars().take(24_000).collect();
    let max_t = max_tokens.clamp(256, 8192);
    let mut headers = HeaderMap::new();
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));

    match provider {
        "openai" => {
            headers.insert(AUTHORIZATION, HeaderValue::from_str(&format!("Bearer {key}")).unwrap());
            let mut msgs = Vec::new();
            if !sys.is_empty() {
                msgs.push(json!({ "role": "system", "content": sys }));
            }
            msgs.extend(messages.iter().map(openai_msg));
            let mut body = json!({ "model": model, "messages": msgs, "max_completion_tokens": max_t });
            if json_mode {
                body["response_format"] = json!({ "type": "json_object" });
            }
            if stream {
                body["stream"] = json!(true);
            }
            Ok(RequestSpec { url: "https://api.openai.com/v1/chat/completions".into(), headers, body })
        }
        "anthropic" => {
            headers.insert(HeaderName::from_static("x-api-key"), HeaderValue::from_str(key).unwrap());
            headers.insert(HeaderName::from_static("anthropic-version"), HeaderValue::from_static("2023-06-01"));
            let msgs: Vec<Value> = messages.iter().map(anthropic_msg).collect();
            let mut body = json!({ "model": model, "max_tokens": max_t, "messages": msgs });
            if !sys.is_empty() {
                body["system"] = json!(sys);
            }
            if stream {
                body["stream"] = json!(true);
            }
            Ok(RequestSpec { url: "https://api.anthropic.com/v1/messages".into(), headers, body })
        }
        "gemini" => {
            headers.insert(HeaderName::from_static("x-goog-api-key"), HeaderValue::from_str(key).unwrap());
            let id = model.strip_prefix("models/").unwrap_or(model);
            let contents: Vec<Value> = messages
                .iter()
                .map(|m| json!({ "role": if m.role == "assistant" { "model" } else { "user" }, "parts": gemini_parts(m) }))
                .collect();
            let mut gen_cfg = json!({ "maxOutputTokens": max_t, "temperature": 0.7 });
            if json_mode {
                gen_cfg["responseMimeType"] = json!("application/json");
            }
            let mut body = json!({ "contents": contents, "generationConfig": gen_cfg });
            if !sys.is_empty() {
                body["systemInstruction"] = json!({ "parts": [{ "text": sys }] });
            }
            let action = if stream { "streamGenerateContent?alt=sse" } else { "generateContent" };
            Ok(RequestSpec {
                url: format!("https://generativelanguage.googleapis.com/v1beta/models/{id}:{action}"),
                headers,
                body,
            })
        }
        "openrouter" => {
            headers.insert(AUTHORIZATION, HeaderValue::from_str(&format!("Bearer {key}")).unwrap());
            headers.insert(HeaderName::from_static("x-title"), HeaderValue::from_static("Danna"));
            let mut msgs = Vec::new();
            if !sys.is_empty() {
                msgs.push(json!({ "role": "system", "content": sys }));
            }
            msgs.extend(messages.iter().map(openai_msg));
            let mut body = json!({ "model": model, "messages": msgs, "max_tokens": max_t });
            if stream {
                body["stream"] = json!(true);
            }
            Ok(RequestSpec { url: "https://openrouter.ai/api/v1/chat/completions".into(), headers, body })
        }
        "deepseek" => {
            if messages.iter().any(|m| !m.images.is_empty()) {
                return Err(AppError::user(
                    "DeepSeek cannot read pictures yet. Remove the pictures, or choose another provider in Settings.",
                ));
            }
            headers.insert(AUTHORIZATION, HeaderValue::from_str(&format!("Bearer {key}")).unwrap());
            let mut msgs = Vec::new();
            if !sys.is_empty() {
                msgs.push(json!({ "role": "system", "content": sys }));
            }
            for m in messages {
                msgs.push(json!({ "role": m.role, "content": m.content }));
            }
            let mut body = json!({
                "model": model,
                "messages": msgs,
                "max_tokens": max_t,
                "thinking": { "type": "disabled" },
            });
            if json_mode {
                body["response_format"] = json!({ "type": "json_object" });
            }
            if stream {
                body["stream"] = json!(true);
            }
            Ok(RequestSpec { url: "https://api.deepseek.com/chat/completions".into(), headers, body })
        }
        _ => Err(AppError::user("That AI provider is not supported.")),
    }
}

fn read_completion(provider: &str, data: &Value) -> (String, bool) {
    match provider {
        "anthropic" => {
            let text: String = data["content"]
                .as_array()
                .map(|arr| {
                    arr.iter()
                        .filter(|b| b["type"].as_str() == Some("text"))
                        .filter_map(|b| b["text"].as_str())
                        .collect()
                })
                .unwrap_or_default();
            let cut = data["stop_reason"].as_str() == Some("max_tokens");
            (text, cut)
        }
        "gemini" => {
            let cand = data["candidates"].get(0).unwrap_or(&Value::Null);
            let text: String = cand
                .pointer("/content/parts")
                .and_then(|v| v.as_array())
                .map(|arr| arr.iter().filter_map(|p| p["text"].as_str()).collect())
                .unwrap_or_default();
            let cut = cand["finishReason"].as_str() == Some("MAX_TOKENS");
            (text, cut)
        }
        _ => {
            let choice = data["choices"].get(0).unwrap_or(&Value::Null);
            let text = choice
                .pointer("/message/content")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let cut = choice["finish_reason"].as_str() == Some("length");
            (text, cut)
        }
    }
}

fn read_stream_piece(provider: &str, data: &Value) -> Result<(String, bool), ProviderHttpError> {
    match provider {
        "anthropic" => {
            if data["type"].as_str() == Some("error") {
                return Err(ProviderHttpError {
                    status: None,
                    message: data.pointer("/error/message").and_then(|v| v.as_str()).unwrap_or("The reply stopped with an error.").to_string(),
                });
            }
            if data["type"].as_str() == Some("content_block_delta")
                && data.pointer("/delta/type").and_then(|v| v.as_str()) == Some("text_delta")
            {
                let t = data.pointer("/delta/text").and_then(|v| v.as_str()).unwrap_or("").to_string();
                return Ok((t, false));
            }
            if data["type"].as_str() == Some("message_delta") {
                let cut = data.pointer("/delta/stop_reason").and_then(|v| v.as_str()) == Some("max_tokens");
                return Ok((String::new(), cut));
            }
            Ok((String::new(), false))
        }
        "gemini" => {
            if data.get("error").is_some() {
                return Err(ProviderHttpError {
                    status: None,
                    message: data.pointer("/error/message").and_then(|v| v.as_str()).unwrap_or("The reply stopped with an error.").to_string(),
                });
            }
            let cand = data["candidates"].get(0).unwrap_or(&Value::Null);
            let text: String = cand
                .pointer("/content/parts")
                .and_then(|v| v.as_array())
                .map(|arr| arr.iter().filter_map(|p| p["text"].as_str()).collect())
                .unwrap_or_default();
            let cut = cand["finishReason"].as_str() == Some("MAX_TOKENS");
            Ok((text, cut))
        }
        _ => {
            if data.get("error").is_some() {
                return Err(ProviderHttpError {
                    status: None,
                    message: data.pointer("/error/message").and_then(|v| v.as_str()).unwrap_or("The reply stopped with an error.").to_string(),
                });
            }
            let choice = data["choices"].get(0).unwrap_or(&Value::Null);
            let text = choice
                .pointer("/delta/content")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let cut = choice["finish_reason"].as_str() == Some("length");
            Ok((text, cut))
        }
    }
}

fn empty_reply_error(cut: bool) -> AppError {
    if cut {
        AppError::user("The reply ran out of room before it was written. Try a shorter question.")
    } else {
        AppError::user("The assistant did not reply this time. Please try again.")
    }
}

pub async fn complete(
    provider: &str,
    key: &str,
    model: &str,
    system: &str,
    messages: &[MessageInput],
    json_mode: bool,
    max_tokens: u32,
) -> AppResult<String> {
    let clean = normalize_messages(messages)?;
    let spec = build_request_spec(provider, key, model, system, &clean, json_mode, max_tokens, false)?;
    let data = request_json(
        reqwest::Method::POST,
        &spec.url,
        spec.headers,
        Some(spec.body),
        COMPLETION_TIMEOUT_SECS,
    )
    .await
    .map_err(|e| map_provider_error(provider, e))?;
    let (text, cut) = read_completion(provider, &data);
    if text.trim().is_empty() {
        return Err(empty_reply_error(cut));
    }
    Ok(text)
}

pub async fn stream_complete<F>(
    provider: &str,
    key: &str,
    model: &str,
    system: &str,
    messages: &[MessageInput],
    json_mode: bool,
    max_tokens: u32,
    cancel: CancellationToken,
    mut on_delta: F,
) -> AppResult<StreamOutcome>
where
    F: FnMut(&str),
{
    let clean = normalize_messages(messages)?;
    let spec = build_request_spec(provider, key, model, system, &clean, json_mode, max_tokens, true)?;

    let mut req_headers = spec.headers;
    req_headers.insert(ACCEPT, HeaderValue::from_static("text/event-stream"));

    let send_fut = http_client()
        .post(&spec.url)
        .headers(req_headers)
        .json(&spec.body)
        .send();

    let response = tokio::select! {
        _ = cancel.cancelled() => return Ok(StreamOutcome { text: String::new(), cut: false, aborted: true }),
        res = tokio::time::timeout(Duration::from_secs(COMPLETION_TIMEOUT_SECS), send_fut) => {
            match res {
                Err(_) => return Err(AppError::user("The reply took too long to start. Please try again.")),
                Ok(Err(_)) => return Err(map_provider_error(provider, ProviderHttpError::network("could not reach the server"))),
                Ok(Ok(r)) => r,
            }
        }
    };

    if !response.status().is_success() {
        let err = read_error_response(response).await;
        return Err(map_provider_error(provider, err));
    }

    let mut stream = response.bytes_stream();
    let mut pending = String::new();
    let mut fields: Vec<String> = Vec::new();
    let mut full_text = String::new();
    let mut cut = false;
    let mut stalled = false;

    loop {
        let next_chunk = tokio::select! {
            _ = cancel.cancelled() => {
                return Ok(StreamOutcome { text: full_text, cut, aborted: true });
            }
            item = tokio::time::timeout(Duration::from_secs(STREAM_IDLE_SECS), stream.next()) => {
                match item {
                    Err(_) => {
                        stalled = true;
                        break;
                    }
                    Ok(None) => break,
                    Ok(Some(Err(_))) => {
                        if cancel.is_cancelled() {
                            return Ok(StreamOutcome { text: full_text, cut, aborted: true });
                        }
                        break;
                    }
                    Ok(Some(Ok(bytes))) => bytes,
                }
            }
        };

        pending.push_str(&String::from_utf8_lossy(&next_chunk));
        let mut done_stream = false;
        while let Some(pos) = pending.find('\n') {
            let line = pending[..pos].trim_end_matches('\r').to_string();
            pending.drain(..=pos);
            if line.is_empty() {
                if !fields.is_empty() {
                    let payload = fields.join("\n");
                    fields.clear();
                    if payload == "[DONE]" {
                        done_stream = true;
                        break;
                    }
                    if let Ok(event) = serde_json::from_str::<Value>(&payload) {
                        let (delta, is_cut) = read_stream_piece(provider, &event)
                            .map_err(|e| map_provider_error(provider, e))?;
                        if !delta.is_empty() {
                            full_text.push_str(&delta);
                            on_delta(&delta);
                        }
                        if is_cut {
                            cut = true;
                        }
                    }
                }
            } else if let Some(rest) = line.strip_prefix("data:") {
                fields.push(rest.strip_prefix(' ').unwrap_or(rest).to_string());
            }
        }
        if done_stream {
            break;
        }
    }

    if !fields.is_empty() {
        let payload = fields.join("\n");
        if payload != "[DONE]" {
            if let Ok(event) = serde_json::from_str::<Value>(&payload) {
                if let Ok((delta, is_cut)) = read_stream_piece(provider, &event) {
                    if !delta.is_empty() {
                        full_text.push_str(&delta);
                        on_delta(&delta);
                    }
                    if is_cut {
                        cut = true;
                    }
                }
            }
        }
    }

    if full_text.trim().is_empty() {
        if stalled {
            return Err(AppError::user("The reply stopped coming. Please try again."));
        }
        return Err(empty_reply_error(cut));
    }

    Ok(StreamOutcome {
        text: full_text,
        cut: cut || stalled,
        aborted: false,
    })
}

// ---------------------------------------------------------------------------
// Transcription & Cloud TTS
// ---------------------------------------------------------------------------

pub async fn transcribe_openai(key: &str, audio: &[u8], mime: &str) -> AppResult<String> {
    let base_mime = mime.split(';').next().unwrap_or("audio/webm");
    let ext = if base_mime.contains("ogg") {
        "ogg"
    } else if base_mime.contains("mp4") {
        "mp4"
    } else if base_mime.contains("wav") {
        "wav"
    } else {
        "webm"
    };

    let mut last_err: Option<ProviderHttpError> = None;
    for model in ["gpt-4o-transcribe", "whisper-1"] {
        let part = reqwest::multipart::Part::bytes(audio.to_vec())
            .file_name(format!("answer.{ext}"))
            .mime_str(base_mime)
            .unwrap_or_else(|_| reqwest::multipart::Part::bytes(audio.to_vec()).file_name(format!("answer.{ext}")));
        let form = reqwest::multipart::Form::new()
            .text("model", model)
            .text("response_format", "json")
            .part("file", part);
        let res = http_client()
            .post("https://api.openai.com/v1/audio/transcriptions")
            .header(AUTHORIZATION, format!("Bearer {key}"))
            .multipart(form)
            .timeout(Duration::from_secs(COMPLETION_TIMEOUT_SECS))
            .send()
            .await;
        match res {
            Ok(r) if r.status().is_success() => {
                let data: Value = r.json().await.unwrap_or_else(|_| json!({}));
                return Ok(data["text"].as_str().unwrap_or("").trim().to_string());
            }
            Ok(r) => {
                let err = read_error_response(r).await;
                let retryable = matches!(err.status, Some(400) | Some(404));
                last_err = Some(err);
                if !retryable {
                    break;
                }
            }
            Err(e) => {
                last_err = Some(ProviderHttpError::network(if e.is_timeout() {
                    "the request timed out"
                } else {
                    "could not reach the server"
                }));
                break;
            }
        }
    }
    Err(map_provider_error(
        "openai",
        last_err.unwrap_or_else(|| ProviderHttpError { status: None, message: "Transcription failed.".into() }),
    ))
}

const GEMINI_TRANSCRIBE_PROMPT: &str = "Write down exactly the words spoken in this recording, in the language they are spoken in. Write only the words: no labels, no quotation marks and no notes. If there are no words, write nothing.";

pub async fn transcribe_gemini(key: &str, audio: &[u8], mime: &str) -> AppResult<String> {
    let base_mime = mime.split(';').next().unwrap_or("audio/wav");
    let body = json!({
        "contents": [{
            "role": "user",
            "parts": [
                { "text": GEMINI_TRANSCRIBE_PROMPT },
                { "inline_data": { "mime_type": base_mime, "data": B64.encode(audio) } }
            ]
        }],
        "generationConfig": { "temperature": 0, "maxOutputTokens": 2048, "thinkingConfig": { "thinkingBudget": 0 } }
    });
    let mut last_err: Option<ProviderHttpError> = None;
    for model in ["gemini-2.5-flash", "gemini-2.5-flash-lite"] {
        let mut h = HeaderMap::new();
        h.insert(HeaderName::from_static("x-goog-api-key"), HeaderValue::from_str(key).unwrap());
        h.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
        let url = format!("https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent");
        match request_json(reqwest::Method::POST, &url, h, Some(body.clone()), COMPLETION_TIMEOUT_SECS).await {
            Ok(data) => {
                let text: String = data
                    .pointer("/candidates/0/content/parts")
                    .and_then(|v| v.as_array())
                    .map(|arr| arr.iter().filter_map(|p| p["text"].as_str()).collect())
                    .unwrap_or_default();
                return Ok(text.trim().to_string());
            }
            Err(err) => {
                let retryable = err.status == Some(404);
                last_err = Some(err);
                if !retryable {
                    break;
                }
            }
        }
    }
    Err(map_provider_error(
        "gemini",
        last_err.unwrap_or_else(|| ProviderHttpError { status: None, message: "Transcription failed.".into() }),
    ))
}

pub async fn speak(provider: &str, key: &str, text: &str, voice: &str) -> AppResult<(Vec<u8>, &'static str)> {
    let input = speech::speech_text(text);
    if input.is_empty() {
        return Err(AppError::user("There is nothing to read aloud."));
    }
    match provider {
        "openai" => {
            let mut last_err: Option<ProviderHttpError> = None;
            for model in ["gpt-4o-mini-tts", "tts-1"] {
                let res = http_client()
                    .post("https://api.openai.com/v1/audio/speech")
                    .header(AUTHORIZATION, format!("Bearer {key}"))
                    .header(ACCEPT, "audio/*, application/json")
                    .json(&speech::openai_speech_body(&input, voice, model))
                    .timeout(Duration::from_secs(COMPLETION_TIMEOUT_SECS))
                    .send()
                    .await;
                match res {
                    Ok(r) if r.status().is_success() => {
                        let bytes = r.bytes().await.map_err(|_| AppError::user("The voice did not return any sound. Try again."))?;
                        return Ok((bytes.to_vec(), "audio/mpeg"));
                    }
                    Ok(r) => {
                        let err = read_error_response(r).await;
                        let retryable = matches!(err.status, Some(400) | Some(404));
                        last_err = Some(err);
                        if !retryable {
                            break;
                        }
                    }
                    Err(e) => {
                        last_err = Some(ProviderHttpError::network(if e.is_timeout() {
                            "the request timed out"
                        } else {
                            "could not reach the server"
                        }));
                        break;
                    }
                }
            }
            Err(map_provider_error(
                "openai",
                last_err.unwrap_or_else(|| ProviderHttpError { status: None, message: "Speech failed.".into() }),
            ))
        }
        "gemini" => {
            let mut last_err: Option<ProviderHttpError> = None;
            for model in ["gemini-2.5-flash-preview-tts", "gemini-2.5-pro-preview-tts"] {
                let mut h = HeaderMap::new();
                h.insert(HeaderName::from_static("x-goog-api-key"), HeaderValue::from_str(key).unwrap());
                h.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
                let url = format!("https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent");
                match request_json(
                    reqwest::Method::POST,
                    &url,
                    h,
                    Some(speech::gemini_speech_body(&input, voice)),
                    COMPLETION_TIMEOUT_SECS,
                )
                .await
                {
                    Ok(data) => {
                        let part = data
                            .pointer("/candidates/0/content/parts")
                            .and_then(|v| v.as_array())
                            .and_then(|arr| arr.iter().find(|p| p.pointer("/inlineData/data").and_then(|d| d.as_str()).is_some()));
                        let Some(part) = part else {
                            return Err(AppError::user("The voice did not return any sound. Try again."));
                        };
                        let b64 = part.pointer("/inlineData/data").and_then(|v| v.as_str()).unwrap_or("");
                        let mime = part.pointer("/inlineData/mimeType").and_then(|v| v.as_str()).unwrap_or("");
                        let pcm = B64.decode(b64).map_err(|_| AppError::user("The voice returned a damaged sound."))?;
                        let wav = speech::pcm_to_wav(&pcm, speech::sample_rate_of(mime, 24000));
                        return Ok((wav, "audio/wav"));
                    }
                    Err(err) => {
                        let retryable = matches!(err.status, Some(400) | Some(404));
                        last_err = Some(err);
                        if !retryable {
                            break;
                        }
                    }
                }
            }
            Err(map_provider_error(
                "gemini",
                last_err.unwrap_or_else(|| ProviderHttpError { status: None, message: "Speech failed.".into() }),
            ))
        }
        _ => Err(AppError::user("This provider cannot read text aloud.")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_provider_candidates() {
        assert_eq!(detect_candidates("sk-ant-abc123456"), vec!["anthropic"]);
        assert_eq!(detect_candidates("sk-or-v1-abc"), vec!["openrouter"]);
        assert_eq!(detect_candidates("sk-proj-abc"), vec!["openai"]);
        assert_eq!(detect_candidates("sk-abc123"), vec!["openai", "deepseek"]);
        assert_eq!(detect_candidates("AIzaSyA123456789012345678901234567890"), vec!["gemini"]);
        assert_eq!(detect_candidates("AQ.Ab8RN6123456789012345678901234567890"), vec!["gemini"]);
        assert!(detect_candidates("nonsense").is_empty());
    }

    #[test]
    fn ranks_deepseek_and_redacts_keys() {
        assert!(deepseek_rank("deepseek-flash") > deepseek_rank("deepseek-v4-pro"));
        assert!(deepseek_rank("deepseek-v4-pro") > deepseek_rank("deepseek-chat"));
        let q = quote_detail("Invalid key sk-1234567890abcdef failed");
        assert!(!q.contains("1234567890"));
        assert!(q.contains("sk-…"));
    }
}
