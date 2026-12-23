#!/usr/bin/env python3
"""End-to-end test of the real Bastywin desktop app (debug build) under Xvfb, through tauri-driver.

Linux: runs inside the bastywin-build container:
  /src      the app repo (binary at src-tauri/target/debug/Bastywin)
  /out      screenshots + log
  /secrets  noreply.pw (IMAP password of the test mailbox, to read the sign-in code)
Windows (GitHub runner, .github/workflows/bastywin-windows-test.yml): BW_E2E_EMBEDDED=1 -- the app is a build
with `--features e2e`, whose embedded WebDriver server (tauri-plugin-wdio-webdriver, port 4445) we talk to
directly; tauri-driver + msedgedriver cannot attach to this app's WebView2. Env: BW_E2E_APP, BW_E2E_OUT.
BW_E2E_KEEP_APP=1 leaves the app running when the script ends, BW_E2E_ATTACH=1 uses that running app.

Phases (any subset, in order): signin browse models library chat proposal account signout bastyon comms
bastyon: signs in with Bastyon. It writes the code to /out/bastyon-code.txt and waits; on the host,
e2e/bastyon_standin.py --code <code> plays Bastyon and approves it (see run_bastyon_e2e.sh). Then it checks
the account page and signs out everywhere.
bastyon-start / bastyon-wait: the same sign-in in two runs (Windows runner: the code goes out as an artifact,
DGX-1 approves it, the second run waits for the app to be signed in and stays signed in).
The app's data dir lives under $HOME, so state (sign-in, downloads) carries between runs.
"""
import base64
import email
import email.header
import email.message
import imaplib
import json
import os
import re
import shutil
import subprocess
from pathlib import Path
import sys
import time
import urllib.request

WINDOWS = sys.platform == "win32"
APP = os.environ.get("BW_E2E_APP", "/src/src-tauri/target/debug/Bastywin")
OUT = os.environ.get("BW_E2E_OUT", "/out")
TEST_EMAIL = os.environ.get("BW_TEST_EMAIL", "noreply@bastyon.mobi")
IMAP_HOST = os.environ.get("BW_IMAP_HOST", "bastyon.mobi")
EMBEDDED = os.environ.get("BW_E2E_EMBEDDED") == "1"
WD = "http://127.0.0.1:4445" if EMBEDDED else "http://127.0.0.1:4444"
os.makedirs(OUT, exist_ok=True)
LOG = open(f"{OUT}/e2e.log", "a", encoding="utf-8")


def log(*a):
    line = time.strftime("%H:%M:%S ") + " ".join(str(x) for x in a)
    print(line, flush=True)
    LOG.write(line + "\n")
    LOG.flush()


# ------------------------------------------------------------------ tiny WebDriver client
def wd(method, path, body=None, timeout=60):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(WD + path, data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.load(r).get("value")
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"{method} {path}: {e.code} {e.read()[:400]!r}") from None
    except (urllib.error.URLError, OSError) as e:  # timeouts too: callers that poll simply try again
        raise RuntimeError(f"{method} {path}: {e}") from None


class App:
    def __init__(self):
        if EMBEDDED:  # the plugin drives the app it lives in; pick the main window, not a helper window
            caps = {"capabilities": {"alwaysMatch": {"wdio:tauriServiceOptions": {"windowLabel": "main"}}}}
        else:
            caps = {"capabilities": {"alwaysMatch": {"browserName": "wry", "tauri:options": {"application": APP}}}}
        # a cold Windows runner may take longer than the first try to create the main window (12-22: "no such window"
        # 10 s after start): ask again for up to 90 s
        end = time.time() + 90
        while True:
            try:
                self.sid = wd("POST", "/session", caps, timeout=120)["sessionId"]
                break
            except RuntimeError as e:
                if "no such window" not in str(e) or time.time() > end:
                    raise
                log("main window not there yet, asking again")
                time.sleep(3)
        self.p = f"/session/{self.sid}"

    def quit(self):
        try:
            wd("DELETE", self.p)
        except Exception:
            pass

    def js(self, script, *args):
        return wd("POST", f"{self.p}/execute/sync", {"script": script, "args": list(args)})

    def find(self, css, timeout=30, visible=True):
        end = time.time() + timeout
        while time.time() < end:
            try:
                els = wd("POST", f"{self.p}/elements", {"using": "css selector", "value": css})
                for e in els or []:
                    eid = list(e.values())[0]
                    if not visible or wd("GET", f"{self.p}/element/{eid}/displayed"):
                        return eid
            except RuntimeError:
                pass
            time.sleep(0.5)
        raise TimeoutError(f"element not found: {css}")

    def exists(self, css):
        els = wd("POST", f"{self.p}/elements", {"using": "css selector", "value": css})
        return bool(els)

    def click(self, css, timeout=30):
        eid = self.find(css, timeout)
        wd("POST", f"{self.p}/element/{eid}/click", {})

    def type(self, css, text, timeout=30):
        eid = self.find(css, timeout)
        wd("POST", f"{self.p}/element/{eid}/clear", {})
        wd("POST", f"{self.p}/element/{eid}/value", {"text": text})

    def text(self, css="body"):
        return wd("GET", f"{self.p}/element/{self.find(css)}/text")

    def wait_text(self, needle, timeout=60, css="body"):
        end = time.time() + timeout
        while time.time() < end:
            try:
                if re.search(needle, self.text(css), re.I):
                    return
            except Exception:
                pass
            time.sleep(1)
        raise TimeoutError(f"text not found: {needle}")

    def go(self, path):
        self.js("window.history.pushState({}, '', arguments[0]); window.dispatchEvent(new PopStateEvent('popstate'))", path)
        time.sleep(1.5)

    def shot(self, name):
        png = base64.b64decode(wd("GET", f"{self.p}/screenshot"))
        with open(os.path.join(OUT, f"{name}.png"), "wb") as f:
            f.write(png)
        log("screenshot", name)


# ------------------------------------------------------------------ mail
def latest_code(since: float, timeout=180) -> str:
    pw = os.environ.get("BW_NOREPLY_PW") or open("/secrets/noreply.pw").read().strip()
    end = time.time() + timeout
    while time.time() < end:
        try:
            m = imaplib.IMAP4_SSL(IMAP_HOST, 993, timeout=30)
            m.login(TEST_EMAIL, pw)
            m.select("INBOX")
            _, ids = m.search(None, '(SUBJECT "Bastywin")')
            for i in reversed(ids[0].split()[-10:]):
                _, data = m.fetch(i, "(RFC822)")
                msg = email.message_from_bytes(data[0][1])
                when = email.utils.parsedate_to_datetime(msg["Date"]).timestamp()
                subj = str(email.header.make_header(email.header.decode_header(msg["Subject"])))
                code = re.search(r"(\d{6})", subj)
                if code and when >= since - 120:
                    m.logout()
                    return code.group(1)
            m.logout()
        except Exception as e:
            log("imap:", e)
        time.sleep(5)
    raise TimeoutError("no code e-mail arrived")


# ------------------------------------------------------------------ phases
def phase_signin(a: App):
    if not a.exists('[data-testid="bastywin-signin"]'):
        log("already signed in")
        return
    a.shot("01-signin")
    a.click('[data-testid="bastywin-use-email"]')
    a.type('[data-testid="bastywin-email"]', TEST_EMAIL)
    a.click('[data-testid="bastywin-consent"]')
    t0 = time.time()
    a.click('[data-testid="bastywin-send"]')
    a.find('[data-testid="bastywin-code"]', 60)
    a.shot("02-code-sent")
    code = latest_code(t0)
    log("got code from mailbox")
    a.type('[data-testid="bastywin-code"]', code)
    a.click('[data-testid="bastywin-verify"]')
    end = time.time() + 60
    while a.exists('[data-testid="bastywin-signin"]') and time.time() < end:
        time.sleep(1)
    assert not a.exists('[data-testid="bastywin-signin"]'), "still on the sign-in screen"
    time.sleep(3)
    a.shot("03-after-signin")


def phase_signout(a: App):
    if a.exists('[data-testid="bastywin-signin"]'):
        return
    a.click('[data-testid="bw-nav-account"]')
    a.click('[data-testid="bw-sign-out"]')
    a.find('[data-testid="bastywin-signin"]', 30)
    log("signed out")


def bastyon_start(a: App) -> str:
    a.find('[data-testid="bastywin-signin"]', 60)
    a.click('[data-testid="bastywin-bastyon"]')
    # owner's privacy rule: e-mail OR Bastyon, never both - the Bastyon path never asks for an e-mail
    assert not a.exists('[data-testid="bastywin-email"]'), "the Bastyon sign-in must not show an e-mail field"
    assert a.js("return document.querySelector('[data-testid=\"bastywin-bastyon-start\"]').disabled"), \
        "the Bastyon code must wait for the Bastyon privacy consent"
    a.click('[data-testid="bastywin-bastyon-consent"]')
    a.click('[data-testid="bastywin-bastyon-start"]')
    a.find('[data-testid="bw-bastyon-code"]', 60)
    code = a.text('[data-testid="bw-bastyon-code"]').strip()
    assert re.fullmatch(r"[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}", code), code
    qr = 0
    for _ in range(10):  # the image decodes a moment after the code appears
        qr = a.js("const i = document.querySelector('[data-testid=\"bw-bastyon-qr\"]'); return i && i.naturalWidth")
        if qr:
            break
        time.sleep(0.5)
    assert qr and qr > 50, f"QR code not drawn ({qr})"
    a.shot("80-bastyon-code")
    with open(f"{OUT}/bastyon-code.txt", "w") as f:
        f.write(code)
    log("bastyon code on screen:", code, "- waiting for approval in Bastyon")
    return code


