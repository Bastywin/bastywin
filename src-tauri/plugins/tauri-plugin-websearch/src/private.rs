//! Private web search: every request goes through Tor.
//!
//! One question is sent at the same time to several search engines with different indexes, each over its own
//! Tor circuit, and their answers are merged. The person chooses which ones (Settings -> Web search); all are on
//! unless they turn some off:
//!
//! - DuckDuckGo, at its own onion address (results from Bing and DuckDuckGo's own sources),
//! - Startpage, at its own onion address (results from Google),
//! - Bing, over a Tor exit (its own ranking, SafeSearch off),
//! - Exa (its own index), over a Tor exit,
//! - and, when the person asks for it, Ahmia (an index of .onion sites), at its own onion address.
//!
//! Engines tried 12-21 and left out because they turn Tor away (captcha, 403/429, or a script-only page):
//! Qwant, Brave, Yandex, Mojeek, Yahoo, Ecosia, MetaGer, Presearch, Yep, Swisscows, Marginalia.
//!
//! None of them sees this computer's address or location. No engine is relied on alone: one that is slow,
//! blocked or out of order is simply left out of that answer. Results that several engines agree on rank
//! first (reciprocal rank fusion). Nothing is filtered by topic: SafeSearch is off where an engine has one.
//! Search words never reach the log (engine errors are logged without their request address).
//!
//! Reading a page (`fetch`) also goes through Tor. Some sites turn Tor away (Yandex, 2GIS, Habr answer 403);
//! the owner's rule of 12-22: such a page is then read directly from this computer, without asking, and the
//! site sees its address. Searches never leave Tor. A person who wants to be asked first turns on "Warn me when a
//! site turns Tor away" (the app then calls with `direct = false`): Exa's copy of the page is tried, still over
//! Tor, and the error names [`TURNED_AWAY`] so the app can ask.

use std::collections::HashMap;
use std::time::Duration;

use async_trait::async_trait;
use regex::Regex;
use std::sync::OnceLock;

use crate::provider::{bound_text, ExaProvider, FetchedPage, PageLink, SearchProvider, SearchResult};
use crate::tor;

const DDG_ONION: &str = "https://duckduckgogg42xjoc72x3sjasowoarfbgcmvfimaftt6twagswzczad.onion/html/";
const STARTPAGE_ONION: &str = "http://startpagel6srwcjlue4zgq3zevrujfaow726kjytqbbjyrswwmjzcqd.onion/sp/search";
const BING: &str = "https://www.bing.com/search";
const AHMIA_ONION: &str = "http://juhanurmihxlp77nkq76byazcldy2hlmovfu2epvl5ankdibsot4csyd.onion/";
/// Tor Browser's own User-Agent, so the requests look like those of any Tor Browser user.
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; rv:140.0) Gecko/20100101 Firefox/140.0";
/// How long a search waits for a Tor that is still connecting (the very first start takes longest).
const TOR_WAIT: Duration = Duration::from_secs(90);
/// How long a page read waits for Tor when it may be read directly instead.
const TOR_WAIT_DIRECT: Duration = Duration::from_secs(20);
/// Engines that have not answered by then are left out (onion services are slower than the open web).
const ENGINE_TIMEOUT: Duration = Duration::from_secs(25);
const FETCH_TIMEOUT: Duration = Duration::from_secs(40);
/// A page larger than this is cut (we read text, and only the start of it is ever used).
const FETCH_MAX_BYTES: usize = 4 * 1024 * 1024;
const SNIPPET_MAX: usize = 400;
const RRF_K: f64 = 60.0;

/// The engines a person can choose between, by the ids the app's settings use.
pub const ENGINES: [&str; 4] = ["duckduckgo", "startpage", "bing", "exa"];

pub struct PrivateProvider {
    /// Also search .onion sites (Ahmia).
    onion: bool,
    /// Which of [`ENGINES`] to ask.
    engines: Vec<&'static str>,
    /// A page that turns Tor away (or Tor not running) is read directly from this computer.
    direct: bool,
}

/// In the error of a page that Tor could not read when reading it directly was not allowed: the app asks the
/// person, then calls again with `direct = true`.
pub const TURNED_AWAY: &str = "TOR_TURNED_AWAY";

impl PrivateProvider {
    pub fn new() -> Self {
        Self::with_options(false, None)
    }

    pub fn with_onion(onion: bool) -> Self {
        Self::with_options(onion, None)
    }

    /// `engines`: ids from [`ENGINES`]; unknown ids are ignored, and none (or none known) means all of them, so a
    /// search is never sent to nobody.
    pub fn with_options(onion: bool, engines: Option<Vec<String>>) -> Self {
        let chosen: Vec<&'static str> = ENGINES
            .iter()
            .copied()
            .filter(|e| engines.as_ref().map_or(true, |list| list.iter().any(|x| x == e)))
            .collect();
        Self { onion, engines: if chosen.is_empty() { ENGINES.to_vec() } else { chosen }, direct: true }
    }

    /// Whether a page that Tor cannot read may be read directly (default: yes).
    pub fn with_direct(mut self, direct: bool) -> Self {
        self.direct = direct;
        self
    }

    fn uses(&self, engine: &str) -> bool {
        self.engines.contains(&engine)
    }

    /// Every engine at once through Tor's SOCKS port `port`, merged.
    pub async fn search_with_port(&self, port: u16, query: &str, count: u32) -> Result<Vec<SearchResult>, String> {
        use tokio::time::timeout;
        // an engine that is not chosen is never contacted
        macro_rules! when {
            ($on:expr, $fut:expr) => {
                async { if $on { Some(timeout(ENGINE_TIMEOUT, $fut).await) } else { None } }
            };
        }
        let (d, s, b, e, a) = tokio::join!(
            when!(self.uses("duckduckgo"), ddg(port, query)),
            when!(self.uses("startpage"), startpage(port, query)),
            when!(self.uses("bing"), bing(port, query)),
            when!(self.uses("exa"), exa(port, query, 10)),
            when!(self.onion, ahmia(port, query)),
        );
        let mut lists = vec![];
        let mut failures = vec![];
        let answers = [("DuckDuckGo", d), ("Startpage", s), ("Bing", b), ("Exa", e), ("Ahmia", a)];
        for (name, r) in answers.into_iter().filter_map(|(n, r)| r.map(|r| (n, r))) {
            match r {
                Ok(Ok(list)) if !list.is_empty() => lists.push(list),
                Ok(Ok(_)) => failures.push(format!("{name}: no results")),
                Ok(Err(why)) => failures.push(why),
                Err(_) => failures.push(format!("{name}: no answer in {}s", ENGINE_TIMEOUT.as_secs())),
            }
        }
        if !failures.is_empty() {
            log::info!("[private search] left out: {}", strip_urls(failures.join("; ")));
        }
        if lists.is_empty() {
            if failures.iter().all(|f| f.ends_with("no results")) {
                return Ok(vec![]);
            }
            return Err(strip_urls(format!("search_failed: {}", failures.join("; "))));
        }
        Ok(fuse(lists, count as usize))
    }
}

