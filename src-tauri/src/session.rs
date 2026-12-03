// Mirrors electron/session.cjs: encrypted Supabase auth session stored in %APPDATA%\danna\danna-session.bin.
use crate::crypto;
use crate::error::{AppError, AppResult};
use crate::paths;
use regex::Regex;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

const MAX_VALUE_LENGTH: usize = 64 * 1024;

pub fn file_path() -> PathBuf {
    paths::user_data_dir().join("danna-session.bin")
}

fn check_key(key: &str) -> AppResult<()> {
    static KEY_RE: OnceLock<Regex> = OnceLock::new();
    let re = KEY_RE.get_or_init(|| Regex::new(r"^danna\.[a-z0-9._-]{2,60}$").unwrap());
    if !re.is_match(key) {
        return Err(AppError::internal("Unknown session value."));
    }
    Ok(())
}

fn read_all_at(path: &Path) -> BTreeMap<String, String> {
    if !crypto::is_encryption_available() {
        return BTreeMap::new();
    }
    let Ok(bytes) = std::fs::read(path) else {
        return BTreeMap::new();
    };
    let Ok((plain, migrated)) = crypto::decrypt_string(&bytes) else {
        return BTreeMap::new();
    };
    let Ok(values) = serde_json::from_str::<BTreeMap<String, String>>(&plain) else {
        return BTreeMap::new();
    };
    if migrated {
        let _ = write_all_at(path, &values);
    }
    values
}

fn write_all_at(path: &Path, values: &BTreeMap<String, String>) -> AppResult<bool> {
    if !crypto::is_encryption_available() {
        return Ok(false);
    }
    let json = serde_json::to_string(values)?;
    let encrypted = crypto::encrypt_string(&json)?;
    paths::write_atomic(path, &encrypted)?;
    Ok(true)
}

pub fn get(key: &str) -> AppResult<Option<String>> {
    check_key(key)?;
    Ok(read_all_at(&file_path()).get(key).cloned())
}

pub fn set(key: &str, value: &str) -> AppResult<bool> {
    check_key(key)?;
    if value.len() > MAX_VALUE_LENGTH {
        return Err(AppError::user("That sign-in data is too large to keep."));
    }
    let path = file_path();
    let mut values = read_all_at(&path);
    values.insert(key.to_string(), value.to_string());
    write_all_at(&path, &values)
}

pub fn remove(key: &str) -> AppResult<()> {
    check_key(key)?;
    let path = file_path();
    let mut values = read_all_at(&path);
    values.remove(key);
    if values.is_empty() {
        let _ = std::fs::remove_file(&path);
    } else {
        let _ = write_all_at(&path, &values)?;
    }
    Ok(())
}

/// True when an encrypted session file exists with at least one key (used to bootstrap `danna.mode` on fresh WebView origin).
pub fn has_saved_session() -> bool {
    !read_all_at(&file_path()).is_empty()
}
