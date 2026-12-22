# Sales specialist: design (2026-12-22)

The owner's direction of 12-22: one chat. A **"+"** under the message box lets the person pick one or more
specialists before the first message. Lead Finder becomes the **Sales** specialist: the person writes "find me
leads for my business", the leads fill a card inside the chat, then "write emails to them" fills a second card
with one message per lead. Nothing is sent and nothing is posted: the person copies or exports. Rules and laws
on contacting people are the person's responsibility. The app never refuses.

## Specialists in a chat

- A specialist = instructions (`system_prompt`) + an optional library (`pack`, RAG) + optional jobs started from
  the chat and shown as live cards (Sales: leads and messages; Translation: transcripts and subtitles, see
  `TRANSLATION_SPECIALIST.md`). Sales has no library (`pack: null`): writing to a lead is helped by that lead's
  own words, not by retrieval.
- **"+" menu** (`containers/ChatInput.tsx`, submenu "Specialists"): checkboxes, new chat only. A specialist
  whose library is not downloaded is greyed with a hint. The picks show as chips above the box. The first chip
  leads (its instructions come first).
- **Frozen at start.** The picks are saved in the thread (`metadata.bastywin.specialistIds`) when the first
  message is sent and do not change afterwards. A chat that answers by different rules halfway through is hard
  to trust, and the cards belong to the Sales chat they started in.
- **Several at once**: the lead specialist's instructions plus one line per extra specialist
  (`assistantForSpecialists`). The libraries of all of them are searched with one shared budget
  (`retrieval.specialistContext`).
- **Warning** (`specialistPick.multiSpecialistRisk`): more than one specialist on a model of 9B parameters or
  less ("answers get worse with several at once on this model"), or on a computer without a graphics card
  ("slower").
- Sales is built in (`sales/specialist.ts`, `withBuiltIns`) and cannot be deleted. The old "Agents" menu item is
  gone; the lead card links to the full list of lead searches.

## What happens in a Sales chat

```mermaid
flowchart TD
    M["Person's message"] --> R1["Router step 1 (model, ~0.4 s):<br/>answer / find_leads / write_messages<br/>+ the words that ask for it"]
    R1 -->|"answer"| C["Normal answer: Sales instructions<br/>+ 'state of this chat' line"]
    R1 -->|"find_leads"| D["Router step 2: business card<br/>(what, to whom, area, examples,<br/>difference, sender, goal, hours)"]
    R1 -->|"write_messages"| D
    D -->|"find_leads"| L["Lead search job<br/>(Lead Finder pipeline)"]
    D -->|"write_messages"| W["Settings from the request alone:<br/>channel, count, kinds, language, note"]
    W --> J["Drafts job: one message per lead,<br/>best leads first"]
    L --> LC["```bastywin-leads card in the answer"]
    J --> DC["```bastywin-drafts card in the answer"]