def bastyon_wait(a: App, timeout=280):
    end = time.time() + timeout
    while a.exists('[data-testid="bastywin-signin"]') and time.time() < end:
        time.sleep(1)
    assert not a.exists('[data-testid="bastywin-signin"]'), "still on the sign-in screen (code not approved in time?)"
    time.sleep(3)
    a.shot("81-bastyon-signed-in")
    a.click('[data-testid="bw-nav-account"]')
    acct = a.text('[data-testid="bw-account-bastyon"]')
    assert "Bastywin e2e" in acct and re.search(r"P[1-9A-HJ-NP-Za-km-z]{33}", acct), acct
    assert not a.exists('[data-testid="bw-account-updates"]'), "no update-mail switch without an e-mail"
    a.shot("82-bastyon-account")
    log("signed in with Bastyon as the e2e test account")


def phase_bastyon(a: App):
    bastyon_start(a)
    bastyon_wait(a, 240)
    a.click('[data-testid="bw-sign-out-all"]')
    a.click('[data-testid="bw-sign-out-all-confirm"]')
    a.find('[data-testid="bastywin-signin"]', 30)
    a.shot("83-signed-out-everywhere")
    log("bastyon sign-in, account page and sign-out-everywhere OK")


def phase_browse(a: App):
    a.click('[data-testid="bw-nav-specialists"]')
    a.find('[data-testid="bw-specialists"]')
    time.sleep(2)
    a.shot("10-specialists")
    a.click('[data-testid="bw-nav-account"]')
    a.find('[data-testid="bw-account"]')
    assert TEST_EMAIL in a.text('[data-testid="bw-account-email"]')
    a.shot("11-account")
    if a.exists('[data-testid="bastywin-banner"]'):
        log("banner strip is visible")


def check_scrolls(a: App, sel: str, page: str):
    """A page taller than the window must end at the window's bottom and scroll inside itself (the window never
    scrolls). The owner found Models cut off with no way to scroll down."""
    m = a.js(f"""const e = document.querySelector('{sel}'); const r = e.getBoundingClientRect();
                const before = e.scrollTop; e.scrollTop = e.scrollHeight; const after = e.scrollTop; e.scrollTop = before;
                return [Math.round(r.bottom), window.innerHeight, e.scrollHeight, e.clientHeight, after]""")
    bottom, win, full, shown, scrolled = m
    log(f"{page} page: bottom {bottom} / window {win}, content {full} / shown {shown}, scrolls to {scrolled}")
    assert bottom <= win + 1, f"the {page} page runs past the window's bottom ({bottom} > {win}): it cannot scroll"
    if full > shown + 1:
        assert scrolled > 0, f"the {page} page is taller than its box but does not scroll"


def phase_models(a: App, download: str | None):
    a.click('[data-testid="bw-nav-models"]')
    a.find('[data-testid="bw-machine"]', 60)
    time.sleep(2)
    a.shot("20-models")
    log("machine:", a.text('[data-testid="bw-machine"]').replace("\n", " | "))
    check_scrolls(a, '[data-testid="bw-models"]', "Models")
    # translation-only models (0.1.7): what each is for and whether it is worth it on this machine
    for _ in range(10):
        verdicts = a.js("""return [...document.querySelectorAll('[data-testid^="bw-model-verdict-"]')]
                           .map(e => e.dataset.testid.slice('bw-model-verdict-'.length) + ': ' + e.textContent)""")
        if verdicts:
            for v in verdicts:
                log("translation model", v)
            break
        time.sleep(1)
    if download == "best":  # whatever the app recommends for this machine, as a person would pick
        best = None
        for _ in range(60):
            best = a.js("""const t = [...document.querySelectorAll('[data-testid^="bw-model-"]')].map(e => e.dataset.testid)
                           .filter(x => x !== 'bw-models' && !x.startsWith('bw-model-download-') && !x.startsWith('bw-model-verdict-'));
                           return t.length ? t[0].slice('bw-model-'.length) : null""")
            if best:
                break
            time.sleep(2)
        if not best:
            raise RuntimeError("no recommended model shown")
        log("recommended model:", best)
        download = best
    if download:
        sel = f'[data-testid="bw-model-{download}"]'
        if "Downloaded" in a.text(sel) or "Скачано" in a.text(sel):
            log("model already downloaded:", download)
        else:
            a.click(f'[data-testid="bw-model-download-{download}"]')
            log("downloading model", download)
            end = time.time() + 3600
            last = 0
            while time.time() < end:
                t = a.text(sel)
                if "Downloaded" in t or "Скачано" in t:
                    break
                m = re.search(r"(\d+)%", t)
                if m and int(m.group(1)) >= last + 10:
                    last = int(m.group(1))
                    log("model", download, f"{last}%")
                time.sleep(10)
            else:
                raise TimeoutError("model download did not finish")
            log("model downloaded:", download)
        a.shot("21-model-downloaded")


def open_specialist(a: App, sid: str):
    a.click('[data-testid="bw-nav-specialists"]')
    a.click(f'[data-testid="bw-specialist-{sid}"]', 60)
    a.find('[data-testid="bw-specialist-page"]')
    time.sleep(1)


def phase_library(a: App, sid: str):
    open_specialist(a, sid)
    a.shot("30-specialist")
    if a.exists('[data-testid="bw-download-library"]'):
        a.click('[data-testid="bw-download-library"]')
        log("downloading library", sid)
        end = time.time() + 1800
        while time.time() < end:
            if not a.exists('[data-testid="bw-download-library"]') and re.search(r"Library v\d|Библиотека v\d", a.text('[data-testid="bw-library"]')):
                break
            time.sleep(5)
        else:
            raise TimeoutError("library download did not finish")
    log("library:", a.text('[data-testid="bw-library"]').replace("\n", " | "))
    a.shot("31-library-installed")


CHAT_N = -1


def phase_chat(a: App, sid: str, question: str, library: bool = True):
    open_specialist(a, sid)
    a.click('[data-testid="bw-new-chat"]')
    box = '[data-testid="chat-input"]'
    a.find(box, 60)
    # privacy: the web search label must say what is true (on / off / paused offline)
    online = a.js("return document.documentElement.dataset.bwOnline || ''")
    label = a.js("var b=document.querySelector('[data-testid=\"bw-web-search-toggle\"]');"
                 "return b ? (b.dataset.state + ' | ' + b.innerText) : ''")
    log("web search label:", label or "(not shown: model has no tools)", "| app online =", online)
    if label:
        state = label.split(" | ")[0]
        # offline: "paused", or, for private search, "connecting" while Tor gets ready
        want_states = {"true": ("on",), "false": ("offline", "connecting")}.get(online)
        assert want_states is None or state in want_states, f"web search label says {state!r}, app online={online!r}"
    a.type(box, question)
    trail = send_and_check(a, question, library)
    if not library:
        # a question for the web: it must have searched, and (private search) said it went through Tor
        assert trail, "the web question was answered without searching the web"
        assert re.search(r"Tor", trail), f"the search trail does not say it went through Tor: {trail!r}"
        log("searched the web through Tor:", trail.replace("\n", " | ")[:300])
        check_reader(a)


# Offline use (owner 12-22: "this local tool has two uses: working without the internet, that's where survival
# specialists come in, and tasks around the clock"): library answers with web search off, in both languages.
OFFLINE_QUESTIONS = [
    "Как очистить воду из реки, чтобы её можно было пить?",
    "Как сохранить продукты, если надолго отключили электричество?",
    "How much water should I store per person for a grid-down?",
    "How can I cook food safely when the power is out?",
]


def phase_offline(a: App, sid: str):
    """offline=<specialist>: several library questions, web search off, each answered from the library (its
    sources line names the books) in the question's language. Run it before web search is turned on."""
    for q in json.loads(os.environ["BW_E2E_OFFLINE_QS"]) if os.environ.get("BW_E2E_OFFLINE_QS") else OFFLINE_QUESTIONS:
        phase_chat(a, sid, q, library=True)