impl Default for PrivateProvider {
    fn default() -> Self {
        Self::new()
    }
}

/// An HTTP client whose every connection goes through Tor on a circuit of its own.
fn tor_client(port: u16, timeout: Duration) -> Result<reqwest::Client, String> {
    let proxy = reqwest::Proxy::all(tor::isolated_proxy(port)).map_err(|e| format!("Tor proxy: {e}"))?;
    reqwest::Client::builder()
        .proxy(proxy)
        .timeout(timeout)
        .connect_timeout(timeout)
        .user_agent(USER_AGENT)
        // browsers speak HTTP/2; DuckDuckGo answers HTTP/1.1 requests with a robot check
        .http2_adaptive_window(true)
        .redirect(reqwest::redirect::Policy::limited(5))
        .build()
        .map_err(|e| format!("Tor client: {e}"))
}

async fn get_text(client: &reqwest::Client, url: reqwest::Url, engine: &str) -> Result<String, String> {
    let resp = client
        .get(url)
        .header("accept", "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8")
        .header("accept-language", "en-US,en;q=0.5")
        .send()
        .await
        .map_err(|e| format!("{engine}: {}", e.without_url()))?;
    let status = resp.status();
    let body = resp.text().await.map_err(|e| format!("{engine}: {}", e.without_url()))?;
    if !status.is_success() {
        return Err(format!("{engine}: HTTP {}", status.as_u16()));
    }
    Ok(body)
}

async fn ddg(port: u16, query: &str) -> Result<Vec<SearchResult>, String> {
    let client = tor_client(port, ENGINE_TIMEOUT)?;
    // kp=-2: SafeSearch off
    let url = reqwest::Url::parse_with_params(DDG_ONION, &[("q", query), ("kp", "-2")]).map_err(|e| e.to_string())?;
    parse_ddg(&get_text(&client, url, "DuckDuckGo").await?)
}

async fn startpage(port: u16, query: &str) -> Result<Vec<SearchResult>, String> {
    let client = tor_client(port, ENGINE_TIMEOUT)?;
    // qadf=none: family filter off
    let url = reqwest::Url::parse_with_params(STARTPAGE_ONION, &[("query", query), ("qadf", "none")])
        .map_err(|e| e.to_string())?;
    parse_startpage(&get_text(&client, url, "Startpage").await?)
}

/// Bing over a Tor exit. Its market follows the question's script (Cyrillic -> Russian), otherwise Bing picks
/// the exit's country. Bing sometimes answers suspected robots with unrelated pages; results that share no word
/// with the question are dropped.
async fn bing(port: u16, query: &str) -> Result<Vec<SearchResult>, String> {
    let client = tor_client(port, ENGINE_TIMEOUT)?;
    let cyrillic = query.chars().any(|c| ('\u{0400}'..='\u{04FF}').contains(&c));
    let (mkt, lang) = if cyrillic { ("ru-RU", "ru") } else { ("en-US", "en") };
    // adlt=off: SafeSearch off
    let url = reqwest::Url::parse_with_params(BING, &[("q", query), ("adlt", "off"), ("mkt", mkt), ("setlang", lang)])
        .map_err(|e| e.to_string())?;
    Ok(on_topic(parse_bing(&get_text(&client, url, "Bing").await?)?, query))
}

/// Keeps results whose title or snippet shares at least one word (3+ letters) with the question.
pub fn on_topic(results: Vec<SearchResult>, query: &str) -> Vec<SearchResult> {
    let words: Vec<String> = query
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.chars().count() >= 3)
        .map(|w| w.to_lowercase())
        .collect();
    if words.is_empty() {
        return results;
    }
    results
        .into_iter()
        .filter(|r| {
            let text = format!("{} {} {}", r.title, r.snippet, r.url).to_lowercase();
            words.iter().any(|w| text.contains(w.as_str()))
        })
        .collect()
}

async fn exa(port: u16, query: &str, count: u32) -> Result<Vec<SearchResult>, String> {
    ExaProvider::with_client(tor_client(port, ENGINE_TIMEOUT)?).search(query, count).await.map_err(strip_urls)
}

/// Ahmia wants a token from its front page with every search (against scripted floods): two requests.
async fn ahmia(port: u16, query: &str) -> Result<Vec<SearchResult>, String> {
    let client = tor_client(port, ENGINE_TIMEOUT)?;
    let base = reqwest::Url::parse(AHMIA_ONION).expect("valid Ahmia url");
    let home = get_text(&client, base.clone(), "Ahmia").await?;
    let mut params = vec![("q".to_string(), query.to_string())];
    if let Some(c) = re(r#"<input type="hidden" name="([^"]+)" value="([^"]*)""#).captures(&home) {
        params.push((c[1].to_string(), c[2].to_string()));
    }
    let url = reqwest::Url::parse_with_params(base.join("search/").expect("path").as_str(), &params)
        .map_err(|e| e.to_string())?;
    parse_ahmia(&get_text(&client, url, "Ahmia").await?)
}

/// An error message without any address in it (the address would carry the search words into the log).
fn strip_urls(e: String) -> String {
    re(r"\(?https?://\S+").replace_all(&e, "(address left out)").into_owned()
}

#[async_trait]
impl SearchProvider for PrivateProvider {
    async fn search(&self, query: &str, count: u32) -> Result<Vec<SearchResult>, String> {
        let port = tor::ready_port(TOR_WAIT).await?;
        self.search_with_port(port, query, count).await
    }

    async fn fetch(&self, url: &str) -> Result<FetchedPage, String> {
        // reading directly is the fallback anyway, so Tor still starting is not waited on as long
        let port = tor::ready_port(if self.direct { TOR_WAIT_DIRECT } else { TOR_WAIT }).await;
        fetch_page(port, url, self.direct).await
    }
}

/// A page through Tor; when Tor turns it away (or is not running): directly from this computer if `direct`, then
/// Exa's copy over Tor. Without `direct`, a failure names [`TURNED_AWAY`].
/// Marks a page that only says "moved, go here" (`<meta http-equiv="refresh" content="0; url=...">`): the reader
/// goes on to that address, as it does for an HTTP redirect.
const MOVED: &str = "PAGE_MOVED_TO ";
/// Hops to follow such pages (each one vetted and read like the first).
const MOVED_HOPS: usize = 3;

pub async fn fetch_page(port: Result<u16, String>, url: &str, direct: bool) -> Result<FetchedPage, String> {
    let mut at = url.to_string();
    for _ in 0..=MOVED_HOPS {
        match fetch_page_once(port.clone(), &at, direct).await {
            Err(e) if e.starts_with(MOVED) => {
                log::info!("[private fetch] the page says it moved; following it");
                at = e[MOVED.len()..].to_string();
            }
            other => return other,
        }
    }
    Err("the page moved too many times".into())
}

