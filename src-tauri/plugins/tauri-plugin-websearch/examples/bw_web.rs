//! Private search and page reading over a running Tor, as a tiny local HTTP service: lets agent code
//! (web-app/src/bastywin/agents) be tested live outside the app. Development only, never shipped.
//!
//!   cargo run --example bw_web --no-default-features -- <tor socks port> [listen port, default 18099]
//!   GET /search?engine=duckduckgo&q=words   -> [{title,url,snippet}]
//!   GET /fetch?url=https://...              -> {url,title,content,truncated}
//!
//! Listens on 127.0.0.1 only.

use tauri_plugin_websearch::private::{fetch_through_tor, PrivateProvider};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

#[tokio::main]
async fn main() {
    let mut args = std::env::args().skip(1);
    let tor: u16 = args.next().expect("tor socks port").parse().expect("port");
    let listen: u16 = args.next().map(|p| p.parse().expect("port")).unwrap_or(18099);
    let server = TcpListener::bind(("127.0.0.1", listen)).await.expect("bind");
    eprintln!("bw_web on 127.0.0.1:{listen}, Tor at {tor}");
    loop {
        let (mut sock, _) = match server.accept().await {
            Ok(s) => s,
            Err(_) => continue,
        };
        tokio::spawn(async move {
            let mut buf = vec![0u8; 16 * 1024];
            let n = sock.read(&mut buf).await.unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            let path = req.split_whitespace().nth(1).unwrap_or("/").to_string();
            let url = reqwest::Url::parse(&format!("http://x{path}")).unwrap();
            let get = |k: &str| url.query_pairs().find(|(a, _)| a == k).map(|(_, v)| v.into_owned()).unwrap_or_default();
            let (status, body) = match url.path() {
                "/search" => {
                    let p = PrivateProvider::with_options(false, Some(vec![get("engine")]));
                    match p.search_with_port(tor, &get("q"), 10).await {
                        Ok(r) => (200, serde_json::to_string(&r).unwrap()),
                        Err(e) => (502, serde_json::json!({ "error": e }).to_string()),
                    }
                }
                "/fetch" => match reqwest::Url::parse(&get("url")) {
                    Ok(u) => match fetch_through_tor(tor, u).await {
                        Ok(p) => (200, serde_json::to_string(&p).unwrap()),
                        Err(e) => (502, serde_json::json!({ "error": e }).to_string()),
                    },
                    Err(e) => (400, serde_json::json!({ "error": e.to_string() }).to_string()),
                },
                _ => (404, "{}".to_string()),
            };
            let head = format!("HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n", body.len());
            let _ = sock.write_all(head.as_bytes()).await;
            let _ = sock.write_all(body.as_bytes()).await;
        });
    }
}
