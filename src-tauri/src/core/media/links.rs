//! Videos from links, for the Translation specialist (owner 12-22: "yes, the user should understand that" the
//! site sees their address). A direct link to a file (.mp4, .mp3, ...) is downloaded as it is. Pages of video
//! sites (YouTube, Vimeo, Telegram posts, ...) need yt-dlp, and YouTube also Deno (yt-dlp runs YouTube's player
//! code in it). Both are free programs downloaded once, when the person agrees, from their official GitHub
//! releases and checked against the checksums published there; they live in `<data>/bastywin/tools`.
//! Only the sound is downloaded (an m4a track where the site has one: the app's decoder reads AAC).
//! Downloads are direct, not through Tor: video sites refuse Tor exits and the files are large.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::Emitter;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::Notify;

/// Errors the app recognizes: the helpers are not on this computer yet; the person stopped the download.
pub const TOOLS_MISSING: &str = "MEDIA_TOOLS_MISSING";
pub const CANCELLED: &str = "MEDIA_DOWNLOAD_CANCELLED";

const MEDIA_EXT: [&str; 16] =
    ["mp4", "m4v", "mov", "mkv", "webm", "m4a", "mp3", "wav", "ogg", "oga", "flac", "aac", "3gp", "ts", "mts", "avi"];

#[derive(Serialize, Clone)]
pub struct ToolsStatus {
    pub ytdlp: bool,
    pub deno: bool,
    /// Rough download size of what is missing, in MB (for the card's button).
    pub download_mb: u32,
    /// This computer has builds of the helpers (Windows x64/ARM, Linux x64/ARM, macOS).
    pub supported: bool,
}

#[derive(Serialize, Clone)]
pub struct Fetched {
    /// File name inside the media folder.
    pub file: String,
    pub path: String,
    pub title: String,
}

struct Asset {
    ytdlp: &'static str,
    deno: &'static str,
    ytdlp_mb: u32,
}

fn asset() -> Option<Asset> {
    let (os, arch) = (std::env::consts::OS, std::env::consts::ARCH);
    Some(match (os, arch) {
        ("windows", "x86_64") => Asset { ytdlp: "yt-dlp.exe", deno: "deno-x86_64-pc-windows-msvc.zip", ytdlp_mb: 18 },
        ("windows", "aarch64") => Asset { ytdlp: "yt-dlp_arm64.exe", deno: "deno-x86_64-pc-windows-msvc.zip", ytdlp_mb: 18 },
        ("linux", "x86_64") => Asset { ytdlp: "yt-dlp_linux", deno: "deno-x86_64-unknown-linux-gnu.zip", ytdlp_mb: 36 },
        ("linux", "aarch64") => Asset { ytdlp: "yt-dlp_linux_aarch64", deno: "deno-aarch64-unknown-linux-gnu.zip", ytdlp_mb: 40 },
        ("macos", "aarch64") => Asset { ytdlp: "yt-dlp_macos", deno: "deno-aarch64-apple-darwin.zip", ytdlp_mb: 36 },
        ("macos", "x86_64") => Asset { ytdlp: "yt-dlp_macos", deno: "deno-x86_64-apple-darwin.zip", ytdlp_mb: 36 },
        _ => return None,
    })
}

const DENO_MB: u32 = 42;
const EXE: &str = if cfg!(windows) { ".exe" } else { "" };

fn tools_dir<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<PathBuf, String> {
    let dir = crate::core::app::commands::get_jan_data_folder_path(app.clone()).join("bastywin").join("tools");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn ytdlp_path(dir: &Path) -> PathBuf {
    dir.join(format!("yt-dlp{EXE}"))
}
fn deno_path(dir: &Path) -> PathBuf {
    dir.join(format!("deno{EXE}"))
}

fn status_in(dir: &Path) -> ToolsStatus {
    let (ytdlp, deno) = (ytdlp_path(dir).is_file(), deno_path(dir).is_file());
    let a = asset();
    let mb = a.as_ref().map_or(0, |a| if ytdlp { 0 } else { a.ytdlp_mb } + if deno { 0 } else { DENO_MB });
    ToolsStatus { ytdlp, deno, download_mb: mb, supported: a.is_some() }
}

/// Is `url` a file of sound or video itself (no helper needed)?
pub fn is_direct_media(url: &reqwest::Url) -> bool {
    let path = url.path().to_ascii_lowercase();
    path.rsplit_once('.').is_some_and(|(_, ext)| MEDIA_EXT.contains(&ext))
}

/// The SHA-256 named for `name` in a checksum file: "<hash>  <name>" lines (yt-dlp) or a file holding one hash
/// in any layout (Deno publishes PowerShell's Get-FileHash output on Windows, `shasum` output elsewhere).
pub fn checksum_for(sums: &str, name: &str) -> Option<String> {
    let is_hash = |t: &str| t.len() == 64 && t.chars().all(|c| c.is_ascii_hexdigit());
    for line in sums.lines() {
        let mut parts = line.split_whitespace();
        if let (Some(h), Some(n)) = (parts.next(), parts.next()) {
            if is_hash(h) && n.trim_start_matches('*') == name {
                return Some(h.to_ascii_lowercase());
            }
        }
    }
    let hashes: Vec<&str> = sums.split(|c: char| !c.is_ascii_hexdigit()).filter(|t| is_hash(t)).collect();
    (hashes.len() == 1).then(|| hashes[0].to_ascii_lowercase())
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(30))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36")
        .build()
        .map_err(|e| e.to_string())
}

