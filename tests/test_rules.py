"""Why a ticket of mine is in "Need my action", or not: one situation each,
its section and its reason (python3 -m unittest)"""

import unittest

from helpers import ME, report, sections, ticket

HOUR = 3600
NUM = "100"


class Rules(unittest.TestCase):
    """A ticket of mine, LU-1, with an open change 100 on master"""

    def setUp(self):
        r = self.r = report()
        self.t = ticket(r, "LU-1", owned=True)
        self.change()

    def change(self, num=NUM, status="active", votes=None, unresolved=0,
               branch="master"):
        r = self.r
        r.change_state[num] = (status, unresolved, votes or {
            "Verified": [(1, "jenkins"), (1, "Maloo")]})
        r.change_branch[num] = branch
        r.change_subject[num] = "LU-1 lnet: a change"
        r.change_ps[num] = (2,)
        self.t.changes.add(num)
        state = "NEW" if status == "active" else "MERGED"
        self.t.gerrit_links.append(
            (f"gerrit-{branch}", f"https://r/c/+/{num} ({num} LU-1 lnet: a "
                                 f"change [{state}])"))

    def event(self, ago, who, text, kind="jira"):
        """Something said AGO seconds ago by WHO (on the change: KIND
        gerrit-master, TEXT after its number)"""
        if kind != "jira":
            text = f"{NUM} {who}: {text}"
        else:
            text = f"{who}: {text}"
        self.r.add_event("LU-1", self.r.now - ago, kind, text, who)

    def where(self):
        """The sections of LU-1, and its lines there"""
        s = sections(self.r)
        return {sec: keys["LU-1"] for sec, keys in s.items() if "LU-1" in keys}

    def need(self, reason):
        """In Need my action, for REASON"""
        w = self.where()
        self.assertIn("Need my action", w, f"not there: {list(w)}")
        self.assertTrue(any(reason in line for line in w["Need my action"]),
                        f"no {reason!r} in {w['Need my action']}")

    def no_need(self, reason=None):
        """Not in Need my action (not for REASON at least)"""
        w = self.where()
        if reason is None:
            self.assertNotIn("Need my action", w)
        else:
            self.assertFalse(any(reason in line
                                 for line in w.get("Need my action", [])))

    # (someone else spoke last)

    def test_jira_comment(self):
        self.event(2 * HOUR, ME, "comment: done")
        self.event(HOUR, "Bob", "comment: and this?")
        self.need("new comment on JIRA (Bob")

    def test_jira_mine_last(self):
        self.event(2 * HOUR, "Bob", "comment: and this?")
        self.event(HOUR, ME, "comment: done")
        self.no_need("new comment")

    def test_gerrit_comment(self):
        # (resolved or not: a comment)
        self.event(HOUR, "Chris", "comment ps2 - looks fine",
                   "gerrit-master")
        self.need(f"new comment on {NUM}")

    def test_gerrit_mine_last(self):
        self.event(2 * HOUR, "Chris", "comment ps2 - a question",
                   "gerrit-master")
        self.event(HOUR, ME, "comment ps2 - answered", "gerrit-master")
        self.no_need("new comment")

    def test_bot(self):
        # (a bot with no vote: nothing asked)
        self.event(HOUR, "jenkins", "comment ps2 - Build Successful",
                   "gerrit-master")
        self.no_need("new comment")

    def test_handled(self):
        # (marked handled: what came before asks nothing)
        self.event(2 * HOUR, "Bob", "comment: and this?")
        self.r.handled = {"LU-1": self.r.now - HOUR}
        self.no_need("new comment")

    # (merged changes: their comments since the merge)

    def merged(self, comment_ago, merged_ago=10 * HOUR, status="Open",
               branch="master"):
        """Change 100 on BRANCH merged MERGED_AGO, updated an hour ago,
        Chris's comment COMMENT_AGO"""
        r = self.r
        self.t.changes.discard(NUM)
        self.t.gerrit_links.clear()
        r.jira_status["LU-1"] = status
        c = {"num": NUM, "status": "MERGED", "branch": branch,
             "submitted": r.now - merged_ago, "updated": r.now - HOUR,
             "change_id": "I1"}
        r.messages[NUM] = [{"ts": r.now - comment_ago, "author": "Chris",
                            "message": "Patch Set 2:\n\nWhy this?",
                            "patch_set": 2, "notice": None, "said": "",
                            "bot": False}]
        self.change(status="merged", branch=branch)
        r.merged_activity("LU-1", c)

    def test_merged_comment(self):
        self.merged(HOUR)
        self.need(f"new comment on {NUM}")

    def test_merged_comment_before(self):
        self.merged(20 * HOUR)
        self.no_need("new comment")

    def test_merged_backport(self):
        self.merged(HOUR, branch="b2_16")
        self.need(f"new comment on {NUM}")

    def test_merged_ticket_done(self):
        # (a backport, as the master activity of a ticket done is not
        # shown anyway)
        self.merged(HOUR, status="Resolved", branch="b2_16")
        self.no_need("new comment")

    # (votes and tests)

    def test_negative_vote(self):
        self.change(votes={"Verified": [(1, "jenkins"), (-1, "Maloo")]})
        self.event(HOUR, "Maloo", "review ps2: Verified-1", "gerrit-master")
        self.need(f"negative vote on {NUM}")

    def test_negative_vote_retesting(self):
        self.change(votes={"Verified": [(1, "jenkins"), (-1, "Maloo")]})
        self.event(HOUR, "Maloo", "review ps2: Verified-1", "gerrit-master")
        self.r.messages[NUM] = [
            {"patch_set": 2, "ts": self.r.now - HOUR, "author": "Maloo",
             "message": "Failed enforced test review-ldiskfs on X"},
            {"patch_set": 2, "ts": self.r.now - 60, "author": ME,
             "message": "retesting enforced review-ldiskfs session"}]
        self.no_need("negative vote")

    def test_test_failed(self):
        self.change(votes={"Verified": [(1, "jenkins")]})
        self.r.messages[NUM] = [
            {"patch_set": 2, "ts": self.r.now - HOUR, "author": "Maloo",
             "message": "Failed enforced test review-ldiskfs on X ran 5 "
                        "tests.  1 tests failed: sanity."}]
        self.need("enforced test failed")

    def test_unresolved(self):
        self.change(unresolved=2)
        self.need("2 unresolved comments")

    # (the ticket itself)

    def test_to_start(self):
        self.t.changes.clear()
        self.t.gerrit_links.clear()
        self.need("nothing in review: to start")

    def test_subtasks_done(self):
        self.t.kids = {"LU-2": False, "LU-3": False}
        self.need("sub-tasks done: to resolve")


