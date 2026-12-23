"""The web service: the todo list and the reports as pages, and what is
changed from them"""

import contextlib
import copy
import http.server
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import parse_qs, quote, urlparse

from .common import (
    REPORT_TICKET, Store, TICKET_RE, backport_branches,
    backport_lists, component_of, components, entry_regex, ignored_dict,
    ignored_store, notes_lists, read_actions, save_config, tilde, utc_epoch,
    warn, write_actions, action_path, MAX_CREATED_DAYS, ACTION_OUTPUTS,
    BOTS_RE, NOT_PEOPLE_RE)
from .page import section_text, text_to_html, ticket_text
from .report import Report
from .tools import GerritCommentsClient, HAVE_TOOLS


def page_report(o):
    """A Report gathered, to make pages from"""
    o = copy.copy(o)
    o.color, o.cols = True, 0
    rep = Report(o)
    rep.gather()
    return rep


def same_host(host, port):
    """Whether HOST (a Host header, "name:port") is this server: localhost
    or 127.0.0.1 (or ::1) on its PORT"""
    if not host:
        return False
    name, _, p = host.rpartition(":") if not host.endswith("]") \
        else (host, "", "")
    if not name:
        name, p = host, ""
    return (name.lower() in ("localhost", "127.0.0.1", "[::1]")
            and (not port or p == str(port)))


def comment_url(rep, num, cid):
    """The page of the comment CID of the change NUM on Gerrit"""
    url = rep.change_url.get(str(num), "")
    return f"{url.rstrip('/')}/comment/{cid}/" if url else ""


def bot_author(a):
    """Whether the author A (of a comment, as Gerrit gives it) is a bot: by
    its name, or a service account"""
    name = (a or {}).get("name", "")
    return bool(BOTS_RE.search(name) or NOT_PEOPLE_RE.search(name)
                or "SERVICE_USER" in ((a or {}).get("tags") or []))


def change_unresolved(rep, num):
    """The unresolved threads of a change: their place, whether a defect,
    their first comment (to find the message that published it) and their
    comments"""
    comments = rep.gerrit().get_comments(int(num)) or {}
    by_id, files = {}, {}
    for f, cs in comments.items():
        for c in cs:
            by_id[c["id"]] = c
            files[c["id"]] = "" if f == "/PATCHSET_LEVEL" else f
    threads = {}
    for c in by_id.values():
        root = c
        while root.get("in_reply_to") in by_id:
            root = by_id[root["in_reply_to"]]
        threads.setdefault(root["id"], []).append(c)
    out = []
    for rid, cs in threads.items():
        cs.sort(key=lambda c: c.get("updated", ""))
        if not cs[-1].get("unresolved"):
            continue
        root = by_id[rid]
        first = ((root.get("message") or "").split() or [""])[0]
        last = cs[-1]
        out.append({"file": files[rid], "line": root.get("line"),
                    "patch_set": root.get("patch_set"),
                    "defect": "defect" in first.lower(),
                    "root": {"id": rid,
                             "author": (root.get("author") or {})
                             .get("name", "?"),
                             "date": rep.fmt(utc_epoch(root["updated"])),
                             "url": comment_url(rep, num, rid)},
                    # (where a reply goes: after its last comment)
                    "reply": {"id": last["id"],
                              "path": files[last["id"]] or "/PATCHSET_LEVEL",
                              "line": last.get("line"),
                              "ps": last.get("patch_set")},
                    "comments": [{"id": c["id"],
                                  "url": comment_url(rep, num, c["id"]),
                                  "author": (c.get("author") or {})
                                  .get("name", "?"),
                                  "date": rep.fmt(utc_epoch(c["updated"])),
                                  "bot": bot_author(c.get("author")),
                                  "message": c.get("message", "")}
                                 for c in cs]})
    out.sort(key=lambda t: (not t["defect"], t["file"], t["line"] or 0))
    return {"threads": out}


def change_commit(rep, num):
    """The commit of the current patch set of a change: its message and its
    files ({path: [lines inserted, deleted, status]}), from Gerrit"""
    num = int(num)
    ch = rep.gerrit().rest.get(
        f"/changes/{num}?o=CURRENT_REVISION&o=CURRENT_COMMIT"
        "&o=CURRENT_FILES") or {}
    rev = (ch.get("revisions") or {}).get(ch.get("current_revision"), {})
    return {"num": num, "subject": ch.get("subject", ""),
            "branch": ch.get("branch", ""),
            "patch_set": rev.get("_number"),
            "message": (rev.get("commit") or {}).get("message", ""),
            "files": {f: [v.get("lines_inserted", 0),
                          v.get("lines_deleted", 0), v.get("status", "M")]
                      for f, v in sorted((rev.get("files") or {}).items())
                      if f != "/COMMIT_MSG"}}


def change_comments(rep, num, date, author):
    """The message of a change by AUTHOR (me when none) shown at DATE (local,
    to the minute), with the inline comments published with it (each with
    whether its thread is resolved now)"""
    num = str(int(num))
    gerrit = rep.gerrit()
    msgs = [m for m in gerrit.get_messages(int(num)) or []
            if rep.fmt(utc_epoch(m.get("date", ""))) == date]
    # Without an author on the line (a report of my activity), mine
    for name in (author, rep.me):
        msg = next((m for m in msgs
                    if (m.get("author") or {}).get("name") == name), None)
        if msg:
            author = name
            break
    else:
        return {"found": False}
    ts = utc_epoch(msg["date"])
    comments = gerrit.get_comments(int(num)) or {}
    by_id = {c["id"]: c for cs in comments.values() for c in cs}

    def root(c):
        """The first comment of the thread of C"""
        seen = set()
        while c.get("in_reply_to") in by_id and c["id"] not in seen:
            seen.add(c["id"])
            c = by_id[c["in_reply_to"]]
        return c["id"]
    # (each thread resolved or not: by its last comment)
    last = {}
    for c in by_id.values():
        r = root(c)
        if r not in last or c.get("updated", "") > last[r].get("updated",
                                                               ""):
            last[r] = c
    out = []
    for f, cs in comments.items():
        for c in cs:
            if ((c.get("author") or {}).get("name") != author
                    or abs(utc_epoch(c.get("updated", "")) - ts) > 2):
                continue
            parent = by_id.get(c.get("in_reply_to"))
            reply_to = ""
            if parent:
                reply_to = ((parent.get("author") or {}).get("name", "?")
                            + ": " + parent.get("message", "").split("\n")[0])
            out.append({"file": "" if f == "/PATCHSET_LEVEL" else f,
                        "line": c.get("line"),
                        "patch_set": c.get("patch_set"),
                        "id": c["id"], "root": root(c),
                        "url": comment_url(rep, num, c["id"]),
                        "reply": {"id": c["id"], "path": f,
                                  "line": c.get("line"),
                                  "ps": c.get("patch_set")},
                        "unresolved": bool(c.get("unresolved")),
                        "thread_resolved": not last[root(c)].get(
                            "unresolved"),
                        "message": c.get("message", ""),
                        "reply_to": reply_to[:200]})
    out.sort(key=lambda c: (c["file"], c["line"] or 0))
    return {"found": True, "message": msg.get("message", ""),
            "comments": out}


