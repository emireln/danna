// Native Windows WinRT speech synthesis (replaces PowerShell spawning in electron/winvoices.cjs).
// Calls Windows::Media::SpeechSynthesis::SpeechSynthesizer directly in-process for <15 ms startup.
use crate::error::{AppError, AppResult};
use crate::speech;
use serde::Serialize;
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize)]
pub struct WindowsVoice {
    pub id: String,
    pub name: String,
    pub language: String,
    pub gender: String,
    pub natural: bool,
}

#[derive(Debug, Clone)]
pub struct WindowsVoicesList {
    pub voices: Vec<WindowsVoice>,
    pub recommended: Option<String>,
    pub error: Option<String>,
}

struct CachedVoices {
    at: Instant,
    result: WindowsVoicesList,
}

pub struct WindowsVoices {
    cache: Mutex<Option<CachedVoices>>,
    cache_ttl: Duration,
}

impl WindowsVoices {
    pub fn new() -> Self {
        Self {
            cache: Mutex::new(None),
            cache_ttl: Duration::from_secs(5 * 60),
        }
    }

    pub fn known(&self) -> Option<Vec<WindowsVoice>> {
        let guard = self.cache.lock().ok()?;
        guard.as_ref().map(|c| c.result.voices.clone())
    }

    pub fn list(&self) -> WindowsVoicesList {
        if let Ok(guard) = self.cache.lock() {
            if let Some(cached) = guard.as_ref() {
                if cached.at.elapsed() < self.cache_ttl {
                    return cached.result.clone();
                }
            }
        }
        let result = query_windows_voices();
        if result.error.is_none() {
            if let Ok(mut guard) = self.cache.lock() {
                *guard = Some(CachedVoices {
                    at: Instant::now(),
                    result: result.clone(),
                });
            }
        }
        result
    }

    pub fn synthesize(&self, text: &str, voice_id: &str) -> AppResult<Vec<u8>> {
        if !speech::is_valid_windows_id(voice_id) {
            return Err(AppError::internal("That voice is not installed."));
        }
        synthesize_winrt(text, voice_id)
    }
}

fn is_natural(name: &str, description: &str) -> bool {
    let combined = format!("{name} {description}").to_ascii_lowercase();
    combined.contains("natural") || combined.contains("neural") || combined.contains("online")
}

pub fn recommended_voice(voices: &[WindowsVoice]) -> Option<String> {
    let english: Vec<&WindowsVoice> = voices
        .iter()
        .filter(|v| {
            let l = v.language.to_ascii_lowercase();
            (l == "en" || l.starts_with("en-") || l.starts_with("en_")) && v.natural
        })
        .collect();
    english
        .iter()
        .find(|v| {
            let l = v.language.to_ascii_lowercase();
            l == "en-us" || l == "en_us"
        })
        .or_else(|| english.first())
        .map(|v| v.id.clone())
}

#[cfg(windows)]
fn query_windows_voices() -> WindowsVoicesList {
    use windows::Media::SpeechSynthesis::{SpeechSynthesizer, VoiceGender};

    let all = match SpeechSynthesizer::AllVoices() {
        Ok(list) => list,
        Err(_) => {
            return WindowsVoicesList {
                voices: vec![],
                recommended: None,
                error: Some("Could not read the voices on this PC.".to_string()),
            };
        }
    };

    let mut voices = Vec::new();
    let count = all.Size().unwrap_or(0);
    for i in 0..count {
        let Ok(info) = all.GetAt(i) else { continue };
        let id = info.Id().map(|s| s.to_string()).unwrap_or_default();
        if id.is_empty() {
            continue;
        }
        let name = info.DisplayName().map(|s| s.to_string()).unwrap_or_default();
        let language = info.Language().map(|s| s.to_string()).unwrap_or_default();
        let desc = info.Description().map(|s| s.to_string()).unwrap_or_default();
        let gender = match info.Gender() {
            Ok(VoiceGender::Female) => "female",
            Ok(VoiceGender::Male) => "male",
            _ => "unknown",
        }
        .to_string();
        let natural = is_natural(&name, &desc);
        voices.push(WindowsVoice {
            id: id.trim().to_string(),
            name: name.trim().to_string(),
            language: language.trim().to_string(),
            gender,
            natural,
        });
    }
    let recommended = recommended_voice(&voices);
    WindowsVoicesList {
        voices,
        recommended,
        error: None,
    }
}

#[cfg(windows)]
fn synthesize_winrt(text: &str, voice_id: &str) -> AppResult<Vec<u8>> {
    use windows::core::HSTRING;
    use windows::Media::SpeechSynthesis::SpeechSynthesizer;
    use windows::Storage::Streams::DataReader;

    let all = SpeechSynthesizer::AllVoices()
        .map_err(|e| AppError::internal(format!("Could not read Windows voices: {e}")))?;
    let count = all.Size().unwrap_or(0);
    let mut chosen = None;
    for i in 0..count {
        if let Ok(info) = all.GetAt(i) {
            if info.Id().map(|s| s.to_string()).unwrap_or_default() == voice_id {
                chosen = Some(info);
                break;
            }
        }
    }
    let voice = chosen.ok_or_else(|| AppError::internal("That voice is not installed."))?;
    let synth = SpeechSynthesizer::new()
        .map_err(|e| AppError::internal(format!("Could not start Windows voice: {e}")))?;
    synth
        .SetVoice(&voice)
        .map_err(|e| AppError::internal(format!("Could not select Windows voice: {e}")))?;

    let stream = synth
        .SynthesizeTextToStreamAsync(&HSTRING::from(text))
        .map_err(|e| AppError::internal(format!("Windows speech failed: {e}")))?
        .get()
        .map_err(|e| AppError::internal(format!("Windows speech failed: {e}")))?;

    let size = stream
        .Size()
        .map_err(|e| AppError::internal(format!("Windows speech stream size error: {e}")))? as u32;
    let input = stream
        .GetInputStreamAt(0)
        .map_err(|e| AppError::internal(format!("Windows speech stream read error: {e}")))?;
    let reader = DataReader::CreateDataReader(&input)
        .map_err(|e| AppError::internal(format!("Windows speech reader error: {e}")))?;
    let loaded = reader
        .LoadAsync(size)
        .map_err(|e| AppError::internal(format!("Windows speech load error: {e}")))?
        .get()
        .map_err(|e| AppError::internal(format!("Windows speech load error: {e}")))?;
    let mut bytes = vec![0u8; loaded as usize];
    reader
        .ReadBytes(&mut bytes)
        .map_err(|e| AppError::internal(format!("Windows speech bytes error: {e}")))?;
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" {
        return Err(AppError::internal("The voice on this PC returned a damaged sound."));
    }
    Ok(bytes)
}

#[cfg(not(windows))]
fn query_windows_voices() -> WindowsVoicesList {
    WindowsVoicesList {
        voices: vec![],
        recommended: None,
        error: None,
    }
}

#[cfg(not(windows))]
fn synthesize_winrt(_text: &str, _voice_id: &str) -> AppResult<Vec<u8>> {
    Err(AppError::internal("Windows voices are only available on Windows."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[cfg(windows)]
    fn reads_real_windows_voices_and_speaks() {
        let win = WindowsVoices::new();
        let list = win.list();
        assert!(list.error.is_none(), "WinRT voice listing failed: {:?}", list.error);
        assert!(!list.voices.is_empty(), "Expected at least one Windows voice");
        let first = &list.voices[0];
        let wav = win.synthesize("Hello from Danna.", &first.id).unwrap();
        assert!(wav.len() > 44 && &wav[0..4] == b"RIFF", "Expected valid WAV output");
    }
}
