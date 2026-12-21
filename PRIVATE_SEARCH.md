# How Bastywin's web search stays private

[Русская версия](PRIVATE_SEARCH.ru.md)

Bastywin answers from a model and a library on your own computer. Sometimes the model needs the web: today's
news, a price, a law that changed. This page explains exactly what leaves your computer when that happens, who
can see it, and how to check every claim in the code.

## In short

- **Search engines never see your address or location.** Every search goes through [Tor](https://www.torproject.org/),
  the same network Tor Browser uses.
- **Your conversation never leaves your computer.** Only short search words go out, and you see them under the
  answer ("Sent anonymously through Tor: …").
- **Three engines at once, nothing filtered.** DuckDuckGo, Startpage (Google's results) and Exa are asked
  together and their results are merged. Bastywin removes nothing by topic.
- **Bastywin's own server never sees your searches.** They do not pass through it.
- **No Tor, no search.** If Tor cannot connect, web search pauses. It never quietly searches without Tor.
- **One click turns it off.** The "Web search" button under the message box. Off means nothing about your chat
  is sent anywhere.

## What leaves your computer during a search

| What | Who receives it | What they learn |
|---|---|---|
| The search words (e.g. `river water purification tablets`) | DuckDuckGo and Startpage, through their own Tor addresses (`.onion`); Exa, through a Tor exit relay | The words, but not who or where you are. Each engine sees a different, random Tor connection. |
| A page the model opens from the results | The website, through a Tor exit relay | That someone on Tor read the page. |
| The same page, when the website refuses Tor | Exa, through Tor | The page address, but not who asked. |
| A connection check, about once a minute while web search is on | DuckDuckGo's Tor address | That a Tor connection opened. Nothing is sent over it. |

Nothing else about your chat goes out: not the conversation, not the library passages, not your name or e-mail.

## How it works

1. **Tor runs beside the app.** On first use the app downloads the Tor Project's own Tor ("Tor Expert Bundle")
   from our server, about 25 MB. Before using it, the app checks its SHA-256 against the checksum the Tor Project
   publishes and signs for that release. A file that does not match is refused. Tor then runs in the background.
   It listens only on your own computer (`127.0.0.1`) and stops when the app closes.
2. **Names are looked up inside Tor.** The app asks Tor for `duckduckgo...onion`, not for an IP address
   (`socks5h`). Tor itself refuses any request that arrives with an address looked up outside it (`SafeSocks 1`).
   So your internet provider's DNS never sees which sites you search.
3. **Every search gets new Tor circuits.** Each request uses a random Tor login, and Tor puts every login on its
   own circuit (`IsolateSOCKSAuth`). Two searches, or two engines in one search, cannot be linked by their Tor
   exit address.
4. **DuckDuckGo and Startpage are reached at their onion addresses.** That traffic never leaves the Tor network,
   so no exit relay sees it. Exa is reached through an exit over HTTPS, so the exit sees only that someone
   connected to Exa.
5. **The results are merged.** Pages that several engines list rank first (reciprocal rank fusion). If one engine
   is slow or blocked, the others still answer.
6. **There is no path around Tor.** The private search code has no direct connection. If Tor is not connected,
   the search fails, and the button says "Web search paused (Tor not connected)".

## Where Tor is blocked

In some countries (Russia and Belarus among them), direct connections to Tor are blocked. Bastywin then uses the
bridges that come with Tor (Snowflake and obfs4). These disguise the connection, so it gets through. This
happens by itself:

- If a direct connection does not work within about 45 seconds, Bastywin switches to bridges.
- On computers set to Russian or Belarusian, the first start goes straight to bridges.
- What worked is remembered for next time.

Bridges also make it hard for your internet provider to tell that you use Tor.

## What Tor does not do

To be precise about the limits:

- **The engines still see the search words.** Don't search for your own name, address or account numbers. The
  model writes the search words from your question, and you see them in the chat.
- **Without bridges, your internet provider can see that you use Tor,** though not what you search. Where that
  matters, bridges hide it.
- **A website you open sees a Tor exit,** and some sites refuse Tor. That is why Exa's copy of the page is the
  fallback.
- **Other providers are not private.** In Settings → Web search you can choose another provider (Exa directly,
  Tavily, You.com, your own SearXNG). Those connect directly, without Tor. The private one is the default.

## Check it yourself

The code is open. The parts that matter:

| Claim | Where |
|---|---|
| Tor settings: local only, `IsolateSOCKSAuth`, `SafeSocks`, bridges | [`tor.rs`](src-tauri/plugins/tauri-plugin-websearch/src/tor.rs) (`torrc`) |
| Tor download checked against the Tor Project's checksum | `tor.rs` (`bundle`, `download_and_install`) |
| Every engine and every search on a new circuit | `tor.rs` (`isolated_proxy`), [`private.rs`](src-tauri/plugins/tauri-plugin-websearch/src/private.rs) (`tor_client`) |
| The three engines, their onion addresses, the merging | `private.rs` (`search`, `fuse`) |
| No direct fallback | `private.rs`: every request is built by `tor_client` |
| Only the search words are sent | [`webSearchTool.ts`](web-app/src/lib/webSearchTool.ts) |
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
Tor connected to a Tor relay or bridge only. There are no connections to DuckDuckGo, Startpage or Exa, and no DNS
lookups for them.

The tests run the real thing. With a Tor bundle downloaded as above, this unpacks it, starts Tor (directly, then
through bridges) and searches through it:

```sh
BW_TOR_BUNDLE=$PWD/tor-expert-bundle-linux-x86_64-16.0.4.tar.gz \
  cargo test --manifest-path src-tauri/plugins/tauri-plugin-websearch/Cargo.toml --no-default-features \
  -- --ignored --test-threads=1 live_tor
```
