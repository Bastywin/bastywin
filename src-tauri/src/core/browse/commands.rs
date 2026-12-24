//! The site window's commands: open a page (hidden, through Tor or directly), evaluate the app's page script in
//! it, show it to the person for a human check, close it. See [`super`] for the rules.

use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{AppHandle, Manager, Runtime, Url, WebviewUrl, WebviewWindowBuilder};
use tokio::sync::oneshot;

use super::{is_site_window, profile_name, proxy_supported, SITE_WINDOW_PREFIX};

/// How long `bw_site_open` waits for the first page to finish loading (the page script then waits for it to settle).
const LOAD_TIMEOUT: Duration = Duration::from_secs(30);
/// How long Tor may still be connecting before a Tor route fails.
const TOR_WAIT: Duration = Duration::from_secs(30);
/// Off-screen, like the screenshot windows: realised (scripts run, layout happens) but not on the person's display.
const OFF_SCREEN: (f64, f64) = (-10000.0, -10000.0);
const SIZE: (f64, f64) = (1280.0, 900.0);

static NEXT: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SiteOpened {
    pub id: String,
    /// The first page finished loading within the time (a slow page may still be readable).
    pub loaded: bool,
    /// "tor" or "direct".
    pub route: String,
}

fn site_label(id: &str) -> Result<String, String> {
    if is_site_window(id) {
        Ok(id.to_string())
    } else {
        Err(format!("not a site window: {id}"))
    }
}

fn profiles_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("no app data folder: {e}"))?
        .join("site-window"))
}

/// Removes Tor profiles of earlier Tor ports (each start of Tor gets a new port, see [`profile_name`]).
fn prune_tor_profiles(dir: &std::path::Path, keep: &str) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with("tor-") && name != keep {
            let _ = std::fs::remove_dir_all(e.path());
        }
    }
}

