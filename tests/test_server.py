"""The server: which tickets and changes it gathers and lists, so that none
is missed (python3 -m unittest, from the lustredev-cockpit directory)"""

import json
import time
import os
import types
import unittest
from unittest import mock

from helpers import ME, report, sections, ticket, tracked_line

from lustredev_cockpit import jira as jira_mod
from lustredev_cockpit.common import (
    MAX_CREATED_DAYS, interval_days, sections_used)

DAY = 86400


class TrackedEntries(unittest.TestCase):
    """The tracked entries (what my sections are made of) of the todo
    list"""

    def test_mine_also_tracked(self):
        # A ticket of mine a source brings too: in its own section, and in
        # the tracked ones for my sections (option B)
        r = report()
        ticket(r, "LU-1", owned=True, also=["JIRA created"])
        s = sections(r)
        self.assertIn("LU-1", s["Need my action"])
        self.assertEqual(tracked_line(s["Tracked"]["LU-1"]), ["JIRA created"])

    def test_mine_not_tracked(self):
        # Brought by no source: not in the tracked ones
        r = report()
        ticket(r, "LU-1", owned=True)
        self.assertNotIn("LU-1", sections(r).get("Tracked", {}))

    def test_every_reason_kept(self):
        # Tracked for several reasons: all of them (sources combined with
        # "and" need each)
        r = report()
        ticket(r, "LU-2", tracked="watched", also=["JIRA created"])
        self.assertEqual(tracked_line(sections(r)["Tracked"]["LU-2"]),
                         ["watched", "JIRA created"])

    def test_mine_ignored_once(self):
        # Snoozed: in Ignored only, not copied in the tracked ones
        r = report()
        ticket(r, "LU-1", owned=True, also=["JIRA created"])
        r.ignored_tickets = {"LU-1": {"mode": "mute"}}
        s = sections(r)
        self.assertNotIn("LU-1", s.get("Tracked", {}))
        self.assertIn("LU-1", s["Ignored"])

    def test_by_hand_without_activity(self):
        # Added by hand, or a subtask or epic ticket of one: listed even
        # with nothing in the period (asked for)
        r = report()
        r.since = r.now - 7 * DAY
        for key, why in (("LU-3", "by hand"), ("LU-4", "in LU-3"),
                         ("LU-5", "watched")):
            t = ticket(r, key, tracked=why)
            t.updated = r.now - 100 * DAY
        tracked = sections(r).get("Tracked", {})
        self.assertIn("LU-3", tracked)
        self.assertIn("LU-4", tracked)
        # (but a ticket only watched, with nothing in the period: not)
        self.assertNotIn("LU-5", tracked)


class WordTickets(unittest.TestCase):
    """The tickets of a JIRA search (a word of titles, created lately) put
    in the report"""

    def record(self, why):
        return {"why": why, "summary": "a title", "status": "Open",
                "priority": "Medium", "severity": "3", "assignee": ME,
                "reporter": ME, "created": 1, "updated": 2, "url": "u"}

    def test_reasons(self):
        r = report()
        ticket(r, "LU-1", owned=True)
        ticket(r, "LU-2", tracked="watched")
        r.tracked = {"LU-4": "no"}
        r.word_tickets = {k: self.record("JIRA created")
                          for k in ("LU-1", "LU-2", "LU-3", "LU-4")}
        r.apply_word_tickets()
        # (mine: the reason added; tracked: added to its others; new:
        # tracked for it; untracked by hand: left out)
        self.assertTrue(r.tickets["LU-1"].owned)
        self.assertEqual(r.tickets["LU-1"].also, ["JIRA created"])
        self.assertEqual(r.tickets["LU-2"].tracked, "watched")
        self.assertEqual(r.tickets["LU-2"].also, ["JIRA created"])
        self.assertEqual(r.tickets["LU-3"].tracked, "JIRA created")
        self.assertNotIn("LU-4", r.tickets)


class FakeJira:
    """A JIRA giving TOTAL tickets, by pages of PAGE at most"""

    def __init__(self, total, page, cloud=False, reject=()):
        self.total, self.page, self.reject = total, page, reject
        self.config = types.SimpleNamespace(
            is_cloud=cloud, server="https://jira.example")
        self.queries = []

    def _request(self, method, path):
        return []

    def search_issues(self, jql, fields=None, start_at=0, max_results=50,
                      next_page_token=None):
        self.queries.append(jql)
        if any(r in jql for r in self.reject):
            raise ValueError("JQL rejected")
        start = int(next_page_token or 0) if self.config.is_cloud \
            else start_at
        n = max(0, min(max_results, self.page, self.total - start))
        issues = [{"key": f"LU-{i}", "fields": {"summary": f"t{i}"}}
                  for i in range(start, start + n)]
        out = {"issues": issues, "total": self.total}
        if self.config.is_cloud and start + n < self.total:
            out["nextPageToken"] = str(start + n)
        return out