/// Downloads `url` to `out` (through a .part file), calling `progress(done, total)`; returns the SHA-256.
async fn download(
    url: &str,
    out: &Path,
    cancel: Option<&Notify>,
    mut progress: impl FnMut(u64, Option<u64>),
) -> Result<String, String> {
    let mut resp = client()?.get(url).send().await.map_err(|e| format!("download failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("download failed: HTTP {}", resp.status().as_u16()));
    }
    let total = resp.content_length();
    let part = out.with_extension("part");
    let mut f = tokio::fs::File::create(&part).await.map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    let mut done = 0u64;
    loop {
        let chunk = match cancel {
            Some(c) => tokio::select! {
                r = resp.chunk() => r,
                _ = c.notified() => { drop(f); let _ = tokio::fs::remove_file(&part).await; return Err(CANCELLED.into()) }
            },
            None => resp.chunk().await,
        }
        .map_err(|e| format!("download interrupted: {e}"))?;
        let Some(chunk) = chunk else { break };
        hash.update(&chunk);
        f.write_all(&chunk).await.map_err(|e| e.to_string())?;
        done += chunk.len() as u64;
        progress(done, total);
    }
    f.flush().await.map_err(|e| e.to_string())?;
    drop(f);
    tokio::fs::rename(&part, out).await.map_err(|e| e.to_string())?;
    Ok(hex::encode(hash.finalize()))
}

async fn text(url: &str) -> Result<String, String> {
    let r = client()?.get(url).send().await.map_err(|e| e.to_string())?;
    if !r.status().is_success() {
        return Err(format!("HTTP {}", r.status().as_u16()));
    }
    r.text().await.map_err(|e| e.to_string())
}

#[cfg(unix)]
fn make_executable(p: &Path) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(p, std::fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())
}
#[cfg(not(unix))]
fn make_executable(_: &Path) -> Result<(), String> {
    Ok(())
}

/// Which helpers are on this computer.
#[tauri::command]
pub async fn bw_media_tools<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> Result<ToolsStatus, String> {
    Ok(status_in(&tools_dir(&app)?))
}

