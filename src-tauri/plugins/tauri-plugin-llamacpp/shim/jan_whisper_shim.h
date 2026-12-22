// Bastywin dictation: a minimal C surface over whisper.cpp for the engine worker.
//
// whisper.cpp is compiled against the same ggml the llama.cpp engine uses (shared,
// built once), so dictation runs on the same devices (CPU, Vulkan, CUDA, Metal) and
// adds no second copy of ggml. Everything happens inside the worker process: the
// audio never leaves the computer.
#pragma once

#include <stdbool.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct jan_whisper jan_whisper;

// Loads a ggml whisper model. Returns NULL on failure.
jan_whisper *jan_whisper_load(const char *model_path, bool use_gpu);

// Transcribes 16 kHz mono float PCM.
//   language: "auto" (Russian or English, whichever the audio is), "ru" or "en".
//   vad_model_path: Silero VAD model for skipping silence, or NULL/"" for none.
//   lang_out: receives the language used ("ru"/"en"), at least 8 bytes.
// Returns a malloc'd UTF-8 string (free with jan_whisper_free_text), or NULL on failure.
char *jan_whisper_transcribe(jan_whisper *w, const float *pcm, int n_samples, int n_threads,
                             const char *language, const char *vad_model_path, char *lang_out);

// Transcribes 16 kHz mono float PCM in any language, with timestamps (videos, recordings).
//   language: a whisper language code ("el", "ro", "ru", ...) or "auto".
//   translate: whisper's own translation into English instead of a transcript.
//   prompt: words the speech may contain (names, terms), or NULL/"".
// Returns malloc'd JSON (free with jan_whisper_free_text), or NULL on failure:
//   {"language":"el","segments":[{"t0":1230,"t1":4560,"text":"..."}]}   (t0/t1 in milliseconds)
char *jan_whisper_transcribe_segments(jan_whisper *w, const float *pcm, int n_samples, int n_threads,
                                      const char *language, const char *vad_model_path, bool translate,
                                      const char *prompt);

void jan_whisper_free_text(char *text);
void jan_whisper_free(jan_whisper *w);

#ifdef __cplusplus
}
#endif
