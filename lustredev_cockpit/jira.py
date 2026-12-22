"""The JIRA activity: the tickets and their links"""

import os
import re
import threading
from concurrent.futures import ThreadPoolExecutor

from .common import (
    BLOCKING_RELS, BOTS_RE, RESOLVED_RE, TICKET_RE, Ticket, WORKERS,
    cached_jira, coll, jira_epoch, kept, subject_key, warn)
from .tools import _adf_to_text, _get_cloud_projects, click, get_client


def jira_fields(c):
    """The fields of the JIRA of the client C, as answered before if they
    were (they do not change)"""
    return kept(True, c._request, "GET", "field")


def mention_of(user, cloud):
    """How to mention the JIRA USER in a comment: @[name|accountId] on
    Cloud, [~username] on a server; "" when not known"""
    user = user or {}
    if cloud:
        return (f"@[{user['displayName']}|{user['accountId']}]"
                if user.get("accountId") and user.get("displayName") else "")
    return f"[~{user['name']}]" if user.get("name") else ""


class JiraMixin:
    def jira_description(self, key):
        """The description of a ticket, asked to JIRA when shown: {found,
        author (its reporter), date (its creation), body}"""
        ctx = click.Context(click.Command("lustredev-cockpit"), obj={})
        c = cached_jira(get_client(ctx, issue_key=key), self.fallback)
        f = c.get_issue(key, fields=["description", "reporter",
                                     "created"]).get("fields") or {}
        d = f.get("description")
        body = _adf_to_text(d) if isinstance(d, dict) else (d or "")
        return {"found": True, "body": body or "(no description)",
                "author": (f.get("reporter") or {}).get("displayName", ""),
                "date": self.fmt(jira_epoch(f["created"]))
                if f.get("created") else "",
                "url": self.jira_url.get(key, "")}

    def jira_people_for(self, key, q):
        """The people to mention on a ticket whose name starts with (or has
        a word starting with) Q: those of the ticket first, then those JIRA
        finds (when it lets search): [{name, mention}]"""
        ql = q.lower()

        def match(name):
            return not ql or any(w.startswith(ql) for w in
                                 [name.lower()] + name.lower().split())
        out = {n: m for n, m in self.jira_mentions_of.get(key, {}).items()
               if match(n)}
        if len(q) >= 2:
            ctx = click.Context(click.Command("lustredev-cockpit"), obj={})
            c = get_client(ctx, issue_key=key)
            users = []
            try:
                users = c.search_users(q, max_results=10)
            except Exception:
                pass
            if not users:
                try:
                    users = c.search_assignable_users(
                        q, [key.split("-")[0]], max_results=10)
                except Exception:
                    users = []
            for u in users or []:
                m = mention_of(u, c.config.is_cloud)
                if m and u.get("active", True):
                    out.setdefault(u["displayName"], m)
        return [{"name": n, "mention": m} for n, m in out.items()][:15]

    def jira_roles(self, key):
        """What a comment on a ticket can be restricted to: [{type (role or
        group), value}], the project's roles (when JIRA lets see them),
        those seen on comments of the same JIRA, and my groups"""
        ctx = click.Context(click.Command("lustredev-cockpit"), obj={})
        c = get_client(ctx, issue_key=key)
        out = []
        try:
            out += [("role", r) for r in sorted(
                c.get_project_roles(key.split("-")[0]) or {})]
        except Exception:
            pass
        out += sorted(self.jira_visibilities.get(c.config.server, ()))
        try:
            me = c._request("GET", "myself", params={"expand": "groups"})
            out += [("group", g["name"]) for g in
                    sorted((me.get("groups") or {}).get("items") or [],
                           key=lambda g: g.get("name", ""))
                    if g.get("name")]
        except Exception:
            pass
        return [{"type": t, "value": v} for t, v in dict.fromkeys(out)]

    def jira_add_comment(self, key, body, vis=None, parent=None):
        """A comment posted on a ticket (asked on the page), restricted to
        VIS ({type: role or group, value}), in reply to the comment PARENT
        (Cloud only: a server has no threads)"""
        ctx = click.Context(click.Command("lustredev-cockpit"), obj={})
        c = get_client(ctx, issue_key=key)
        if not (parent and c.config.is_cloud):
            parent = None
        # (a reply itself: in the thread of its first comment, a thread
        # having one level)
        if parent:
            got = c._request("GET", f"issue/{key}/comment/{parent}") or {}
            parent = str(got.get("parentId") or parent)
        return c.add_comment(key, body, visibility=vis or None,
                             parent_id=parent)

    def jira_activity(self, key):
        """The JIRA activity of a ticket not gathered (of a change shown),
        asked when shown: {found, status, url, events: [{date, text}]}, the
        newest first; its comments kept for their windows"""
        recs = [r for r in self.jira_records([key], search=False)
                if r and r.get("key") == key]
        if not recs:
            return {"found": False}
        r = recs[0]
        return {"found": True, "status": r.get("status", ""),
                "url": r.get("url", ""),
                "events": [{"date": self.fmt(ts), "text": text}
                           for ts, text in sorted(r["events"],
                                                  key=lambda e: -e[0])]}

    def do_change_tickets(self):
        """The priority, severity, assignee and status of the tickets of the
        changes shown on their own (tracked, to review), not gathered: by
        one search per JIRA and 50 tickets, for the page's filters"""
        keys = sorted({subject_key(c["subject"]) for _, c, *_ in
                       list(self.tracked_items) + list(self.review_items)}
                      - set(self.jira_priority))
        keys = [k for k in keys if TICKET_RE.match(k)
                and not re.match(r"^[A-Z]+-0+$", k)]
        # (those of the changes of my sections of other pages only: as
        # answered last)
        keep = self.keep_changes() if hasattr(self, "keep_changes") else {}
        asked = {subject_key(c["subject"]) for _, c, *_ in
                 list(self.review_items) + [x for x in self.tracked_items
                                            if keep.get(x[1]["num"]) is not
                                            True]}
        ctx = click.Context(click.Command("lustredev-cockpit"), obj={})
        groups = {}
        for k in keys:
            try:
                c = cached_jira(get_client(ctx, issue_key=k), self.fallback)
            except Exception:
                continue
            groups.setdefault((c.config.server, k not in asked),
                              (c, []))[1].append(k)
        for (_, old), (c, ks) in groups.items():
            try:
                sev = next((f["id"] for f in jira_fields(c) or []
                            if f.get("name") == "Severity"), None)
            except Exception:
                sev = None
            for i in range(0, len(ks), 50):
                chunk = ks[i:i + 50]
                try:
                    res = kept(old or None, c.search_issues,
                               f"key in ({', '.join(chunk)})",
                               ["priority", "assignee", "status",
                                "resolution", "created", "reporter"]
                               + ([sev] if sev else []), 0, len(chunk))
                except Exception as e:
                    warn(f"JIRA search of the tracked tickets failed: {e}")
                    continue
                for it in res.get("issues", []):
                    f = it.get("fields") or {}
                    s = f.get(sev) if sev else None
                    if isinstance(s, dict):
                        s = s.get("value") or s.get("name")
                    st = (f.get("status") or {}).get("name", "")
                    self.change_tickets[it["key"]] = {
                        "priority": (f.get("priority") or {}).get("name",
                                                                  ""),
                        "severity": str(s) if s else "",
                        "assignee": (f.get("assignee") or {}).get(
                            "displayName", ""),
                        "status": st,
                        "resolved": bool(f.get("resolution")
                                         or RESOLVED_RE.match(st)),
                        "created": (jira_epoch(f["created"])
                                    if f.get("created") else 0),
                        "reporter": (f.get("reporter") or {}).get(
                            "displayName", "")}

    def jira_transitions(self, key):
        """The statuses a ticket can be moved to: [{id, name, to}]"""
        ctx = click.Context(click.Command("lustredev-cockpit"), obj={})
        c = get_client(ctx, issue_key=key)
        return [{"id": str(t.get("id", "")), "name": t.get("name", ""),
                 "to": (t.get("to") or {}).get("name", "")}
                for t in c.get_transitions(key).get("transitions") or []]

    def jira_transition(self, key, tid):
        """Move a ticket by the transition TID (asked on the page)"""
        ctx = click.Context(click.Command("lustredev-cockpit"), obj={})
        get_client(ctx, issue_key=key).do_transition(key, tid)

    def jira_records(self, keys, extra=(), search=True, parents=None):
        """One record per ticket, with its links and everyone's activity but
        the bots'; the tickets of the searches (SEARCH), plus KEYS and
        EXTRA (by hand; those of PARENTS {ticket: parent}: in a ticket
        by hand)"""
        parents = parents or {}
        since, days = self.event_since, self.o.days
        if days < 0:
            days = 36500

        def client_for(key=None, project=None):
            ctx = click.Context(click.Command("lustredev-cockpit"), obj={})
            return cached_jira(get_client(ctx, issue_key=key,
                                          project=project), self.fallback)

        def keep(user):
            """Whether the activity of USER counts: not a bot's"""
            return not BOTS_RE.match((user or {}).get("displayName") or "")

        def who(user):
            return f"{(user or {}).get('displayName', '?')}: "

        def short(text, n=100):
            text = re.sub(r"@\[([^|\]]+)\|[^\]]*\]", r"@\1", text or "")
            text = " ".join(text.split())
            return text if len(text) <= n else text[:n] + "..."

        # One entry per instance: (client, me, jql finding the issues
        # assigned to me, jql finding the issues I touched in the period)
        def make_instances():
            mine = "assignee = currentUser() AND resolution = Unresolved"
            instances = []
            try:
                c = client_for()
                me = c._request("GET", "myself")
                instances.append((c, me, mine,
                                  f'issue in updatedBy("{me.get("name")}", '
                                  f'"-{days}d")'))
            except Exception as e:
                warn(f"JIRA default instance: {e}")
            cloud = sorted(_get_cloud_projects())
            if cloud and os.environ.get("JIRA_CLOUD_SERVER"):
                try:
                    c = client_for(project=cloud[0])
                    me = c._request("GET", "myself")
                    scope = f"project in ({', '.join(cloud)}) AND "
                    instances.append((
                        c, me, scope + mine,
                        f"{scope}updated >= -{days}d AND "
                        f"(watcher = currentUser() OR "
                        f"assignee = currentUser() OR "
                        f"reporter = currentUser() OR "
                        f"status changed by currentUser() "
                        f"after -{days}d)"))
                except Exception as e:
                    warn(f"JIRA cloud instance: {e}")
            return instances
        # (made once, the searches and the tickets found later sharing them)
        if self.jira_instances is None:
            self.jira_instances = make_instances()
            self.jira_ready.set()
        instances = self.jira_instances
        cloud = sorted(_get_cloud_projects())

        # The tickets assigned to me, whose status changes by anyone are
        # reported
        found = set(keys)
        assigned = set()
        # The update dates of the tickets, to use the details fetched
        # before
        updated = {}
        # The searches, all of them at once: mine, the watched ones, and in
        # the report the assigned ones and those I touched
        searches = []
        report = self.report_mode
        for c, _, jql, touched_jql in (instances if search else []):
            scope = (f"project in ({', '.join(cloud)}) AND "
                     if c.config.is_cloud else "")
            searches.append((c, jql, "found", True))
            # (not allowed on every instance)
            searches.append((c, f"{scope}issue in watchedIssues() AND "
                             f"updated >= -{days}d", "watched", False))
            # The report: also the ones assigned to me done in the period,
            # and the others I touched
            if report:
                searches.append((c, f"{scope}assignee = currentUser() AND "
                                 f"updated >= -{days}d", "assigned", True))
                searches.append((c, touched_jql, "touched", True))

        def run(job):
            c, q, into, loud = job
            # (the watched ones, for my sections only: as their page asks)
            keep = (self.keep_source("mine", "watched")
                    if into == "watched" else None)
            try:
                return job, kept(keep, c.search_issues, q,
                                 ["summary", "updated"], 0, 200)
            except Exception as e:
                if loud:
                    warn(f"JIRA search failed: {e}")
                return job, None
        watched, touched, assigned_me = set(), set(), set()
        sets = {"found": found, "assigned": assigned, "watched": watched,
                "touched": touched}
        with ThreadPoolExecutor(WORKERS) as pool:
            for (c, _, into, _), res in pool.map(run, searches):
                if res is None:
                    continue
                # A project routed to Cloud may have a stale copy on the
                # server
                got_keys = {i["key"] for i in res.get("issues", [])
                            if c.config.is_cloud
                            or i["key"].split("-")[0] not in cloud}
                sets[into].update(got_keys)
                # (the first search of each instance: assigned to me)
                if into == "found":
                    assigned_me.update(got_keys)
                updated.update((i["key"], (i.get("fields") or {})
                                .get("updated"))
                               for i in res.get("issues", []))
        found |= assigned
        # Mine, the tickets tracked by hand (EXTRA), those I watch, and in
        # the report those I touched
        mine_keys = set(found)
        found |= set(extra) | watched | touched

        def batch(ks, fields):
            """The FIELDS of the tickets KS, by one search per instance and
            50 tickets"""
            groups, out = {}, {}
            # (in order: the same searches each time, for their answers kept)
            for k in sorted(set(ks)):
                try:
                    c = client_for(key=k)
                except Exception:
                    continue
                groups.setdefault(c.config.server, (c, []))[1].append(k)
            for c, gks in groups.values():
                for i in range(0, len(gks), 50):
                    chunk = gks[i:i + 50]
                    try:
                        res = c.search_issues(
                            f"key in ({', '.join(chunk)})", fields=fields,
                            max_results=len(chunk))
                    except Exception:
                        continue
                    for it in res.get("issues", []):
                        out[it["key"]] = it.get("fields") or {}
            return out
        for k, f in batch([k for k in found if not updated.get(k)],
                          ["updated"]).items():
            updated[k] = f.get("updated")
        cache = self.dcache["jira"]

        lock = threading.Lock()
        severity_fields = {}

        def severity_field(c):
            """The id of the Severity field, which each instance names its
            own way"""
            server = c.config.server
            with lock:
                if server not in severity_fields:
                    try:
                        severity_fields[server] = next(
                            (f["id"] for f in jira_fields(c)
                             or [] if f.get("name") == "Severity"), None)
                    except Exception:
                        severity_fields[server] = None
                return severity_fields[server]

        def activity(key):
            try:
                c = client_for(key=key)
                me = next((m for ic, m, *_ in instances
                           if ic.config.server == c.config.server), None)
                sev_field = severity_field(c)
                got = cache.get(key, updated.get(key))
                # (cached before its sub-tasks or assignee were asked for)
                if got is not None and not {"issuetype", "assignee"} <= set(
                        got["issue"].get("fields") or {}):
                    got = None
                if got is None:
                    issue = c.get_issue(key, fields=[
                        "summary", "status", "resolution", "created",
                        "updated", "creator", "reporter", "issuelinks",
                        "priority", "subtasks", "issuetype", "assignee"]
                        + ([sev_field] if sev_field else []),
                        expand=["changelog"])
                    got = {"issue": issue}
                    cache.put(key, issue.get("fields", {}).get("updated"),
                              got)
                issue = got["issue"]
            except Exception:
                return None
            f = issue.get("fields", {})
            # Done, by its resolution or by its status (some are left with
            # no resolution)
            if ((f.get("resolution") or RESOLVED_RE.match(
                    (f.get("status") or {}).get("name", "")))
                    and key not in keys and key not in extra
                    and key not in assigned and key not in touched):
                return None
            out = {
                "key": key,
                "summary": " ".join((f.get("summary") or "").split()),
                "status": (f.get("status") or {}).get("name", ""),
                "url": c.config.server.rstrip("/") + "/browse/" + key,
                "updated": (jira_epoch(f["updated"]) if f.get("updated")
                            else 0),
                "priority": (f.get("priority") or {}).get("name", ""),
                "severity": "",
                "assignee": (f.get("assignee") or {}).get("displayName", ""),
                "reporter": (f.get("reporter") or f.get("creator")
                             or {}).get("displayName", ""),
                "created": (jira_epoch(f["created"]) if f.get("created")
                            else 0),
                "me": (me or {}).get("displayName", ""),
                "assigned": key in assigned_me,
                "tracked": (None if key in mine_keys
                            else f"in {parents[key]}" if key in parents
                            else "by hand" if key in extra else "watched"
                            if key in watched else "touched"),
                # (also for one of mine: my sections take it too)
                "also": [w for w, on in (
                    (f"in {parents.get(key)}", key in parents),
                    ("by hand", key in extra and key not in parents),
                    ("watched", key in watched)) if on],
                "events": [],
                "links": [],
            }

            sev = f.get(sev_field) if sev_field else None
            if isinstance(sev, dict):
                sev = sev.get("value") or sev.get("name")
            out["severity"] = str(sev) if sev else ""

            # (key, summary, status, relation, url) of the linked tickets
            for ln in f.get("issuelinks") or []:
                o = ln.get("outwardIssue") or ln.get("inwardIssue") or {}
                rel = (ln.get("type") or {}).get(
                    "outward" if ln.get("outwardIssue") else "inward",
                    "").strip()
                of = o.get("fields") or {}
                out["links"].append((o.get("key", ""),
                                     " ".join((of.get("summary")
                                               or "").split()),
                                     (of.get("status") or {}).get("name", ""),
                                     rel,
                                     c.config.server.rstrip("/") + "/browse/"
                                     + o.get("key", "")))
            # Its sub-tasks; an epic's children (not sub-tasks on Cloud)
            browse = c.config.server.rstrip("/") + "/browse/"
            kids = {st.get("key"): "has sub-task"
                    for st in f.get("subtasks") or [] if st.get("key")}
            if ((f.get("issuetype") or {}).get("name") == "Epic"):
                queries = [f"parent = {key}"] + (
                    [] if c.config.is_cloud else [f'"Epic Link" = {key}'])
                for q in queries:
                    try:
                        res = c.search_issues(q, fields=["summary"],
                                              max_results=200)
                    except Exception:
                        continue
                    for it in res.get("issues", []):
                        kids.setdefault(it["key"], "has child")
            for k2, rel in kids.items():
                out["links"].append((k2, "", "", rel, browse + k2))
            # The tickets it waits for, set by hand (no branch: the ticket
            # itself, not its changes)
            for w in self.backport_of.get(key, []):
                if not w["branches"]:
                    try:
                        url = (client_for(key=w["of"]).config.server
                               .rstrip("/") + "/browse/" + w["of"])
                    except Exception:
                        url = ""
                    out["links"].append((w["of"], "", "", "waits for", url))
            if "remote" not in got:
                try:
                    got["remote"] = c._request(
                        "GET", f"issue/{key}/remotelink") or []
                except Exception:
                    got["remote"] = []
            remote = got["remote"]
            for r in remote:
                url = (r.get("object") or {}).get("url") or ""
                m = re.search(r"/browse/([A-Z][A-Z0-9]*-[0-9]+)$", url)
                # Only links to tickets, not to wiki pages or other sites
                if m:
                    # (their summary and status filled in after)
                    summary, status = "", ""
                    out["links"].append((m.group(1), summary, status,
                                         (r.get("relationship")
                                          or "").strip(), url))

            ev = out["events"]

            creator = f.get("creator") or f.get("reporter")
            if keep(creator) and jira_epoch(f["created"]) >= since:
                ev.append((jira_epoch(f["created"]),
                           who(creator) + "created"))

            cl = issue.get("changelog", {})
            histories = cl.get("histories", [])
            if cl.get("total", 0) > len(histories) and c.config.is_cloud:
                cl["total"] = 0
                histories, start = [], 0
                while True:
                    page = c._request("GET", f"issue/{key}/changelog",
                                      params={"startAt": str(start),
                                              "maxResults": "100"})
                    histories += page.get("values", [])
                    start += len(page.get("values", []))
                    if page.get("isLast", True) or not page.get("values"):
                        break
                cl["histories"] = histories
            for h in histories:
                ts = jira_epoch(h["created"])
                if ts < since:
                    continue
                if not keep(h.get("author")):
                    continue
                by = who(h.get("author"))
                fields = {i.get("field"): i for i in h.get("items", [])}
                if "status" in fields:
                    i = fields["status"]
                    ev.append((ts, by + f"status: {i.get('fromString')} -> "
                                        f"{i.get('toString')}"))
                elif "resolution" in fields:
                    ev.append((ts, by + "resolution: "
                               f"""{fields['resolution'].get('toString')
                                    or 'unresolved'}"""))
                if "assignee" in fields:
                    i = fields["assignee"]
                    ev.append((ts, by + f"assignee: "
                                        f"{i.get('fromString') or 'none'} -> "
                                        f"{i.get('toString') or 'none'}"))
                other = [n for n in fields
                         if n not in ("status", "resolution", "assignee")]
                if other:
                    ev.append((ts, by + "edit: " + ", ".join(other)))

            if "comments" not in got:
                try:
                    got["comments"] = c.get_comments(
                        key, max_results=100,
                        order_by="-created").get("comments", [])
                except Exception:
                    got["comments"] = []
            comments = got["comments"]
            # The people of the ticket, to mention them: by their name
            people = self.jira_mentions_of.setdefault(key, {})
            for u in ([f.get("reporter"), f.get("assignee"),
                       f.get("creator")]
                      + [cm.get("author") for cm in comments]
                      + [h.get("author") for h in histories]):
                m = mention_of(u, c.config.is_cloud)
                if m and keep(u):
                    people[u["displayName"]] = m
            # (the restrictions seen on comments: offered when commenting)
            for cm in comments:
                v = cm.get("visibility") or {}
                if v.get("type") and v.get("value"):
                    self.jira_visibilities.setdefault(
                        c.config.server, set()).add((v["type"], v["value"]))
            for cm in comments:
                ts = jira_epoch(cm["created"])
                if ts < since:
                    continue
                body = _adf_to_text(cm.get("body")) or ""
                # Gerrit Updater's note of an upload is its uploader's
                # activity
                m = re.match(r'^"?([^"<]+?) <[^>]*>"? (uploaded .*)',
                             body.strip())
                if (m and (cm.get("author") or {}).get("displayName")
                        == "Gerrit Updater"):
                    ev.append((ts, f"{m.group(1)}: gerrit: "
                               + short(m.group(2))))
                elif keep(cm.get("author")):
                    ev.append((ts, who(cm.get("author")) + "comment: "
                               + short(body)))
                    # (its whole text, shown on the page when asked)
                    self.jira_texts[(key, self.fmt(ts))] = {
                        "author": (cm.get("author") or {}).get(
                            "displayName", ""),
                        "mention": mention_of(cm.get("author"),
                                              c.config.is_cloud),
                        "id": str(cm.get("id", "")), "body": body}
            return out

        with ThreadPoolExecutor(WORKERS) as pool:
            records = [r for r in pool.map(activity, sorted(found)) if r]
        # The summary and status of the linked tickets, always fresh (they
        # change without the ticket linking them being updated)
        now = batch(sorted({ln[0] for r in records for ln in r["links"]
                            if ln[0]}), ["summary", "status"])
        for r in records:
            r["links"] = [
                (k, " ".join((now[k].get("summary") or "").split()),
                 (now[k].get("status") or {}).get("name", ""), *rest)
                if k in now else (k, sm, st, *rest)
                for k, sm, st, *rest in r["links"]]
        yield from records

    # The tickets tracked by a word of their title: unresolved, updated in
    # the last days
    WORD_DAYS = 30

    def tracked_words(self):
        """The words of titles tracked: those of my sections in JIRA"""
        return sorted(self.used["words"])

    def jira_find(self, cond, why, limit=300):
        """The tickets of the JQL condition COND, on each JIRA (LU, and the
        cloud's projects), by WHY(title) (a reason, or None: left out),
        put in self.word_tickets: their fields only (their activity asked
        on the page when shown)"""
        ctx = click.Context(click.Command("lustredev-cockpit"), obj={})
        cloud = sorted(_get_cloud_projects())
        clients = []
        try:
            clients.append((cached_jira(get_client(ctx), self.fallback), ""))
        except Exception as e:
            warn(f"JIRA default instance: {e}")
        if cloud and os.environ.get("JIRA_CLOUD_SERVER"):
            try:
                clients.append((cached_jira(get_client(
                    ctx, project=cloud[0]), self.fallback),
                    f"project in ({', '.join(cloud)}) AND "))
            except Exception as e:
                warn(f"JIRA cloud instance: {e}")
        for c, scope in clients:
            try:
                sev = next((f["id"] for f in jira_fields(c) or []
                            if f.get("name") == "Severity"), None)
            except Exception:
                sev = None
            # (page after page, up to LIMIT: a page is 1000 tickets at
            # most on a server, 100 on the cloud)
            issues, token = [], None
            try:
                while len(issues) < limit:
                    res = c.search_issues(
                        f"{scope}({cond})",
                        fields=["summary", "status", "priority", "assignee",
                                "reporter", "created", "updated"]
                        + ([sev] if sev else []),
                        start_at=len(issues), next_page_token=token,
                        max_results=min(1000, limit - len(issues)))
                    got = res.get("issues", [])
                    issues += got
                    token = res.get("nextPageToken")
                    if not got or (c.config.is_cloud and not token) or (
                            not c.config.is_cloud
                            and len(issues) >= res.get("total", 0)):
                        break
            except Exception as e:
                warn(f"JIRA search failed ({cond}): {e}")
                if not issues:
                    continue
            browse = c.config.server.rstrip("/") + "/browse/"
            for it in issues:
                f = it.get("fields") or {}
                title = " ".join((f.get("summary") or "").split())
                w = why(title)
                if not w or it["key"] in self.word_tickets:
                    continue
                s = f.get(sev) if sev else None
                if isinstance(s, dict):
                    s = s.get("value") or s.get("name")
                self.word_tickets[it["key"]] = {
                    "why": w, "summary": title,
                    "status": (f.get("status") or {}).get("name", ""),
                    "priority": (f.get("priority") or {}).get("name", ""),
                    "severity": str(s) if s else "",
                    "assignee": (f.get("assignee") or {}).get(
                        "displayName", ""),
                    "reporter": (f.get("reporter") or {}).get(
                        "displayName", ""),
                    "created": jira_epoch(f["created"])
                    if f.get("created") else 0,
                    "updated": jira_epoch(f["updated"])
                    if f.get("updated") else 0,
                    "url": browse + it["key"]}

    def jira_word_search(self, words=None, jdays=None):
        """The tickets with a tracked word in their title (or one of WORDS;
        unresolved, updated in the last WORD_DAYS days), and those created
        in the last days of my sections (or JDAYS), by one search per JIRA
        each"""
        self.word_tickets = {}
        words = self.tracked_words() if words is None else words
        jdays = self.used["jdays"] if jdays is None else jdays
        # (one search for the words of each page refreshed or not: those
        # of the other pages answered as before)
        groups = {}
        for w in words:
            groups.setdefault(self.keep_source("words", w), []).append(w)
        for keep, ws in groups.items():
            # (the word as a word of the title: JIRA's search stems)
            kept(keep, self.jira_find,
                 "(" + " OR ".join(f'summary ~ "{w}"' for w in ws)
                 + f") AND resolution = Unresolved AND updated >= "
                 f"-{self.WORD_DAYS}d",
                 lambda title, ws=ws: next(
                     (f'title has "{w}"' for w in ws if re.search(
                         rf"(?<![\w]){re.escape(w)}(?![\w])", title, re.I)),
                     None))
        if jdays:
            kept(self.keep_source("jdays"), self.jira_find,
                 f"created >= -{jdays}d", lambda title: "JIRA created",
                 5000)

    def add_also(self, key, whys):
        """Other reasons WHYS the ticket KEY is tracked for (one of mine, or
        tracked for another one first)"""
        t = self.t(key)
        for w in whys:
            if w != t.tracked and w not in t.also:
                t.also.append(w)

    def apply_word_tickets(self):
        """The tickets of the tracked words and those created lately, put in
        the tracked ones (one of mine or tracked already: the reason added
        to its others)"""
        for key, r in getattr(self, "word_tickets", {}).items():
            t = self.tickets.get(key)
            if self.tracked.get(key) == "no":
                continue
            if t and (t.owned or t.tracked):
                self.add_also(key, [r["why"]])
                continue
            t = self.t(key)
            t.tracked = r["why"]
            t.updated = max(t.updated, r["updated"])
            t.last_ts = max(t.last_ts, r["updated"])
            self.jira_priority[key] = r["priority"]
            self.jira_updated[key] = r["updated"]
            self.jira_people[key] = (r["assignee"], r["reporter"],
                                     r["created"])
            self.jira_severity[key] = r["severity"]
            self.jira_title[key] = f" - {r['summary']} [{r['status']}]"
            self.jira_summary[key] = f" - {r['summary']}"
            self.jira_status[key] = r["status"]
            self.jira_url[key] = r["url"]

    def jira_children(self, keys):
        """The subtasks of the tickets KEYS and, for an epic, its tickets:
        {child: parent}, those unresolved or updated in the period (all
        with no period)"""
        out = {}
        if not keys:
            return out
        days = self.o.days
        ctx = click.Context(click.Command("lustredev-cockpit"), obj={})
        for key in keys:
            try:
                c = cached_jira(get_client(ctx, issue_key=key), self.fallback)
            except Exception as e:
                warn(f"JIRA, the subtasks of {key}: {e}")
                continue
            recent = (f" AND (resolution = Unresolved OR updated >= "
                      f"-{days}d)" if days >= 0 else "")
            # ("Epic Link" on the server; on the cloud an epic is a parent)
            queries = [f"parent = {key}{recent}"]
            if not c.config.is_cloud:
                queries.insert(0, f'(parent = {key} OR "Epic Link" = {key})'
                               f"{recent}")
            for q in queries:
                try:
                    res = c.search_issues(q, fields=["updated"],
                                          max_results=300)
                except Exception:
                    continue
                for it in res.get("issues", []):
                    out.setdefault(it["key"], key)
                break
        return out

    def jira_fetch(self):
        """The JIRA searches and the details of their tickets (mine, the
        watched ones and those tracked by hand): what needs no local data,
        run in parallel with it"""
        if not self.report_mode:
            self.jira_word_search()
        extra = sorted(k for k in self.used["hand"] if TICKET_RE.match(k)
                       and self.tracked.get(k) != "no")
        # (with their subtasks and, for an epic, its tickets)
        parents = {k: p for k, p in self.jira_children(extra).items()
                   if k not in extra and self.tracked.get(k) != "no"}
        try:
            self.jira_early = list(self.jira_records(
                [], extra + sorted(parents), parents=parents))
        except Exception as e:
            warn(f"JIRA query failed: {e}")
            self.jira_early = []

    def do_jira(self):
        # Mine; in the report also those with local activity in the period
        keys = [k for k, t in self.tickets.items()
                if TICKET_RE.match(k) and (t.owned or (
                    self.report_mode
                    and any(e.ts >= self.since for e in t.events)))]
        keys += [k for k in self.mention_jira if k not in keys]
        if self.o.ticket and self.o.ticket not in keys:
            keys.append(self.o.ticket)
        # The tickets of the searches were fetched already, the others now
        got = {r["key"] for r in self.jira_early}
        rest = [k for k in keys if k not in got]
        # (only worked on locally: not mine, found by no search)
        local_only = {k for k in rest if k in self.tickets
                      and not self.tickets[k].owned}
        try:
            records = self.jira_early + (
                list(self.jira_records(rest, search=False)) if rest else [])
        except Exception as e:
            warn(f"JIRA query failed: {e}")
            return
        for r in records:
            self.jira_apply(r, local_only)

    def jira_apply(self, r, local_only=()):
        """A ticket's JIRA record (of jira_records) put in the report"""
        key = r["key"]
        events = sorted(r["events"], key=lambda e: -e[0])
        self.jira_done[key] = events
        if key in local_only:
            # (only there for a mention of me)
            r["tracked"] = ("mentioned" if key in self.mention_jira
                            and not self.report_mode else "touched")
        if r["assigned"]:
            self.assigned.add(key)
        if (r["tracked"] is None
                or self.tickets.get(key, Ticket("")).owned):
            self.t(key).owned = True
            self.add_also(key, r.get("also") or [])
        else:
            if self.tracked.get(key) == "no":
                return
            self.t(key).tracked = r["tracked"]
        t = self.t(key)
        t.updated = max(t.updated, r["updated"])
        self.jira_priority[key] = r["priority"]
        self.jira_updated[key] = r["updated"]
        self.jira_people[key] = (r["assignee"], r["reporter"],
                                 r["created"])
        self.jira_severity[key] = r["severity"]
        self.jira_title[key] = f" - {r['summary']} [{r['status']}]"
        self.jira_summary[key] = f" - {r['summary']}"
        self.jira_status[key] = r["status"]
        self.jira_url[key] = r["url"]
        if self.o.top and os.path.isdir(os.path.join(self.o.top, key)):
            self.add_dir(key, key)
        for link in r["links"]:
            self.jira_links_raw.append((key, *link))
        if r["me"]:
            self.my_names.add(r["me"])
        for ts, text in events:
            self.add_event(key, ts, "jira", text,
                           text.split(": ")[0], f"jira:{key}")
        self.cid_subject[f"jira:{key}"] = (
            f"{key} - {r['summary']} ({r['url']})")

    def guess_backports(self):
        """For each ticket, the tickets it may wait for, those of its links
        then those worked on in its directories: [{"ticket", "title",
        "branches" (where it has changes or commits), "checked" (the
        branches but master of its commits)}]"""
        self.backport_guesses = {}
        for key, t in self.tickets.items():
            cands = [k2 for t1, k2 in self.linked_keys
                     if t1 == key and TICKET_RE.match(k2)]
            cands += [k2 for k2, t2 in self.tickets.items()
                      if TICKET_RE.match(k2) and set(t.dirs) & set(t2.dirs)]
            out = [self.guess_of(k2) for k2 in dict.fromkeys(cands)
                   if k2 != key]
            if out:
                self.backport_guesses[key] = out

    def guess_of(self, k2, title=""):
        """A ticket K2 a ticket may wait for, as guessed: {"ticket",
        "title", "branches" (where it has changes or commits), "checked"
        (the branches but master of its commits)}"""
        t2 = self.tickets.get(k2)
        types = {e.type for e in t2.events} if t2 else set()
        types |= {typ for typ, _ in t2.gerrit_links} if t2 else set()
        branches = sorted({ty.split("-", 1)[1] for ty in types
                           if "-" in ty and ty.split("-")[0]
                           in ("git", "gerrit")})
        checked = sorted({ty[4:] for ty in types
                          if ty.startswith("git-") and ty != "git-master"})
        return {"ticket": k2,
                "title": self.jira_summary.get(k2, "")[3:] or title,
                "branches": branches, "checked": checked}

    def mentioned_tickets(self, key):
        """The tickets named in the description and the comments of the
        ticket KEY (a backport job naming the ticket to backport, say), as
        guesses of what it waits for, those JIRA knows only, in the order
        they are first named"""
        ctx = click.Context(click.Command("lustredev-cockpit"), obj={})
        c = cached_jira(get_client(ctx, issue_key=key), self.fallback)
        f = c.get_issue(key, fields=["description", "comment"]).get(
            "fields") or {}

        def text(x):
            return _adf_to_text(x) if isinstance(x, dict) else (x or "")
        texts = [text(f.get("description"))] + [
            text(cm.get("body"))
            for cm in (f.get("comment") or {}).get("comments") or []]
        keys = [k for k in dict.fromkeys(re.findall(
            r"(?<![\w-])([A-Z][A-Z0-9]+-[1-9][0-9]*)(?![\w-])",
            "\n".join(texts))) if k != key and TICKET_RE.match(k)][:20]

        def known(k):
            if k in self.jira_summary:
                return k, ""
            try:
                cc = cached_jira(get_client(ctx, issue_key=k), self.fallback)
                got = cc.get_issue(k, fields=["summary"])
                return k, (got.get("fields") or {}).get("summary", "")
            except Exception:
                return k, None
        with ThreadPoolExecutor(WORKERS) as pool:
            found = list(pool.map(known, keys))
        return [self.guess_of(k, title) for k, title in found
                if title is not None]

    def do_links(self):
        # The backport states needed, all of them at once
        if self.o.use_gerrit and self.me:
            need = {key for t, key, _, status, rel, _ in self.jira_links_raw
                    if key and self.shown(t)
                    and re.match(r"^is (caused|implemented) by$", rel)
                    and RESOLVED_RE.match(status
                                          or self.jira_status.get(key, ""))}
            with ThreadPoolExecutor(WORKERS) as pool:
                list(pool.map(self.backport_state, sorted(need)))
        # The tickets linked in JIRA, issue links and remote links
        for t, key, summary, status, rel, url in self.jira_links_raw:
            if not self.shown(t) or not key or (t, key) in self.linked_keys:
                continue
            self.linked_keys.add((t, key))
            if key in self.jira_title:
                text = key + self.jira_title[key]
            elif summary:
                text = f"{key} - {summary} [{status}]"
            else:
                text = key
            url = self.jira_url.get(key, url)
            if url:
                text += f" ({url})"
            self.t(t).linked.append((rel or "linked", text))
            st = status or self.jira_status.get(key, "")
            if (rel in BLOCKING_RELS and not RESOLVED_RE.match(st)):
                self.t(t).blockers.append((key, st, rel))
            # Its sub-tasks or children: whether any is still open
            if rel in ("has sub-task", "has child"):
                kids = self.t(t).kids
                kids[key] = kids.get(key, False) or not RESOLVED_RE.match(st)
            # A ticket waited for (set by hand), now done
            if rel == "waits for" and RESOLVED_RE.match(st):
                self.t(t).waits_done.append(key)
            # A resolved cause or implementation: its fix is to be backported
            if (self.o.use_gerrit and self.me
                    and re.match(r"^is (caused|implemented) by$", rel)
                    and RESOLVED_RE.match(status
                                          or self.jira_status.get(key, ""))):
                self.t(t).linked.append(("", "→ " + self.backport_state(key)))

        # A ticket named after a directory is linked to the others worked on
        # there, in its worktrees
        for key, t in list(self.tickets.items()):
            if not t.dirs or not self.shown(key):
                continue
            for d in t.dirs:
                if (d != key and self.shown(d)
                        and (d, key) not in self.linked_keys):
                    url = (f" ({self.jira_url[key]})" if key in self.jira_url
                           else "")
                    wts = sorted(self.dir_worktrees.get((key, d), []),
                                 key=coll)
                    self.t(d).linked.append(
                        (f"worked on in {', '.join(wts) or d}",
                         f"{key}{self.jira_title.get(key, '')}{url}"))
                    self.linked_keys.add((d, key))

    # --- report ---