async fn fetch_page_once(port: Result<u16, String>, url: &str, direct: bool) -> Result<FetchedPage, String> {
    let parsed = reqwest::Url::parse(url).map_err(|e| format!("invalid URL {url}: {e}"))?;
    refuse_local(&parsed)?;
    let why = match &port {
        Ok(port) => match fetch_through_tor(*port, parsed.clone()).await {
            Ok(page) => return Ok(page),
            // the page itself has nothing to read (or moved): another road would not change that
            Err(why) if is_content_problem(&why) || why.starts_with(MOVED) => return Err(why),
            Err(why) => why,
        },
        Err(e) => format!("Tor is not running: {e}"),
    };
    // a page built by JavaScript has no text when read directly either: Exa's copy may still have it
    let mut empty: Option<String> = None;
    if direct {
        match fetch_direct(parsed).await {
            Ok(page) => {
                log::info!("[private fetch] read directly ({})", strip_urls(why));
                return Ok(page);
            }
            Err(e) if e.starts_with(MOVED) => return Err(e),
            Err(e) if is_content_problem(&e) => empty = Some(e),
            Err(e) => log::info!("[private fetch] {} ; directly: {}", strip_urls(why.clone()), strip_urls(e)),
        }
    }
    let Ok(port) = port else {
        return Err(empty.unwrap_or_else(|| format!("{TURNED_AWAY}: {}", strip_urls(why))));
    };
    // Exa's copy of the page, still over Tor
    log::info!("[private fetch] {}; trying Exa's copy", strip_urls(why.clone()));
    let exa = ExaProvider::with_client(tor_client(port, FETCH_TIMEOUT)?);
    match exa.fetch(url).await {
        Ok(page) => Ok(page),
        Err(_) if empty.is_some() => Err(empty.unwrap_or_default()),
        Err(e) => {
            let msg = strip_urls(format!("{why}; Exa: {e}"));
            Err(if direct { msg } else { format!("{TURNED_AWAY}: {msg}") })
        }
    }
}

/// Tor already refuses local and private addresses; this answers clearly instead of with a SOCKS error.
fn refuse_local(url: &reqwest::Url) -> Result<(), String> {
    if !matches!(url.scheme(), "http" | "https") {
        return Err(format!("only http(s) pages can be read, got: {url}"));
    }
    let host = url.host_str().unwrap_or_default().trim_start_matches('[').trim_end_matches(']').to_ascii_lowercase();
    let local_name = host.is_empty() || host == "localhost" || host.ends_with(".localhost") || host.ends_with(".local");
    let private_ip = host.parse::<std::net::IpAddr>().map(|ip| !crate::provider::is_public_ip(ip)).unwrap_or(false);
    if local_name || private_ip {
        return Err(format!("refusing to read {url}: it is a local address"));
    }
    Ok(())
}

/// Errors about the page itself (not about the road to it).
fn is_content_problem(why: &str) -> bool {
    why.contains("not a text page") || why.contains("no readable text")
}

pub async fn fetch_through_tor(port: u16, url: reqwest::Url) -> Result<FetchedPage, String> {
    let client = tor_client(port, FETCH_TIMEOUT)?;
    let resp = client
        .get(url.clone())
        .header("accept", "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5")
        .header("accept-language", "en-US,en;q=0.5")
        .send()
        .await
        .map_err(|e| format!("reading the page over Tor: {}", e.without_url()))?;
    read_page(resp, url, "over Tor").await
}

/// The page read straight from this computer (the site sees its address): every hop vetted against local and
/// private addresses and pinned, as for the other providers' direct reads.
pub async fn fetch_direct(url: reqwest::Url) -> Result<FetchedPage, String> {
    let (end, resp) = crate::provider::get_direct(url.as_str(), "direct", Some(USER_AGENT)).await?;
    read_page(resp, end, "directly").await
}

async fn read_page(mut resp: reqwest::Response, url: reqwest::Url, via: &str) -> Result<FetchedPage, String> {
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("reading the page {via}: HTTP {}", status.as_u16()));
    }
    let kind = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("text/html")
        .to_ascii_lowercase();
    let mut bytes: Vec<u8> = vec![];
    while let Some(chunk) = resp.chunk().await.map_err(|e| format!("reading the page {via}: {}", e.without_url()))? {
        bytes.extend_from_slice(&chunk);
        if bytes.len() >= FETCH_MAX_BYTES {
            break;
        }
    }
    let body = decode_page(&bytes, &kind);
    // some sites label their HTML as a binary file (application/octet-stream): the page itself says what it is
    let head: String = body.trim_start().chars().take(64).collect::<String>().to_ascii_lowercase();
    let html = kind.contains("html") || head.starts_with("<!doctype html") || head.starts_with("<html");
    let links = if html { site_links(&body, &url) } else { vec![] };
    let (title, text) = if html || kind.contains("xml") {
        (html_title(&body), readable_text(&body))
    } else if kind.starts_with("text/") || kind.contains("json") {
        (String::new(), body.to_string())
    } else {
        return Err(format!("not a text page ({kind})"));
    };
    // a page that is only "this page has moved" with a refresh to the new address
    if html && text.trim().chars().count() < 600 {
        if let Some(to) = meta_refresh(&body, &url) {
            return Err(format!("{MOVED}{to}"));
        }
    }
    if text.trim().is_empty() {
        return Err("the page has no readable text".into());
    }
    let (content, truncated) = bound_text(&text);
    Ok(FetchedPage { url: url.to_string(), title, content, truncated, links })
}

/// The address a `<meta http-equiv="refresh">` sends the reader to within 10 seconds, if it is another http(s) page.
/// The page's text in its own character set: the header's, else its `<meta>` one. Older Russian sites write
/// windows-1251 or KOI8-R (baza.drom.ru, 12-24): read as UTF-8 every letter came out as "�".
pub fn decode_page(bytes: &[u8], content_type: &str) -> String {
    let label = charset_in(content_type).or_else(|| meta_charset(bytes));
    match label.and_then(|l| encoding_rs::Encoding::for_label(l.as_bytes())) {
        Some(enc) if enc != encoding_rs::UTF_8 => enc.decode(bytes).0.into_owned(),
        _ => String::from_utf8_lossy(bytes).into_owned(),
    }
}

/// The value after "charset=" in a header or a tag: `text/html; charset=windows-1251` -> windows-1251.
fn charset_in(s: &str) -> Option<String> {
    let lower = s.to_ascii_lowercase();
    let at = lower.find("charset=")?;
    let v = lower[at + 8..].trim_start_matches(['"', '\'', ' ']);
    let end = v.find(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ':' | '.'))).unwrap_or(v.len());
    (end > 0).then(|| v[..end].to_string())
}

/// `<meta charset="windows-1251">` or `<meta http-equiv="Content-Type" content="text/html; charset=koi8-r">` near the top.
fn meta_charset(bytes: &[u8]) -> Option<String> {
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(4096)]).to_ascii_lowercase();
    let mut at = 0;
    while let Some(i) = head[at..].find("<meta") {
        let start = at + i;
        let end = head[start..].find('>').map(|e| start + e).unwrap_or(head.len());
        if let Some(c) = charset_in(&head[start..end]) {
            return Some(c);
        }
        at = end;
    }
    None
}

