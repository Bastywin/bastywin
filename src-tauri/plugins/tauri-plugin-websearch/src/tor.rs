//! Tor for private web search.
//!
//! The Tor Project's own `tor` (the "expert bundle", downloaded once from our server and checked by SHA-256)
//! runs as a child of the app. It listens only on 127.0.0.1, on a port picked at start, and exits by itself
//! when the app is gone (`__OwningControllerProcess`).
//!
//! - Every search goes through its SOCKS port with `socks5h` (names are resolved inside Tor, never by this
//!   computer) and a fresh random SOCKS login, which with `IsolateSOCKSAuth` means a fresh Tor circuit, so
//!   searches cannot be tied together by exit address. `SafeSocks 1` makes Tor refuse any request that
//!   arrives with an address resolved outside it.
//! - There is no direct fallback: when Tor is not connected, there is no web search.
//! - Where Tor is blocked (Russia, Iran, ...) the built-in bridges of the bundle (obfs4, Snowflake) are used
//!   automatically when a direct connection does not get going; the choice is remembered.

use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;
use sha2::{Digest, Sha256};

/// A direct start that is still below this progress after `DIRECT_GRACE` switches to bridges.
const DIRECT_GRACE: Duration = Duration::from_secs(45);
/// Bridges get this long to connect before Tor is reported as failed.
const BRIDGE_GRACE: Duration = Duration::from_secs(180);
const MODE_FILE: &str = "bastywin-tor-mode";

/// The Tor Expert Bundle this app uses: the Tor Project's own build, pinned by the SHA-256 the Tor Project
/// publishes in its signed `sha256sums-signed-build.txt` for that release. Our server only hosts the file;
/// a file that does not match is refused.
pub const TOR_VERSION: &str = "16.0.4";

pub struct Bundle {
    pub file: &'static str,
    pub sha256: &'static str,
}

pub fn bundle() -> Option<Bundle> {
    let (file, sha256) = if cfg!(all(windows, target_arch = "x86_64")) {
        ("tor-expert-bundle-windows-x86_64-16.0.4.tar.gz", "a604c095282582fb7a466a47c945715f0ea148cbe8bbfe71a070970c702dbbd9")
    } else if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        ("tor-expert-bundle-macos-aarch64-16.0.4.tar.gz", "cad68d130daeaa24a10a6dd3c42174f5c20cbc0a91e84a9e0a88422fafebf0c8")
    } else if cfg!(all(target_os = "macos", target_arch = "x86_64")) {
        ("tor-expert-bundle-macos-x86_64-16.0.4.tar.gz", "ef8d2b4e251b4649816caccac4b1006c0b44aa1d61ee7f08f3e10bb7724a6fd0")
    } else if cfg!(all(target_os = "linux", target_arch = "x86_64")) {
        ("tor-expert-bundle-linux-x86_64-16.0.4.tar.gz", "a5ac5838df392c793e98170ff86b4de01d85e9ac11a6471e5c8b6b60c83fc6c7")
    } else if cfg!(all(target_os = "linux", target_arch = "aarch64")) {
        ("tor-expert-bundle-linux-aarch64-16.0.4.tar.gz", "e0d3c391e5e94a9052e2a88c3d37548923b6f4a1b6011645d399a0ee7932ce98")
    } else {
        return None;
    };
    Some(Bundle { file, sha256 })
}

static DOWNLOADING: AtomicBool = AtomicBool::new(false);
static DOWNLOADED: AtomicU64 = AtomicU64::new(0);
static DOWNLOAD_TOTAL: AtomicU64 = AtomicU64::new(0);

/// Downloads the bundle for this computer from `server` (`<server>/dl/tor/<file>`), checks it against the
/// pinned SHA-256 and installs it into `install_dir`. Progress shows in [`status`].
pub async fn download_and_install(server: &str, install_dir: &Path) -> Result<(), String> {
    let b = bundle().ok_or("private search is not available for this kind of computer yet")?;
    if DOWNLOADING.swap(true, Ordering::SeqCst) {
        return Err("tor_busy: Tor is already being downloaded".into());
    }
    let result = download_inner(server, &b, install_dir).await;
    DOWNLOADING.store(false, Ordering::SeqCst);
    result
}

