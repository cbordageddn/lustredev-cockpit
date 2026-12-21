"""The local activity: the worktrees and branches of the repository, and the
report files"""

import glob
import os
import re
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor

from .common import (
    FIXUP_RE, REPORT_TICKET, TICKET_DIR_RE, TICKET_RE, WORKERS, git, git_ok,
    subject_key, warn)

# A commit made by a rebase, in the reflog
PICK_RE = re.compile(r"^rebase( -i)? \(pick\)$")


class LocalMixin:
    @staticmethod
    def repo_key(repo, _keys={}):
        """The common git directory of a worktree (the same for all the
        worktrees of a repository: asked once each)"""
        if repo not in _keys:
            _keys[repo] = (git(repo, "rev-parse", "--path-format=absolute",
                               "--git-common-dir") or "").strip()
        return _keys[repo]

    def branch_refs(self, repo):
        """The remote branches commits are looked up in: master and b_* ones
        (no -next, _snap, -beta...) updated in the last 180 days"""
        key = self.repo_key(repo)
        if key not in self.repo_refs:
            refs = []
            out = git(repo, "for-each-ref",
                      "--format=%(committerdate:unix) %(refname) "
                      "%(objectname)",
                      "refs/remotes/*/master", "refs/remotes/*/b_*") or ""
            tips = []
            for line in out.splitlines():
                ts, ref, sha = line.split(" ", 2)
                name = re.sub(r"^refs/remotes/[^/]+/", "", ref)
                if (int(ts) >= self.now - 180 * 86400
                        and re.match(r"^(master|b_[a-z]+[0-9]+_[0-9]+)$",
                                     name)):
                    refs.append(ref)
                    tips.append(sha[:12])
            self.repo_refs[key] = refs
            self.repo_tips[key] = ",".join(tips)
        return self.repo_refs[key]

    def commit_branches(self, repo, hashes):
        """The branch each commit is based on: the remote branch git name-rev
        finds holding its parent or, when none does (a stale remote), the
        one with the fewest commits from it to the parent"""
        refs = self.branch_refs(repo)
        uniq = list(dict.fromkeys(hashes))
        # The parents and the names of the commits, known once looked up
        # (for this run, shared by all the worktrees and branches: a commit
        # does not change), the others asked all at once
        todo = [h for h in uniq if h not in self.commit_parent]
        if todo:
            out = git(repo, "show", "-s", "--format=%h %P", *todo) or ""
            for h, line in zip(todo, out.splitlines()):
                self.commit_parent[h] = (line.split() + ["", ""])[1]
        parents = {h: self.commit_parent.get(h, "") for h in uniq}
        plist = [p for p in dict.fromkeys(parents.values())
                 if p and p not in self.parent_name]
        if plist and refs:
            out = git(repo, "name-rev", "--name-only",
                      *[f"--refs={r}" for r in refs], *plist) or ""
            for p, n in zip(plist, out.splitlines()):
                n = re.sub(r"^remotes/[^/]+/", "", n)
                n = re.sub(r"[~^].*", "", n)
                self.parent_name[p] = "" if n == "undefined" else n
        names = self.parent_name
        result = {}
        for h in uniq:
            p = parents[h]
            name = names.get(p, "")
            # (kept for the tips of the remote branches then)
            ck = (f"{p}|{self.repo_tips.get(self.repo_key(repo), '')}"
                  if p else "")
            if not name and p:
                cached = self.dcache["git"].get(ck, "-")
                if cached is not None:
                    self.branch_cache[p] = cached
                if p not in self.branch_cache:
                    best, best_n = "", None
                    for ref in refs:
                        mb = git(repo, "merge-base", ref, p)
                        if mb is None:
                            continue
                        n = int((git(repo, "rev-list", "--count",
                                     f"{mb.strip()}..{p}") or "0").strip())
                        if best_n is None or n < best_n:
                            best = re.sub(r"^refs/remotes/[^/]*/", "", ref)
                            best_n = n
                    self.branch_cache[p] = best
                name = self.branch_cache[p]
                self.dcache["git"].put(ck, "-", name)
            result[h] = name
        return [result[h] for h in hashes]

    @staticmethod
    def commit_change_ids(repo, hashes, _known={}):
        """The Change-Id of each commit (its first), by its given hash (known
        once looked up: a commit does not change)"""
        uniq = list(dict.fromkeys(hashes))
        todo = [h for h in uniq if h not in _known]
        if todo:
            out = git(repo, "show", "-s",
                      "--format=%h%x1f%H%x1f"
                      "%(trailers:key=Change-Id,valueonly,separator=%x20)"
                      "%x1e", *todo) or ""
            got = {}
            for rec in out.split("\x1e"):
                _, full, cid = (rec.strip("\n").split("\x1f") + ["", ""])[:3]
                if full:
                    got[full] = cid.split()[0] if cid.split() else None
            for h in todo:
                _known[h] = next((c for f, c in got.items()
                                  if f.startswith(h)), None)
        return {h: _known[h] for h in uniq if _known.get(h)}

    def git_sources(self):
        """What the git activity is read from, in the repository: each of
        its worktrees (cwd, "HEAD", its directory: the nearest one of its
        path named after a ticket, its place: "./<path>@<branch>"), then
        each of its local branches (repository, the branch, no directory,
        "@<branch>")"""
        repo = self.o.repo
        if not repo:
            return []
        out = git(repo, "worktree", "list", "--porcelain")
        if out is None:
            warn(f"{repo}: not a git repository, no git activity")
            return []
        sources = []
        for block in out.strip().split("\n\n"):
            fields = dict((ln.split(" ", 1) + [""])[:2]
                          for ln in block.splitlines())
            path = fields.get("worktree", "")
            if not path or "bare" in fields or "prunable" in fields:
                continue
            rel = os.path.relpath(path, self.o.top)
            d = next((m.group(1) for part in reversed(path.split(os.sep))
                      for m in [TICKET_DIR_RE.match(part)] if m), "")
            branch = re.sub(r"^refs/heads/", "", fields.get("branch", ""))
            place = ("./" + rel if not rel.startswith("..") else path) + (
                f"@{branch}" if branch else "")
            sources.append((path, "HEAD", d, place))
        branches = git(repo, "for-each-ref", "--format=%(refname)",
                       "refs/heads") or ""
        sources += [(repo, ref, "", f"@{ref[len('refs/heads/'):]}")
                    for ref in branches.split()]
        return sources

    def scan_source(self, source):
        """The commits of a source, read in parallel with the others: ([(ts,
        hash, subject, action, branch, Change-Id, unpushed info or None)],
        the patches it holds now, in its commits on no remote branch, as
        (Change-Id or "subject:<subject>", branch))"""
        cwd, ref = source[:2]
        local = [ln.split("\x1f", 1) for ln in (git(
            cwd, "log", "-n", "100", "--format=%h%x1f%s", ref, "--not",
            "--remotes", "--") or "").splitlines() if "\x1f" in ln]
        held = set()
        if local:
            lcids = self.commit_change_ids(cwd, [h for h, _ in local])
            held = {(lcids.get(h) or f"subject:{subj}", b)
                    for (h, subj), b in zip(local, self.commit_branches(
                        cwd, [h for h, _ in local]))}
        commits = []
        # (all the entries, newest first, for the versions before a rebase)
        entries = []
        out = git(cwd, "log", "-g", "-n", "1000", "--date=unix",
                  "--format=%gd%x1f%h%x1f%s%x1f%gs", ref, "--") or ""
        for line in out.splitlines():
            sel, h, subject, action = (line.split("\x1f", 3)
                                       + ["", "", ""])[:4]
            m = re.search(r"@\{(\d+)\}", sel)
            ts = int(m.group(1)) if m else 0
            action = action.split(":")[0] or "(no reflog message)"
            entries.append((h, action))
            if ts < self.event_since:
                continue
            if not action.startswith("commit") and not PICK_RE.match(action):
                continue
            commits.append((ts, h, subject, action))
        if not commits:
            return [], held
        branches = self.commit_branches(cwd, [c[1] for c in commits])
        cids = self.commit_change_ids(cwd, [c[1] for c in commits])
        out, seen = [], set()
        for (ts, h, subject, action), branch in zip(commits, branches):
            # Maybe unpushed: an amend (a new version of a patch; not a
            # cherry-pick, a copy of it elsewhere), still in the source and
            # in no remote branch
            unpushed = None
            pick = bool(PICK_RE.match(action))
            if branch and h not in seen and (action == "commit (amend)"
                                             or pick):
                seen.add(h)
                rref = next((r for r in self.branch_refs(cwd)
                             if r.endswith("/" + branch)), None)
                if (git_ok(cwd, "merge-base", "--is-ancestor", h, ref)
                        and not (rref and git_ok(cwd, "merge-base",
                                                 "--is-ancestor", h, rref))):
                    info = git(cwd, "show", "-s",
                               "--format=%H%x09"
                               "%(trailers:key=Change-Id,valueonly,"
                               "separator=%x20)", h) or ""
                    sha, _, cid = info.strip("\n").partition("\t")
                    # (a rebase onto its remote branch only: maybe the
                    # patch pushed, moved; Gerrit's patch set to compare)
                    unpushed = (h, sha, cid.strip(), branch, cwd,
                                *(self.on_remote_base(cwd, h, entries, rref)
                                  if pick else (False, "")), ts, pick)
            out.append((ts, h, subject, action, branch, cids.get(h),
                        unpushed))
        return out, held

    @staticmethod
    def patch_id(cwd, h, _known={}):
        """The patch-id of the commit H: its diff, whatever its base"""
        if h not in _known:
            diff = git(cwd, "show", "--format=", h) or ""
            r = subprocess.run(["git", "-C", cwd, "patch-id", "--stable"],
                               input=diff, capture_output=True, text=True)
            _known[h] = (r.stdout.split() or [""])[0]
        return _known[h]

    def on_remote_base(self, cwd, h, entries, rref):
        """Whether the commit H of a rebase is on its remote branch RREF:
        its first ancestor not made by a rebase (in the reflog ENTRIES)
        is in it; and that base"""
        picks = {x for x, a in entries if PICK_RE.match(a)}
        base = (git(cwd, "rev-parse", "--short=10", h + "^") or "").strip()
        for _ in range(50):
            if not any(base and (p.startswith(base) or base.startswith(p))
                       for p in picks):
                break
            base = (git(cwd, "rev-parse", "--short=10", base + "^")
                    or "").strip()
        return (bool(base and rref) and git_ok(
            cwd, "merge-base", "--is-ancestor", base, rref), base)

    def report_files(self):
        """The report files and their tickets, by the reports pattern: (the
        ticket, the name standing for it, the file), the name being the
        ticket maybe with a suffix (LU-12345_short_summary), each file
        once (a link to another is not read again)"""
        pattern = self.o.reports
        if not pattern:
            return []
        head, _, tail = pattern.partition(REPORT_TICKET)
        rx = re.compile(re.escape(head) + r"([^/]+)" + re.escape(tail) + "$")
        out, seen = [], set()
        for path in sorted(glob.glob(glob.escape(head) + "*"
                                     + glob.escape(tail))):
            m = rx.match(path)
            t = m and TICKET_DIR_RE.match(m.group(1))
            real = os.path.realpath(path)
            if t and os.path.isfile(path) and real not in seen:
                seen.add(real)
                out.append((t.group(1), m.group(1), path))
        return out

    def report_entries(self, path):
        """The dated entries of a report file, each starting with a heading
        of the report_entry pattern: [(epoch, title, text)], the title being
        the rest of its heading or else the first line of its text"""
        heading = self.o.report_entry
        try:
            with open(path, errors="replace") as f:
                lines = f.read().split("\n")
        except OSError:
            return []
        out, cur = [], None
        for ln in lines:
            m = heading.match(ln)
            if m:
                g = m.groupdict()
                try:
                    ts = int(time.mktime((
                        int(g["Y"]), int(g["m"]), int(g["d"]),
                        int(g.get("H") or 0), int(g.get("M") or 0),
                        int(g.get("S") or 0), 0, 0, -1)))
                    time.strptime(f"{g['Y']}-{g['m']}-{g['d']}", "%Y-%m-%d")
                except (ValueError, OverflowError):
                    cur = None
                    continue
                cur = [ts, (g.get("title") or "").strip(), []]
                out.append(cur)
            elif cur is not None:
                cur[2].append(ln)
        entries = []
        for ts, title, body in out:
            text = "\n".join(body).strip("\n")
            first = next((ln.strip(" -") for ln in body if ln.strip()), "")
            entries.append((ts, title or first, text))
        return entries

    def local(self):
        """The local activity: the report files, and the commits of the
        worktrees and branches of the repository (each once, with the
        directory of its worktree when it has one)"""
        if self.report_mode:
            for key, d, path in self.report_files():
                name = os.path.basename(path)
                entries = self.report_entries(path)
                # Its dated entries, or else its last modification
                if not entries:
                    entries = [(int(os.stat(path).st_mtime), "", "")]
                for ts, title, text in entries:
                    if ts < self.since:
                        continue
                    if len(title) > 100:
                        title = title[:100] + "..."
                    self.add_event(key, ts, "report",
                                   f"{name}: {title}" if title else name)
                    self.report_texts[(key, self.fmt(ts))] = text
                    if self.o.top and os.path.isdir(
                            os.path.join(self.o.top, d)):
                        self.add_dir(key, d)
        sources = self.git_sources()
        if not sources:
            return
        common = (git(self.o.repo, "rev-parse", "--path-format=absolute",
                      "--git-common-dir") or "").strip()
        if common:
            self.repos.setdefault(common, self.o.repo)
        with ThreadPoolExecutor(WORKERS) as pool:
            scans = list(pool.map(self.scan_source, sources))
        done = set()
        # Where each patch is, by its branch: the worktrees and branches
        # holding it now (a branch once, with its worktree when it has one)
        for (_, _, _, place), (_, held) in zip(sources, scans):
            for patch in held:
                places = self.cid_places.setdefault(patch, [])
                if place not in places and not (
                        place.startswith("@") and any(
                            p.endswith(place) for p in places)):
                    places.append(place)
        # The patches by subject, for the fixup commits (fixup!, squash!,
        # amend!) to go with the patch they are to be folded into
        by_subject = {}
        for commits, _ in scans:
            for _, _, subject, _, _, cid, _ in commits:
                if cid and not FIXUP_RE.match(subject):
                    by_subject.setdefault(subject, cid)
        for (_, ref, d, place), (commits, _) in zip(sources, scans):
            for ts, h, subject, action, branch, cid, unpushed in commits:
                if (ts, h) in done:
                    continue
                done.add((ts, h))
                m = FIXUP_RE.match(subject)
                if m and not cid and m.group(2) in by_subject:
                    # (shown as "fixup: <hash>" among its target's commits)
                    action, subject = m.group(1), m.group(2)
                    cid = by_subject[subject]
                key = subject_key(subject)
                if not TICKET_RE.match(key):
                    # (else its worktree, or its branch)
                    key = d or place.split("@")[0] or place[1:]
                cid = cid or f"subject:{subject}"
                self.cid_subject.setdefault(cid, subject)
                self.add_event(key, ts, f"git-{branch}" if branch else "git",
                               f"{action}: {h} {subject}", cid=cid)
                if d:
                    self.add_dir(key, d)
                    wt = place.split("@")[0]
                    wts = self.dir_worktrees.setdefault((key, d), [])
                    if wt not in wts:
                        wts.append(wt)
                self.subjects.setdefault(subject, key)
                if unpushed:
                    self.unpushed_cands.append(unpushed)

    # --- Gerrit ---