class JiraSearches(unittest.TestCase):
    """The JIRA searches: every page, every child"""

    def find(self, server, cloud=None, limit=5000):
        r = report()
        r.word_tickets = {}
        r.fallback = None
        clients = [server] + ([cloud] if cloud else [])
        env = {"JIRA_CLOUD_SERVER": "x"} if cloud else {}
        with mock.patch.object(jira_mod, "get_client",
                               side_effect=lambda *a, **k: clients.pop(0)), \
                mock.patch.object(jira_mod, "cached_jira",
                                  side_effect=lambda c, f: c), \
                mock.patch.object(jira_mod, "_get_cloud_projects",
                                  return_value=({"EX"} if cloud else set())), \
                mock.patch.dict(os.environ, env):
            r.jira_find("created >= -90d", lambda t: "JIRA created",
                        limit=limit)
        return r.word_tickets

    def test_every_page_server(self):
        # 1000 by page on a server: all 2500 (once cut at 1000)
        self.assertEqual(len(self.find(FakeJira(2500, 1000))), 2500)

    def test_every_page_cloud(self):
        # 100 by page on the cloud, by its token
        got = self.find(FakeJira(0, 1000),
                        FakeJira(350, 100, cloud=True))
        self.assertEqual(len(got), 350)

    def test_limit(self):
        self.assertEqual(len(self.find(FakeJira(2500, 1000), limit=1200)),
                         1200)

    def children(self, client, days):
        r = report()
        r.o.days = days
        r.fallback = None
        with mock.patch.object(jira_mod, "get_client", return_value=client), \
                mock.patch.object(jira_mod, "cached_jira",
                                  side_effect=lambda c, f: c):
            return r.jira_children(["LU-1"])

    def test_children(self):
        # Subtasks and the tickets of an epic, by its Epic Link
        c = FakeJira(3, 100)
        got = self.children(c, 14)
        self.assertEqual(set(got.values()), {"LU-1"})
        self.assertIn('"Epic Link" = LU-1', c.queries[0])
        self.assertIn("-14d", c.queries[0])

    def test_children_no_period(self):
        # No time limit: no date in the query (once "-36500d", rejected)
        c = FakeJira(3, 100)
        self.children(c, -1)
        self.assertNotIn("updated", c.queries[0])

    def test_children_no_epic_link(self):
        # An instance with no Epic Link: the subtasks alone
        c = FakeJira(2, 100, reject=("Epic Link",))
        self.assertEqual(len(self.children(c, 14)), 2)


class TrackedChanges(unittest.TestCase):
    """The changes tracked (a component, reviewed, cc, created lately...)"""

    def change(self, num):
        return {"num": num, "subject": f"LU-9 lnet: change {num}",
                "branch": "master", "owner": "Someone", "url": "u",
                "updated": 0}

    def test_none_left_out(self):
        r = report()
        a, b, c = self.change("1"), self.change("2"), self.change("3")
        # (one to review, one of a ticket of mine: shown elsewhere, kept)
        r.review_items = [(0, a, "", [])]
        ticket(r, "LU-8", owned=True).changes = {"2"}
        r.tracked_changes = [(a, "commented"), (a, "component lnet"),
                             (b, "cc"), (c, "Gerrit created")]
        r.tracked = {"3": "no"}
        r.do_tracked_sections()
        got = {x[1]["num"]: x[3] for x in r.tracked_items}
        # (every reason of each; untracked by hand: left out)
        self.assertEqual(got, {"1": ("commented", "component lnet"),
                               "2": ("cc",)})


class SectionsUsed(unittest.TestCase):
    """What the server gathers for my sections"""

    def test_off_left_out(self):
        secs = [{"name": "a", "comps": [{"n": "lnet", "g": True, "j": True}],
                 "hand": ["LU-1"], "mine": ["cc"], "jdays": 30},
                {"name": "b", "off": True,
                 "comps": [{"n": "o2iblnd", "g": True}], "gdays": 90}]
        u = sections_used({"CSECTIONS": json.dumps(secs)})
        self.assertEqual(u["comps"], {"lnet"})
        self.assertEqual(u["words"], {"lnet"})
        self.assertEqual(u["hand"], {"LU-1"})
        self.assertEqual((u["jdays"], u["gdays"]), (30, 0))

    def test_interval(self):
        """An interval: gathered from its first day"""
        day = time.strftime("%Y-%m-%d", time.localtime(time.time()
                                                       - 40 * 86400))
        secs = [{"name": "a", "gfrom": day, "gto": "2099-01-01",
                 "jdays": 7, "jfrom": "not a date"}]
        u = sections_used({"CSECTIONS": json.dumps(secs)})
        self.assertIn(u["gdays"], (41, 42))
        self.assertEqual(u["jdays"], 7)
        self.assertEqual(interval_days("1990-01-01"), MAX_CREATED_DAYS)


