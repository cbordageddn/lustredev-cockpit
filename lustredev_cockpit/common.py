"""The constants and helpers shared by the modules"""

import configparser
import json
import locale
import os
import re
import subprocess
import sys
import threading
import time
from collections import namedtuple
from datetime import datetime, timezone

# The reviewers (people) a change needs, on master and on the other branches
REVIEWERS_NEEDED = {"master": 2, "other": 1}
# The accounts that are not people
NOT_PEOPLE_RE = re.compile(r"(bot|robot|janitor|builder|ai review|checkpatch"
                           r"|maloo|jenkins|autotest)", re.I)
# The sections an ignored ticket may come from, the most important first
IGNORED_ORIGINS = ["Need my action",
                   "Waiting for others", "Waiting for other tickets",
                   "To review", "Not backported", "Tracked"]
# The relations of a ticket to the ones it waits for while they are open
BLOCKING_RELS = ("depends on", "is blocked by", "is implemented by",
                 "has sub-task", "has child", "waits for")
# What stands for the ticket in the path of the report files
REPORT_TICKET = "<ticket>"
# The periods of the reports offered on the page, in days
REPORT_DAYS = (7, 14, 30)
# How far back the mentions of me are looked for, in days
MENTION_DAYS = 90
# The requests to a server at once
WORKERS = 8
# The Gerrit project of master, on review.whamcloud.com (that of the other
# branches read from their changes, as the gerrit tool does)
MASTER_PROJECT = "fs/lustre-release"
# The branches proposed for a ticket to wait for
TICKET_RE = re.compile(r"^[A-Z][A-Z0-9]*-[0-9]+$")
# The heading of a dated entry of a report file, by default: YYYY, MM, DD,
# HH, MM (after HH: the minutes) and SS standing for the date and time,
# "(...)" for an optional part, the rest of the line being its title
REPORT_ENTRY = "# YYYY-MM-DD( HH:MM(:SS))"


def entry_regex(pattern):
    """The regular expression of a heading PATTERN of report entries, with
    the groups Y, m, d, H, M and S of its date and time, and its title"""
    out, depth, time_seen = [], 0, False
    tokens = {"YYYY": r"(?P<Y>\d{4})", "DD": r"(?P<d>\d\d)",
              "HH": r"(?P<H>\d\d)", "SS": r"(?P<S>\d\d)"}
    i = 0
    while i < len(pattern):
        tok = next((t for t in ("YYYY", "MM", "DD", "HH", "SS")
                    if pattern.startswith(t, i)), None)
        if tok == "MM":
            out.append(r"(?P<M>\d\d)" if time_seen else r"(?P<m>\d\d)")
        elif tok:
            time_seen = time_seen or tok == "HH"
            out.append(tokens[tok])
        elif pattern[i] == "(":
            out.append("(?:")
            depth += 1
        elif pattern[i] == ")" and depth:
            out.append(")?")
            depth -= 1
        else:
            out.append(re.escape(pattern[i]))
        i += len(tok) if tok else 1
    if depth:
        raise ValueError(f"unbalanced parentheses in {pattern!r}")
    rx = re.compile("^" + "".join(out) + r"(?:\s+(?P<title>.*))?$")
    if not {"Y", "m", "d"} <= set(rx.groupindex):
        raise ValueError(f"{pattern!r} needs YYYY, MM and DD")
    return rx


