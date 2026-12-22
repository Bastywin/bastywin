# Translation specialist: design (2026-12-22)

The owner's direction of 12-22: a local Translation specialist for text and, more importantly, video and audio:
transcription and translation, chosen with the "+" under the message box like Sales, in the same one chat. A
Perplexity-written plan was given as a starting point ("don't follow it exactly, adapt it, improve it").

## Two kinds of specialists

A specialist = instructions + an optional library (RAG) + optional **jobs**.

| Kind | What it does | Examples |
|---|---|---|
| Chat only | answers in the chat by its instructions, with its library | domain experts with a pack |
| Chat + jobs | also starts long work from a chat message; the work shows as a live card in the chat, keeps going in the background, resumes after a restart, exports files | Sales (leads, messages), Translation (transcripts, subtitles) |

A job starts only when the model, reading the last message, quotes the words that ask for it (`router.ts`).
Everything else is an ordinary answer. Text translation is an ordinary answer: the specialist's instructions make
it translate the whole text, one version, register kept.

## What happens in a Translation chat

```mermaid
flowchart TD
    M["Person's message"] --> R["Router (model): answer / transcribe /<br/>translate_media / glossary<br/>+ the words that ask for it"]
    R -->|answer| A["Normal answer: translation of text,<br/>questions about the transcript<br/>(latest transcript goes in with the message)"]
    R -->|"transcribe / translate_media"| D["Details: spoken language, target,<br/>glossary pairs; file path in the message"]
    D --> J["Media job + ```bastywin-media card"]
    R -->|glossary| G["Term joins the latest job's glossary;<br/>its translated lines are translated again"]
    J --> F{"File given?"}
    F -->|no| C["Card: Choose a file"]
    F -->|yes| S["Speech model ready (one-time download,<br/>the dictation model)"]
    C --> S
    S --> AU["Sound decoded by the app<br/>(16 kHz mono)"]
    AU --> P["Cut into pieces of at most 285 s<br/>at the quietest 0.2 s"]
    P --> T["whisper.cpp in the engine, piece by piece:<br/>lines with times, saved at once"]
    T -->|target set| TR["Local model translates 24 lines /<br/>1400 characters at a time:<br/>3 lines before + glossary in the prompt"]
    TR --> Q["Code checks each line; one fix<br/>request naming the problems;<br/>per line the better version kept"]
    T -->|no target| E["Done: TXT, SRT, VTT, Markdown"]
    Q --> E2["Done: SRT translated / original,<br/>bilingual SRT, VTT, TXT, Markdown"]