async fn download_inner(server: &str, b: &Bundle, install_dir: &Path) -> Result<(), String> {
    use std::io::Write;
    let url = format!("{}/dl/tor/{}", server.trim_end_matches('/'), b.file);
    let parent = install_dir.parent().ok_or("bad install folder")?;
    std::fs::create_dir_all(parent).map_err(|e| format!("cannot create {}: {e}", parent.display()))?;
    let part = parent.join(format!("{}.part", b.file));
    DOWNLOADED.store(0, Ordering::SeqCst);
    DOWNLOAD_TOTAL.store(0, Ordering::SeqCst);
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(30))
        .read_timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;
    let mut resp = client.get(&url).send().await.map_err(|e| format!("tor_download: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("tor_download: HTTP {} for {url}", resp.status().as_u16()));
    }
    DOWNLOAD_TOTAL.store(resp.content_length().unwrap_or(0), Ordering::SeqCst);
    let mut file = std::fs::File::create(&part).map_err(|e| format!("cannot write {}: {e}", part.display()))?;
    let mut hash = Sha256::new();
    while let Some(chunk) = resp.chunk().await.map_err(|e| format!("tor_download: {e}"))? {
        hash.update(&chunk);
        file.write_all(&chunk).map_err(|e| format!("cannot write {}: {e}", part.display()))?;
        DOWNLOADED.fetch_add(chunk.len() as u64, Ordering::SeqCst);
    }
    drop(file);
    let got: String = hash.finalize().iter().map(|byte| format!("{byte:02x}")).collect();
    if got != b.sha256 {
        let _ = std::fs::remove_file(&part);
        return Err(format!("tor_download: the downloaded Tor does not match the Tor Project's checksum ({got})"));
    }
    let r = install(&part, install_dir);
    let _ = std::fs::remove_file(&part);
    r
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct TorStatus {
    /// absent (not set up or not started) | downloading | starting | ready | failed
    pub state: &'static str,
    /// Tor's bootstrap progress, 0-100
    pub progress: u8,
    /// connecting through bridges (Tor is blocked directly)
    pub bridges: bool,
    /// Tor's last log line while starting, or why it failed
    pub message: String,
    /// while downloading: bytes so far and in all (0 when the server did not say)
    pub downloaded: u64,
    pub total: u64,
}

struct Running {
    child: Child,
    port: u16,
    bridges: bool,
    started: Instant,
    progress: Arc<AtomicU8>,
    exited: Arc<AtomicBool>,
    last_line: Arc<Mutex<String>>,
}

struct Tor {
    install_dir: Option<PathBuf>,
    data_dir: Option<PathBuf>,
    running: Option<Running>,
    failed: Option<String>,
}

fn tor() -> &'static Mutex<Tor> {
    static TOR: OnceLock<Mutex<Tor>> = OnceLock::new();
    TOR.get_or_init(|| Mutex::new(Tor { install_dir: None, data_dir: None, running: None, failed: None }))
}

const EXE: &str = if cfg!(windows) { ".exe" } else { "" };

fn tor_binary(install_dir: &Path) -> PathBuf {
    install_dir.join("tor").join(format!("tor{EXE}"))
}

const VERSION_FILE: &str = "bastywin-tor-version";

/// The pinned bundle is installed (an older one counts as not installed, so it is replaced).
pub fn installed(install_dir: &Path) -> bool {
    tor_binary(install_dir).is_file()
        && std::fs::read_to_string(install_dir.join(VERSION_FILE)).map(|v| v.trim() == TOR_VERSION).unwrap_or(false)
}