/// Opens `url` in a new off-screen site window and waits for its first page to load (at most 30 s).
/// `route` is "tor" (default) or "direct". A Tor route fails with `proxy_unsupported` where the webview cannot use
/// a proxy, and with `tor_...` while Tor is not ready: the app then asks the person before going direct.
#[tauri::command]
pub async fn bw_site_open<R: Runtime>(app: AppHandle<R>, url: String, route: Option<String>) -> Result<SiteOpened, String> {
    let target = Url::parse(url.trim()).map_err(|e| format!("bad url: {e}"))?;
    if !matches!(target.scheme(), "http" | "https") {
        return Err(format!("only web pages can be opened, got {}", target.scheme()));
    }
    let tor = route.as_deref().unwrap_or("tor") != "direct";
    let port = if tor {
        if !proxy_supported() {
            return Err("proxy_unsupported: this system's browser engine cannot go through Tor".into());
        }
        Some(tauri_plugin_websearch::tor::ready_port(TOR_WAIT).await?)
    } else {
        None
    };
    let dir = profiles_dir(&app)?;
    let profile = profile_name(port);
    if port.is_some() {
        prune_tor_profiles(&dir, &profile);
    }
    let data_dir = dir.join(&profile);
    std::fs::create_dir_all(&data_dir).map_err(|e| format!("cannot make the site profile folder: {e}"))?;

    let label = format!("{SITE_WINDOW_PREFIX}{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let (load_tx, load_rx) = oneshot::channel::<()>();
    let load_signal = Arc::new(Mutex::new(Some(load_tx)));
    let (win_tx, win_rx) = oneshot::channel::<Result<(), String>>();
    let build_app = app.clone();
    let build_label = label.clone();
    let build = move || {
        let signal = load_signal.clone();
        let nav_app = build_app.clone();
        let nav_label = build_label.clone();
        let builder = WebviewWindowBuilder::new(&build_app, &build_label, WebviewUrl::External(target))
            .title("Bastywin")
            .inner_size(SIZE.0, SIZE.1)
            .position(OFF_SCREEN.0, OFF_SCREEN.1)
            .decorations(false)
            .skip_taskbar(true)
            .focused(false)
            .visible(true)
            .data_directory(data_dir)
            .on_page_load(move |_w, payload| {
                if payload.event() == PageLoadEvent::Finished && payload.url().scheme() != "about" {
                    if let Ok(mut g) = signal.lock() {
                        if let Some(tx) = g.take() {
                            let _ = tx.send(());
                        }
                    }
                }
            })
            // "open in a new tab" stays in this window: the agent follows one page at a time
            .on_new_window(move |url, _features| {
                if super::site_may_load(&url) {
                    if let Some(w) = nav_app.get_webview_window(&nav_label) {
                        let _ = w.navigate(url);
                    }
                }
                NewWindowResponse::Deny
            });
        #[cfg(target_os = "linux")]
        let builder = match port {
            Some(p) => match Url::parse(&format!("socks5://127.0.0.1:{p}")) {
                Ok(proxy) => builder.proxy_url(proxy),
                Err(_) => builder,
            },
            None => builder,
        };
        #[cfg(target_os = "windows")]
        let builder = match port {
            Some(p) => builder.additional_browser_args(&super::windows_tor_args(p)),
            None => builder,
        };
        let res = builder.build().map(|_| ()).map_err(|e| format!("cannot open the site window: {e}"));
        let _ = win_tx.send(res);
    };
    app.run_on_main_thread(build).map_err(|e| format!("cannot schedule the site window: {e}"))?;
    win_rx.await.map_err(|_| "site window builder dropped".to_string())??;
    let loaded = matches!(tokio::time::timeout(LOAD_TIMEOUT, load_rx).await, Ok(Ok(())));
    Ok(SiteOpened { id: label, loaded, route: if tor { "tor".into() } else { "direct".into() } })
}

/// Evaluates `js` in the site window and returns its result as JSON text (the page script returns a string,
/// so the text is a JSON string literal). Waits at most `timeoutMs` (default 15 s).
#[tauri::command]
pub async fn bw_site_eval<R: Runtime>(app: AppHandle<R>, id: String, js: String, timeout_ms: Option<u64>) -> Result<String, String> {
    let label = site_label(&id)?;
    let window = app.get_webview_window(&label).ok_or_else(|| "site window closed".to_string())?;
    let (tx, rx) = oneshot::channel::<String>();
    let slot = Arc::new(Mutex::new(Some(tx)));
    window
        .eval_with_callback(js, move |result| {
            if let Ok(mut g) = slot.lock() {
                if let Some(tx) = g.take() {
                    let _ = tx.send(result);
                }
            }
        })
        .map_err(|e| format!("cannot run the page script: {e}"))?;
    match tokio::time::timeout(Duration::from_millis(timeout_ms.unwrap_or(15_000)), rx).await {
        Ok(Ok(s)) => Ok(s),
        Ok(Err(_)) => Err("page script answer dropped (the page navigated?)".into()),
        Err(_) => Err("page script timed out".into()),
    }
}

/// The page the site window shows now.
#[tauri::command]
pub fn bw_site_url<R: Runtime>(app: AppHandle<R>, id: String) -> Result<String, String> {
    let label = site_label(&id)?;
    let window = app.get_webview_window(&label).ok_or_else(|| "site window closed".to_string())?;
    window.url().map(|u| u.to_string()).map_err(|e| e.to_string())
}

/// Shows the site window to the person (a human check they pass themselves) or puts it back off-screen.
#[tauri::command]
pub fn bw_site_show<R: Runtime>(app: AppHandle<R>, id: String, show: bool, title: Option<String>) -> Result<(), String> {
    let label = site_label(&id)?;
    let w = app.get_webview_window(&label).ok_or_else(|| "site window closed".to_string())?;
    let r = if show {
        let _ = w.set_decorations(true);
        let _ = w.set_skip_taskbar(false);
        let _ = w.set_size(tauri::LogicalSize::new(1100.0, 800.0));
        if let Some(t) = title {
            let _ = w.set_title(&t);
        }
        w.center().and_then(|_| w.set_focus())
    } else {
        let _ = w.set_decorations(false);
        let _ = w.set_skip_taskbar(true);
        w.set_position(tauri::LogicalPosition::new(OFF_SCREEN.0, OFF_SCREEN.1))
    };
    r.map_err(|e| e.to_string())
}

/// Closes a site window (every step closes its own; the app also closes all of them when a task stops).
#[tauri::command]
pub fn bw_site_close<R: Runtime>(app: AppHandle<R>, id: Option<String>) -> Result<(), String> {
    match id {
        Some(id) => {
            let label = site_label(&id)?;
            if let Some(w) = app.get_webview_window(&label) {
                w.destroy().map_err(|e| e.to_string())?;
            }
        }
        None => {
            for (label, w) in app.webview_windows() {
                if is_site_window(&label) {
                    let _ = w.destroy();
                }
            }
        }
    }
    Ok(())
}

/// What this computer's site window can do: go through Tor (the webview takes a proxy here) or only directly.
#[tauri::command]
pub fn bw_site_caps() -> serde_json::Value {
    serde_json::json!({ "torProxy": proxy_supported() })
}
