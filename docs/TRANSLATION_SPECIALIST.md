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
| TranslateGemma 4B/12B presets, pivot/compare modes | the chat's current model now; TranslateGemma as a catalog option later | only community GGUF builds exist; their prompt format must be checked first |
| download links with yt-dlp | choose a file now; links later | YouTube over Tor is often blocked, and yt-dlp now needs a JavaScript runtime; owner decision pending |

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

Windows laptops without a graphics card still need measuring; the card shows the real speed and time left.

## Not done yet

1. **Opus audio** (WebM from browsers, Telegram voice notes): symphonia has no Opus decoder. Plan: decode in the
   webview (`AudioContext.decodeAudioData`) and write through `bw_media_write`.
2. **Links** (YouTube, Telegram, direct MP4 links): needs the owner's decision on Tor versus direct download.
3. **Editor**: edit a line in the card; a corrected name goes to the glossary.
4. **Burned-in subtitles** and dubbing (the TTS engine exists).
5. **Documents** (DOCX/PDF translation keeping layout).
6. **TranslateGemma** in the model catalog after a prompt-format test against the current model.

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