/// Unpacks an expert bundle (.tar.gz) into `dest`: into a temporary folder first, renamed into place only
/// when complete, so a broken download never leaves half a Tor behind.
pub fn install(archive: &Path, dest: &Path) -> Result<(), String> {
    let parent = dest.parent().ok_or("bad install folder")?;
    std::fs::create_dir_all(parent).map_err(|e| format!("cannot create {}: {e}", parent.display()))?;
    let tmp = parent.join(format!(".tor-unpack-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp);
    let file = std::fs::File::open(archive).map_err(|e| format!("cannot open {}: {e}", archive.display()))?;
    let mut tar = tar::Archive::new(flate2::read::GzDecoder::new(file));
    tar.set_preserve_permissions(true);
    tar.unpack(&tmp).map_err(|e| format!("cannot unpack the Tor bundle: {e}"))?;
    if !tor_binary(&tmp).is_file() {
        let _ = std::fs::remove_dir_all(&tmp);
        return Err("the Tor bundle has no tor binary".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        for exe in [tmp.join("tor/tor"), tmp.join("tor/pluggable_transports/lyrebird"), tmp.join("tor/pluggable_transports/conjure-client")] {
            if exe.is_file() {
                let _ = std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755));
            }
        }
    }
    std::fs::write(tmp.join(VERSION_FILE), TOR_VERSION).map_err(|e| format!("cannot install Tor: {e}"))?;
    let _ = std::fs::remove_dir_all(dest);
    std::fs::rename(&tmp, dest).map_err(|e| format!("cannot install Tor: {e}"))
}

fn free_port() -> Result<u16, String> {
    let l = std::net::TcpListener::bind("127.0.0.1:0").map_err(|e| format!("no free local port: {e}"))?;
    Ok(l.local_addr().map_err(|e| e.to_string())?.port())
}

fn tor_path(p: &Path) -> String {
    // torrc takes forward slashes everywhere; quoting keeps folders with spaces intact
    format!("\"{}\"", p.to_string_lossy().replace('\\', "/"))
}

/// The bridge lines the bundle ships (pt_config.json: Snowflake first, then obfs4).
fn builtin_bridges(install_dir: &Path) -> Vec<String> {
    let path = install_dir.join("tor/pluggable_transports/pt_config.json");
    let Ok(text) = std::fs::read_to_string(path) else { return vec![] };
    let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) else { return vec![] };
    let mut out = vec![];
    for kind in ["snowflake", "obfs4"] {
        if let Some(list) = v["bridges"][kind].as_array() {
            out.extend(list.iter().filter_map(|l| l.as_str()).map(|l| l.to_string()));
        }
    }
    out
}

pub fn torrc(install_dir: &Path, data_dir: &Path, port: u16, bridges: bool, owner_pid: u32) -> String {
    let mut c = format!(
        "SocksPort 127.0.0.1:{port} IsolateSOCKSAuth\n\
         SafeSocks 1\n\
         ClientOnly 1\n\
         AvoidDiskWrites 1\n\
         DataDirectory {}\n\
         GeoIPFile {}\n\
         GeoIPv6File {}\n\
         Log notice stdout\n\
         __OwningControllerProcess {owner_pid}\n",
        tor_path(data_dir),
        tor_path(&install_dir.join("data/geoip")),
        tor_path(&install_dir.join("data/geoip6")),
    );
    if bridges {
        // Relative to Tor's own folder (its working directory), as Tor Browser does: this line takes no
        // quotes, so a full path with a space in it would break.
        let pt = if cfg!(windows) { "pluggable_transports\\lyrebird.exe" } else { "pluggable_transports/lyrebird" };
        c.push_str("UseBridges 1\n");
        c.push_str(&format!("ClientTransportPlugin meek_lite,obfs2,obfs3,obfs4,scramblesuit,webtunnel exec {pt}\n"));
        c.push_str(&format!("ClientTransportPlugin snowflake exec {pt}\n"));
        for b in builtin_bridges(install_dir) {
            c.push_str(&format!("Bridge {b}\n"));
        }
    }
    c
}

/// "Bootstrapped 45% (requesting_descriptors): Asking for relay descriptors" -> 45
pub fn bootstrap_progress(line: &str) -> Option<u8> {
    let i = line.find("Bootstrapped ")? + "Bootstrapped ".len();
    let digits: String = line[i..].chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse().ok().filter(|p: &u8| *p <= 100)
}