# A message or comment a bot posted from a person's account: it starts with
# the bot's name in brackets ("[Marc Bot] Note:", "**[Marc Bot - AI review")
BOT_TEXT_RE = re.compile(r"^\**\[[^\]\n]*\b[Bb]ot\b")
# The notices of bots asking something of the owner of a change, by the
# start of their first line, in a message or one of its comments, and what
# to do
NOTICES = [
    (re.compile(r"\[lander-bot:mn-conflict\]"),
     "conflicts with master-next: to rebase"),
    (re.compile(r"Patrick-Bot: Heads up: this change conflicts with change "
                r"(\d+)"),
     "conflicts with change {0}: to check"),
    (re.compile(r"Patrick-Bot: This change is not landable as is: master "
                r"has moved on"),
     "not landable, master moved on: to rebase"),
    (re.compile(r"\[Marc Bot\] This change cannot be cherry-picked to "
                r"(\S+?)\.?(?:\s|$)"),
     "cannot be cherry-picked to {0}: to backport by hand"),
    (re.compile(r"\[Marc Bot\] Note: This change has been removed from "
                r"master-next"),
     "removed from master-next: to check why"),
    (re.compile(r"Testing has completed with errors|Initial testing failed"
                r"|Newly added or changed test failed|Test script .* that was "
                r"touched by this patch failed|\S+: Compile failed"),
     "Janitor testing failed: to check"),
    (re.compile(r"#* *Build \d+ \(patch #\d+\) will not be tested "
                r"because"),
     "not tested by Maloo: to fix the Test-Parameters"),
    (re.compile(r"Patrick-Bot: A note from a run on change"),
     "a note from another run: to read"),
]


def notice_of(text):
    """What a bot's notice in TEXT (a message or a comment) asks to do, or
    None: by the start of its first line (past a message's "Patch Set N:"
    line)"""
    lines = [ln.strip(" *") for ln in (text or "").split("\n")
             if ln.strip() and not re.match(r"^Patch Set \d+:", ln)]
    for rx, what in NOTICES:
        m = rx.match(lines[0]) if lines else None
        if m:
            return what.format(*m.groups())
    return None


# The subject of a Lustre commit: its ticket and component
SUBJECT_RE = re.compile(r"^[A-Z][A-Z0-9]*-\d+ ([A-Za-z0-9_.+/-]+): ")
# The date since which the subjects of the commits name a component
COMPONENTS_SINCE = "2012-01-01"


def subject_key(subject):
    """The ticket (or first word) a commit's SUBJECT starts with, without
    a colon after it ("EX-12345: build: ...")"""
    first = (subject or "").split(" ")[0]
    return (first[:-1] if first.endswith(":")
            and TICKET_RE.match(first[:-1]) else first)


def component_of(subject):
    """The component of a commit's SUBJECT, or None"""
    m = SUBJECT_RE.match(subject or "")
    return m.group(1) if m else None


def components(repo, branches=()):
    """The components of the commits of master and of the BRANCHES, the
    most used first: [(name, count)]"""
    out = git(repo, "log", f"--since={COMPONENTS_SINCE}", "--format=%s",
              "--remotes=*/master",
              *[f"--remotes=*/{b}" for b in branches]) or ""
    counts = {}
    for subject in out.splitlines():
        comp = component_of(subject)
        if comp:
            counts[comp] = counts.get(comp, 0) + 1
    return sorted(counts.items(), key=lambda x: (-x[1], x[0]))


# A commit to be folded into another one by a rebase: its kind, and the
# subject of its target
FIXUP_RE = re.compile(r"^(fixup|squash|amend)! (.*)$")
# A directory named after a ticket: the ticket, maybe followed by a suffix
TICKET_DIR_RE = re.compile(r"^([A-Z][A-Z0-9]*-[0-9]+)(?:[._-].*)?$")


def ci_name(name):
    """NAME, the build bot's under one name ("Jenkins" on some projects,
    "jenkins" on others)"""
    return "jenkins" if name.lower() == "jenkins" else name


BOTS_RE = re.compile(r"^([Jj]enkins|Maloo|Autotest.*|Janitor.*|patrick bot"
                     r"|Misc Code Checks Robot"
                     r"|wc-checkpatch|Gerrit Updater|.* Builder)$")
# Never listed, as gc comments leaves them out
LINT_BOTS = {"wc-checkpatch", "Misc Code Checks Robot (Gatekeeper helper)",
             "Janitor Bot"}
