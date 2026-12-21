//! IMAP (read, save drafts) and SMTP (send) straight to the person's own mail server.
//!
//! - TLS always: IMAP on implicit TLS (993), SMTP on implicit TLS (465) or STARTTLS that must succeed (587).
//!   The OS certificate store is used (native-tls), so company certificates work.
//! - Messages are fetched with BODY.PEEK, so listing never marks anything read; opening one marks it read,
//!   like any mail program.
//! - Only the text of a message is returned. HTML is never rendered, so remote images and tracking pixels
//!   are never loaded.
//! - The SMTP greeting names this computer as `[127.0.0.1]`, never its hostname.

use std::time::Duration;

use async_imap::types::{Flag, NameAttribute};
use futures::TryStreamExt;
use lettre::message::header::ContentType;
use lettre::message::Mailbox;
use lettre::transport::smtp::authentication::Credentials;
use lettre::transport::smtp::extension::ClientId;
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};
use mail_parser::{Address, HeaderValue, MessageParser};
use serde::{Deserialize, Serialize};
use tokio::net::TcpStream;

use super::store::{EmailAccount, SmtpTls};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
const COMMAND_TIMEOUT: Duration = Duration::from_secs(60);

/// A failure the app can explain: `code` picks the sentence shown, `detail` is the server's own words.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct CommsError {
    pub code: &'static str,
    pub detail: String,
}

impl CommsError {
    pub fn new(code: &'static str, detail: impl std::fmt::Display) -> Self {
        Self { code, detail: detail.to_string() }
    }
}

impl std::fmt::Display for CommsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.detail)
    }
}

pub type Result<T> = std::result::Result<T, CommsError>;