```

## Changes to the given plan, and why

| The plan said | We do | Why |
|---|---|---|
| Python, faster-whisper, ffmpeg, yt-dlp | whisper.cpp already linked into the engine (`jan-llama-worker`), decoding in Rust (symphonia) | nothing to install on a user's Windows PC; the same speech model as dictation, already downloaded by many |
| a separate app tab, hardware panel, benchmark | the chat card shows progress and time left from the speed so far | one chat for everything (owner); the card measures the real speed on that PC |
| ASR and LLM never in memory together | the speech model is dropped right after the last piece (`unload=1`), before the translation starts | same goal |
| 1–2 minute segments | 285 s pieces for whisper (its 30 s windows run inside), 24-line batches for translation | fewer cuts in the middle of a sentence; each piece and batch saved, so a restart loses at most one |
| RAG over earlier translations | glossary first (from the chat: "translate X as Y"; also given to the speech model so names are spelled right) | most of the gain for little cost; RAG later if needed |
| QC: leftovers, numbers, length, loops + reviewer pass + 5% back-translation | the same code checks, one fix pass with the problems named; no back-translation | back-translation doubles the model time on a laptop for little signal |
| TranslateGemma 4B/12B presets, pivot/compare modes | TranslateGemma 4B and 12B as optional downloads ("For translation" on the Models page); when one is installed it translates everything (text in the chat, videos, recordings; owner 12-22), otherwise the chat model does; no pivot/compare modes | owner 12-22: the person decides what to download; each card says what the model is for and whether it is worth it on that computer |
| download links with yt-dlp | links download directly (yt-dlp + Deno, a one-time download of the official builds, checksums checked); the card says the site sees the internet address | owner 12-22: direct, with a clear note (YouTube over Tor is mostly blocked) |

## Translation models (TranslateGemma)

Catalog key `translation` (app versions before 0.1.7 ignore it, so they never offer these as chat models):
TranslateGemma 4B (Q4_K_M 2.5 GB, Q6_K, Q8_0) and 12B (Q4_K_M 7.3 GB, Q6_K, Q8_0), community GGUF builds of Google's
weights from Hugging Face, checksums in the catalog. Their chat template accepts only one text with language codes
(the OpenAI message form drops the codes, and a plain message raises an error), so:

- the app sends Google's own prompt as a raw completion (`complete()` in the llamacpp extension, engine route
  `/v1/completions`);
- chat pickers never list them (`isTranslationModel`);
- 8 lines go in as one numbered text; a reply that does not give back exactly lines 1..8 (the model joins or splits
  sentences that run across lines) is not trusted and those lines are translated one at a time;
- a glossary cannot be asked for: its terms are written into the original as their translation first, and the model
  keeps and declines them ("ΔΕΘ" -> "На Салоникской ярмарке");
- lines with a problem are translated again on their own, the version with fewer problems kept.

Text in the chat (owner 12-22: "if downloaded, it should translate all"): the router (chat model, plain
`key: value` lines, not JSON) says `translate_text`; a second request names where the text is (this message, the
person's message before, the last answer) and quotes its first and last words; code cuts the text out between them
(a small model never rewrites a long text), with fallbacks: the message without the request words, the part after
the first colon. A message that is only a text in another language (no question) counts too. The target is the one
named, else the person's language (the app's when they only pasted a text). The text goes to TranslateGemma in
pieces of up to 1200 characters between paragraphs, layout kept, the chat's glossary written in first; the answer
ends with the model's name. Live 12-22 (Gemma E2B router, TranslateGemma 4B): 5 of 5 chat messages right, each
translation 0.3-0.4 s on the graphics card.

The Models page verdict per computer: too big ("don't download it"), slow ("not recommended here"), not needed (the
chat model in use translates as well: catalog `better_than_rank`, 4B beats ranks 1-2, 12B ranks 1-3), or good.

## Pieces

| Part | File |
|---|---|
| Segments with times from whisper.cpp | `src-tauri/plugins/tauri-plugin-llamacpp/shim/jan_whisper_shim.cpp` (`jan_whisper_transcribe_segments`), `src/engine/whisper.rs`, `src/engine/http.rs` (`/v1/audio/transcriptions?segments=1&translate=&prompt=&unload=`) |
| Decoding video and audio (MP4/MOV/M4A AAC, MKV/WebM Vorbis, MP3, WAV, FLAC, OGG) | `src-tauri/src/core/media/` (`bw_media_audio`, `bw_media_samples`, `bw_media_write`, `bw_media_remove`), files in `<data>/bastywin/media/`, removed after transcription |
| Engine call from the app | `extensions/llamacpp-extension/src/index.ts` `transcribeSegments` |
| Job runner (resumable) | `web-app/src/bastywin/translate/runner.ts` |
| Cutting, subtitles, translation and checks | `chunks.ts`, `subtitles.ts`, `translator.ts` |
| Router, details, glossary | `router.ts`, `runtime.ts` |
| Card | `MediaCard.tsx` (status, progress, time left, glossary, lines with problems in amber, Pause/Stop/Continue, exports) |
| Storage | IndexedDB `bastywin-translate` (`jobs` by thread, `segments` by job) |

Subtitle rules: at most two lines of 42 characters per cue; a long line is split with its time shared by length.
Bilingual SRT: translation above the original.

Line checks: missing line; not translated; a glossary term in the original but not in the translation (endings
may change: "ярмарка" / "ярмарке"); a word left in the original non-Latin script, or less than 60% of the letters
in the target's script; numbers differ (5 000 = 5.000 = 5000); length ratio far off; a word repeated over and
over (a known small-model loop).

The model answers in plain numbered lines ("1. ..."), not JSON. Under a JSON grammar Gemma E2B sometimes wrote
only blank space until its token limit (6 of 16 batches on 12-22; the glossary prompt every time). A reply with
no usable line is asked once more, warmer and with more room; then the batch is halved, down to one line; a line
that still fails shows in amber and the job goes on.

Subtitle credits whisper invents over music ("Υπότιτλοι AUTHORWAVE", "Субтитры сделал ...") are dropped: only
short lines that are nothing but such a credit.

## Measured (12-22, DGX-1 CPU, debug engine build, 8 threads)

| Step | Result |
|---|---|
| Decoding (app, symphonia) | MP3 268 s in 3.8 s; MP4 AAC 268 s in 1.4 s; MP3 241 s in 3.4 s |
| Transcription, whisper large-v3-turbo q5_0 | 509 s of Greek (ERT Rhodes, two clips) in 349 s: 96 lines, language found by itself |
| Stop after piece 1, start again | only piece 2 read again, nothing lost |
| Translation, Gemma E2B | 96 lines into Russian in 20-22 s (6 requests), into English in 15-16 s from the same transcript |
| Glossary ("ΔΕΘ = Салоникская ярмарка") | without: "на саммите" / "на прошлой неделе"; with: "На Салоникской ярмарке" 3 of 3 |
| Lines left in amber | 1 of 96 (the invented credit, now dropped) |

| TranslateGemma 4B Q4_K_M, engine, processor only (4 threads) | same 96 lines: Russian 114 s (22 requests), English 92 s (13), no line left with a problem; glossary 1 of 1 |
| TranslateGemma vs Gemma E2B | more accurate ("противоракетной обороны" where E2B wrote "контрблока"; E2B's "расправились с господином Локтаки" is a mistranslation) |

Windows laptops without a graphics card still need measuring; the card shows the real speed and time left.

## Not done yet

1. **Opus audio** (WebM from browsers, Telegram voice notes): symphonia has no Opus decoder. Plan: decode in the
   webview (`AudioContext.decodeAudioData`) and write through `bw_media_write`.
2. **Editor**: edit a line in the card; a corrected name goes to the glossary.
3. **Burned-in subtitles** and dubbing (the TTS engine exists).
4. **Documents** (DOCX/PDF translation keeping layout).

## Tests

- `translate/translate.test.ts`: cutting at pauses, subtitle formats and limits, line checks (Cyrillic and Greek),
  number forms, line order, batches, prompt with glossary and context, file paths (never links), router quoting,
  a whole job with a fix pass, resume after a failure without reading a finished piece again, glossary and pause
  kept when they change during a batch, reopened lines translated without redoing the rest.
- `translate/translate.live.test.ts` (`TR_LIVE=1`): a real Greek recording through the engine and a local model,
  stopped after the first piece and resumed, translated into Russian and English, glossary effect.
- `src-tauri/src/core/media` tests: 48 kHz stereo WAV to 16 kHz mono, 44.1 kHz resampling rate, a plain error for a
  file that is not media; `reads_a_real_file` (ignored, `BW_MEDIA_SAMPLE`; MP3 with a damaged ID3 tag and MP4 AAC
  checked by hand on Greek ERT clips).
