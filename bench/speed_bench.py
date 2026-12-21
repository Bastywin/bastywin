"""Speed bench for the engine settings the app could choose automatically, on one machine.

Runs on the GitHub Windows runner (4 vCPU, 16 GB, no GPU: the "weak PC" baseline) from
.github/workflows/bastywin-speed-bench.yml, with the same llama.cpp tag the app's engine is built from.
Every candidate is lossless or near-lossless; the bench only measures, nothing here ships.

  1. threads: generation (-t) and prompt reading (-tb) peak at different counts
  2. flash attention on/off with the app's KV types, at RAG depth (~2,500 tokens already in the cache)
  3. MTP speculative decoding (Gemma 4 assistant draft) on real chat requests, with the app's sampling
  4. dictation: beam search vs greedy, full vs shortened audio window, thread count

Writes results.md and results.json into OUT (and prints results.md).
"""

import json
import os
import re
import statistics
import subprocess
import sys
import time
import urllib.request

LLAMA = os.environ["LLAMA_DIR"]          # unpacked llama-<tag>-bin-win-cpu-x64.zip
WHISPER_CLI = os.environ["WHISPER_CLI"]  # whisper-cli.exe built at the app's vendored commit
MODEL = os.environ["MODEL"]              # chat model gguf
DRAFT = os.environ.get("DRAFT", "")      # MTP assistant gguf ("" = skip section 3)
VOICE = os.environ["VOICE_MODEL"]
VAD = os.environ["VAD_MODEL"]
WAV = os.environ["WAV"]
OUT = os.environ["OUT"]
EXE = ".exe" if os.name == "nt" else ""
CPUS = os.cpu_count() or 4

md: list[str] = []
data: dict = {"cpus": CPUS}


def log(s: str = ""):
    print(s, flush=True)
    md.append(s)


def run(args: list[str], timeout=3600) -> subprocess.CompletedProcess:
    print("$ " + " ".join(args), flush=True)
    return subprocess.run(args, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout)


def bench(extra: list[str]) -> list[dict]:
    p = run([os.path.join(LLAMA, "llama-bench" + EXE), "-m", MODEL, "-o", "json", *extra])
    if p.returncode != 0:
        log(f"llama-bench failed ({p.returncode}): {p.stderr[-1500:]}")
        return []
    return json.loads(p.stdout)


def tps(r: dict) -> str:
    return f"{r['avg_ts']:.1f} ± {r.get('stddev_ts', 0):.1f}"


