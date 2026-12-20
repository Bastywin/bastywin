//! Session identifier for update-check request signing.
//!
//! Bastywin: one random value per run, kept in memory only (see below).

use std::sync::OnceLock;
use tauri::{AppHandle, Runtime};
use uuid::Uuid;

/// Cached session ID to avoid repeated store reads
static CACHED_SESSION_ID: OnceLock<String> = OnceLock::new();

/// Bastywin privacy: a random value for this run only. Never saved, never the
/// computer's name: the update server must not be able to recognize a device
/// across runs. (Jan kept a persistent UUID in the store and fell back to
/// "jan-<hostname>-<pid>".)
pub fn get_session_id_with_app<R: Runtime>(_app: &AppHandle<R>) -> String {
    get_session_id()
}

/// Same value as [`get_session_id_with_app`], for callers without an app handle.
pub fn get_session_id() -> String {
    CACHED_SESSION_ID
        .get_or_init(|| Uuid::new_v4().to_string())
        .clone()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn session_is_random_and_has_no_hostname() {
        let id = get_session_id();
        assert_eq!(id.len(), 36);
        assert_eq!(id, get_session_id());
        let host = hostname::get().map(|h| h.to_string_lossy().to_string()).unwrap_or_default();
        assert!(host.is_empty() || !id.contains(&host));
    }
}