def phase_offlineset(a: App, path: str):
    """offlineset=<json, default e2e/offline_set.json>: the offline test set (owner 12-23: "build a test set for
    offline testing of the specialists"). Every question is asked in a new chat of its specialist. Run library=<id>, then
    websearch=<id> (the app checks whether it is online only while web search is on), then net=off first; the answer, the app's online flag, the time and the checks of send_and_check are
    saved to OUT/offline-answers.json after each question for e2e/grade_offline.py. A failed check is recorded, not
    fatal: the whole set always runs."""
    here = os.path.dirname(os.path.abspath(__file__))
    path = path or "offline_set.json"
    with open(path if os.path.isabs(path) else os.path.join(here, os.path.basename(path)), encoding="utf-8") as f:
        items = json.load(f)["questions"]
    only = [x for x in os.environ.get("BW_E2E_OFFLINE_ONLY", "").split(",") if x]
    items = [it for it in items if not only or it["id"] in only or it["specialist"] in only]
    done: list[dict] = []
    for it in items:
        rec, t0, q = dict(it), time.time(), it["question"]
        try:
            open_specialist(a, it["specialist"])
            a.click('[data-testid="bw-new-chat"]')
            box = '[data-testid="chat-input"]'
            a.find(box, 60)
            rec["online"] = a.js("return document.documentElement.dataset.bwOnline || ''")
            a.type(box, q)
            try:
                rec["trail"] = send_and_check(a, q, library=it.get("library", False), lang_check=it.get("lang_check", True))
                rec["checks"] = "ok"
            except AssertionError as e:
                rec["checks"] = f"failed: {e}"[:400]
            body = a.js("return document.body.innerText") or ""
            rec["answer"] = (body[body.rfind(q) + len(q):] if q in body else body[-4000:]).strip()[:6000]
        except Exception as e:  # noqa: BLE001 - one broken question must not end the set
            rec["error"] = f"{type(e).__name__}: {e}"[:500]
        rec["seconds"] = round(time.time() - t0)
        done.append(rec)
        with open(f"{OUT}/offline-answers.json", "w", encoding="utf-8") as f:
            json.dump(done, f, ensure_ascii=False, indent=1)
        log(f"offline set {len(done)}/{len(items)} {it['id']}: {rec.get('error') or rec['checks']} ({rec['seconds']} s)")


def set_select(a: App, css: str, value: str):
    """Chooses an option of a React-controlled <select> as a person would (the change event React listens to)."""
    return a.js("var s=document.querySelector(arguments[0]); if(!s) return null;"
                "Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s, arguments[1]);"
                "s.dispatchEvent(new Event('change',{bubbles:true})); return s.value", css, value)


SALES_DUMP = r"""
window.__bwSales = null;
var req = indexedDB.open('bastywin-agents');
req.onsuccess = function () {
  var db = req.result, out = {};
  var tx = db.transaction(['runs', 'leads', 'events'], 'readonly');
  tx.objectStore('runs').getAll().onsuccess = function (e) {
    var runs = e.target.result.sort(function (x, y) { return y.createdAt - x.createdAt; });
    out.run = runs[0] || null;
    if (!out.run) { window.__bwSales = JSON.stringify(out); return; }
    tx.objectStore('leads').index('runId').getAll(out.run.id).onsuccess = function (e2) {
      out.leads = e2.target.result;
      tx.objectStore('events').index('runId').getAll(out.run.id).onsuccess = function (e3) {
        out.events = e3.target.result;
        window.__bwSales = JSON.stringify(out);
      };
    };
  };
};
req.onerror = function () { window.__bwSales = JSON.stringify({ error: String(req.error) }); };
return true;
"""


def sales_dump(a: App, name: str) -> dict:
    """The latest lead search with all its leads and its log, straight from the app's own store."""
    a.js(SALES_DUMP)
    for _ in range(60):
        got = a.js("return window.__bwSales")
        if got:
            with open(f"{OUT}/{name}.json", "w", encoding="utf-8") as f:
                f.write(got)
            return json.loads(got)
        time.sleep(1)
    raise TimeoutError("could not read the lead search from the app")


SALES_MSG = "Find me potential buyers for this product: https://rixtrema.net"
SCENARIOS_TS = Path(__file__).resolve().parent.parent / "web-app/src/bastywin/agents/scenarios.ts"


def _ts_text(src: str) -> str:
    """The text of one or more single-quoted TypeScript strings joined with +."""
    return "".join(m.replace("\\'", "'") for m in re.findall(r"'((?:[^'\\]|\\.)*)'", src))


def sales_cases() -> list[dict]:
    """The Sales cases of the task test set (scenarios.ts, kind 'leads'): small businesses in Russia, Europe and
    elsewhere (owner 12-23), each with its request, the pattern its buyer profile must show and the grader's
    yardstick, in the form e2e/grade_suite.py reads."""
    text = SCENARIOS_TS.read_text(encoding="utf-8")
    cases = []
    for block in re.split(r"\n  \{\n", text)[1:]:
        block = block.split("\n  },")[0]
        f: dict = {k: v.replace("\\'", "'") for k, v in re.findall(r"^    (\w+): '((?:[^'\\]|\\.)*)',?$", block, re.M)}
        if f.get("kind") != "leads":
            continue
        g = re.search(r"^    good:((?:\s*'(?:[^'\\]|\\.)*'\s*\+?)+)", block, re.M)
        e = re.search(r"expect: \{([^}]*)\}", block)
        f["good"] = _ts_text(g.group(1)) if g else ""
        f["expect"] = {k: float(v) if "." in v else int(v) for k, v in re.findall(r"(\w+): ([\d.]+)", e.group(1))} if e else {}
        cases.append(f)
    return cases


def pick_sales_case(choice: str) -> dict | None:
    """choice: a case id; "rotate" or empty = the next case each run (by the workflow's run number, else the day),
    so the long test goes through every kind of small business; anything else = None (a regex for SALES_MSG)."""
    cases = sales_cases()
    by_id = {c["id"]: c for c in cases}
    if choice in by_id:
        return by_id[choice]
    if choice in ("", "rotate"):
        n = int(os.environ.get("GITHUB_RUN_NUMBER") or time.strftime("%j"))
        return cases[n % len(cases)]
    return None


def phase_sales(a: App, arg: str):
    """sales[=<model id>[:<hours>[:<case id | rotate | regex the buyer profile must match>]]]: the Sales specialist
    in a new chat, asked one of the task test set's small-business Sales cases (scenarios.ts; "rotate", the default,
    takes the next one each run: a cake maker in Yekaterinburg, an olive oil farm selling to the UK, ...), or
    BW_E2E_SALES_MSG with the regex given. The search runs for <hours> (or BW_E2E_SALES_HOURS, default 10), then
    every lead is saved from the app's store, and for a case also as OUT/suite-<id>/<id>.json for
    e2e/grade_suite.py (grade it on DGX-1: python3 e2e/grade_suite.py OUT/suite-<id>)."""
    model, _, rest = arg.partition(":")
    hours_arg, _, choice = rest.partition(":")
    case = None if os.environ.get("BW_E2E_SALES_MSG") else pick_sales_case(choice)
    if case:
        msg, want = case["request"], case.get("profileShows", "")
        log("sales case:", case["id"])
    else:
        msg, want = os.environ.get("BW_E2E_SALES_MSG") or SALES_MSG, choice
    hours = float(hours_arg or os.environ.get("BW_E2E_SALES_HOURS", "10"))
    open_specialist(a, "sales")
    if model:
        log("sales model:", set_select(a, '[data-testid="bw-model-select"]', model))
    a.click('[data-testid="bw-new-chat"]')
    box = '[data-testid="chat-input"]'
    a.find(box, 60)
    a.type(box, msg)
    time.sleep(0.5)
    a.click('[data-testid="send-message-button"]', 30)
    log("asked:", msg)
    card = '[data-testid="bw-run-profiling"], [data-testid="bw-agents-review"], [data-testid="bw-agents-run"]'
    end = time.time() + 30 * 60
    while time.time() < end and not a.exists(card):
        time.sleep(10)

    def chat_text():
        body = a.js("return document.body.innerText") or ""
        return (body[body.find(msg):] if msg in body else body[-3000:])[:3000].replace("\n", " ⏎ ")

    if not a.exists(card):
        a.shot("60-sales-no-search")
        log("sales chat:", chat_text())
        raise RuntimeError("the Sales specialist did not start a lead search")
    log("search card shown; working out who buys")
    end = time.time() + 2 * 3600
    while time.time() < end and not (a.exists('[data-testid="bw-agents-start"]') or a.exists('[data-testid="bw-run-status"]')):
        if "Could not write the buyer profile" in (a.js("return document.body.innerText") or ""):
            break
        time.sleep(15)
    a.shot("60-sales-asked")
    log("sales chat:", chat_text())
    if not (a.exists('[data-testid="bw-agents-start"]') or a.exists('[data-testid="bw-run-status"]')):
        raise RuntimeError("no buyer profile was made")
    if a.exists('[data-testid="bw-agents-start"]'):
        profile = a.text('[data-testid="bw-agents-review"]')
        log("search profile:", profile.replace("\n", " ⏎ ")[:4000])
        if want and not re.search(want, profile, re.I):
            raise RuntimeError(f"the buyer profile does not match {want!r}: the site was not read")
        # the longest choice above the time asked (the harness stops it then); no lead limit
        log("run for:", set_select(a, '[data-testid="bw-agents-hours"]', "24"), "h, stop after:", set_select(a, '[data-testid="bw-agents-max"]', "0"))
        a.click('[data-testid="bw-agents-start"]')
        log("search started")
    start = time.time()
    last_log = 0.0
    last_shot = start
    status = ""
    while time.time() - start < hours * 3600:
        try:
            # status first (the end check reads it), then the whole stats row: leads, contacts, searches, pages, engines
            status = a.js("var s=document.querySelector('[data-testid=\"bw-run-status\"]');"
                          "var row=s ? s.closest('div.flex') : null; var box=row ? row.parentElement : null;"
                          "return (s ? s.innerText : '?') + ' | ' + (box ? box.innerText.split('\\n').slice(0,12).join(' · ') : 'no stats shown')") or ""
        except Exception as e:
            status = f"(page not readable: {e})"
        if time.time() - last_log >= 900:
            last_log = time.time()
            log(f"sales {((time.time() - start) / 3600):.2f} h:", status)
            with open(f"{OUT}/sales-progress.txt", "w", encoding="utf-8") as f:
                f.write(f"{time.strftime('%H:%M:%S')} {((time.time() - start) / 3600):.2f} h: {status}\n")
        if time.time() - last_shot >= 3600:
            last_shot = time.time()
            try:
                a.shot(f"61-sales-{int((time.time() - start) / 3600):02d}h")
                sales_dump(a, "sales-leads-partial")
            except Exception as e:  # a slow moment of the page must not end a 10-hour search
                log("hourly save skipped:", e)
        try:
            ended = re.match(r"(finished|stopped|failed|paused|законч|останов|ошибк|пауз)", status, re.I) and not a.exists('[data-testid="bw-run-stop"]')
        except Exception:
            ended = False
        if ended:
            log("the search ended by itself:", status)
            break
        time.sleep(60)
    a.shot("62-sales-end")
    data = sales_dump(a, "sales-leads")
    leads = data.get("leads") or []
    log(f"sales: {len(leads)} leads after {((time.time() - start) / 3600):.2f} h; run stats {json.dumps((data.get('run') or {}).get('stats'))}")
    if case:
        os.makedirs(f"{OUT}/suite-{case['id']}", exist_ok=True)
        with open(f"{OUT}/suite-{case['id']}/{case['id']}.json", "w", encoding="utf-8") as f:
            json.dump({"scenario": case, "minutes": round((time.time() - start) / 60), "run": data.get("run"),
                       "leads": sorted(leads, key=lambda l: -(l.get("fit") or 0)), "events": data.get("events") or []},
                      f, ensure_ascii=False)
    if a.exists('[data-testid="bw-run-stop"]'):
        a.click('[data-testid="bw-run-stop"]')
        log("search stopped by the test")


