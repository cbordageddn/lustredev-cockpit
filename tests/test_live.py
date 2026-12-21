"""Against the real JIRA and Gerrit, on a copy of the user's state: the
todo list gathered misses none of the tickets and changes JIRA and Gerrit
give for the same questions (LD_LIVE=1; about a minute)"""

import os
import unittest

from helpers import parse, report, tracked_cards

from lustredev_cockpit.common import RESOLVED_RE
from lustredev_cockpit.server import report_text
from lustredev_cockpit.tools import _get_cloud_projects, click, get_client

LIVE = bool(os.environ.get("LD_LIVE"))
DAYS = 30


def jira_keys(jql):
    """The keys of the tickets of JQL, on every JIRA, all of them, with
    their status: {key: status}; on each JIRA its own projects only (the
    cloud's projects on the server: old copies, the dashboard asks the
    cloud for them)"""
    ctx = click.Context(click.Command("tests"), obj={})
    cloud = sorted(_get_cloud_projects())
    out = {}
    clients = [(get_client(ctx), f"project not in ({', '.join(cloud)}) AND "
                if cloud else "")]
    if cloud and os.environ.get("JIRA_CLOUD_SERVER"):
        clients.append((get_client(ctx, project=cloud[0]),
                        f"project in ({', '.join(cloud)}) AND "))
    for c, scope in clients:
        token, n = None, 0
        while True:
            r = c.search_issues(f"{scope}({jql})", fields=["status"],
                                start_at=n, next_page_token=token,
                                max_results=1000)
            got = r.get("issues", [])
            out.update((i["key"], ((i.get("fields") or {}).get("status")
                                   or {}).get("name", "")) for i in got)
            n += len(got)
            token = r.get("nextPageToken")
            if not got or (c.config.is_cloud and not token) or (
                    not c.config.is_cloud and n >= r.get("total", 0)):
                break
    return out


@unittest.skipUnless(LIVE, "against JIRA and Gerrit: LD_LIVE=1")
class Live(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        r = report()
        o = r.o
        o.use_jira = o.use_gerrit = True
        # (a section taking the tickets and changes created lately, the
        # changes I am in CC of)
        r.used = {"mine": {"cc"}, "comps": set(), "words": set(),
                  "hand": set(), "jdays": DAYS, "gdays": DAYS}
        r.gather()
        from lustredev_cockpit.common import Store, ignored_store
        cls.r = r
        cls.s = parse(report_text(r, ignored_store().data,
                                  Store("ignored-tickets.json", {}).data))
        cls.untracked = {k for k, v in r.tracked.items() if v == "no"}

    def where(self, key):
        """The sections of KEY in the todo list"""
        return {s for s, keys in self.s.items() if key in keys}

    def cards(self, section):
        """The cards of a section: {ticket or change: [reasons]}"""
        return {k: v for lines in self.s.get(section, {}).values()
                for k, v in tracked_cards(lines).items()}

    def test_assigned(self):
        # Every ticket assigned to me not done (by its resolution or by its
        # status, as the dashboard judges it): in a section
        missed = {k for k, st in jira_keys(
            "assignee = currentUser() AND resolution = Unresolved").items()
            if not RESOLVED_RE.match(st) and not self.where(k)}
        self.assertEqual(missed, set())

    def test_jira_created(self):
        # Every ticket created lately: tracked for it (or ignored)
        keys = set(jira_keys(f"created >= -{DAYS}d")) - self.untracked
        cards = self.cards("Tracked")
        missed = {k for k in keys if "Ignored" not in self.where(k)
                  and "JIRA created" not in cards.get(k, [])}
        self.assertEqual(missed, set())

    def test_cc(self):
        # Every open change I am in CC of: tracked for it (or ignored)
        nums = {str(c["_number"]) for c in self.r.gerrit().search_all(
            "is:open cc:self", max_results=500)} - self.untracked
        cards = self.cards("Tracked")
        found = {n for n, why in cards.items() if "cc" in why}
        self.assertEqual(nums - found - set(self.cards("Ignored")), set())

    def test_new_comments(self):
        # Every open change of mine where someone else spoke last (not a
        # bot, a vote alone not counted, after its ticket's mark of
        # handled): its ticket in Need my action (unless ignored)
        from lustredev_cockpit.common import (
            BOTS_RE, NOT_PEOPLE_RE, subject_key, utc_epoch)
        g = self.r.gerrit()
        need = self.s.get("Need my action", {})
        missed = []
        for ch in g.search_all("is:open (owner:self OR uploader:self)",
                               max_results=500):
            key = subject_key(ch.get("subject", ""))
            if key not in self.r.tickets or "Ignored" in self.where(key):
                continue
            said = [m for m in g.get_messages(ch["_number"]) or []
                    if (m.get("author") or {}).get("name")
                    and not BOTS_RE.search(m["author"]["name"])
                    and not NOT_PEOPLE_RE.search(m["author"]["name"])
                    # (my uploads answer, tagged by Gerrit; someone else's
                    # ask nothing)
                    and (m["author"]["name"] in self.r.my_names
                         or not (m.get("tag") or "").startswith(
                             "autogenerated:"))
                    # (something written: text under its first line, or
                    # inline comments; or an upload of mine)
                    and ("".join(m["message"].split("\n")[1:]).strip()
                         or "comment" in m["message"]
                         or m["author"]["name"] in self.r.my_names)]
            if not said:
                continue
            last = said[-1]
            if (last["author"]["name"] in self.r.my_names
                    or utc_epoch(last["date"]) <= self.r.handled.get(key, 0)):
                continue
            if key not in need:
                missed.append(f"{key} ({ch['_number']}, "
                              f"{last['author']['name']})")
        self.assertEqual(missed, [])


if __name__ == "__main__":
    unittest.main()