pub fn meta_refresh(html: &str, base: &reqwest::Url) -> Option<reqwest::Url> {
    let tag = re(r#"(?is)<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*>"#).find(html)?.as_str().to_string();
    let content = re(r#"(?is)\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')"#).captures(&tag)?;
    let content = decode_entities(content.get(1).or(content.get(2))?.as_str());
    let c = re(r#"(?is)^\s*(\d+(?:\.\d+)?)\s*[;,]\s*(?:url\s*=\s*)?['"]?([^'"]+?)['"]?\s*$"#).captures(&content)?;
    if c[1].parse::<f64>().ok()? > 10.0 {
        return None;
    }
    let to = base.join(c[2].trim()).ok()?;
    (matches!(to.scheme(), "http" | "https") && to != *base).then_some(to)
}

/// Links to other pages of the same site, with their visible text: at most 80 pages, each once. A page linked several
/// times keeps all its links' words (a shop's card links its picture with no text, a "Суперцена −4%" badge and then
/// the product's name: with the first text only, a list's entries never found their own pages; it5 12-24, entero.ru).
pub fn site_links(html: &str, base: &reqwest::Url) -> Vec<PageLink> {
    let host = |u: &reqwest::Url| u.host_str().unwrap_or_default().trim_start_matches("www.").to_ascii_lowercase();
    let home = host(base);
    let mut seen: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    let mut out: Vec<PageLink> = vec![];
    for c in re(r#"(?is)<a\b[^>]*?href\s*=\s*["']([^"'#]+)[^"']*["'][^>]*>(.*?)</a>"#).captures_iter(&drop_invisible(html)) {
        let Ok(mut link) = base.join(decode_entities(&c[1]).trim()) else { continue };
        if !matches!(link.scheme(), "http" | "https") || host(&link) != home {
            continue;
        }
        link.set_fragment(None);
        let text = clean(&c[2]);
        // one entry per page: www. or not, trailing slash or not
        let key = |u: &reqwest::Url| format!("{}{}?{}", host(u), u.path().trim_end_matches('/'), u.query().unwrap_or(""));
        if key(&link) == key(base) {
            continue;
        }
        if let Some(&i) = seen.get(&key(&link)) {
            let had = &out[i].text;
            if !text.is_empty() && !had.to_lowercase().contains(&text.to_lowercase()) {
                let joined = if had.is_empty() { text } else { format!("{had} {text}") };
                out[i].text = joined.chars().take(280).collect();
            }
            continue;
        }
        if out.len() >= 400 {
            continue;
        }
        seen.insert(key(&link), out.len());
        // a card's whole text: its title, then the description, price and place the list's entry may be named by
        // (it11 12-25, Gumtree: "Ladies Reebok Paris Brand bicycle" is in the description, past 80 characters)
        out.push(PageLink { url: link.to_string(), text: text.chars().take(200).collect() });
    }
    keep_items_first(out, 80)
}

/// Past `max` links, a list's entries before its menu: the links that read most like an entry are kept - many words, a
/// number (a price), a page deep in the site - and returned in the page's order (it11 12-25: Gumtree's 29 ads came after
/// about 200 menu links, many of them deep category pages, and the list's rows kept the search page as their link).
fn keep_items_first(links: Vec<PageLink>, max: usize) -> Vec<PageLink> {
    if links.len() <= max {
        return links;
    }
    let score = |l: &PageLink| {
        let deep = reqwest::Url::parse(&l.url).ok().and_then(|u| u.path_segments().map(|s| s.filter(|x| !x.is_empty()).count())).unwrap_or(0) > 2;
        let words = l.text.split_whitespace().count().min(10);
        let number = if l.text.chars().any(|c| c.is_ascii_digit()) { 5 } else { 0 };
        words + number + if deep { 3 } else { 0 }
    };
    let mut order: Vec<(usize, usize)> = links.iter().enumerate().map(|(i, l)| (score(l), i)).collect();
    order.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
    let mut kept: Vec<usize> = order.into_iter().take(max).map(|(_, i)| i).collect();
    kept.sort_unstable();
    let mut links: Vec<Option<PageLink>> = links.into_iter().map(Some).collect();
    kept.into_iter().filter_map(|i| links[i].take()).collect()
}

/// The text a person would read on the page: no scripts, styles or markup.
pub fn readable_text(html: &str) -> String {
    let mut text = html2text::from_read(std::io::Cursor::new(drop_invisible(html)), 120);
    // link references and blank runs are noise to a model
    text = re(r"\[\d+\]").replace_all(&text, "").into_owned();
    re(r"\n{3,}").replace_all(text.trim(), "\n\n").into_owned()
}

fn drop_invisible(html: &str) -> String {
    re(r"(?is)<(script|style|noscript|svg|template)\b.*?</(script|style|noscript|svg|template)\s*>")
        .replace_all(html, "")
        .into_owned()
}

fn html_title(html: &str) -> String {
    re(r"(?is)<title[^>]*>(.*?)</title>").captures(html).map(|c| clean(&c[1])).unwrap_or_default()
}

fn re(pattern: &'static str) -> &'static Regex {
    static CACHE: OnceLock<std::sync::Mutex<HashMap<&'static str, &'static Regex>>> = OnceLock::new();
    let mut cache = CACHE.get_or_init(Default::default).lock().unwrap_or_else(|p| p.into_inner());
    cache.entry(pattern).or_insert_with(|| Box::leak(Box::new(Regex::new(pattern).expect("valid regex"))))
}

/// Text of an HTML fragment: tags removed, entities decoded, white space collapsed.
/// A fragment's text. A tag that starts a cell or a line (div, span, td, br, li, p) leaves a space: a card built as
/// one link of cells ("Казань</div><div>Победа", rasp.yandex.ru's rows) read "КазаньПобеда" (it6 12-24). A tag that
/// may sit inside a word (b, em, strong, a search engine's highlight) and a comment leave nothing.
pub fn clean(fragment: &str) -> String {
    let inline = |name: &str| {
        matches!(name.to_ascii_lowercase().as_str(), "b" | "i" | "em" | "strong" | "u" | "s" | "mark" | "sup" | "sub" | "wbr" | "small" | "abbr" | "font")
    };
    // what a style, script or drawing holds is no text (Gumtree's cards carry their CSS inside the link: it7 12-25)
    let no_code = re(r"(?is)<style\b.*?</style\s*>|<script\b.*?</script\s*>|<svg\b.*?</svg\s*>").replace_all(fragment, " ");
    let no_tags = re(r"(?s)<!--.*?-->|<(/?)([a-zA-Z][a-zA-Z0-9-]*)?[^>]*>").replace_all(&no_code, |c: &regex::Captures| {
        match c.get(2) {
            Some(name) if !inline(name.as_str()) => " ",
            _ => "",
        }
    });
    let decoded = decode_entities(&no_tags);
    re(r"\s+").replace_all(decoded.trim(), " ").into_owned()
}

fn decode_entities(s: &str) -> String {
    re(r"&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z]+);")
        .replace_all(s, |c: &regex::Captures| {
            let e = &c[1];
            let ch = if let Some(hex) = e.strip_prefix("#x").or_else(|| e.strip_prefix("#X")) {
                u32::from_str_radix(hex, 16).ok().and_then(char::from_u32)
            } else if let Some(dec) = e.strip_prefix('#') {
                dec.parse().ok().and_then(char::from_u32)
            } else {
                match e {
                    "amp" => Some('&'),
                    "lt" => Some('<'),
                    "gt" => Some('>'),
                    "quot" => Some('"'),
                    "apos" => Some('\''),
                    "nbsp" => Some(' '),
                    "ndash" => Some('–'),
                    "mdash" => Some('—'),
                    "hellip" => Some('…'),
                    "laquo" => Some('«'),
                    "raquo" => Some('»'),
                    _ => None,
                }
            };
            ch.map(String::from).unwrap_or_else(|| c[0].to_string())
        })
        .into_owned()
}

fn snippet(s: &str) -> String {
    let s = clean(s);
    if s.chars().count() <= SNIPPET_MAX {
        s
    } else {
        s.chars().take(SNIPPET_MAX).collect::<String>() + "…"
    }
}

fn challenge(page: &str, engine: &str) -> Result<(), String> {
    let lower = page.to_ascii_lowercase();
    if lower.contains("bots use duckduckgo too") || lower.contains("anomaly-modal") || lower.contains("g-recaptcha") || lower.contains("captcha-form") {
        return Err(format!("{engine}: asked to prove it is not a robot"));
    }
    Ok(())
}

/// Results from DuckDuckGo's HTML page (ads skipped, its redirect links unwrapped).
pub fn parse_ddg(page: &str) -> Result<Vec<SearchResult>, String> {
    challenge(page, "DuckDuckGo")?;
    let base = reqwest::Url::parse(DDG_ONION).expect("valid DDG url");
    let starts: Vec<usize> = re(r#"<div class="result results_links"#).find_iter(page).map(|m| m.start()).collect();
    let mut out = vec![];
    for (i, &start) in starts.iter().enumerate() {
        let block = &page[start..starts.get(i + 1).copied().unwrap_or(page.len())];
        if block.contains("result--ad") {
            continue;
        }
        let Some(a) = re(r#"(?s)class="result__a" href="([^"]+)"[^>]*>(.*?)</a>"#).captures(block) else { continue };
        let href = decode_entities(&a[1]);
        let link = base.join(&href).ok();
        let url = link
            .as_ref()
            .and_then(|l| l.query_pairs().find(|(k, _)| k == "uddg").map(|(_, v)| v.into_owned()))
            .or_else(|| link.map(|l| l.to_string()))
            .unwrap_or(href);
        if !url.starts_with("http") || url.contains("duckduckgo.com/y.js") {
            continue;
        }
        let snip = re(r#"(?s)class="result__snippet"[^>]*>(.*?)</a>"#).captures(block).map(|c| snippet(&c[1])).unwrap_or_default();
        out.push(SearchResult { title: clean(&a[2]), url, snippet: snip, published_at: None });
    }
    Ok(out)
}

/// Results from Startpage's page. It serves two layouts (direct links, or its own redirect links with the
/// real address as the display URL); both are read. Ads have no result title and are skipped.
pub fn parse_startpage(page: &str) -> Result<Vec<SearchResult>, String> {
    challenge(page, "Startpage")?;
    let page = drop_invisible(page);
    let starts: Vec<usize> = re(r#"<div class="result(?:\s[^"]*)?""#).find_iter(&page).map(|m| m.start()).collect();
    let mut out: Vec<SearchResult> = vec![];
    for (i, &start) in starts.iter().enumerate() {
        let block = &page[start..starts.get(i + 1).copied().unwrap_or(page.len())];
        let Some(a) = re(r#"(?s)<a class="result-title result-link[^"]*" href="([^"]*)"[^>]*>(.*?)</a>"#).captures(block) else {
            continue;
        };
        let href = decode_entities(&a[1]);
        let url = if href.starts_with("http") {
            href
        } else {
            match re(r#"aria-label="(https?://[^"]+)""#).captures(block) {
                Some(c) => decode_entities(&c[1]),
                None => continue,
            }
        };
        let after = &block[a.get(0).map(|m| m.end()).unwrap_or(0)..];
        let snip = re(r"(?s)<p[^>]*>(.*?)</p>").captures(after).map(|c| snippet(&c[1])).unwrap_or_default();
        let title = clean(&a[2]);
        if title.is_empty() || out.iter().any(|r| url_key(&r.url) == url_key(&url)) {
            continue;
        }
        out.push(SearchResult { title, url, snippet: snip, published_at: None });
    }
    Ok(out)
}

/// Results from Bing's page. Its links go through bing.com/ck/a, whose `u` parameter is "a1" followed by the
/// real address in URL-safe base64.
pub fn parse_bing(page: &str) -> Result<Vec<SearchResult>, String> {
    challenge(page, "Bing")?;
    let starts: Vec<usize> = re(r#"<li class="b_algo""#).find_iter(page).map(|m| m.start()).collect();
    let mut out: Vec<SearchResult> = vec![];
    for (i, &start) in starts.iter().enumerate() {
        let block = &page[start..starts.get(i + 1).copied().unwrap_or(page.len())];
        let Some(a) = re(r#"(?s)<h2[^>]*>\s*<a\b[^>]*?href="([^"]+)"[^>]*>(.*?)</a>"#).captures(block) else { continue };
        let href = decode_entities(&a[1]);
        let url = match bing_target(&href) {
            Some(u) => u,
            None if href.starts_with("http") && !href.contains("bing.com/") => href,
            None => continue,
        };
        let after = &block[a.get(0).map(|m| m.end()).unwrap_or(0)..];
        let after = re(r#"(?s)<a class="b_algoReadMore".*?</a>"#).replace_all(after, "");
        let snip = re(r"(?s)<p[^>]*>(.*?)</p>").captures(&after).map(|c| snippet(&c[1])).unwrap_or_default();
        let title = clean(&a[2]);
        if title.is_empty() || out.iter().any(|r| url_key(&r.url) == url_key(&url)) {
            continue;
        }
        out.push(SearchResult { title, url, snippet: snip, published_at: None });
    }
    Ok(out)
}

/// The real address inside a bing.com/ck/a link.
fn bing_target(href: &str) -> Option<String> {
    let link = reqwest::Url::parse(href).ok()?;
    if !link.host_str()?.ends_with("bing.com") {
        return None;
    }
    let u = link.query_pairs().find(|(k, _)| k == "u")?.1.into_owned();
    let bytes = base64url_decode(u.strip_prefix("a1")?)?;
    let url = String::from_utf8(bytes).ok()?;
    url.starts_with("http").then_some(url)
}

fn base64url_decode(s: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    let (mut acc, mut bits) = (0u32, 0u32);
    for c in s.bytes().take_while(|&c| c != b'=') {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'-' | b'+' => 62,
            b'_' | b'/' => 63,
            _ => return None,
        } as u32;
        acc = (acc << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    Some(out)
}

/// Results from Ahmia (.onion sites). Its links go through its own redirect, which names the real address.
pub fn parse_ahmia(page: &str) -> Result<Vec<SearchResult>, String> {
    let starts: Vec<usize> = re(r#"<li class="result""#).find_iter(page).map(|m| m.start()).collect();
    let mut out = vec![];
    for (i, &start) in starts.iter().enumerate() {
        let block = &page[start..starts.get(i + 1).copied().unwrap_or(page.len())];
        let Some(a) = re(r#"(?s)<a\s+href="([^"]+)"[^>]*>(.*?)</a>"#).captures(block) else { continue };
        let href = decode_entities(&a[1]);
        let url = match href.find("redirect_url=") {
            Some(i) => href[i + "redirect_url=".len()..].to_string(),
            None => href,
        };
        if !url.starts_with("http") {
            continue;
        }
        let snip = re(r"(?s)<p>(.*?)</p>").captures(block).map(|c| snippet(&c[1])).unwrap_or_default();
        let snip = if snip == "No description provided" { String::new() } else { snip };
        out.push(SearchResult { title: clean(&a[2]), url, snippet: snip, published_at: None });
    }
    Ok(out)
}

/// The same page however an engine wrote its address: scheme, "www.", a trailing slash, the fragment and
/// tracking parameters do not count.
pub fn url_key(url: &str) -> String {
    let Ok(mut u) = reqwest::Url::parse(url) else { return url.trim().to_ascii_lowercase() };
    u.set_fragment(None);
    let kept: Vec<(String, String)> = u
        .query_pairs()
        .filter(|(k, _)| !k.starts_with("utm_") && k != "fbclid" && k != "gclid")
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    let host = u.host_str().unwrap_or_default().trim_start_matches("www.").to_ascii_lowercase();
    let path = u.path().trim_end_matches('/');
    let path = percent_decode_lossy(path);
    let query = kept.iter().map(|(k, v)| format!("{k}={v}")).collect::<Vec<_>>().join("&");
    format!("{host}{path}{}{query}", if query.is_empty() { "" } else { "?" })
}

fn percent_decode_lossy(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok();
            if let Some(b) = hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(b);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Reciprocal rank fusion: a page scores 1/(60 + rank) in every list it is in. Pages several engines
/// found rank first; the longest snippet any engine gave is kept.
pub fn fuse(lists: Vec<Vec<SearchResult>>, count: usize) -> Vec<SearchResult> {
    let mut merged: Vec<(f64, usize, SearchResult)> = vec![];
    let mut index: HashMap<String, usize> = HashMap::new();
    for list in lists {
        let mut seen_here = std::collections::HashSet::new();
        for (rank, r) in list.into_iter().enumerate() {
            let key = url_key(&r.url);
            if !seen_here.insert(key.clone()) {
                continue;
            }
            let score = 1.0 / (RRF_K + rank as f64 + 1.0);
            match index.get(&key) {
                Some(&i) => {
                    let m = &mut merged[i];
                    m.0 += score;
                    if r.snippet.chars().count() > m.2.snippet.chars().count() {
                        m.2.snippet = r.snippet;
                    }
                    if m.2.published_at.is_none() {
                        m.2.published_at = r.published_at;
                    }
                }
                None => {
                    index.insert(key, merged.len());
                    let order = merged.len();
                    merged.push((score, order, r));
                }
            }
        }
    }
    merged.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal).then(a.1.cmp(&b.1)));
    merged.into_iter().take(count).map(|m| m.2).collect()
}

#[cfg(test)]
mod tests {

    #[test]
    fn a_card_of_cells_reads_as_words() {
        assert_eq!(
            super::clean("<a href=\"/thread\"><div>DP 6843 Москва — Казань</div><div>Победа</div><span>Boeing 737-800</span><div>Шереметьево</div></a>"),
            "DP 6843 Москва — Казань Победа Boeing 737-800 Шереметьево"
        );
        assert_eq!(super::clean("Ka<b>zan</b> flights"), "Kazan flights");
        assert_eq!(super::clean("$<!-- -->49"), "$49");
        assert_eq!(super::clean("one<br/>two"), "one two");
        assert_eq!(
            super::clean("<style>.css-1{display:flex}</style><div>Featured</div><span>1/11</span><div>Mafia Lucky 6 Pro</div><svg><path d=\"M0\"/></svg><div>£30</div>"),
            "Featured 1/11 Mafia Lucky 6 Pro £30"
        );
    }

    #[test]
    fn reads_a_page_in_its_own_character_set() {
        let (cp, _, _) = encoding_rs::WINDOWS_1251.encode("<html><head><meta charset=\"windows-1251\"><title>Шины</title></head><body>Зимние шины 205/55 R16</body></html>");
        assert!(super::decode_page(&cp, "text/html").contains("Зимние шины 205/55 R16"));
        let (koi, _, _) = encoding_rs::KOI8_R.encode("<p>Продам шины</p>");
        assert_eq!(super::decode_page(&koi, "text/html; charset=KOI8-R"), "<p>Продам шины</p>");
        let old = "<meta http-equiv='Content-Type' content='text/html; charset=windows-1251'><p>Объявления</p>";
        let (cp2, _, _) = encoding_rs::WINDOWS_1251.encode(old);
        assert!(super::decode_page(&cp2, "text/html").contains("Объявления"));
        // UTF-8 pages and pages that say nothing stay as they were
        assert_eq!(super::decode_page("<p>Шины</p>".as_bytes(), "text/html; charset=utf-8"), "<p>Шины</p>");
        assert_eq!(super::decode_page("<p>Tyres</p>".as_bytes(), "text/html"), "<p>Tyres</p>");
    }

    #[test]
    fn follows_a_page_that_only_says_it_moved() {
        let base = reqwest::Url::parse("https://rixtrema.net/").unwrap();
        // the real rixtrema.net page (12-22)
        let page = r#"<html><head><title>Old Page</title><meta charset="UTF-8" />
            <meta http-equiv="refresh" content="0; URL=https://rixtrema.com" /></head>
            <body><p>This page has been moved. If you are not redirected, click <a href="https://rixtrema.com/">here</a></p></body></html>"#;
        assert_eq!(super::meta_refresh(page, &base).unwrap().as_str(), "https://rixtrema.com/");
        let rel = r#"<meta content='3;url=/new/home' http-equiv='Refresh'>"#;
        assert_eq!(super::meta_refresh(rel, &base).unwrap().as_str(), "https://rixtrema.net/new/home");
        // a slow refresh, a page that refreshes itself, other schemes: not a move
        assert!(super::meta_refresh(r#"<meta http-equiv="refresh" content="300; url=https://a.example/">"#, &base).is_none());
        assert!(super::meta_refresh(r#"<meta http-equiv="refresh" content="0">"#, &base).is_none());
        assert!(super::meta_refresh(r#"<meta http-equiv="refresh" content="0; url=https://rixtrema.net/">"#, &base).is_none());
        assert!(super::meta_refresh(r#"<meta http-equiv="refresh" content="0; url=javascript:alert(1)">"#, &base).is_none());
    }

    use super::*;

    fn r(url: &str, snippet: &str) -> SearchResult {
        SearchResult { title: url.into(), url: url.into(), snippet: snippet.into(), published_at: None }
    }

    #[test]
    fn reads_duckduckgo_results() {
        let res = parse_ddg(include_str!("fixtures/ddg_onion.html")).unwrap();
        assert_eq!(res.len(), 3);
        assert_eq!(res[0].url, "https://www.primalsurvivor.net/purify-river-water/");
        assert!(res[0].title.contains("Purify"), "{}", res[0].title);
        assert!(!res[0].snippet.is_empty());
        assert!(res.iter().all(|r| !r.title.contains('<') && !r.snippet.contains("&amp;")));
    }

    #[test]
    fn skips_duckduckgo_ads_and_spots_its_robot_check() {
        let page = r#"<div class="result results_links result--ad"><a class="result__a" href="/y.js?ad=1">Buy</a></div>
            <div class="result results_links"><a class="result__a" href="https://example.org/a">A &amp; B</a>
            <a class="result__snippet" href="x">one <b>two</b></a></div>"#;
        let res = parse_ddg(page).unwrap();
        assert_eq!(res, vec![SearchResult { title: "A & B".into(), url: "https://example.org/a".into(), snippet: "one two".into(), published_at: None }]);
        assert!(parse_ddg("<p>Unfortunately, bots use DuckDuckGo too.</p>").is_err());
    }

    #[test]
    fn reads_startpage_results_in_both_layouts() {
        let direct = parse_startpage(include_str!("fixtures/startpage_direct.html")).unwrap();
        assert!(direct.len() >= 2, "{direct:?}");
        assert_eq!(direct[0].url, "https://www.primalsurvivor.net/purify-river-water/");
        assert!(direct[0].snippet.contains("river water"), "{}", direct[0].snippet);
        let clev = parse_startpage(include_str!("fixtures/startpage_clev.html")).unwrap();
        assert!(!clev.is_empty());
        assert!(clev[0].url.starts_with("https://ru.wikipedia.org/wiki/"), "{}", clev[0].url);
        assert!(clev[0].title.contains("Навальный"));
        assert!(clev.iter().all(|r| !r.url.contains("/clev?")));
        // the same page given in both layouts is listed once
        let keys: std::collections::HashSet<_> = clev.iter().map(|r| url_key(&r.url)).collect();
        assert_eq!(keys.len(), clev.len());
    }

    #[test]
    fn keeps_same_site_links_with_their_text() {
        let base = reqwest::Url::parse("https://www.rioja.com/").unwrap();
        let html = r#"<nav><a href="/about-us">About <b>us</b></a> <a href="https://rioja.com/menu#top">Menu</a>
            <a href="https://facebook.com/rioja">FB</a> <a href="mailto:x@rioja.com">Mail</a> <a href="/">Home</a>
            <a href="/menu">Menu again</a></nav><script>var a='<a href="/secret">x</a>'</script>"#;
        let links = site_links(html, &base);
        let got: Vec<(&str, &str)> = links.iter().map(|l| (l.url.as_str(), l.text.as_str())).collect();
        assert_eq!(got, vec![("https://www.rioja.com/about-us", "About us"), ("https://rioja.com/menu", "Menu Menu again")]);
    }

    #[test]
    fn a_lists_cards_come_before_its_menu() {
        let base = reqwest::Url::parse("https://www.gumtree.com/for-sale/bicycles/uk/manchester").unwrap();
        let mut html = String::new();
        for i in 0..200 {
            // a mega-menu: deep category pages with one or two words each
            html.push_str(&format!(r#"<a href="/for-sale/sports-leisure/cat{i}">Bicycles</a>"#));
        }
        for i in 0..10 {
            html.push_str(&format!(
                r#"<a href="/p/city-bikes/cheap-bike-{i}/1511726{i}"><article><h2>Cheap Ladies, city/commuter bike in used but fully working condition</h2><p>Ladies Reebok Paris Brand bicycle, suit someone 5ft 6</p><span>£45</span><span>Egerton, Manchester</span></article></a>"#
            ));
        }
        let links = site_links(&html, &base);
        assert_eq!(links.len(), 80);
        assert_eq!(links.iter().filter(|l| l.url.contains("/p/city-bikes/")).count(), 10);
        let card = links.iter().find(|l| l.url.contains("/p/city-bikes/")).unwrap();
        assert!(card.text.contains("Reebok") && card.text.contains("£45"), "{}", card.text);
        // the menu that stays keeps the page's order
        assert!(links[0].url.ends_with("/for-sale/sports-leisure/cat0"));
    }

    #[test]
    fn a_page_linked_several_times_keeps_all_its_words() {
        let base = reqwest::Url::parse("https://entero.ru/list/4/bosch/").unwrap();
        let html = r#"<div class="card"><a href="/item/382718"><img src="x.jpg"></a><a href="/item/382718">Суперцена −4%</a>
            <a href="/item/382718">Посудомоечная машина Bosch SPV2HKX39E</a><span>35 990 р.</span></div>
            <div class="card"><a href="/item/373164"></a><a href="/item/373164">Посудомоечная машина Bosch SMS26AW00Q</a></div>"#;
        let links = site_links(html, &base);
        let got: Vec<(&str, &str)> = links.iter().map(|l| (l.url.as_str(), l.text.as_str())).collect();
        assert_eq!(
            got,
            vec![
                ("https://entero.ru/item/382718", "Суперцена −4% Посудомоечная машина Bosch SPV2HKX39E"),
                ("https://entero.ru/item/373164", "Посудомоечная машина Bosch SMS26AW00Q"),
            ]
        );
    }

    #[test]
    fn reads_bing_results_and_unwraps_its_links() {
        let res = parse_bing(include_str!("fixtures/bing.html")).unwrap();
        assert!(res.len() >= 8, "{res:?}");
        assert_eq!(res[0].url, "https://download.torproject.org/");
        assert!(res.iter().all(|r| !r.url.contains("bing.com")), "{res:?}");
        assert!(res.iter().any(|r| r.title.contains("Tor Project")), "{res:?}");
        assert!(res.iter().all(|r| !r.title.contains('<') && !r.snippet.contains("Read more")));
        assert!(res.iter().filter(|r| !r.snippet.is_empty()).count() >= 5);
        assert_eq!(base64url_decode("aHR0cHM6Ly93d3cudG9ycHJvamVjdC5vcmcv").unwrap(), b"https://www.torproject.org/");
    }

    #[test]
    fn off_topic_results_are_dropped() {
        let list = vec![r("https://a.org/monitors", "How to change monitor numbers"), r("https://b.org/", "Как очистить воду из реки")];
        let kept = on_topic(list, "как очистить воду");
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0].url, "https://b.org/");
    }

    #[test]
    fn only_the_chosen_engines_are_asked() {
        let p = PrivateProvider::with_options(false, Some(vec!["bing".into(), "nonsense".into()]));
        assert!(p.uses("bing") && !p.uses("duckduckgo") && !p.uses("exa"));
        // nothing known chosen -> every engine, never none
        let p = PrivateProvider::with_options(false, Some(vec![]));
        assert_eq!(p.engines, ENGINES.to_vec());
        assert_eq!(PrivateProvider::new().engines, ENGINES.to_vec());
    }

    #[test]
    fn reads_ahmia_onion_results() {
        let res = parse_ahmia(include_str!("fixtures/ahmia.html")).unwrap();
        assert_eq!(res.len(), 3);
        assert!(res.iter().all(|r| r.url.starts_with("http://") && r.url.contains(".onion")), "{res:?}");
        assert!(res.iter().all(|r| !r.url.contains("/search/redirect")));
        assert_eq!(res[0].title, "Secutora · Privacy tools");
        assert_eq!(res[0].snippet, "");
    }

    #[test]
    fn search_words_never_reach_the_log() {
        let e = strip_urls("DuckDuckGo: error sending request for url (https://x.onion/html/?q=my+secret+words)".into());
        assert!(!e.contains("secret"), "{e}");
    }

    #[test]
    fn the_same_page_is_recognised_however_it_is_written() {
        assert_eq!(url_key("https://www.Example.org/a/?utm_source=x#top"), url_key("http://example.org/a"));
        assert_eq!(
            url_key("https://ru.wikipedia.org/wiki/%D0%9D%D0%B0%D0%B2%D0%B0%D0%BB%D1%8C%D0%BD%D1%8B%D0%B9"),
            url_key("https://ru.wikipedia.org/wiki/Навальный")
        );
        assert_ne!(url_key("https://example.org/a?id=1"), url_key("https://example.org/a?id=2"));
    }

    #[test]
    fn pages_several_engines_agree_on_rank_first() {
        let fused = fuse(
            vec![
                vec![r("https://a.org/", "a"), r("https://shared.org/x", "short")],
                vec![r("https://b.org/", "b"), r("https://www.shared.org/x/", "a longer snippet")],
                vec![r("https://c.org/", "c")],
            ],
            3,
        );
        assert_eq!(fused[0].url, "https://shared.org/x");
        assert_eq!(fused[0].snippet, "a longer snippet");
        assert_eq!(fused.len(), 3);
        assert_eq!(fused[1].url, "https://a.org/");
    }

    #[test]
    fn local_addresses_are_never_read() {
        for bad in ["http://localhost:8800/", "http://127.0.0.1/", "http://192.168.1.1/", "http://[::1]/", "file:///etc/passwd", "http://printer.local/"] {
            assert!(refuse_local(&reqwest::Url::parse(bad).unwrap()).is_err(), "{bad}");
        }
        assert!(refuse_local(&reqwest::Url::parse("https://example.org/").unwrap()).is_ok());
    }

    #[test]
    fn page_text_has_no_scripts_or_markup() {
        let t = readable_text("<html><head><style>p{}</style><script>var x=1</script></head><body><h1>Title</h1><p>Hello &amp; welcome</p></body></html>");
        assert!(t.contains("Hello & welcome"), "{t}");
        assert!(!t.contains("var x") && !t.contains("p{}"));
        assert_eq!(html_title("<title> A &amp; B </title>"), "A & B");
    }

    /// Needs Tor: BW_TOR_SOCKS=19050 cargo test ... -- --ignored live_private_search
    #[tokio::test]
    #[ignore]
    async fn live_private_search() {
        let port: u16 = std::env::var("BW_TOR_SOCKS").expect("BW_TOR_SOCKS").parse().unwrap();
        for q in ["how to purify river water", "Навальный"] {
            let (d, s, b, e) = tokio::join!(ddg(port, q), startpage(port, q), bing(port, q), exa(port, q, 10));
            println!(
                "{q}: ddg {:?} startpage {:?} bing {:?} exa {:?}",
                d.as_ref().map(|v| v.len()),
                s.as_ref().map(|v| v.len()),
                b.as_ref().map(|v| v.len()),
                e.as_ref().map(|v| v.len())
            );
            let lists: Vec<_> = [d, s, b, e].into_iter().filter_map(Result::ok).collect();
            assert!(!lists.is_empty());
            for x in fuse(lists, 3) {
                println!("  {} | {}", x.title, x.url);
            }
        }
        // DuckDuckGo turns HTTP/1.1 clients away; it must answer us every time
        for q in ["river water", "Tiananmen 1989"] {
            assert!(!ddg(port, q).await.unwrap().is_empty(), "DuckDuckGo gave nothing for {q}");
        }
        let onion = ahmia(port, "privacy tools").await.unwrap();
        println!("ahmia: {} results, first {:?}", onion.len(), onion.first().map(|r| &r.url));
        assert!(!onion.is_empty());
        let all = PrivateProvider::with_onion(true).search_with_port(port, "privacy tools", 5).await.unwrap();
        assert_eq!(all.len(), 5);
        let page = fetch_through_tor(port, reqwest::Url::parse("https://en.wikipedia.org/wiki/Tor_(network)").unwrap()).await.unwrap();
        assert!(page.content.contains("onion"), "{}", &page.content[..300.min(page.content.len())]);
    }

    /// Which engines answer through Tor, and with how many on-topic results. Needs Tor:
    /// BW_TOR_SOCKS=19050 cargo test ... -- --ignored live_engine_scoreboard --nocapture
    #[tokio::test]
    #[ignore]
    async fn live_engine_scoreboard() {
        let port: u16 = std::env::var("BW_TOR_SOCKS").expect("BW_TOR_SOCKS").parse().unwrap();
        let questions = [
            "how to purify river water",
            "ivermectin covid studies",
            "Tiananmen 1989 tank man",
            "newest Tor Browser version",
            "как очистить воду из реки",
            "Навальный расследование",
            "how to make a faraday cage",
            "сколько хранится тушёнка",
        ];
        fn n(r: &Result<Vec<SearchResult>, String>, q: &str) -> String {
            match r {
                Ok(v) => on_topic(v.clone(), q).len().to_string(),
                Err(e) => format!("x({})", e.chars().take(40).collect::<String>()),
            }
        }
        for q in questions {
            let (d, s, b, e) = tokio::join!(ddg(port, q), startpage(port, q), bing(port, q), exa(port, q, 10));
            println!("{q:32} ddg {:>4} startpage {:>4} bing {:>4} exa {}", n(&d, q), n(&s, q), n(&b, q), n(&e, q));
        }
    }
}
