//! The connected accounts (no secrets) in `<data>/bastywin/comms/accounts.json`; passwords in the keychain.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

use crate::core::server::provider_secrets;

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SmtpTls {
    /// TLS from the first byte (port 465)
    Implicit,
    /// plain connection upgraded with STARTTLS (port 587); refused if the server cannot upgrade
    Starttls,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct EmailAccount {
    pub id: String,
    /// shown on the tile, e.g. "Work"
    pub name: String,
    pub address: String,
    /// the IMAP/SMTP login, usually the address
    pub username: String,
    pub imap_host: String,
    pub imap_port: u16,
    pub smtp_host: String,
    pub smtp_port: u16,
    pub smtp_tls: SmtpTls,
    /// preset id (gmail, yandex, ...) for the icon; None for a custom server
    #[serde(default)]
    pub provider: Option<String>,
    pub created_at: i64,
}

#[derive(Default, Serialize, Deserialize)]
struct Accounts {
    #[serde(default)]
    email: Vec<EmailAccount>,
}

fn accounts_file(data_dir: &Path) -> PathBuf {
    data_dir.join("bastywin").join("comms").join("accounts.json")
}

pub fn load(data_dir: &Path) -> Vec<EmailAccount> {
    std::fs::read_to_string(accounts_file(data_dir))
        .ok()
        .and_then(|s| serde_json::from_str::<Accounts>(&s).ok())
        .map(|a| a.email)
        .unwrap_or_default()
}

/// Writes the whole list atomically (temp file + rename), so a crash never leaves half a file.
pub fn save(data_dir: &Path, email: &[EmailAccount]) -> Result<(), String> {
    let path = accounts_file(data_dir);
    let dir = path.parent().ok_or("bad accounts path")?;
    std::fs::create_dir_all(dir).map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
    let body = serde_json::to_string_pretty(&Accounts { email: email.to_vec() }).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, body).map_err(|e| format!("cannot write accounts: {e}"))?;
    std::fs::rename(&tmp, &path).map_err(|e| format!("cannot save accounts: {e}"))
}

fn secret_name(id: &str) -> String {
    format!("bastywin-mail:{id}")
}

pub fn set_password(id: &str, password: &str) -> Result<(), String> {
    provider_secrets::store_provider_keys(&secret_name(id), &[password.to_string()])
}

pub fn password(id: &str) -> Option<String> {
    provider_secrets::load_provider_keys(&secret_name(id)).into_iter().next().filter(|p| !p.is_empty())
}

pub fn forget_password(id: &str) {
    let _ = provider_secrets::delete_provider_keys(&secret_name(id));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn account(id: &str) -> EmailAccount {
        EmailAccount {
            id: id.into(),
            name: "Work".into(),
            address: "me@example.com".into(),
            username: "me@example.com".into(),
            imap_host: "imap.example.com".into(),
            imap_port: 993,
            smtp_host: "smtp.example.com".into(),
            smtp_port: 465,
            smtp_tls: SmtpTls::Implicit,
            provider: None,
            created_at: 1,
        }
    }

    #[test]
    fn accounts_round_trip_without_secrets() {
        let dir = std::env::temp_dir().join(format!("bw-comms-{}", uuid::Uuid::new_v4()));
        assert!(load(&dir).is_empty());
        save(&dir, &[account("a"), account("b")]).unwrap();
        let back = load(&dir);
        assert_eq!(back, vec![account("a"), account("b")]);
        let raw = std::fs::read_to_string(accounts_file(&dir)).unwrap();
        assert!(!raw.to_lowercase().contains("password"), "no secret may be written to accounts.json");
        let _ = std::fs::remove_dir_all(dir);
    }
}