def check_reader(a: App):
    """A web link in the answer opens in the in-app reader (through Tor), not in the browser."""
    link = "var l=[...document.querySelectorAll('a[data-bw-answer-link][href^=\"http\"]')].pop();" \
           "if(!l) return ''; l.click(); return l.href"
    href = a.js(link)
    if not href:
        # no link in the text (the model may not cite inline): the answer's sources list, which opens the same way
        a.js("var b=[...document.querySelectorAll('[data-testid=\"bw-web-sources\"]')].pop(); if(b) b.click()")
        time.sleep(1)
        href = a.js(link)
        if href:
            log("no link in the answer text; opened one from its sources list")
    if not href:
        raise AssertionError("the web answer has no link to open (sources should be links)")
    # visible=False: WebDriver's "displayed" check says no for the dialog while it animates in (12-21 run, page shown)
    a.find('[data-testid="bw-reader"]', 15, visible=False)
    end = time.time() + 120
    while time.time() < end and not (a.exists('[data-testid="bw-reader-text"]') or a.exists('[data-testid="bw-reader-error"]')):
        time.sleep(1)
    if a.exists('[data-testid="bw-reader-text"]'):
        n = a.js("return document.querySelector('[data-testid=\"bw-reader-text\"]').innerText.length")
        log(f"reader: {href} read through Tor, {n} characters")
    elif a.exists('[data-testid="bw-reader-error"]'):
        log("WARN reader could not read", href, ":", a.js("return document.querySelector('[data-testid=\"bw-reader-error\"]').innerText")[:200])
    else:
        raise AssertionError(f"the reader did not finish reading {href} in 120 s")
    a.js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))")
    time.sleep(1)


def toggle_label(a: App) -> str:
    try:
        return a.js("var b=document.querySelector('[data-testid=\"bw-web-search-toggle\"]');"
                    "return b ? (b.dataset.state + ' | ' + b.innerText) : ''") or ""
    except RuntimeError:
        return ""


TASK_MSG = "Find a math tutor in Kazan who prepares children for olympiads"


def phase_task(a: App, arg: str):
    """task=<specialist>[:<minutes>]: the Long search (owner 12-22): a find question in an ordinary specialist chat
    is answered at once; "Create a task" under the answer starts a long search for 15 minutes; its card shows the
    plan, then results; at the end a short "best options" answer. BW_E2E_TASK_MSG changes the question."""
    sid, _, mins = arg.partition(":")
    minutes = float(mins or "15")
    msg = os.environ.get("BW_E2E_TASK_MSG") or TASK_MSG
    open_specialist(a, sid)
    a.click('[data-testid="bw-new-chat"]')
    box = '[data-testid="chat-input"]'
    a.find(box, 60)
    a.type(box, msg)
    time.sleep(0.5)
    a.click('[data-testid="send-message-button"]', 30)
    log("asked:", msg)
    end = time.time() + 1200
    while time.time() < end and not a.exists('[data-testid="bw-task-create"]'):
        time.sleep(5)
    a.shot("70-task-answer")
    if not a.exists('[data-testid="bw-task-create"]'):
        raise RuntimeError("no 'Create a task' under the answer to a find question")
    a.click('[data-testid="bw-task-create"]')
    a.find('[data-testid="bw-task-form"]', 30)
    a.click('[data-testid="bw-task-hours-0.25"]' if minutes <= 15 else '[data-testid="bw-task-hours-1"]')
    a.shot("71-task-form")
    a.click('[data-testid="bw-task-start"]')
    log("task started")
    end = time.time() + 20 * 60
    while time.time() < end and not (a.exists('[data-testid="bw-task-plan"]') or "Could not plan" in (a.js("return document.body.innerText") or "")):
        time.sleep(10)
    if not a.exists('[data-testid="bw-task-plan"]'):
        a.shot("72-task-no-plan")
        raise RuntimeError("the task made no plan")
    log("task plan:", a.text('[data-testid="bw-task-plan"]').replace("\n", " ⏎ "))
    start, last = time.time(), ""
    while time.time() - start < minutes * 60 + 600:
        try:
            last = a.js("var s=document.querySelector('[data-testid=\"bw-run-status\"]');"
                        "var row=s ? s.closest('div.flex') : null;"
                        "return (s ? s.innerText : '?') + ' | ' + (row ? row.innerText.split('\\n').join(' · ') : '')") or ""
        except Exception as e:  # noqa: BLE001 - the page may be busy; looked at again
            last = f"(could not read: {e})"
        log(f"task {(time.time() - start) / 60:.0f} min:", last[:400])
        if re.match(r"(finished|stopped|failed|законч|останов|ошибк)", last, re.I):
            break
        time.sleep(120)
    a.shot("73-task-end")
    end = time.time() + 600
    while time.time() < end and not a.exists('[data-testid="bw-task-summary"]'):
        time.sleep(10)
    results = a.js("return Array.from(document.querySelectorAll('[data-testid=\"bw-lead\"]')).slice(0,8).map(function(e){return e.innerText.replace(/\\n/g,' · ')})") or []
    for r in results:
        log("task result:", r[:300])
    if a.exists('[data-testid="bw-task-summary"]'):
        log("task summary:", a.text('[data-testid="bw-task-summary"]').replace("\n", " ⏎ ")[:1500])
    if not results:
        raise RuntimeError(f"the task found nothing in {minutes:.0f} min (status: {last[:200]})")
    if not a.exists('[data-testid="bw-task-summary"]'):
        raise RuntimeError("the task ended without its 'best options' summary")
    task_from_plus_menu(a)


# in Russian: the real app covers both languages (the English task above, this watch); owner 12-22
WATCH_MSG = os.environ.get("BW_E2E_WATCH_MSG") or "билет на самолёт Москва — Казань на 10 января, в одну сторону"


def open_menu(a: App, css: str):
    """Opens a Radix menu: its trigger opens on pointer-down (or a key), and this driver's click sends a click only.
    Sub-menus and items take clicks."""
    a.find(css, 30)
    a.js("var b=document.querySelector(arguments[0]); b.focus();"
         "b.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,button:0,pointerType:'mouse'}));", css)
    time.sleep(1)