class TestFailures(unittest.TestCase):
    """An enforced test failed, before Maloo's vote"""

    MSG = ("Patch Set 3:\n\nFailed enforced test review-ldiskfs on Rocky "
           "uploaded by Onyx: https://x ran 5 tests.  1 tests failed: "
           "sanity.")

    def change(self, extra=(), vote=None, ps=3):
        r = report()
        r.change_ps = {"100": (ps,)}
        r.maloo_queue = {}
        r.messages = {"100": [{"patch_set": 3, "ts": 1000, "author": "Maloo",
                               "message": self.MSG}] + list(extra)}
        r.change_state = {"100": ("active", 0, {"Verified": [(1, "jenkins")]
                                                + ([(vote, "Maloo")] if vote
                                                   else [])})}
        return r

    def test_failed(self):
        self.assertEqual(self.change().test_failed("100"),
                         {"review-ldiskfs": (1000, "sanity")})

    def test_not_failed(self):
        retest = {"patch_set": 3, "ts": 2000, "author": ME,
                  "message": "retesting enforced review-ldiskfs session"}
        passed = {"patch_set": 3, "ts": 3000, "author": "Maloo",
                  "message": "Passed enforced test review-ldiskfs on X"}
        for r in (self.change(vote=-1), self.change([retest]),
                  self.change([passed]), self.change(ps=4)):
            self.assertEqual(r.test_failed("100"), {})

    def test_retest_ended(self):
        """A retest that failed again: no longer retesting, though Maloo's
        queue still lists it, as complete"""
        from lustredev_cockpit import gerrit
        retest = {"patch_set": 3, "ts": 2000, "author": "Autotest",
                  "message": "retesting enforced review-ldiskfs session"}
        again = {"patch_set": 3, "ts": 3000, "author": "Maloo",
                 "message": self.MSG}
        r = self.change([retest, again], vote=-1)
        r.change_revs = {"100": ({"abc": 3}, 3, "")}
        rows = {"Complete": [], "Running": ["review-ldiskfs"]}
        for status, queued in rows.items():
            client = mock.Mock()
            client.get_test_queues.return_value = [
                {"test_group": "review-ldiskfs", "status": status}]
            with mock.patch.object(gerrit, "MalooClient",
                                   return_value=client), \
                    mock.patch.object(gerrit, "maloo_config"):
                r.do_maloo_queue()
            self.assertEqual(sorted(r.maloo_queue.get("100", ())), queued)
            self.assertEqual(r.retesting("100"), bool(queued))


class WaitedBy(unittest.TestCase):
    def test_inverse(self):
        r = report()
        ticket(r, "LU-1")
        r.backport_of = {"EX-2": [{"of": "LU-1", "branches": ["b2_16"]}],
                         "EX-3": [{"of": "LU-1", "branches": []}]}
        infos = dict(r.ticket_infos("LU-1"))
        self.assertEqual(infos["Waited by"], "EX-2 (b2_16), EX-3")


class Commit(unittest.TestCase):
    def test_current_patch_set(self):
        from lustredev_cockpit.server import change_commit
        asked = []

        def get(url):
            asked.append(url)
            return {"subject": "LU-1 lnet: fix", "branch": "master",
                    "current_revision": "b",
                    "revisions": {
                        "a": {"_number": 1, "commit": {"message": "old"}},
                        "b": {"_number": 2,
                              "commit": {"message": "LU-1 lnet: fix\n"},
                              "files": {"/COMMIT_MSG": {},
                                        "lnet/a.c": {"lines_inserted": 3,
                                                     "lines_deleted": 1},
                                        "lnet/b.h": {"status": "A",
                                                     "lines_inserted": 9}}}}}
        rep = types.SimpleNamespace(gerrit=lambda: types.SimpleNamespace(
            rest=types.SimpleNamespace(get=get)))
        c = change_commit(rep, "100")
        self.assertEqual(len(asked), 1)
        self.assertEqual(c["patch_set"], 2)
        self.assertEqual(c["message"], "LU-1 lnet: fix\n")
        self.assertEqual(c["files"], {"lnet/a.c": [3, 1, "M"],
                                      "lnet/b.h": [9, 0, "A"]})
        with self.assertRaises(ValueError):
            change_commit(rep, "100 OR x")


if __name__ == "__main__":
    unittest.main()