# The states of an open change
OPEN_STATES = ("active", "work in progress", "ready to submit")
NEG_VOTE_RE = re.compile(r"(Verified|Review)-[12]")
RESOLVED_RE = re.compile(r"^(Resolved|Closed|Done|Fixed|Fix Verified)$")
TYPE_COLORS = {"git": "32", "gerrit": "36", "jira": "35", "report": "33"}
# Colors of the JIRA priorities and severities, from the highest
PRIORITY_COLORS = {"Blocker": "1;31", "Highest": "1;31", "Critical": "31",
                   "Major": "33", "High": "33",
                   "Minor": "32", "Low": "32", "Trivial": "2", "Lowest": "2"}
SEVERITY_COLORS = {"1": "1;31", "2": "31", "3": "33", "4": "32"}
ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")


def vlen(s):
    """Length of S as displayed, without its colors"""
    return len(ANSI_RE.sub("", s))


# An activity: epoch, type ("git", "report", "jira", or "<git|gerrit|jira>-
# <branch>" for a branch's), text, and the Change-Id of its patch if any
Event = namedtuple("Event", "ts type text cid", defaults=("",))


def votes_of(text):
    """The (label, value) votes of a Gerrit review activity"""
    m = re.search(r"(?:^|: )review ps\d+: ([^,]*?)(?: - |, |$)", text)
    return [(label, int(value)) for label, value in
            re.findall(r"([A-Za-z][A-Za-z-]*?)([+-]\d)\b",
                       m.group(1))] if m else []


# The beta warning: in the terminal at each start, on the web page until
# discarded
BETA_CONSOLE = (
    "Warning: lustredev-cockpit is beta software. It can miss a ticket or a\n"
    "change that needs you, or list it in the wrong section. Do not rely on"
    " it\nalone: check your tickets and changes in JIRA and Gerrit yourself"
    " too.")
BETA_TEXT = (
    "lustredev-cockpit is still in beta. It can miss a ticket or a change "
    "that needs you, or show it in the wrong section. Do not rely on it "
    "alone: check your tickets and changes in JIRA and Gerrit yourself "
    "too.")


def warn(msg):
    print(f"warning: {msg}", file=sys.stderr)


def git(repo, *args):
    """Output of a git command in REPO, None on failure."""
    r = subprocess.run(["git", "-C", repo, *args], capture_output=True,
                       text=True)
    if r.returncode != 0:
        return None
    return r.stdout


def git_ok(repo, *args):
    return subprocess.run(["git", "-C", repo, *args],
                          capture_output=True).returncode == 0


def utc_epoch(s):
    """Epoch of a Gerrit "YYYY-MM-DD HH:MM:SS[.nnn]" UTC date."""
    return int(datetime.strptime(s[:19], "%Y-%m-%d %H:%M:%S")
               .replace(tzinfo=timezone.utc).timestamp())


def jira_epoch(s):
    return int(datetime.strptime(s, "%Y-%m-%dT%H:%M:%S.%f%z").timestamp())


def coll(s):
    """Sort key of the locale, as the shell sorts."""
    return locale.strxfrm(s)


class Ticket:
    """What is known of a ticket (or a directory, or a change with no
    ticket)."""

    def __init__(self, key):
        self.key = key
        self.events = []
        # The date of its newest event, and of its last update (JIRA,
        # Gerrit: anything, shown or not)
        self.last_ts = 0
        self.updated = 0
        self.dirs = []
        self.gerrit_links = []
        self.linked = []
        self.owned = False
        # The other reasons it is tracked for (mine: all of them; tracked:
        # those after the first), for my sections of the page
        self.also = []
        # Channel (the JIRA ticket or one Gerrit change) -> [(ts, author,
        # event)] of its activity that counts as someone speaking
        self.chans = {}
        # The epochs of the votes, by (channel, author, label, positive)
        self.votes = {}

        # The numbers of the Gerrit changes attached
        self.changes = set()
        # Tracked, not mine: "by hand" or "watched"
        self.tracked = None
        # The unresolved tickets it depends on, is blocked or implemented by:
        # [(key, status, relation)]
        self.blockers = []
        # The tickets it waits for (set by hand), done
        self.waits_done = []
        # Its sub-tasks or children: whether each is open
        self.kids = {}


