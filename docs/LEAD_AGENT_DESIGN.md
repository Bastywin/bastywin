# Lead Finder agent: design (draft for the owner, 2026-12-21)

The first **agent** in Bastywin. Specialists answer questions from local libraries, offline. Agents are different:
they work on the web for hours or days, use the local model to plan and read, and build a result such as a
lead list.

## What the person does

1. Describes the business. This is the only required field; more detail gives better leads.
2. Optional: a website, example clients, the area (city, country, "worldwide"), languages, who to leave out, and
   how long to run (8 h / 24 h / 48 h / 72 h / until N leads).
3. Checks a one-screen **profile** the agent writes from that input: who buys, which roles decide, buying
   triggers and lookalike companies. They edit it or press Start. This takes about 2 minutes.
4. Watches leads appear in a table, or closes the window. The agent keeps running from the tray and survives a
   restart or sleep. Each lead has contacts, a fit score with a reason, a "why now" line, and a source link for
   every fact. Leads export to CSV/XLSX.

## How it works

```mermaid
flowchart TD
    B["Brief<br/>(description, site, examples, area)"] --> P["Profile<br/>buyers, roles, triggers, lookalikes"]
    P --> A["Angle generator<br/>(model writes search queries)"]
    A --> Q[("Query queue")]
    Q --> S["Search: DuckDuckGo, Startpage, Bing, Exa<br/>through Tor, polite pacing"]
    S --> T["Triage by title + snippet<br/>company / list / news / noise"]
    T -->|"list or directory"| L["Mine the list:<br/>many companies"]
    T -->|"company"| X["Read the site through Tor<br/>regex: emails, phones, socials<br/>model: what they do, place, fit"]
    L --> X
    X --> C["Contacts: /contact, /about, /team,<br/>imprint, 'name + email' searches"]
    C --> N["News and triggers, last 90 days"]
    N --> D[("Leads DB: deduped by domain,<br/>scored, every fact with its source")]
    D -->|"each good lead"| A
    D --> U["Leads table + export + 'new top leads' notice"]
```

**Angles.** The model keeps writing new queries from the profile across many angles. Each angle runs for every
area and language:

- industries and their sub-niches;
- job titles of buyers;
- triggers: hiring, a new location, funding, new regulation, tenders;
- directories, associations, trade-show exhibitor lists, marketplaces, review sites, government registries;
- job posts that reveal a need;
- **lookalikes** of example clients and of every good lead found.

Angles that produce leads get more queries; dead angles are retired. This feedback loop is what makes a 72-hour
run worthwhile instead of repeating itself.

**Cheap steps first.** Regex and rules do what they can before the model: emails, phones, social links, address
patterns, domain dedupe and known junk sites. The model gets only trimmed text with a fixed JSON form to fill.
llama.cpp grammar makes even a small model's JSON valid.

**Contacts.** Contacts come only from public pages and search snippets. Each contact carries:

- a confidence level: *found on page*, *seen in a search snippet*, or *pattern guess* (labelled as a guess);
- its source URL.

The agent never logs into sites and never sends mail to test addresses: Tor blocks mail ports, and a test mail
would reveal us.

## Fit with what exists

- **Search:** the private search added today (all engines, chosen in Settings) is the agent's tool. The agent
  records which engines produce real leads. That gives the owner the "try different versions" comparison for free.
- **Reading pages:** the same Tor reader as the answer links.
- **Model:** the person's local model, through the same llama-server.
- **Runner (new):** a background job runner in Rust (Tauri), not the chat window.
  - All state lives in SQLite: job, queue, pages, leads, contacts, events. A run resumes exactly where it
    stopped.
  - It runs at low priority and pauses its model use while the person is chatting.
- **Agent packs (new):** the agent's prompts, JSON forms, angle catalogue and junk-site list are a versioned pack
  downloaded from our VPS, like specialist libraries. We improve the agent without a new app release, and later
  agents (others are coming) reuse the same runner.