class Actions(unittest.TestCase):
    """The scripts of the actions, in bash or in Python"""

    def test_python_script(self):
        import tempfile
        from lustredev_cockpit import common
        from lustredev_cockpit.server import run_action
        d = tempfile.mkdtemp()
        out = os.path.join(tempfile.mkdtemp(), "out")
        py = ("#!/usr/bin/env python3\nimport os\n"
              f"open({out!r}, 'w').write(os.environ['TICKET_NUM'])\n")
        with mock.patch.object(common, "ACTIONS_DIR", d), \
                mock.patch.object(common, "ACTIONS_FILE",
                                  os.path.join(d, "a.json")):
            common.write_actions([
                {"label": "Py", "where": "ticket", "script": py},
                {"label": "sh", "where": "ticket", "script": "#!/bin/bash"}])
            self.assertEqual(sorted(f for f in os.listdir(d)
                                    if f != "a.json"), ["py.py", "sh.sh"])
            acts = common.read_actions()
            self.assertEqual([a["script"] for a in acts],
                             [py, "#!/bin/bash\n"])
            r = run_action(common.action_path("py"), {"TICKET_NUM": "LU-1"})
            self.assertTrue(r["ok"], r)
            for _ in range(50):
                if os.path.exists(out):
                    break
                time.sleep(0.1)
            with open(out) as f:
                self.assertEqual(f.read(), "LU-1")
            # (bash now: its .py gone)
            acts[0]["script"] = "#!/bin/bash\n"
            common.write_actions(acts)
            self.assertEqual(sorted(f for f in os.listdir(d)
                                    if f != "a.json"), ["py.sh", "sh.sh"])

    def script(self, text):
        import tempfile
        f = os.path.join(tempfile.mkdtemp(), "s.sh")
        with open(f, "w") as o:
            o.write(text)
        os.chmod(f, 0o755)
        return f

    def test_output_page(self):
        """Its output kept for the page, read from an offset"""
        from lustredev_cockpit.server import run_action, run_output
        f = self.script("#!/bin/bash\necho one\nsleep 2.5\necho \"$T\"\n")
        r = run_action(f, {"T": "two"}, "page", "x LU-1")
        self.assertTrue(r["ok"], r)
        first = run_output(r["run"], 0)
        self.assertEqual(first["text"], "one\n")
        self.assertIsNone(first["code"])
        for _ in range(50):
            d = run_output(r["run"], first["next"])
            if d["code"] is not None:
                break
            time.sleep(0.1)
        self.assertEqual((d["text"], d["code"]), ("two\n", 0))
        self.assertIsNone(run_output("nope", 0))

    def test_output_terminal(self):
        """Its output in the terminal of the server, each line tagged; a
        failure at once still said with its output"""
        import io
        from lustredev_cockpit.server import run_action
        err = io.StringIO()
        with mock.patch("sys.stderr", err):
            r = run_action(self.script("#!/bin/bash\necho hi\nexit 3\n"),
                           {}, "terminal", "x LU-1")
            time.sleep(0.3)
        self.assertEqual((r["ok"], r["error"], r["output"]),
                         (False, "exit 3", "hi\n"))
        self.assertRegex(err.getvalue(), r"\[x LU-1\] hi\n")
        self.assertRegex(err.getvalue(), r"\[x LU-1\] exit 3\n")


class Retests(unittest.TestCase):
    """A retest asked to Autotest, in the activity of the change"""

    def msg(self, ts, ps, author, text):
        return {"ts": ts, "patch_set": ps, "author": author,
                "message": f"Patch Set {ps}:\n\n{text}", "notice": "",
                "said": "", "bot": False}

    def test_shown(self):
        r = report()
        r.change_ps = {"100": (5,)}
        r.messages = {"100": [
            self.msg(1000, 4, "Autotest", "Onyx Autotest retesting "
                     "review-ldiskfs session on el9."),
            self.msg(2000, 5, "Autotest", "Trevis Autotest retesting "
                     "enforced review-dne-zfs-part-2 session on el10.2 for "
                     "build 1 patch 5. Requested by Patrickbot because of "
                     "LU-21648."),
            self.msg(3000, 5, "Autotest", "Something else from Autotest")]}
        ev = r.gerrit_events("100")
        self.assertEqual([t for _, t in ev], [
            "Autotest: comment ps5 - retesting enforced "
            "review-dne-zfs-part-2 (Trevis), requested by Patrickbot "
            "because of LU-21648",
            "Autotest: comment ps4 - retesting review-ldiskfs (Onyx)"])
        # (that of an older patch set: as its failures, not shown)
        old = types.SimpleNamespace(text="100 " + ev[1][1])
        new = types.SimpleNamespace(text="100 " + ev[0][1])
        self.assertTrue(r.old_failure(old))
        self.assertFalse(r.old_failure(new))
