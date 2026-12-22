"""The command line options and the config file"""

import argparse
import os
import sys

from .common import (
    CONFIG_FILE, REPORT_ENTRY, REPORT_TICKET, TICKET_RE, entry_regex,
    load_config)


# The documentation, the package's
DOC = sys.modules[__package__].__doc__


def parse_args():
    p = argparse.ArgumentParser(
        usage="%(prog)s [--report|-r] [--text|-t] [-p PORT] [-d DAYS] [-n N] "
              "[-b BRANCH] [-J] [-G] [-c|-C] [-w COLS] "
              "[TICKET]",
        description=DOC.split("\n\n")[0],
        epilog=next(part for part in DOC.split("\n\n")
                    if part.startswith("Files")),
        formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("-r", "--report", dest="todos", action="store_false",
                   help="the report of what was done in the last DAYS days "
                        "instead of the todo list (the default: your tickets "
                        "and open changes with their last activity by "
                        "anyone, and the changes to review)")
    p.add_argument("-d", dest="days", type=int, metavar="DAYS",
                   help="look back DAYS days, -1 for no time limit (default: "
                        "300, 7 with --report); in the report, the period "
                        "shown")
    p.add_argument("-n", dest="max_events", type=int, metavar="N",
                   help="show only the last N activities of each ticket "
                        "(default: 5, all with --report)")
    p.add_argument("-J", dest="use_jira", action="store_false",
                   help="do not query JIRA for the ticket summaries and "
                        "activity")
    p.add_argument("-G", dest="use_gerrit", action="store_false",
                   help="do not query Gerrit for the review activity")
    p.add_argument("-F", dest="full", action="store_true",
                   help="fetch every detail again, not using the ones kept "
                        "from before")
    p.add_argument("-c", dest="color", action="store_const", const=True,
                   help="always color the activity types")
    p.add_argument("-C", dest="color", action="store_const", const=False,
                   help="never color them (default: color when stdout is a "
                        "terminal and NO_COLOR is not set)")
    p.add_argument("-t", "--text", action="store_true",
                   help="print the todo list (or the report) on the "
                        "terminal instead of serving it as a web page")
    p.add_argument("-p", "--port", dest="serve", type=int, metavar="PORT",
                   help="the port of the web page on localhost (default "
                        "8765, 0 for any free port)")
    p.add_argument("-b", dest="branch", metavar="BRANCH",
                   help="in the todo list, the branches your master patches "
                        "are to be backported to, separated by commas "
                        "(default: those of the settings, else none)")
    p.add_argument("-w", dest="cols", type=int, metavar="COLS",
                   help="wrap the lines at COLS columns, 0 for no wrapping "
                        "(default: the terminal width when stdout is a "
                        "terminal, else 0)")
    p.add_argument("ticket", nargs="?", metavar="TICKET",
                   help="a ticket (e.g. LU-12345) to report on alone")
    o = p.parse_args()
    conf = load_config()

    def conf_int(name):
        try:
            return int(conf[name]) if name in conf else None
        except ValueError:
            p.error(f"{CONFIG_FILE}: {name} must be a number, "
                    f"not {conf[name]!r}")
    if o.ticket and not TICKET_RE.match(o.ticket):
        p.error(f"not a ticket: {o.ticket}")
    if o.days is None:
        o.days = conf_int("todos_days" if o.todos else "days")
    if o.days is None:
        o.days = 300 if o.todos else 7
    if o.max_events is None:
        o.max_events = conf_int("todos_max_events" if o.todos
                                else "max_events")
    if o.max_events is None:
        o.max_events = 5 if o.todos else 0
    o.branch = o.branch or conf.get("branch") or ""
    # The hashtag of the urgent changes (none: none)
    o.urgent_hashtag = conf.get("urgent_hashtag", "").strip().lstrip("#")

    def conf_bool(name, default):
        v = conf.get(name, "").strip().lower()
        if not v:
            return default
        if v in ("yes", "true", "on", "1"):
            return True
        if v in ("no", "false", "off", "0"):
            return False
        p.error(f"{CONFIG_FILE}: {name} must be yes or no, not {v!r}")
    o.use_jira = o.use_jira and conf_bool("jira", True)
    o.use_gerrit = o.use_gerrit and conf_bool("gerrit", True)
    # The web page (the default), on its port; None: on the terminal
    if o.text:
        o.serve = None
    elif o.serve is None:
        o.serve = conf_int("port")
        o.serve = 8765 if o.serve is None else o.serve
    if o.days < -1 or o.max_events < 0:
        p.error("DAYS must be positive or -1, N positive")
    if o.color is None:
        o.color = sys.stdout.isatty() and not os.environ.get("NO_COLOR")
    if o.cols is None:
        o.cols = 0
        if sys.stdout.isatty():
            try:
                o.cols = os.get_terminal_size(sys.stdout.fileno()).columns
            except OSError:
                pass
    # The git repository whose worktrees and branches are read (an
    # absolute path; empty or not set: none), the directory its worktrees
    # are shown relative to (its own), and the report files (REPORT_TICKET
    # standing for the ticket; by default in the repository's directory;
    # empty: none)
    o.repo = os.path.expanduser(conf.get("repo", "").strip())
    if o.repo and not os.path.isabs(o.repo):
        p.error(f"{CONFIG_FILE}: repo must be an absolute path, not "
                f"{o.repo!r}")
    o.top = os.path.dirname(os.path.normpath(o.repo)) if o.repo else ""
    o.reports = os.path.expanduser(conf.get(
        "reports", os.path.join(o.top, REPORT_TICKET, "report.md")
        if o.top else ""))
    # The heading of the dated entries of a report file (spaces kept:
    # quoted in the config)
    # The sections of a ticket (links, JIRA, Git/Gerrit, files): as tabs,
    # or one under the other with dividers
    o.subsections = conf.get("subsections", "tabs").strip()
    if o.subsections not in ("tabs", "dividers"):
        p.error(f"{CONFIG_FILE}: subsections must be tabs or dividers, "
                f"not {o.subsections!r}")
    # The sections of the todo list in their order (the others after them),
    # and those not shown
    # (a section renamed: its former name read as the new one)
    renamed = {"Waiting for an answer/review": "Waiting for others"}
    o.sections_order = [renamed.get(x.strip(), x.strip()) for x in conf.get(
        "sections_order", "").split(",") if x.strip()]
    o.sections_hidden = [renamed.get(x.strip(), x.strip()) for x in conf.get(
        "sections_hidden", "").split(",") if x.strip()]
    o.report_entry_text = conf.get("report_entry", "").strip('"') \
        or REPORT_ENTRY
    try:
        o.report_entry = entry_regex(o.report_entry_text)
    except ValueError as e:
        p.error(f"{CONFIG_FILE}: report_entry: {e}")
    if o.reports and REPORT_TICKET not in o.reports:
        p.error(f"{CONFIG_FILE}: reports must contain {REPORT_TICKET}, "
                f"not {o.reports!r}")
    return o