- **Privacy:** the description, profile and leads stay on the computer. Only search words and page requests go
  out, through Tor. A query log shows exactly what was sent, as in chat.

## How far a weak laptop gets

On a $700 laptop with Gemma 4 E2B on 4 CPU threads (measured today: about 120 tokens/s to read and 12 tokens/s to
write):

| Step | Model time | Per hour |
|---|---|---|
| Triage, 10 results in one call | ~15 s | ~240 batches = 2,400 results |
| Read one company page (~1,500 tokens in, ~150 out) | ~25 s | ~140 pages |
| 72-hour run | | **~5,000–8,000 company pages read**, typically 500–2,000 qualified leads depending on niche |

The model is the bottleneck, not search: Tor searches are paced at about 1 per 10–20 s per engine to avoid bans.
A machine with a GPU is 5–20 times faster.

## Build plan

1. **MVP:**
   - runner + SQLite + resume;
   - brief → profile → angles → search → triage → read → leads table → CSV;
   - progress screen (queries, pages, leads, engine scoreboard).
   - Tested with a Windows e2e run on a short 15-minute job.
2. **v2:** contact enrichment, news/"why now", lookalike expansion, angle feedback loop, "new top leads"
   notifications, XLSX.
3. **v3:** schedules (weekly refresh, new leads only), CRM/CSV formats for Zoho/Brevo, a second agent on the same
   runner.

## Owner decisions (2026-12-21)

- Leads: businesses **and** private persons (some target clients are not businesses).
- LinkedIn: yes, through search-engine snippets only (no LinkedIn login).
- Runs only on the person's computer, never on our server.
- Free.
- The person sets the time or a lead limit before the run, sees leads as they come, and can stop at any time
  ("that's enough"), pause, continue, or change the limits.

## Built (branch bastywin-agents)

- `web-app/src/bastywin/agents/leads/`: pipeline (pure, testable), prompts, contact patterns, IndexedDB store,
  app runtime, CSV; screen `routes/agents`.
- Live test harness: `live.test.ts` with `LF_LIVE=1`, a llama-server, and `cargo run --example bw_web` (search
  and page reading over Tor as a local service).
- Lesson from the first live test (Gemma 4 E2B): searches containing the product words found **competitors**.
  The profile now states what we sell and the words that mark sellers. Searches leave the product words out, and
  every check knows the offer.
- Live run 5 (uniform maker, Denver, 25 min, Gemma 4 E2B on DGX-1 CPU threads): 35 searches, 432 results,
  24 pages, **11 real buyers** (restaurants and coffee shops) with 20 contacts, mostly real e-mails
  (lou@lerougarou.com, events@altenorestaurant.com, manager@bluesparrowcoffee.com). No competitors.
  - What worked: the model only picks a buyer *type* from a numbered list and the score is worked out in code;
    "best of" list pages are recognised by their title, and their entries are looked up by name.
  - Fixed after it: a restaurant labelled a "person" (the kind now follows the matched type; a LinkedIn
    profile stays a person); sample addresses such as jane.doe@ and e@gmail.com are dropped.
  - Bottleneck: the model worked 273 s of 1,500 s. The rest was Tor and search pacing, so a weak laptop keeps up.
- **Private buyers** (solar installer for homeowners, Austin; runs 6-9, 20 min each):
  - Runs 6-7 found only companies (designers, builders, solar competitors). Private people publish no contact
    page, reddit and Quora were on the "never a buyer" list, and list pages led to insurers and farmers markets.
  - Now, when only people buy: searches are written the way people ask on forums ("solar panels worth it Austin
    reddit"), there are no company leads and no lists, and thread pages go to a forum reader. The lead is the
    person or thread, their own words, and the link to answer in. The model sorts threads by intent (asks for a
    seller > considering > has the problem); threads must name the area.
  - Run 9: 40 leads, nearly all real Austin threads ("Solar Company Recommendations?", "Solar panel quote.
    Reasonable?", "Are solar panels worth it here?"). A few misses remain (car batteries). Old threads are not
    told apart from new ones yet.
