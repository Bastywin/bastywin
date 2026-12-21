const COMMANDS: &[&str] = &["web_search", "web_fetch", "tor_prepare", "tor_status", "tor_check"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).build();
}