# ---------------------------------------------------------------- 1. threads
def threads():
    log(f"## 1. Threads ({CPUS} logical CPUs)")
    ts = sorted({2, max(2, CPUS // 2), max(2, CPUS * 3 // 4), CPUS})
    rows = bench(["-p", "512", "-n", "64", "-r", "3", "-t", ",".join(map(str, ts)), "-ctk", "q8_0"])
    data["threads"] = rows
    log("| threads | read tok/s (pp512) | write tok/s (tg64) |")
    log("|---|---|---|")
    by_t: dict[int, dict] = {}
    for r in rows:
        kind = "pp" if r["n_prompt"] > 0 else "tg"
        by_t.setdefault(r["n_threads"], {})[kind] = r
    for t in sorted(by_t):
        pp, tg = by_t[t].get("pp"), by_t[t].get("tg")
        log(f"| {t} | {tps(pp) if pp else '-'} | {tps(tg) if tg else '-'} |")
    best_tg = max(by_t, key=lambda t: by_t[t].get("tg", {}).get("avg_ts", 0))
    best_pp = max(by_t, key=lambda t: by_t[t].get("pp", {}).get("avg_ts", 0))
    log(f"\nBest for writing: {best_tg} threads; best for reading: {best_pp} threads.\n")
    data["best_threads"] = {"tg": best_tg, "pp": best_pp}
    return best_tg, best_pp


# ---------------------------------------------------------------- 2. flash attention / KV
def flash(t: int):
    log("## 2. Flash attention and KV types, 2,500 tokens already in the cache")
    rows = bench(["-p", "512", "-n", "64", "-r", "2", "-t", str(t), "-d", "2500",
                  "-fa", "0,1", "-ctk", "f16,q8_0", "-ctv", "f16"])
    data["flash"] = rows
    log("| flash attn | K cache | read tok/s | write tok/s |")
    log("|---|---|---|---|")
    grid: dict[tuple, dict] = {}
    for r in rows:
        key = (r.get("flash_attn"), r.get("type_k"))
        grid.setdefault(key, {})["pp" if r["n_prompt"] > 0 else "tg"] = r
    for (fa, k), v in sorted(grid.items(), key=lambda x: str(x[0])):
        log(f"| {fa} | {k} | {tps(v['pp']) if 'pp' in v else '-'} | {tps(v['tg']) if 'tg' in v else '-'} |")
    log("")


# ---------------------------------------------------------------- 3. MTP on chat requests
REFERENCE = """Reference (from a survival guide):
Water from rivers, lakes and streams can carry bacteria, viruses and parasites such as Giardia even when it
looks clear. The most reliable field method is boiling: bring the water to a rolling boil and keep it boiling
for at least one minute, or three minutes above 2,000 metres, where water boils at a lower temperature.
Boiling does not remove chemicals, salt or mud. Let muddy water settle first, then pour the clear water
through a cloth, a bandana or several layers of fabric to remove sediment before boiling. An improvised
filter can be built in a cut plastic bottle: layers of cloth, fine sand, charcoal from the fire (not ash),
coarse sand and gravel, from the bottle neck upward. Such a filter clears the water and improves the taste,
but it does not make it safe; the water still has to be boiled or disinfected. Without fire, purification
tablets based on chlorine dioxide work in 30 minutes for bacteria and viruses and in up to 4 hours for
Cryptosporidium. Household bleach without scent can be used: about 2 drops of 5-6% bleach per litre of clear
water, mixed and left for 30 minutes; the water should have a slight chlorine smell. Solar disinfection
(SODIS): fill clear PET bottles with clear water and leave them in full sun for 6 hours, or two days if it is
cloudy. Never drink sea water or urine. Collect rain water in clean containers; morning dew can be wiped from
grass with a cloth and wrung out. Store treated water in clean, closed containers and do not dip hands or
cups into it."""

QUESTIONS = [
    ("en", "How do I make river water safe to drink? How long should I boil it?"),
    ("ru", "Как сделать воду из реки безопасной для питья? Сколько минут её нужно кипятить?"),
    ("en", "I have no fire. What are my options to disinfect water?"),
    ("ru", "Как сделать фильтр для воды из бутылки и что он не убирает?"),
]
SYSTEM = {
    "en": "You are a survival specialist. Keep the answer short: about 150-250 words, the most useful steps "
          "first, no long introductions.",
    "ru": "Ты специалист по выживанию. Отвечай кратко: примерно 150–250 слов, самые полезные шаги сначала, "
          "без длинных вступлений.",
}


def server(extra: list[str], label: str, t: int) -> dict | None:
    port = "8091"
    args = [os.path.join(LLAMA, "llama-server" + EXE), "-m", MODEL, "--port", port, "-c", "8192", "-np", "1",
            "-t", str(t), "-ctk", "q8_0", "--no-webui", *extra]
    print("$ " + " ".join(args), flush=True)
    logf = open(os.path.join(OUT, f"server-{label}.log"), "w", encoding="utf-8")
    proc = subprocess.Popen(args, stdout=logf, stderr=subprocess.STDOUT)
    try:
        url = f"http://127.0.0.1:{port}"
        end = time.time() + 600
        while time.time() < end:
            if proc.poll() is not None:
                log(f"{label}: the server exited ({proc.returncode}); see server-{label}.log")
                return None
            try:
                if urllib.request.urlopen(url + "/health", timeout=5).status == 200:
                    break
            except Exception:
                time.sleep(2)
        runs = []
        for lang, q in QUESTIONS:
            body = {
                "messages": [{"role": "system", "content": SYSTEM[lang]},
                             {"role": "user", "content": REFERENCE + "\n\n" + q}],
                "max_tokens": 400, "temperature": 0.8, "top_k": 40, "top_p": 0.95, "seed": 7,
            }
            t0 = time.time()
            req = urllib.request.Request(url + "/v1/chat/completions", json.dumps(body).encode(),
                                         {"Content-Type": "application/json"})
            r = json.loads(urllib.request.urlopen(req, timeout=1800).read())
            wall = time.time() - t0
            tm = r.get("timings", {})
            text = r["choices"][0]["message"]["content"]
            runs.append({"lang": lang, "wall": wall, "prompt_n": tm.get("prompt_n"),
                         "prompt_tps": tm.get("prompt_per_second"), "gen_n": tm.get("predicted_n"),
                         "gen_tps": tm.get("predicted_per_second"), "draft_n": tm.get("draft_n"),
                         "draft_ok": tm.get("draft_n_accepted"), "words": len(text.split()),
                         "start": text[:160].replace("\n", " ")})
        return {"label": label, "runs": runs}
    finally:
        proc.terminate()
        try:
            proc.wait(30)
        except subprocess.TimeoutExpired:
            proc.kill()
        logf.close()


def mtp(t: int):
    log("## 3. MTP speculative decoding on chat requests (app sampling: temp 0.8, top-k 40, top-p 0.95)")
    if not DRAFT:
        log("skipped: no draft model\n")
        return
    configs = [("baseline", [])]
    for n in (2, 3):
        configs.append((f"mtp-n{n}", ["--spec-type", "draft-mtp", "--spec-draft-model", DRAFT,
                                      "--spec-draft-n-max", str(n)]))
    results = []
    for label, extra in configs:
        r = server(extra, label, t)
        if r:
            results.append(r)
    data["mtp"] = results
    log("| config | write tok/s (mean) | read tok/s (mean) | wall s (mean) | accepted drafts | words |")
    log("|---|---|---|---|---|---|")
    for r in results:
        rs = r["runs"]
        gen = statistics.mean(x["gen_tps"] or 0 for x in rs)
        pp = statistics.mean(x["prompt_tps"] or 0 for x in rs)
        wall = statistics.mean(x["wall"] for x in rs)
        dn = sum(x["draft_n"] or 0 for x in rs)
        da = sum(x["draft_ok"] or 0 for x in rs)
        acc = f"{da}/{dn} ({da / dn:.0%})" if dn else "-"
        words = "/".join(str(x["words"]) for x in rs)
        log(f"| {r['label']} | {gen:.2f} | {pp:.1f} | {wall:.1f} | {acc} | {words} |")
    log("\nFirst words of each answer (to check the drafts do not change the language or quality):")
    for r in results:
        for x in r["runs"]:
            log(f"- {r['label']} [{x['lang']}]: {x['start']}")
    log("")


# ---------------------------------------------------------------- 4. dictation
def whisper_once(extra: list[str]) -> dict:
    p = run([WHISPER_CLI, "-m", VOICE, "-f", WAV, "-l", "ru", "-nt", "--vad", "-vm", VAD, *extra], timeout=900)
    err = p.stderr
    def ms(name):
        m = re.search(rf"{name}\s*=\s*([\d.]+)\s*ms", err)
        return float(m.group(1)) if m else None
    return {"text": p.stdout.strip(), "load": ms("load time"), "encode": ms("encode time"),
            "decode": ms("decode time"), "batchd": ms("batchd time"), "total": ms("total time"),
            "rc": p.returncode, "tail": err[-600:] if p.returncode else ""}


def dictation():
    log("## 4. Dictation (7.2 s Russian phrase, large-v3-turbo q5_0, VAD on, model already in memory)")
    half = max(2, CPUS // 2)
    configs = [
        (f"beam 5, full window, {CPUS} threads (app today)", ["-bs", "5", "-bo", "5", "-t", str(CPUS)]),
        (f"greedy, full window, {CPUS} threads", ["-bs", "1", "-bo", "1", "-t", str(CPUS)]),
        (f"beam 5, full window, {half} threads", ["-bs", "5", "-bo", "5", "-t", str(half)]),
        (f"beam 5, window 768, {CPUS} threads", ["-bs", "5", "-bo", "5", "-t", str(CPUS), "-ac", "768"]),
        (f"greedy, window 768, {CPUS} threads", ["-bs", "1", "-bo", "1", "-t", str(CPUS), "-ac", "768"]),
    ]
    whisper_once(["-t", str(CPUS)])  # warm the file cache, like a model already in memory
    rows = []
    log("| setting | seconds without load | encode s | decode s | text |")
    log("|---|---|---|---|---|")
    for label, extra in configs:
        tries = [whisper_once(extra) for _ in range(2)]
        best = min(tries, key=lambda x: (x["total"] or 1e12) - (x["load"] or 0))
        rows.append({"label": label, **best})
        if best["rc"]:
            log(f"| {label} | failed | | | {best['tail']!r} |")
            continue
        work = ((best["total"] or 0) - (best["load"] or 0)) / 1000
        enc = (best["encode"] or 0) / 1000
        dec = ((best["decode"] or 0) + (best["batchd"] or 0)) / 1000
        log(f"| {label} | {work:.1f} | {enc:.1f} | {dec:.1f} | {best['text']} |")
    data["dictation"] = rows
    log("\nExpected text: Как сделать воду из реки безопасной для питья? Сколько минут её нужно кипятить, "
        "и чем её можно отфильтровать?\n")


def main():
    os.makedirs(OUT, exist_ok=True)
    log(f"# Bastywin speed bench ({time.strftime('%Y-%m-%d %H:%M UTC', time.gmtime())})")
    log(f"Model: {os.path.basename(MODEL)}; draft: {os.path.basename(DRAFT) or 'none'}; CPUs: {CPUS}\n")
    sections = sys.argv[1:] or ["threads", "flash", "mtp", "dictation"]
    t_gen, t_pp = (max(2, CPUS // 2),) * 2
    if "threads" in sections:
        t_gen, t_pp = threads()
    if "flash" in sections:
        flash(t_gen)
    if "mtp" in sections:
        mtp(t_gen)
    if "dictation" in sections:
        dictation()
    with open(os.path.join(OUT, "results.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(md) + "\n")
    with open(os.path.join(OUT, "results.json"), "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