# --- Files ---
def xdg_dir(var, default):
    """The lustredev-cockpit directory under an XDG base directory"""
    top = os.environ.get(var) or os.path.expanduser(default)
    return os.path.join(top, "lustredev-cockpit")


CONFIG_DIR = xdg_dir("XDG_CONFIG_HOME", "~/.config")
CACHE_DIR = xdg_dir("XDG_CACHE_HOME", "~/.cache")
CONFIG_FILE = os.path.join(CONFIG_DIR, "config.ini")
# The actions (buttons running a script), edited in the settings: their
# list ({id, label, where: "ticket" or "change"}) and their scripts
ACTIONS_FILE = os.path.join(CONFIG_DIR, "actions.json")
ACTIONS_DIR = os.path.join(CONFIG_DIR, "actions")
# Where the output of an action goes: nowhere (said only when it fails at
# once), the terminal of the server, or the page
ACTION_OUTPUTS = ("none", "terminal", "page")


def script_ext(script):
    """The extension of a script by its first line: ".py" for Python (as
    "#!/usr/bin/env python3"), else ".sh" """
    first = script.split("\n", 1)[0]
    return ".py" if re.match(r"#!.*\bpython", first) else ".sh"


def action_path(aid, script=None):
    """The script of the action AID: named after its language when its
    text SCRIPT is given, else the one there (.sh or .py)"""
    base = os.path.join(ACTIONS_DIR, aid)
    if script is not None:
        return base + script_ext(script)
    return next((base + e for e in (".sh", ".py")
                 if os.path.exists(base + e)), base + ".sh")


def action_ids(acts):
    """The ids of the actions ACTS: their labels, as file names ("build",
    "gc-reply"); the same for the same label, its script shared (on the
    tickets and on the changes, say)"""
    return [re.sub(r"[^a-z0-9_-]+", "-", a["label"].lower()).strip("-")
            or "action" for a in acts]


def read_actions():
    """The actions: [{id, label, where, script, output}]"""
    try:
        with open(ACTIONS_FILE) as f:
            acts = json.load(f)
    except (OSError, ValueError):
        return []
    out = []
    for a in acts if isinstance(acts, list) else []:
        try:
            with open(action_path(a["id"])) as f:
                script = f.read()
        except (OSError, KeyError):
            continue
        out.append({"id": a["id"], "label": a.get("label") or "run",
                    "where": a.get("where") or "ticket", "script": script,
                    "output": (a.get("output") if a.get("output")
                               in ACTION_OUTPUTS else "none")})
    # (those of before, named otherwise: renamed after their labels)
    if [a["id"] for a in out] != action_ids(out):
        write_actions(out)
    return out


def write_actions(acts):
    """The actions set to ACTS ([{id, label, where, script}]): their
    scripts written, executable, named after their labels (their ids set),
    those gone removed"""
    os.makedirs(ACTIONS_DIR, exist_ok=True)
    for a, aid in zip(acts, action_ids(acts)):
        a["id"] = aid
    keep = set()
    for a in acts:
        path = action_path(a["id"], a["script"])
        # (a label's script: once, that of its first action)
        if os.path.basename(path) in keep:
            continue
        keep.add(os.path.basename(path))
        tmp = path + ".tmp"
        text = a["script"]
        with open(tmp, "w") as f:
            f.write(text if text.endswith("\n") else text + "\n")
        os.chmod(tmp, 0o755)
        os.replace(tmp, path)
    for f in os.listdir(ACTIONS_DIR):
        if f.endswith((".sh", ".py")) and f not in keep:
            os.remove(os.path.join(ACTIONS_DIR, f))
    tmp = ACTIONS_FILE + ".tmp"
    with open(tmp, "w") as f:
        json.dump([{"id": a["id"], "label": a["label"],
                    "where": a["where"],
                    "output": a.get("output") or "none"}
                   for a in acts], f, indent=1)
    os.replace(tmp, ACTIONS_FILE)