def task_from_plus_menu(a: App):
    """Ready-made tasks in "+" (owner 12-22: tasks both after the answer and in the plus menu): the menu lists
    them, "Watch prices" opens its form in a dialog (every day, alert price), and the started watch plans and
    shows its daily schedule. The daily cycle itself is covered by the unit tests; the watch is stopped here."""
    open_menu(a, '[data-testid="bw-composer-plus"]')
    a.click('[data-testid="bw-task-menu"]', 30)
    time.sleep(1)
    shown = [t for t in ("search", "searcher", "daily", "watch", "leads") if a.exists(f'[data-testid="bw-task-tpl-{t}"]')]
    log("ready-made tasks in +:", ", ".join(shown))
    for t in ("search", "searcher", "daily", "watch"):
        if t not in shown:
            raise RuntimeError(f"ready-made task {t!r} missing in the + menu (shown: {shown})")
    a.shot("74-task-menu")
    a.click('[data-testid="bw-task-tpl-watch"]')
    a.find('[data-testid="bw-task-dialog"] [data-testid="bw-task-form"]', 30)
    a.type('[data-testid="bw-task-text"]', WATCH_MSG)
    a.click('[data-testid="bw-task-session-0.25"]')
    a.type('[data-testid="bw-task-below"]', "5000")
    a.shot("75-task-watch-form")
    a.click('[data-testid="bw-task-start"]')
    log("price watch started:", WATCH_MSG)
    end = time.time() + 20 * 60
    count = "return document.querySelectorAll('[data-testid=\"bw-task-plan\"]').length"
    while time.time() < end and (a.js(count) or 0) < 2:
        time.sleep(10)
    a.shot("76-task-watch")
    if (a.js(count) or 0) < 2:
        raise RuntimeError("the price watch from + made no plan")
    if not a.exists('[data-testid="bw-task-schedule"]'):
        raise RuntimeError("the price watch shows no daily schedule")
    plans = a.js("return Array.from(document.querySelectorAll('[data-testid=\"bw-task-plan\"]')).map(function(e){return e.innerText})") or []
    log("price watch plan:", (plans[-1] if plans else "").replace("\n", " ⏎ ")[:400])
    if re.search(r"[А-Яа-яЁё]", WATCH_MSG) and not re.search(r"[А-Яа-яЁё]", plans[-1] if plans else ""):
        raise RuntimeError("a Russian price watch was planned in another language")
    log("price watch schedule:", a.text('[data-testid="bw-task-schedule"]').replace("\n", " ⏎ ")[:300])
    # Windows: "Start Bastywin with the computer" on a daily task's card (not switched on here)
    a.find('[data-testid="bw-task-autostart"]', 30)
    log("start-with-computer switch shown, on:", a.js("return document.querySelector('[data-testid=\"bw-task-autostart\"]').checked"))
    body = a.js("return document.body.innerText") or ""
    if "5000" not in body:
        raise RuntimeError("the price watch does not show the alert price")
    stops = "var b=document.querySelectorAll('[data-testid=\"bw-run-stop\"]'); if(b.length){b[b.length-1].click(); return true} return false"
    log("price watch stopped:", a.js(stops))


def phase_websearch(a: App, sid: str):
    """websearch=<specialist>: web search is off on a fresh install (owner 12-21: speed, libraries first); one
    click turns it on, and the button shows Tor being downloaded from our server and connecting, then
    'Private web search on'."""
    open_specialist(a, sid)
    a.click('[data-testid="bw-new-chat"]')
    a.find('[data-testid="chat-input"]', 60)
    time.sleep(2)
    first = toggle_label(a)
    log("web search button before turning it on:", first or "(not shown)")
    assert first.split(" | ")[0] == "off", f"web search must be off on a fresh install, button says {first!r}"
    a.click('[data-testid="bw-web-search-toggle"]')
    t0, last, seen = time.time(), "", []
    while time.time() - t0 < 360:
        label = toggle_label(a)
        state = label.split(" | ")[0] if label else ""
        if label != last:
            log(f"{time.time() - t0:5.1f}s web search button: {label or '(not shown)'}")
            last = label
            if state and state not in seen:
                seen.append(state)
                if state == "connecting":
                    a.shot("50-private-search-connecting")
        if state == "on":
            # must be true: Tor connected, checked from the app's own state (the button once said "on" too early)
            if a.js("return document.documentElement.dataset.bwOnline || ''") == "true":
                break
        time.sleep(1)
    else:
        raise AssertionError(f"private search never got ready (button: {last!r}, states seen: {seen})")
    assert seen and seen[0] != "on", f"the button said 'on' before Tor was ready (states seen: {seen})" 
    a.shot("51-private-search-on")
    assert re.search(r"Private|Анонимн", last), f"the button does not say the search is private: {last!r}"
    log(f"private search ready {time.time() - t0:.0f}s after the chat opened; states seen: {seen}")


def send_and_check(a: App, question: str, library: bool = True, lang_check: bool = True):
    """Sends what is in the chat box and checks the answer (language, sources, privacy). lang_check=False: the answer
    may be in another language than the question (a translation)."""
    time.sleep(0.5)
    a.click('[data-testid="send-message-button"]', 30)
    log("asked:", question)
    # the model should already be in memory (loaded ahead of the first question): note if it was not
    time.sleep(1.5)
    try:
        loading = "Loading model" in (a.js("return document.body.innerText") or "")
        log("model was still loading when asked" if loading else "model was already loaded when asked")
    except RuntimeError:
        pass
    # wait until generation has finished (no stop button) and the page text settles. On a small CPU-only
    # machine the engine takes every core, so the WebDriver may answer slowly or not at all for a while:
    # a failed look is just retried until the overall deadline.
    prev, stable, end = "", 0, time.time() + 1200
    while time.time() < end:
        time.sleep(5)
        try:
            body = a.js("return document.body.innerText") or ""
            busy = a.exists('[data-testid="stop-message-button"]')
        except RuntimeError:
            continue
        if not busy and body == prev and len(body) > len(question) + 40:
            stable += 1
            if stable >= 2:
                break
        else:
            stable = 0
        prev = body
    global CHAT_N
    CHAT_N += 1
    a.shot(f"4{CHAT_N}-chat-answer")
    # privacy: no chat message may load an image from the internet
    remote = a.js("return Array.from(document.querySelectorAll('[data-testid=\"message-item\"] img'))"
                  ".map(function(i){return i.getAttribute('src')||''})"
                  ".filter(function(s){return /^https?:/i.test(s) && !/^https?:\\/\\/(asset\\.localhost|localhost|127\\.0\\.0\\.1)/i.test(s)})") or []
    assert not remote, f"a chat message loads images from the internet: {remote}"
    trail = a.js("var t=document.querySelector('[data-testid=\"bw-web-trail\"]');return t ? t.innerText : ''")
    log("web trail:", trail.replace("\n", " ") if trail else "(no web search in this answer)")
    tail = prev[-2500:]
    log("page tail:", tail.replace("\n", " ⏎ "))
    assert "[[cite:" not in tail and "[cite:" not in tail, "raw citation markup on screen"
    assert not re.search(r"\[\[\d", tail), "raw [[n]] citation on screen"
    assert "[[" not in tail, "raw [[...]] citation on screen"
    # 0.1.7: the next-request suggestions are buttons, never a raw "followups" block (E4B once dropped the fence)
    assert not re.search(r"(?mi)^\s*(?:```)?follow-?ups\b", tail), "raw followups block on screen"
    log("follow-up buttons:", a.js("return [...document.querySelectorAll('[data-testid=\"bw-followup\"]')].map(b => b.innerText).join(' | ')") or "(none)")
    # the answer is in the question's language (an English question once got a Spanish answer)
    answer = prev[prev.rfind(question) + len(question):] if question in prev else tail
    if not lang_check:
        pass
    elif re.search(r"[А-Яа-яЁё]", question):
        assert len(re.findall(r"[А-Яа-яЁё]", answer)) > 100, "a Russian question did not get a Russian answer"
    else:
        # a short right answer has few words: compare English with the other languages' common words instead of
        # a fixed count (12-22: "Tor Browser version 16.0.4 was released on December 8, 2026" failed with 9)
        en = len(re.findall(r"\b(the|and|of|to|is|was|with|for|your|you|it|in|on|are)\b", answer, re.I))
        other = len(re.findall(r"\b(el|la|los|las|que|y|del|une|les|des|est|und|der|die|das|ist|nicht|il|che|della)\b", answer, re.I))
        assert en >= 4 and en > 2 * other, f"an English question did not get an English answer ({en} English vs {other} other common words)"
    if lang_check:
        log("answer is in the question's language")
    # 0.1.3: short answers by default, a "More detail" button under specialist answers, one search per question
    words = len(re.findall(r"\w+", answer))
    log(f"answer length: about {words} words")
    if library:
        assert a.exists('[data-testid="bw-more-detail"]'), "no 'More detail' button under the specialist answer"
        fits = a.js("var b=document.querySelector('[data-testid=\"bw-more-detail\"]');"
                    "return b ? b.scrollWidth <= b.clientWidth + 1 : true")
        assert fits, "the 'More detail' label does not fit its button (it spills under the icons)"
    searches = trail.count("\n") + 1 if trail else 0
    log(f"web trail lines: {searches}")
    check_library_source(answer, tail, question, library)
    return trail


