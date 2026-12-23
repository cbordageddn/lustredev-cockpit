"""The sections of the todo list and of the report"""

import re
import time

from .common import (
    ANSI_RE, Event, IGNORED_ORIGINS, NEG_VOTE_RE, OPEN_STATES, RESOLVED_RE,
    backport_branches, subject_key, votes_of)


class SectionsMixin:
    def do_review_sections(self, ignored):
        """The sections of the changes to review, by date, those of an
        ignored ticket in IGNORED (made at each report, the ignored tickets
        may change)"""
        self.review_sections = []
        for latest, c, reason, events in self.review_items:
            key = subject_key(c["subject"])
            how = self.ignored_how(key, latest)
            infos = [("Note", reason)] + ([("Ignored", how)] if how else [])
            _, lines = self.change_section(c, events, latest, infos,
                                           grey=how == "muted")
            (ignored.setdefault("To review", []) if how
             else self.review_sections).append((latest, lines))

    def ignored_how(self, key, newest):
        """How a ticket is ignored ("muted", "snoozed..."), or "" when it is
        not, or a snooze is over (something newer than NEWEST then)"""
        ig = self.ignored_tickets.get(key)
        if not ig or (ig["mode"] == "snooze"
                      and newest > ig.get("mark", 0)):
            return ""
        return ("muted" if ig["mode"] == "mute" else
                f"snoozed until something new (after "
                f"{self.fmt(ig.get('mark', 0))})")

    def todo_info(self, key):
        """Where the ticket KEY is in the todo list made last, and why: its
        sections (its main one first; Tracked left out, Urgent last) and its
        reasons there, one line per category ("master: ..."), its Blocked
        line too"""
        secs = [s for s in getattr(self, "ticket_sections", {}).get(key, [])
                if s != "Tracked"]
        if any(subject_key(u["subject"]) == key
               for u in getattr(self, "urgent_items", [])):
            secs.append("Urgent")
        lines = [ANSI_RE.sub("", x)
                 for x in getattr(self, "ticket_lines", {}).get(key, [])]
        out, cur, inside = [], None, False
        for x in lines:
            m = re.match(r"^  (\w[\w ]*):\s*(.*)$", x)
            if m:
                inside = m.group(1) == "Reason"
                if m.group(1) == "Blocked" and m.group(2):
                    out.append("blocked: " + m.group(2))
                cur = None
                continue
            if not inside:
                continue
            m = re.match(r"^    (\S[^:]*):\s+(.*)$", x)
            if m and not x.startswith("     "):
                cur = len(out)
                out.append(f"{m.group(1)}: {m.group(2).strip()}")
            elif cur is not None and x.strip():
                out[cur] += " " + x.strip()
        return ", ".join(dict.fromkeys(secs)), "\n".join(out)

    def todo_kinds(self, key):
        """The sections of the ticket KEY in the todo list (none: ["not in
        the todo list"]) and the kinds of its reasons there: each without
        its numbers and details ("new comment", "unresolved comments",
        "commit not pushed", "waiting for review", "blocked"...)"""
        st, why = self.todo_info(key)
        kinds = []
        for line in why.split("\n"):
            cat, _, rest = line.partition(": ")
            if cat == "blocked":
                kinds.append("blocked")
                continue
            for r in rest.split("; "):
                # (on an old patch set of another change, or a backport of
                # an old one of its master change: by what it is)
                if re.search(r"\bbased on \d+ ps\d+", r):
                    kinds.append("based on an old patch set")
                    continue
                if re.search(r"\bfrom \d+ ps\d+", r):
                    kinds.append("backport to update")
                    continue
                # (one kind for one or several: "unresolved comment")
                r = re.sub(r"\bcomments\b", "comment",
                           re.split(r"[(:]", r)[0])
                words = [w for w in r.split() if not re.search(r"\d", w)]
                while words and words[-1] in ("on", "of", "by", "from"):
                    words.pop()
                if words:
                    kinds.append(" ".join(words))
        return (st.split(", ") if st else ["not in the todo list"],
                list(dict.fromkeys(kinds)))

    def wake_cause(self, key, mark):
        """What woke the snoozed ticket KEY (snoozed at MARK): the first
        thing after it, on the ticket or on one of its changes to review or
        tracked, or its patches not backported: {ts, by}"""
        t = self.tickets.get(key)
        cands = [(e.ts, ("JIRA " if e.type == "jira" else "") + e.text)
                 for e in (t.events if t else []) if e.ts > mark]
        # (their events: of a change to review, then of a tracked one)
        items = ([(c, evs) for _, c, _, evs in self.review_items]
                 + [(c, evs) for _, c, evs, _ in self.tracked_items])
        for c, evs in items:
            if subject_key(c["subject"]) == key:
                cands += [(ts, f"{c['num']} {text}")
                          for ts, text in evs if ts > mark]
        cands += [(x[0], f"patch not backported: {x[2]}")
                  for x in self.backport_items
                  if subject_key(x[2]) == key and x[0] > mark]
        if not cands:
            return {"ts": mark, "by": "something new"}
        ts, text = min(cands)
        if len(text) > 100:
            text = text[:100] + "..."
        return {"ts": ts, "by": f"{text} ({self.fmt(ts)})"}

    def newest_of(self, key):
        """The epoch of the newest event of a ticket, or of its changes to
        review or tracked"""
        t = self.tickets.get(key)
        return max(([e.ts for e in t.events] if t else [])
                   + [latest for latest, c, _, _ in self.review_items
                      + self.tracked_items
                      if subject_key(c["subject"]) == key]
                   + [x[0] for x in self.backport_items
                      if subject_key(x[2]) == key], default=0)

    def do_tracked_sections(self):
        """The sections of the changes tracked, not shown elsewhere"""
        # (those shown in the main sections too: my sections take them,
        # but not the Ignored one)
        shown = {c["num"] for _, c, _, _ in self.review_items}
        shown |= set(self.mention_gerrit)
        shown |= {n for t in self.tickets.values() if t.owned
                  for n in t.changes}
        self.shown_changes = shown
        # (every reason of each: the page's sections chosen by them)
        hows = {}
        for c, how in self.tracked_changes:
            num = c["num"]
            if (self.tracked.get(num) == "no"
                    or not self.concerns(c["subject"])):
                continue
            hs = hows.setdefault(num, (c, []))[1]
            if how not in hs:
                hs.append(how)
        for num, (c, hs) in hows.items():
            events = self.gerrit_events(num)
            latest = max((ts for ts, _ in events), default=0)
            self.tracked_items.append((latest, c, events, tuple(hs)))

    def urgent_section_list(self):
        """The sections of the urgent changes: the most pressing first (the
        sort key growing with the rank); those of a ticket with a card in
        another section as that card, with why they are urgent"""
        out = []
        cards = getattr(self, "ticket_lines", {})
        secs_of = getattr(self, "ticket_sections", {})
        by_key = {}
        for i, u in enumerate(sorted(self.urgent_items,
                                     key=lambda u: (u["rank"], -u["ts"],
                                                    u["num"]))):
            if not self.concerns(u["subject"]):
                continue
            key = subject_key(u["subject"])
            if key in cards:
                if key not in by_key:
                    by_key[key] = (i, [])
                by_key[key][1].append(u)
                continue
            status = u["status"] or self.change_status_line(u["num"])
            # (with the sections its ticket is in, first)
            secs = getattr(self, "ticket_sections", {}).get(
                subject_key(u["subject"]))
            if secs:
                status = f"[{', '.join(secs)}] " + (status or "")
            infos = [("Why", u["why"]), ("Branch", u["branch"])]
            if status:
                infos.append(("Status", status))
            if u["whose"]:
                infos.append(("Waits on", u["whose"]))
            if u["action"]:
                infos.append(("Action", self.color("1;31", u["action"])))
            links = ([(f"gerrit-{u['branch']}", u["url"])] if u["url"]
                     else [])
            # (the first one with the latest key: listed first on the page,
            # last in the terminal)
            out.append((-i, self.render(f"## {u['subject']} [{u['owner']}]",
                                        infos, links, [])))
        for key, (i, us) in by_key.items():
            lines = list(cards[key])
            extra = []
            whys = list(dict.fromkeys(u["why"] for u in us if u["why"]))
            if whys:
                self.wrap(extra, f"  {'Why:':<11}", 13, ", ".join(whys))
            self.wrap(extra, f"  {'Urgent:':<11}", 13, "; ".join(
                f"{u['num']} ({u['branch']})"
                + (f": {u['action']}" if u["action"] else "")
                + (f" [waits on {u['whose']}]" if u["whose"] else "")
                for u in us))
            self.wrap(extra, f"  {'In:':<11}", 13,
                      ", ".join(secs_of.get(key, [])))
            # (after its title)
            at = next((j for j, x in enumerate(lines)
                       if j and x.startswith("  ")
                       and not x.startswith("   ")), len(lines))
            out.append((-i, lines[:at] + extra + lines[at:]))
        return out

    def backport_item_sections(self, ignored):
        """The sections of the patches not backported (or in review), those
        of an ignored ticket in IGNORED"""
        self.backport_sections, self.backport_review_sections = [], []
        # One entry per patch, with the branches it is missing on
        merged = {}
        for ct, opened, subject, infos, links, bname in self.backport_items:
            k = (ct, opened, subject)
            if k not in merged:
                merged[k] = (list(infos), links, [])
            m = merged[k]
            m[0].extend(i for i in infos if i not in m[0])
            if bname not in m[2]:
                m[2].append(bname)
        for (ct, opened, subject), (infos, links, bnames) in merged.items():
            infos = infos[:1] + [("Branches", ", ".join(bnames))] + infos[1:]
            how = self.ignored_how(subject_key(subject), ct)
            title = (self.color("1;2", subject) if how == "muted"
                     else subject)
            lines = self.render(f"## {title}", list(infos)
                                + ([("Ignored", how)] if how else []),
                                links, [])
            if how:
                ignored.setdefault("Waiting for others" if opened
                                   else "Not backported", []).append(
                    (ct, lines))
            else:
                (self.backport_review_sections if opened
                 else self.backport_sections).append((ct, lines))

    def tracked_change_sections(self, ignored):
        """The sections of the changes tracked, those of an ignored ticket
        in IGNORED (made at each report, the ignored tickets may change)"""
        for latest, c, events, how in self.tracked_items:
            ign = self.ignored_how(subject_key(c["subject"]), latest)
            # (shown in a main section: in Ignored by it)
            if ign and c["num"] in getattr(self, "shown_changes", ()):
                continue
            _, lines = self.change_section(
                c, events, latest,
                [("Tracked", ", ".join(dict.fromkeys(
                    self.tracked_why(h, c["num"]) for h in how))
                  + f" [{c['num']}]")]
                + ([("Ignored", ign)] if ign else []), grey=ign == "muted")
            (ignored.setdefault("Tracked", []) if ign
             else self.tracked_sections).append((latest, lines))

    def down_text(self):
        """The services not reached: their errors, and the date of the data
        kept from before used ("" if none)"""
        return "; ".join(
            f"error from {s}: {err}, "
            + (f"cache from {self.fmt(oldest)}" if oldest else "no cache")
            for s, (err, oldest) in sorted(self.fallback.down.items()))

    def report(self):
        o = self.o
        report = self.report_mode
        if report:
            since = (f"{self.fmt(self.since)} -> " if o.days >= 0
                     else "up to ")
            title = (f"# Report: {since}{self.fmt(self.now)} "
                     f"({self.period()})"
                     + (f" for {o.ticket}" if o.ticket else ""))
        else:
            since = (f"since {self.fmt(self.since)} ({self.period()})"
                     if o.days >= 0 else f"with {self.period()}")
            title = (f"# Todo report {self.fmt(self.now)} {since}"
                     + (f", for {o.ticket}" if o.ticket else ""))
        down = self.down_text()
        print(self.color("1;4;34", title)
              + (" " + self.color("1;31", f"({down})") if down else ""))
        keys = [k for k, t in self.tickets.items() if t.owned or t.tracked]
        if o.ticket:
            keys = [o.ticket] if o.ticket in self.tickets else []
        print()
        if report and not o.ticket:
            self.summary()

        sections, waiting, blocked, backport_wait = [], [], [], []
        # The report's sections: my tickets, and the others' I worked on
        mine_sections, contrib_sections, others_sections = [], [], []
        # The ignored tickets, by the section they would be in
        ignored = {}
        self.tracked_sections = []
        if not report:
            if self.o.use_gerrit and self.me:
                self.do_review_sections(ignored)
            self.tracked_change_sections(ignored)
            self.backport_item_sections(ignored)
        # The negative votes replaced since by positive ones, not red
        self.replaced = {x[2] for t in self.tickets.values()
                         for ch, evs in t.chans.items() for x in evs
                         if self.vote_replaced(t, ch, x)}
        for key in keys:
            t = self.tickets[key]
            latest = t.last_ts
            # No activity to show, and no update in the period either; in the
            # report, no activity in the period (in the todo list, a ticket
            # added by hand to one of my sections, or one of its subtasks
            # or of its epic, kept: asked for)
            period = [e for e in t.events if e.ts >= self.since]
            asked = not report and not t.owned and (
                t.tracked == "by hand"
                or (t.tracked or "").startswith("in "))
            if key != o.ticket and not asked and (
                    not period if report
                    else not t.events and max(latest, t.updated)
                    < self.since):
                continue
            if report:
                latest = max(e.ts for e in period) if period else latest
            summary = self.jira_summary.get(key, "")
            status = self.jira_status.get(key, "")
            # An ignored ticket: only its title and status; snoozed, it is
            # considered again when it has something new
            ig = None if report else self.ignored_tickets.get(key)
            how = ""
            # (its newest as when snoozed: its changes to review and
            # tracked too, something new on one waking it with them)
            if ig:
                how = self.ignored_how(key, self.newest_of(key))
                if not how:
                    self.woken.append(key)
                    self.woken_by[key] = self.wake_cause(
                        key, ig.get("mark", 0))
                    self.woken_info[key] = self.woken_by[key]

            def put(dest, origin, *item):
                """The section of the ticket in DEST, or in the ignored
                ones by its ORIGIN; in the report, mine or the others' I
                worked on in the period"""
                if report:
                    # (mine with nothing of mine in the period: apart)
                    if t.owned and any(self.by_me(e) for e in period):
                        mine_sections.append((latest, item[1]))
                    elif t.owned:
                        others_sections.append((latest, item[1]))
                    elif any(self.by_me(e) for e in period):
                        contrib_sections.append((latest, item[1]))
                    return
                if not how:
                    dest.append(item)
                    return
                title = f"{key}{summary}"
                ignored.setdefault(origin, []).append((latest, self.render(
                    "## " + (self.color("1;2", title) if how == "muted"
                             else title),
                    self.ticket_infos(key)
                    + [("Ignored", how),
                       ("Last", self.fmt(latest) if latest else "")],
                    [], [])))

            # The JIRA events of an LU ticket are counted as master's
            def branch(e):
                if e.type == "jira":
                    return "master" if key.startswith("LU-") else ""
                return (re.sub(r"^[a-z]*-", "", e.type, count=1)
                        if "-" in e.type else "")
            # A resolved ticket with no open change on master: nothing left
            # to do there, its master activity is not shown but its merged
            # changes, nor counted
            master_done = (RESOLVED_RE.match(status)
                           and not any(typ == "gerrit-master"
                                       and "[NEW" in text
                                       for typ, text in t.gerrit_links))
            events = [e for e in t.events
                      if not (master_done and branch(e) == "master"
                              and not re.match(r"^\d+ merged$", e.text))]
            # Its last activity: its newest event shown
            if not report:
                latest = max((e.ts for e in events), default=0)

            # Waiting for others, not a todo, when I spoke last in the
            # ticket and in each of its changes; else the others' last words
            # in each show why it is a todo
            # The ignored events do not count: the one before them does
            waits = None
            mine_ts, hl, ign = 0, [], []
            # Why it needs my action, shown in that section
            reasons = []
            # Why it waits: where I spoke last, by channel
            answered = {}
            # The tickets it waits for that are mine and still to do: their
            # changes are handled in their own sections, not here
            later = self.handled_elsewhere(key)

            def elsewhere(n):
                return self.change_ticket(n) in later
            # Marked as handled: what came before the mark asks nothing
            mark = self.handled.get(key, 0)
            for ch, evs in t.chans.items():
                if ch != "jira" and elsewhere(ch):
                    continue
                kept = []
                for i, x in enumerate(evs):
                    if x[0] <= mark or self.vote_replaced(t, ch, x):
                        continue
                    # A bot's message asks nothing of me but with comments
                    # still unresolved or a negative vote
                    if ((ch, x[0]) in self.bot_events
                            and not self.has_unresolved(x[2])
                            and not NEG_VOTE_RE.search(x[2].text)):
                        continue
                    (ign if self.ev_key(key, x[2]) in self.ignored
                     else kept).append((x[0], i, x))
                if not kept:
                    continue
                kept.sort()
                ts, by, ev = kept[-1][2]
                # A JIRA edit of mine answers a change, not a comment: when
                # the last of someone else since my last comment is one, it
                # is not answered
                if ch == "jira" and by in self.my_names and re.search(
                        r"(^|: )edit:", ev.text):
                    for x in reversed(kept):
                        xb, xe = x[2][1], x[2][2]
                        if xb in self.my_names:
                            if re.search(r"(^|: )edit:", xe.text):
                                continue
                            break
                        if re.search(r"(^|: )comment:", xe.text):
                            ts, by, ev = x[2]
                        break
                if master_done and branch(ev) == "master":
                    continue
                if by in self.my_names:
                    mine_ts = max(mine_ts, ts)
                    if waits is None:
                        waits = True
                    answered[ch] = (by, ts)
                else:
                    waits = False
                    hl.append(ev)
                    where = "JIRA" if ch == "jira" else self.change_name(ch)
                    neg = [lb for lb, v in votes_of(ev.text) if v < 0]
                    what = ("negative vote" if neg
                            and not re.search(r": comment ", ev.text)
                            and (ch == "jira"
                                 or self.vote_stands(ch, by, neg))
                            else "new comment")
                    reasons.append(f"{what} on {where} ({by}, "
                                   f"{self.fmt(ts)})")
            # The links of a ticket are its linked tickets, by relation; its
            # JIRA and Gerrit URLs are in the headers of its activity
            links = [(f"@{rel}" if rel else "", text)
                     for rel, text in t.linked]
            ign = [x[2][2] for x in ign if x[2][2] in events]
            # An open change with unresolved comments is a todo, whoever
            # spoke last, unless that count is ignored, or the messages
            # starting those threads are
            for n in t.changes:
                st = self.change_state.get(n, ("", 0))
                if elsewhere(n):
                    continue
                left = st[1] - self.ignored_threads(key, n, t.events, mark)
                if (st[0] in OPEN_STATES and left > 0
                        and f"{key}|{n} {st[1]} unresolved"
                        not in self.ignored):
                    waits = False
                    d = self.unresolved_defects.get(n, 0)
                    reasons.append(
                        f"{left} unresolved comment"
                        f"{'s' if left > 1 else ''}"
                        + (f" ({d} defect{'s' if d > 1 else ''})"
                           if d else "")
                        + f" on {self.change_name(n)}")
            # A negative vote of CI standing on an open change (not being
            # retested), whatever was said since: a comment does not lift it
            for n in sorted(t.changes):
                st = self.change_state.get(n, ("", 0, {}))
                if (elsewhere(n) or st[0] not in OPEN_STATES
                        or self.retesting(n)):
                    continue
                where = self.change_name(n)
                for v, by in st[2].get("Verified", []):
                    if v >= 0 or by not in ("Maloo", "jenkins") or any(
                            r.startswith(f"negative vote on {where} ")
                            for r in reasons):
                        continue
                    ev = max((e for e in t.events
                              if e.text.startswith(f"{n} {by}: ")
                              and "Verified-" in e.text),
                             key=lambda e: e.ts, default=None)
                    if ev and (ev.ts <= mark
                               or self.ev_key(key, ev) in self.ignored):
                        continue
                    waits = False
                    if ev:
                        hl.append(ev)
                    reasons.append(f"negative vote on {where} ({by}"
                                   + (f", {self.fmt(ev.ts)})" if ev
                                      else ")"))
            # An enforced test failed on an open change, before Maloo votes
            # against it (not passed since, nor being run again)
            for n in sorted(t.changes):
                if elsewhere(n):
                    continue
                failed = self.test_failed(n)
                if not failed:
                    continue
                ev = max((e for e in t.events
                          if e.text.startswith(f"{n} ")
                          and "Failed enforced" in e.text),
                         key=lambda e: e.ts, default=None)
                if ev and (ev.ts <= mark
                           or self.ev_key(key, ev) in self.ignored):
                    continue
                waits = False
                if ev:
                    hl.append(ev)
                reasons.append(
                    f"enforced test failed on {self.change_name(n)}: "
                    + ", ".join(f + (f" ({x[1]})" if x[1] else "")
                                for f, x in sorted(failed.items()))
                    + ", Maloo has not voted yet")
            # A red note, or a commit not pushed (and not ignored): it needs
            # my action, whatever else
            # An open ticket with nothing in progress on Gerrit: it needs
            # starting
            started = any(self.change_state.get(n, ("",))[0]
                          in OPEN_STATES
                          for n in t.changes)
            forced_by = []
            # Someone else's patch on a ticket assigned to me: in progress,
            # and me to review it
            others = (self.others_open.get(key, [])
                      if key in self.assigned else [])
            for c in others:
                pe = self.change_people.get(c["num"])
                if pe and self.me not in pe[2]:
                    forced_by.append(f"{c['num']} ({c['branch']}) pushed by "
                                     f"{c['owner']}: add me as a reviewer")
            if others and status in ("Open", "To Do", "Reopened", "New"):
                forced_by.append(
                    ", ".join(f"{c['num']} ({c['branch']})" for c in others)
                    + f" pushed by {others[0]['owner']}: set the status to "
                    '"In Progress"')
            # (unless it waits for other tickets)
            if (status in ("Open", "To Do", "Reopened", "New")
                    and not started and not t.blockers and not others
                    and not (t.kids and not any(t.kids.values()))):
                # (its patches all merged: done, but not resolved)
                merged = [n for n in t.changes
                          if self.change_state.get(n, ("",))[0] == "merged"]
                forced_by.append(
                    f"{status}, its patches merged: to resolve" if merged
                    else f"{status}, nothing in review: to start")
            if any(n.get("red") for n in self.notes.get(key, [])):
                forced_by.append("red note")
            unpushed = [e for e in events if self.is_unpushed(e)
                        and e.ts > mark
                        and self.ev_key(key, e) not in self.ignored
                        and re.sub(r"^subject:", "", self.cid_subject.get(
                            e.cid, e.cid)).split(" ")[0] not in later]
            # (those of a change on Gerrit: with it, by its branch)
            loose = []
            for e in unpushed:
                h = re.search(r": ([0-9a-f]+) ", e.text).group(1)
                uc = self.unpushed_change.get(h)
                if uc:
                    forced_by.append(f"{self.change_name(uc[0])} commit not "
                                     f"pushed ({h}, {uc[1]})")
                else:
                    loose.append(e)
            if loose:
                forced_by.append(f"{len(loose)} commit"
                                 f"{'s' if len(loose) > 1 else ''}"
                                 " not pushed")
            # One of them a backport from an old patch set of its master
            # change
            for e in unpushed:
                h = re.search(r": ([0-9a-f]+) ", e.text).group(1)
                bb = self.behind_local.get(h)
                if bb:
                    forced_by.append(
                        f"commit {h} ({e.type[len('git-'):] or 'git'}) from "
                        f"{bb[0]} ps{bb[1]} (now ps{bb[2]}): Lustre-commit "
                        "to update")
            # The bots' notices on the current patch set of a change of mine
            # (unless ignored)
            for n in sorted(t.changes):
                if elsewhere(n):
                    continue
                ign_ts = [e.ts for e in t.events
                          if e.text.startswith(f"{n} ")
                          and self.ev_key(key, e) in self.ignored]
                for ts, what in self.notices(n):
                    if ts > mark and not any(abs(ts - i) <= 2
                                             for i in ign_ts):
                        forced_by.append(f"{self.change_name(n)} {what}")
            # A change of mine on an old patch set of another one, not
            # applying on its current one (or not known), or whose code
            # changed there in files it changes too, unless ignored
            for n in sorted(t.changes):
                ob = None if elsewhere(n) else self.outdated_base.get(n)
                said, act = self.outdated_text(ob) if ob else ("", "")
                if (act and f"{key}|{n} based on {ob[0]} ps{ob[1]}"
                        not in self.ignored):
                    forced_by.append(
                        f"{self.change_name(n)} based on {ob[0]} "
                        f"ps{ob[1]} (now ps{ob[2]}): {said}")
            # A backport from an old patch set of its master change
            for n in sorted(t.changes):
                bb = None if elsewhere(n) else self.behind_backport.get(n)
                if bb:
                    forced_by.append(
                        f"{self.change_name(n)} from {bb[0]} ps{bb[1]} "
                        f"(now ps{bb[2]}): backport to update")
            # A change of mine ready, but with too few reviewers
            for n in t.changes:
                miss = 0 if elsewhere(n) else self.reviewers_missing(n)
                if miss:
                    forced_by.append(
                        f"{self.change_name(n)} ready: {miss} reviewer"
                        f"{'s' if miss > 1 else ''} to add")
            forced = bool(forced_by)
            reasons += forced_by
            # Waiting for the changes of other tickets: it needs my action
            # when one is missing, or when all are merged (to be resolved)
            head = self.ticket_infos(key)
            # Woken from a snooze: by what, until I acted on it since (or
            # marked it handled)
            wk = self.woken_info.get(key)
            if (wk and not how and wk["ts"] > mark
                    and not any(e.ts > wk["ts"] and self.by_me(e)
                                for e in t.events)):
                head.append(("Woken", f"by {wk['by']}"))
            if report:
                head.append(("Period", self.period_outcome(period)))
                head.append(("Recap", self.period_recap(t, period)))
            bst = self.backport_state_of.get(key)
            states = []
            # (the changes waited for still in review: blocked by them)
            in_review = [f"{of} on {b}" for of, st in (bst or {}).items()
                         for b, v in st.items() if v == "open"]
            if bst:
                words = {"merged": self.color("32", "merged"),
                         "open": "in review",
                         "missing": self.color("31", "nothing pushed")}
                states = [v for st in bst.values() for v in st.values()]
                for of, st in bst.items():
                    head.append(("Waits for", f"{of}: " + ", ".join(
                        f"{b} {words[v]}" for b, v in st.items())))
                if all(v == "merged" for v in states):
                    head.append(("Waits for", self.color(
                        "31", "→ all merged: resolve it")))
                if ("missing" in states
                        or all(v == "merged" for v in states)):
                    forced = True
                    reasons.append(
                        "waited-for changes all merged: to resolve"
                        if all(v == "merged" for v in states) else
                        "waits for " + ", ".join(
                            f"{of} on {b}" for of, st in bst.items()
                            for b, v in st.items() if v == "missing")
                        + ": nothing pushed")
            # Its sub-tasks all done: it is to be resolved
            if t.kids and not any(t.kids.values()):
                reasons.append(f"its {len(t.kids)} sub-task"
                               f"{'s' if len(t.kids) > 1 else ''} done: "
                               "to resolve")
                forced = True
            if t.waits_done:
                reasons.append(", ".join(t.waits_done) + " waited for, "
                               "done: to handle")
                forced = True
            # In review, but with nothing in review: what it waits for is to
            # be set
            # (a blocking ticket, or a backport in review of a cause, are)
            if (status == "In Review" and not started
                    and "open" not in states and not t.blockers
                    and not t.waits_done
                    and not any("backport is in review" in text
                                for _, text in t.linked)):
                reasons.append("In Review, but waits for nothing: set what "
                               "it waits for")
                forced = True
            if forced:
                waits = False
            # Handled, with nothing since: waiting
            elif mark and waits is None:
                waits = True
                mine_ts = max(mine_ts, mark)
            if mark:
                head.append(("Handled", f"what came before "
                             f"{self.fmt(mark)} asks nothing"))
            # Waiting for other tickets, unless someone is to be answered:
            # the unresolved ones it depends on, is blocked or implemented by
            # Tracked, not mine: listed apart
            # Someone mentioned me on a ticket not mine (not assigned to me
            # either: a ticket of mine follows its own rules, even done),
            # with nothing done by me on it since (a comment, a status
            # change, an edit)
            mention = (None if t.owned or self.jira_people.get(
                key, ("",))[0] in self.my_names
                else self.mention_jira.get(key))
            if mention and any(e.type == "jira" and self.by_me(e)
                               and e.ts > mention[1] for e in t.events):
                mention = None
            # (nor on a ticket done, nor before its mark of handled)
            if mention and (RESOLVED_RE.match(status)
                            or mention[1] <= mark):
                mention = None
            # (once its mention ignored, tracked: the mention can be
            # considered again there)
            if t.tracked == "mentioned" and not mention:
                continue
            mev = mention and next(
                (e for e in t.events if e.type == "jira"
                 and abs(e.ts - mention[1]) <= 2), None)
            if mention and not (mev and self.ev_key(key, mev)
                                in self.ignored):
                assignee = (self.jira_people.get(key, ("",))[0]
                            or "unassigned")
                put(sections, "Need my action", latest, self.render(
                    f"## {key}{summary} [{assignee}]",
                    head + self.reason_infos(
                        [f"mentioned by {mention[0]} on JIRA "
                         f"({self.fmt(mention[1])}): to answer"], "1;31")
                    + [("Last", self.fmt(latest) if latest else "")],
                    links, events, [mev] if mev else [], ign=ign))
                continue
            # (its reasons: all of them, for my sections)
            whys = ", ".join(dict.fromkeys(
                self.tracked_why(w) for w in ([t.tracked] if t.tracked
                                              else []) + t.also))
            if not t.owned and t.tracked:
                put(self.tracked_sections, "Tracked", latest, self.render(
                     f"## {key}{summary}",
                     head
                     + [("Tracked", f"{whys} [{key}]"),
                        ("Last", self.fmt(latest) if latest else "")],
                     links, events, hl, ign=ign))
                continue
            # One of mine tracked too: a copy for my sections, as it is in
            # its own section
            # (not when ignored: in Ignored once)
            if t.owned and t.also and not report and not how:
                put(self.tracked_sections, "Tracked", latest, self.render(
                     f"## {key}{summary}",
                     head
                     + [("Tracked", f"{whys} [{key}]"),
                        ("Last", self.fmt(latest) if latest else "")],
                     links, events, hl, ign=ign))
            if (t.blockers or later or in_review) and not forced:
                by = ", ".join(
                    [f"{rel} {k}" + (f" [{st}]" if st else "")
                     for k, st, rel in t.blockers]
                    + [f"waits for {k} [{self.jira_status.get(k, '?')}]"
                       for k in sorted(later)
                       if k not in {b[0] for b in t.blockers}]
                    + ([f"waits for {', '.join(in_review)} [in review]"]
                       if in_review else []))
                # (but someone to answer, on JIRA or on a change: it needs
                # my action, blocked all the same)
                if not any(r.startswith("new comment on ") for r in reasons):
                    put(blocked, "Waiting for other tickets", latest,
                        self.render(
                            f"## {key}{summary}",
                            head + [("Blocked", self.color("31", by)),
                                    ("Last", self.fmt(latest) if latest
                                     else "")],
                            links, events, hl, ign=ign))
                    continue
                head.append(("Blocked", self.color("31", by)))
            # Resolved, done on master, and nothing to answer: only waiting
            # for the review of its backports
            backports = [text for typ, text in t.gerrit_links
                         if typ != "gerrit-master" and "[NEW" in text]
            if (waits is not False and master_done
                    and backports):
                put(backport_wait, "Waiting for others",
                    max(mine_ts, latest), self.render(
                        f"## {key}{summary}",
                        head + self.wait_reason(t, answered, True)
                        + [("Last", f"{self.fmt(mine_ts)} (my answer)"
                            if mine_ts else self.fmt(latest))],
                        links, events, ign=ign))
                continue
            if waits:
                put(waiting, "Waiting for others", mine_ts,
                    self.render(
                        f"## {key}{summary}",
                        head + self.wait_reason(t, answered)
                        + [("Last", f"{self.fmt(mine_ts)} (my answer)")],
                        links, events, ign=ign))
                continue
            if not reasons:
                reasons.append("nothing said by me yet" if waits is None
                               else "to handle")
            head += self.reason_infos(reasons, "1;31")
            put(sections, "Need my action", latest, self.render(
                f"## {key}{summary}",
                head + [("Last", self.fmt(latest) if latest else "")], links,
                events, hl, ign=ign))

        # The changes of others where someone mentioned me, with no answer
        mine = {n for t in self.tickets.values() if t.owned
                for n in t.changes}
        for num, (c, by, ts) in sorted(self.mention_gerrit.items()):
            if num in mine or not self.concerns(c["subject"]):
                continue
            events = self.gerrit_events(num)
            gtype = f"gerrit-{c['branch']}"
            if any(abs(e_ts - ts) <= 2 and self.ev_key(
                    subject_key(c["subject"]),
                    Event(e_ts, gtype, f"{num} {text}")) in self.ignored
                    for e_ts, text in events):
                continue
            latest = events[0][0] if events else ts
            _, lines = self.change_section(
                c, events, latest,
                self.reason_infos([f"mentioned by {by} on {num} "
                                   f"({self.fmt(ts)}): to answer"], "1;31"),
                hl_ts=[ts])
            sections.append((latest, lines))

        def block(title, items, empty, blank=True):
            """A section of the report; with a TICKET, only if it has
            anything"""
            if o.ticket and not items:
                return
            self.heading(f"{title} ({len(items)})")
            print()
            if items:
                self.print_sorted(items)
            else:
                print(empty)
                if blank:
                    print()

        def ignored_block(ignored):
            """The ignored tickets, in subsections by the section they would
            be in, the most important first on the page, last else"""
            order = [n for n in IGNORED_ORIGINS if n in ignored]
            if o.serve is None:
                order.reverse()
            self.heading(f"# Ignored "
                         f"({sum(len(v) for v in ignored.values())})")
            print()
            for n in order:
                self.heading(f"### {n} ({len(ignored[n])})")
                print()
                self.print_sorted(ignored[n])

        # The sections: in the report, mine, my reviews and my other
        # contributions; in the todo list the most important last, or first
        # with --serve
        gerrit = o.use_gerrit and self.me
        blocks = []
        if report:
            blocks.append(lambda: block("# My tickets", mine_sections,
                                        "Nothing done on my tickets."))
            if o.use_gerrit and self.me:
                blocks.append(lambda: block(
                    f"# Reviews ({self.me})", self.report_review_sections(),
                    "No review."))
            blocks.append(lambda: block("# Other contributions",
                                        contrib_sections, "None."))
            if others_sections:
                blocks.append(lambda: block(
                    "# My tickets, activity of others only",
                    others_sections, ""))
        else:
            if ignored:
                blocks.append(lambda: ignored_block(ignored))
            # (always: its title holds the button to track one more)
            blocks.append(lambda: block("# Tracked", self.tracked_sections,
                                        "Nothing tracked."))
            if gerrit:
                blocks.append(lambda: block("# To review",
                                            self.review_sections,
                                            "Nothing to review."))
                blocks.append(lambda: block(
                    "# Not backported", self.backport_sections,
                    "Everything is backported to "
                    + ", ".join(backport_branches(o)) + "."))
            if blocked:
                blocks.append(lambda: block("# Waiting for other tickets",
                                            blocked, ""))
            waiting_all = waiting + backport_wait + (
                self.backport_review_sections if gerrit else [])
            if waiting_all:
                blocks.append(lambda: block("# Waiting for others",
                                            waiting_all, ""))
            # The sections the tickets are in, for the urgent changes, and
            # their cards (of a section but Ignored if any)
            self.ticket_sections, self.ticket_lines = {}, {}
            for name, items in ([("Need my action", sections),
                                 ("Waiting for others",
                                  waiting_all),
                                 ("Waiting for other tickets", blocked),
                                 ("To review", self.review_sections),
                                 ("Not backported", self.backport_sections),
                                 ("Tracked", self.tracked_sections)]
                                + [("Ignored", v) for v in ignored.values()]):
                for _, lines in items:
                    k = subject_key(ANSI_RE.sub("", lines[0])[3:]
                                    .split(" ")[0])
                    secs = self.ticket_sections.setdefault(k, [])
                    if name not in secs:
                        secs.append(name)
                    if k not in self.ticket_lines or (
                            secs[0] == "Ignored" and name != "Ignored"):
                        self.ticket_lines[k] = lines
            # (next to what needs my action)
            if gerrit:
                blocks.append(lambda: block("# Urgent",
                                            self.urgent_section_list(),
                                            "Nothing urgent."))
            blocks.append(lambda: block("# Need my action",
                                        sections, "Nothing needs my action.",
                                        False))
            if o.serve is not None:
                blocks.reverse()
        for b in blocks:
            b()
        if o.ticket and not (sections or waiting or blocked or ignored
                             or self.review_sections or self.backport_sections
                             or self.backport_review_sections or backport_wait
                             or mine_sections or contrib_sections
                             or others_sections):
            print(f"Nothing found for {o.ticket}.")

    def period_recap(self, t, period):
        """The numbers of what I did on the ticket T in the report's
        period, in all then by branch (of the changes and commits): patch
        sets pushed, days worked on it (with an activity of mine), comments
        of others resolved by me, comments of mine and of others:
        [(name, text)], the totals first ("all", or the branch alone)"""
        mine = [e for e in period if self.by_me(e)]

        def n(count, what, plural=None):
            return f"{count} {what if count == 1 else plural or what + 's'}"

        def day(e):
            return time.strftime("%Y-%m-%d", time.localtime(e.ts))

        def line(evs, comments):
            return " \u00b7 ".join([
                n(sum(": push: patch set " in e.text for e in evs),
                  "patch set"),
                n(len({day(e) for e in evs}), "day") + " worked",
                n(sum(x[1] for x in comments), "comment") + " resolved",
                n(sum(x[0] for x in comments), "comment") + " of mine",
                n(sum(x[2] for x in comments), "comment") + " of others"])

        def branch_of(num):
            return (self.change_branch.get(num)
                    or (self.change_people.get(num) or ("", ""))[1])
        by_branch = {}
        for e in mine:
            m = re.match(r"^(?:gerrit|git)-(.+)$", e.type)
            if m:
                by_branch.setdefault(m.group(1), [[], []])[0].append(e)
        for num in t.changes:
            c = self.period_comments.get(num)
            b = branch_of(num)
            if c and any(c) and b:
                by_branch.setdefault(b, [[], []])[1].append(c)
        allc = [self.period_comments.get(x, (0, 0, 0)) for x in t.changes]
        order = sorted(by_branch, key=lambda b: (b != "master", b))
        out = [] if len(order) == 1 and not any(
            not re.match(r"^(gerrit|git)-", e.type) for e in mine) \
            else [("all", line(mine, allc))]
        out += [(b, line(*by_branch[b])) for b in order]
        return out

    def period_outcome(self, period):
        """What happened to a ticket in the report's period, in short"""
        def n(count, what):
            return f"{count} {what}{'s' if count > 1 else ''}"
        mine = [e for e in period if self.by_me(e)]
        pushes = sum(": push: patch set " in e.text for e in mine)
        replies = sum(bool(re.search(r": (comment|review)[ :]", e.text))
                      for e in mine)
        commits = sum(e.type.startswith("git") for e in mine)
        out = []
        if any(e.type == "jira" and e.text.endswith(": created")
               for e in mine):
            out.append("ticket created")
        if pushes:
            out.append(n(pushes, "patch set") + " pushed")
        if replies:
            out.append(f"{replies} repl{'ies' if replies > 1 else 'y'}")
        if commits:
            out.append(n(commits, "commit"))
        entries = sum(e.type == "report" for e in mine)
        if entries:
            out.append(f"{entries} report entr"
                       f"{'ies' if entries > 1 else 'y'}")
        merged = sorted({e.type.split("-", 1)[1] for e in period
                         if re.match(r"^\d+ merged$", e.text)
                         and "-" in e.type})
        if merged:
            out.append("merged on " + ", ".join(merged))
        moves = [m.group(1) for e in sorted(period, key=lambda e: e.ts)
                 if e.type == "jira"
                 for m in [re.search(r": status: (.*)$", e.text)] if m]
        if moves:
            first, last = moves[0].split(" -> ")[0], moves[-1].split(
                " -> ")[-1]
            out.append(f"status {first} -> {last}")
        others = len(period) - len(mine)
        if others:
            out.append(n(others, "event") + " from others")
        return ", ".join(out)

    def report_review_sections(self):
        """The report's sections of the changes of others I reviewed in the
        period, but those of my tickets"""
        mine = {n for t in self.tickets.values() if t.owned
                for n in t.changes}
        out = []
        for c in self.reviewed_changes:
            if c["num"] in mine or not self.concerns(c["subject"]):
                continue
            events = self.gerrit_events(c["num"])
            if not any(ts >= self.since and text.split(": ")[0]
                       in self.my_names for ts, text in events):
                continue
            latest = max(ts for ts, _ in events if ts >= self.since)
            period = [Event(ts, f"gerrit-{c['branch']}",
                            f"{c['num']} {text}")
                      for ts, text in events if ts >= self.since]
            _, lines = self.change_section(
                c, events, latest,
                [("Period", self.period_outcome(period))])
            out.append((latest, lines))
        return out

    def summary(self):
        """The counts of what I did in the period (the report)"""
        def n(count, what, plural=None):
            return f"{count} {what if count == 1 else plural or what + 's'}"
        out = []

        # JIRA: my own events in the period, without my name
        def own(text):
            who, _, rest = text.partition(": ")
            return rest if who in self.my_names else None
        mine = {k: [x for ts, text in evs if ts >= self.since
                    for x in [own(text)] if x is not None]
                for k, evs in self.jira_done.items()}
        opened = sorted(k for k, evs in mine.items() if "created" in evs)
        closed = sorted(k for k, evs in mine.items() if any(
            RESOLVED_RE.match(x.split(" -> ")[-1]) for x in evs
            if x.startswith("status:")))
        comments = sum(x.startswith("comment:") for evs in mine.values()
                       for x in evs)
        if self.o.use_jira:
            out.append(("JIRA", f"{n(len(opened), 'ticket')} opened, "
                        f"{len(closed)} closed, {n(comments, 'comment')}"))
        # Gerrit: my messages on the changes I worked on
        if self.o.use_gerrit and self.gerrit_data:
            pushed, sets, new, merged = set(), 0, 0, 0
            reviewed, votes, inline = set(), {}, 0
            for c in self.gerrit_data[0] + self.reviewed_changes:
                own = c["owner"] == self.me
                if (own and c["status"] == "MERGED" and c["submitted"]
                        and c["submitted"] >= self.since):
                    merged += 1
                for m in self.messages.get(c["num"], []):
                    if m["author"] != self.me or m["ts"] < self.since:
                        continue
                    first = m["message"].split("\n")[0]
                    up = re.match(r"Uploaded patch set (\d+)", first)
                    if up:
                        pushed.add(c["num"])
                        sets += 1
                        new += up.group(1) == "1"
                        continue
                    if own:
                        continue
                    reviewed.add(c["num"])
                    for v in re.findall(r"Code-Review([+-]\d)", first):
                        votes[v] = votes.get(v, 0) + 1
                    nc = re.search(r"\((\d+) comments?\)", m["message"])
                    inline += int(nc.group(1)) if nc else 0
            out.append(("Pushed", f"{n(sets, 'patch set')} on "
                        f"{n(len(pushed), 'change')} ({new} new), "
                        f"{merged} merged"))
            vs = ", ".join(f"{c} {v}" for v, c in sorted(
                votes.items(), key=lambda x: -int(x[0])))
            out.append(("Reviewed", f"{n(len(reviewed), 'change')}"
                        + (f" (Code-Review {vs})" if vs else "")
                        + f", {n(inline, 'inline comment')}"))
        # Local: the commits and the reports
        kinds, dirs, reports, report_keys = {}, set(), 0, set()
        for t in self.tickets.values():
            for e in t.events:
                if e.ts < self.since:
                    continue
                if e.type == "report":
                    reports += 1
                    report_keys.add(t.key)
                m = re.match(r"(commit(?: \(([^)]*)\))?): ", e.text)
                if e.type.startswith("git") and m:
                    kind = m.group(2) or "commit"
                    kinds[kind] = kinds.get(kind, 0) + 1
                    dirs.update(t.dirs or [t.key])
        if kinds:
            out.append(("Git", ", ".join(
                n(c, k, k + "s" if k != "amend" else "amends")
                for k, c in sorted(kinds.items(), key=lambda x: -x[1]))
                + f" in {n(len(dirs), 'directory', 'directories')}"))
        if reports:
            out.append(("Reports", f"{n(reports, 'entry', 'entries')} in "
                        f"{n(len(report_keys), 'report file')}"))
        if not out:
            return
        self.heading("# Summary")
        print()
        for label, value in out:
            self.wrap_print(f"  {label + ':':<11}", value)
        print()
