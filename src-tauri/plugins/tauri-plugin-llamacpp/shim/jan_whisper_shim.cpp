// Bastywin dictation over whisper.cpp. See jan_whisper_shim.h.
#include "jan_whisper_shim.h"

#include "whisper.h"

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

struct jan_whisper {
    whisper_context *ctx;
};

static void quiet_log(enum ggml_log_level level, const char *text, void *) {
    // whisper.cpp logs every load step at INFO; keep warnings and errors only.
    if (level >= GGML_LOG_LEVEL_WARN && text) fputs(text, stderr);
}

extern "C" jan_whisper *jan_whisper_load(const char *model_path, bool use_gpu) {
    whisper_log_set(quiet_log, nullptr);
    whisper_context_params cp = whisper_context_default_params();
    cp.use_gpu = use_gpu;
    whisper_context *ctx = whisper_init_from_file_with_params(model_path, cp);
    if (!ctx && use_gpu) {
        // A device that cannot take the model (old GPU, not enough VRAM next to the chat model): the CPU can.
        cp.use_gpu = false;
        ctx = whisper_init_from_file_with_params(model_path, cp);
    }
    if (!ctx) return nullptr;
    return new jan_whisper{ctx};
}

extern "C" char *jan_whisper_transcribe(jan_whisper *w, const float *pcm, int n_samples, int n_threads,
                                        const char *language, const char *vad_model_path, char *lang_out) {
    if (!w || !w->ctx || !pcm || n_samples <= 0) return nullptr;
    if (n_threads < 1) n_threads = 4;

    // Russian or English, whichever the audio sounds more like. Whisper's own "auto" picks among ~100
    // languages, and on a short or quiet phrase it sometimes lands on a neighbour (Ukrainian, Bulgarian,
    // Spanish); the app is for Russian and English speakers. "ru,en" is our whisper.cpp patch: detect among
    // these two only, on the speech VAD kept, and reuse that encoder pass for the transcription.
    const char *lang = "ru,en";
    if (language && (!strcmp(language, "ru") || !strcmp(language, "en"))) lang = language;

    whisper_full_params p = whisper_full_default_params(WHISPER_SAMPLING_BEAM_SEARCH);
    p.n_threads = n_threads;
    p.language = lang;
    p.detect_language = false;
    p.translate = false;
    p.no_context = true;
    p.no_timestamps = true;
    p.single_segment = false;
    p.print_special = false;
    p.print_progress = false;
    p.print_realtime = false;
    p.print_timestamps = false;
    p.suppress_blank = true;
    p.suppress_nst = true;  // no "[music]", "(applause)" and the like
    // The encoder is ~95% of the time and always works on a 30 s window (1500 frames, 50 per second). A
    // phrase of up to 15 s gets a smaller window: twice its length, but never under 1024 frames (20.5 s).
    // Tested 12-21 on 32 Russian/English clips of 2-25 s: same text as the full window, ~35% faster on short
    // phrases. Smaller windows (twice the length alone) made Whisper repeat short phrases 2-5 times. Longer
    // recordings keep the full window: in no-timestamps mode Whisper moves on by 30 s, so speech past a
    // smaller window would be lost.
    const double seconds = n_samples / 16000.0;
    if (seconds <= 15.0) {
        int ac = (int)std::ceil(seconds * 100.0 / 64.0) * 64;
        if (ac < 1024) ac = 1024;
        p.audio_ctx = ac < 1500 ? ac : 0;
    }
    if (vad_model_path && *vad_model_path) {
        // Speech only: silence is where Whisper invents text ("Thanks for watching", "Продолжение следует").
        p.vad = true;
        p.vad_model_path = vad_model_path;
        p.vad_params = whisper_vad_default_params();
        p.vad_params.speech_pad_ms = 200;
    }

    if (whisper_full(w->ctx, p, pcm, n_samples) != 0) return nullptr;
    if (lang_out) {
        const char *picked = whisper_lang_str(whisper_full_lang_id(w->ctx));
        strncpy(lang_out, picked ? picked : "en", 7);
        lang_out[7] = '\0';
    }

    std::string text;
    const int n = whisper_full_n_segments(w->ctx);
    for (int i = 0; i < n; ++i) {
        const char *seg = whisper_full_get_segment_text(w->ctx, i);
        if (seg) text += seg;
    }
    const size_t start = text.find_first_not_of(" \t\n");
    text = start == std::string::npos ? std::string() : text.substr(start);
    while (!text.empty() && (text.back() == ' ' || text.back() == '\n')) text.pop_back();

    char *out = static_cast<char *>(malloc(text.size() + 1));
    if (!out) return nullptr;
    memcpy(out, text.c_str(), text.size() + 1);
    return out;
}

