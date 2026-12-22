//! Bastywin Translation specialist: the sound of a video or recording, for transcription.
//!
//! A local file is decoded on this computer (symphonia, pure Rust: MP4/MOV/M4A with AAC, MP3, WAV, FLAC,
//! MKV/WebM, OGG Vorbis), mixed to mono, resampled to 16 kHz and written as raw little-endian f32 samples, the
//! format the engine's speech endpoint takes. Memory stays flat for any length: packets are decoded and written
//! one by one. Nothing leaves the computer.

pub mod commands;
pub mod links;

use std::fs::File;
use std::io::{BufWriter, Read, Seek, SeekFrom, Write};
use std::path::Path;

use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error as SymError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

pub const SAMPLE_RATE: u32 = 16_000;

#[derive(Debug, Clone, serde::Serialize, PartialEq)]
pub struct AudioInfo {
    /// Length of the sound in seconds.
    pub seconds: f64,
    /// Samples written (16 kHz mono f32).
    pub samples: u64,
    pub source_rate: u32,
    pub source_channels: usize,
}

/// Turns 48 or 44.1 kHz audio into 16 kHz: each output sample is the mean of the input samples it covers
/// (a low-pass that keeps speech clear), so no aliasing hiss reaches the speech model.
pub struct Resampler {
    step: f64,
    pos: f64,
    acc: f64,
    n: u32,
}

impl Resampler {
    pub fn new(from: u32) -> Self {
        Self { step: from as f64 / SAMPLE_RATE as f64, pos: 0.0, acc: 0.0, n: 0 }
    }

    pub fn push(&mut self, x: f32, out: &mut Vec<f32>) {
        if self.step <= 1.0 {
            // upsampling (8 kHz phone audio): repeat; whisper only needs the speech band
            let mut reps = 0;
            self.pos += 1.0;
            while self.pos >= self.step {
                self.pos -= self.step;
                reps += 1;
            }
            for _ in 0..reps {
                out.push(x);
            }
            return;
        }
        self.acc += x as f64;
        self.n += 1;
        self.pos += 1.0;
        if self.pos >= self.step {
            self.pos -= self.step;
            out.push((self.acc / self.n as f64) as f32);
            self.acc = 0.0;
            self.n = 0;
        }
    }
}

/// Decodes `input` and writes its sound to `output` as 16 kHz mono f32 LE.
pub fn extract_audio(input: &Path, output: &Path) -> Result<AudioInfo, String> {
    let mut hint = Hint::new();
    if let Some(ext) = input.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }
    let probe = |skip: u64| -> Result<symphonia::core::probe::ProbeResult, SymError> {
        let mut file = File::open(input).map_err(SymError::IoError)?;
        if skip > 0 {
            file.seek(SeekFrom::Start(skip)).map_err(SymError::IoError)?;
        }
        let mss = MediaSourceStream::new(Box::new(file), Default::default());
        symphonia::default::get_probe().format(&hint, mss, &FormatOptions { enable_gapless: true, ..Default::default() }, &MetadataOptions::default())
    };
    // a damaged ID3 tag (common in MP3s from the web) stops the probe: read the sound after the tag instead
    let probed = probe(0)
        .or_else(|e| match id3_size(input) {
            Some(n) => probe(n),
            None => Err(e),
        })
        .map_err(|e| format!("not a video or audio file this app can read ({e})"))?;
    let mut format = probed.format;
    let track = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != CODEC_TYPE_NULL && t.codec_params.sample_rate.is_some())
        .ok_or("the file has no sound track")?
        .clone();
    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| format!("the sound in this file uses a format this app cannot read yet ({e})"))?;
    let rate = track.codec_params.sample_rate.unwrap_or(SAMPLE_RATE);
    let mut channels = track.codec_params.channels.map(|c| c.count()).unwrap_or(1).max(1);

    let mut out = BufWriter::with_capacity(1 << 20, File::create(output).map_err(|e| format!("cannot write the sound: {e}"))?);
    let mut rs = Resampler::new(rate);
    let mut mono: Vec<f32> = Vec::with_capacity(1 << 16);
    let mut samples: u64 = 0;
    let mut buf: Option<SampleBuffer<f32>> = None;
    loop {
        let packet = match format.next_packet() {
            Ok(p) => p,
            Err(SymError::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(SymError::ResetRequired) => break,
            Err(e) => return Err(format!("reading the file: {e}")),
        };
        if packet.track_id() != track.id {
            continue;
        }
        let decoded = match decoder.decode(&packet) {
            Ok(d) => d,
            // one damaged packet is no reason to lose the whole recording
            Err(SymError::DecodeError(_)) => continue,
            Err(e) => return Err(format!("decoding the sound: {e}")),
        };
        let spec = *decoded.spec();
        channels = spec.channels.count().max(1);
        let need = decoded.capacity() as u64;
        if buf.as_ref().map(|b| (b.capacity() as u64) < need * channels as u64).unwrap_or(true) {
            buf = Some(SampleBuffer::<f32>::new(need, spec));
        }
        let b = buf.as_mut().expect("just made");
        b.copy_interleaved_ref(decoded);
        mono.clear();
        for frame in b.samples().chunks(channels) {
            let x = frame.iter().sum::<f32>() / channels as f32;
            rs.push(if x.is_finite() { x.clamp(-1.0, 1.0) } else { 0.0 }, &mut mono);
        }
        for x in &mono {
            out.write_all(&x.to_le_bytes()).map_err(|e| format!("cannot write the sound: {e}"))?;
        }
        samples += mono.len() as u64;
    }
    out.flush().map_err(|e| format!("cannot write the sound: {e}"))?;
    if samples == 0 {
        return Err("the file has no sound to transcribe".into());
    }
    Ok(AudioInfo { seconds: samples as f64 / SAMPLE_RATE as f64, samples, source_rate: rate, source_channels: channels })
}

