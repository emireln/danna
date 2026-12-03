// Mirrors electron/authLink.cjs: Google sign-in URL validation, danna://auth-callback
// matching, and 1-hour pending sign-in window persisted on disk.
use crate::paths;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use url::Url;

pub const AUTH_SCHEME: &str = "danna";
pub const SIGN_IN_WINDOW_MS: i64 = 60 * 60 * 1000;

pub fn is_google_sign_in_url(value: &str) -> bool {
    if value.len() > 2000 {
        return false;
    }
    let Ok(parsed) = Url::parse(value) else {
        return false;
    };
    if parsed.scheme() != "https" {
        return false;
    }
    static HOST_RE: OnceLock<Regex> = OnceLock::new();
    let host_re = HOST_RE.get_or_init(|| Regex::new(r"(?i)^[a-z0-9-]+\.supabase\.co$").unwrap());
    let Some(host) = parsed.host_str() else {
        return false;
    };
    if !host_re.is_match(host) {
        return false;
    }
    if parsed.path() != "/auth/v1/authorize" {
        return false;
    }
    parsed
        .query_pairs()
        .any(|(k, v)| k == "provider" && v == "google")
}

pub fn find_auth_callback<'a, I>(args: I, scheme: &str) -> Option<String>
where
    I: IntoIterator<Item = &'a str>,
{
    let prefix = format!("{scheme}://auth-callback");
    for arg in args {
        if arg.len() > 8192 {
            continue;
        }
        if arg == prefix
            || arg.starts_with(&format!("{prefix}?"))
            || arg.starts_with(&format!("{prefix}#"))
        {
            return Some(arg.to_string());
        }
    }
    None
}

pub fn sign_in_is_pending(started_at: i64, now: i64) -> bool {
    started_at > 0 && now >= started_at && now - started_at <= SIGN_IN_WINDOW_MS
}

#[derive(Serialize, Deserialize)]
struct SignInRecord {
    #[serde(rename = "startedAt")]
    started_at: i64,
}

pub fn sign_in_file() -> PathBuf {
    paths::user_data_dir().join("google-sign-in.json")
}

pub fn read_sign_in_start(path: &Path) -> i64 {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<SignInRecord>(&s).ok())
        .map(|r| r.started_at)
        .filter(|&v| v > 0)
        .unwrap_or(0)
}

pub fn write_sign_in_start(path: &Path, started_at: i64) {
    if let Ok(json) = serde_json::to_string(&SignInRecord { started_at }) {
        let _ = paths::write_atomic(path, json.as_bytes());
    }
}

pub fn clear_sign_in_start(path: &Path) {
    let _ = std::fs::remove_file(path);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_supabase_google_authorize_urls() {
        assert!(is_google_sign_in_url(
            "https://abcdefgh.supabase.co/auth/v1/authorize?provider=google&redirect_to=https://hub.danna.run/app-danna"
        ));
        assert!(!is_google_sign_in_url("http://abcdefgh.supabase.co/auth/v1/authorize?provider=google"));
        assert!(!is_google_sign_in_url("https://evil.example/auth/v1/authorize?provider=google"));
        assert!(!is_google_sign_in_url("https://abcdefgh.supabase.co/auth/v1/authorize?provider=github"));
    }

    #[test]
    fn matches_auth_callback_and_window() {
        let found = find_auth_callback(["danna.exe", "danna://auth-callback#access_token=abc"], "danna");
        assert_eq!(found.as_deref(), Some("danna://auth-callback#access_token=abc"));
        assert_eq!(find_auth_callback(["danna://other"], "danna"), None);
        assert!(sign_in_is_pending(1000, 1000 + SIGN_IN_WINDOW_MS));
        assert!(!sign_in_is_pending(1000, 1000 + SIGN_IN_WINDOW_MS + 1));
    }
}
