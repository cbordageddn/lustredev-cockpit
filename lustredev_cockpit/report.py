"""The report: what is gathered and made into the todo list or the report"""

import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor

from .common import (
    BOTS_RE, DetailsCache, Event, Fallback, NEG_VOTE_RE, OPEN_STATES,
    PRIORITY_COLORS, RESOLVED_RE, ResponseCache, SEVERITY_COLORS, Store,
    TICKET_RE, Ticket, backport_lists, component_of, ignored_dict,
    ignored_store, notes_lists, sections_used, subject_key, utc_epoch,
    votes_of, warn)
from .gerrit import GerritMixin
from .tools import click, get_client
from .jira import JiraMixin
from .local import LocalMixin
from .render import RenderMixin
from .sections import SectionsMixin


class Report(RenderMixin, LocalMixin, GerritMixin, JiraMixin, SectionsMixin):
    def __init__(self, opts):
        self.o = opts
        # The report (what was done in the period) is made of the same data
        # as the todo list: everyone's activity, all of it, the period only
        # choosing what is shown
        self.report_mode = not opts.todos
        self.now = int(time.time())
        # DAYS -1: no time limit
        self.since = self.now - opts.days * 86400 if opts.days >= 0 else 0
        # The activity gathered: since SINCE, or all of it for the report
        self.event_since = 0 if self.report_mode else self.since
        self.tickets = {}
        self.subjects = {}
        self.my_names = set()
        self.unpushed = set()
        # The unpushed commits of a change on Gerrit: {short hash: (its
        # number, "amended" or "rebased")}
        self.unpushed_change = {}
        # What the unpushed check found of each local commit checked: {short
        # hash: (red, note, its sentence)}
        self.commit_note = {}
        self.unpushed_cands = []
        # The unpushed commits on another branch than master, as backports
        # (as change_from), by their short hash; those from an old patch set
        # of their master change (as behind_backport)
        self.local_from = {}
        self.behind_local = {}
        self.me = None
        self.type_w = 6
        self.jira_title = {}
        self.jira_summary = {}
        self.jira_status = {}
        self.jira_priority = {}
        self.jira_updated = {}
        self.jira_severity = {}
        self.jira_links_raw = []
        self.jira_url = {}
        self.linked_keys = set()
        self.review_sections = []
        self.repo_refs = {}
        self.branch_cache = {}
        # The parent of each commit, and the remote branch name-rev finds
        # holding each parent, for this run
        self.commit_parent = {}
        self.parent_name = {}
        self.backports = {}
        self.messages = {}
        # The details fetched before, and the update dates of the changes
        # and tickets now
        full = getattr(opts, "full", False)
        self.dcache = {n: DetailsCache(n, full)
                       for n in ("messages", "comments", "jira", "git")}
        # The answers of Gerrit and JIRA, from before when they cannot be
        # reached
        self.fallback = Fallback()
        self.repo_tips = {}
        self.jira_instances = None
        # Set once the JIRA instances are known (the mentions wait for them)
        self.jira_ready = threading.Event()
        self.jira_early = []
        self.gerrit_data = None
        self.change_updated = {}
        self.change_created = {}
        self.change_uploaders = {}
        self.replaced = set()
        # The changes to review: (latest, change, reason, events)
        self.review_items = []
        # The epochs of the messages publishing the last comment of a thread
        # still unresolved, by change number
        self.unresolved_ts = {}
        # The epochs of the first comments of the unresolved threads
        self.unresolved_root_ts = {}
        # The first comments of the unresolved threads answered by me last
        self.unresolved_answered = {}
        # The epochs of all the comments of the unresolved threads, by
        # change number (None when unknown)
        self.unresolved_any_ts = {}
        # The unresolved threads that are defects, by change number
        self.unresolved_defects = {}
        # The patch sets of the changes: number, epoch of the first, of the
        # last
        self.change_ps = {}
        # The owner, branch and reviewers (people) of the changes, by number
        self.change_people = {}
        # The red events ignored on the web page, by ev_key
        self.ignored = set(ignored_store().data)
        # The tickets ignored on the web page
        self.ignored_store = Store("ignored-tickets.json", {})
        self.ignored_tickets = ignored_dict(self.ignored_store.data)
        # The snoozed tickets woken up by something new; what woke each
        # ({key: {ts, by}}: of this gathering, and kept from before)
        self.woken = []
        self.woken_by = {}
        self.woken_store = Store("woken.json", {})
        self.woken_info = dict(self.woken_store.data)
        # The notes of the tickets: [{text, date, red}], a red one putting
        # the ticket in "Need my action"
        self.notes = notes_lists(Store("notes.json", {}).data)
        # The tickets waiting for the changes of others ("waits for", a
        # backport for instance): {ticket: {"of": [ticket...], "branches":
        # [...]}}, and the state of the changes of each on each of the
        # branches: {ticket: {other: {branch: merged|open|missing}}}
        # The tickets and changes tracked by hand ("yes") or not to track
        # ("no"), the changes tracked (change fields, how) and their
        # sections
        self.tracked = Store("tracked.json", {}).data
        # What my own sections of the page are made of: their components,
        # title words and entries by hand, the only ones gathered of those
        # (the entries tracked for a reason of mine always are)
        col = Store("collapsed.json", {}).data
        self.used = sections_used(col)
        # The page refreshed ("" the todo list, else a page of mine: its
        # sections' sources only asked, the rest as answered before), and
        # the sources of its sections
        self.page = "" if self.report_mode else getattr(opts, "page", "")
        self.page_used = sections_used(col, self.page)
        # When the backport branches left master, and whether the master
        # commits are in them, by Gerrit
        self.branch_points = Store("branch-points.json", {})
        # Whether Gerrit can submit a change on its branch, by its commit:
        # [conflicting, when asked]
        self.mergeables = Store("mergeable.json", {})
        # What changed in a change between two of its patch sets, by
        # Gerrit ("<num> <a>..<b>": [files], [] for the same code; kept,
        # it does not change); and of the changes I reviewed on an older
        # patch set, theirs: {num: (my patch set, current, files or None)}
        self.ps_diffs = Store("patchset-diffs.json", {})
        self.review_since = {}
        # The tickets marked as handled: their events up to the mark (an
        # epoch) ask nothing of me
        self.handled = Store("handled.json", {}).data
        self.tracked_changes = []
        self.tracked_items = []
        # The report: the changes of others I reviewed
        self.reviewed_changes = []
        # The Gerrit messages posted by a tool: (change number, epoch)
        self.bot_events = set()
        self.tracked_sections = []
        self.backport_of = backport_lists(Store("backports.json", {}).data)
        self.backport_state_of = {}
        # What tickets waited for before, by ticket and setting: (their
        # state, links and blockers), put back without asking anything
        self.waits_kept = {}
        self.backport_guesses = {}
        self.repos = {}
        # The title of each group of activity: the subject of each patch, by
        # Change-Id, and of a JIRA ticket ("jira:<key>")
        self.cid_subject = {}
        # The URLs of the changes of a patch on a branch, by (Change-Id,
        # branch)
        self.cid_urls = {}
        # The state of each of those changes, by number: (status, unresolved
        # comments, {label: [(value, name)]})
        self.change_state = {}
        self.backport_sections = []
        # My master patches whose backport is in review with no ticket,
        # listed with the tickets waiting for an answer
        self.backport_review_sections = []
        # The urgent changes for me: master's release priorities and
        # blockers (release-priority me), those with the urgent hashtag;
        # [{num, url, subject, owner, branch, why, status, whose, action,
        # rank, ts}]
        self.urgent_items = []
        self.urgent_sections = []
        self.urgent_whys = []
        # The patches not backported: (epoch, opened, subject, infos, links)
        self.backport_items = []
        # The text of the entries of the report files, by (ticket, date)
        self.report_texts = {}
        # The JIRA comments: {(ticket, date): {author, id, body}}
        self.jira_texts = {}
        # The people of each ticket, to mention them: {ticket: {name:
        # mention}}
        self.jira_mentions_of = {}
        # The restrictions seen on comments: {server: {(type, value)}}
        self.jira_visibilities = {}
        # The tickets of the changes shown on their own: {ticket: {priority,
        # severity, assignee, status, resolved}}
        self.change_tickets = {}
        # The worktrees a ticket is worked on in, by (ticket, directory)
        self.dir_worktrees = {}
        # The worktrees and branches a patch is worked on in, by (Change-Id,
        # branch)
        self.cid_places = {}
        # The assignee, reporter and creation date of the tickets
        self.jira_people = {}
        # The mentions of me not answered yet: in JIRA, by ticket, (who,
        # epoch); in Gerrit, by change, (change fields, who, epoch)
        self.mention_jira = {}
        self.mention_gerrit = {}
        self.me_ids = []
        # The open changes of others on my tickets, by ticket, and the
        # tickets assigned to me
        self.others_open = {}
        self.assigned = set()
        # The subjects of the changes, by number
        self.change_subject = {}
        # The test groups of the changes in Maloo's test queue (queued or
        # running), by number
        self.maloo_queue = {}
        # In the report, the inline comments of each change in the period:
        # {num: (mine, resolved by me, of others)}
        self.period_comments = {}
        # Their URLs and branches, by number
        self.change_url = {}
        self.change_branch = {}
        # My open changes based on an old patch set of another one: (that
        # change, its patch set used, its current one, its status)
        self.outdated_base = {}
        # The patch sets of the changes ({sha: number}, the current one
        # (merged, the one before its submission's cherry-pick), status),
        # and the patch set a backport is from, by its "Lustre-change" and
        # "Lustre-commit: <sha>" (or "TBD (from <sha>)") lines (the master
        # change or None, the sha, its Change-Id)
        self.change_revs = {}
        self.change_from = {}
        # The open backports from an old patch set of their master change:
        # (that change, the patch set used, its current one, its status)
        self.behind_backport = {}
        # The JIRA events of each ticket, for the summary
        self.jira_done = {}
        # The backports in review of my master patches, by ticket: shown in
        # its section as its other changes
        self.backport_changes = {}
        self._gerrit_local = threading.local()

    # --- helpers ---

    def t(self, key):
        if key not in self.tickets:
            self.tickets[key] = Ticket(key)
        return self.tickets[key]

    def fmt(self, ts):
        return time.strftime("%Y-%m-%d %H:%M", time.localtime(ts))

    def add_dir(self, key, d):
        t = self.t(key)
        if d not in t.dirs:
            t.dirs.append(d)

    def add_event(self, key, ts, typ, text, author=None, cid=""):
        t = self.t(key)
        ev = Event(ts, typ, text, cid)
        t.events.append(ev)
        t.last_ts = max(t.last_ts, ts)
        # Last JIRA/Gerrit author, a bot counting only for a negative vote, a
        # JIRA edit only when mine (I handled the ticket), Gerrit housekeeping
        # and positive votes with nothing said not at all
        if not author or re.search(r"(^|: )other:", text):
            return
        ch = text.split(" ")[0] if typ.startswith("gerrit-") else "jira"
        for label, value in votes_of(text):
            t.votes.setdefault((ch, author, label, value > 0), []).append(ts)
        if re.search(r"(^|: )edit:", text) and author not in self.my_names:
            return
        if re.search(r": review ps[0-9]+:( [A-Za-z-]+\+[0-9]+)+$", text):
            return
        # Someone else's upload (a rebase, a cherry-pick to another branch)
        # asks nothing of me
        if (re.search(r": push: patch set \d+$|: gerrit: uploaded ", text)
                and author not in self.my_names):
            return
        if BOTS_RE.search(author) and not NEG_VOTE_RE.search(text):
            return
        t.chans.setdefault(ch, []).append((ts, author, ev))

    def vote_replaced(self, t, ch, x):
        """Whether an activity is only negative votes no longer standing:
        on Gerrit now, the author has no negative vote on their labels (a
        newer patch set may have dropped or kept it); else, each replaced
        since by a positive one of the same author on the same label"""
        ts, author, ev = x
        neg = [label for label, value in votes_of(ev.text) if value < 0]
        if not neg:
            return False
        # A bot's vote no longer standing: its comments, if any, are in the
        # unresolved ones
        if BOTS_RE.search(author) and not self.vote_stands(ch, author, neg):
            return True
        if re.search(r"inline comment", ev.text):
            return False
        if author == "Maloo" and neg == ["Verified"] and self.retesting(ch):
            return True
        st = self.change_state.get(ch)
        if st:
            now = {label: {name: v for v, name in vs}
                   for label, vs in st[2].items()}
            return all(now.get(label, {}).get(author, 0) >= 0
                       for label in neg)
        return all(any(t2 > ts for t2 in t.votes.get((ch, author, label,
                                                      True), ()))
                   for label in neg)

    def wait_reason(self, t, answered, backports=False):
        """The Reason info of a ticket waiting: what each of its open
        changes waits for, and where I ANSWERED last ({channel: (by, ts)})
        (only its BACKPORTS left)"""
        def mine(ch):
            return self.fmt(answered[ch][1])
        out = ["done on master, backports in review"] if backports else []
        for n in sorted(t.changes):
            st = self.change_state.get(n)
            if not st or st[0] not in OPEN_STATES:
                continue
            ver = {name: v for v, name in st[2].get("Verified", [])}
            if any(v < 0 for v in ver.values()) and self.retesting(n):
                what = "being retested"
            elif ver.get("jenkins", 0) < 0:
                what = "build failed (jenkins -1)"
            elif ver.get("Maloo", 0) < 0:
                what = "tests failed (Maloo -1)"
            elif self.waits_maloo(n):
                what = "waiting for Maloo"
            elif ver.get("jenkins", 0) <= 0 or ver.get("Maloo", 0) <= 0:
                what = "waiting for build/tests"
            else:
                what = "waiting for review"
            out.append(f"{self.change_name(n)} {what}"
                       + (f" (answered {mine(n)})" if n in answered else ""))
        out += [f"answered on {self.change_name(ch)} {mine(ch)}"
                for ch in answered if ch != "jira" and ch not in t.changes]
        if "jira" in answered:
            out.append("answered on JIRA " + mine("jira"))
        if not out:
            return []
        return self.reason_infos(out, "1")

    def change_ticket(self, num):
        """The ticket of a change, by its subject"""
        return self.change_subject.get(str(num), "").split(" ")[0]

    def handled_elsewhere(self, key):
        """The tickets KEY waits for (set by hand) that are mine, not done,
        and so shown in their own sections"""
        return {w["of"] for w in self.backport_of.get(key, [])
                if w["of"] != key and w["of"] in self.tickets
                and self.tickets[w["of"]].owned
                and not RESOLVED_RE.match(self.jira_status.get(w["of"], ""))}

    def change_name(self, num):
        """A change by its number and branch"""
        pe = self.change_people.get(str(num))
        return f"{num} ({pe[1]})" if pe and pe[1] else str(num)

    def notices(self, num):
        """The bots' notices on the current patch set of an open change of
        mine: [(epoch, what to do)]"""
        st, pe = self.change_state.get(num), self.change_people.get(num)
        ps = self.change_ps.get(num)
        if (not st or st[0] not in OPEN_STATES or not pe
                or pe[0] != self.me or not ps):
            return []
        return [(m["ts"], m["notice"]) for m in self.messages.get(num, [])
                if m["notice"] and m["patch_set"] == ps[0]]

    def is_notice(self, e):
        """Whether an event is a bot's notice on the current patch set of an
        open change of mine"""
        if (not e.type.startswith("gerrit-")
                or not re.search(r": (comment|review) ps\d+", e.text)):
            return False
        return any(abs(ts - e.ts) <= 2
                   for ts, _ in self.notices(e.text.split(" ")[0]))

    def failed_sessions(self, num):
        """The enforced test sessions failed on the last patch set of a
        change and not passed since: {session: (epoch, tests failed)}, and
        the retests asked: [(session, epoch)]"""
        ps = self.change_ps.get(str(num))
        msgs = [m for m in self.messages.get(str(num), [])
                if ps and m["patch_set"] == ps[0]]
        failed, retests = {}, []
        # (the sessions in Maloo's test queue for it: being run again)
        retests += [(g, float("inf"))
                    for g in self.maloo_queue.get(str(num), ())]
        passed = {}
        for m in msgs:
            for f, rest in re.findall(r"^Failed enforced test (\S+)(.*)",
                                      m["message"], re.M):
                if m["ts"] >= failed.get(f, (0,))[0]:
                    t = re.search(r"tests? failed: ([^.]+)", rest)
                    failed[f] = (m["ts"], t.group(1).strip() if t else "")
            for f in re.findall(r"^Passed enforced test (\S+)",
                                m["message"], re.M):
                passed[f] = max(passed.get(f, 0), m["ts"])
            for r in re.findall(r"\bretesting (?:enforced |non-enforced )?"
                                r"(\S+) session", m["message"]):
                retests.append((r, m["ts"]))
        # (a session passed since its last failure, on a retest: no longer
        # failed)
        return ({f: x for f, x in failed.items()
                 if passed.get(f, 0) <= x[0]}, retests)

    def test_failed(self, num):
        """The enforced test sessions failed on the last patch set of an
        open change, not passed since nor being run again, before Maloo
        votes against it: {session: (epoch, tests failed)}"""
        st = self.change_state.get(str(num))
        if not st or st[0] not in OPEN_STATES or any(
                v < 0 and n == "Maloo"
                for v, n in st[2].get("Verified", [])):
            return {}
        failed, retests = self.failed_sessions(num)
        return {f: x for f, x in failed.items()
                if not any(r in (f, re.sub(r"-\d+$", "", f))
                           and ts > x[0] for r, ts in retests)}

    def retesting(self, num):
        """Whether every enforced test session failed on the last patch set
        of a change (the ones its Verified vote depends on), and not passed
        since, is being run again: a retest of it asked after its failure"""
        failed, retests = self.failed_sessions(num)
        failed = {f: x[0] for f, x in failed.items()}
        return bool(failed) and all(
            any(r in (f, re.sub(r"-\d+$", "", f)) and ts > when
                for r, ts in retests)
            for f, when in failed.items())

    def vote_stands(self, ch, author, labels):
        """Whether AUTHOR still has a negative vote on one of the LABELS of
        the change CH (True when its state is unknown)"""
        st = self.change_state.get(ch)
        if not st:
            return True
        now = {label: {name: v for v, name in vs}
               for label, vs in st[2].items()}
        return any(now.get(label, {}).get(author, 0) < 0 for label in labels)

    def ev_key(self, key, e):
        """The key of an event of a ticket, as the page makes it: the ticket,
        and the line of the event as shown"""
        text = e.text
        # (a commit is shown under its patch's subject, without it)
        subject = self.cid_subject.get(e.cid,
                                       re.sub(r"^subject:", "", e.cid))
        if (e.type.startswith("git") and subject
                and text.endswith(" " + subject)):
            text = text[:-len(subject) - 1]
        return f"{key}|{self.fmt(e.ts)}  {self.ev_label(e)}{text}"

    @staticmethod
    def ev_label(e):
        """What an event line shows before its text: "git" for a commit (the
        other events are told by the part of the activity they are in)"""
        return "git  " if e.type.startswith("git") else ""

    def period(self):
        """The period of the report, in words"""
        return f"{self.o.days} days" if self.o.days >= 0 else "no time limit"

    def concerns(self, name):
        """Whether a ticket, or a change by its subject, is to be reported:
        all of them, or with a TICKET only its own"""
        return not self.o.ticket or name.split(" ")[0] == self.o.ticket

    def ticket_infos(self, key):
        """The Status, Priority, Created, Reporter and Assignee infos of a
        ticket, its priority and severity colored, and the tickets waiting
        for it (Waited by: the inverse of their Waits for)"""
        prio, sev = self.jira_priority.get(key), self.jira_severity.get(key)
        parts = []
        if prio:
            parts.append(self.color(PRIORITY_COLORS[prio], prio)
                         if prio in PRIORITY_COLORS else prio)
        if sev:
            parts.append("severity " + (
                self.color(SEVERITY_COLORS[sev], sev)
                if sev in SEVERITY_COLORS else sev))
        assignee, reporter, created = (self.jira_people.get(key)
                                       or ("", "", 0))
        if key in self.jira_people:
            assignee = assignee or "unassigned"
        # (each with the branches it waits for it on)
        by = [y + (f" ({', '.join(w['branches'])})" if w["branches"]
                   else "")
              for y, ws in sorted(self.backport_of.items())
              for w in ws if w["of"] == key]
        return [("Status", self.jira_status.get(key, "")),
                ("Priority", ", ".join(parts)),
                ("Created", self.fmt(created) if created else ""),
                ("Reporter", reporter), ("Assignee", assignee),
                ("Waited by", ", ".join(by))]

    def ticket_meta(self):
        """For the page's sorting and filters: {ticket: [priority, severity,
        created, updated, assignee, status, resolved, reporter, its sections
        in the todo list, the kinds of its reasons there]} (JIRA's), and the
        changes' {"change:N": ["", "", created, updated]}"""
        out = {k: [p, self.jira_severity.get(k, ""),
                   (self.jira_people.get(k) or ("", "", 0))[2],
                   self.jira_updated.get(k, 0),
                   (self.jira_people.get(k) or ("",))[0],
                   self.jira_status.get(k, ""),
                   bool(RESOLVED_RE.match(self.jira_status.get(k, ""))),
                   (self.jira_people.get(k) or ("", ""))[1]]
               for k, p in self.jira_priority.items()}
        for k, t in self.change_tickets.items():
            out.setdefault(k, [t["priority"], t["severity"],
                               t.get("created", 0), 0, t["assignee"],
                               t["status"], t["resolved"],
                               t.get("reporter", "")])
        # (where it is in the todo list, and why)
        for k, v in out.items():
            v.extend(self.todo_kinds(k))
        for n, u in self.change_updated.items():
            cr = self.change_created.get(n)
            out[f"change:{n}"] = ["", "", utc_epoch(cr) if cr else 0,
                                  utc_epoch(u) if u else 0]
        return out

    def action_env(self, key, change=None):
        """The details of the ticket KEY (and of its CHANGE, the one of the
        card) for the command of its button: {TICKET_NUM, TICKET_TITLE,
        TICKET_STATUS, TICKET_ASSIGNEE, TICKET_JIRA_URL, TICKET_GERRIT_URL
        (CHANGE, else its newest open change, else its newest one),
        TICKET_GERRIT_URLS, TICKET_DIR}"""
        t = self.tickets.get(key)
        # (a ticket of a change only: what is known of it, its JIRA's
        # address)
        ct = self.change_tickets.get(key, {})
        url = self.jira_url.get(key, "")
        if not url:
            try:
                c = get_client(click.Context(click.Command("x"), obj={}),
                               issue_key=key)
                url = c.config.server.rstrip("/") + "/browse/" + key
            except Exception:
                url = ""
        links = self.change_links()
        nums = sorted(set(t.changes if t else ()) | ({change} if change
                                                     else set()),
                      key=lambda n: self.change_updated.get(n, ""),
                      reverse=True)
        nums.sort(key=lambda n: (n != change, (self.change_state.get(n)
                                               or ("",))[0]
                                 not in OPEN_STATES))
        urls = [links[n][1] for n in nums if links.get(n, ["", ""])[1]]
        # (no title known: that of its change, without its ticket)
        title = self.jira_summary.get(key, " - ")[3:] or re.sub(
            r"^\S+\s+", "", links.get(nums[0], [""])[0] if nums else "")
        return {"TICKET_NUM": key,
                "TICKET_TITLE": title,
                "TICKET_STATUS": self.jira_status.get(key, "")
                or ct.get("status", ""),
                "TICKET_ASSIGNEE": (self.jira_people.get(key) or ("",))[0]
                or ct.get("assignee", ""),
                "TICKET_JIRA_URL": url,
                "TICKET_GERRIT_URL": urls[0] if urls else "",
                "TICKET_GERRIT_URLS": "\n".join(urls),
                "TICKET_DIR": t.dirs[0] if t and t.dirs else ""}

    def change_env(self, num):
        """The details of the change NUM for an action on it: {CHANGE_NUM,
        CHANGE_URL, CHANGE_BRANCH, CHANGE_SUBJECT, CHANGE_STATUS,
        CHANGE_OWNER}"""
        link = self.change_links().get(num) or ["", "", "", "", "", ""]
        return {"CHANGE_NUM": num, "CHANGE_URL": link[1],
                "CHANGE_BRANCH": link[2], "CHANGE_SUBJECT": link[0],
                "CHANGE_STATUS": (self.change_state.get(num) or ("",))[0],
                "CHANGE_OWNER": link[5] if len(link) > 5 else ""}

    def untrack(self, k):
        """A ticket or a change no longer tracked, in what was gathered:
        nothing to gather again"""
        self.tracked[k] = "no"
        if k.isdigit():
            self.tracked_items = [x for x in self.tracked_items
                                  if x[1]["num"] != k]
        else:
            t = self.tickets.get(k)
            if t and not t.owned:
                t.tracked = None

    def shown(self, key):
        t = self.tickets.get(key)
        if t is None:
            return False
        return t.owned

    # --- rendering ---

    def gather(self):
        """Everything the report is made of; first, in parallel, the local
        data, the Gerrit searches and the JIRA ones"""
        # (a page of mine alone: the answers kept from before, but for
        # its sections' sources)
        self.fallback.stale = bool(self.page)
        try:
            self.gather_all()
        finally:
            self.fallback.stale = False

    def keep_source(self, kind, name=None):
        """Whether the requests of a source of my sections (KIND, as in
        sections_used, and NAME) take the answers kept from before: True
        for a source of the sections of other pages only, False for one of
        the page refreshed, None as by default"""
        if self.report_mode:
            return None

        def has(used):
            return (name in used[kind] if name is not None
                    else bool(used[kind]))
        if has(self.page_used):
            return False if self.page else None
        if self.page:
            return None
        return True if has(self.used) else None

    def gather_all(self):
        """What gather gathers"""
        # (the mentions of me with the searches they need the logins of)
        mentions = not self.report_mode

        def gerrit():
            self.gerrit_fetch()
            if mentions:
                self.gerrit_mentions()

        with ThreadPoolExecutor(5) as pool:
            jobs = [pool.submit(self.local)]
            if self.o.use_gerrit:
                jobs.append(pool.submit(gerrit))
                # (the slowest: release-priority, for the urgent changes)
                if not self.report_mode:
                    jobs.append(pool.submit(self.fetch_release_priority))
            if self.o.use_jira:
                jobs.append(pool.submit(self.jira_fetch))
                if mentions:
                    jobs.append(pool.submit(self.jira_mentions))
            for j in jobs:
                j.result()
        for key in self.mention_jira:
            self.t(key)
        if self.o.use_gerrit:
            self.do_gerrit()
            if self.me and not self.report_mode:
                self.drop_abandoned()
        if self.o.ticket:
            self.t(self.o.ticket).owned = True
        # The unpushed commits and the backports, both on Gerrit, at once
        with ThreadPoolExecutor(3) as pool:
            jobs = []
            if self.o.use_gerrit and self.me and self.unpushed_cands:
                jobs.append(pool.submit(self.do_unpushed))
            if self.o.use_gerrit and self.me and not self.report_mode:
                jobs.append(pool.submit(self.do_not_backported))
                jobs.append(pool.submit(self.do_urgent))
            for j in jobs:
                j.result()
        if self.o.use_jira:
            self.do_jira()
            if not self.report_mode:
                self.apply_word_tickets()
        if self.o.use_gerrit and self.me:
            self.do_ticket_changes()
            self.do_change_states()
            self.do_outdated_bases()
            self.do_review_since()
            self.do_behind_backports()
            self.do_maloo_queue()
            if not self.report_mode:
                self.do_tracked_sections()
                if self.o.use_jira:
                    self.do_change_tickets()
            else:
                self.do_period_comments()
        self.do_links()
        self.guess_backports()
        self.save_caches()

    def save_caches(self):
        """The details and answers kept; the details of a service reached
        only (else those not used would be lost)"""
        down = self.fallback.down
        service = {"messages": "Gerrit", "comments": "Gerrit",
                   "jira": "JIRA"}
        jira_down = any(s.startswith("JIRA") for s in down)
        for n, c in self.dcache.items():
            s = service.get(n)
            if not (s == "Gerrit" and "Gerrit" in down
                    or s == "JIRA" and jira_down):
                c.save()
        # (the answers drop only after long: saved even when down)
        for s in ("gerrit", "jira"):
            ResponseCache.of(s).save()

    def add_sources(self, hand=(), comps=(), words=(), jdays=0, gdays=0):
        """The sources of a section being made, not gathered yet, gathered
        now (the rest as gathered last): tickets by hand with their
        subtasks or epic tickets, changes by hand, the open changes of
        components (COMPS), the tickets of words of titles (WORDS), the
        tickets and changes created in the last JDAYS and GDAYS days"""
        tickets = [k for k in hand if TICKET_RE.match(k)
                   and self.tracked.get(k) != "no"]
        nums = [k for k in hand if k.isdigit() and self.tracked.get(k) != "no"]
        if self.o.use_jira and tickets:
            parents = {k: p for k, p in self.jira_children(tickets).items()
                       if k not in tickets and self.tracked.get(k) != "no"}
            for r in self.jira_records([], tickets + sorted(parents),
                                       search=False, parents=parents):
                if self.tickets.get(r["key"], Ticket("")).owned:
                    r["tracked"] = None
                r["assigned"] = r["key"] in self.assigned
                self.jira_apply(r)
        if self.o.use_jira and (words or jdays):
            self.jira_word_search(list(words), jdays)
            self.apply_word_tickets()
        if self.o.use_gerrit and self.me and (nums or comps or gdays):
            after = time.strftime("%Y-%m-%d",
                                  time.gmtime(self.since - 86400))
            found = []

            def search(q):
                try:
                    return [self.change_fields(ch)
                            for ch in self.gerrit().search_all(
                                q, max_results=500,
                                options=["DETAILED_ACCOUNTS"])]
                except Exception as e:
                    warn(f"Gerrit search failed: {e}")
                    return []
            if nums:
                found += [(c, "by hand") for c in search(
                    " OR ".join(f"change:{n}" for n in nums))]
            for comp in comps:
                found += [(c, f"component {comp}") for c in search(
                    f'message:"{comp}" is:open after:{after}')
                    if component_of(c["subject"]) == comp]
            if gdays:
                found += [(c, "Gerrit created")
                          for c in self.search_created(search, gdays)]
            self.tracked_changes += found
            self.fetch_messages([c["num"] for c, _ in found])
            self.do_change_states({c["num"] for c, _ in found})
            self.tracked_items = []
            self.do_tracked_sections()
        self.save_caches()

    def set_waits(self, key, waits):
        """What the ticket KEY waits for set to WAITS ([{of, branches}]):
        nothing asked when that is nothing, or what it was set to before
        (its data kept then, as a Cancel puts it back), else the ticket
        gathered again; whether anything was asked"""
        def canon(ws):
            return repr(sorted((w["of"], tuple(sorted(w["branches"])))
                               for w in ws))
        t = self.tickets.get(key)

        def part():
            """What it is made of now: its state of the branches, its
            "waits for" links and blockers"""
            return (dict(self.backport_state_of.get(key) or {}),
                    [x for x in self.jira_links_raw
                     if x[0] == key and x[4] == "waits for"],
                    [x for x in (t.linked if t else [])
                     if x[0] == "waits for"],
                    [x for x in (t.blockers if t else [])
                     if x[2] == "waits for"])
        kept = self.waits_kept.setdefault(key, {})
        kept[canon(self.backport_of.get(key, []))] = part()
        if waits:
            self.backport_of[key] = waits
        else:
            self.backport_of.pop(key, None)
        known = kept.get(canon(waits))
        if waits and not known:
            self.refresh_ticket(key)
            return True
        # (the former ones out, those known back)
        state, raw, linked, blockers = known or ({}, [], [], [])
        self.backport_state_of.pop(key, None)
        if state:
            self.backport_state_of[key] = state
        self.jira_links_raw = [x for x in self.jira_links_raw
                               if not (x[0] == key and x[4] == "waits for")]
        self.jira_links_raw += raw
        if t:
            t.linked = [x for x in t.linked if x[0] != "waits for"] + linked
            t.blockers = [x for x in t.blockers
                          if x[2] != "waits for"] + blockers
        return False

    def refresh_ticket(self, key):
        """The data of the ticket KEY gathered again, fresh (not from the
        details kept), the rest as gathered last: its JIRA record, its
        changes and their states, its git activity, and the changes to
        review or tracked of it"""
        old = self.tickets.get(key) or Ticket(key)
        t = self.tickets[key] = Ticket(key)
        t.owned, t.tracked = old.owned, old.tracked
        self.jira_links_raw = [x for x in self.jira_links_raw if x[0] != key]
        self.linked_keys = {p for p in self.linked_keys if p[0] != key}
        others = {c["num"] for _, c, _, _ in self.review_items
                  if subject_key(c["subject"]) == key}
        others |= {c["num"] for c, _ in self.tracked_changes
                   if subject_key(c["subject"]) == key}
        mine = [c for c in (self.gerrit_data or ([],))[0]
                if subject_key(c["subject"]) == key]
        nums = set(old.changes) | others | {c["num"] for c in mine}
        # (the details fetched again, but the git ones: they do not change)
        full = {n: c.full for n, c in self.dcache.items()}
        for n, c in self.dcache.items():
            c.full = n != "git"
        try:
            gerrit = self.o.use_gerrit and self.me
            if gerrit:
                for n in nums:
                    self.messages.pop(n, None)
            # In parallel: a scan of the git and report files activity, its
            # JIRA record (if it was fetched: a ticket, not only the ticket
            # of changes tracked), and the messages of its changes
            tmp = Report(self.o)
            tmp.me = self.me

            def scan():
                tmp.local()
                # (only its commits: "<action>: <hash> <subject>")
                evs = (tmp.tickets.get(key) or Ticket(key)).events
                tmp.unpushed_cands = [
                    u for u in tmp.unpushed_cands
                    if any(f": {u[0]} " in e.text for e in evs)]
                if gerrit:
                    tmp.drop_abandoned([key])
                if gerrit and tmp.unpushed_cands:
                    tmp.do_unpushed()
            with ThreadPoolExecutor(3) as pool:
                jobs = [pool.submit(scan)]
                records = (pool.submit(lambda: list(self.jira_records(
                    [key], search=False)))
                    if self.o.use_jira and key in self.jira_done else None)
                if gerrit:
                    jobs.append(pool.submit(self.fetch_messages,
                                            sorted(nums)))
                for j in jobs:
                    j.result()
                records = records.result() if records else []
            for e in (tmp.tickets.get(key) or Ticket(key)).events:
                self.add_event(key, e.ts, e.type, e.text, cid=e.cid)
            for d in (tmp.tickets.get(key) or Ticket(key)).dirs:
                self.add_dir(key, d)
            for name in ("cid_subject", "cid_places", "subjects",
                         "dir_worktrees", "report_texts", "jira_texts",
                         "jira_mentions_of"):
                getattr(self, name).update(getattr(tmp, name))
            self.unpushed |= tmp.unpushed
            self.unpushed_change.update(tmp.unpushed_change)
            self.commit_note.update(tmp.commit_note)
            self.local_from.update(tmp.local_from)
            for r in records:
                r["assigned"] = key in self.assigned
                r["tracked"] = None if old.owned else old.tracked
                self.jira_apply(r)
                # Done now: no longer listed (as the whole gathering drops
                # a done ticket), unless added by hand to one of my
                # sections or with an open change of mine (below)
                if (RESOLVED_RE.match(r["status"])
                        and key not in self.used["hand"]):
                    t.owned, t.tracked = False, None
            # Its changes and their states
            if gerrit:
                for c in mine:
                    # (an open change of mine: the ticket is mine)
                    t.owned = True
                    self.attach_change(key, c)
                self.do_ticket_changes([key])
                nums |= self.tickets[key].changes
                self.do_change_states(nums)
                self.do_outdated_bases(nums)
                self.do_behind_backports(nums)
                self.do_maloo_queue(nums)
                self.review_items = [
                    (max([c["updated"]] + [ts for ts, _ in ev]) if ev
                     else latest, c, reason, ev)
                    for latest, c, reason, ev0 in self.review_items
                    for ev in [self.gerrit_events(c["num"])
                               if c["num"] in others else ev0]]
                self.tracked_items = []
                self.do_tracked_sections()
            waiting = self.refresh_dependents(key, gerrit)
            if gerrit and waiting:
                self.do_ticket_changes(waiting)
            self.do_links()
            self.guess_backports()
        finally:
            for n, c in self.dcache.items():
                c.full = full[n]
            self.save_caches()

    def refresh_dependents(self, key, gerrit):
        """After KEY gathered again, the tickets depending on it: its fresh
        status and summary in their links (JIRA links, sub-tasks, waits for),
        their links to be made again; the tickets waiting for its changes on
        branches returned, their states of them to be searched again"""
        deps = set()
        status = self.jira_status.get(key)
        if status is not None:
            summary = self.jira_summary.get(key, " - ")[3:]
            raw = []
            for x in self.jira_links_raw:
                if x[1] == key and x[0] != key:
                    x = (x[0], key, summary, status, x[4], x[5])
                    deps.add(x[0])
                raw.append(x)
            self.jira_links_raw = raw
        waiting = [y for y, ws in self.backport_of.items()
                   if y != key and y in self.tickets and gerrit
                   and any(w["of"] == key and w["branches"] for w in ws)]
        deps |= set(waiting)
        # (its backport state, as a cause of others, searched again too)
        self.backports.pop(key, None)
        for y in deps:
            t = self.tickets.get(y)
            if t:
                t.linked, t.blockers, t.kids, t.waits_done = [], [], {}, []
        self.linked_keys = {p for p in self.linked_keys if p[0] not in deps}
        return waiting

    def run(self):
        self.gather()
        self.report()
        # The snoozed tickets woken up are no longer ignored
        if self.woken:
            data = ignored_dict(self.ignored_store.data)
            for k in self.woken:
                data.pop(k, None)
            self.ignored_store.data = data
            self.ignored_store.save()
            self.woken_store.data.update(self.woken_by)
            self.woken_store.save()

    def author_of(self, e):
        """The author of an event (None for the local ones, mine)"""
        if e.type.startswith("gerrit"):
            m = re.match(r"\d+ ([^:]+): ", e.text)
        elif e.type == "jira":
            m = re.match(r"([^:]+): ", e.text)
        else:
            return None
        return m.group(1) if m else ""

    def by_me(self, e):
        """Whether an event is mine (the local ones are)"""
        a = self.author_of(e)
        return a is None or a in self.my_names
