//! Tauri commands behind the Communications tab. Every network call goes from this computer straight to
//! the person's own mail server; nothing is sent anywhere else.

use serde::Deserialize;
use tauri::{AppHandle, Runtime};

use super::email::{self, CommsError, Draft, FullMessage, Inbox};
use super::store::{self, EmailAccount, SmtpTls};
use crate::core::app::commands::get_jan_data_folder_path;

/// Messages shown in the inbox list.
const INBOX_LIMIT: u32 = 40;

#[derive(Debug, Deserialize)]
pub struct NewEmailAccount {
    pub name: String,
    pub address: String,
    #[serde(default)]
    pub username: Option<String>,
    pub password: String,
    pub imap_host: String,
    pub imap_port: u16,
    pub smtp_host: String,
    pub smtp_port: u16,
    pub smtp_tls: SmtpTls,
    #[serde(default)]
    pub provider: Option<String>,
}

fn data_dir<R: Runtime>(app: &AppHandle<R>) -> std::path::PathBuf {
    get_jan_data_folder_path(app.clone())
}

fn account<R: Runtime>(app: &AppHandle<R>, id: &str) -> Result<(EmailAccount, String), CommsError> {
    let acc = store::load(&data_dir(app))
        .into_iter()
        .find(|a| a.id == id)
        .ok_or_else(|| CommsError::new("no_account", format!("account {id} is not connected")))?;
    let password =
        store::password(id).ok_or_else(|| CommsError::new("no_password", "the password for this account is missing"))?;
    Ok((acc, password))
}

fn clean_host(h: &str) -> String {
    h.trim().trim_end_matches('.').to_ascii_lowercase()
}

#[tauri::command]
pub async fn comms_list_accounts<R: Runtime>(app: AppHandle<R>) -> Result<Vec<EmailAccount>, CommsError> {
    Ok(store::load(&data_dir(&app)))
}

/// Connects a mailbox: checks that both reading (IMAP) and sending (SMTP) accept the login before
/// anything is saved, so a wrong password or server is caught on the form, not later.
#[tauri::command]
pub async fn comms_add_email_account<R: Runtime>(
    app: AppHandle<R>,
    account: NewEmailAccount,
) -> Result<EmailAccount, CommsError> {
    let address = account.address.trim().to_string();
    if !address.contains('@') {
        return Err(CommsError::new("address", "not an e-mail address"));
    }
    if account.password.is_empty() {
        return Err(CommsError::new("auth", "no password"));
    }
    let dir = data_dir(&app);
    let mut all = store::load(&dir);
    if all.iter().any(|a| a.address.eq_ignore_ascii_case(&address)) {
        return Err(CommsError::new("exists", "this mailbox is already connected"));
    }
    let acc = EmailAccount {
        id: uuid::Uuid::new_v4().to_string(),
        name: if account.name.trim().is_empty() { address.clone() } else { account.name.trim().to_string() },
        username: account.username.map(|u| u.trim().to_string()).filter(|u| !u.is_empty()).unwrap_or(address.clone()),
        address,
        imap_host: clean_host(&account.imap_host),
        imap_port: account.imap_port,
        smtp_host: clean_host(&account.smtp_host),
        smtp_port: account.smtp_port,
        smtp_tls: account.smtp_tls,
        provider: account.provider,
        created_at: chrono::Utc::now().timestamp(),
    };
    let session = email::imap_login(&acc, &account.password).await?;
    let _ = session; // dropped: the check is the login itself
    email::smtp_check(&acc, &account.password).await?;

    store::set_password(&acc.id, &account.password).map_err(|e| CommsError::new("keychain", e))?;
    all.push(acc.clone());
    if let Err(e) = store::save(&dir, &all) {
        store::forget_password(&acc.id);
        return Err(CommsError::new("disk", e));
    }
    Ok(acc)
}

/// Disconnects a mailbox from this app: forgets the password and the settings. Nothing on the mail
/// server changes.
#[tauri::command]
pub async fn comms_remove_account<R: Runtime>(app: AppHandle<R>, id: String) -> Result<(), CommsError> {
    let dir = data_dir(&app);
    let all: Vec<_> = store::load(&dir).into_iter().filter(|a| a.id != id).collect();
    store::save(&dir, &all).map_err(|e| CommsError::new("disk", e))?;
    store::forget_password(&id);
    Ok(())
}

#[tauri::command]
pub async fn comms_email_inbox<R: Runtime>(app: AppHandle<R>, id: String) -> Result<Inbox, CommsError> {
    let (acc, password) = account(&app, &id)?;
    email::inbox(&acc, &password, INBOX_LIMIT).await
}

#[tauri::command]
pub async fn comms_email_message<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    uid: u32,
) -> Result<FullMessage, CommsError> {
    let (acc, password) = account(&app, &id)?;
    email::message(&acc, &password, uid).await
}

/// Saves the reply in the mailbox's own Drafts folder. Nothing is sent.
#[tauri::command]
pub async fn comms_email_save_draft<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    draft: Draft,
) -> Result<(), CommsError> {
    let (acc, password) = account(&app, &id)?;
    email::save_draft(&acc, &password, &draft).await
}

/// Sends the message. Only ever called from the person's own press of Send, after they saw the text.
#[tauri::command]
pub async fn comms_email_send<R: Runtime>(app: AppHandle<R>, id: String, draft: Draft) -> Result<(), CommsError> {
    let (acc, password) = account(&app, &id)?;
    email::send(&acc, &password, &draft).await
}
