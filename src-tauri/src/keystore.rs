// Mirrors electron/keystore.cjs: encrypted storage for AI provider keys in %APPDATA%\danna\danna-ai.json.
use crate::crypto;
use crate::error::{AppError, AppResult};
use crate::paths;
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredKeyEntry {
    pub enc: String,
    pub masked: String,
    #[serde(rename = "addedAt")]
    pub added_at: String,
    #[serde(default)]
    pub source: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Selection {
    pub provider: String,
    pub model: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct KeystoreFile {
    #[serde(default)]
    connections: BTreeMap<String, StoredKeyEntry>,
    #[serde(default)]
    selection: Option<Selection>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ConnectionInfo {
    pub provider: String,
    pub masked: String,
    #[serde(rename = "addedAt")]
    pub added_at: String,
    pub source: String,
}

pub fn file_path() -> PathBuf {
    paths::user_data_dir().join("danna-ai.json")
}

fn read_state_at(path: &Path) -> KeystoreFile {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<KeystoreFile>(&raw).ok())
        .unwrap_or_default()
}

fn write_state_at(path: &Path, state: &KeystoreFile) -> AppResult<()> {
    let json = serde_json::to_string_pretty(state)?;
    paths::write_atomic(path, json.as_bytes())?;
    Ok(())
}

fn mask_key(key: &str) -> String {
    let chars: Vec<char> = key.chars().collect();
    let head: String = chars.iter().take(7).collect();
    let tail: String = if chars.len() > 4 {
        chars[chars.len() - 4..].iter().collect()
    } else {
        chars.iter().collect()
    };
    format!("{head}…{tail}")
}

fn source_of(entry: &StoredKeyEntry) -> String {
    if entry.source.as_deref() == Some("account") {
        "account".to_string()
    } else {
        "device".to_string()
    }
}

pub fn list_connections() -> Vec<ConnectionInfo> {
    list_connections_at(&file_path())
}

pub fn list_connections_at(path: &Path) -> Vec<ConnectionInfo> {
    let state = read_state_at(path);
    state
        .connections
        .into_iter()
        .map(|(provider, entry)| ConnectionInfo {
            provider,
            masked: entry.masked.clone(),
            added_at: entry.added_at.clone(),
            source: source_of(&entry),
        })
        .collect()
}

pub fn has_key(provider: &str) -> bool {
    read_state_at(&file_path()).connections.contains_key(provider)
}

pub fn get_key(provider: &str) -> Option<String> {
    get_key_at(&file_path(), provider)
}

pub fn get_key_at(path: &Path, provider: &str) -> Option<String> {
    let mut state = read_state_at(path);
    let entry = state.connections.get(provider)?;
    let raw = B64.decode(&entry.enc).ok()?;
    let (plain, migrated) = crypto::decrypt_string(&raw).ok()?;
    if migrated {
        if let Ok(re_encrypted) = crypto::encrypt_string(&plain) {
            if let Some(slot) = state.connections.get_mut(provider) {
                slot.enc = B64.encode(re_encrypted);
                let _ = write_state_at(path, &state);
            }
        }
    }
    Some(plain)
}

pub fn save_key(provider: &str, key: &str, source: &str) -> AppResult<()> {
    save_key_at(&file_path(), provider, key, source)
}

pub fn save_key_at(path: &Path, provider: &str, key: &str, source: &str) -> AppResult<()> {
    if !crypto::is_encryption_available() {
        return Err(AppError::user("We could not save your key on this device."));
    }
    let mut state = read_state_at(path);
    let enc = crypto::encrypt_string(key)?;
    state.connections.insert(
        provider.to_string(),
        StoredKeyEntry {
            enc: B64.encode(enc),
            masked: mask_key(key),
            added_at: Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
            source: Some(if source == "account" { "account" } else { "device" }.to_string()),
        },
    );
    write_state_at(path, &state)
}

pub fn set_source(provider: &str, source: &str) -> AppResult<()> {
    let path = file_path();
    let mut state = read_state_at(&path);
    if let Some(entry) = state.connections.get_mut(provider) {
        if source == "account" || source == "device" {
            entry.source = Some(source.to_string());
            write_state_at(&path, &state)?;
        }
    }
    Ok(())
}

pub fn move_source(from: &str, to: &str) -> AppResult<()> {
    let path = file_path();
    let mut state = read_state_at(&path);
    let mut changed = false;
    for entry in state.connections.values_mut() {
        if source_of(entry) == from {
            entry.source = Some(to.to_string());
            changed = true;
        }
    }
    if changed {
        write_state_at(&path, &state)?;
    }
    Ok(())
}

pub fn forget_account_keys() -> AppResult<()> {
    let path = file_path();
    let mut state = read_state_at(&path);
    let to_remove: Vec<String> = state
        .connections
        .iter()
        .filter(|(_, entry)| source_of(entry) == "account")
        .map(|(k, _)| k.clone())
        .collect();
    if to_remove.is_empty() {
        return Ok(());
    }
    for provider in to_remove {
        state.connections.remove(&provider);
        if state
            .selection
            .as_ref()
            .is_some_and(|s| s.provider == provider)
        {
            state.selection = None;
        }
    }
    write_state_at(&path, &state)
}

pub fn remove_key(provider: &str) -> AppResult<()> {
    let path = file_path();
    let mut state = read_state_at(&path);
    state.connections.remove(provider);
    if state
        .selection
        .as_ref()
        .is_some_and(|s| s.provider == provider)
    {
        state.selection = None;
    }
    write_state_at(&path, &state)
}

pub fn get_selection() -> Option<Selection> {
    read_state_at(&file_path()).selection
}

pub fn set_selection(selection: Option<Selection>) -> AppResult<()> {
    let path = file_path();
    let mut state = read_state_at(&path);
    state.selection = selection;
    write_state_at(&path, &state)
}
