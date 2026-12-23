"""Grade a live run of the task test set (web-app/src/bastywin/agents/suite.live.test.ts).

usage: python3 grade_suite.py OUTDIR [--key FILE] [--url URL]

Reads OUTDIR/<scenario>.json, checks each scenario on its own pass marks (scenarios.ts: results, useful results,
priced results) and on what every task must do (summary in the request's language, searches in that language,
few errors, no duplicates, a price alert when an offer is below the price), and has Qwen4 (our own server, never a
paid API) grade every top result strong / weak / no against what a good result is. Writes OUTDIR/report.md and
OUTDIR/report.json; exits 1 when a scenario fails.
"""
import argparse
import json
import re
import sys
import urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

CYR = re.compile(r"[А-Яа-яЁё]")
TOP = 20
JUDGE = (
    "You check the results of a web search task that a person gave to an assistant. For each result give grade: "
    "strong = exactly what the person needs (meets the request and the description of a good result); weak = "
    "related and might help, but not quite (wrong place, missing a key condition, a page about such things rather "
    "than one); no = unrelated, a directory or encyclopedia page, a competitor where clients were asked for, or "
    "anything the person cannot use. "
    'Answer JSON {"grades": [{"i": <number>, "grade": "strong|weak|no", "why": "<6 words>"}]} with one entry per result.'
)


def ask(url: str, key: str, user: str) -> dict:
    body = {"model": "qwen4", "temperature": 0, "reasoning_effort": "low", "max_tokens": 6000,
            "response_format": {"type": "json_object"},
            "messages": [{"role": "system", "content": JUDGE}, {"role": "user", "content": user}]}
    for n in range(3):
        try:
            req = urllib.request.Request(url, data=json.dumps(body).encode(), headers={
                "Authorization": f"Bearer {key}", "Content-Type": "application/json", "User-Agent": "bastywin-eval"})
            with urllib.request.urlopen(req, timeout=900) as r:
                out = json.load(r)["choices"][0]["message"]["content"]
            return json.loads(re.sub(r"^```(json)?|```$", "", out.strip()).strip())
        except Exception as e:  # noqa: BLE001 - the server may be busy; asked again
            if n == 2:
                raise
            print("  retry:", e, file=sys.stderr)
    raise AssertionError


def ru_share(texts: list[str]) -> float:
    texts = [t for t in texts if t and t.strip()]
    return sum(1 for t in texts if CYR.search(t)) / len(texts) if texts else 0.0


def price_of(lead: dict) -> float | None:
    for f in lead.get("facts") or []:
        if re.search(r"price|cost|fare|rate|цен|стоимост|тариф", f.get("label", ""), re.I) and f.get("value"):
            m = re.search(r"\d(?:[\d.]|,(?=\d)|\s(?=\d))*", f["value"].replace(" ", " "))
            if m:
                n = re.sub(r"\s+", "", m.group(0))
                n = n.replace(",", "") if re.search(r",\d{3}(?!\d)", n) else n.replace(",", ".")
                try:
                    return float(n.rstrip("."))
                except ValueError:
                    return None
    return None


def line(i: int, l: dict) -> str:
    facts = "; ".join(f"{f.get('label')}={f.get('value')}" for f in (l.get("facts") or []) if f.get("value"))
    return (f"{i}. {l.get('name','')} | {l.get('what','')} | {l.get('location','')} | {facts} | "
            f"{l.get('url','')} | why: {(l.get('why') or '')[:120]}")


