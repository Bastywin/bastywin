# Bastywin

Private AI specialists that work without the internet. Windows, macOS and Linux.

- **Specialists**: survival, farming, phone and computer repair, car repair and more. Each one is a language model
  plus a curated offline library that the model searches before it answers.
- **Fully offline** after the first downloads. Conversations are never sent anywhere. Web search (on by default when there is internet, one click to turn off) sends only short search words, shown in the chat, and sends them through Tor to DuckDuckGo, Startpage and Exa at once, so no search engine sees who or where you are. See [How the web search stays private](PRIVATE_SEARCH.md) ([по-русски](PRIVATE_SEARCH.ru.md)).
- **Picks the right model** for your computer (graphics card, memory) and shows a bigger-but-slower option.
- **Community proposals**: registered users suggest useful materials, links are virus-checked, others vote, and the
  best material is reviewed and added in the next library update.
- English and Russian.

Download: **https://ai.bastyon.mobi/** (also on the [Releases](https://github.com/Bastywin/bastywin/releases) page).

## Build

Releases are built by `.github/workflows/bastywin-release.yml` when a `vX.Y.Z` tag is pushed.
Local build: see [README.jan.md](README.jan.md) (`make build`).

## Credits

Bastywin is based on [Jan](https://github.com/janhq/jan) by Menlo Research, licensed under the Apache License 2.0
(see [LICENSE](LICENSE)). Local inference uses [llama.cpp](https://github.com/ggml-org/llama.cpp).
Changes from upstream: Bastywin specialists and knowledge packs, model advice, sign-in, proposals, banners, branding,
and removal of upstream analytics and model catalogs.
