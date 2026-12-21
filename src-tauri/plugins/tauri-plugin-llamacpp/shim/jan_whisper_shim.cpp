// Bastywin dictation over whisper.cpp. See jan_whisper_shim.h.
#include "jan_whisper_shim.h"

#include "whisper.h"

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

extern "C" void jan_whisper_free_text(char *text) { free(text); }

extern "C" void jan_whisper_free(jan_whisper *w) {
    if (!w) return;
    if (w->ctx) whisper_free(w->ctx);
    delete w;
}