def grade(path: Path, url: str, key: str) -> dict:
    d = json.loads(path.read_text())
    s, run, leads, events = d["scenario"], d.get("run") or {}, d.get("leads", []), d.get("events", [])
    exp = s["expect"]
    top = leads[:TOP]
    grades: dict[int, dict] = {}
    if top:
        user = (f"The person asked: {s['request']}\nA good result: {s['good']}\n\nResults:\n"
                + "\n".join(line(i, l) for i, l in enumerate(top)))
        for g in ask(url, key, user).get("grades", []):
            if isinstance(g.get("i"), int):
                grades[g["i"]] = g
    strong = sum(1 for g in grades.values() if g.get("grade") == "strong")
    weak = sum(1 for g in grades.values() if g.get("grade") == "weak")
    searches = [re.sub(r"\s+\(no answer: [^)]*\)$", "", e.get("text", "")) for e in events if e.get("kind") == "search"]
    # a page that does not open over Tor is expected (big shops block it; the search snippet is read instead)
    blocked = [e for e in events if e.get("kind") == "error" and e.get("text", "").startswith("could not read")]
    errors = [e for e in events if e.get("kind") == "error" and not e.get("text", "").startswith("could not read")]
    # an offer is the seller and its price: one airline at two prices on two sites is two offers, not a repeat
    offers = bool(exp.get("priceShare"))
    names = Counter(re.sub(r"[^a-z0-9а-яё]+", " ", (l.get("name") or "").lower()).strip()
                    + (f"|{price_of(l)}" if offers else "") for l in leads)
    dups = sum(v - 1 for k, v in names.items() if k and v > 1)
    priced = [l for l in leads if price_of(l) is not None]
    summary = run.get("summary") or ""
    checks: list[tuple[str, bool, str]] = []
    checks.append(("results", len(leads) >= exp["minResults"], f"{len(leads)} (need {exp['minResults']})"))
    checks.append(("useful", strong + weak >= exp["minUseful"], f"{strong} strong + {weak} weak of top {len(top)} (need {exp['minUseful']})"))
    if exp.get("priceShare"):
        share = len(priced) / len(leads) if leads else 0
        checks.append(("priced", share >= exp["priceShare"], f"{len(priced)}/{len(leads)} with a price (need {exp['priceShare']:.0%})"))
    if s["kind"] == "find":
        want_ru = s["lang"] == "ru"
        sr = ru_share([summary])
        checks.append(("summary", bool(summary) and (sr == 1.0) == want_ru, f"{'Russian' if sr else 'English' if summary else 'none'}: {summary[:80]!r}"))
        if s.get("days"):
            n = len(run.get("summaries") or [])
            checks.append(("days", n >= s["days"], f"{n} day summaries of {s['days']}"))
    if s["kind"] == "leads" and s.get("profileShows"):
        # the buyer profile shows the business was understood (what it sells, who buys it)
        prof = run.get("profile") or {}
        ptext = " ".join(str(prof.get(k) or "") for k in ("offer", "summary")) + " " + " ".join(prof.get("segments") or [])
        checks.append(("profile", bool(re.search(s["profileShows"], ptext, re.I)),
                       f"offer: {str(prof.get('offer') or 'none')[:100]!r}; segments: {', '.join((prof.get('segments') or [])[:4])[:120]}"))
    qs = ru_share(searches)
    if s["lang"] == "ru":
        checks.append(("searches in Russian", qs >= 0.5, f"{qs:.0%} of {len(searches)} searches in Russian"))
    err_share = len(errors) / max(1, len(events))
    checks.append(("errors", err_share < 0.1, f"{len(errors)} errors in {len(events)} steps ({len(blocked)} pages did not open)"))
    checks.append(("duplicates", dups <= max(1, len(leads) // 10), f"{dups} repeated names"))
    other = sum(1 for l in leads if l.get("differs"))
    if s.get("alertBelow"):
        # a fare for another date is shown, but is no alert for the date asked
        below = [l for l in leads if not l.get("differs") and (p := price_of(l)) is not None and p < s["alertBelow"]]
        alert = run.get("alert")
        ok = bool(alert) == bool(below)
        checks.append(("price alert", ok, f"alert {alert.get('name') + ' ' + str(alert.get('value')) if alert else 'none'}; "
                                            f"{len(below)} results priced below {s['alertBelow']}"))
    passed = all(ok for _, ok, _ in checks)
    return {
        "id": s["id"], "lang": s["lang"], "kind": s["kind"], "request": s["request"], "passed": passed,
        "checks": [{"name": n, "ok": ok, "detail": det} for n, ok, det in checks],
        "stats": run.get("stats"), "status": run.get("status"), "note": run.get("note"),
        "strong": strong, "weak": weak, "graded": len(top), "llm": d.get("llm"), "minutes": d.get("minutes"),
        "summary": summary, "searches": len(searches), "other_date": other,
        "top": [{"name": l.get("name"), "url": l.get("url"), "fit": l.get("fit"),
                 "price": price_of(l), "grade": grades.get(i, {}).get("grade"), "why": grades.get(i, {}).get("why")}
                for i, l in enumerate(top[:8])],
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("outdir")
    ap.add_argument("--key", default=str(Path.home() / "projects/bastywin-build/secrets/qwen4.key"))
    ap.add_argument("--url", default="http://127.0.0.1:8900/api/qwen4/v1/chat/completions")
    a = ap.parse_args()
    key = Path(a.key).read_text().strip()
    # a run on GitHub comes back as one artifact folder per scenario: OUTDIR/suite-<id>/<id>.json
    files = sorted(p for p in [*Path(a.outdir).glob("*.json"), *Path(a.outdir).glob("suite-*/*.json")] if p.name != "report.json")
    with ThreadPoolExecutor(2) as pool:  # the Qwen4 door takes 4 at most, and 401kAI comes first
        reports = list(pool.map(lambda p: grade(p, a.url, key), files))
    ok = sum(r["passed"] for r in reports)
    md = [f"# Task test set: {ok} of {len(reports)} passed", "",
          "| scenario | lang | result | results | useful (strong+weak / top) | failed checks |", "|---|---|---|---|---|---|"]
    for r in reports:
        failed = "; ".join(f"{c['name']}: {c['detail']}" for c in r["checks"] if not c["ok"]) or "-"
        md.append(f"| {r['id']} | {r['lang']} | {'PASS' if r['passed'] else 'FAIL'} | {(r['stats'] or {}).get('leads', 0)} | "
                  f"{r['strong']}+{r['weak']} / {r['graded']} | {failed} |")
    for r in reports:
        md += ["", f"## {r['id']} — {'PASS' if r['passed'] else 'FAIL'}", f"Request: {r['request']}", ""]
        md += [f"- {'✓' if c['ok'] else '✗'} {c['name']}: {c['detail']}" for c in r["checks"]]
        md += [f"- searches {r['searches']}, model calls {(r['llm'] or {}).get('calls')}, status {r['status']} {r['note'] or ''}"
               + (f", {r['other_date']} prices for another date" if r.get("other_date") else "")]
        if r["summary"]:
            md += ["", "Summary:", "", "> " + r["summary"].replace("\n", "\n> ")]
        md += ["", "Top results:"] + [f"{i + 1}. [{t['grade'] or '?'}] {t['name']} — {t['url']}"
                                      f"{' — ' + str(t['price']) if t['price'] is not None else ''} ({t['why'] or ''})"
                                      for i, t in enumerate(r["top"])]
    Path(a.outdir, "report.md").write_text("\n".join(md) + "\n")
    Path(a.outdir, "report.json").write_text(json.dumps(reports, ensure_ascii=False, indent=1))
    print("\n".join(md[:len(reports) + 4]))
    return 0 if ok == len(reports) else 1


if __name__ == "__main__":
    sys.exit(main())
