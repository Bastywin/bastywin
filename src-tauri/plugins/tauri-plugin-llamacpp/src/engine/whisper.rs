//! Bastywin dictation inside the engine worker: whisper.cpp over the same ggml
//! as llama.cpp (see `shim/jan_whisper_shim.h`).
//!
//! Served as `POST /v1/audio/transcriptions` on the worker's loopback port,
//! behind the same bearer key as chat. The body is the recording itself (16 kHz
//! mono little-endian f32 PCM); nothing is written to disk and nothing leaves
//! the computer. The model stays loaded between phrases and is dropped after a
//! few idle minutes so its memory goes back to the chat model.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Longest recording accepted in one request.
pub const MAX_SECONDS: usize = 300;
pub const SAMPLE_RATE: usize = 16_000;
/// How long an unused model stays in memory.
pub const IDLE_UNLOAD: Duration = Duration::from_secs(300);

#[derive(Debug, Clone, serde::Serialize)]
pub struct Transcript {
    pub text: String,
    pub language: String,
    pub ms: u64,
    pub audio_seconds: f32,
}

pub struct Dictation {
    inner: Mutex<Option<Loaded>>,
}

struct Loaded {
    path: PathBuf,
    model: imp::Model,
    last_used: Instant,
}

impl Default for Dictation {
    fn default() -> Self {
        Self::new()
    }
}

impl Dictation {
    pub fn new() -> Self {
        Self { inner: Mutex::new(None) }
    }

    /// Blocking: run it on a blocking thread. One phrase at a time.
    pub fn transcribe(
        &self,
        model_path: &Path,
        vad_path: Option<&Path>,
        pcm: &[f32],
        language: &str,
    ) -> Result<Transcript, String> {
        if pcm.is_empty() {
            return Err("the recording is empty".into());
        }
        if pcm.len() > MAX_SECONDS * SAMPLE_RATE {
            return Err(format!("a recording can be at most {MAX_SECONDS} seconds"));
        }
        if !model_path.is_file() {
            return Err(format!("speech model not found: {}", model_path.display()));
        }
        let vad = vad_path.filter(|p| p.is_file());
        let started = Instant::now();
        let mut guard = self.inner.lock().map_err(|_| "dictation state poisoned".to_string())?;
        if guard.as_ref().map(|l| l.path.as_path() != model_path).unwrap_or(true) {
            *guard = None; // free the old one first: two large models at once may not fit
            let model = imp::Model::load(model_path, true)?;
            *guard = Some(Loaded { path: model_path.to_path_buf(), model, last_used: Instant::now() });
        }
        let loaded = guard.as_mut().expect("just loaded");
        let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).clamp(1, 8) as i32;
        let (text, language) = loaded.model.transcribe(pcm, threads, language, vad)?;
        loaded.last_used = Instant::now();
        Ok(Transcript {
            text,
            language,
            ms: started.elapsed().as_millis() as u64,
            audio_seconds: pcm.len() as f32 / SAMPLE_RATE as f32,
        })
    }

    /// Blocking: a recording in any language, with timestamps (videos for the Translation specialist).
    /// Returns `{"language", "segments": [{"t0", "t1", "text"}], "ms", "audio_seconds"}`, times in ms.
    pub fn segments(
        &self,
        model_path: &Path,
        vad_path: Option<&Path>,
        pcm: &[f32],
        language: &str,
        translate: bool,
        prompt: &str,
    ) -> Result<serde_json::Value, String> {
        if pcm.is_empty() {
            return Err("the recording is empty".into());
        }
        if pcm.len() > MAX_SECONDS * SAMPLE_RATE {
            return Err(format!("a recording can be at most {MAX_SECONDS} seconds"));
        }
        if !model_path.is_file() {
            return Err(format!("speech model not found: {}", model_path.display()));
        }
        let vad = vad_path.filter(|p| p.is_file());
        let started = Instant::now();
        let mut guard = self.inner.lock().map_err(|_| "dictation state poisoned".to_string())?;
        if guard.as_ref().map(|l| l.path.as_path() != model_path).unwrap_or(true) {
            *guard = None;
            let model = imp::Model::load(model_path, true)?;
            *guard = Some(Loaded { path: model_path.to_path_buf(), model, last_used: Instant::now() });
        }
        let loaded = guard.as_mut().expect("just loaded");
        let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).clamp(1, 8) as i32;
        let json = loaded.model.transcribe_segments(pcm, threads, language, vad, translate, prompt)?;
        loaded.last_used = Instant::now();
        let mut v: serde_json::Value =
            serde_json::from_str(&json).map_err(|e| format!("bad transcript from the speech model: {e}"))?;
        v["ms"] = serde_json::json!(started.elapsed().as_millis() as u64);
        v["audio_seconds"] = serde_json::json!(pcm.len() as f32 / SAMPLE_RATE as f32);
        Ok(v)
    }

    /// Drops the model now (a long transcription is done and the chat model needs the memory back).
    pub fn unload(&self) {
        if let Ok(mut guard) = self.inner.lock() {
            *guard = None;
        }
    }

    /// Drops the model if it has not been used for `idle`.
    pub fn unload_if_idle(&self, idle: Duration) {
        if let Ok(mut guard) = self.inner.try_lock() {
            if guard.as_ref().map(|l| l.last_used.elapsed() >= idle).unwrap_or(false) {
                *guard = None;
            }
        }
    }
}

/// Little-endian f32 samples from a request body.
pub fn pcm_from_bytes(body: &[u8]) -> Result<Vec<f32>, String> {
    if body.len() % 4 != 0 {
        return Err("the body must be 32-bit float samples".into());
    }
    Ok(body
        .chunks_exact(4)
        .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
        .map(|s| if s.is_finite() { s.clamp(-1.0, 1.0) } else { 0.0 })
        .collect())
}