# The runs of the actions whose output goes to the page: {run: {"text",
# "start" (the length dropped from the start of the text), "code" (None
# while it runs)}}, the last ones only
RUNS = {}
RUNS_LOCK = threading.Lock()
RUNS_KEPT = 20
RUN_TEXT = 100000


def run_output(rid, since):
    """What the run RID has written from the offset SINCE: {"text", "next"
    (the offset after it), "code"} (None: no such run)"""
    with RUNS_LOCK:
        run = RUNS.get(rid)
        if run is None:
            return None
        text = run["text"][max(0, since - run["start"]):]
        return {"text": text, "next": run["start"] + len(run["text"]),
                "code": run["code"]}


def follow_action(script, env, output, tag):
    """The script run as run_action does, its output followed: to the
    terminal of the server (OUTPUT "terminal", each line after the time
    and TAG) or kept for the page ("page": its run in the answer)"""
    try:
        p = subprocess.Popen([script], env=env, stdin=subprocess.DEVNULL,
                             stdout=subprocess.PIPE,
                             stderr=subprocess.STDOUT,
                             start_new_session=True)
    except OSError as e:
        return {"ok": False, "error": str(e), "output": ""}
    run = {"text": "", "start": 0, "code": None}
    with RUNS_LOCK:
        rid = str(max(map(int, RUNS), default=0) + 1)
        if output == "page":
            RUNS[rid] = run
            for k in sorted(RUNS, key=int)[:-RUNS_KEPT]:
                del RUNS[k]

    def say(line):
        print(f"{time.strftime('%H:%M:%S')} [{tag}] {line}",
              file=sys.stderr, flush=True)

    def read():
        # (until the end of its output: that of what it started too)
        for line in iter(p.stdout.readline, b""):
            s = line.decode(errors="replace")
            with RUNS_LOCK:
                run["text"] += s
                cut = len(run["text"]) - RUN_TEXT
                if cut > 0:
                    run["text"] = run["text"][cut:]
                    run["start"] += cut
            if output == "terminal":
                say(s.rstrip("\n"))
        p.stdout.close()

    def wait():
        code = p.wait()
        with RUNS_LOCK:
            run["code"] = code
        if output == "terminal":
            say(f"exit {code}" if code else "done")
    reader = threading.Thread(target=read, daemon=True)
    reader.start()
    threading.Thread(target=wait, daemon=True).start()
    try:
        code = p.wait(timeout=2)
    except subprocess.TimeoutExpired:
        code = 0
    if code:
        reader.join(1)
        with RUNS_LOCK:
            text = run["text"][-2000:]
        return {"ok": False, "error": f"exit {code}", "output": text}
    return {"ok": True, "run": rid} if output == "page" else {"ok": True}


def run_action(script, env, output="none", tag=""):
    """The script of a ticket's button run for a ticket, detached, with its
    details ENV (TICKET_NUM...): {"ok", "error", "output"} (its error and
    output when it fails within 2 s), its output elsewhere as OUTPUT says
    (follow_action; TAG: the action and what for). Not in the tmux session
    of the server: its variables left out (else tmux commands act on that
    session)"""
    base = {k: v for k, v in os.environ.items()
            if k not in ("TMUX", "TMUX_PANE")}
    if output in ("terminal", "page"):
        return follow_action(script, {**base, **env}, output, tag)
    out = tempfile.TemporaryFile()
    try:
        p = subprocess.Popen([script], env={**base, **env},
                             stdin=subprocess.DEVNULL, stdout=out,
                             stderr=subprocess.STDOUT,
                             start_new_session=True)
    except OSError as e:
        return {"ok": False, "error": str(e), "output": ""}
    try:
        code = p.wait(timeout=2)
    except subprocess.TimeoutExpired:
        code = 0
    out.seek(0)
    text = out.read().decode(errors="replace")[-2000:]
    out.close()
    if code:
        return {"ok": False, "error": f"exit {code}", "output": text}
    return {"ok": True}


def report_text(rep, ignored, ignored_tickets, handled=None):
    """The report, as the colored text the page is made from, with the
    IGNORED red events, IGNORED_TICKETS and the HANDLED marks"""
    if handled is not None:
        rep.handled = dict(handled)
    rep.ignored = set(ignored)
    rep.ignored_tickets = ignored_dict(ignored_tickets)
    rep.woken = []
    rep.woken_by = {}
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        rep.report()
    return buf.getvalue()


