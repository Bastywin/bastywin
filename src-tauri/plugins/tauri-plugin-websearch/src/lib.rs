#[cfg(feature = "tauri")]
mod commands;
pub mod private;
pub mod provider;
pub mod tor;

#[cfg(feature = "tauri")]
pub use commands::{tor_check, tor_prepare, tor_status, web_fetch, web_search, WebSearchError};
pub use provider::{FetchedPage, SearchResult};

/// Initializes the web search plugin.
#[cfg(feature = "tauri")]
pub fn init<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("websearch")
        .invoke_handler(tauri::generate_handler![
            commands::web_search,
            commands::web_fetch,
            commands::tor_prepare,
            commands::tor_status,
            commands::tor_check
        ])
        .build()
}
