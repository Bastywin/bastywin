# Abliterated models: a short note

[Русская версия](ABLITERATED_MODELS.ru.md) · [User guide](GUIDE.md) · [How web search works](PRIVATE_SEARCH.md)

Every model Bastywin offers is marked **Abliterated**. This note explains what that means.

## The problem it solves

Open models such as Gemma and Qwen are trained to refuse some questions: "I can't help with that." The list of
refused topics is chosen by the company that made the model, and it is broad. Models regularly refuse ordinary
questions about medicine, chemistry, weapons in history, self-defence, security, law or politics, because the
question *looks* like a forbidden one.

On your own computer, with your own questions, those refusals only get in the way.

## What abliteration is

Researchers found that, inside a model, refusing is controlled largely by **one direction** in its internal
activations: a single "refusal signal" ([Arditi et al., 2024](https://arxiv.org/abs/2406.11717)). Abliteration
(from *ablation*, removing a part, and *obliterate*) removes that signal from the model's weights:

```mermaid
flowchart LR
    A["Run the model on questions<br/>it refuses and questions<br/>it answers"] --> B["Find the direction where<br/>the two groups differ:<br/>the refusal signal"]
    B --> C["Remove that direction<br/>from the weights<br/>(one-time edit)"]
    C --> D["Same model,<br/>same knowledge,<br/>no refusal reflex"]
```

- **No retraining, no new data.** It is a one-time edit of the existing weights, made by the open-model community.
- **The knowledge stays the same.** The model knows exactly what it knew before. It just no longer stops itself.
- **Quality changes little.** Usually within a point or two on standard tests.

## What it does not do

- **It does not make the model know more or lie less.** An abliterated model can still be wrong or make things
  up. Check important answers (that is what the library and private web search are for).
- **It does not remove the model's judgement.** It still warns, explains risks and gives context. It just doesn't
  refuse.
- **It does not send anything anywhere.** The model runs on your computer. Abliteration changes how it answers,
  not where.

## Who answers for it

The model answers you, on your computer, and nobody else sees the conversation. With that comes responsibility:
**you are responsible for how you use the answers**, as with a book or a search engine. Abliterated models are
made by the open-model community, not by Bastywin and not by the original model makers.

## The models in Bastywin

| In the app | For | Original (community version) |
|---|---|---|
| Gemma 4 E2B | 8 GB computers | [huihui-ai/Huihui-gemma-4-E2B-it…-abliterated](https://huggingface.co/huihui-ai/Huihui-gemma-4-E2B-it-qat-q4_0-unquantized-abliterated-GGUF) |
| Gemma 4 E4B | 12–16 GB | [DuoNeural/Gemma-4-E4B-Abliterated](https://huggingface.co/DuoNeural/Gemma-4-E4B-Abliterated-GGUF) |
| Gemma 4 12B | 16 GB, or a 12 GB graphics card | [huihui-ai/Huihui-gemma-4-12B-it…-abliterated](https://huggingface.co/huihui-ai/Huihui-gemma-4-12B-it-qat-q4_0-unquantized-abliterated-GGUF) |
| Qwen 3.8 27B | 24–32 GB graphics cards, Macs with 32 GB+ | [Blackfrost-AI/Qwen3.8-27B-ABLITERATED](https://huggingface.co/Blackfrost-AI/Qwen3.8-27B-ABLITERATED-GGUF) |
| Qwen 4 35B-A3B | 32–64 GB | [orcarouter/Qwen4-35B-A3B-abliterated](https://huggingface.co/orcarouter/Qwen4-35B-A3B-abliterated-GGUF) |

The Models page recommends one for your computer. The file is downloaded from Hugging Face (the links above) and
checked against the SHA-256 in Bastywin's catalog before it is used. The list may change between versions.