def save_config(values):
    """Set VALUES in the [defaults] of the config file"""
    c = configparser.ConfigParser()
    try:
        c.read(CONFIG_FILE)
    except configparser.Error:
        pass
    if not c.has_section("defaults"):
        c.add_section("defaults")
    for k, v in values.items():
        c["defaults"][k] = str(v)
    os.makedirs(CONFIG_DIR, exist_ok=True)
    tmp = CONFIG_FILE + ".tmp"
    with open(tmp, "w") as f:
        c.write(f)
    os.replace(tmp, CONFIG_FILE)


def load_config():
    """The [defaults] of the config file, as a dict"""
    c = configparser.ConfigParser()
    try:
        c.read(CONFIG_FILE)
    except configparser.Error as e:
        warn(f"{CONFIG_FILE}: {e}")
        return {}
    return dict(c["defaults"]) if c.has_section("defaults") else {}


class Store:
    """A JSON file of the cache directory, read once and written on each
    change (atomically)"""

    def __init__(self, name, empty):
        self.path = os.path.join(CACHE_DIR, name)
        self.lock = threading.Lock()
        try:
            with open(self.path) as f:
                self.data = json.load(f)
        except FileNotFoundError:
            self.data = empty
        except (OSError, ValueError) as e:
            warn(f"{self.path}: {e}, starting empty")
            self.data = empty

    def save(self):
        os.makedirs(CACHE_DIR, exist_ok=True)
        tmp = self.path + ".tmp"
        with open(tmp, "w") as f:
            json.dump(self.data, f, indent=1, sort_keys=True)
        os.replace(tmp, self.path)


class DetailsCache:
    """Details fetched from Gerrit or JIRA, by key with the update date of
    their change or ticket, kept in the cache directory; FULL not to use
    them"""

    def __init__(self, name, full=False):
        self.store = Store(f"details-{name}.json", {})
        self.full = full
        self.used = {}

    @staticmethod
    def same(a, b):
        """Whether two update dates are the same, to the second (a JIRA
        search gives no milliseconds)"""
        return bool(a and b) and (a == b or re.sub(r"\.\d+", "", a)
                                  == re.sub(r"\.\d+", "", b))

    def get(self, key, updated):
        e = self.store.data.get(str(key))
        if self.full or not e or not self.same(e[0], updated):
            return None
        self.used[str(key)] = e
        return e[1]

    def put(self, key, updated, value):
        if updated:
            self.used[str(key)] = [updated, value]

    def save(self):
        """Keep the details used in this run only"""
        self.store.data = self.used
        try:
            self.store.save()
        except OSError as e:
            warn(f"cannot save {self.store.path}: {e}")


# How long an answer of Gerrit or JIRA not asked again is kept, in seconds
RESPONSES_KEPT = 30 * 86400
# The dates in a request, not part of its key (a search "after:" a date
# moving every day is the same search)
REQUEST_DATE_RE = re.compile(r"\d{4}-\d\d-\d\d(?:(?:[ T]|%20)\d\d(?::|%3A)\d\d"
                             r"(?:(?::|%3A)\d\d)?)?")


class ResponseCache:
    """The answers of a service (Gerrit or JIRA) by request, kept in the
    cache directory to be used when it cannot be reached: one per service
    and process"""
    _all = {}
    _all_lock = threading.Lock()

    @classmethod
    def of(cls, name):
        with cls._all_lock:
            if name not in cls._all:
                cls._all[name] = cls(name)
            return cls._all[name]

    def __init__(self, name):
        self.path = os.path.join(CACHE_DIR, f"responses-{name}.json")
        self.lock = threading.Lock()
        try:
            with open(self.path) as f:
                self.data = json.load(f)
        except FileNotFoundError:
            self.data = {}
        except (OSError, ValueError) as e:
            warn(f"{self.path}: {e}, starting empty")
            self.data = {}
        self.changed = False

    @staticmethod
    def key(*parts):
        return REQUEST_DATE_RE.sub("*", json.dumps(parts, sort_keys=True,
                                                   default=str))

    def get(self, key):
        """(the epoch it was received, the answer), or None"""
        with self.lock:
            return self.data.get(key)

    def put(self, key, value):
        with self.lock:
            self.data[key] = [time.time(), value]
            self.changed = True

    def save(self):
        """Written, without the answers not received again for long"""
        with self.lock:
            if not self.changed:
                return
            old = time.time() - RESPONSES_KEPT
            self.data = {k: v for k, v in self.data.items() if v[0] >= old}
            data = json.dumps(self.data)
            self.changed = False
        try:
            os.makedirs(CACHE_DIR, exist_ok=True)
            tmp = self.path + ".tmp"
            with open(tmp, "w") as f:
                f.write(data)
            os.replace(tmp, self.path)
        except OSError as e:
            warn(f"cannot save {self.path}: {e}")


