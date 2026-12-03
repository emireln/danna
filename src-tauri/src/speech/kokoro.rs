// Built-in offline Kokoro-82M neural TTS powered natively by ONNX Runtime (`ort`).
// Reads the exact same bundled files from resources/tts/kokoro (model.onnx, tokenizer.json, voices/*.bin).
use crate::error::{AppError, AppResult};
use crate::speech;
use ort::session::{builder::GraphOptimizationLevel, Session};
use ort::value::Tensor;
use regex::Regex;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const SAMPLE_RATE: u32 = 24_000;
const STYLE_LENGTH: usize = 256;
const STYLE_ROWS: usize = 510;
const SPEED: f32 = 0.95;

struct Tokenizer {
    strip_re: Option<Regex>,
    vocab: HashMap<char, i64>,
}

impl Tokenizer {
    fn load(path: &Path) -> AppResult<Self> {
        let raw = std::fs::read_to_string(path)?;
        let json: serde_json::Value = serde_json::from_str(&raw)?;
        let strip_re = json
            .pointer("/normalizer/pattern/Regex")
            .and_then(|v| v.as_str())
            .and_then(|pat| Regex::new(pat).ok());
        let mut vocab = HashMap::new();
        if let Some(map) = json.pointer("/model/vocab").and_then(|v| v.as_object()) {
            for (k, v) in map {
                if let (Some(ch), Some(id)) = (k.chars().next(), v.as_i64()) {
                    if k.chars().count() == 1 {
                        vocab.insert(ch, id);
                    }
                }
            }
        }
        Ok(Self { strip_re, vocab })
    }

    fn encode(&self, phonemes: &str) -> Vec<i64> {
        let kept = match &self.strip_re {
            Some(re) => re.replace_all(phonemes, "").into_owned(),
            None => phonemes.to_string(),
        };
        let mut ids = Vec::with_capacity(kept.chars().count() + 2);
        ids.push(0);
        for ch in kept.chars() {
            ids.push(*self.vocab.get(&ch).unwrap_or(&0));
        }
        ids.push(0);
        ids
    }
}

struct LoadedModel {
    _env: ort::environment::Environment,
    session: Session,
    tokenizer: Tokenizer,
    voices: HashMap<String, Vec<f32>>,
}

pub struct KokoroEngine {
    model_dir: PathBuf,
    state: Mutex<Option<LoadedModel>>,
}

impl KokoroEngine {
    pub fn new(model_dir: PathBuf) -> Self {
        Self {
            model_dir,
            state: Mutex::new(None),
        }
    }

    fn model_file(&self) -> PathBuf {
        self.model_dir.join("model.onnx")
    }

    fn tokenizer_file(&self) -> PathBuf {
        self.model_dir.join("tokenizer.json")
    }

    fn voice_file(&self, voice: &str) -> PathBuf {
        self.model_dir.join("voices").join(format!("{voice}.bin"))
    }

    pub fn available(&self, voice: Option<&str>) -> bool {
        self.model_file().exists()
            && self.tokenizer_file().exists()
            && voice.map(|v| self.voice_file(v).exists()).unwrap_or(true)
    }

    /// Synthesizes one pre-phonemized Kokoro IPA string into 24 kHz 16-bit mono WAV bytes.
    pub fn synthesize_phonemes(&self, phonemes: &str, voice: &str) -> AppResult<Vec<u8>> {
        let mut guard = self
            .state
            .lock()
            .map_err(|_| AppError::internal("Kokoro engine lock poisoned."))?;

        if guard.is_none() {
            let model_path = self.model_file();
            let tok_path = self.tokenizer_file();
            let threads = std::thread::available_parallelism()
                .map(|n| (n.get() / 2).clamp(1, 4))
                .unwrap_or(2);
            let env = ort::init()
                .build()
                .map_err(|e| AppError::internal(format!("ORT init failed: {e}")))?;
            let session = Session::builder(&env)
                .map_err(|e| AppError::internal(format!("ORT builder failed: {e}")))?
                .with_optimization_level(GraphOptimizationLevel::Level3)
                .map_err(|e| AppError::internal(format!("ORT opt failed: {e}")))?
                .with_intra_threads(threads)
                .map_err(|e| AppError::internal(format!("ORT threads failed: {e}")))?
                .commit_from_file(&model_path)
                .map_err(|e| AppError::internal(format!("Could not load Kokoro ONNX model: {e}")))?;
            let tokenizer = Tokenizer::load(&tok_path)?;
            *guard = Some(LoadedModel {
                _env: env,
                session,
                tokenizer,
                voices: HashMap::new(),
            });
        }

        let loaded = guard.as_mut().unwrap();
        if !loaded.voices.contains_key(voice) {
            let bytes = std::fs::read(self.voice_file(voice))?;
            let mut floats = Vec::with_capacity(bytes.len() / 4);
            for chunk in bytes.chunks_exact(4) {
                floats.push(f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]));
            }
            loaded.voices.insert(voice.to_string(), floats);
        }

        let mut ids = loaded.tokenizer.encode(phonemes);
        if ids.len() > STYLE_ROWS + 2 {
            ids.truncate(STYLE_ROWS + 1);
            ids.push(0);
        }
        let voice_buf = loaded.voices.get(voice).unwrap();
        let row = ids.len().saturating_sub(2).min(STYLE_ROWS - 1);
        let start = row * STYLE_LENGTH;
        let end = (start + STYLE_LENGTH).min(voice_buf.len());
        let mut style = vec![0.0f32; STYLE_LENGTH];
        style[..(end - start)].copy_from_slice(&voice_buf[start..end]);

        let ids_len = ids.len();
        let input_ids = Tensor::from_array(([1usize, ids_len], ids))
            .map_err(|e| AppError::internal(format!("Kokoro input_ids tensor error: {e}")))?;
        let style_tensor = Tensor::from_array(([1usize, STYLE_LENGTH], style))
            .map_err(|e| AppError::internal(format!("Kokoro style tensor error: {e}")))?;
        let speed_tensor = Tensor::from_array(([1usize], vec![SPEED]))
            .map_err(|e| AppError::internal(format!("Kokoro speed tensor error: {e}")))?;

        let outputs = loaded
            .session
            .run(ort::inputs![
                "input_ids" => input_ids,
                "style" => style_tensor,
                "speed" => speed_tensor,
            ])
            .map_err(|e| AppError::internal(format!("Kokoro inference failed: {e}")))?;

        let (_, samples) = outputs[0]
            .try_extract_tensor::<f32>()
            .map_err(|e| AppError::internal(format!("Kokoro output extraction failed: {e}")))?;

        let mut pcm = Vec::with_capacity(samples.len() * 2);
        for &s in samples {
            let clamped = s.clamp(-1.0, 1.0);
            let sample = (clamped * 32767.0).round() as i16;
            pcm.extend_from_slice(&sample.to_le_bytes());
        }
        Ok(speech::pcm_to_wav(&pcm, SAMPLE_RATE))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn synthesizes_real_kokoro_audio_when_model_is_present() {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("resources")
            .join("tts")
            .join("kokoro");
        let engine = KokoroEngine::new(dir);
        if !engine.available(Some("af_heart")) {
            return;
        }
        let wav = engine.synthesize_phonemes("həlˈoʊ fɹʌm dˈænə.", "af_heart").unwrap();
        assert!(wav.len() > 1000, "Expected non-trivial WAV audio from Kokoro ONNX");
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[8..12], b"WAVE");
    }
}