/// Downloads yt-dlp and Deno from their official releases, each checked against its published SHA-256.
/// Emits `bw-media-tools` {done, total} in bytes.
#[tauri::command]
pub async fn bw_media_tools_install<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> Result<ToolsStatus, String> {
    let a = asset().ok_or("There is no build of the video helpers for this kind of computer yet.")?;
    let dir = tools_dir(&app)?;
    let total_mb = status_in(&dir).download_mb as u64;
    let emit = |done: u64| {
        let _ = app.emit("bw-media-tools", serde_json::json!({ "done": done, "total": total_mb * 1_000_000 }));
    };
    let mut before = 0u64;
    if !ytdlp_path(&dir).is_file() {
        let base = "https://github.com/yt-dlp/yt-dlp/releases/latest/download";
        let sums = text(&format!("{base}/SHA2-256SUMS")).await.map_err(|e| format!("yt-dlp checksums: {e}"))?;
        let want = checksum_for(&sums, a.ytdlp).ok_or("yt-dlp checksums: no entry for this computer")?;
        let tmp = dir.join("yt-dlp.download");
        let got = download(&format!("{base}/{}", a.ytdlp), &tmp, None, |d, _| emit(d)).await?;
        if got != want {
            let _ = std::fs::remove_file(&tmp);
            return Err("yt-dlp did not match its published checksum; nothing was installed".into());
        }
        make_executable(&tmp)?;
        std::fs::rename(&tmp, ytdlp_path(&dir)).map_err(|e| e.to_string())?;
        before = std::fs::metadata(ytdlp_path(&dir)).map(|m| m.len()).unwrap_or(0);
    }
    if !deno_path(&dir).is_file() {
        let base = "https://github.com/denoland/deno/releases/latest/download";
        let sums = text(&format!("{base}/{}.sha256sum", a.deno)).await.map_err(|e| format!("Deno checksum: {e}"))?;
        let want = checksum_for(&sums, a.deno).ok_or("Deno checksum: not found")?;
        let zip_path = dir.join("deno.zip");
        let got = download(&format!("{base}/{}", a.deno), &zip_path, None, |d, _| emit(before + d)).await?;
        if got != want {
            let _ = std::fs::remove_file(&zip_path);
            return Err("Deno did not match its published checksum; nothing was installed".into());
        }
        let out = deno_path(&dir);
        let zp = zip_path.clone();
        tokio::task::spawn_blocking(move || -> Result<(), String> {
            let mut z = zip::ZipArchive::new(std::fs::File::open(&zp).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
            let mut entry = z.by_name(&format!("deno{EXE}")).map_err(|e| format!("Deno archive: {e}"))?;
            let tmp = out.with_extension("unpack");
            let mut f = std::fs::File::create(&tmp).map_err(|e| e.to_string())?;
            std::io::copy(&mut entry, &mut f).map_err(|e| e.to_string())?;
            drop(f);
            make_executable(&tmp)?;
            std::fs::rename(&tmp, &out).map_err(|e| e.to_string())
        })
        .await
        .map_err(|_| "unpacking Deno crashed".to_string())??;
        let _ = std::fs::remove_file(&zip_path);
    }
    Ok(status_in(&dir))
}

fn cancels() -> &'static Mutex<HashMap<String, Arc<Notify>>> {
    static C: OnceLock<Mutex<HashMap<String, Arc<Notify>>>> = OnceLock::new();
    C.get_or_init(Default::default)
}

/// Stops the download of a job (Pause or Stop in the card).
#[tauri::command]
pub async fn bw_media_fetch_cancel(job: String) -> Result<(), String> {
    if let Some(n) = cancels().lock().map_err(|e| e.to_string())?.get(&job) {
        n.notify_waiters();
        n.notify_one();
    }
    Ok(())
}

fn safe_job(job: &str) -> Result<(), String> {
    if job.is_empty() || job.len() > 64 || !job.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("bad job id".into());
    }
    Ok(())
}

/// Downloads the sound of the video at `url` into the media folder as `<job>.<ext>`. Emits `bw-media-fetch`
/// {job, percent}. A direct file link needs no helper; any other page needs yt-dlp ([`TOOLS_MISSING`] if absent).
#[tauri::command]
pub async fn bw_media_fetch<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    url: String,
    job: String,
) -> Result<Fetched, String> {
    safe_job(&job)?;
    let parsed = reqwest::Url::parse(url.trim()).map_err(|e| format!("not a link: {e}"))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("only http(s) links can be downloaded".into());
    }
    let media = crate::core::app::commands::get_jan_data_folder_path(app.clone()).join("bastywin").join("media");
    std::fs::create_dir_all(&media).map_err(|e| e.to_string())?;
    let cancel = Arc::new(Notify::new());
    cancels().lock().map_err(|e| e.to_string())?.insert(job.clone(), cancel.clone());
    let res = if is_direct_media(&parsed) {
        fetch_direct(&app, &parsed, &job, &media, &cancel).await
    } else {
        fetch_with_ytdlp(&app, &parsed, &job, &media, &cancel).await
    };
    if let Ok(mut c) = cancels().lock() {
        c.remove(&job);
    }
    res
}

