"""What the tests share: a report made of data set by hand (no JIRA, no
Gerrit, no git), and the todo list it makes, read back"""

import contextlib
import io
import os
import re
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

# (a cache and a config of their own, never the user's: empty, or for the
# live tests a copy of the user's; set before the package is imported,
# which reads them)
TMP = tempfile.mkdtemp(prefix="ld-tests-")
for _kind, _home in (("cache", "~/.cache"), ("config", "~/.config")):
    _src = os.path.join(os.path.expanduser(
        os.environ.get(f"XDG_{_kind.upper()}_HOME", _home)),
        "lustredev-cockpit")
    os.environ[f"XDG_{_kind.upper()}_HOME"] = os.path.join(TMP, _kind)
    if os.environ.get("LD_LIVE") and os.path.isdir(_src):
        shutil.copytree(_src, os.path.join(TMP, _kind, "lustredev-cockpit"))

from lustredev_cockpit.options import parse_args  # noqa: E402
from lustredev_cockpit.report import Report  # noqa: E402

ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")
ME = "Jane Doe"


def options(*args):
    """The options of a todo list in the terminal, with no source"""
    argv = sys.argv
    sys.argv = ["lustredev-cockpit", "-t", "-J", "-G", *args]
    try:
        o = parse_args()
    finally:
        sys.argv = argv
    o.repo = o.top = o.reports = ""
    o.todos = True
    o.days = -1
    return o


def report(**kw):
    """A report with no data, me as its user"""
    r = Report(options())
    r.me = ME
    r.my_names.add(ME)
    r.used = {"mine": set(), "comps": set(), "words": set(), "hand": set(),
              "jdays": 0, "gdays": 0}
    for k, v in kw.items():
        setattr(r, k, v)
    return r


def ticket(r, key, owned=False, tracked=None, also=(), status="Open",
           assignee=ME, created=None):
    """A ticket of JIRA in the report R"""
    t = r.t(key)
    t.owned, t.tracked, t.also = owned, tracked, list(also)
    t.updated = r.now
    r.jira_status[key] = status
    r.jira_summary[key] = f" - title of {key}"
    r.jira_title[key] = f" - title of {key} [{status}]"
    r.jira_people[key] = (assignee, ME, created or r.now)
    r.jira_priority[key] = "Medium"
    return t


def sections(r):
    """The todo list of R, read back: {section: {key: [its lines]}}"""
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        r.report()
    return parse(buf.getvalue())


def parse(text):
    """A todo list read back: {section: {key: [its lines]}}"""
    out, sec, key = {}, None, None
    for line in ANSI_RE.sub("", text).splitlines():
        m = re.match(r"^# (.+?)(?: \(\d+\))?$", line)
        if m:
            sec, key = m.group(1), None
            out.setdefault(sec, {})
            continue
        m = re.match(r"^## (\S+)", line)
        if m and sec:
            key = m.group(1)
            out[sec].setdefault(key, [])
            continue
        if sec and key:
            out[sec][key].append(line.strip())
    return out


def tracked_line(lines):
    """The reasons of an entry of the tracked ones (its Tracked line)"""
    for line in lines:
        m = re.match(r"^Tracked:\s+(.*?)\s*\[", line)
        if m:
            return m.group(1).split(", ")
    return None


def tracked_cards(lines):
    """The cards of a key in the tracked ones (the ticket's, and those of
    its changes, read back under its key): {ticket or change: [reasons]}"""
    out = {}
    for line in lines:
        m = re.match(r"^Tracked:\s+(.*?)\s*\[([^\]]+)\]", line)
        if m:
            out[m.group(2)] = m.group(1).split(", ")
    return out
