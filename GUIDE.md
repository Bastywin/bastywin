# Bastywin user guide

[Русская версия](GUIDE.ru.md) · [How web search works](PRIVATE_SEARCH.md) · [About abliterated models](ABLITERATED_MODELS.md)

Bastywin is a set of AI specialists (survival, farming, repair and more) that run on your own computer and keep
working without the internet. This guide takes you from download to your first private web search.
Web search through Tor, .onion sites and reading links through Tor come with version 0.1.3.

## The first ten minutes

```mermaid
flowchart LR
    I["1. Install"] --> S["2. Sign in<br/>(e-mail or Bastyon)"]
    S --> M["3. Models:<br/>take the recommended one"]
    M --> P["4. Specialists:<br/>download a library"]
    P --> C["5. Ask"]
```

### 1. Install

Download Bastywin from **https://ai.bastyon.mobi/** (Windows, macOS, Linux) and run the installer. Updates arrive
by themselves later.

### 2. Sign in, once

Signing in needs the internet once; after that Bastywin works fully offline. Choose **one** way:

- **E-mail**: you get a code by e-mail and type it in.
- **Sign in with Bastyon**: the app shows a short code and a QR code; approve it in Bastyon. No e-mail is asked
  for.

The two are never linked: the server knows either your e-mail or your public Bastyon address, never both.

### 3. Pick a model

Open **Models**. Bastywin looks at your graphics card and memory and recommends a model, with a bigger but slower
option next to it. All models are "abliterated", meaning they answer without refusals
([what that means](ABLITERATED_MODELS.md)).

| Your computer | Good start |
|---|---|
| 8 GB of memory | Gemma 4 E2B |
| 12–16 GB | Gemma 4 E4B or Gemma 4 12B |
| Graphics card with 24 GB+, or a Mac with 32 GB+ | Qwen 3.8 27B |
| 32–64 GB | Qwen 4 35B-A3B |

### 4. Download a library

Open **Specialists** and press **Download library** on the specialist you need. The library is a curated set of
books and guides that stays on your computer. The specialist searches it before it answers, so it works with no
internet at all.

### 5. Ask

Type your question or press the microphone and speak (Russian or English). The answer names the books and pages
it used in a "Sources" line at the end.

## How an answer is made

```mermaid
flowchart TD
    Q["Your question"] --> L["Search the offline library<br/>(on your computer)"]
    L --> E{"Enough to answer?<br/>Needs today's facts?"}
    E -->|"enough"| A["Answer + Sources"]
    E -->|"needs the web, and web search is on"| W["Private web search<br/>through Tor"]
    W --> A
    E -->|"needs the web, but web search is off"| A2["Answer from the library"]
```

## Web search

The button under the message box shows the state of web search. Click it to turn web search on or off.

```mermaid
stateDiagram-v2
    state "Web search off" as Off
    state "Getting private search ready… (Tor, ~25 MB, once)" as Getting
    state "Connecting privately… %" as Connecting
    state "Private web search on" as On
    state "Web search paused (Tor not connected)" as Paused
    state "Web search paused (offline)" as Offline
    [*] --> Off: you turned it off
    [*] --> Getting: first use
    Getting --> Connecting
    Connecting --> On
    Connecting --> Paused: no connection
    Paused --> Connecting: tries again by itself
    On --> Offline: internet lost
    Offline --> Connecting: internet back
    On --> Off: click
    Off --> Connecting: click
```

- **On**: when the model searches, the chat shows "Sent anonymously through Tor:" followed by the exact words that
  were sent. Nothing else from your conversation leaves the computer.
- **Off**: nothing about your chat is sent anywhere. The specialist answers from its library.
- **Paused**: Bastywin never searches without Tor. It waits and retries.

The first start takes from a few seconds to a few minutes: Bastywin downloads Tor from our server, checks it
against the Tor Project's signed checksum, and connects. Later starts take seconds.

### Russia, Belarus and other places that block Tor

You don't need to do anything. If a direct connection does not work, Bastywin switches to the bridges that come
with Tor (Snowflake and obfs4), and remembers what worked. On computers set to Russian or Belarusian it starts
with bridges straight away. A bridge connection can take up to three minutes the first time.

### Also search .onion sites

**Settings → Web search → Also search .onion sites.** This adds Ahmia, a search engine for sites that exist only
inside the Tor network. It is off by default: answers may take a little longer, and onion sites are less
reliable.

### Opening the sources of an answer

While private web search is on, clicking a link in an answer opens it **inside Bastywin**, read through Tor:

```mermaid
flowchart LR
    C["Click a link<br/>in the answer"] --> R["Bastywin reader:<br/>page text read through Tor<br/>(site doesn't see your address)"]
    R -->|"you choose"| B["Open in browser (outside Tor)<br/>site sees your address"]
    R -->|".onion page"| O["Read here only<br/>(or in Tor Browser)"]
```

If a site does not let the page be read through Tor, the reader says so and offers your browser, clearly marked
"outside Tor". With web search off, links open in your browser as usual.

### Good habits

- **Don't put personal details in questions that may go to the web**: your name, address, account or passport
  numbers. The search words come from your question, and the search engines see the words (never who you are).
- **Check important answers.** Look at the sources line, and open the sources.
- **Want no internet at all?** Turn web search off. Everything else works offline.

## Settings worth knowing

| Where | What |
|---|---|
| Button under the message box | Web search on / off |
| Settings → Web search | Search provider (private through Tor is the default), .onion sites |
| Settings → Privacy | What the server knows about you; web search switch |
| Models | Download, switch or remove models |
| Specialists | Download, update or remove libraries |
| Account | Sign out, sign out everywhere, delete the account |

Choosing another search provider in Settings → Web search (Exa directly, Tavily, You.com, your own SearXNG) turns
off the Tor protection: those connect directly.

## When something is wrong

| You see | What to do |
|---|---|
| "Getting private search ready…" for a long time | Slow internet: the Tor download is ~25 MB. Wait, or turn web search off for now. |
| "Web search paused (Tor not connected)" | Bastywin keeps trying, including bridges. If it never connects, your network may block even bridges; turn web search off and use the libraries. |
| "Web search paused (offline)" | No internet. Answers come from the libraries. |
| A page "did not let the page be read through Tor" | Some sites refuse Tor. Use "Open in browser (outside Tor)" if you accept that the site sees your address. |
| Answers are slow | Pick a smaller model in Models, or close other heavy programs. |
| The model is unsure or wrong | Ask it to search the web, or open the sources to check. |