def check_library_source(answer: str, tail: str, question: str, library: bool):
    want = os.environ.get("BW_E2E_EXPECT")  # e.g. "Survival audio": a library title the answer should name
    if want and library:
        src = re.search(r"(Sources|Источники)\s*:[^\n]*", answer)
        if re.search(want, tail, re.I):
            log("answer names the library source:", want)
        elif re.search(r"[А-Яа-яЁё]", question) and src:
            # a Russian answer may translate the (English) book titles; its sources line is what counts
            log("Russian answer lists its library sources:", src.group(0)[:300])
        elif src and not re.search(r"https?://|www\.|\b[a-z0-9-]+\.(?:com|org|net|ru|gov|edu|io)\b", src.group(0), re.I):
            # the library has more than the books named in BW_E2E_EXPECT: a sources line with no web address is the
            # library's ("Practising off-grid cooking: camping, wood stoves and campfires", 6462068 offline phase)
            log("answer lists its library sources:", src.group(0)[:300])
        else:
            raise AssertionError(f"the answer does not name the library source ({want!r})")


VOICE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "voice")


# The e2e exe is built with WebView2 flags that make this file the microphone (bastywin-windows-test.yml):
# WebView2 ignores WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS and the registry override when the app sets its own.
FAKE_MIC_WAV = r"C:\bw-e2e\mic.wav"


def voice_wav(plan: str) -> str | None:
    """The WAV of the plan's voice=<specialist>:<wav>:<regex> phase, if any."""
    for ph in plan.split(";"):
        name, _, arg = ph.strip().partition("=")
        if name == "voice":
            return os.path.join(VOICE_DIR, arg.split(":")[1])
    return None


def box_text(a: App) -> str:
    return a.js("var b=document.querySelector('[data-testid=\"chat-input\"]');"
                "return b ? (b.value !== undefined ? b.value : b.innerText) : ''") or ""


def mic_state(a: App) -> str:
    try:
        return a.js("var m=document.querySelector('[data-testid=\"bw-mic\"]');return m ? m.dataset.state : ''") or ""
    except RuntimeError:
        return ""


def mic_diagnosis(a: App) -> str:
    """Why the microphone failed: the app's own error, the audio devices the window sees, and a bare
    getUserMedia({audio: true}) from the page."""
    try:
        err = a.js("var m=document.querySelector('[data-testid=\"bw-mic\"]');return m ? (m.dataset.error||'') : ''")
        a.js("window.__bwProbe='pending';"
             "var md=navigator.mediaDevices;"
             "if(!md){window.__bwProbe='no navigator.mediaDevices (secure context: '+window.isSecureContext+')';}"
             "else{md.enumerateDevices().then(function(d){"
             "  var dev=d.map(function(x){return x.kind+':'+(x.label||'?')}).join(', ');"
             "  return md.getUserMedia({audio:true}).then(function(s){"
             "    var t=s.getAudioTracks()[0];window.__bwProbe='getUserMedia ok: '+(t&&t.label)+' | devices: '+dev;"
             "    s.getTracks().forEach(function(x){x.stop()});"
             "  },function(e){window.__bwProbe='getUserMedia '+e.name+': '+e.message+' | devices: '+dev;});"
             "},function(e){window.__bwProbe='enumerateDevices '+e.name+': '+e.message;});}")
        probe = "pending"
        for _ in range(20):
            probe = a.js("return window.__bwProbe") or ""
            if probe != "pending":
                break
            time.sleep(1)
        flags = f"; WebView2: {webview_cmdlines()}" if WINDOWS else ""
        return f"app error: {err!r}; probe: {probe}; origin {a.js('return location.origin')}{flags}"
    except RuntimeError as e:
        return f"diagnosis failed: {e}"


def phase_voice(a: App, sid: str, wav: str, want: str):
    """Voice typing end to end: first press offers the speech model, it downloads from our server, the
    (fake) microphone plays the WAV, the local engine turns it into text in the chat box, then it is asked."""
    import wave
    with wave.open(os.path.join(VOICE_DIR, wav)) as w:
        seconds = w.getnframes() / w.getframerate()
    open_specialist(a, sid)
    a.click('[data-testid="bw-new-chat"]')
    a.find('[data-testid="chat-input"]', 60)
    a.click('[data-testid="bw-mic"]', 30)
    time.sleep(3)
    if a.exists('[data-testid="bw-voice-offer"]'):
        a.shot("50-voice-offer")
        a.click('[data-testid="bw-voice-offer-download"]')
        log("voice typing offered; downloading the speech model from our server")
    t0, end = time.time(), time.time() + 1500
    while time.time() < end and mic_state(a) != "recording":
        if mic_state(a) == "error":
            a.shot("zz-voice-error")
            raise AssertionError("voice typing failed before recording: " + mic_diagnosis(a))
        time.sleep(3)
    assert mic_state(a) == "recording", f"never started recording (state {mic_state(a)!r})"
    log(f"recording (after {time.time() - t0:.0f} s); the fake microphone plays {wav} ({seconds:.1f} s)")
    time.sleep(seconds + 2.5)
    a.click('[data-testid="bw-mic"]')
    t1, end = time.time(), time.time() + 900
    while time.time() < end:
        st = mic_state(a)
        if st == "error":
            a.shot("zz-voice-error")
            raise AssertionError("transcription failed: " + mic_diagnosis(a))
        if st == "idle" and box_text(a).strip():
            break
        time.sleep(2)
    text = box_text(a).strip()
    log(f"dictated in {time.time() - t1:.1f} s: {text!r}")
    a.shot("51-voice-text")
    assert re.search(want, text, re.I), f"the dictated text does not match {want!r}"
    send_and_check(a, text)


# ------------------------------------------------------------------ communications (a local test mail server)
GREENMAIL_JAR = "https://repo1.maven.org/maven2/com/icegreen/greenmail-standalone/2.1.3/greenmail-standalone-2.1.3.jar"
MAIL_ME, MAIL_PW = "anna@example.com", "anna-test-pw"
MAIL_PEER, MAIL_PEER_PW = "boris@example.org", "boris-test-pw"


def _openssl() -> str:
    for c in (shutil.which("openssl"), r"C:\Program Files\Git\usr\bin\openssl.exe", "/usr/bin/openssl"):
        if c and os.path.exists(c):
            return c
    raise RuntimeError("openssl not found")


def _java() -> str:
    for k in ("JAVA_HOME_21_X64", "JAVA_HOME_17_X64", "JAVA_HOME_11_X64", "JAVA_HOME"):
        home = os.environ.get(k)
        exe = os.path.join(home, "bin", "java.exe" if WINDOWS else "java") if home else ""
        if exe and os.path.exists(exe):
            return exe
    return shutil.which("java") or "java"


def _wait_port(port: int, timeout=90):
    import socket
    end = time.time() + timeout
    while time.time() < end:
        try:
            socket.create_connection(("127.0.0.1", port), timeout=2).close()
            return
        except OSError:
            time.sleep(1)
    raise TimeoutError(f"nothing listens on port {port}")


def _tls_front(pairs: list[tuple[int, int]], cert: str, key: str):
    """Real TLS in front of the test server's plain ports, with a certificate the system trusts for
    'localhost', so the app connects exactly as it would to Gmail (no test switches in the app)."""
    import asyncio
    import ssl
    import threading
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(cert, key)

    async def pipe(r, w):
        try:
            while data := await r.read(65536):
                w.write(data)
                await w.drain()
        except Exception:
            pass
        finally:
            try:
                w.close()
            except Exception:
                pass

    async def main():
        for listen, target in pairs:
            async def handle(r, w, target=target):
                ur, uw = await asyncio.open_connection("127.0.0.1", target)
                await asyncio.gather(pipe(r, uw), pipe(ur, w))
            await asyncio.start_server(handle, "127.0.0.1", listen, ssl=ctx)
        await asyncio.Event().wait()

    threading.Thread(target=lambda: asyncio.run(main()), daemon=True).start()
    for listen, _ in pairs:
        _wait_port(listen)


