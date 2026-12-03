// Mirrors electron/speech.cjs: voice catalogue, selection planning, request builders, and WAV encoding.
pub mod kokoro;
pub mod service;
pub mod winvoices;

use regex::Regex;
use serde::Serialize;
use std::sync::OnceLock;

pub const OPENAI_VOICES: &[&str] = &["coral", "nova", "onyx", "sage", "alloy", "ash"];
pub const GEMINI_VOICES: &[&str] = &["Kore", "Zephyr", "Puck", "Charon"];
pub const DEFAULT_OPENAI_VOICE: &str = "coral";
pub const DEFAULT_GEMINI_VOICE: &str = "Kore";
pub const DEFAULT_BUILTIN: &str = "af_heart";
pub const MAX_SPEECH_CHARS: usize = 3500;
pub const TEACHER_STYLE: &str =
    "Speak as a warm, patient English teacher. Pronounce each word clearly, with natural rhythm and intonation, at a calm, moderate pace.";
const OLDER_OPENAI_VOICES: &[&str] = &["alloy", "echo", "fable", "onyx", "nova", "shimmer"];

#[derive(Debug, Clone, Copy, Serialize)]
pub struct BuiltinVoiceDef {
    pub id: &'static str,
    pub name: &'static str,
    pub accent: &'static str,
    pub gender: &'static str,
}

pub const BUILTIN_VOICES: &[BuiltinVoiceDef] = &[
    BuiltinVoiceDef { id: "af_heart", name: "Heart", accent: "us", gender: "female" },
    BuiltinVoiceDef { id: "af_bella", name: "Bella", accent: "us", gender: "female" },
    BuiltinVoiceDef { id: "af_nicole", name: "Nicole", accent: "us", gender: "female" },
    BuiltinVoiceDef { id: "af_sarah", name: "Sarah", accent: "us", gender: "female" },
    BuiltinVoiceDef { id: "am_michael", name: "Michael", accent: "us", gender: "male" },
    BuiltinVoiceDef { id: "bf_emma", name: "Emma", accent: "uk", gender: "female" },
    BuiltinVoiceDef { id: "bm_george", name: "George", accent: "uk", gender: "male" },
];

pub const NOTE_NEEDS_KEY: &str =
    "Add the key for this voice in Settings. Using the built-in voice for now.";
pub const NOTE_NO_WINDOWS_VOICE: &str =
    "That voice is not installed on this PC any more. Using the built-in voice for now.";
pub const NOTE_CLOUD_FAILED: &str =
    "The voice of your AI key could not be used. Using the built-in voice for now.";
pub const NOTE_WINDOWS_FAILED: &str =
    "The voice on this PC could not be used. Using the built-in voice for now.";

pub fn is_valid_windows_id(id: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^[A-Za-z0-9_.\\:\- ]{1,300}$").unwrap())
        .is_match(id)
}

pub fn is_voice_choice(value: &str) -> bool {
    if value == "auto" || value == "device" {
        return true;
    }
    if let Some(id) = value.strip_prefix("builtin:") {
        return BUILTIN_VOICES.iter().any(|v| v.id == id);
    }
    if let Some(v) = value.strip_prefix("openai:") {
        return OPENAI_VOICES.contains(&v);
    }
    if let Some(v) = value.strip_prefix("gemini:") {
        return GEMINI_VOICES.contains(&v);
    }
    if let Some(id) = value.strip_prefix("windows:") {
        return is_valid_windows_id(id);
    }
    false
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SpeechPlan {
    Cloud {
        provider: String,
        voice: String,
    },
    Builtin {
        voice: String,
        note: Option<String>,
    },
    Windows {
        id: String,
    },
}

impl SpeechPlan {
    pub fn engine(&self) -> &'static str {
        match self {
            SpeechPlan::Cloud { .. } => "cloud",
            SpeechPlan::Builtin { .. } => "builtin",
            SpeechPlan::Windows { .. } => "windows",
        }
    }

    pub fn voice_id(&self) -> String {
        match self {
            SpeechPlan::Cloud { voice, .. } => voice.clone(),
            SpeechPlan::Builtin { voice, .. } => voice.clone(),
            SpeechPlan::Windows { id } => id.clone(),
        }
    }

    pub fn note(&self) -> Option<String> {
        match self {
            SpeechPlan::Builtin { note, .. } => note.clone(),
            _ => None,
        }
    }
}

pub struct SpeechAvailability {
    pub openai: bool,
    pub gemini: bool,
    pub windows: Option<Vec<String>>,
}