fn spawn(install_dir: &Path, data_dir: &Path, bridges: bool) -> Result<Running, String> {
    std::fs::create_dir_all(data_dir).map_err(|e| format!("cannot create {}: {e}", data_dir.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(data_dir, std::fs::Permissions::from_mode(0o700));
    }
    let port = free_port()?;
    let rc = data_dir.join("torrc");
    std::fs::write(&rc, torrc(install_dir, data_dir, port, bridges, std::process::id()))
        .map_err(|e| format!("cannot write torrc: {e}"))?;
    let mut cmd = Command::new(tor_binary(install_dir));
    cmd.arg("-f").arg(&rc).arg("--defaults-torrc").arg(data_dir.join("torrc-defaults-none"));
    cmd.current_dir(install_dir.join("tor"));
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(target_os = "linux")]
    cmd.env("LD_LIBRARY_PATH", install_dir.join("tor"));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console window flashing up
    }
    let mut child = cmd.spawn().map_err(|e| format!("cannot start Tor: {e}"))?;
    let progress = Arc::new(AtomicU8::new(0));
    let exited = Arc::new(AtomicBool::new(false));
    let last_line = Arc::new(Mutex::new(String::new()));
    let out = child.stdout.take().ok_or("no Tor output")?;
    {
        let (progress, exited, last_line) = (progress.clone(), exited.clone(), last_line.clone());
        std::thread::spawn(move || {
            for line in BufReader::new(out).lines().map_while(Result::ok) {
                if let Some(p) = bootstrap_progress(&line) {
                    progress.store(p, Ordering::SeqCst);
                }
                if line.contains("[warn]") || line.contains("[err]") || line.contains("Bootstrapped") {
                    log::info!("[tor] {line}");
                    if let Ok(mut l) = last_line.lock() {
                        *l = line.splitn(2, "] ").nth(1).unwrap_or(&line).to_string();
                    }
                }
            }
            exited.store(true, Ordering::SeqCst);
        });
    }
    Ok(Running { child, port, bridges, started: Instant::now(), progress, exited, last_line })
}

/// How Tor connected last time on this computer, if it ever did.
fn remembered_bridges(data_dir: &Path) -> Option<bool> {
    match std::fs::read_to_string(data_dir.join(MODE_FILE)).ok()?.trim() {
        "bridges" => Some(true),
        "direct" => Some(false),
        _ => None,
    }
}

fn remember(data_dir: &Path, bridges: bool) {
    let _ = std::fs::write(data_dir.join(MODE_FILE), if bridges { "bridges" } else { "direct" });
}

/// Starts Tor if it is not running (idempotent). `install_dir` holds the unpacked bundle, `data_dir` Tor's
/// state (kept between runs so later starts take seconds). The first start uses bridges when
/// `prefer_bridges` (where Tor is known to be blocked); after that, whatever worked last time.
pub fn start(install_dir: &Path, data_dir: &Path, prefer_bridges: bool) -> Result<(), String> {
    if !installed(install_dir) {
        return Err("Tor is not installed".into());
    }
    let mut t = tor().lock().map_err(|_| "Tor state poisoned")?;
    t.install_dir = Some(install_dir.to_path_buf());
    t.data_dir = Some(data_dir.to_path_buf());
    if let Some(r) = &t.running {
        if !r.exited.load(Ordering::SeqCst) {
            return Ok(());
        }
    }
    t.failed = None;
    let bridges = remembered_bridges(data_dir).unwrap_or(prefer_bridges);
    t.running = Some(spawn(install_dir, data_dir, bridges)?);
    Ok(())
}