async fn fetch_direct<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    url: &reqwest::Url,
    job: &str,
    media: &Path,
    cancel: &Notify,
) -> Result<Fetched, String> {
    let name = url.path_segments().and_then(|mut s| s.next_back()).unwrap_or("recording").to_string();
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_else(|| "mp4".into());
    let file = format!("{job}.{ext}");
    let out = media.join(&file);
    let mut last = -1i64;
    download(url.as_str(), &out, Some(cancel), |done, total| {
        if let Some(t) = total.filter(|t| *t > 0) {
            let pct = (done * 100 / t) as i64;
            if pct != last {
                last = pct;
                let _ = app.emit("bw-media-fetch", serde_json::json!({ "job": job, "percent": pct }));
            }
        }
    })
    .await?;
    let title = percent_decode(&name);
    Ok(Fetched { file, path: out.to_string_lossy().into_owned(), title })
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hidden(cmd: &mut tokio::process::Command) {
    #[cfg(windows)]
    {
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console flash (0.1.6)
    }
    let _ = cmd;
}

/// yt-dlp keeps up with the sites by updating often: a copy older than a week updates itself first.
async fn update_if_old(ytdlp: &Path) {
    let old = std::fs::metadata(ytdlp)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.elapsed().ok())
        .is_some_and(|age| age > Duration::from_secs(7 * 24 * 3600));
    if !old {
        return;
    }
    let mut cmd = tokio::process::Command::new(ytdlp);
    cmd.arg("-U").stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    hidden(&mut cmd);
    if let Ok(Ok(_)) = tokio::time::timeout(Duration::from_secs(120), cmd.status()).await {
        // touched even when already up to date, so the next check waits another week
        if let Ok(f) = std::fs::File::options().append(true).open(ytdlp) {
            let _ = f.set_modified(std::time::SystemTime::now());
        }
    }
}

