# How Bastywin's web search works, and why it is private and uncensored

[Русская версия](PRIVATE_SEARCH.ru.md) · [User guide](GUIDE.md) · [About abliterated models](ABLITERATED_MODELS.md)

Bastywin answers from a model and a library that run on your own computer. Sometimes the model needs the web:
today's news, a price, a law that changed. This page explains what leaves your computer when that happens, who
can see it, what is filtered (nothing, by us), and how to check every claim in the code.

Described here: version 0.1.3 and later.

## In short

- **Search engines never see your address or location.** Every search goes through [Tor](https://www.torproject.org/),
  the same network Tor Browser uses.
- **Your conversation never leaves your computer.** Only short search words go out, and you see them under the
  answer ("Sent anonymously through Tor: …").
- **Several engines at once, filters off.** DuckDuckGo, Startpage (Google's results), Bing and Exa are asked
  together, with their SafeSearch turned off, and their results are merged. Bastywin removes nothing by topic.
  You choose the engines in **Settings → Web search → Search engines** (all on by default). Bing answers Tor users
  with unrelated pages about half the time; Bastywin drops results that share no word with the question.
  Tested 12-21 and left out because they block Tor: Qwant, Brave, Yandex, Mojeek, Yahoo, Ecosia, MetaGer.
- **.onion sites too, if you want.** One switch adds Ahmia, a search engine for sites that exist only inside Tor.
- **Links in answers open through Tor as well.** Clicking a source reads the page inside Bastywin, through Tor.
  Your normal browser is offered as a second step, clearly marked "outside Tor".
- **The model answers without refusals.** Bastywin's models are "abliterated": their built-in refusals have been
  removed ([what that means](ABLITERATED_MODELS.md)).
- **Bastywin's own server never sees your searches.** They do not pass through it.
- **No Tor, no search.** If Tor cannot connect, web search pauses. It never quietly searches without Tor.
- **One click turns it off.** The web search button under the message box. Off means nothing about your chat is
  sent anywhere.

## The whole path, in one picture

```mermaid
flowchart LR
    subgraph PC["Your computer"]
        Q["Your question<br/>(stays here)"] --> M["Local model"]
        M -->|"short search words only"| T["Tor<br/>(runs beside the app)"]
        T -->|"results, page text"| M
        M --> A["Answer with sources"]
    end
    T ==>|"encrypted, 3 relays"| TN(("Tor network"))
    TN --> DDG["DuckDuckGo<br/>.onion"]
    TN --> SP["Startpage<br/>.onion"]
    TN --> AH["Ahmia .onion<br/>(optional)"]
    TN --> EX["Exit relay"] --> EXA["Exa"]
    EX --> WEB["Web pages<br/>the model opens"]
```

The thick line is the only thing your internet provider sees: an encrypted connection to a Tor relay (or, where
Tor is blocked, to a disguised bridge). It cannot see which engines you asked, what you asked, or which pages
were read.

## What leaves your computer during a search

| What | Who receives it | What they learn |
|---|---|---|
| The search words (e.g. `river water purification tablets`) | DuckDuckGo and Startpage, at their own Tor addresses (`.onion`); Exa, through a Tor exit relay; Ahmia at its `.onion` address if you turned it on | The words, but not who or where you are. Each engine sees a different, random Tor connection. |
| Up to three pages the model opens from the results | Each website, through a Tor exit relay | That someone on Tor read the page. |
| The same page, when the website refuses Tor (Yandex, 2GIS, Habr and others) | The website, **directly from your computer** (since 0.1.7); with "Warn me when a site turns Tor away" on, Exa's copy through Tor first, then the app asks you | Directly: your internet address, like any visit from a browser. Exa: the page address, but not who asked. |
| A page you open from an answer | The website, through Tor (in the in-app reader) | That someone on Tor read the page. |
| A connection check, about once a minute while web search is on | DuckDuckGo's Tor address | That a Tor connection opened. Nothing is sent over it. |

Nothing else about your chat goes out: not the conversation, not the library passages, not your name or e-mail.
The search words are not written to Bastywin's log files either.

## One question, step by step

```mermaid
sequenceDiagram
    autonumber
    participant You
    participant Model as Local model
    participant Tor
    participant Engines as DuckDuckGo · Startpage · Exa (· Ahmia)
    participant Site as Websites
    You->>Model: question (never leaves the computer)
    Model->>Model: writes short search words
    Model->>Tor: search words
    Tor->>Engines: one new circuit per engine
    Engines-->>Tor: results
    Tor-->>Model: merged list (best first)
    loop up to 3 pages
        Model->>Tor: open a result
        Tor->>Site: through a Tor exit
        Site-->>Model: page text (first 4,000 characters)
    end
    Model-->>You: answer + sources + the search words that were sent
```

Per question the model may search twice and read up to three pages. Each page is cut to its first 4,000
characters, so three pages fit beside your question even on small models.

## Why it is private

1. **Tor runs beside the app.** On first use the app downloads the Tor Project's own Tor ("Tor Expert Bundle",
   about 25 MB) from our server. Before using it, the app checks its SHA-256 against the checksum the Tor Project
   publishes and signs for that release. A file that does not match is refused. Tor listens only on your own
   computer (`127.0.0.1`) and stops when the app closes.
2. **Names are looked up inside Tor.** The app asks Tor for `duckduckgo...onion`, not for an IP address
   (`socks5h`). Tor itself refuses any request that arrives with an address looked up outside it (`SafeSocks 1`).
   Your internet provider's DNS never sees which sites you search.
3. **Every search gets new Tor circuits.** Each request uses a random Tor login, and Tor puts every login on its
   own circuit (`IsolateSOCKSAuth`). Two searches, or two engines in one search, cannot be linked by their exit.
4. **Onion addresses where they exist.** DuckDuckGo, Startpage and Ahmia are reached at their `.onion` addresses,
   so that traffic never leaves the Tor network and no exit relay sees it. Exa is reached over HTTPS through an
   exit: the exit sees only that someone connected to Exa.
5. **There is no path around Tor.** The private search code has no direct connection. If Tor is not connected,
   the search fails, and the button says "Web search paused (Tor not connected)".
6. **Links you click stay in Tor too.** A source link in an answer opens in Bastywin's reader, which fetches the
   page through Tor. "Open in browser (outside Tor)" is a separate button that says what it does.

## Why it is uncensored

"Uncensored" here means: **Bastywin adds no filter of its own, anywhere in the chain**, and turns off the filters
it can turn off.

| Layer | What Bastywin does |
|---|---|
| The engines' adult/violence filters ("SafeSearch") | Turned off in every request: DuckDuckGo `kp=-2`, Startpage `qadf=none`. |
| Which results are shown | All engines' results are merged as they come. Nothing is dropped by topic, keyword or site. |
| Sites ordinary engines don't list | Optional Ahmia search for `.onion` sites. |
| Sites that block your country | Pages are read through a Tor exit in another country, so country blocks don't apply. |
| Tor itself blocked in your country | Automatic bridges (Snowflake, obfs4), see below. |
| The model refusing to answer | Abliterated models: the refusal behaviour is removed ([details](ABLITERATED_MODELS.md)). |

What Bastywin cannot change: each engine still decides what is in its own index. Pages removed from an engine
by law (for example copyright removals) stay removed from that engine, and Ahmia keeps its own blocklist of child
abuse sites. Asking several engines at once is the best defence against any one engine's gaps.

## Where Tor is blocked

In some countries (Russia and Belarus among them), direct connections to Tor are blocked. Bastywin then uses the
bridges that come with Tor (Snowflake and obfs4). These disguise the connection, so it gets through.

```mermaid
flowchart TD
    S["Web search turned on"] --> L{"Computer set to<br/>Russian or Belarusian,<br/>or bridges worked last time?"}
    L -->|"no"| D["Connect to Tor directly"]
    L -->|"yes"| B["Connect through bridges<br/>(Snowflake, obfs4)"]
    D -->|"connected"| OK["Private web search on"]
    D -->|"nothing after ~45 s"| B
    B -->|"connected"| OK
    B -->|"nothing after ~3 min"| P["Web search paused<br/>(Tor not connected)<br/>tries again later"]
    OK --> R["What worked is remembered"]
```

Bridges also make it hard for your internet provider to tell that you use Tor.

## What Tor does not do

- **The engines still see the search words.** Don't search for your own name, address or account numbers. The
  model writes the search words from your question, and you see them in the chat.
- **Without bridges, your internet provider can see that you use Tor,** though not what you search.
- **A website sees a Tor exit,** and some sites refuse Tor. Since 0.1.7 such a page is read directly from your
  computer, without asking, and that website sees your internet address (searches always stay in Tor). Turn on
  **Settings → Web search → "Warn me when a site turns Tor away"** to be asked first: Bastywin then tries Exa's
  copy of the page through Tor, and asks before reading the site directly. A lead search running in the
  background never asks: it skips such a page.
- **Other providers are not private.** In Settings → Web search you can choose another provider (Exa directly,
  Tavily, You.com, your own SearXNG). Those connect directly, without Tor, and links open in your browser. The
  private one is the default.

## Check it yourself

The code is open. The parts that matter:

| Claim | Where |
|---|---|
| Tor settings: local only, `IsolateSOCKSAuth`, `SafeSocks`, bridges | [`tor.rs`](src-tauri/plugins/tauri-plugin-websearch/src/tor.rs) (`torrc`) |
| Tor download checked against the Tor Project's checksum | `tor.rs` (`bundle`, `download_and_install`) |
| Every engine and every search on a new circuit | `tor.rs` (`isolated_proxy`), [`private.rs`](src-tauri/plugins/tauri-plugin-websearch/src/private.rs) (`tor_client`) |
| The engines, their onion addresses, SafeSearch off, the merging | `private.rs` (`ddg`, `startpage`, `ahmia`, `fuse`) |
| No direct fallback | `private.rs`: every request is built by `tor_client` |
| No search words in logs | `private.rs` (`strip_urls`) |
| Only the search words are sent; 2 searches, 3 pages, 4,000 characters | [`webSearchTool.ts`](web-app/src/lib/webSearchTool.ts) (`WEB_BUDGET`, `PAGE_MAX_CHARS`) |
| Links in answers read through Tor | [`reader.ts`](web-app/src/bastywin/reader.ts), [`ReaderDialog.tsx`](web-app/src/bastywin/components/ReaderDialog.tsx) |
| The button and "Sent anonymously through Tor" | [`ChatInput.tsx`](web-app/src/containers/ChatInput.tsx), [`ChainOfThoughtGroup.tsx`](web-app/src/containers/message/ChainOfThoughtGroup.tsx) |

To check the Tor files on our server against the Tor Project's signed list:

```sh
curl -O https://ai.bastyon.mobi/dl/tor/sha256sums-signed-build.txt
curl -O https://ai.bastyon.mobi/dl/tor/sha256sums-signed-build.txt.asc
gpg --auto-key-locate nodefault,wkd --locate-keys torbrowser@torproject.org
gpg --verify sha256sums-signed-build.txt.asc sha256sums-signed-build.txt
curl -O https://ai.bastyon.mobi/dl/tor/tor-expert-bundle-windows-x86_64-16.0.4.tar.gz
sha256sum -c --ignore-missing sha256sums-signed-build.txt
```

To watch the traffic: while the app searches, a network monitor (Wireshark, or `netstat`/`ss`) shows the app's
Tor connected to a Tor relay or bridge only. There are no connections to DuckDuckGo, Startpage, Exa or Ahmia, and
no DNS lookups for them.

The tests run the real thing. With a Tor bundle downloaded as above, this unpacks it, starts Tor (directly, then
through bridges) and searches through it:

```sh
BW_TOR_BUNDLE=$PWD/tor-expert-bundle-linux-x86_64-16.0.4.tar.gz \
  cargo test --manifest-path src-tauri/plugins/tauri-plugin-websearch/Cargo.toml --no-default-features \
  -- --ignored --test-threads=1 live_tor
```
