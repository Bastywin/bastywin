//! Private web search: every request goes through Tor.
//!
//! One question is sent at the same time to three search engines with different indexes, each over its own
//! Tor circuit, and their answers are merged:
//!
//! - DuckDuckGo, at its own onion address (results from Bing and DuckDuckGo's own sources),
//! - Startpage, at its own onion address (results from Google),
//! - Exa (its own index), over a Tor exit.
//!
//! None of them sees this computer's address or location. No engine is relied on alone: one that is slow,
//! blocked or out of order is simply left out of that answer. Results that several engines agree on rank
//! first (reciprocal rank fusion). Nothing is filtered by topic.
//!
//! Reading a page (`fetch`) also goes through Tor, with Exa's copy of the page as the fallback for sites
//! that turn Tor away. There is no path that leaves this computer outside Tor.

use std::collections::HashMap;
use std::time::Duration;

use async_trait::async_trait;
use regex::Regex;
use std::sync::OnceLock;

use crate::provider::{bound_text, ExaProvider, FetchedPage, SearchProvider, SearchResult};
use crate::tor;

const DDG_ONION: &str = "https://duckduckgogg42xjoc72x3sjasowoarfbgcmvfimaftt6twagswzczad.onion/html/";
const STARTPAGE_ONION: &str = "http://startpagel6srwcjlue4zgq3zevrujfaow726kjytqbbjyrswwmjzcqd.onion/sp/search";
/// Tor Browser's own User-Agent, so the requests look like those of any Tor Browser user.
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; rv:140.0) Gecko/20100101 Firefox/140.0";
/// How long a search waits for a Tor that is still connecting (the very first start takes longest).
const TOR_WAIT: Duration = Duration::from_secs(90);
/// Engines that have not answered by then are left out (onion services are slower than the open web).
const ENGINE_TIMEOUT: Duration = Duration::from_secs(25);
const FETCH_TIMEOUT: Duration = Duration::from_secs(40);
/// A page larger than this is cut (we read text, and only the start of it is ever used).
const FETCH_MAX_BYTES: usize = 4 * 1024 * 1024;
const SNIPPET_MAX: usize = 400;
const RRF_K: f64 = 60.0;

pub struct PrivateProvider;

impl PrivateProvider {
    pub fn new() -> Self {
        Self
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
        .map_err(|e| format!("{engine}: {e}"))?;
    let status = resp.status();
    let body = resp.text().await.map_err(|e| format!("{engine}: {e}"))?;
    if !status.is_success() {
        return Err(format!("{engine}: HTTP {}", status.as_u16()));
    }
    Ok(body)
}

async fn ddg(port: u16, query: &str) -> Result<Vec<SearchResult>, String> {
    let client = tor_client(port, ENGINE_TIMEOUT)?;
    let url = reqwest::Url::parse_with_params(DDG_ONION, &[("q", query)]).map_err(|e| e.to_string())?;
    parse_ddg(&get_text(&client, url, "DuckDuckGo").await?)
}

async fn startpage(port: u16, query: &str) -> Result<Vec<SearchResult>, String> {
    let client = tor_client(port, ENGINE_TIMEOUT)?;
    let url = reqwest::Url::parse_with_params(STARTPAGE_ONION, &[("query", query)]).map_err(|e| e.to_string())?;
    parse_startpage(&get_text(&client, url, "Startpage").await?)
}

async fn exa(port: u16, query: &str, count: u32) -> Result<Vec<SearchResult>, String> {
    ExaProvider::with_client(tor_client(port, ENGINE_TIMEOUT)?).search(query, count).await
}

#[async_trait]
impl SearchProvider for PrivateProvider {
    async fn search(&self, query: &str, count: u32) -> Result<Vec<SearchResult>, String> {
        let port = tor::ready_port(TOR_WAIT).await?;
        use tokio::time::timeout;
        let (d, s, e) = tokio::join!(
            timeout(ENGINE_TIMEOUT, ddg(port, query)),
            timeout(ENGINE_TIMEOUT, startpage(port, query)),
            timeout(ENGINE_TIMEOUT, exa(port, query, 10)),
        );
        let mut lists = vec![];
        let mut failures = vec![];
        for (name, r) in [("DuckDuckGo", d), ("Startpage", s), ("Exa", e)] {
            match r {
                Ok(Ok(list)) if !list.is_empty() => lists.push(list),
                Ok(Ok(_)) => failures.push(format!("{name}: no results")),
                Ok(Err(why)) => failures.push(why),
                Err(_) => failures.push(format!("{name}: no answer in {}s", ENGINE_TIMEOUT.as_secs())),
            }
        }
        if !failures.is_empty() {
            log::info!("[private search] left out: {}", failures.join("; "));
        }
        if lists.is_empty() {
            if failures.iter().all(|f| f.ends_with("no results")) {
                return Ok(vec![]);
            }
            return Err(format!("search_failed: {}", failures.join("; ")));
        }
        Ok(fuse(lists, count as usize))
    }