def start_test_mail_server() -> str:
    """GreenMail (plain IMAP 3143 / SMTP 3025) behind TLS on 993 / 465, a CA trusted by the system, and one
    message from Boris waiting in Anna's inbox. Returns the subject of that message."""
    d = os.path.join(OUT, "mailtest")
    os.makedirs(d, exist_ok=True)
    ossl = _openssl()
    run = lambda *a: subprocess.run(list(a), check=True, capture_output=True, cwd=d)  # noqa: E731
    run(ossl, "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=Bastywin e2e test CA",
        "-keyout", "ca.key", "-out", "ca.pem")
    run(ossl, "req", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=localhost", "-keyout", "srv.key", "-out", "srv.csr")
    with open(os.path.join(d, "san.ext"), "w") as f:
        f.write("subjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\n")
    run(ossl, "x509", "-req", "-in", "srv.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-days", "2",
        "-extfile", "san.ext", "-out", "srv.pem")
    if WINDOWS:
        subprocess.run(["certutil", "-addstore", "-f", "Root", os.path.join(d, "ca.pem")], check=True, capture_output=True)
    jar = os.path.join(d, "greenmail.jar")
    if not os.path.exists(jar):
        urllib.request.urlretrieve(GREENMAIL_JAR, jar)
    users = f"{MAIL_ME.split('@')[0]}:{MAIL_PW}@{MAIL_ME.split('@')[1]},{MAIL_PEER.split('@')[0]}:{MAIL_PEER_PW}@{MAIL_PEER.split('@')[1]}"
    subprocess.Popen([_java(), "-Dgreenmail.setup.test.smtp", "-Dgreenmail.setup.test.imap", "-Dgreenmail.hostname=127.0.0.1",
                      f"-Dgreenmail.users={users}", "-Dgreenmail.users.login=email", "-jar", jar],
                     stdout=open(os.path.join(d, "greenmail.log"), "a"), stderr=subprocess.STDOUT)
    _wait_port(3143)
    _wait_port(3025)
    _tls_front([(993, 3143), (465, 3025)], os.path.join(d, "srv.pem"), os.path.join(d, "srv.key"))
    import smtplib
    from email.message import EmailMessage
    subject = "Встреча в пятницу"
    m = EmailMessage()
    m["From"], m["To"], m["Subject"] = f"Борис <{MAIL_PEER}>", MAIL_ME, subject
    m["Message-ID"] = "<e2e-friday@example.org>"
    m.set_content("Здравствуйте, Анна!\nУдобно ли вам встретиться в пятницу в 15:00, чтобы обсудить договор?\nБорис")
    with smtplib.SMTP("127.0.0.1", 3025) as s:
        s.send_message(m)
    log("test mail server up (TLS 993/465, CA trusted); a message from Boris is waiting")
    return subject


def mailbox(user: str, pw: str, folder: str) -> list[email.message.Message]:
    c = imaplib.IMAP4("127.0.0.1", 3143)
    c.login(user, pw)
    typ, _ = c.select(f'"{folder}"')
    out = []
    if typ == "OK":
        _, ids = c.search(None, "ALL")
        for i in ids[0].split():
            _, data = c.fetch(i, "(BODY.PEEK[])")
            out.append(email.message_from_bytes(data[0][1]))
    c.logout()
    return out


def phase_comms(a: App, sid: str):
    """Communications end to end against a local mail server: connect a mailbox (own servers), open the
    message, draft the reply with a specialist on the local model, save it to Drafts, send it (with the
    confirmation), and check on the server that the draft, the sent copy and the reply all arrived."""
    subject = start_test_mail_server()
    # folders a real mailbox has (GreenMail starts with INBOX only)
    c = imaplib.IMAP4("127.0.0.1", 3143)
    c.login(MAIL_ME, MAIL_PW)
    c.create("Drafts")
    c.create("Sent")
    c.logout()

    a.click('[data-testid="bw-nav-comms"]')
    a.find('[data-testid="bw-comms"]', 30)
    a.shot("60-comms")
    a.click('[data-testid="bw-comms-add-email"]')
    a.type('[data-testid="bw-comms-address"]', MAIL_ME)
    a.find('[data-testid="bw-comms-provider-other"]', 10)  # a company domain: own servers
    a.type('[data-testid="bw-comms-name"]', "Анна Тестова")
    a.type('[data-testid="bw-comms-password"]', MAIL_PW)
    a.type('[data-testid="bw-comms-imap-host"]', "localhost")
    a.type('[data-testid="bw-comms-smtp-host"]', "localhost")
    a.shot("61-comms-form")
    a.click('[data-testid="bw-comms-connect"]')
    tile = f'[data-testid="bw-comms-account-{MAIL_ME}"]'
    end = time.time() + 90
    while time.time() < end and not a.exists(tile):
        if a.exists('[data-testid="bw-comms-add-error"]'):
            a.shot("zz-comms-connect")
            raise AssertionError("connecting the mailbox failed: " + a.text('[data-testid="bw-comms-add-error"]'))
        time.sleep(1)
    assert a.exists(tile), "the mailbox tile never appeared"
    log("mailbox connected; tile shows", a.text(tile).replace("\n", " | "))

    a.click(tile)
    a.find('[data-testid="bw-mailbox-list"] button', 60)
    a.wait_text(subject, 30, '[data-testid="bw-mailbox-list"]')
    a.click('[data-testid="bw-mailbox-list"] button')
    a.wait_text("пятницу в 15:00", 60, '[data-testid="bw-mail-text"]')
    a.shot("62-mail-open")

    if sid:
        a.js("var s=document.querySelector('[data-testid=\"bw-reply-specialist\"]');"
             "var set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set;"
             "set.call(s, arguments[0]); s.dispatchEvent(new Event('change',{bubbles:true}))", sid)
    a.type('[data-testid="bw-reply-instruction"]', "Согласиться, но предложить 16:00 вместо 15:00")
    t0 = time.time()
    a.click('[data-testid="bw-reply-write"]')
    draft, end = "", time.time() + 1200
    while time.time() < end:
        if a.exists('[data-testid="bw-reply-error"]'):
            a.shot("zz-comms-write")
            raise AssertionError("drafting failed: " + a.text('[data-testid="bw-reply-error"]'))
        writing = a.js("var b=document.querySelector('[data-testid=\"bw-reply-write\"]'); return b ? b.disabled : true")
        draft = a.js("var t=document.querySelector('[data-testid=\"bw-reply-draft\"]'); return t ? t.value : ''") or ""
        if not writing and len(draft.strip()) > 20:
            break
        time.sleep(3)
    log(f"draft written on the local model in {time.time() - t0:.0f} s ({len(draft.split())} words): {draft[:300]!r}")
    assert re.search(r"[а-яё]", draft, re.I), "the reply to a Russian e-mail is not in Russian"
    assert re.search(r"16", draft), "the draft ignores the instruction (16:00)"
    assert not re.search(r"\[(ваше|your)", draft, re.I), "the draft has a placeholder"
    a.shot("63-draft")

    a.click('[data-testid="bw-reply-save"]')
    a.wait_text("Черновик|Drafts", 60, '[data-testid="bw-reply-note"]')
    drafts = mailbox(MAIL_ME, MAIL_PW, "Drafts")
    assert drafts and drafts[-1]["In-Reply-To"] == "<e2e-friday@example.org>", "the draft is not in Drafts, threaded"
    log("draft saved in the mailbox's Drafts folder, threaded on Boris's message")

    a.click('[data-testid="bw-reply-send"]')
    a.click('[data-testid="bw-reply-send-confirm"]', 10)
    a.wait_text("Отправлено|Sent", 90, '[data-testid="bw-reply-note"]')
    got, end = [], time.time() + 60
    while time.time() < end and not got:
        got = [m for m in mailbox(MAIL_PEER, MAIL_PEER_PW, "INBOX") if "Re:" in str(email.header.make_header(email.header.decode_header(m["Subject"])))]
        time.sleep(2)
    assert got, "Boris never got the reply"
    body = got[-1].get_payload(decode=True).decode("utf-8", "replace")
    assert "> Удобно ли вам встретиться" in body, "the reply does not quote the original"
    sent = mailbox(MAIL_ME, MAIL_PW, "Sent")
    assert sent, "no copy in Sent"
    log("reply delivered to Boris (quoted, threaded) and filed in Anna's Sent")
    a.shot("64-sent")


def webview_cmdlines() -> str:
    """The flags the app's WebView2 browser process actually got (the main process: no --type=)."""
    ps = ("Get-CimInstance Win32_Process -Filter \"name='msedgewebview2.exe'\" | "
          "Where-Object { $_.CommandLine -notmatch '--type=' } | ForEach-Object { $_.CommandLine }")
    out = subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True).stdout
    return " || ".join(line.strip()[:700] for line in out.splitlines() if line.strip()) or "(none found)"


FW_RULE = "Bastywin e2e offline"


def webview_paths() -> list[str]:
    """The exe files that reach the internet for the app: the app itself (web search runs in Rust) and the
    WebView2 processes it started (the page's own requests, including the reachability check)."""
    ps = ("Get-Process msedgewebview2,Bastywin,Jan-Desktop -ErrorAction SilentlyContinue | "
          "ForEach-Object { $_.Path } | Sort-Object -Unique")
    out = subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True).stdout
    tor = ("Get-Process tor,lyrebird -ErrorAction SilentlyContinue | ForEach-Object { $_.Path } | Sort-Object -Unique")
    tor_out = subprocess.run(["powershell", "-NoProfile", "-Command", tor], capture_output=True, text=True).stdout
    return [line.strip() for line in (out + tor_out).splitlines() if line.strip()] + [APP]


