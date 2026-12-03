// Mirrors electron/settings.cjs: small app preferences stored in %APPDATA%\danna\danna-settings.json.
use crate::paths;
use crate::speech;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub close_to_tray: bool,
    pub language: Option<String>,
    pub voice: String,
    pub voice_volume: u8,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            close_to_tray: true,
            language: None,
            voice: "auto".to_string(),
            voice_volume: 100,
        }
    }
}

pub fn settings_file() -> PathBuf {
    paths::user_data_dir().join("danna-settings.json")
}

pub fn read_settings_from(path: &Path) -> AppSettings {
    let mut result = AppSettings::default();
    if let Ok(raw) = std::fs::read_to_string(path) {
        if let Ok(value) = serde_json::from_str::<serde_json::Value>(&raw) {
            apply_patch(&mut result, &value);
        }
    }
    if result.voice == "device" {
        result.voice = "auto".to_string();
    }
    result
}

pub fn get() -> AppSettings {
    read_settings_from(&settings_file())
}

pub fn set_at(path: &Path, patch: &serde_json::Value) -> AppSettings {
    let mut next = read_settings_from(path);
    apply_patch(&mut next, patch);
    if next.voice == "device" {
        next.voice = "auto".to_string();
    }
    if let Ok(json) = serde_json::to_string_pretty(&next) {
        let _ = paths::write_atomic(path, json.as_bytes());
    }
    next
}

pub fn set(patch: &serde_json::Value) -> AppSettings {
    set_at(&settings_file(), patch)
}

fn apply_patch(target: &mut AppSettings, patch: &serde_json::Value) {
    let Some(obj) = patch.as_object() else {
        return;
    };
    if let Some(v) = obj.get("closeToTray").and_then(|v| v.as_bool()) {
        target.close_to_tray = v;
    }
    if let Some(lang) = obj.get("language") {
        if lang.is_null() {
            target.language = None;
        } else if let Some(s) = lang.as_str() {
            if s == "en" || s == "pt" {
                target.language = Some(s.to_string());
            }
        }
    }
    if let Some(voice) = obj.get("voice").and_then(|v| v.as_str()) {
        if speech::is_voice_choice(voice) {
            target.voice = voice.to_string();
        }
    }
    if let Some(vol) = obj.get("voiceVolume").and_then(|v| v.as_u64()) {
        if vol <= 100 {
            target.voice_volume = vol as u8;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_and_migrates_device_voice() {
        let dir = std::env::temp_dir().join(format!("danna-settings-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("danna-settings.json");

        std::fs::write(&file, r#"{"voice":"device","voiceVolume":75,"language":"pt"}"#).unwrap();
        let loaded = read_settings_from(&file);
        assert_eq!(loaded.voice, "auto");
        assert_eq!(loaded.voice_volume, 75);
        assert_eq!(loaded.language.as_deref(), Some("pt"));
        assert!(loaded.close_to_tray);

        let updated = set_at(
            &file,
            &serde_json::json!({ "closeToTray": false, "voice": "builtin:af_bella", "voiceVolume": 200 }),
        );
        assert!(!updated.close_to_tray);
        assert_eq!(updated.voice, "builtin:af_bella");
        assert_eq!(updated.voice_volume, 75, "out-of-range volume is ignored");

        let _ = std::fs::remove_dir_all(&dir);
    }
}