```

- **Router by the model, never by keywords** (`sales/router.ts`): it must understand "go ahead", "давай",
  "only the top 10". A job starts only if the model can quote the words of the last message that ask for it
  (`asAction`): a small model's guess alone never starts hours of work. Describing the business or asking a
  question is always an answer. Live test on Gemma E2B: 10/10.
- **Business card**: what the chat said, merged over what was known. "0", "none", "N/A" count as not said.
- **Message settings** are read from the request line alone (a small model reads one line best). A language
  counts only when the request names it in a short phrase the model quotes; writing the request in Russian
  does not make messages to Denver restaurants Russian.
- The Sales instructions (`specialist.ts`) make the assistant interview first: what is sold and to whom, the
  website, best clients now, where buyers are, what makes them different, who to leave out. At most three
  short questions at a time. Before messages: the sender's name and company, the one thing the reader should do,
  the tone. The assistant never lists leads or writes the messages itself: the cards do.

## Leads

The Lead Finder pipeline (`agents/leads/`, see `LEAD_AGENT_DESIGN.md`) with three additions for Sales:

- **Groups** as a third lead kind beside businesses and people: subreddits, Facebook groups, Telegram chats,
  forums and associations where buyers gather. About one search in four or five aims at groups. One lead per
  group (`groupKey`), member count when the page shows it.
- **Excerpt**: every lead keeps a short piece of its own text (their site, their post, the group's description).
  The message to that lead is built on it.
- Runs belong to a chat (`threadId`) and show as a live card: progress, Pause/Stop, limits (hours, lead count),
  filter by kind, the top 8 then "Show all", CSV and Excel export.

## Messages

One model call per lead (`sales/writer.ts`) with only that lead's facts and the sender's. Then code checks, and
at most one rewrite that names the exact problems. The better version is kept, and anything still wrong shows
in amber under the message.

| Lead | Channel | Shape |
|---|---|---|
| business with an e-mail | email | subject 2–6 words, body 60–120 words |
| business without one | message (contact form) | 50–90 words |
| person on LinkedIn | linkedin note | 280 characters or fewer |
| person who asked in a thread | reply | help first, one honest sentence about the sender, no link or pitch, 60–130 words |
| group | post | something the group is glad to read: title 4–10 words, body 90–180 words |

Rules in the prompt, all from the owner's "thoughtful, individualized, based on the content, not outright
selling":

1. Open with a specific detail from THEIR text, never a compliment template.
2. Give one useful thing for them (an idea, a fact, an answer) before saying who the sender is.
3. One plain sentence about the sender and what they do.
4. End with one low-pressure question.
5. Only facts from their text and the sender's card. No invented results, no hype, no exclamation marks.
6. Write in the lead's language unless another was asked for.
7. Report the **hook**: the words of their text the opening is built on. Code checks those words appear in their
   text, so an invented opening is caught.

Code checks: length per channel, banned phrases (EN/RU hype and "I hope this finds you well"), "!",
placeholders like `[Name]`, missing subject or title, and whether the hook is in the excerpt. The signature is a
token (`{{signature}}`) filled from the card's editable signature box; replies and posts get none.

The drafts job writes best leads first, while the search is still running. It waits when it has caught up,
pauses while the person is chatting (one local model), resumes after a restart, and can be paused or stopped
from the card.

## Exports

Both cards export **CSV** (UTF-8 with BOM, every field quoted, CRLF, so Excel reads Cyrillic) and **Excel**
(.xlsx built in `sales/xlsx.ts`, no library: bold frozen header, column widths, wrapped text).

- Leads: fit, name, kind, what, location, why, why now, link, e-mails, phones, LinkedIn, other profiles, people,
  members, their words, sources, search, engine, found at.
- Messages: name, kind, channel, to, subject or title, message with signature, built on, lead page, fit,
  location, language, check. The Excel file also has a Leads sheet.

Saved through the native dialog (`bw_save_text_as`, `bw_save_bytes_as`).

## Storage

IndexedDB `bastywin-agents` version 2: `runs`, `leads`, `log` (lead searches) plus `draftJobs` (by thread) and
`drafts` (by job). Thread metadata `bastywin.sales = { card, runIds, jobIds }` holds the business card and links
the chat to its jobs. Nothing leaves the computer except search words, through Tor, shown in the search log.

## Next steps (agreed 12-22)

1. **Send from the person's own mailbox**, once e-mail is connected: approval per batch, a daily limit per
   mailbox (about 30), only drafts the person has seen.
2. **Read replies** and suggest a follow-up in the chat.
3. No auto-posting to groups.

## Tests

- `sales/sales.test.ts`: channel choice, order and limits, language, message checks, signature, drafts job with
  one rewrite, router merge rules, card blocks, exports (zip CRC, XML escaping, CSV), groups, model size.
- `sales/sales.live.test.ts` (`LF_LIVE=1`): the router on a real local model (10 chat turns EN/RU, details,
  settings), and a full lead search plus messages (`LF_MINUTES`, `LF_WRITE`, `LF_DESC`, `LF_AREA`).