def phase_net(a: App, state: str):
    """net=off blocks the app's internet with a Windows firewall rule (loopback, i.e. the local model, still
    works); net=on removes it. Either way, waits until the app itself reports the new state."""
    if not WINDOWS:
        raise RuntimeError("net=off|on is implemented for Windows only")
    subprocess.run(["netsh", "advfirewall", "firewall", "delete", "rule", f"name={FW_RULE}"],
                   capture_output=True)
    if state == "off":
        for path in sorted(set(webview_paths())):
            r = subprocess.run(["netsh", "advfirewall", "firewall", "add", "rule", f"name={FW_RULE}", "dir=out",
                                "action=block", f"program={path}", "enable=yes"], capture_output=True, text=True)
            log("blocked internet for", path, "ok" if r.returncode == 0 else r.stdout + r.stderr)
        # A new firewall rule leaves open connections alone, and private search keeps one open to the Tor
        # network: end Tor, as a dropped line would. The app starts it again, now blocked like the rest.
        subprocess.run(["powershell", "-NoProfile", "-Command",
                        "Stop-Process -Name tor,lyrebird -Force -ErrorAction SilentlyContinue"], capture_output=True)
    want = "false" if state == "off" else "true"
    end = time.time() + 240
    while time.time() < end:
        try:
            got = a.js("return document.documentElement.dataset.bwOnline || ''")
        except RuntimeError:
            got = None
        if got == want:
            log("the app reports online =", want)
            return
        time.sleep(5)
    raise AssertionError(f"the app never reported online={want} (last: {got!r})")


def phase_proposal(a: App, sid: str, url: str):
    open_specialist(a, sid)
    a.click('[data-testid="bw-tab-proposals"]')
    a.find('[data-testid="bw-proposals"]')
    a.type('[data-testid="bw-prop-url"]', url)
    a.click('[data-testid="bw-prop-submit"]')
    a.wait_text(r"waiting for check|being checked|open for votes|ждёт проверки|проверяется|открыто для голосования", 60)
    a.shot("50-proposal")
    # the worker on DGX-1 downloads the link and scans it with ClamAV; the list refreshes by itself meanwhile
    a.wait_text(r"open for votes|rejected by the check|открыто для голосования|отклонено проверкой", 300)
    a.shot("51-proposal-checked")
    own = a.js("""
      const b = [...document.querySelectorAll('[data-testid^="bw-vote-up-"]')][0];
      return b ? {disabled: b.disabled, title: b.title} : null;
    """)
    log("own proposal vote button:", own)
    if not own or not own["disabled"]:
        raise RuntimeError("own proposal should not be votable")


def phase_account(a: App):
    a.click('[data-testid="bw-nav-account"]')
    a.find('[data-testid="bw-account"]')
    a.click('[data-testid="bw-account-updates"]')
    time.sleep(2)
    a.shot("60-account-toggle")
    a.click('button.bg-destructive, button[data-variant="destructive"]')
    a.click('[data-testid="bw-account-delete-confirm"]')
    a.find('[data-testid="bastywin-signin"]', 30)
    a.shot("61-account-deleted")
    log("account deleted, back on sign-in")


def phase_lang(a: App, lang: str):
    a.click('[data-testid="bw-nav-account"]')
    a.find('[data-testid="bw-account"]')
    label = "Русский" if lang == "ru" else "English"
    a.js("""
      const want = arguments[0];
      const b = [...document.querySelectorAll('[data-testid="bw-account"] button')].find(x => x.textContent.trim() === want);
      if (b) b.click();
    """, label)
    time.sleep(2)
    a.shot(f"70-account-{lang}")
    a.click('[data-testid="bw-nav-specialists"]')
    time.sleep(1.5)
    a.shot(f"71-specialists-{lang}")
    a.click('[data-testid="bw-nav-models"]')
    a.find('[data-testid="bw-machine"]', 60)
    time.sleep(1.5)
    a.shot(f"72-models-{lang}")


def cap_threads():
    """BW_E2E_THREADS=n caps the engine's threads, so a test on a busy build machine does not thrash
    (and does not slow the machine's other work). Only touches an existing settings file."""
    n = os.environ.get("BW_E2E_THREADS")
    path = os.path.expanduser("~/.local/share/Bastywin/data/llamacpp/settings.json")
    if not n or not os.path.exists(path):
        return
    items = json.load(open(path))
    for it in items:
        if it.get("key") in ("threads", "threads_batch"):
            it["controllerProps"]["value"] = int(n)
    json.dump(items, open(path, "w"), indent=2)
    log("engine threads capped at", n)


def main():
    env_phases = [p.strip() for p in os.environ.get("BW_E2E_PHASES", "").split(";") if p.strip()]
    phases = sys.argv[1:] or env_phases or ["signin", "browse", "models"]
    cap_threads()
    os.makedirs(OUT, exist_ok=True)
    env = dict(os.environ)
    xvfb = drv = app = None
    if EMBEDDED:
        if os.environ.get("BW_E2E_ATTACH") != "1":
            env["TAURI_WEBDRIVER_PORT"] = WD.rsplit(":", 1)[1]
            wav = voice_wav(os.environ.get("BW_E2E_PLAN", "") + ";" + ";".join(phases))
            if wav and WINDOWS:
                os.makedirs(os.path.dirname(FAKE_MIC_WAV), exist_ok=True)
                shutil.copyfile(wav, FAKE_MIC_WAV)
                log("fake microphone (built into the e2e exe) will play", wav)
            flags = (subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP) if WINDOWS else 0
            app = subprocess.Popen([APP], env=env, creationflags=flags, stdout=subprocess.DEVNULL,
                                   stderr=subprocess.DEVNULL, start_new_session=not WINDOWS)
            log("started", APP, "pid", app.pid)
        end = time.time() + 180
        while True:  # the plugin's server comes up with the app
            try:
                if wd("GET", "/status", timeout=5):
                    break
            except Exception:
                pass
            if time.time() > end:
                raise SystemExit("the app's embedded WebDriver never answered on " + WD)
            time.sleep(2)
        log("embedded WebDriver ready")
        if WINDOWS and voice_wav(os.environ.get("BW_E2E_PLAN", "") + ";" + ";".join(phases)):
            log("WebView2 browser command lines:", webview_cmdlines())
    else:
        if WINDOWS:
            native = os.environ["BW_NATIVE_DRIVER"]  # msedgedriver.exe matching the WebView2 runtime
        else:
            env["DISPLAY"] = ":99"
            xvfb = subprocess.Popen(["Xvfb", ":99", "-screen", "0", "1440x900x24", "-nolisten", "tcp"])
            time.sleep(1.5)
            native = "/usr/bin/WebKitWebDriver"
        drv = subprocess.Popen(["tauri-driver", "--port", "4444", "--native-driver", native],
                               env=env, stdout=open(f"{OUT}/tauri-driver.log", "a"), stderr=subprocess.STDOUT)
        time.sleep(2)
    a = None
    ok = True
    try:
        a = App()
        time.sleep(6)
        for n, ph in enumerate(phases):
            name, _, arg = ph.partition("=")
            log("== phase", ph)
            if name == "signin":
                phase_signin(a)
            elif name == "browse":
                phase_browse(a)
            elif name == "models":
                phase_models(a, arg or None)
            elif name == "library":
                phase_library(a, arg)
            elif name in ("chat", "chatweb"):  # chatweb: a question for the web, no library source required
                sid, _, q = arg.partition(":")
                phase_chat(a, sid, q, library=(name == "chat"))
            elif name == "websearch":  # websearch=<specialist>: private search (Tor) gets ready by itself
                phase_websearch(a, arg)
            elif name == "proposal":
                sid, _, url = arg.partition(":")
                phase_proposal(a, sid, url)
            elif name == "lang":
                phase_lang(a, arg or "ru")
            elif name == "account":
                phase_account(a)
            elif name == "signout":
                phase_signout(a)
            elif name == "bastyon":
                phase_bastyon(a)
            elif name == "bastyon-start":
                bastyon_start(a)
            elif name == "bastyon-wait":
                bastyon_wait(a)
            elif name == "voice":  # voice=<specialist>:<wav in e2e/voice>:<regex the text must match>
                sid, wav, want = arg.split(":", 2)
                phase_voice(a, sid, wav, want)
            elif name == "net":
                phase_net(a, arg or "off")
            elif name == "offlineset":  # offlineset[=<json>]: the offline test set, answers to OUT/offline-answers.json
                phase_offlineset(a, arg)
            elif name == "offline":  # offline=<specialist>: library questions in Russian and English, web search off
                phase_offline(a, arg)
            elif name == "task":  # task=<specialist>[:<minutes>]: Long search from "Create a task"; BW_E2E_TASK_MSG
                phase_task(a, arg)
            elif name == "sales":  # sales[=<model id>]: BW_E2E_SALES_MSG, BW_E2E_SALES_HOURS
                phase_sales(a, arg)
            elif name == "comms":  # comms[=<specialist id>]: needs a local model (models phase first)
                phase_comms(a, arg)
            elif name == "shot":
                a.go(arg or "/")
                a.shot(f"shot{n:02d}-" + re.sub(r"\W+", "_", arg or "home"))
        log("PASS", " ".join(phases))
    except Exception as e:
        ok = False
        log("FAIL:", type(e).__name__, e)
        if a:
            try:
                a.shot("zz-failure")
            except Exception:
                pass
    finally:
        if WINDOWS and any(p.startswith("net=") for p in phases):
            subprocess.run(["netsh", "advfirewall", "firewall", "delete", "rule", f"name={FW_RULE}"],
                           capture_output=True)
        if a:
            a.quit()
        if drv:
            drv.terminate()
        if xvfb:
            xvfb.terminate()
        if app and os.environ.get("BW_E2E_KEEP_APP") != "1":
            app.kill()
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