def unreachable(e):
    """Whether the error E (or its cause) says its service cannot be reached:
    no connection, a timeout, or a server error"""
    for x in (e, e.__cause__, e.__context__):
        if x is None:
            continue
        names = {c.__name__ for c in type(x).__mro__}
        if names & {"ConnectionError", "Timeout", "NetworkError"}:
            return True
        status = (getattr(x, "http_status", None) or getattr(
            getattr(x, "response", None), "status_code", None))
        if isinstance(status, int) and status >= 500:
            return True
    return False


# Whether the requests of this thread take the answers kept from before
# (KEEP.v: True, those of a page not refreshed; False: asked; not set: as
# the Fallback's STALE)
KEEP = threading.local()


def kept(keep, fn, *args):
    """FN(*ARGS), its requests answered as KEEP says (None: as by default)"""
    old = getattr(KEEP, "v", None)
    KEEP.v = keep
    try:
        return fn(*args)
    finally:
        KEEP.v = old


class Fallback:
    """The answers of Gerrit and JIRA, from their cache once they cannot be
    reached, or when kept (KEEP, STALE: by default, for a page of mine
    refreshed alone); DOWN: {service: (the error, the oldest answer
    used)}, a service being "Gerrit" or "JIRA <server>" (each instance
    apart)"""

    def __init__(self):
        self.down = {}
        self.lock = threading.Lock()
        self.stale = False

    def call(self, service, key, fn):
        cache = ResponseCache.of(service.split()[0].lower())
        keep = getattr(KEEP, "v", None)
        if keep if keep is not None else self.stale:
            hit = cache.get(key)
            if hit is not None:
                return hit[1]
        if service not in self.down:
            try:
                value = fn()
            except Exception as e:
                if not unreachable(e):
                    raise
                with self.lock:
                    if service not in self.down:
                        warn(f"{service} cannot be reached ({e}): using the "
                             "data kept from before")
                        self.down[service] = (str(e).split("\n")[0], None)
            else:
                cache.put(key, value)
                return value
        hit = cache.get(key)
        if hit is None:
            raise ConnectionError(f"{service} cannot be reached, and this "
                                  "was not kept from before")
        with self.lock:
            err, oldest = self.down[service]
            self.down[service] = (err, min(oldest or hit[0], hit[0]))
        return hit[1]


class CachedRest:
    """A Gerrit REST client whose answers (GET) go through FALLBACK"""

    def __init__(self, rest, fallback):
        self._rest = rest
        self._fallback = fallback

    def get(self, endpoint, **kwargs):
        return self._fallback.call(
            "Gerrit", ResponseCache.key("GET", endpoint, kwargs),
            lambda: self._rest.get(endpoint, **kwargs))

    def __getattr__(self, name):
        return getattr(self._rest, name)


def cached_jira(client, fallback):
    """The JIRA client CLIENT, its requests (all reads here) going through
    FALLBACK"""
    request = client._request
    server = getattr(getattr(client, "config", None), "server", "")
    service = "JIRA " + re.sub(r"^\w+://|/.*$", "", server or "?")

    def cached(method, endpoint, params=None, json_data=None, context=""):
        return fallback.call(
            service, ResponseCache.key(server, method, endpoint, params,
                                       json_data),
            lambda: request(method, endpoint, params=params,
                            json_data=json_data, context=context))
    client._request = cached
    return client


