//! Bastywin "Communications": the person's own mailboxes (messengers next), read and answered on this computer.
//!
//! Privacy, by construction:
//! - connections go straight from this computer to the person's mail server (IMAP to read, SMTP to send);
//!   nothing passes through Bastywin's server;
//! - passwords live in the OS keychain (or the app's encrypted secrets file when there is no keychain),
//!   never in a plain file and never sent anywhere but to that mail server;
//! - nothing is sent without the person pressing Send: replies are drafts until then.

pub mod commands;
mod email;
mod store;
