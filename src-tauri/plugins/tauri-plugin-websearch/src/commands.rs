use crate::provider::{clamp_count, create_provider, FetchedPage, SearchResult};
use crate::tor::{self, TorStatus};
use serde::Serialize;
use std::path::PathBuf;
use tauri::{AppHandle, Manager, Runtime};

#[derive(Debug, Clone, Serialize, thiserror::Error)]
#[error("WebSearchError: {message}")]
pub struct WebSearchError {
    pub message: String,
}

impl WebSearchError {
    fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
        }
    }
}

impl From<String> for WebSearchError {
    fn from(message: String) -> Self {
        Self::new(message)
    }
}

/// Search the web and return normalized results. `provider` selects the backend
/// (defaults to Exa); `api_key` (keyed backends) and `endpoint` (self-hosted
/// backends) are forwarded to the chosen backend.
#[tauri::command]
pub async fn web_search(
    query: String,
    count: Option<u64>,
    provider: Option<String>,
    api_key: Option<String>,
    endpoint: Option<String>,
    onion: Option<bool>,
    engines: Option<Vec<String>>,
) -> Result<Vec<SearchResult>, WebSearchError> {
    let query = query.trim();
    if query.is_empty() {
        return Err(WebSearchError::new("web_search 'query' must not be empty."));
    }
    // private search: the engines the person chose, and .onion sites (Ahmia) when they turned that on
    let backend: Box<dyn crate::provider::SearchProvider> =
        if crate::provider::provider_meta(provider.as_deref()).map(|m| m.id) == Some("private") {
            Box::new(crate::private::PrivateProvider::with_options(onion.unwrap_or(false), engines))
        } else {
            create_provider(provider.as_deref(), api_key, endpoint)?
        };
    let results = backend.search(query, clamp_count(count)).await?;
    Ok(results)
}

/// Fetch a web page by URL and return normalized, bounded readable content.
#[tauri::command]
pub async fn web_fetch(
    url: String,
    provider: Option<String>,
    api_key: Option<String>,
    endpoint: Option<String>,
    // private search only: may a page that turns Tor away be read directly (default yes, owner 12-22)
    direct: Option<bool>,
) -> Result<FetchedPage, WebSearchError> {
    let url = url.trim();
    if url.is_empty() {
        return Err(WebSearchError::new("web_fetch 'url' must not be empty."));
    }
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err(WebSearchError::new(format!(
            "web_fetch 'url' must be an http(s) URL, got: {url}"
        )));
    }
    let private = matches!(provider.as_deref().map(|p| p.trim().to_ascii_lowercase()).as_deref(), None | Some("") | Some("private"));
    let backend: Box<dyn crate::provider::SearchProvider> = if private {
        Box::new(crate::private::PrivateProvider::new().with_direct(direct.unwrap_or(true)))
    } else {
        create_provider(provider.as_deref(), api_key, endpoint)?
    };
    let page = backend.fetch(url).await?;
    Ok(page)
}

/// Where Tor lives: the unpacked bundle and Tor's own state (kept, so later starts take seconds).
/// `BW_TOR_HOME` moves both (tests use it to try folders with spaces and non-Latin letters).
fn tor_dirs<R: Runtime>(app: &AppHandle<R>) -> Result<(PathBuf, PathBuf), WebSearchError> {
    let base = match std::env::var_os("BW_TOR_HOME") {
        Some(p) if !p.is_empty() => PathBuf::from(p),
        _ => app
            .path()
            .app_local_data_dir()
            .map_err(|e| WebSearchError::new(format!("no app data folder: {e}")))?
            .join("tor"),
    };
    Ok((base.join("bundle"), base.join("data")))
}

/// Gets private search ready: downloads Tor from our server the first time (checked against the Tor
/// Project's checksum), then starts it. Returns at once once Tor is starting; `tor_status` follows it.
#[tauri::command]
pub async fn tor_prepare<R: Runtime>(
    app: AppHandle<R>,
    server: String,
    prefer_bridges: Option<bool>,
) -> Result<TorStatus, WebSearchError> {
    let (install, data) = tor_dirs(&app)?;
    if !tor::installed(&install) {
        if let Err(e) = tor::download_and_install(&server, &install).await {
            if !e.starts_with("tor_busy") {
                tor::set_failed(e.clone());
            }
            return Err(e.into());
        }
    }
    if let Err(e) = tor::start(&install, &data, prefer_bridges.unwrap_or(false)) {
        tor::set_failed(e.clone());
        return Err(e.into());
    }
    Ok(tor::status())
}

#[tauri::command]
pub fn tor_status() -> TorStatus {
    tor::status()
}

/// Tor is connected and can reach the internet right now (the web search button's "on").
#[tauri::command]
pub async fn tor_check() -> bool {
    tor::check(std::time::Duration::from_secs(20)).await
}