/// Moves Tor along: switches a direct start that does not connect to bridges, restarts a Tor that exited,
/// and gives up on bridges that do not connect. Called by `status` and while waiting for Tor.
fn supervise(t: &mut Tor) {
    let (Some(install), Some(data)) = (t.install_dir.clone(), t.data_dir.clone()) else { return };
    let Some(r) = t.running.as_mut() else { return };
    let progress = r.progress.load(Ordering::SeqCst);
    let exited = r.exited.load(Ordering::SeqCst) || matches!(r.child.try_wait(), Ok(Some(_)));
    if progress >= 100 && !exited {
        remember(&data, r.bridges);
        return;
    }
    let age = r.started.elapsed();
    let switch_to_bridges = !r.bridges && (exited || age > DIRECT_GRACE);
    if switch_to_bridges {
        let _ = r.child.kill();
        let _ = r.child.wait();
        log::warn!("[tor] no direct connection after {}s; trying the built-in bridges", age.as_secs());
        match spawn(&install, &data, true) {
            Ok(n) => t.running = Some(n),
            Err(e) => {
                t.running = None;
                t.failed = Some(e);
            }
        }
        return;
    }
    if r.bridges && (exited || age > BRIDGE_GRACE) {
        let why = r.last_line.lock().map(|l| l.clone()).unwrap_or_default();
        let _ = r.child.kill();
        let _ = r.child.wait();
        t.running = None;
        // the next start goes back to the first choice (the block may be gone, or it was a bad moment)
        let _ = std::fs::remove_file(data.join(MODE_FILE));
        t.failed = Some(if why.is_empty() { "Tor could not connect".into() } else { why });
    }
}

fn plain(state: &'static str, message: String) -> TorStatus {
    TorStatus { state, progress: 0, bridges: false, message, downloaded: 0, total: 0 }
}

/// Records why setting Tor up failed, so [`status`] reports it.
pub fn set_failed(why: String) {
    if let Ok(mut t) = tor().lock() {
        t.failed = Some(why);
    }
}

pub fn status() -> TorStatus {
    if DOWNLOADING.load(Ordering::SeqCst) {
        return TorStatus {
            downloaded: DOWNLOADED.load(Ordering::SeqCst),
            total: DOWNLOAD_TOTAL.load(Ordering::SeqCst),
            ..plain("downloading", String::new())
        };
    }
    let Ok(mut t) = tor().lock() else { return plain("failed", "Tor state poisoned".into()) };
    supervise(&mut t);
    if let Some(r) = &t.running {
        let p = r.progress.load(Ordering::SeqCst);
        let message = r.last_line.lock().map(|l| l.clone()).unwrap_or_default();
        return TorStatus { progress: p, bridges: r.bridges, ..plain(if p >= 100 { "ready" } else { "starting" }, message) };
    }
    match &t.failed {
        Some(why) => plain("failed", why.clone()),
        None => plain("absent", String::new()),
    }
}