class WaitsForBackports(unittest.TestCase):
    """GCP-1, of mine, waits for LU-2 on b_es7_0 (set by hand); I spoke
    last on it"""

    def setUp(self):
        self.r = report()
        ticket(self.r, "GCP-1", owned=True, status="In Progress")
        self.r.add_event("GCP-1", self.r.now - HOUR, "jira",
                         f"{ME}: comment: backport in review", ME)

    def where(self, state, comment=False):
        self.r.backport_state_of = {"GCP-1": {"LU-2": {"b_es7_0": state}}}
        if comment:
            self.r.add_event("GCP-1", self.r.now - 60, "jira",
                             "Bob: comment: is it in?", "Bob")
        s = sections(self.r)
        return {sec: keys["GCP-1"] for sec, keys in s.items()
                if "GCP-1" in keys}

    def test_in_review(self):
        w = self.where("open")
        self.assertEqual(list(w), ["Waiting for other tickets"])
        self.assertIn("Blocked: waits for LU-2 on b_es7_0 [in review]",
                      [" ".join(x.split()) for x in
                       w["Waiting for other tickets"]])

    def test_nothing_pushed(self):
        w = self.where("missing")
        self.assertTrue(any("nothing pushed" in x
                            for x in w.get("Need my action", [])), w)

    def test_all_merged(self):
        w = self.where("merged")
        self.assertTrue(any("to resolve" in x
                            for x in w.get("Need my action", [])), w)

    def test_in_review_with_a_comment(self):
        w = self.where("open", comment=True)
        self.assertIn("Need my action", w)


class SnoozeWakes(unittest.TestCase):
    """LU-1, of mine, snoozed; its change 100 tracked (a component)"""

    def where(self, change_ago):
        r = report()
        ticket(r, "LU-1", owned=True)
        r.add_event("LU-1", r.now - 3 * HOUR, "jira",
                    "Bob: comment: a question", "Bob")
        r.ignored_tickets = {"LU-1": {"mode": "snooze",
                                      "mark": r.now - 2 * HOUR}}
        c = {"num": NUM, "subject": "LU-1 lnet: a change", "owner": "Bob",
             "branch": "master", "url": "https://r/c/+/100",
             "status": "NEW"}
        r.change_subject[NUM] = c["subject"]
        r.change_branch[NUM] = "master"
        r.tracked_items = [(r.now - change_ago, c,
                            [(r.now - change_ago, "Chris: comment ps2")],
                            ("component lnet",))]
        self.r = r
        s = self.s = sections(r)
        return [sec for sec, keys in s.items() if "LU-1" in keys]

    def test_nothing_new(self):
        self.assertEqual(self.where(3 * HOUR), ["Ignored"])

    def test_new_on_its_change(self):
        self.assertNotIn("Ignored", self.where(HOUR))

    def test_said_why(self):
        """Woken: by what, kept for the next gatherings, until I act"""
        secs = self.where(HOUR)
        woken = [x for sec in secs for x in self.s[sec]["LU-1"]
                 if x.startswith("Woken:")]
        self.assertEqual(len(woken), 1, woken)
        self.assertIn("100 Chris: comment ps2", woken[0])
        self.assertIn("LU-1", self.r.woken_by)
        # (gathered again: no longer snoozed, said all the same)
        r = self.r
        r.ignored_tickets = {}
        r.woken, r.woken_by = [], {}
        s = sections(r)
        self.assertTrue(any(x.startswith("Woken:") for sec in s
                            for x in s[sec].get("LU-1", [])))
        # (then answered by me: no longer said)
        r.add_event("LU-1", r.now - 60, "jira", f"{ME}: comment: seen", ME)
        s = sections(r)
        self.assertFalse(any(x.startswith("Woken:") for sec in s
                             for x in s[sec].get("LU-1", [])))


if __name__ == "__main__":
    unittest.main()