pub fn plan_speech(choice: &str, available: &SpeechAvailability) -> SpeechPlan {
    let valid = if is_voice_choice(choice) { choice } else { "auto" };
    let chosen = if valid == "device" { "auto" } else { valid };

    if let Some(voice) = chosen.strip_prefix("openai:") {
        return if available.openai {
            SpeechPlan::Cloud {
                provider: "openai".into(),
                voice: voice.into(),
            }
        } else {
            SpeechPlan::Builtin {
                voice: DEFAULT_BUILTIN.into(),
                note: Some(NOTE_NEEDS_KEY.into()),
            }
        };
    }
    if let Some(voice) = chosen.strip_prefix("gemini:") {
        return if available.gemini {
            SpeechPlan::Cloud {
                provider: "gemini".into(),
                voice: voice.into(),
            }
        } else {
            SpeechPlan::Builtin {
                voice: DEFAULT_BUILTIN.into(),
                note: Some(NOTE_NEEDS_KEY.into()),
            }
        };
    }
    if let Some(id) = chosen.strip_prefix("builtin:") {
        let voice = if BUILTIN_VOICES.iter().any(|v| v.id == id) {
            id
        } else {
            DEFAULT_BUILTIN
        };
        return SpeechPlan::Builtin {
            voice: voice.into(),
            note: None,
        };
    }
    if let Some(id) = chosen.strip_prefix("windows:") {
        if let Some(installed) = &available.windows {
            if !installed.iter().any(|v| v == id) {
                return SpeechPlan::Builtin {
                    voice: DEFAULT_BUILTIN.into(),
                    note: Some(NOTE_NO_WINDOWS_VOICE.into()),
                };
            }
        }
        return SpeechPlan::Windows { id: id.into() };
    }

    if available.openai {
        return SpeechPlan::Cloud {
            provider: "openai".into(),
            voice: DEFAULT_OPENAI_VOICE.into(),
        };
    }
    if available.gemini {
        return SpeechPlan::Cloud {
            provider: "gemini".into(),
            voice: DEFAULT_GEMINI_VOICE.into(),
        };
    }
    SpeechPlan::Builtin {
        voice: DEFAULT_BUILTIN.into(),
        note: None,
    }
}

pub fn speech_text(value: &str) -> String {
    let collapsed: String = value.split_whitespace().collect::<Vec<_>>().join(" ");
    collapsed.chars().take(MAX_SPEECH_CHARS).collect()
}

pub fn openai_speech_body(text: &str, voice: &str, model: &str) -> serde_json::Value {
    if model == "gpt-4o-mini-tts" {
        serde_json::json!({
            "model": model,
            "voice": voice,
            "input": text,
            "instructions": TEACHER_STYLE,
            "response_format": "mp3",
        })
    } else {
        let safe = if OLDER_OPENAI_VOICES.contains(&voice) { voice } else { "nova" };
        serde_json::json!({
            "model": model,
            "voice": safe,
            "input": text,
            "response_format": "mp3",
        })
    }
}

pub fn gemini_speech_body(text: &str, voice: &str) -> serde_json::Value {
    serde_json::json!({
        "contents": [{
            "role": "user",
            "parts": [{ "text": format!("Say the following clearly and naturally, like a patient English teacher:\n\n{text}") }]
        }],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": { "voiceConfig": { "prebuiltVoiceConfig": { "voiceName": voice } } }
        }
    })
}

pub fn sample_rate_of(mime: &str, fallback: u32) -> u32 {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"rate=(\d{4,6})").unwrap())
        .captures(mime)
        .and_then(|c| c.get(1))
        .and_then(|m| m.as_str().parse::<u32>().ok())
        .unwrap_or(fallback)
}

/// Wraps 16-bit mono PCM bytes in a standard 44-byte RIFF/WAVE header.
pub fn pcm_to_wav(pcm: &[u8], sample_rate: u32) -> Vec<u8> {
    let bytes = pcm.len() - (pcm.len() % 2);
    let mut out = Vec::with_capacity(44 + bytes);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&((36 + bytes) as u32).to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&sample_rate.to_le_bytes());
    out.extend_from_slice(&(sample_rate * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&(bytes as u32).to_le_bytes());
    out.extend_from_slice(&pcm[..bytes]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plans_voices_and_fallbacks_identically() {
        let none = SpeechAvailability { openai: false, gemini: false, windows: None };
        assert_eq!(
            plan_speech("auto", &none),
            SpeechPlan::Builtin { voice: "af_heart".into(), note: None }
        );
        assert_eq!(
            plan_speech("openai:coral", &none),
            SpeechPlan::Builtin { voice: "af_heart".into(), note: Some(NOTE_NEEDS_KEY.into()) }
        );
        let with_openai = SpeechAvailability { openai: true, gemini: false, windows: Some(vec!["win1".into()]) };
        assert_eq!(
            plan_speech("device", &with_openai),
            SpeechPlan::Cloud { provider: "openai".into(), voice: "coral".into() }
        );
        assert_eq!(
            plan_speech("windows:missing", &with_openai),
            SpeechPlan::Builtin { voice: "af_heart".into(), note: Some(NOTE_NO_WINDOWS_VOICE.into()) }
        );
    }

    #[test]
    fn builds_valid_wav_header() {
        let wav = pcm_to_wav(&[0, 0, 1, 0, 2], 24000);
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[8..12], b"WAVE");
        assert_eq!(wav.len(), 44 + 4);
    }
}