#[cfg(feature = "engine")]
mod imp {
    use std::ffi::{c_char, c_int, c_void, CStr, CString};
    use std::path::Path;

    extern "C" {
        fn jan_whisper_load(model_path: *const c_char, use_gpu: bool) -> *mut c_void;
        fn jan_whisper_transcribe(
            w: *mut c_void,
            pcm: *const f32,
            n_samples: c_int,
            n_threads: c_int,
            language: *const c_char,
            vad_model_path: *const c_char,
            lang_out: *mut c_char,
        ) -> *mut c_char;
        fn jan_whisper_transcribe_segments(
            w: *mut c_void,
            pcm: *const f32,
            n_samples: c_int,
            n_threads: c_int,
            language: *const c_char,
            vad_model_path: *const c_char,
            translate: bool,
            prompt: *const c_char,
        ) -> *mut c_char;
        fn jan_whisper_free_text(text: *mut c_char);
        fn jan_whisper_free(w: *mut c_void);
    }

    pub struct Model(*mut c_void);
    // The handle is only ever used under the Dictation mutex.
    unsafe impl Send for Model {}

    fn c_path(p: &Path) -> Result<CString, String> {
        CString::new(p.to_string_lossy().as_bytes()).map_err(|_| "bad path".to_string())
    }

    impl Model {
        pub fn load(path: &Path, use_gpu: bool) -> Result<Self, String> {
            let c = c_path(path)?;
            let h = unsafe { jan_whisper_load(c.as_ptr(), use_gpu) };
            if h.is_null() {
                return Err(format!("could not load the speech model {}", path.display()));
            }
            Ok(Self(h))
        }

        pub fn transcribe(
            &mut self,
            pcm: &[f32],
            threads: i32,
            language: &str,
            vad: Option<&Path>,
        ) -> Result<(String, String), String> {
            let lang = CString::new(language).map_err(|_| "bad language".to_string())?;
            let vad = vad.map(c_path).transpose()?;
            let mut out = [0 as c_char; 8];
            let text = unsafe {
                jan_whisper_transcribe(
                    self.0,
                    pcm.as_ptr(),
                    pcm.len() as c_int,
                    threads,
                    lang.as_ptr(),
                    vad.as_ref().map(|v| v.as_ptr()).unwrap_or(std::ptr::null()),
                    out.as_mut_ptr(),
                )
            };
            if text.is_null() {
                return Err("transcription failed".into());
            }
            let s = unsafe { CStr::from_ptr(text) }.to_string_lossy().into_owned();
            unsafe { jan_whisper_free_text(text) };
            let used = unsafe { CStr::from_ptr(out.as_ptr()) }.to_string_lossy().into_owned();
            Ok((s, used))
        }
    }

    impl Model {
        pub fn transcribe_segments(
            &mut self,
            pcm: &[f32],
            threads: i32,
            language: &str,
            vad: Option<&Path>,
            translate: bool,
            prompt: &str,
        ) -> Result<String, String> {
            let lang = CString::new(language).map_err(|_| "bad language".to_string())?;
            let prompt = CString::new(prompt).map_err(|_| "bad prompt".to_string())?;
            let vad = vad.map(c_path).transpose()?;
            let json = unsafe {
                jan_whisper_transcribe_segments(
                    self.0,
                    pcm.as_ptr(),
                    pcm.len() as c_int,
                    threads,
                    lang.as_ptr(),
                    vad.as_ref().map(|v| v.as_ptr()).unwrap_or(std::ptr::null()),
                    translate,
                    prompt.as_ptr(),
                )
            };
            if json.is_null() {
                return Err("transcription failed".into());
            }
            let s = unsafe { CStr::from_ptr(json) }.to_string_lossy().into_owned();
            unsafe { jan_whisper_free_text(json) };
            Ok(s)
        }
    }

    impl Drop for Model {
        fn drop(&mut self) {
            unsafe { jan_whisper_free(self.0) }
        }
    }
}

#[cfg(not(feature = "engine"))]
mod imp {
    use std::path::Path;

    pub struct Model;

    impl Model {
        pub fn load(_: &Path, _: bool) -> Result<Self, String> {
            Err("dictation needs the engine build".into())
        }
        pub fn transcribe(&mut self, _: &[f32], _: i32, _: &str, _: Option<&Path>) -> Result<(String, String), String> {
            Err("dictation needs the engine build".into())
        }
        pub fn transcribe_segments(&mut self, _: &[f32], _: i32, _: &str, _: Option<&Path>, _: bool, _: &str) -> Result<String, String> {
            Err("dictation needs the engine build".into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_little_endian_floats_and_clamps() {
        let mut b = Vec::new();
        for v in [0.5f32, -2.0, f32::NAN] {
            b.extend_from_slice(&v.to_le_bytes());
        }
        assert_eq!(pcm_from_bytes(&b).unwrap(), vec![0.5, -1.0, 0.0]);
        assert!(pcm_from_bytes(&[0, 1, 2]).is_err());
    }

    #[test]
    fn refuses_empty_too_long_and_missing_model() {
        let d = Dictation::new();
        assert!(d.transcribe(Path::new("/nope.bin"), None, &[], "auto").is_err());
        let long = vec![0.0f32; (MAX_SECONDS + 1) * SAMPLE_RATE];
        assert!(d.transcribe(Path::new("/nope.bin"), None, &long, "auto").unwrap_err().contains("at most"));
        assert!(d.transcribe(Path::new("/nope.bin"), None, &[0.0; 16], "auto").unwrap_err().contains("not found"));
    }
}