static void json_string(std::string &out, const char *s) {
    out += '"';
    for (const unsigned char *c = reinterpret_cast<const unsigned char *>(s ? s : ""); *c; ++c) {
        switch (*c) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (*c < 0x20) {
                    char buf[8];
                    snprintf(buf, sizeof buf, "\\u%04x", *c);
                    out += buf;
                } else {
                    out += static_cast<char>(*c);
                }
        }
    }
    out += '"';
}

extern "C" char *jan_whisper_transcribe_segments(jan_whisper *w, const float *pcm, int n_samples, int n_threads,
                                                 const char *language, const char *vad_model_path, bool translate,
                                                 const char *prompt) {
    if (!w || !w->ctx || !pcm || n_samples <= 0) return nullptr;
    if (n_threads < 1) n_threads = 4;

    whisper_full_params p = whisper_full_default_params(WHISPER_SAMPLING_BEAM_SEARCH);
    p.n_threads = n_threads;
    p.language = (language && *language && strcmp(language, "auto") != 0 && whisper_lang_id(language) >= 0) ? language : "auto";
    p.detect_language = false;
    p.translate = translate;
    p.no_context = true;
    p.no_timestamps = false;
    p.single_segment = false;
    p.print_special = false;
    p.print_progress = false;
    p.print_realtime = false;
    p.print_timestamps = false;
    p.suppress_blank = true;
    p.suppress_nst = true;
    if (prompt && *prompt) p.initial_prompt = prompt;
    if (vad_model_path && *vad_model_path) {
        p.vad = true;
        p.vad_model_path = vad_model_path;
        p.vad_params = whisper_vad_default_params();
        p.vad_params.speech_pad_ms = 200;
    }

    if (whisper_full(w->ctx, p, pcm, n_samples) != 0) return nullptr;

    std::string out = "{\"language\":";
    json_string(out, whisper_lang_str(whisper_full_lang_id(w->ctx)));
    out += ",\"segments\":[";
    const int n = whisper_full_n_segments(w->ctx);
    bool first = true;
    for (int i = 0; i < n; ++i) {
        const char *seg = whisper_full_get_segment_text(w->ctx, i);
        if (!seg) continue;
        std::string text(seg);
        const size_t a = text.find_first_not_of(" \t\n");
        if (a == std::string::npos) continue;
        text = text.substr(a);
        while (!text.empty() && (text.back() == ' ' || text.back() == '\n')) text.pop_back();
        char nums[64];
        // whisper counts time in 10 ms steps
        snprintf(nums, sizeof nums, "{\"t0\":%lld,\"t1\":%lld,\"text\":",
                 (long long)whisper_full_get_segment_t0(w->ctx, i) * 10,
                 (long long)whisper_full_get_segment_t1(w->ctx, i) * 10);
        if (!first) out += ',';
        first = false;
        out += nums;
        json_string(out, text.c_str());
        out += '}';
    }
    out += "]}";

    char *res = static_cast<char *>(malloc(out.size() + 1));
    if (!res) return nullptr;
    memcpy(res, out.c_str(), out.size() + 1);
    return res;
}

extern "C" void jan_whisper_free_text(char *text) { free(text); }

extern "C" void jan_whisper_free(jan_whisper *w) {
    if (!w) return;
    if (w->ctx) whisper_free(w->ctx);
    delete w;
}
