//! Bastywin "site window": the browsing agent opens real websites in the operating system's own browser engine
//! (WebView2 on Windows, WebKitGTK on Linux, WKWebView on macOS), so pages that need JavaScript (Kiwi.com, shops,
//! tutor catalogues) work, and it can type into their forms and press their buttons.
//!
//! The window is a normal webview placed off-screen (a page that is never shown stops some scripts), one per step
//! of a task, closed after it. It matches no capability, so the sites get no access to the app. Rules (owner
//! 12-24): nothing hides that this is a browser (no stealth flags, no webdriver hiding, no CAPTCHA solving). When a
//! site asks "are you human", the app moves the window on-screen and the person passes the check themselves.
//!
//! Route: through the app's Tor (SOCKS) by default where the webview can use a proxy (Windows, Linux); the person
//! is asked before a site is opened directly from their own address. Each route has its own browser profile, so
//! cookies of one never travel on the other, and none of it mixes with the app's own window.
//!
//! Everything the agent does in the page is JavaScript the app injects (`web-app/src/bastywin/browse/pageScript.ts`)
//! through [`commands::bw_site_eval`]; this module only opens, shows, evaluates and closes.

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub mod commands;

/// Labels of site windows; the navigation guard lets only these leave the app's own pages.
pub const SITE_WINDOW_PREFIX: &str = "bw-site-";

pub fn is_site_window(label: &str) -> bool {
    label.starts_with(SITE_WINDOW_PREFIX)
}

/// Whether a site window may go to `url`: web pages and the blank, data and blob documents pages make for
/// themselves. Never `file:`, the app's own schemes or `javascript:`.
pub fn site_may_load(url: &tauri::Url) -> bool {
    matches!(url.scheme(), "http" | "https" | "about" | "data" | "blob")
}

/// Whether this build can send a site window through a SOCKS proxy (Tor). macOS needs the `macos-proxy` feature
/// and macOS 14, which the app does not require yet: there the person is asked before a site opens directly.
pub const fn proxy_supported() -> bool {
    cfg!(any(target_os = "windows", target_os = "linux"))
}

/// WebView2 browser arguments for a site window over Tor: wry's defaults, the SOCKS proxy, and no name lookups
/// outside the proxy (Chromium would otherwise prefetch DNS from this computer).
pub fn windows_tor_args(port: u16) -> String {
    format!(
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --proxy-server=socks5://127.0.0.1:{port} \
         --host-resolver-rules=\"MAP * ~NOTFOUND , EXCLUDE 127.0.0.1\""
    )
}

/// The profile folder name for a route. Tor's port changes at every start and WebView2 refuses a second set of
/// browser arguments for one folder, so the Tor profile is per port (older ones are removed when a window opens).
pub fn profile_name(route_tor: Option<u16>) -> String {
    match route_tor {
        Some(port) => format!("tor-{port}"),
        None => "direct".to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_site_windows_and_web_urls() {
        assert!(is_site_window("bw-site-3"));
        assert!(!is_site_window("main"));
        assert!(!is_site_window("jan-shot-1"));
        for ok in ["https://www.kiwi.com/en/", "http://example.com", "about:blank", "data:text/html,x", "blob:https://a.b/1"] {
            assert!(site_may_load(&tauri::Url::parse(ok).unwrap()), "{ok}");
        }
        for bad in ["file:///etc/passwd", "tauri://localhost/", "javascript:alert(1)", "asset://localhost/x", "ipc://localhost/x"] {
            assert!(!site_may_load(&tauri::Url::parse(bad).unwrap()), "{bad}");
        }
    }

    #[test]
    fn tor_args_never_resolve_names_outside_the_proxy() {
        let a = windows_tor_args(9150);
        assert!(a.contains("--proxy-server=socks5://127.0.0.1:9150"));
        assert!(a.contains("MAP * ~NOTFOUND"));
        assert_eq!(profile_name(Some(9150)), "tor-9150");
        assert_eq!(profile_name(None), "direct");
    }
}
