"""Grade a live run of the task test set (web-app/src/bastywin/agents/suite.live.test.ts).

usage: python3 grade_suite.py OUTDIR [--key FILE] [--url URL]

Reads OUTDIR/<scenario>.json, checks each scenario on its own pass marks (scenarios.ts: results, useful results,
priced results) and on what every task must do (summary in the request's language, searches in that language,
few errors, no duplicates, a price alert when an offer is below the price), and has Qwen4 (our own server, never a
paid API) grade every top result strong / weak / no against what a good result is. Writes OUTDIR/report.md and
OUTDIR/report.json; exits 1 when a scenario fails.

Strict scenarios (must / mustNot, owner 12-24: "all examples must be treated like real ... concrete pricing and the
link; this general thing is not helpful"): the rules go to the judge with every result, a general result is "no",
the summary itself is judged (a general answer fails), and the messages a `write` scenario wrote are judged too.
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
    # 12-24 ru14: wedding agencies and four copies of one agency passed a home manicurist's client search
    "Grade like a careful person checking the list by hand: "
    "a business in the same trade as the person (or a group for people of that trade) is a competitor: no; "
    "the same business listed again (another directory card, branch page or spelling) is graded once, the later copies no; "
    "an organisation that might send clients is at most weak, unless it plainly sends people who need exactly "
    "this service in this place. "
    'Answer JSON {"grades": [{"i": <number>, "grade": "strong|weak|no", "why": "<6 words>"}]} with one entry per result.'
)


SUMMARY_JUDGE = (
    "You check the final answer an assistant gave a person after a long web search. The person wants real, "
    "concrete results they can act on now, never general advice. verdict pass = it names concrete items from the "
    "results (offers, businesses, people or groups) with the details the rules ask for (prices, dates, times, "
    "contacts) and states nothing the results do not show; fail = it is general (where to look, a price range, kinds "
    "of things), names nothing concrete, goes against the request (other dates, over the limit or budget), or "
    "states facts the results do not show. The links are in the results card shown next to the answer, so the answer "
    "names the offers and the card gives their links. A site that did not open (a bot check, a CAPTCHA) is no fault: "
    "saying so plainly and giving the fares or offers of a site that did open (an aggregator such as Kiwi.com) is a "
    "pass; giving prices of a site that did not open, or a made-up fare, is a fail. "
    'Answer JSON {"verdict": "pass|fail", "why": "<15 words>"}.'
)
MESSAGE_JUDGE = (
    "You check messages an assistant wrote for a person to send (e-mails, notes, replies in a thread, posts for "
    "groups). Each one is for one recipient, whose own text is given. For each give grade: strong = ready to send "
    "as it is: follows every MUST and none of the MUST NOT; weak = usable after a small edit; no = a template that "
    "could go to anyone, spam tone, the wrong language, invented facts, or not fit for that recipient. "
    'Answer JSON {"grades": [{"i": <number>, "grade": "strong|weak|no", "why": "<8 words>"}]} with one entry per message.'
)
# spam tone a message must never have (the writer's own check bans most of it; this is what reaches the person)
SPAM = re.compile(r"!|скидк|акци[яиюей]\b|только сегодня|успей|не упусти|спешите|лучш\S* в город|звоните прямо|"
                  r"\b(discount|special offer|limited time|act now|don'?t miss|hurry)\b", re.I)
# a public contact (a guessed address is not one)
CONTACT_TYPES = {"email", "phone", "telegram", "vk", "whatsapp", "instagram", "facebook", "linkedin", "x"}


def rules_text(must: list[str], must_not: list[str], what: str = "result") -> str:
    return (f"\nSTRICT RULES (the person acts on this now: concrete only, never general). A {what} is strong only "
            f"if it has ALL of:\n" + "\n".join(f"- MUST: {m}" for m in must)
            + f"\nIt is no (never weak) if any of these is true:\n" + "\n".join(f"- MUST NOT: {m}" for m in must_not)
            + f"\nweak = a concrete {what} of the right kind that misses only one MUST.\n")


def ask(url: str, key: str, user: str, system: str = JUDGE) -> dict:
    body = {"model": "qwen4", "temperature": 0, "reasoning_effort": "low", "max_tokens": 6000,
            "response_format": {"type": "json_object"},
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]}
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


def contacts_of(l: dict) -> list[str]:
    return [c.get("type", "") for c in (l.get("contacts") or [])
            if c.get("type") in CONTACT_TYPES and c.get("confidence") != "guess" and c.get("value")]


def line(i: int, l: dict) -> str:
    facts = "; ".join(f"{f.get('label')}={f.get('value')}" for f in (l.get("facts") or []) if f.get("value"))
    kinds = sorted(set(contacts_of(l)))
    return (f"{i}. {l.get('name','')} | {l.get('what','')} | {l.get('location','')} | {facts} | "
            f"{l.get('url','')} | {('contacts: ' + ', '.join(kinds)) if kinds else 'no contacts'} | "
            f"why: {(l.get('why') or '')[:120]}")


def grade_drafts(s: dict, drafts: list[dict], leads: list[dict], url: str, key: str) -> dict[int, dict]:
    w = s["write"]
    by_key = {l.get("key"): l for l in leads}
    card = w.get("card") or {}
    items = []
    for i, d in enumerate(drafts):
        l = by_key.get(d.get("leadKey")) or {}
        body = d["body"].replace("{{signature}}", "").strip()
        items.append(f"[{i}] to: {d.get('leadName')} ({d.get('leadKind')}, {d.get('channel')}) {d.get('source')}\n"
                     f"who they are: {l.get('what', '')} | {l.get('location', '')}\n"
                     f"their own text: {(l.get('excerpt') or '')[:600]}\n"
                     f"{'subject/title: ' + d['subject'] + chr(10) if d.get('subject') else ''}message:\n{body}")
    user = (f"The person asked: {s['request']}\nThe sender: {card.get('description', '')}; "
            f"{card.get('difference', '')}; wants the reader to: {card.get('goal', '')}"
            + (f"\nThe person's wish: {w['note']}" if w.get("note") else "")
            + rules_text(w["rules"]["must"], w["rules"]["mustNot"], "message")
            + "\nMessages:\n\n" + "\n\n".join(items))
    out: dict[int, dict] = {}
    for g in ask(url, key, user, MESSAGE_JUDGE).get("grades", []):
        if isinstance(g.get("i"), int):
            out[g["i"]] = g
    return out


def grade(path: Path, url: str, key: str) -> dict:
    d = d0 = json.loads(path.read_text())
    s, run, leads, events = d["scenario"], d.get("run") or {}, d.get("leads", []), d.get("events", [])
    exp = s["expect"]
    top = leads[:TOP]
    grades: dict[int, dict] = {}
    strict = bool(s.get("must") or s.get("mustNot"))
    if top:
        user = (f"The person asked: {s['request']}\nA good result: {s['good']}\n"
                + (rules_text(s.get("must") or [], s.get("mustNot") or []) if strict else "")
                + "\nResults:\n" + "\n".join(line(i, l) for i, l in enumerate(top)))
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
    if exp.get("minStrong"):
        checks.append(("strong", strong >= exp["minStrong"], f"{strong} exact matches under the strict rules (need {exp['minStrong']})"))
    if exp.get("contactShare"):
        with_contact = [l for l in leads if contacts_of(l)]
        share = len(with_contact) / len(leads) if leads else 0
        checks.append(("contacts", share >= exp["contactShare"], f"{len(with_contact)}/{len(leads)} with a public contact (need {exp['contactShare']:.0%})"))
    if s.get("covers"):
        shown = " ".join(line(i, l) for i, l in enumerate(leads)) + " " + summary
        missing = [c for c in s["covers"] if not re.search(c, shown, re.I)]
        checks.append(("covers", not missing, "all shown" if not missing else "missing: " + ", ".join(missing)))
    verdict: dict = {}
    if strict and s["kind"] == "find":
        # the answer the person reads: a general one fails, however good the results card is
        if summary:
            verdict = ask(url, key, f"The person asked: {s['request']}\nA good result: {s['good']}\n"
                          + rules_text(s.get("must") or [], s.get("mustNot") or [])
                          + "\nResults found:\n" + "\n".join(line(i, l) for i, l in enumerate(top[:8]))
                          + ("\n\nPages that did not open during the search:\n"
                             + "\n".join(e.get("text", "")[:160] for e in blocked[:12]) if blocked else "")
                          + f"\n\nThe answer:\n{summary}", SUMMARY_JUDGE)
        checks.append(("concrete answer", verdict.get("verdict") == "pass", f"{verdict.get('verdict', 'no summary')}: {verdict.get('why', '')}"))
    drafts = [d for d in (d0.get("drafts") or []) if (d.get("body") or "").strip()]
    dgrades: dict[int, dict] = {}
    if s.get("write"):
        w = s["write"]
        dgrades = grade_drafts(s, drafts, leads, url, key) if drafts else {}
        good = sum(1 for g in dgrades.values() if g.get("grade") in ("strong", "weak"))
        dstrong = sum(1 for g in dgrades.values() if g.get("grade") == "strong")
        kinds = Counter(d.get("channel") for d in drafts)
        checks.append(("messages", len(drafts) >= w["minGood"], f"{len(drafts)} written of {w['count']} asked ("
                       + ", ".join(f"{n} {k}" for k, n in kinds.items()) + f"), {d0.get('writeSeconds')} s"))
        checks.append(("good messages", good >= w["minGood"], f"{dstrong} strong + {good - dstrong} weak of {len(drafts)} (need {w['minGood']})"))
        bodies = [(d.get("subject") or "") + " " + d["body"] for d in drafts]
        if drafts:
            rs = ru_share(bodies)
            checks.append(("message language", rs >= 0.75 if s["lang"] == "ru" else rs == 0, f"{rs:.0%} in Russian"))
            spam = [d.get("leadName") for d, b in zip(drafts, bodies) if SPAM.search(b)]
            checks.append(("no spam tone", not spam, "none" if not spam else "spam words in: " + ", ".join(spam[:4])))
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
        "summary": summary, "searches": len(searches), "other_date": other, "strict": strict,
        "verdict": verdict,
        "drafts": [{"to": dr.get("leadName"), "channel": dr.get("channel"), "url": dr.get("source"),
                    "subject": dr.get("subject"), "body": dr["body"].replace("{{signature}}", "").strip(),
                    "problems": dr.get("problems"), "grade": dgrades.get(i, {}).get("grade"),
                    "why": dgrades.get(i, {}).get("why")} for i, dr in enumerate(drafts)],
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
    # the browse cases (id/pass/notes) grade themselves by their own checks: only the agent runs are graded here
    files = [p for p in files if '"scenario"' in p.read_text()[:4000]]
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
        for i, dr in enumerate(r.get("drafts") or []):
            md += ["", f"Message {i + 1} [{dr['grade'] or '?'}] {dr['channel']} to {dr['to']} — {dr['url']} ({dr['why'] or ''})"
                   + (f" — writer check: {'; '.join(dr['problems'])}" if dr.get("problems") else ""), ""]
            md += ["> " + ((dr["subject"] + "\n\n") if dr.get("subject") else "").replace("\n", "\n> ")
                   + dr["body"].replace("\n", "\n> ")]
    Path(a.outdir, "report.md").write_text("\n".join(md) + "\n")
    Path(a.outdir, "report.json").write_text(json.dumps(reports, ensure_ascii=False, indent=1))
    print("\n".join(md[:len(reports) + 4]))
    return 0 if ok == len(reports) else 1


if __name__ == "__main__":
    sys.exit(main())