/// The SOCKS port once Tor is connected, waiting up to `wait` for a Tor that is starting.
pub async fn ready_port(wait: Duration) -> Result<u16, String> {
    let end = Instant::now() + wait;
    loop {
        let st = status();
        match st.state {
            "ready" => {
                let t = tor().lock().map_err(|_| "Tor state poisoned")?;
                return t.running.as_ref().map(|r| r.port).ok_or_else(|| "Tor stopped".into());
            }
            "absent" => return Err("tor_absent: private search is not set up yet".into()),
            "downloading" => {}
            "failed" => return Err(format!("tor_failed: {}", st.message)),
            _ => {}
        }
        if Instant::now() >= end {
            return Err(format!("tor_starting: still connecting ({}%)", st.progress));
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
}

/// Where the liveness check connects through Tor: the search engines private search asks (DuckDuckGo's and
/// Startpage's onion addresses, and Bing through an exit relay). Any one answering means search can work:
/// an onion service that is slow or unreachable for a while must not make the button say "no internet"
/// while Tor itself is fine (seen 12-28 on a Tor running for hours: the DuckDuckGo onion timed out, the
/// open web through the same Tor answered in a second).
const CHECK_HOSTS: [&str; 3] = [
    "duckduckgogg42xjoc72x3sjasowoarfbgcmvfimaftt6twagswzczad.onion",
    "startpagel6srwcjlue4zgq3zevrujfaow726kjytqbbjyrswwmjzcqd.onion",
    "www.bing.com",
];

/// Tor can reach the internet right now. A connected Tor still says "ready" after the network is gone, so
/// the web search button asks this: a SOCKS connect through Tor to one of the search engines, nothing sent
/// over it. Always the same SOCKS login, so Tor reuses one circuit and the check costs a round trip.
pub async fn check(timeout: Duration) -> bool {
    let port = {
        let st = status();
        if st.state != "ready" {
            return false;
        }
        match tor().lock() {
            Ok(t) => match t.running.as_ref() {
                Some(r) => r.port,
                None => return false,
            },
            Err(_) => return false,
        }
    };
    // All at once; the first that opens answers (true), and false only when none opens within the time.
    let (tx, mut rx) = tokio::sync::mpsc::channel::<bool>(CHECK_HOSTS.len());
    for host in CHECK_HOSTS {
        let tx = tx.clone();
        tokio::spawn(async move {
            let dest_port = if host.starts_with("startpage") { 80 } else { 443 };
            let ok = socks_connect(port, host, dest_port, "bastywin-check").await.is_ok();
            let _ = tx.send(ok).await;
        });
    }
    drop(tx);
    tokio::time::timeout(timeout, async {
        while let Some(ok) = rx.recv().await {
            if ok {
                return true;
            }
        }
        false
    })
    .await
    .unwrap_or(false)
}

/// A bare SOCKS5 CONNECT (RFC 1928, login per RFC 1929), closed as soon as Tor says it is open.
async fn socks_connect(port: u16, host: &str, dest_port: u16, user: &str) -> std::io::Result<()> {
    use std::io::{Error, ErrorKind};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let fail = |what: &str| Error::new(ErrorKind::Other, what.to_string());
    let mut s = tokio::net::TcpStream::connect(("127.0.0.1", port)).await?;
    s.write_all(&[5, 1, 2]).await?;
    let mut two = [0u8; 2];
    s.read_exact(&mut two).await?;
    if two != [5, 2] {
        return Err(fail("SOCKS: no login method"));
    }
    let mut auth = vec![1, user.len() as u8];
    auth.extend_from_slice(user.as_bytes());
    auth.extend_from_slice(&[1, b'x']);
    s.write_all(&auth).await?;
    s.read_exact(&mut two).await?;
    if two[1] != 0 {
        return Err(fail("SOCKS: login refused"));
    }
    let mut req = vec![5, 1, 0, 3, host.len() as u8];
    req.extend_from_slice(host.as_bytes());
    req.extend_from_slice(&dest_port.to_be_bytes());
    s.write_all(&req).await?;
    let mut head = [0u8; 4];
    s.read_exact(&mut head).await?;
    if head[1] != 0 {
        return Err(fail(&format!("SOCKS: connect failed ({})", head[1])));
    }
    Ok(())
}

/// A SOCKS proxy URL with a fresh random login: Tor gives every new login its own circuit.
pub fn isolated_proxy(port: u16) -> String {
    let nonce: u64 = rand::random();
    format!("socks5h://q{nonce:x}:x@127.0.0.1:{port}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_bootstrap_progress() {
        assert_eq!(bootstrap_progress("Dec 21 10:00:01.000 [notice] Bootstrapped 45% (requesting_descriptors): Asking"), Some(45));
        assert_eq!(bootstrap_progress("[notice] Bootstrapped 100% (done): Done"), Some(100));
        assert_eq!(bootstrap_progress("[notice] Opening Socks listener"), None);
    }

    #[test]
    fn torrc_listens_only_locally_isolates_and_never_resolves_outside_tor() {
        let rc = torrc(Path::new("/opt/tor b"), Path::new("/data/tor"), 9150, false, 42);
        assert!(rc.contains("SocksPort 127.0.0.1:9150 IsolateSOCKSAuth\n"));
        assert!(rc.contains("SafeSocks 1\n"));
        assert!(rc.contains("ClientOnly 1\n"));
        assert!(rc.contains("__OwningControllerProcess 42\n"));
        assert!(rc.contains("GeoIPFile \"/opt/tor b/data/geoip\"\n"));
        assert!(!rc.contains("UseBridges"));
    }

    #[test]
    fn bridges_come_from_the_bundle() {
        let dir = std::env::temp_dir().join(format!("bw-tor-{}", rand::random::<u32>()));
        std::fs::create_dir_all(dir.join("tor/pluggable_transports")).unwrap();
        std::fs::write(
            dir.join("tor/pluggable_transports/pt_config.json"),
            r#"{"bridges":{"snowflake":["snowflake 192.0.2.3:80 AAAA"],"obfs4":["obfs4 192.0.2.4:443 BBBB cert=x iat-mode=0"],"meek":["meek_lite x"]}}"#,
        )
        .unwrap();
        let rc = torrc(&dir, Path::new("/d"), 1, true, 1);
        assert!(rc.contains("UseBridges 1\n"));
        assert!(rc.contains("ClientTransportPlugin snowflake exec pluggable_transports"));
        assert!(!rc.contains("exec \""));
        assert!(rc.contains("Bridge snowflake 192.0.2.3:80 AAAA\n"));
        assert!(rc.contains("Bridge obfs4 192.0.2.4:443 BBBB cert=x iat-mode=0\n"));
        assert!(!rc.contains("meek_lite x"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn every_search_gets_its_own_circuit() {
        let a = isolated_proxy(9050);
        let b = isolated_proxy(9050);
        assert!(a.starts_with("socks5h://q") && a.ends_with("@127.0.0.1:9050"));
        assert_ne!(a, b);
    }

    /// Unpacks a real bundle into a folder with a space and Cyrillic letters, starts Tor and searches
    /// through it: BW_TOR_BUNDLE=/path/tor-expert-bundle-....tar.gz cargo test ... -- --ignored live_tor
    #[tokio::test]
    #[ignore]
    async fn live_tor_from_bundle() {
        use crate::provider::SearchProvider;
        let archive = std::env::var("BW_TOR_BUNDLE").expect("BW_TOR_BUNDLE");
        let home = std::env::temp_dir().join(format!("bw tor Тест {}", rand::random::<u32>()));
        let (install_dir, data) = (home.join("bundle"), home.join("data"));
        assert!(!installed(&install_dir));
        install(Path::new(&archive), &install_dir).unwrap();
        assert!(installed(&install_dir));
        start(&install_dir, &data, false).unwrap();
        start(&install_dir, &data, false).unwrap(); // a second start is harmless
        let t0 = Instant::now();
        let port = ready_port(Duration::from_secs(120)).await.unwrap();
        println!("Tor ready in {:.1}s on port {port}: {:?}", t0.elapsed().as_secs_f32(), status());
        let t1 = Instant::now();
        assert!(check(Duration::from_secs(30)).await, "Tor is ready but cannot reach the internet");
        println!("liveness check took {:.1}s", t1.elapsed().as_secs_f32());
        let res = crate::private::PrivateProvider::new().search("Tor network", 3).await.unwrap();
        for r in &res {
            println!("  {} | {}", r.title, r.url);
        }
        assert_eq!(res.len(), 3);
        let _ = std::fs::remove_dir_all(home);
    }

    /// The bridges the bundle ships connect (what people in Russia or Iran get):
    /// BW_TOR_BUNDLE=... cargo test ... -- --ignored live_tor_bridges --test-threads=1
    #[tokio::test]
    #[ignore]
    async fn live_tor_bridges() {
        let archive = std::env::var("BW_TOR_BUNDLE").expect("BW_TOR_BUNDLE");
        let home = std::env::temp_dir().join(format!("bw tor bridges Мост {}", rand::random::<u32>()));
        let (install_dir, data) = (home.join("bundle"), home.join("data"));
        install(Path::new(&archive), &install_dir).unwrap();
        start(&install_dir, &data, true).unwrap();
        let t0 = Instant::now();
        let r = ready_port(Duration::from_secs(170)).await;
        let st = status();
        println!("bridges: {r:?} in {:.1}s: {st:?}", t0.elapsed().as_secs_f32());
        assert!(st.bridges);
        r.unwrap();
        let _ = std::fs::remove_dir_all(home);
    }
}