def backport_branches(o):
    """The branches the master patches are backported to: those of the
    branch option, separated by commas"""
    return [b.strip() for b in (o.branch or "").split(",") if b.strip()]


def backport_lists(data):
    """The "waits for" relations: {ticket: [{"of": ticket, "branches":
    [...]}]}, the old forms (one or several tickets sharing branches)
    included"""
    out = {}
    for k, v in data.items():
        if isinstance(v, dict):
            of = v.get("of") or []
            v = [{"of": t, "branches": list(v.get("branches") or [])}
                 for t in (of if isinstance(of, list) else [of])]
        v = [w for w in v if w.get("of")]
        if v:
            out[k] = v
    return out


def tilde(path):
    """PATH with the home directory as "~" (as shown and saved)"""
    home = os.path.expanduser("~")
    return ("~" + path[len(home):] if path == home
            or path.startswith(home + os.sep) else path)


def ignored_store():
    """The store of the ignored events, their keys of the lines once shown
    with their type ("gerrit", "jira"...) made as they are shown now"""
    store = Store("ignored.json", [])
    old = re.compile(r"^([^|]*\|\d{4}-\d\d-\d\d \d\d:\d\d)  "
                     r"(gerrit|jira  |report|git   )  (.*)$", re.S)
    keys = []
    for k in store.data:
        m = old.match(k)
        keys.append(k if not m else f"{m[1]}  "
                    + ("git  " if m[2].startswith("git") else "") + m[3])
    if keys != store.data:
        store.data = keys
        store.save()
    return store


# (the days gathered for a created interval: at most two years)
MAX_CREATED_DAYS = 730


def interval_days(start):
    """The days from the date START ("YYYY-MM-DD") to now, to gather what
    was created since (0: none, or not a date; at most MAX_CREATED_DAYS)"""
    try:
        t = time.mktime(time.strptime(str(start), "%Y-%m-%d"))
    except (TypeError, ValueError):
        return 0
    return max(1, min(MAX_CREATED_DAYS,
                      int((time.time() - t) // 86400) + 2))


def sections_used(collapsed, page=None):
    """What my own sections of the page (CSECTIONS in what the page keeps,
    COLLAPSED), those switched on (of PAGE only: "" the todo list), take
    their entries from: {"mine": reasons, "comps": components on Gerrit,
    "words": words of JIRA titles, "hand": tickets and changes added by
    hand, "jdays"/"gdays": the tickets/changes created in the last days},
    the tracked entries to gather"""
    try:
        secs = json.loads(collapsed.get("CSECTIONS") or "[]")
    except ValueError:
        secs = []
    used = {"mine": set(), "comps": set(), "words": set(), "hand": set(),
            "jdays": 0, "gdays": 0}
    for s in secs if isinstance(secs, list) else []:
        # (a section switched off: nothing gathered for it)
        if s.get("off") or (page is not None
                            and (s.get("page") or "") != page):
            continue
        used["mine"] |= set(s.get("mine") or [])
        for k in ("jdays", "gdays"):
            if isinstance(s.get(k), int):
                used[k] = max(used[k], s[k])
            # (an interval: gathered from its first day, kept to it on the
            # page)
            d = interval_days(s.get(k[0] + "from"))
            if d:
                used[k] = max(used[k], d)
        used["hand"] |= set(s.get("hand") or [])
        for c in s.get("comps") or []:
            if c.get("g"):
                used["comps"].add(c["n"])
            if c.get("j"):
                used["words"].add(c["n"])
    return used


def notes_lists(data):
    """The notes of each ticket as a list, the old single ones included"""
    return {k: v if isinstance(v, list) else [dict(v, red=False)]
            for k, v in data.items() if v}


def ignored_dict(data):
    """The ignored tickets: {ticket: {"mode": "snooze" or "mute", "mark":
    epoch of its newest event then}}, the old list (muted) included"""
    if isinstance(data, list):
        return {k: {"mode": "mute"} for k in data}
    return dict(data)