async fn fetch_with_ytdlp<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    url: &reqwest::Url,
    job: &str,
    media: &Path,
    cancel: &Notify,
) -> Result<Fetched, String> {
    let dir = tools_dir(app)?;
    let (ytdlp, deno) = (ytdlp_path(&dir), deno_path(&dir));
    if !ytdlp.is_file() {
        return Err(TOOLS_MISSING.into());
    }
    update_if_old(&ytdlp).await;
    let mut cmd = tokio::process::Command::new(&ytdlp);
    if deno.is_file() {
        cmd.arg("--js-runtimes").arg(format!("deno:{}", deno.to_string_lossy()));
    }
    cmd.args([
        "--no-playlist",
        "--no-warnings",
        "--newline",
        "--no-simulate",
        "--no-mtime",
        "--no-part",
        "-f",
        // the app's decoder reads AAC (m4a) and MP3; most sites have one of them
        "bestaudio[ext=m4a]/bestaudio[acodec^=mp4a]/bestaudio[ext=mp3]/best[ext=mp4]/best",
        "--progress-template",
        "download:PROGRESS %(progress._percent_str)s",
        "--print",
        "video:TITLE %(title)s",
        "--print",
        "after_move:FILE %(filepath)s",
        "-o",
    ])
    .arg(media.join(format!("{job}.%(ext)s")))
    .arg("--")
    .arg(url.as_str())
    .stdout(std::process::Stdio::piped())
    .stderr(std::process::Stdio::piped())
    .kill_on_drop(true);
    hidden(&mut cmd);
    let mut child = cmd.spawn().map_err(|e| format!("could not start yt-dlp: {e}"))?;
    let stdout = child.stdout.take().ok_or("no output from yt-dlp")?;
    let stderr = child.stderr.take().ok_or("no output from yt-dlp")?;
    let err_lines = tokio::spawn(async move {
        let mut lines = BufReader::new(stderr).lines();
        let mut keep: Vec<String> = vec![];
        while let Ok(Some(l)) = lines.next_line().await {
            if keep.len() == 6 {
                keep.remove(0);
            }
            keep.push(l);
        }
        keep
    });
    let mut lines = BufReader::new(stdout).lines();
    let (mut title, mut file) = (String::new(), None::<PathBuf>);
    let mut last = -1i64;
    loop {
        let line = tokio::select! {
            l = lines.next_line() => l.map_err(|e| e.to_string())?,
            _ = cancel.notified() => {
                let _ = child.kill().await;
                return Err(CANCELLED.into());
            }
        };
        let Some(line) = line else { break };
        if let Some(p) = line.strip_prefix("PROGRESS ") {
            if let Ok(v) = p.trim().trim_end_matches('%').trim().parse::<f64>() {
                let pct = v as i64;
                if pct != last {
                    last = pct;
                    let _ = app.emit("bw-media-fetch", serde_json::json!({ "job": job, "percent": pct }));
                }
            }
        } else if let Some(t) = line.strip_prefix("TITLE ") {
            title = t.trim().to_string();
        } else if let Some(f) = line.strip_prefix("FILE ") {
            file = Some(PathBuf::from(f.trim()));
        }
    }
    let status = child.wait().await.map_err(|e| e.to_string())?;
    let errs = err_lines.await.unwrap_or_default();
    let path = match (status.success(), file) {
        (true, Some(p)) if p.is_file() => p,
        _ => {
            let why = errs
                .iter()
                .rev()
                .find(|l| l.contains("ERROR"))
                .or(errs.last())
                .map(|l| l.replace("ERROR: ", ""))
                .unwrap_or_else(|| format!("yt-dlp stopped ({status})"));
            return Err(why.chars().take(300).collect());
        }
    };
    // only files inside the media folder are handed back
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).ok_or("no file name")?;
    let inside = match (path.parent().map(std::fs::canonicalize), std::fs::canonicalize(media)) {
        (Some(Ok(a)), Ok(b)) => a == b,
        _ => false,
    };
    if !inside {
        return Err("yt-dlp wrote outside the media folder".into());
    }
    Ok(Fetched { file: name, path: path.to_string_lossy().into_owned(), title })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_both_checksum_layouts() {
        let ytdlp = "64dc23fcd1838b1c085d20b4e60c63add7d8847f93348f58f28dc91ddf9a07cf  yt-dlp\n\
                     4ecf269cf8d492df9a1e5c8b52658a2b531bb18cb7739045229707fa3d8c76b6  yt-dlp.exe\n";
        assert_eq!(checksum_for(ytdlp, "yt-dlp.exe").unwrap(), "4ecf269cf8d492df9a1e5c8b52658a2b531bb18cb7739045229707fa3d8c76b6");
        assert!(checksum_for(ytdlp, "yt-dlp_macos").is_none());
        let windows = "\nAlgorithm : SHA256\nHash      : EFDEB5D780FABA02B4AF2DDDAAAE6B360C188F97F0E43774DF56E0240B7AEADE\nPath      : C:\\a\\deno\\deno-x86_64-pc-windows-msvc.zip\n";
        assert_eq!(
            checksum_for(windows, "deno-x86_64-pc-windows-msvc.zip").unwrap(),
            "efdeb5d780faba02b4af2dddaaae6b360c188f97f0e43774df56e0240b7aeade"
        );
        let unix = "038787cef2029b4c8260abfea17bbfd7b7af2d62e023d4d629d0006848c36df1  deno-aarch64-unknown-linux-gnu.zip\n";
        assert_eq!(checksum_for(unix, "deno-aarch64-unknown-linux-gnu.zip").unwrap(), "038787cef2029b4c8260abfea17bbfd7b7af2d62e023d4d629d0006848c36df1");
    }

    #[test]
    fn tells_file_links_from_video_pages() {
        let u = |s: &str| reqwest::Url::parse(s).unwrap();
        assert!(is_direct_media(&u("https://example.org/news/clip.MP4?x=1")));
        assert!(is_direct_media(&u("https://example.org/a/record.m4a")));
        assert!(!is_direct_media(&u("https://www.youtube.com/watch?v=WjSR4B_Ll6w")));
        assert!(!is_direct_media(&u("https://t.me/channel/123")));
        assert_eq!(percent_decode("%CE%95%CE%A1%CE%A4%20news.mp3"), "ΕΡΤ news.mp3");
    }

    /// Downloads the helpers and a YouTube video's sound (network). BW_LINK_TOOLS = folder with yt-dlp and deno,
    /// BW_LINK_URL = a video page, BW_LINK_OUT = output folder.
    #[tokio::test]
    #[ignore]
    async fn downloads_a_video_page() {
        let tools = PathBuf::from(std::env::var("BW_LINK_TOOLS").unwrap());
        let out = PathBuf::from(std::env::var("BW_LINK_OUT").unwrap());
        let url = reqwest::Url::parse(&std::env::var("BW_LINK_URL").unwrap()).unwrap();
        let mut cmd = tokio::process::Command::new(ytdlp_path(&tools));
        cmd.arg("--js-runtimes").arg(format!("deno:{}", deno_path(&tools).to_string_lossy()));
        cmd.args(["--no-playlist", "--no-simulate", "-f", "bestaudio[ext=m4a]/best[ext=mp4]/best", "--print", "after_move:FILE %(filepath)s", "-o"])
            .arg(out.join("linktest.%(ext)s"))
            .arg(url.as_str());
        let o = cmd.output().await.unwrap();
        let text = String::from_utf8_lossy(&o.stdout);
        println!("{text}");
        assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
        let file = text.lines().find_map(|l| l.strip_prefix("FILE ")).unwrap();
        let info = super::super::extract_audio(Path::new(file), &out.join("linktest.f32")).unwrap();
        println!("{info:?}");
        assert!(info.seconds > 30.0);
    }
}