/// The length of an ID3v2 tag at the start of a file (header included), if there is one.
fn id3_size(path: &Path) -> Option<u64> {
    let mut head = [0u8; 10];
    File::open(path).ok()?.read_exact(&mut head).ok()?;
    if &head[..3] != b"ID3" {
        return None;
    }
    let size = head[6..10].iter().fold(0u64, |n, b| (n << 7) | (*b as u64 & 0x7f));
    let footer = if head[5] & 0x10 != 0 { 10 } else { 0 };
    Some(10 + size + footer)
}

/// `n` samples from `start` of a 16 kHz f32 sound file, as raw bytes (fewer at the end).
pub fn read_samples(path: &Path, start: u64, n: u64) -> Result<Vec<u8>, String> {
    let mut f = File::open(path).map_err(|e| format!("cannot open the sound: {e}"))?;
    let len = f.metadata().map_err(|e| e.to_string())?.len();
    let from = (start * 4).min(len);
    let take = (n * 4).min(len - from);
    f.seek(SeekFrom::Start(from)).map_err(|e| e.to_string())?;
    let mut out = vec![0u8; take as usize];
    f.read_exact(&mut out).map_err(|e| e.to_string())?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wav(path: &Path, rate: u32, channels: u16, seconds: f32) {
        let n = (rate as f32 * seconds) as u32;
        let mut f = File::create(path).unwrap();
        let data = n * channels as u32 * 2;
        f.write_all(b"RIFF").unwrap();
        f.write_all(&(36 + data).to_le_bytes()).unwrap();
        f.write_all(b"WAVEfmt ").unwrap();
        f.write_all(&16u32.to_le_bytes()).unwrap();
        f.write_all(&1u16.to_le_bytes()).unwrap();
        f.write_all(&channels.to_le_bytes()).unwrap();
        f.write_all(&rate.to_le_bytes()).unwrap();
        f.write_all(&(rate * channels as u32 * 2).to_le_bytes()).unwrap();
        f.write_all(&(channels * 2).to_le_bytes()).unwrap();
        f.write_all(&16u16.to_le_bytes()).unwrap();
        f.write_all(b"data").unwrap();
        f.write_all(&data.to_le_bytes()).unwrap();
        for i in 0..n {
            let v = ((i as f32 / rate as f32 * 440.0 * std::f32::consts::TAU).sin() * 12000.0) as i16;
            for _ in 0..channels {
                f.write_all(&v.to_le_bytes()).unwrap();
            }
        }
    }

    #[test]
    fn turns_a_48k_stereo_file_into_16k_mono_samples() {
        let dir = std::env::temp_dir().join(format!("bw-media-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (input, output) = (dir.join("a.wav"), dir.join("a.f32"));
        wav(&input, 48_000, 2, 2.5);
        let info = extract_audio(&input, &output).unwrap();
        assert_eq!(info.source_rate, 48_000);
        assert_eq!(info.source_channels, 2);
        assert!((info.seconds - 2.5).abs() < 0.01, "{info:?}");
        assert_eq!(std::fs::metadata(&output).unwrap().len(), info.samples * 4);
        let part = read_samples(&output, 16_000, 100).unwrap();
        assert_eq!(part.len(), 400);
        let x = f32::from_le_bytes([part[0], part[1], part[2], part[3]]);
        assert!(x.abs() <= 1.0);
        // asking past the end gives what is there
        assert_eq!(read_samples(&output, info.samples - 10, 100).unwrap().len(), 40);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn says_plainly_when_a_file_is_not_media() {
        let dir = std::env::temp_dir().join(format!("bw-media-x-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let input = dir.join("notes.txt");
        std::fs::write(&input, "hello").unwrap();
        let e = extract_audio(&input, &dir.join("o.f32")).unwrap_err();
        assert!(e.contains("not a video or audio file"), "{e}");
        std::fs::remove_dir_all(&dir).ok();
    }

    /// BW_MEDIA_SAMPLE=/path/to/file.mp4 cargo test --lib core::media -- --ignored
    #[test]
    #[ignore]
    fn reads_a_real_file() {
        let input = std::path::PathBuf::from(std::env::var("BW_MEDIA_SAMPLE").expect("BW_MEDIA_SAMPLE"));
        let out = std::env::temp_dir().join(format!("bw-real-{}.f32", std::process::id()));
        let t = std::time::Instant::now();
        let info = extract_audio(&input, &out).unwrap();
        println!("{} -> {info:?} in {:?}", input.display(), t.elapsed());
        if let Ok(copy) = std::env::var("BW_MEDIA_OUT") {
            std::fs::copy(&out, copy).unwrap();
        }
        std::fs::remove_file(out).ok();
    }

    #[test]
    fn resamples_44k_to_16k_at_the_right_rate() {
        let mut rs = Resampler::new(44_100);
        let mut out = vec![];
        for _ in 0..44_100 {
            rs.push(0.5, &mut out);
        }
        assert!((out.len() as i64 - 16_000).abs() <= 1, "{}", out.len());
        assert!(out.iter().all(|x| (x - 0.5).abs() < 1e-6));
    }
}