#[derive(Debug, Clone, Serialize)]
pub struct MessageSummary {
    pub uid: u32,
    pub from_name: String,
    pub from_address: String,
    pub subject: String,
    /// seconds since 1970, UTC; 0 when unknown
    pub date: i64,
    pub seen: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Inbox {
    pub total: u32,
    pub unseen: u32,
    /// newest first
    pub messages: Vec<MessageSummary>,
}

#[derive(Debug, Clone, Serialize)]
pub struct FullMessage {
    pub uid: u32,
    pub from_name: String,
    pub from_address: String,
    /// where a reply goes: Reply-To when the sender set one, else From
    pub reply_to: String,
    pub to: Vec<String>,
    pub cc: Vec<String>,
    pub subject: String,
    pub date: i64,
    pub message_id: Option<String>,
    pub references: Vec<String>,
    /// plain text (HTML-only messages are converted to text)
    pub text: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Draft {
    pub to: Vec<String>,
    #[serde(default)]
    pub cc: Vec<String>,
    pub subject: String,
    pub body: String,
    #[serde(default)]
    pub in_reply_to: Option<String>,
    #[serde(default)]
    pub references: Vec<String>,
}

// ------------------------------------------------------------------------------------------------ IMAP

type Stream = tokio_native_tls::TlsStream<TcpStream>;
type Session = async_imap::Session<Stream>;

async fn timed<T, E: std::fmt::Display>(
    what: &'static str,
    fut: impl std::future::Future<Output = std::result::Result<T, E>>,
) -> Result<T> {
    match tokio::time::timeout(COMMAND_TIMEOUT, fut).await {
        Ok(Ok(v)) => Ok(v),
        Ok(Err(e)) => Err(CommsError::new("server", format!("{what}: {e}"))),
        Err(_) => Err(CommsError::new("timeout", what)),
    }
}

async fn tls_connect(host: &str, port: u16) -> Result<Stream> {
    let tcp = tokio::time::timeout(CONNECT_TIMEOUT, TcpStream::connect((host, port)))
        .await
        .map_err(|_| CommsError::new("connect", format!("{host}:{port} did not answer")))?
        .map_err(|e| CommsError::new("connect", format!("{host}:{port}: {e}")))?;
    let tls = native_tls::TlsConnector::new().map_err(|e| CommsError::new("tls", e))?;
    tokio::time::timeout(CONNECT_TIMEOUT, tokio_native_tls::TlsConnector::from(tls).connect(host, tcp))
        .await
        .map_err(|_| CommsError::new("tls", format!("{host}:{port}: no secure connection")))?
        .map_err(|e| CommsError::new("tls", format!("{host}:{port}: {e}")))
}

pub async fn imap_login(acc: &EmailAccount, password: &str) -> Result<Session> {
    let stream = tls_connect(&acc.imap_host, acc.imap_port).await?;
    let mut client = async_imap::Client::new(stream);
    match tokio::time::timeout(CONNECT_TIMEOUT, client.read_response()).await {
        Ok(Some(Ok(_))) => {}
        Ok(Some(Err(e))) => return Err(CommsError::new("connect", format!("greeting: {e}"))),
        Ok(None) | Err(_) => return Err(CommsError::new("connect", "the mail server sent no greeting")),
    }
    match tokio::time::timeout(COMMAND_TIMEOUT, client.login(&acc.username, password)).await {
        Ok(Ok(s)) => Ok(s),
        Ok(Err((e, _))) => Err(CommsError::new("auth", e)),
        Err(_) => Err(CommsError::new("timeout", "login")),
    }
}

async fn logout(mut s: Session) {
    let _ = tokio::time::timeout(Duration::from_secs(5), s.logout()).await;
}

fn first_addr(a: Option<&Address>) -> (String, String) {
    a.and_then(|a| a.first())
        .map(|x| (x.name().unwrap_or_default().to_string(), x.address().unwrap_or_default().to_string()))
        .unwrap_or_default()
}

fn all_addrs(a: Option<&Address>) -> Vec<String> {
    let Some(a) = a else { return vec![] };
    a.iter()
        .filter_map(|x| {
            let addr = x.address()?;
            Some(match x.name() {
                Some(n) if !n.is_empty() => format!("{n} <{addr}>"),
                _ => addr.to_string(),
            })
        })
        .collect()
}

fn header_list(v: &HeaderValue) -> Vec<String> {
    match v {
        HeaderValue::Text(t) => vec![t.to_string()],
        HeaderValue::TextList(l) => l.iter().map(|t| t.to_string()).collect(),
        _ => vec![],
    }
}

/// Message ids travel without angle brackets in mail-parser and with them in headers.
fn bracket(id: &str) -> String {
    let id = id.trim().trim_start_matches('<').trim_end_matches('>');
    format!("<{id}>")
}

fn summary(uid: u32, seen: bool, header: &[u8], internal_date: i64) -> MessageSummary {
    let parsed = MessageParser::default().parse_headers(header);
    let (from_name, from_address, subject, date) = match &parsed {
        Some(m) => {
            let (n, a) = first_addr(m.from());
            let date = m.date().map(|d| d.to_timestamp()).unwrap_or(internal_date);
            (n, a, m.subject().unwrap_or_default().to_string(), date)
        }
        None => Default::default(),
    };
    MessageSummary { uid, from_name, from_address, subject, date, seen }
}

/// The newest `limit` messages of INBOX, newest first, without marking any of them read.
pub async fn inbox(acc: &EmailAccount, password: &str, limit: u32) -> Result<Inbox> {
    let mut s = imap_login(acc, password).await?;
    let out = async {
        let mbox = timed("select INBOX", s.select("INBOX")).await?;
        let total = mbox.exists;
        let unseen = timed("search unseen", s.search("UNSEEN")).await?.len() as u32;
        let mut messages = Vec::new();
        if total > 0 {
            let first = total.saturating_sub(limit.max(1) - 1).max(1);
            let range = format!("{first}:{total}");
            let fetches: Vec<_> = timed("fetch", async {
                s.fetch(&range, "(UID FLAGS INTERNALDATE BODY.PEEK[HEADER])").await?.try_collect::<Vec<_>>().await
            })
            .await?;
            for f in &fetches {
                let Some(uid) = f.uid else { continue };
                let seen = f.flags().any(|fl| matches!(fl, Flag::Seen));
                let idate = f.internal_date().map(|d| d.timestamp()).unwrap_or(0);
                messages.push(summary(uid, seen, f.header().unwrap_or_default(), idate));
            }
            messages.sort_by(|a, b| b.uid.cmp(&a.uid));
        }
        Ok(Inbox { total, unseen, messages })
    }
    .await;
    logout(s).await;
    out
}

/// One message of INBOX, as text; marks it read.
pub async fn message(acc: &EmailAccount, password: &str, uid: u32) -> Result<FullMessage> {
    let mut s = imap_login(acc, password).await?;
    let out = async {
        timed("select INBOX", s.select("INBOX")).await?;
        let fetches: Vec<_> = timed("fetch", async {
            s.uid_fetch(uid.to_string(), "(UID BODY.PEEK[])").await?.try_collect::<Vec<_>>().await
        })
        .await?;
        let raw = fetches
            .iter()
            .find_map(|f| f.body())
            .ok_or_else(|| CommsError::new("gone", format!("message {uid} is no longer in the inbox")))?;
        let m = MessageParser::default()
            .parse(raw)
            .ok_or_else(|| CommsError::new("parse", "the message could not be read"))?;
        let (from_name, from_address) = first_addr(m.from());
        let reply_to = all_addrs(m.reply_to()).into_iter().next().unwrap_or_else(|| {
            if from_name.is_empty() { from_address.clone() } else { format!("{from_name} <{from_address}>") }
        });
        let full = FullMessage {
            uid,
            from_name,
            from_address,
            reply_to,
            to: all_addrs(m.to()),
            cc: all_addrs(m.cc()),
            subject: m.subject().unwrap_or_default().to_string(),
            date: m.date().map(|d| d.to_timestamp()).unwrap_or(0),
            message_id: m.message_id().map(bracket),
            references: header_list(m.references()).iter().map(|r| bracket(r)).collect(),
            // mail travels with CRLF line ends; the app shows and quotes plain lines
            text: m.body_text(0).map(|t| t.replace("\r\n", "\n")).unwrap_or_default(),
        };
        // Opening it is reading it. A failure here is not worth losing the message over.
        if let Ok(st) = s.uid_store(uid.to_string(), "+FLAGS (\\Seen)").await {
            let _ = st.try_collect::<Vec<_>>().await;
        }
        Ok(full)
    }
    .await;
    logout(s).await;
    out
}

/// Fallback names for servers that do not mark special folders (RFC 6154), most common first.
const DRAFT_NAMES: &[&str] = &["Drafts", "[Gmail]/Drafts", "INBOX.Drafts", "INBOX/Drafts", "Draft", "Черновики"];
const SENT_NAMES: &[&str] = &[
    "Sent", "[Gmail]/Sent Mail", "Sent Items", "Sent Messages", "INBOX.Sent", "INBOX/Sent", "Отправленные",
];

#[derive(Clone, Copy)]
enum Special {
    Drafts,
    Sent,
}

async fn find_folder(s: &mut Session, which: Special) -> Result<Option<String>> {
    let names: Vec<_> = timed("list folders", async { s.list(Some(""), Some("*")).await?.try_collect::<Vec<_>>().await })
        .await?;
    let marked = names.iter().find(|n| {
        n.attributes().iter().any(|a| match which {
            Special::Drafts => matches!(a, NameAttribute::Drafts),
            Special::Sent => matches!(a, NameAttribute::Sent),
        })
    });
    if let Some(n) = marked {
        return Ok(Some(n.name().to_string()));
    }
    let wanted = match which {
        Special::Drafts => DRAFT_NAMES,
        Special::Sent => SENT_NAMES,
    };
    Ok(wanted
        .iter()
        .find_map(|w| names.iter().find(|n| n.name().eq_ignore_ascii_case(w)).map(|n| n.name().to_string())))
}

// ------------------------------------------------------------------------------------------------ compose

fn mailbox(s: &str) -> Result<Mailbox> {
    s.trim().parse::<Mailbox>().map_err(|e| CommsError::new("address", format!("{s}: {e}")))
}

fn new_message_id(from: &str) -> String {
    let domain = from.rsplit('@').next().filter(|d| !d.is_empty() && !d.contains('>')).unwrap_or("localhost");
    format!("<{}@{}>", uuid::Uuid::new_v4(), domain.trim())
}

/// The MIME message for a draft or a send. Plain text, UTF-8.
pub fn build(acc: &EmailAccount, d: &Draft, message_id: &str) -> Result<Message> {
    if d.to.iter().all(|t| t.trim().is_empty()) {
        return Err(CommsError::new("address", "no recipient"));
    }
    let from = if acc.name.trim().is_empty() || acc.name == acc.address {
        mailbox(&acc.address)?
    } else {
        Mailbox::new(Some(acc.name.clone()), acc.address.parse().map_err(|e| CommsError::new("address", e))?)
    };
    let mut b = Message::builder().from(from).subject(d.subject.clone()).message_id(Some(message_id.to_string()));
    for t in d.to.iter().filter(|t| !t.trim().is_empty()) {
        b = b.to(mailbox(t)?);
    }
    for c in d.cc.iter().filter(|c| !c.trim().is_empty()) {
        b = b.cc(mailbox(c)?);
    }
    if let Some(r) = d.in_reply_to.as_deref().filter(|r| !r.trim().is_empty()) {
        b = b.in_reply_to(bracket(r));
    }
    if !d.references.is_empty() {
        b = b.references(d.references.iter().map(|r| bracket(r)).collect::<Vec<_>>().join(" "));
    }
    b.header(ContentType::TEXT_PLAIN).body(d.body.clone()).map_err(|e| CommsError::new("compose", e))
}

/// Puts the draft into the account's own Drafts folder, where any mail program (and the phone) sees it.
pub async fn save_draft(acc: &EmailAccount, password: &str, d: &Draft) -> Result<()> {
    let msg = build(acc, d, &new_message_id(&acc.address))?;
    let mut s = imap_login(acc, password).await?;
    let out = async {
        let folder = find_folder(&mut s, Special::Drafts)
            .await?
            .ok_or_else(|| CommsError::new("no_drafts", "this mailbox has no Drafts folder"))?;
        timed("save draft", s.append(&folder, Some("(\\Draft \\Seen)"), None, msg.formatted())).await?;
        Ok(())
    }
    .await;
    logout(s).await;
    out
}

fn smtp(acc: &EmailAccount, password: &str) -> Result<AsyncSmtpTransport<Tokio1Executor>> {
    let b = match acc.smtp_tls {
        SmtpTls::Implicit => AsyncSmtpTransport::<Tokio1Executor>::relay(&acc.smtp_host),
        SmtpTls::Starttls => AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(&acc.smtp_host),
    }
    .map_err(|e| CommsError::new("tls", e))?;
    Ok(b.port(acc.smtp_port)
        .credentials(Credentials::new(acc.username.clone(), password.to_string()))
        .hello_name(ClientId::Ipv4(std::net::Ipv4Addr::LOCALHOST))
        .timeout(Some(COMMAND_TIMEOUT))
        .build())
}

/// Checks the SMTP login without sending anything.
pub async fn smtp_check(acc: &EmailAccount, password: &str) -> Result<()> {
    match smtp(acc, password)?.test_connection().await {
        Ok(true) => Ok(()),
        Ok(false) => Err(CommsError::new("connect", format!("{} did not accept the connection", acc.smtp_host))),
        Err(e) if e.is_permanent() => Err(CommsError::new("auth", e)),
        Err(e) => Err(CommsError::new("connect", e)),
    }
}

/// Sends the message, then makes sure a copy is in the Sent folder: Gmail and some others file it
/// themselves; for the rest it is added here, so the person finds it there as with any mail program.
pub async fn send(acc: &EmailAccount, password: &str, d: &Draft) -> Result<()> {
    let id = new_message_id(&acc.address);
    let msg = build(acc, d, &id)?;
    let raw = msg.formatted();
    smtp(acc, password)?.send(msg).await.map_err(|e| {
        if e.is_permanent() { CommsError::new("send", e) } else { CommsError::new("connect", e) }
    })?;
    // The message is out; a problem filing the copy must not look like a failed send.
    if let Err(e) = file_sent_copy(acc, password, &id, raw).await {
        log::warn!("[comms] sent, but the copy was not filed in Sent: {e}");
    }
    Ok(())
}

async fn file_sent_copy(acc: &EmailAccount, password: &str, id: &str, raw: Vec<u8>) -> Result<()> {
    tokio::time::sleep(Duration::from_secs(2)).await;
    let mut s = imap_login(acc, password).await?;
    let out = async {
        let Some(folder) = find_folder(&mut s, Special::Sent).await? else { return Ok(()) };
        timed("select Sent", s.select(&folder)).await?;
        let found = timed("search Sent", s.uid_search(format!("HEADER Message-ID \"{id}\""))).await?;
        if found.is_empty() {
            timed("file in Sent", s.append(&folder, Some("(\\Seen)"), None, raw)).await?;
        }
        Ok(())
    }
    .await;
    logout(s).await;
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn acc() -> EmailAccount {
        EmailAccount {
            id: "a".into(),
            name: "Анна".into(),
            address: "anna@example.com".into(),
            username: "anna@example.com".into(),
            imap_host: "imap.example.com".into(),
            imap_port: 993,
            smtp_host: "smtp.example.com".into(),
            smtp_port: 465,
            smtp_tls: SmtpTls::Implicit,
            provider: None,
            created_at: 0,
        }
    }

    #[test]
    fn a_reply_carries_the_thread_headers_and_utf8() {
        let d = Draft {
            to: vec!["Boris <boris@example.org>".into()],
            cc: vec![],
            subject: "Re: Встреча".into(),
            body: "Добрый день! Да, в пятницу удобно.".into(),
            in_reply_to: Some("abc@example.org".into()),
            references: vec!["<root@example.org>".into(), "abc@example.org".into()],
        };
        let raw = String::from_utf8(build(&acc(), &d, "<id1@example.com>").unwrap().formatted()).unwrap();
        assert!(raw.contains("In-Reply-To: <abc@example.org>"), "{raw}");
        assert!(raw.contains("References: <root@example.org> <abc@example.org>"), "{raw}");
        assert!(raw.contains("Message-ID: <id1@example.com>"), "{raw}");
        assert!(raw.contains("To: Boris <boris@example.org>"), "{raw}");
        // round trip through the parser the inbox uses
        let m = MessageParser::default().parse(raw.as_bytes()).unwrap();
        assert_eq!(m.subject(), Some("Re: Встреча"));
        assert_eq!(m.body_text(0).unwrap().trim(), "Добрый день! Да, в пятницу удобно.");
        assert_eq!(first_addr(m.from()), ("Анна".into(), "anna@example.com".into()));
    }

    #[test]
    fn no_recipient_or_a_bad_address_is_refused() {
        let mut d = Draft { to: vec![" ".into()], cc: vec![], subject: "x".into(), body: "y".into(), in_reply_to: None, references: vec![] };
        assert_eq!(build(&acc(), &d, "<i@x>").unwrap_err().code, "address");
        d.to = vec!["not an address".into()];
        assert_eq!(build(&acc(), &d, "<i@x>").unwrap_err().code, "address");
    }

    #[test]
    fn message_ids_get_brackets_once() {
        assert_eq!(bracket("a@b"), "<a@b>");
        assert_eq!(bracket(" <a@b> "), "<a@b>");
        assert!(new_message_id("anna@example.com").ends_with("@example.com>"));
    }

    /// Against a real mail server over TLS. Run with
    /// `BW_TEST_MAIL=host:imap_port:smtp_port:user:password cargo test -- --ignored live_mailbox`
    /// (BW_TEST_MAIL_ADDRESS when the login is not the address)
    /// (and SSL_CERT_FILE for a test server's own certificate). The server needs folders it can CREATE.
    #[tokio::test]
    #[ignore]
    async fn live_mailbox_round_trip() {
        let spec = std::env::var("BW_TEST_MAIL").expect("BW_TEST_MAIL=host:imap:smtp:user:password");
        let p: Vec<&str> = spec.splitn(5, ':').collect();
        let mut a = acc();
        a.imap_host = p[0].into();
        a.smtp_host = p[0].into();
        a.imap_port = p[1].parse().unwrap();
        a.smtp_port = p[2].parse().unwrap();
        a.username = p[3].into();
        a.address = std::env::var("BW_TEST_MAIL_ADDRESS").unwrap_or_else(|_| p[3].into());
        let pw = p[4];

        // wrong passwords are told apart from unreachable servers
        assert_eq!(imap_login(&a, "wrong").await.err().map(|e| e.code), Some("auth"));
        assert_eq!(smtp_check(&a, "wrong").await.err().map(|e| e.code), Some("auth"));
        smtp_check(&a, pw).await.unwrap();

        // a mailbox without special-use flags: the fallback names find these
        let mut s = imap_login(&a, pw).await.unwrap();
        let _ = s.create("Drafts").await;
        let _ = s.create("Sent").await;
        logout(s).await;

        let before = inbox(&a, pw, 40).await.unwrap().total;
        let d = Draft {
            to: vec![a.address.clone()],
            cc: vec![],
            subject: "Проверка связи".into(),
            body: "Тело письма.\nВторая строка.".into(),
            in_reply_to: None,
            references: vec![],
        };
        send(&a, pw, &d).await.unwrap();

        let mut got = None;
        for _ in 0..20 {
            let box_ = inbox(&a, pw, 40).await.unwrap();
            if box_.total > before {
                got = Some(box_);
                break;
            }
            tokio::time::sleep(Duration::from_millis(500)).await;
        }
        let box_ = got.expect("the sent message arrived");
        let top = &box_.messages[0];
        assert_eq!(top.subject, "Проверка связи");
        assert!(!top.seen, "listing does not mark it read");
        assert!(box_.unseen >= 1);

        let full = message(&a, pw, top.uid).await.unwrap();
        assert_eq!(full.text.trim(), "Тело письма.\nВторая строка.");
        assert!(full.message_id.is_some());
        let again = inbox(&a, pw, 40).await.unwrap();
        assert!(again.messages.iter().find(|m| m.uid == top.uid).unwrap().seen, "opening marks it read");

        // the copy in Sent, and a reply saved as a draft (threaded on the message)
        let reply = Draft {
            to: vec![full.reply_to.clone()],
            cc: vec![],
            subject: "Re: Проверка связи".into(),
            body: "Ответ.".into(),
            in_reply_to: full.message_id.clone(),
            references: vec![full.message_id.clone().unwrap()],
        };
        save_draft(&a, pw, &reply).await.unwrap();
        let mut s = imap_login(&a, pw).await.unwrap();
        assert!(s.select("Sent").await.unwrap().exists >= 1, "a copy was filed in Sent");
        let drafts = s.select("Drafts").await.unwrap().exists;
        assert!(drafts >= 1, "the draft is in Drafts");
        let raw: Vec<_> = s.fetch(drafts.to_string(), "(FLAGS BODY.PEEK[])").await.unwrap().try_collect().await.unwrap();
        assert!(raw[0].flags().any(|f| matches!(f, Flag::Draft)));
        let text = String::from_utf8_lossy(raw[0].body().unwrap()).to_string();
        assert!(text.contains(&format!("In-Reply-To: {}", full.message_id.unwrap())), "{text}");
        logout(s).await;
    }

    #[test]
    fn listing_reads_sender_subject_and_date_from_headers() {
        let h = b"From: =?UTF-8?B?0JHQvtGA0LjRgQ==?= <boris@example.org>\r\nSubject: Hello\r\nDate: Mon, 21 Dec 2026 10:00:00 +0000\r\n\r\n";
        let s = summary(7, false, h, 0);
        assert_eq!((s.uid, s.from_name.as_str(), s.from_address.as_str(), s.subject.as_str()), (7, "Борис", "boris@example.org", "Hello"));
        assert_eq!(s.date, 1_797_847_200);
    }
}
