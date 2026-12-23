"""The rendering of the sections of the report, as colored text"""

import re

from .common import (
    ANSI_RE, Event, NEG_VOTE_RE, OPEN_STATES, REVIEWERS_NEEDED, TYPE_COLORS,
    coll, vlen)


class RenderMixin:
    def color(self, code, s):
        return f"\033[{code}m{s}\033[0m" if self.o.color else s

    def heading(self, s):
        print(self.color("1;4;34", s))

    @staticmethod
    def outdated_text(ob):
        """What to say of an old base OB (as in outdated_base): (its text
        after "based on ...: ", the action asked, "" for none)"""
        # (no "; ": the parts of a Status line, and of a reason)
        act = ("conflicts, to rebase" if ob[4]
               else "may conflict, not checked" if ob[4] is None else "")
        change = ob[5] if len(ob) > 5 else None
        if not change:
            said = "same code" if change == [] else ""
            return (f"{act} ({said})" if act and said else act or said), act
        names = [f.rsplit("/", 1)[-1] + (" (also here)" if here else "")
                 for f, here in change]
        said = ("code changed in " + ", ".join(names[:3])
                + (f" and {len(names) - 3} more" if len(names) > 3 else "")
                + f", ps{ob[1]}..ps{ob[2]}")
        if act:
            return f"{act} ({said})", act
        if any(here for _, here in change):
            return "check: " + said, "check"
        return said, ""

    def type_str(self, t, short=False, width=None):
        if short:
            t = t.split("-")[0]
        s = f"{t:<{width or self.type_w}}"
        base = t.split("-")[0]
        return (self.color(TYPE_COLORS[base], s)
                if self.o.color and base in TYPE_COLORS else s)

    def wrap(self, out, head, ind, text, sb="", se=""):
        """HEAD (IND columns wide) and TEXT, wrapped at the width with the
        next lines aligned on the start of TEXT; SB and SE around each line"""
        cols = self.o.cols
        avail = cols - ind
        if cols == 0 or avail < 20:
            out.append(head + sb + text + se)
            return
        pad = " " * ind
        line = ""
        printed = False
        for wd in text.split():
            while vlen(wd) > avail:
                if line:
                    out.append(head + sb + line + se)
                    head, line, printed = pad, "", True
                out.append(head + sb + wd[:avail] + se)
                head, printed = pad, True
                wd = wd[avail:]
            if not line:
                line = wd
            elif vlen(line) + 1 + vlen(wd) <= avail:
                line += " " + wd
            else:
                out.append(head + sb + line + se)
                head, line, printed = pad, wd, True
        if line or not printed:
            out.append(head + sb + line + se)

    def render(self, title, infos, links, events, hl=(), ign=()):
        """One section: the title, its (label, value) infos, its
        (type, text) links (type "@<relation>" for a linked ticket, "" for
        a continuation line) and its events, IGN the ignored ones that
        would make it a todo (kept, red on the page, dim otherwise), HL being
        the events whose date is shown in red, kept even past -n. The dates
        of -1/-2 votes and of the unpushed commits are red too, the latter
        also kept past -n. The activity is in parts: JIRA, the report
        files, and Git/Gerrit, where the events of a patch are grouped under
        its subject, then those of a branch in a subsection per branch. In
        the report, only the events of the period."""
        if self.report_mode:
            events = [e for e in events if e.ts >= self.since]
        out = []
        w = self.type_w
        bold = "1"
        if self.o.color:
            self.wrap(out, self.color(bold, "## "), 3, title[3:], "\033[1m",
                      "\033[0m")
        else:
            self.wrap(out, "## ", 3, title[3:])
        # The JIRA URL of the ticket, first
        key = ANSI_RE.sub("", title[3:]).split(" ")[0]
        # (its number of events asked on the page, 0 for all)
        self.events_max = getattr(self, "event_limits", {}).get(
            key, self.o.max_events)
        if self.jira_url.get(key):
            infos = [("Jira", self.jira_url[key])] + list(infos)
        for label, value, *red in infos:
            # (sub-items: a line each, by their name, under the label)
            if isinstance(value, list):
                out.append(f"  {label}:")
                w2 = max(len(n) for n, _ in value) + 2
                for n, v in value:
                    self.wrap(out, f"    {n + ':':<{w2}}", 4 + w2, v)
                continue
            if value:
                self.wrap(out, f"  {label + ':':<11}", 13, value,
                          *(("\033[31m", "\033[0m")
                            if red and red[0] and self.o.color else ()))
        # The notes, in the terminal (the web page shows them its own way)
        if self.o.serve is None:
            for i, n in enumerate(
                    self.notes.get(ANSI_RE.sub("", title[3:]).split(" ")[0],
                                   [])):
                text = f"{n['text']} ({n['date']})"
                self.wrap(out, "  Notes:     " if i == 0 else " " * 13, 13,
                          self.color("31", text) if n.get("red") else text)
        header = False
        indent = 4 + w + 4
        for typ, text in links:
            if typ:
                if not header:
                    out.append("  Links:")
                    header = True
                if typ.startswith("@"):
                    head = f"    {typ[1:]}: "
                    self.wrap(out, head, len(head), text)
                    indent = 6
                else:
                    self.wrap(out, "    " + self.type_str(typ) + "  ",
                              4 + w + 2, text)
                    indent = 4 + w + 4
            else:
                self.wrap(out, " " * indent, indent, text)

        # The activity in parts: JIRA, the report files, then Git/Gerrit,
        # the events of each patch (Change-Id, or subject when two have the
        # same) in a group, the most recently active first
        jira = [e for e in events if e.type == "jira"]
        files = [e for e in events if e.type == "report"]
        patches = {}
        for e in events:
            if e.type not in ("jira", "report"):
                patches.setdefault(
                    self.cid_subject.get(e.cid,
                                         re.sub(r"^subject:", "", e.cid)),
                    []).append(e)
        parts = []
        for name, evs in ((f"Jira: {key}" if self.jira_url.get(key)
                           else "Jira:", jira), ("Files:", files)):
            lines = self.branch_lines(evs, hl, " " * 6, "", set(), ign)
            if lines:
                parts.append((name, lines))
        lines, n = [], 0
        for subject, evs in sorted(patches.items(),
                                   key=lambda p: -max(e.ts for e in p[1])):
            sub = self.branch_lines(evs, hl, " " * 8, subject,
                                    {e.cid for e in evs}, ign)
            if not sub:
                continue
            n += 1
            if not subject:
                # (a change's own section: its events alone)
                lines += [ln[2:] for ln in sub]
            elif self.o.color:
                self.wrap(lines, " " * 6, 6, subject, "\033[1;4m", "\033[0m")
                lines += sub
            else:
                self.wrap(lines, " " * 6, 6, subject)
                lines += sub
        if lines:
            parts.append(("Gerrit:" if not patches.keys() - {""} else
                          f"Git/Gerrit ({n} patch{'es' if n > 1 else ''}):",
                          lines))
        if parts:
            out.append("  Activity:")
            for head, lines in parts:
                out.append("    " + head)
                out += lines
        return out

    def branch_lines(self, events, hl, base, subject="", cid="", ign=()):
        """The lines of EVENTS at the BASE indentation, those of a branch in
        a subsection per branch, master first, the -n limit applying to each,
        with the URLs of the patch CID's changes on it; the commits of the
        patch SUBJECT shown without it"""
        def branch_of(typ):
            return (re.sub(r"^[a-z]*-", "", typ, count=1) if "-" in typ
                    else "")

        out = []
        branches = sorted({branch_of(e.type) for e in events
                           if "-" in e.type}, key=coll, reverse=True)
        if "master" in branches:
            branches.remove("master")
            branches.insert(0, "master")
        sub = ""
        for g in [""] + branches:
            sel = [e for e in events if branch_of(e.type) == g
                   and (("-" in e.type) == bool(g))
                   and not self.old_failure(e)]
            if not sel:
                continue
            part = sorted(sel, key=lambda e: -e.ts)
            limit = getattr(self, "events_max", self.o.max_events)
            if limit:
                part = part[:limit]
            part += [e for e in list(hl) + list(ign)
                     if e in sel and e not in part]
            for e in sel:
                if self.is_unpushed(e) and e not in part:
                    part.append(e)
            # Of each change, the newest message starting a thread still
            # unresolved and not ignored, so as to be ignored in its turn
            nums = {}
            for e in sorted(sel, key=lambda e: -e.ts):
                if self.starts_unresolved(e) and e not in ign:
                    nums.setdefault(e.text.split(" ")[0], []).append(e)
            # (its date red, so it can be ignored on the page); the bots'
            # notices on the current patch set too
            unres = {es[0] for es in nums.values()}
            unres |= {e for e in sel if e not in ign and self.is_notice(e)}
            for es in nums.values():
                if not any(e in part for e in es):
                    part.append(es[0])
            part += [e for e in unres if e not in part]
            part = sorted(dict.fromkeys(part), key=lambda e: -e.ts)
            # Where lines are left out between two shown, "[...]"
            order = sorted(sel, key=lambda e: -e.ts)
            pos = [order.index(e) for e in part]
            if g:
                urls = [u for c in sorted(cid)
                        for u in self.cid_urls.get((c, g), [])]
                places = [p for c in sorted(cid)
                          for p in self.cid_places.get((c, g), [])]
                # (a branch place when its worktree is known too)
                places = [p for p in dict.fromkeys(places)
                          if not (p.startswith("@") and any(
                              q != p and q.endswith(p) for q in places))]
                self.wrap(out, base, len(base),
                          " ".join([self.color("1", g + ":")] + urls
                                   + places))
                sub = "  "
                for u in urls:
                    m = re.search(r"/\+/(\d+)$", u)
                    line = (self.change_status_line(m.group(1)) if m
                            else None)
                    if line:
                        head = (base + sub + "Status: "
                                + (f"{m.group(1)}: " if len(urls) > 1
                                   else ""))
                        self.wrap(out, head, vlen(head), line)
                        rev = self.reviewers_line(m.group(1))
                        if rev:
                            head = base + sub + "Reviewers: "
                            self.wrap(out, head, vlen(head), rev)
            for n, e in enumerate(part):
                if n and pos[n] > pos[n - 1] + 1:
                    out.append(base + sub + "[...]")
                d = self.fmt(e.ts)
                if e in ign and e not in hl and self.o.serve is None:
                    d = self.color("2", d)
                elif (e in hl or e in ign or e in unres
                      or self.is_unpushed(e)
                      or (NEG_VOTE_RE.search(e.text)
                          and e not in self.replaced)):
                    d = self.color("31", d)
                text = e.text
                if (subject and e.type.startswith("git")
                        and text.endswith(" " + subject)):
                    text = text[:-len(subject) - 1]
                # Crossed out when all its comments are resolved
                strike = (("\033[9m", "\033[0m")
                          if self.o.color and self.all_resolved(e) else ())
                # In the report, mine in bold
                if (not strike and self.report_mode and self.o.color
                        and self.by_me(e)):
                    strike = ("\033[1m", "\033[0m")
                label = self.ev_label(e)
                if label and self.o.color:
                    label = self.color(TYPE_COLORS["git"], "git") + "  "
                self.wrap(out, base + sub + d + "  " + label,
                          len(base) + len(sub) + 16 + 2
                          + len(self.ev_label(e)), text, *strike)
            # (how many were left out by the limit)
            left = len(sel) - len(set(part))
            if left > 0:
                out.append(base + sub + f"[{left} more]")
        return out

    def all_resolved(self, e):
        """Whether a Gerrit message published inline comments, all of them
        resolved since"""
        if not e.type.startswith("gerrit-") or "inline comment" not in e.text:
            return False
        num = e.text.split(" ")[0]
        st = self.change_state.get(num)
        if not st or st[0] not in OPEN_STATES:
            return False
        if not st[1]:
            return True
        any_ts = self.unresolved_any_ts.get(num)
        return any_ts is not None and not any(abs(ts - e.ts) <= 2
                                              for ts in any_ts)

    def old_failure(self, e):
        """Whether an event is a failed test, or a retest asked, of a patch
        set no longer the current one"""
        m = re.match(r"(\d+) (?:\S+: )?comment ps(\d+) - (?:Failed enforced"
                     r"|retesting )", e.text)
        if not m:
            return False
        ps = self.change_ps.get(m.group(1))
        return bool(ps) and int(m.group(2)) != ps[0]

    def ignored_threads(self, key, num, events, mark=0):
        """How many unresolved threads of the change NUM ask nothing: those
        starting in a message ignored in the ticket KEY, or before its MARK
        of handled, and those I answered last"""
        ign = [e.ts for e in events if e.text.startswith(f"{num} ")
               and self.ev_key(key, e) in self.ignored]
        answered = self.unresolved_answered.get(num, ())
        return sum(1 for ts in self.unresolved_root_ts.get(num, ())
                   if ts <= mark or any(abs(ts - i) <= 2 for i in ign)
                   or ts in answered)

    def unresolved_event_keys(self, key, num):
        """The keys (as ignored) of the messages of others on the change NUM
        of the ticket KEY starting or answering its unresolved threads"""
        t = self.tickets.get(key)
        return [self.ev_key(key, e) for e in (t.events if t else [])
                if e.text.startswith(f"{num} ") and not self.by_me(e)
                and (self.starts_unresolved(e) or self.has_unresolved(e))]

    def starts_unresolved(self, e):
        """Whether a Gerrit message published the first comment of a thread
        still unresolved"""
        if not e.type.startswith("gerrit-"):
            return False
        return any(abs(ts - e.ts) <= 2 for ts in
                   self.unresolved_root_ts.get(e.text.split(" ")[0], ()))

    def has_unresolved(self, e):
        """Whether a Gerrit message published comments still unresolved"""
        if not e.type.startswith("gerrit-"):
            return False
        num = e.text.split(" ")[0]
        return any(abs(ts - e.ts) <= 2
                   for ts in self.unresolved_ts.get(num, ()))

    def is_unpushed(self, e):
        if not e.type.startswith("git"):
            return False
        m = re.search(r": ([0-9a-f]+) ", e.text)
        return bool(m and m.group(1) in self.unpushed)

    def print_sorted(self, sections):
        """Sections given as (sort key, lines), oldest first (newest first
        with --serve)."""
        for _, lines in sorted(sections,
                               key=lambda s: (s[0], "\n".join(s[1])),
                               reverse=self.o.serve is not None):
            print("\n".join(lines))
            print()

    # --- local activity ---

    def change_section(self, c, events, latest, infos=(), grey=False,
                       hl_ts=()):
        """The color and the lines of the section of a change, its title
        colored by its state: red with a negative vote, yellow with
        unresolved comments, red with an enforced test failed (before
        Maloo's vote), green when verified by jenkins and Maloo, cyan when
        built but not tested yet"""
        num, gtype = c["num"], f"gerrit-{c['branch']}"
        st = self.change_state.get(num)
        code = None
        if st:
            _, unresolved, votes = st
            if any(v < 0 for vs in votes.values() for v, _ in vs):
                code = "31"
            elif unresolved:
                code = "33"
            elif self.test_failed(num):
                code = "31"
            elif all(any(v > 0 and n == who
                         for v, n in votes.get("Verified", []))
                     for who in ("jenkins", "Maloo")):
                code = "32"
            elif self.waits_maloo(num):
                code = "36"
        title = f"{c['subject']} [{c['owner']}]"
        if code or grey:
            title = self.color(";".join(x for x in ("1;2" if grey else "",
                                                    code) if x), title)
        # Whether I reviewed it already
        mine = [m for m in self.messages.get(num, [])
                if m["author"] == self.me]
        if mine:
            m = max(mine, key=lambda m: m["ts"])
            what = re.sub(r"^Patch Set \d+:\s*", "",
                          m["message"].split("\n")[0]) or "comment"
            reviewed = f"ps{m['patch_set']}, {self.fmt(m['ts'])}: {what}"
            # (on an older patch set: what changed since, by Gerrit)
            rs = getattr(self, "review_since", {}).get(num)
            if rs and rs[2] is not None:
                names = [f.rsplit("/", 1)[-1] for f in rs[2]]
                reviewed += (" (since: same code)" if not names
                             else " (since: code changed in "
                             + ", ".join(names[:3])
                             + (f" and {len(names) - 3} more"
                                if len(names) > 3 else "") + ")")
        else:
            reviewed = "no"
        ps = self.change_ps.get(num)
        sets = (f"{ps[0]}, first {self.fmt(ps[1])}, last "
                f"{self.fmt(ps[2])}" if ps else "")
        infos = ([("Status", self.change_status_line(num) or c["status"]),
                  ("Reviewers", self.reviewers_line(num)),
                  ("Reviewed", reviewed), ("Patches", sets)] + list(infos)
                 + [("Last", self.fmt(latest))])
        evs = [Event(ts, gtype, f"{num} {text}") for ts, text in events]
        # (HL_TS: the epochs of the events shown in red)
        hl = [e for e in evs if any(abs(e.ts - h) <= 2 for h in hl_ts)]
        return code, self.render(f"## {title}", infos, [(gtype, c["url"])],
                                 evs, hl)

    def tracked_why(self, how, num=None):
        """Why a ticket or a change is tracked, as shown: "reviewed" (I voted
        on it) or "commented", "added" (by hand), "component <name>",
        "watched" or "cc" """
        if how == "commented" and num:
            voted = any(m["author"] == self.me and re.search(
                r"Code-Review[-+]\d", m["message"].split("\n")[0])
                for m in self.messages.get(num, []))
            return "reviewed" if voted else "commented"
        return "added" if how == "by hand" else how

    def waits_maloo(self, num):
        """Whether an open change is built (jenkins +1) but has no vote of
        Maloo yet"""
        st = self.change_state.get(num)
        if not st or st[0] not in OPEN_STATES:
            return False
        ver = {n: v for v, n in st[2].get("Verified", [])}
        return ver.get("jenkins", 0) > 0 and not ver.get("Maloo")

    def reviewers_missing(self, num):
        """How many reviewers a change of mine ready for review (built and
        tested, no defect left) lacks"""
        st, pe = self.change_state.get(num), self.change_people.get(num)
        if not st or not pe or pe[0] != self.me or st[0] != "active":
            return 0
        verified = dict((n, v) for v, n in st[2].get("Verified", []))
        if (verified.get("jenkins", 0) <= 0 or verified.get("Maloo", 0) <= 0
                or any(v < 0 for v in verified.values())
                or self.unresolved_defects.get(num)):
            return 0
        need = REVIEWERS_NEEDED["master" if pe[1] == "master" else "other"]
        return max(0, need - len(pe[2]))

    def reviewers_line(self, num):
        """The reviewers (people) of a change with their Code-Review score,
        0 when none: negative red, positive green"""
        st, pe = self.change_state.get(num), self.change_people.get(num)
        if not st or not pe:
            return ""
        if not pe[2]:
            # (an open change with nobody to review it)
            return "none" if st[0] in OPEN_STATES else ""
        cr = {n: v for v, n in st[2].get("Code-Review", [])}

        def score(name):
            v = cr.get(name, 0)
            text = f"{name} {v:+d}" if v else f"{name} 0"
            return (self.color("31", text) if v < 0
                    else self.color("32", text) if v > 0 else text)
        return ", ".join(score(n) for n in pe[2])

    def change_status_line(self, num):
        """The status of a change: its state (green when merged), its
        unresolved comments (red when any, but merged) and its votes (red
        when negative)"""
        st = self.change_state.get(num)
        if not st:
            return None
        status, unresolved, votes = st
        merged = status == "merged"
        parts = [self.color("32", status)
                 if merged or status == "ready to submit" else status]
        if unresolved:
            text = f"{unresolved} unresolved comment" + (
                "s" if unresolved > 1 else "")
            defects = self.unresolved_defects.get(num, 0)
            if defects:
                text += f" ({defects} defect{'s' if defects > 1 else ''})"
            # Orange, or red with defects
            parts.append(text if merged
                         else self.color("31" if defects else "33", text))
        else:
            parts.append("no unresolved comment")
        # (Maloo not voted yet on an open change: 0, its results to come)
        pending = status in OPEN_STATES and not any(
            n == "Maloo" for _, n in votes.get("Verified", []))
        labels = sorted(set(votes) | ({"Verified"} if pending else set()),
                        key=lambda ln: (ln != "Code-Review", ln))
        for label in labels:
            retest = label == "Verified" and self.retesting(num)
            vs = ", ".join(self.color("33", f"{v:+d} {n} (but retesting)")
                           if v < 0 and retest and n == "Maloo"
                           else self.color("31", f"{v:+d} {n}") if v < 0
                           else f"{v:+d} {n}"
                           for v, n in votes.get(label, []))
            if label == "Verified" and pending:
                vs = ", ".join(x for x in (vs, "0 Maloo") if x)
            parts.append(f"{label} {vs}")
        if self.test_failed(num):
            parts.append(self.color("31", "enforced test failed"))
        elif self.waits_maloo(num):
            parts.append(self.color("36", "waiting for Maloo"))
        for what in dict.fromkeys(w for _, w in self.notices(num)):
            parts.append(self.color("31", what))
        for h, (n, how) in sorted(self.unpushed_change.items()):
            if n == str(num):
                parts.append(self.color("31", f"not pushed: {h} ({how})"))
        ob = self.outdated_base.get(num)
        if ob:
            # (applying still on its current patch set, its code the same
            # or changed elsewhere: nothing to do)
            said, act = self.outdated_text(ob)
            text = (f"based on {ob[0]} ps{ob[1]} (now ps{ob[2]}"
                    + (", merged" if ob[3] == "MERGED" else "") + ")"
                    + (": " + said if said else ""))
            parts.append(self.color("31", text) if act else text)
        bb = self.behind_backport.get(num)
        if bb:
            parts.append(self.color("31", f"from {bb[0]} ps{bb[1]} (now "
                                    f"ps{bb[2]}"
                                    + (", merged" if bb[3] == "MERGED"
                                       else "") + "): to update"))
        missing = self.reviewers_missing(num)
        if missing:
            parts.append(self.color("31", f"ready, but {missing} reviewer"
                                    f"{'s' if missing > 1 else ''} to add"))
        return "; ".join(parts)

    def reason_infos(self, reasons, code):
        """The Reason of REASONS (colored with CODE), by category: JIRA,
        then each branch of the changes they are about (master first),
        then the others (about the ticket); one line per category under it,
        even when alone"""
        groups = {}
        for r in dict.fromkeys(reasons):
            m = (re.search(r"\b(?:\d{4,}|commit [0-9a-f]+) \(([^)\s]+)\)",
                           r))
            cat = ("JIRA" if re.search(r"\bon JIRA\b", r)
                   else m.group(1) if m else "ticket")
            groups.setdefault(cat, []).append(r)
        order = sorted(groups, key=lambda c: (c != "JIRA", c != "master",
                                              c == "ticket", c))
        # (the branch said once, by the category)
        for c in order:
            if c not in ("JIRA", "ticket"):
                groups[c] = [re.sub(rf"\b(\d{{4,}}|commit [0-9a-f]+) "
                                    rf"\({re.escape(c)}\)", r"\1", r)
                             for r in groups[c]]
        return [("Reason", [(c, self.color(code, "; ".join(groups[c])))
                            for c in order])]

    def wrap_print(self, head, value):
        out = []
        self.wrap(out, head, len(head), value)
        print("\n".join(out))
