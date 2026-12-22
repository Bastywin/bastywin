use std::path::PathBuf;

use super::{extract_audio, read_samples, AudioInfo};

/// Decodes a video or recording into the app's cache as 16 kHz mono samples. `output` is a file name inside
/// `<data>/bastywin/media`, never a path of the caller's choosing.
#[tauri::command]
pub async fn bw_media_audio<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    input: String,
    output: String,
) -> Result<AudioInfo, String> {
    let out = media_file(&app, &output)?;
    let input = PathBuf::from(input);
    tokio::task::spawn_blocking(move || extract_audio(&input, &out))
        .await
        .map_err(|_| "decoding crashed".to_string())?
}

/// Raw f32 samples of a decoded sound (see `bw_media_audio`), for one piece of a transcription.
#[tauri::command]
pub async fn bw_media_samples<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    file: String,
    start: u64,
    count: u64,
) -> Result<tauri::ipc::Response, String> {
    let path = media_file(&app, &file)?;
    let bytes = tokio::task::spawn_blocking(move || read_samples(&path, start, count))
        .await
        .map_err(|_| "reading crashed".to_string())??;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Writes 16 kHz f32 samples the webview decoded itself (formats the app cannot read, such as Opus voice notes).
#[tauri::command]
pub async fn bw_media_write<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    file: String,
    data_base64: String,
    append: bool,
) -> Result<u64, String> {
    use base64::Engine;
    use std::io::Write;
    let path = media_file(&app, &file)?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data_base64).map_err(|e| e.to_string())?;
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .append(append)
        .write(true)
        .truncate(!append)
        .open(&path)
        .map_err(|e| e.to_string())?;
    f.write_all(&bytes).map_err(|e| e.to_string())?;
    Ok(f.metadata().map(|m| m.len() / 4).unwrap_or(0))
}

/// Removes a decoded sound once its transcript is done.
#[tauri::command]
pub async fn bw_media_remove<R: tauri::Runtime>(app: tauri::AppHandle<R>, file: String) -> Result<(), String> {
    let path = media_file(&app, &file)?;
    if path.exists() {
        std::fs::remove_file(path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn media_file<R: tauri::Runtime>(app: &tauri::AppHandle<R>, name: &str) -> Result<PathBuf, String> {
    if name.is_empty() || name.contains(['/', '\\']) || name.contains("..") {
        return Err("bad media file name".into());
    }
    let dir = crate::core::app::commands::get_jan_data_folder_path(app.clone()).join("bastywin").join("media");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(name))
}