def serve(o):
    """Serve the report on localhost until interrupted, and the part of it
    about each ticket at /?ticket=<ticket>, taken from it as it is"""
    lock = threading.Lock()
    # (the gatherings, one at a time, out of LOCK so that the page made of
    # the report before can be served and acted on meanwhile; each counted)
    glock = threading.Lock()
    gens = {}
    # The number of events of the tickets asked on the page (0: all), until
    # the server stops
    event_limits = {}
    cache = {}
    title = "lustredev-cockpit" + (f" {o.ticket}" if o.ticket else "")
    notes = Store("notes.json", {})
    notes.data = notes_lists(notes.data)
    ignored = ignored_store()
    ignored_tickets = Store("ignored-tickets.json", {})
    ignored_tickets.data = ignored_dict(ignored_tickets.data)
    collapsed = Store("collapsed.json", {})
    tracked = Store("tracked.json", {})
    # (what is tracked comes from my sections now: the components, title
    # words, tickets and changes tracked before them, dropped)
    old = [k for k, v in tracked.data.items()
           if k.startswith(("component:", "jiraword:"))
           or (v == "yes" and not k.startswith("bpcomponent:"))]
    if old:
        for k in old:
            del tracked.data[k]
        tracked.save()
    handled = Store("handled.json", {})
    backports = Store("backports.json", {})
    backports.data = backport_lists(backports.data)

    # The report being gathered: its kind and start, and how long each kind
    # took last (kept for the next start)
    timings = Store("timings.json", {})
    progress = {"kind": None, "start": 0.0}

    def gather(kind, opts):
        """A report gathered with OPTS, timed as KIND"""
        print(f"{time.strftime('%H:%M:%S')} generating the {kind}...",
              file=sys.stderr, flush=True)
        progress.update(kind=kind, timing=None, start=time.monotonic())
        try:
            rep = page_report(opts)
        finally:
            took = time.monotonic() - progress["start"]
            progress["kind"] = None
        with timings.lock:
            timings.data[kind] = round(took, 1)
            timings.save()
        print(f"{time.strftime('%H:%M:%S')} {kind} generated in {took:.1f} s",
              file=sys.stderr, flush=True)
        return rep

    def get(refresh=False, rerender=False):
        """The text and page of the report: gathered again on REFRESH, made
        again from what was gathered on RERENDER (the ignored events
        changed)"""
        if refresh or "rep" not in cache:
            gen = gens.get("rep", 0)
            with glock:
                # (one gathered while this one waited: that one)
                rep = (gather("todo list", o) if gens.get("rep", 0) == gen
                       else None)
                if rep:
                    with lock:
                        first = "rep" not in cache
                        cache["rep"] = rep
                        gens["rep"] = gen + 1
                        rerender = True
                        migrate_unresolved(rep)
                    # (the components of the backports counted in the
                    # background once the branch points are known, as it
                    # is long)
                    if first and HAVE_TOOLS and o.use_gerrit:
                        threading.Thread(target=backport_components,
                                         daemon=True).start()
        with lock:
            # (also the page of a report another request gathered)
            if rerender or cache.get("page_gen") != gens.get("rep"):
                with ignored.lock:
                    keys = list(ignored.data)
                with ignored_tickets.lock:
                    tickets = dict(ignored_tickets.data)
                with notes.lock:
                    cache["rep"].notes = copy.deepcopy(notes.data)
                cache["rep"].event_limits = dict(event_limits)
                with handled.lock:
                    marks = dict(handled.data)
                cache["text"] = report_text(cache["rep"], keys, tickets,
                                            marks)
                # The snoozed tickets woken up are no longer ignored
                if cache["rep"].woken:
                    with ignored_tickets.lock:
                        for k in cache["rep"].woken:
                            ignored_tickets.data.pop(k, None)
                        ignored_tickets.save()
                    # (and what woke each, said on it until I act on it)
                    ws = cache["rep"].woken_store
                    with ws.lock:
                        ws.data.update(cache["rep"].woken_by)
                        ws.save()
                cache["page"] = text_to_html(cache["text"], title,
                                             o.ticket,
                                             rep=cache["rep"]).encode()
                cache["page_gen"] = gens.get("rep")
            return cache["text"], cache["page"]

    def get_report(days, refresh=False):
        """The page of the report of the last DAYS days (what was done),
        gathered again on REFRESH"""
        key = f"report{days}"
        if refresh or key not in cache:
            gen = gens.get(key, 0)
            with glock:
                if gens.get(key, 0) == gen:
                    ro = copy.copy(o)
                    ro.todos, ro.days, ro.max_events = False, days, 0
                    rep = gather(f"{days}-day report", ro)
                    with notes.lock:
                        rep.notes = copy.deepcopy(notes.data)
                    text = report_text(rep, [], {})
                    page = text_to_html(
                        text, f"lustredev-cockpit report, {days} days",
                        report=days, rep=rep).encode()
                    with lock:
                        cache["report_rep"] = cache[f"rep{days}"] = rep
                        cache[key] = page
                        gens[key] = gen + 1
        with lock:
            return cache[key]

    def any_rep():
        """A report gathered, for its Gerrit client"""
        return cache.get("rep") or cache["report_rep"]

    comp_lock = threading.Lock()

    def open_components():
        """The components with the number of the open changes of others
        tracking one would add (from Gerrit, kept an hour), the most first,
        then the others of the commits with none: [(name, count)]"""
        with comp_lock:
            got = cache.get("open_components")
            if got and time.time() - got[0] < 3600:
                return got[1]
            counts = {}
            try:
                for ch in GerritCommentsClient().search_all(
                        "is:open",
                        max_results=20000):
                    comp = component_of(ch.get("subject", ""))
                    if comp:
                        counts[comp] = counts.get(comp, 0) + 1
            except Exception as e:
                warn(f"Gerrit search of the open changes failed: {e}")
            out = sorted(counts.items(), key=lambda x: (-x[1], x[0]))
            local = (components(o.repo, backport_branches(o)) if o.repo
                     else [])
            out += [(n, 0) for n, _ in local if n not in counts]
            cache["open_components"] = (time.time(), out)
            return out

    bp_lock = threading.Lock()

    def backport_components():
        """The components with the number of their changes merged on master
        since the oldest backport branch left it, by Gerrit (kept an hour),
        the most first (before that point is known, those of the open
        changes, uncounted): [(name, count)]"""
        with bp_lock:
            got = cache.get("backport_components")
            if got and time.time() - got[0] < 3600:
                return got[1]
            rep = cache.get("rep") or cache.get("report_rep")
            points = [rep.branch_points.data.get(f"point {b}")
                      for b in backport_branches(o)] if rep else []
            points = [p[0] for p in points if p]
            if not points:
                return [(n, 0) for n, _ in open_components()]
            counts = {}
            try:
                for ch in rep.merged_on_master("", min(points),
                                               max_results=20000,
                                               options=[]):
                    comp = component_of(ch.get("subject", ""))
                    if comp:
                        counts[comp] = counts.get(comp, 0) + 1
            except Exception as e:
                warn(f"Gerrit search of the merged changes failed: {e}")
                return [(n, 0) for n, _ in open_components()]
            out = sorted(counts.items(), key=lambda x: (-x[1], x[0]))
            cache["backport_components"] = (time.time(), out)
            return out

    # (counted in the background from the start, as it is long)
    if HAVE_TOOLS and o.use_gerrit:
        threading.Thread(target=open_components, daemon=True).start()

    def unresolved_ignored():
        """The unresolved comments of the changes whose messages are all
        ignored, as the keys of their Status lines (the button shown as
        ignored)"""
        rep = cache.get("rep")
        if not rep:
            return []
        on = set(ignored.data)
        out = []
        for key, t in rep.tickets.items():
            for n in t.changes:
                st = rep.change_state.get(n)
                if not st or not st[1]:
                    continue
                ks = rep.unresolved_event_keys(key, n)
                if ks and all(k in on for k in ks):
                    out.append(f"{key}|{n} {st[1]} unresolved")
        return out

    def migrate_unresolved(rep):
        """The unresolved comments ignored by their count before: their
        messages ignored instead"""
        with ignored.lock:
            keys = set(ignored.data)
            old = [k for k in keys
                   if re.match(r"^.+\|\d+ \d+ unresolved$", k)]
            if not old:
                return
            for k in old:
                m = re.match(r"^(.+)\|(\d+) \d+ unresolved$", k)
                keys.discard(k)
                keys.update(rep.unresolved_event_keys(m.group(1),
                                                      m.group(2)))
            ignored.data = sorted(keys)
            ignored.save()

    def settings():
        return {"days": o.days, "events": o.max_events, "branch": o.branch,
                "urgent_hashtag": o.urgent_hashtag,
                "jira": o.use_jira, "gerrit": o.use_gerrit,
                "port": cache.get("port", o.serve), "repo": tilde(o.repo),
                "reports": tilde(o.reports),
                "report_entry": o.report_entry_text,
                "actions": read_actions(),
                "tabs": o.subsections == "tabs",
                "sections_order": o.sections_order,
                "sections_hidden": o.sections_hidden}

    class Handler(http.server.BaseHTTPRequestHandler):
        def allowed(self, post=False):
            """Whether the request comes from the page itself, else refused
            (403): another site of the browser cannot act through it (its
            requests posting comments, running the actions), nor read it
            under a name of its own pointing here"""
            if not same_host(self.headers.get("Host"),
                             cache.get("port")):
                self.send_error(403, "Unknown host")
                return False
            if post:
                origin = self.headers.get("Origin")
                if origin is not None and not same_host(
                        urlparse(origin).netloc, cache.get("port")):
                    self.send_error(403, "Other origin")
                    return False
                ctype = (self.headers.get("Content-Type") or "").split(";")
                if ctype[0].strip().lower() != "application/json":
                    self.send_error(415, "JSON only")
                    return False
            return True

        def do_GET(self):
            if not self.allowed():
                return
            url = urlparse(self.path)
            if url.path == "/unresolved":
                q = parse_qs(url.query)
                try:
                    self.send_json(change_unresolved(
                        any_rep(), q["change"][0]))
                except (KeyError, ValueError):
                    self.send_error(400)
                except Exception as e:
                    warn(f"cannot get the comments: {e}")
                    self.send_error(502)
                return
            if url.path == "/progress":
                kind = progress["kind"]
                with timings.lock:
                    expected = (timings.data.get(progress.get("timing")
                                                 or kind) if kind else None)
                self.send_json({
                    "kind": kind,
                    "elapsed": (time.monotonic() - progress["start"]
                                if kind else 0),
                    "expected": expected})
                return
            if url.path == "/gerrit-people":
                # The people Gerrit finds for what is typed after "@" in a
                # comment (its mentions: @<email>), active accounts
                text = ((parse_qs(url.query).get("q") or [""])[0]).strip()
                if not text or "rep" not in cache:
                    self.send_json({"people": []})
                    return
                rest = cache["rep"].gerrit().rest
                rest = getattr(rest, "_rest", rest)
                try:
                    got = rest.get(f"/accounts/?suggest&q={quote(text)}"
                                   "&n=10") or []
                except Exception as e:
                    self.send_json({"people": [], "error": str(e)})
                    return
                self.send_json({"people": [
                    {"name": a.get("name", ""), "email": a["email"]}
                    for a in got if a.get("email")]})
                return
            if url.path == "/reviewer-suggest":
                # The people Gerrit suggests as reviewers of a change, for
                # what is typed (not kept: asked each time)
                q = parse_qs(url.query)
                change = (q.get("change") or [""])[0]
                text = (q.get("q") or [""])[0].strip()
                if not change.isdigit() or not text or "rep" not in cache:
                    self.send_json({"people": []})
                    return
                rest = cache["rep"].gerrit().rest
                rest = getattr(rest, "_rest", rest)
                try:
                    got = rest.get(f"/changes/{change}/suggest_reviewers"
                                   f"?q={quote(text)}&n=10") or []
                except Exception as e:
                    self.send_json({"people": [], "error": str(e)})
                    return
                people = []
                for s in got:
                    a = s.get("account") or {}
                    if a.get("_account_id"):
                        people.append({"id": a["_account_id"],
                                       "name": a.get("name", ""),
                                       "email": a.get("email", "")})
                self.send_json({"people": people})
                return
            if url.path == "/action-output":
                # What a run of an action has written, from an offset
                q = parse_qs(url.query)
                try:
                    r = run_output(q.get("run", [""])[0],
                                   int(q.get("from", ["0"])[0]))
                except ValueError:
                    r = None
                if r is None:
                    self.send_error(404)
                else:
                    self.send_json(r)
                return
            if url.path == "/components":
                # For my sections (by their open changes), or for the
                # backports (by their commits on master since the branch
                # left it, with those followed)
                bp = parse_qs(url.query).get("for") == ["backport"]
                comps = backport_components() if bp else open_components()
                with tracked.lock:
                    on = sorted(k[len("bpcomponent:"):] for k, v
                                in tracked.data.items() if v == "yes"
                                and k.startswith("bpcomponent:")) if bp else []
                self.send_json({"components": comps, "tracked": on})
                return
            if url.path == "/jira-comment":
                # A JIRA comment, whole, by its ticket and date, with the
                # dates of all the comments of its ticket (for browsing
                # them; no date: those alone)
                q = parse_qs(url.query)
                k = ((q.get("ticket") or [""])[0], (q.get("date") or [""])[0])
                reps = [r for r in list(cache.values())
                        if isinstance(r, Report)]
                rep = next((r for r in reps if k in r.jira_texts), None)
                dates = sorted({d for r in reps for t, d in r.jira_texts
                                if t == k[0]})
                c = rep.jira_texts[k] if rep else None
                url_ = rep.jira_url.get(k[0], "") if rep else ""
                if c and url_ and c["id"]:
                    url_ += (f"?focusedCommentId={c['id']}"
                             f"#comment-{c['id']}")
                self.send_json({"found": c is not None,
                                **(c or {}), "url": url_, "dates": dates})
                return
            if url.path in ("/jira-people", "/jira-roles"):
                q = parse_qs(url.query)
                k = (q.get("ticket") or [""])[0]
                if not TICKET_RE.match(k) or "rep" not in cache:
                    self.send_error(400)
                    return
                try:
                    if url.path == "/jira-people":
                        self.send_json({"ok": True, "people": cache[
                            "rep"].jira_people_for(k, (q.get("q")
                                                       or [""])[0])})
                    else:
                        self.send_json({"ok": True, "roles":
                                        cache["rep"].jira_roles(k)})
                except Exception as e:
                    self.send_json({"ok": False, "error": str(e)})
                return
            if url.path == "/jira-activity":
                k = (parse_qs(url.query).get("ticket") or [""])[0]
                if not TICKET_RE.match(k) or "rep" not in cache:
                    self.send_error(400)
                    return
                try:
                    self.send_json(cache["rep"].jira_activity(k))
                except Exception as e:
                    self.send_json({"found": False, "error": str(e)})
                return
            if url.path == "/jira-transitions":
                k = (parse_qs(url.query).get("ticket") or [""])[0]
                if not TICKET_RE.match(k) or "rep" not in cache:
                    self.send_error(400)
                    return
                try:
                    self.send_json({"ok": True, "transitions":
                                    cache["rep"].jira_transitions(k)})
                except Exception as e:
                    self.send_json({"ok": False, "error": str(e)})
                return
            if url.path == "/mentioned":
                # The tickets named in a ticket's description and comments
                k = (parse_qs(url.query).get("ticket") or [""])[0]
                if not TICKET_RE.match(k) or "rep" not in cache:
                    self.send_error(400)
                    return
                try:
                    self.send_json({"tickets":
                                    cache["rep"].mentioned_tickets(k)})
                except Exception as e:
                    self.send_json({"tickets": [], "error": str(e)})
                return
            if url.path == "/jira-description":
                k = (parse_qs(url.query).get("ticket") or [""])[0]
                if not TICKET_RE.match(k) or "rep" not in cache:
                    self.send_error(400)
                    return
                try:
                    self.send_json(cache["rep"].jira_description(k))
                except Exception as e:
                    self.send_json({"found": False, "error": str(e)})
                return
            if url.path == "/report-entry":
                q = parse_qs(url.query)
                k = ((q.get("ticket") or [""])[0], (q.get("date") or [""])[0])
                text = next((r.report_texts[k] for r in list(cache.values())
                             if isinstance(r, Report)
                             and k in r.report_texts), None)
                self.send_json({"found": text is not None,
                                "text": text or ""})
                return
            if url.path == "/commit":
                q = parse_qs(url.query)
                try:
                    self.send_json(change_commit(any_rep(),
                                                 q["change"][0]))
                except (KeyError, ValueError):
                    self.send_error(400)
                except Exception as e:
                    warn(f"cannot get the commit: {e}")
                    self.send_error(502)
                return
            if url.path == "/comments":
                q = parse_qs(url.query)
                try:
                    self.send_json(change_comments(
                        any_rep(), q["change"][0], q["date"][0],
                        (q.get("author") or [""])[0]))
                except (KeyError, ValueError):
                    self.send_error(400)
                except Exception as e:
                    warn(f"cannot get the comments: {e}")
                    self.send_error(502)
                return
            if url.path == "/state":
                with notes.lock, ignored.lock:
                    self.send_json({"notes": notes.data,
                                    "ignored": ignored.data
                                    + unresolved_ignored(),
                                    "ignored_tickets": ignored_tickets.data,
                                    "handled": handled.data,
                                    "collapsed": collapsed.data,
                                    "backports": backports.data,
                                    "guesses": cache["rep"].backport_guesses
                                    if "rep" in cache else {},
                                    "settings": settings(),
                                    "event_limits": event_limits,
                                    "me": sorted(cache["rep"].my_names)
                                    if "rep" in cache else []})
                return
            query = parse_qs(url.query)
            ticket = (query.get("ticket") or [None])[0]
            section = (query.get("section") or [None])[0]
            if url.path != "/" or (ticket and not TICKET_RE.match(ticket)):
                self.send_error(404)
                return
            try:
                report = (int(query["report"][0]) if query.get("report")
                          else None)
            except ValueError:
                self.send_error(400)
                return
            if report is not None and not 0 < report <= 3650:
                self.send_error(400)
                return
            if report is not None and query.get("refresh"):
                o.full = query["refresh"] == ["full"]
                get_report(report, refresh=True)
                o.full = False
                self.send_response(303)
                self.send_header("Location", f"/?report={report}")
                self.end_headers()
                return
            if report is not None:
                body = get_report(report)
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            if query.get("refresh") in (["1"], ["full"]):
                o.full = query["refresh"] == ["full"]
                # (from a page of mine: its sections' sources only)
                o.page = (query.get("page") or [""])[0]
                try:
                    get(refresh=True)
                finally:
                    o.full, o.page = False, ""
                self.send_response(303)
                page = (query.get("page") or [""])[0]
                self.send_header(
                    "Location", f"/?ticket={quote(ticket)}" if ticket
                    else f"/?section={quote(section)}" if section
                    else f"/?page={quote(page)}" if page else "/")
                self.end_headers()
                return
            text, body = get()
            if section:
                body = text_to_html(section_text(text, section), section,
                                    section=section,
                                    rep=cache["rep"]).encode()
            elif ticket:
                # The ticket's number and title as the page's
                summary = cache["rep"].jira_summary.get(ticket, "")
                body = text_to_html(ticket_text(text, ticket),
                                    f"{ticket}{summary}", ticket,
                                    rep=cache["rep"]).encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def send_json(self, data, code=200):
            body = json.dumps(data).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self):
            """/note {key, text}, an empty text removing the note, /ignore
            {key, ignored} for a red event and /ignore-ticket {key, ignored}
            for a ticket"""
            if not self.allowed(post=True):
                return
            try:
                n = int(self.headers.get("Content-Length") or 0)
                data = json.loads(self.rfile.read(n) or b"{}")
                key = str(data["key"])
            except (ValueError, KeyError, TypeError):
                self.send_error(400)
                return
            path = urlparse(self.path).path
            try:
                if path == "/note":
                    lst = [{"text": str(n.get("text", "")).strip(),
                            "date": str(n.get("date", "")),
                            "red": bool(n.get("red"))}
                           for n in data.get("notes") or []
                           if isinstance(n, dict)
                           and str(n.get("text", "")).strip()]
                    with notes.lock:
                        if lst:
                            notes.data[key] = lst
                        else:
                            notes.data.pop(key, None)
                        notes.save()
                    get(rerender=True)
                    self.send_json({"notes": lst})
                elif path == "/collapse":
                    marks = data.get("marks")
                    if not isinstance(marks, dict):
                        self.send_error(400)
                        return
                    with collapsed.lock:
                        for k, mark in marks.items():
                            if mark is None:
                                collapsed.data.pop(str(k), None)
                            else:
                                collapsed.data[str(k)] = str(mark)
                        collapsed.save()
                    self.send_json({"ok": True})
                elif path == "/options":
                    # All the parameters: the number of events only needs
                    # the page made again, the others the data gathered
                    # again; the port, the repository and the report files
                    # are for the next start
                    try:
                        days, events = int(data["days"]), int(data["events"])
                        port = int(data["port"])
                        branch = str(data["branch"]).strip()
                        hashtag = str(data.get("urgent_hashtag",
                                               o.urgent_hashtag)).strip() \
                            .lstrip("#")
                        repo = str(data["repo"]).strip()
                        reports = str(data["reports"]).strip()
                        entry = str(data.get("report_entry")
                                    or o.report_entry_text)
                        entry_regex(entry)
                        # (the actions: [{id, label, where, script}])
                        acts = data.get("actions")
                        if acts is not None:
                            acts = [{"id": str(a["id"]),
                                     "label": str(a["label"]).strip()
                                     or "run",
                                     "where": (a["where"] if a["where"]
                                               in ("change", "review")
                                               else "ticket"),
                                     "script": str(a["script"]),
                                     "output": (a.get("output")
                                                if a.get("output")
                                                in ACTION_OUTPUTS
                                                else "none")}
                                    for a in acts if str(a["script"]).strip()]
                            if not all(re.match(r"^[A-Za-z0-9_-]+$",
                                                a["id"]) for a in acts):
                                raise ValueError("action id")
                        flags = {k: bool(data[k]) for k in ("jira", "gerrit")}
                        tabs = bool(data.get("tabs",
                                             o.subsections == "tabs"))
                        order = [str(x).replace(",", " ").strip()
                                 for x in data.get("sections_order",
                                                   o.sections_order)]
                        hidden = [str(x).replace(",", " ").strip()
                                  for x in data.get("sections_hidden",
                                                    o.sections_hidden)]
                    except (KeyError, TypeError, ValueError):
                        self.send_error(400)
                        return
                    if (days < -1 or events < 0 or not 0 <= port < 65536
                            or repo and not os.path.isabs(
                                os.path.expanduser(repo))
                            or reports and REPORT_TICKET not in reports):
                        self.send_error(400)
                        return
                    prefix = "todos_" if o.todos else ""
                    save_config({prefix + "days": days,
                                 prefix + "max_events": events,
                                 "branch": branch, "port": port,
                                 "urgent_hashtag": hashtag,
                                 "repo": repo, "reports": reports,
                                 "report_entry": f'"{entry}"',
                                 "subsections": ("tabs" if tabs
                                                 else "dividers"),
                                 "sections_order": ", ".join(order),
                                 "sections_hidden": ", ".join(hidden),
                                 **{k: "yes" if v else "no"
                                    for k, v in flags.items()}})
                    regather = (days, branch, hashtag, flags["jira"],
                                flags["gerrit"]) != (
                        o.days, o.branch, o.urgent_hashtag, o.use_jira,
                        o.use_gerrit)
                    o.urgent_hashtag = hashtag
                    o.days, o.max_events, o.branch = days, events, branch
                    if acts is not None:
                        write_actions(acts)
                    o.subsections = "tabs" if tabs else "dividers"
                    o.sections_order, o.sections_hidden = order, hidden
                    o.use_jira = flags["jira"] and HAVE_TOOLS
                    o.use_gerrit = flags["gerrit"] and HAVE_TOOLS
                    if regather:
                        get(refresh=True)
                    else:
                        cache["rep"].o.max_events = events
                        get(rerender=True)
                    self.send_json({"ok": True})
                elif path == "/backport":
                    # What a ticket waits for (the rows: a ticket and its
                    # branches each)
                    waits = [{"of": str(w.get("of", "")).strip(),
                              "branches": [str(b) for b in
                                           w.get("branches") or []]}
                             for w in data.get("waits") or []
                             if isinstance(w, dict)]
                    waits = [w for w in waits if TICKET_RE.match(w["of"])]
                    with backports.lock:
                        if waits:
                            backports.data[key] = waits
                        else:
                            backports.data.pop(key, None)
                        backports.save()
                    # (nothing asked for nothing or for what it was before,
                    # else its ticket gathered again, not all)
                    if "rep" in cache:
                        with glock, lock:
                            asked = cache["rep"].set_waits(key, waits)
                        print(f"{time.strftime('%H:%M:%S')} {key}: waits "
                              "for set" + (", gathered again" if asked
                                           else ""), file=sys.stderr,
                              flush=True)
                        get(rerender=True)
                    else:
                        get(refresh=True)
                    self.send_json({"ok": True})
                elif path == "/track":
                    # A ticket or a change (its number or URL) no longer
                    # tracked, or a component of the backports followed or
                    # no longer
                    m = re.search(r"/\+/(\d+)", key)
                    k = (key.strip() if key.startswith("bpcomponent:")
                         else m.group(1) if m else key.strip().upper())
                    if not (k.isdigit() or TICKET_RE.match(k) or re.match(
                            r"^bpcomponent:[A-Za-z0-9_.+/-]+$", k)):
                        self.send_error(400)
                        return
                    with tracked.lock:
                        tracked.data[k] = ("yes" if data.get("tracked")
                                           else "no")
                        tracked.save()
                    # (LATER: only kept, the page refreshing once done with
                    # several)
                    if data.get("later"):
                        self.send_json({"ok": True})
                        return
                    # (no longer tracked: taken out of what was gathered;
                    # tracked, or a component of the backports: its data
                    # gathered)
                    if (not data.get("tracked") and "rep" in cache
                            and not k.startswith("bpcomponent:")):
                        with lock:
                            cache["rep"].untrack(k)
                        get(rerender=True)
                    else:
                        get(refresh=True)
                    self.send_json({"ok": True})
                elif path == "/ignore-ticket":
                    # Snoozed: until an event newer than its newest now
                    with ignored_tickets.lock:
                        if data.get("ignored"):
                            newest = cache["rep"].newest_of(key)
                            ignored_tickets.data[key] = (
                                {"mode": "snooze", "mark": newest}
                                if data.get("mode") == "snooze"
                                else {"mode": "mute"})
                        else:
                            ignored_tickets.data.pop(key, None)
                        ignored_tickets.save()
                    get(rerender=True)
                    with ignored_tickets.lock:
                        self.send_json({"ok": True, "ignored_tickets":
                                        ignored_tickets.data})
                elif path == "/gerrit-reply":
                    # A reply on Gerrit (asked on the page): in a thread
                    # (after its comment ID), else a new one on the change;
                    # then its ticket gathered again
                    change = str(data.get("change") or "")
                    msg = str(data.get("message") or "")
                    cid = str(data.get("id") or "")
                    if (not change.isdigit() or not msg.strip()
                            or "rep" not in cache):
                        self.send_error(400)
                        return
                    g = cache["rep"].gerrit()
                    try:
                        if cid:
                            line = data.get("line")
                            g.reply_to_comment(
                                int(change), str(data.get("ps") or "current"),
                                str(data.get("path") or "/PATCHSET_LEVEL"),
                                cid, msg,
                                line=line if isinstance(line, int) else None,
                                mark_resolved=bool(data.get("resolved")))
                        else:
                            g.post_review(int(change), "current",
                                          message=msg,
                                          unresolved=not data.get("resolved"))
                    except Exception as e:
                        self.send_json({"ok": False, "error": str(e)})
                        return
                    print(f"{time.strftime('%H:%M:%S')} {change}: Gerrit "
                          "reply posted", file=sys.stderr, flush=True)
                    if TICKET_RE.match(key):
                        with glock, lock:
                            cache["rep"].refresh_ticket(key)
                    get(rerender=True)
                    self.send_json({"ok": True})
                elif path == "/add-reviewer":
                    # A reviewer added to a change on Gerrit (asked on the
                    # page), then its ticket gathered again
                    change = str(data.get("change") or "")
                    who = str(data.get("reviewer") or "").strip()
                    if not change.isdigit() or not who or "rep" not in cache:
                        self.send_error(400)
                        return
                    try:
                        r = cache["rep"].gerrit().add_reviewer(int(change),
                                                               who)
                    except Exception as e:
                        self.send_json({"ok": False, "error": str(e)})
                        return
                    if (r or {}).get("error"):
                        self.send_json({"ok": False, "error": r["error"]})
                        return
                    print(f"{time.strftime('%H:%M:%S')} {change}: reviewer "
                          f"{who} added", file=sys.stderr, flush=True)
                    if TICKET_RE.match(key):
                        with glock, lock:
                            cache["rep"].refresh_ticket(key)
                    get(rerender=True)
                    self.send_json({"ok": True})
                elif path == "/jira-comment-add":
                    # A comment posted on a ticket (asked on the page),
                    # then the ticket gathered again
                    body = str(data.get("body") or "")
                    vis = data.get("visibility") or None
                    if (not TICKET_RE.match(key) or not body.strip()
                            or "rep" not in cache or vis is not None and not (
                                isinstance(vis, dict)
                                and vis.get("type") in ("role", "group")
                                and isinstance(vis.get("value"), str))):
                        self.send_error(400)
                        return
                    try:
                        cache["rep"].jira_add_comment(
                            key, body, vis and {"type": vis["type"],
                                                "value": vis["value"]},
                            str(data.get("parent") or "") or None)
                    except Exception as e:
                        self.send_json({"ok": False, "error": str(e)})
                        return
                    print(f"{time.strftime('%H:%M:%S')} {key}: JIRA "
                          "comment posted", file=sys.stderr, flush=True)
                    with glock, lock:
                        cache["rep"].refresh_ticket(key)
                    get(rerender=True)
                    self.send_json({"ok": True})
                elif path == "/jira-transition":
                    # A ticket moved in JIRA (asked on the page), then
                    # gathered again
                    tid = str(data.get("id", ""))
                    if (not TICKET_RE.match(key) or not tid.isdigit()
                            or "rep" not in cache):
                        self.send_error(400)
                        return
                    try:
                        cache["rep"].jira_transition(key, tid)
                    except Exception as e:
                        self.send_json({"ok": False, "error": str(e)})
                        return
                    print(f"{time.strftime('%H:%M:%S')} {key}: JIRA "
                          f"transition {tid}", file=sys.stderr, flush=True)
                    with glock, lock:
                        cache["rep"].refresh_ticket(key)
                    get(rerender=True)
                    self.send_json({"ok": True})
                elif path == "/add-sources":
                    # The sources of a section being made, not gathered
                    # yet, gathered now for its window
                    name = re.compile(r"^[A-Za-z0-9_.+/-]+$")
                    hand = [str(k) for k in data.get("hand") or []]
                    comps = [str(k) for k in data.get("comps") or []]
                    words = [str(k) for k in data.get("words") or []]
                    days = [data.get(k) or 0 for k in ("jdays", "gdays")]
                    if "rep" not in cache or not all(
                            isinstance(d, int) and 0 <= d <= MAX_CREATED_DAYS
                            for d in days) or not all(
                            k.isdigit() or TICKET_RE.match(k) for k in hand
                            ) or not all(name.match(k)
                                         for k in comps + words):
                        self.send_error(400)
                        return
                    with glock, lock:
                        progress.update(kind="new sources",
                                        timing="new sources",
                                        start=time.monotonic())
                        try:
                            cache["rep"].add_sources(hand, comps, words,
                                                     *days)
                        finally:
                            progress.update(kind=None, timing=None)
                    get(rerender=True)
                    self.send_json({"ok": True})
                elif path == "/action":
                    # An action (its id) run for a ticket, and a change (that
                    # of its card, or of the row of a branch box), with the
                    # reason said there
                    change = str(data.get("change") or "")
                    # (of the actions sharing its script, that of the button:
                    # by where it is)
                    acts = [a for a in read_actions()
                            if a["id"] == str(data.get("id"))]
                    act = next((a for a in acts
                                if a["where"] == data.get("where")),
                               acts[0] if acts else None)
                    if (not act or not TICKET_RE.match(key)
                            or change and not change.isdigit()):
                        self.send_error(400)
                        return
                    rep = any_rep()
                    env = (rep.action_env(key, change or None) if rep
                           else {"TICKET_NUM": key})
                    env["REASON"] = str(data.get("reason") or "")
                    # (what its button is on: a ticket, a change of its
                    # branch boxes, a change to review)
                    env["ACTION_TARGET"] = act["where"]
                    # (where the ticket is in the todo list, and why)
                    if rep and hasattr(rep, "todo_info"):
                        st, why = rep.todo_info(key)
                        env["TICKET_TODO_STATE"] = st
                        env["TICKET_TODO_REASON"] = why
                    # (a button on a change: its change, whichever action
                    # shares the script)
                    if rep and change:
                        env.update(rep.change_env(change))
                    self.send_json(run_action(
                        action_path(act["id"]), env, act["output"],
                        f"{act['label']} {change or key}"))
                elif path == "/refresh-ticket":
                    # One ticket gathered again (less complete than a whole
                    # refresh), the page made again
                    if not TICKET_RE.match(key) or "rep" not in cache:
                        self.send_error(400)
                        return
                    with glock, lock:
                        progress.update(kind=f"update of {key}",
                                        timing="ticket update",
                                        start=time.monotonic())
                        try:
                            cache["rep"].refresh_ticket(key)
                        finally:
                            took = time.monotonic() - progress["start"]
                            progress.update(kind=None, timing=None)
                    with timings.lock:
                        timings.data["ticket update"] = round(took, 1)
                        timings.save()
                    print(f"{time.strftime('%H:%M:%S')} {key} updated in "
                          f"{took:.1f} s", file=sys.stderr, flush=True)
                    get(rerender=True)
                    self.send_json({"ok": True})
                elif path == "/events":
                    # The number of events of a ticket (0: all; none: as
                    # set)
                    limit = data.get("limit")
                    if not TICKET_RE.match(key) or not (
                            limit is None or isinstance(limit, int)
                            and limit >= 0):
                        self.send_error(400)
                        return
                    if limit is None:
                        event_limits.pop(key, None)
                    else:
                        event_limits[key] = limit
                    get(rerender=True)
                    self.send_json({"ok": True,
                                    "event_limits": event_limits})
                elif path == "/handled":
                    # The events up to now ask nothing of me, or again
                    with handled.lock:
                        if data.get("handled"):
                            handled.data[key] = int(time.time())
                        else:
                            handled.data.pop(key, None)
                        handled.save()
                    get(rerender=True)
                    with handled.lock:
                        self.send_json({"ok": True,
                                        "handled": handled.data})
                elif path == "/ignore":
                    # The unresolved comments of a change: the messages of
                    # others publishing them, as if ignored one by one (not
                    # their count)
                    m = re.match(r"^(.+)\|(\d+) \d+ unresolved$", key)
                    rep = cache.get("rep")
                    todo = ([] if not m else rep.unresolved_event_keys(
                        m.group(1), m.group(2)) if rep else [])
                    with ignored.lock:
                        keys = set(ignored.data)
                        for k in todo if m else [key]:
                            (keys.add if data.get("ignored")
                             else keys.discard)(k)
                        ignored.data = sorted(keys)
                        ignored.save()
                    get(rerender=True)
                    self.send_json({"ok": True})
                else:
                    self.send_error(404)
            except (BrokenPipeError, ConnectionResetError):
                # (the page went away before the answer: done all the same)
                pass
            except OSError as e:
                warn(f"cannot save: {e}")
                self.send_error(500)

        def handle(self):
            # The page went away before the answer (reloaded, closed):
            # nothing to tell
            try:
                super().handle()
            except (BrokenPipeError, ConnectionResetError):
                pass

        def log_message(self, *args):
            pass

    get(refresh=True)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", o.serve), Handler)
    cache["port"] = server.server_address[1]
    print(f"Report at http://localhost:{server.server_address[1]}/ "
          f"(Ctrl-C to stop)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