    async fn fetch(&self, url: &str) -> Result<FetchedPage, String> {
        let parsed = reqwest::Url::parse(url).map_err(|e| format!("invalid URL {url}: {e}"))?;
        refuse_local(&parsed)?;
        let port = tor::ready_port(TOR_WAIT).await?;
        match fetch_through_tor(port, parsed).await {
            Ok(page) => Ok(page),
            Err(why) => {
                // Sites that turn Tor exits away are read from Exa's copy, still over Tor.
                log::info!("[private fetch] {why}; trying Exa's copy");
                let exa = ExaProvider::with_client(tor_client(port, FETCH_TIMEOUT)?);
                exa.fetch(url).await.map_err(|e| format!("{why}; Exa: {e}"))
            }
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

async fn fetch_through_tor(port: u16, url: reqwest::Url) -> Result<FetchedPage, String> {
    let client = tor_client(port, FETCH_TIMEOUT)?;
    let mut resp = client
        .get(url.clone())
        .header("accept", "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5")
        .header("accept-language", "en-US,en;q=0.5")
        .send()
        .await
        .map_err(|e| format!("reading {url} over Tor: {e}"))?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("reading {url} over Tor: HTTP {}", status.as_u16()));
    }
    let kind = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("text/html")
        .to_ascii_lowercase();
    let mut bytes: Vec<u8> = vec![];
    while let Some(chunk) = resp.chunk().await.map_err(|e| format!("reading {url} over Tor: {e}"))? {
        bytes.extend_from_slice(&chunk);
        if bytes.len() >= FETCH_MAX_BYTES {
            break;
        }
    }
    let body = String::from_utf8_lossy(&bytes);
    let (title, text) = if kind.contains("html") || kind.contains("xml") {
        (html_title(&body), readable_text(&body))
    } else if kind.starts_with("text/") || kind.contains("json") {
        (String::new(), body.to_string())
    } else {
        return Err(format!("{url} is not a text page ({kind})"));
    };
    if text.trim().is_empty() {
        return Err(format!("{url} has no readable text"));
    }
    let (content, truncated) = bound_text(&text);
    Ok(FetchedPage { url: url.to_string(), title, content, truncated })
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
pub fn clean(fragment: &str) -> String {
    let no_tags = re(r"(?s)<[^>]*>").replace_all(fragment, "");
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
            let (d, s, e) = tokio::join!(ddg(port, q), startpage(port, q), exa(port, q, 10));
            println!("{q}: ddg {:?} startpage {:?} exa {:?}", d.as_ref().map(|v| v.len()), s.as_ref().map(|v| v.len()), e.as_ref().map(|v| v.len()));
            let lists: Vec<_> = [d, s, e].into_iter().filter_map(Result::ok).collect();
            assert!(!lists.is_empty());
            for x in fuse(lists, 3) {
                println!("  {} | {}", x.title, x.url);
            }
        }
        // DuckDuckGo turns HTTP/1.1 clients away; it must answer us every time
        for q in ["river water", "Tiananmen 1989"] {
            assert!(!ddg(port, q).await.unwrap().is_empty(), "DuckDuckGo gave nothing for {q}");
        }
        let page = fetch_through_tor(port, reqwest::Url::parse("https://en.wikipedia.org/wiki/Tor_(network)").unwrap()).await.unwrap();
        assert!(page.content.contains("onion"), "{}", &page.content[..300.min(page.content.len())]);
    }
}
