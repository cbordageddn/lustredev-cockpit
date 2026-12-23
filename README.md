# lustredev-cockpit

A cockpit for Lustre development work: one place that gathers everything
you work on, tells you what needs your action now, and lets you act on it.

It reads, for each ticket:

- **JIRA**: its status, comments, mentions of you, links, sub-tasks;
- **Gerrit**: its changes on every branch, their reviews, votes,
  unresolved comments, Maloo results, and the changes waiting for your
  review;
- **git**: your local clone of the repository (its worktrees and
  branches), commits not pushed yet, patches not backported;
- **report files**: your notes (`<ticket>/report.md`).

And it answers three questions:

- **What needs me now?** A todo list in sections: *Need my action* (with
  the reason: a new comment, a negative vote, a failed test, a ticket to
  start or to resolve...), *Urgent*, *Waiting* for an answer or for other
  tickets, *Not backported*, *To review*.
- **What did I do?** A report of a period (`-r`), by ticket, with a recap.
- **What else should I follow?** Sections of your own, built from sources
  (components, tickets by hand, changes you reviewed or are in CC of, what
  was created lately...) and filters, on pages of your own.

Its local web page (the default; `-t` prints on the terminal instead) is
where you work: comment and change statuses in JIRA, reply on Gerrit, add
reviewers, open test results, note, snooze or mute a ticket, and run your
own scripts on a ticket or a change. It updates itself in the background
and says what changed.

It is made for Lustre as developed on
[review.whamcloud.com](https://review.whamcloud.com) and its JIRA: master
patches in `fs/lustre-release`, tested by jenkins and Maloo. The project of
any other branch you backport to (such as `b_es6_0`, in
`ex/lustre-release`) is read from its changes on Gerrit.

## Install

1. Install and configure the tools of
   [llm_code_and_review_tools](https://github.com/lustre-tools/llm_code_and_review_tools)
   (their `install.sh`), and check that `jira` and `gc` work with your
   logins.
2. Clone this repository, and run `lustredev-cockpit` from it (or put it
   in your `PATH`). When the tools are installed in a virtualenv, it re-runs
   itself with the Python of the `gc` or `jira` command.
3. Open http://localhost:8765/, then **⋯ > Settings**: set your local
   clone of lustre-release, your report files and the branches you
   backport to.

## Requirements

- Python 3, standard library only (the web server included; the page
  loads nothing from the internet).
- `git`, and a local clone of the repository (`repo` in the settings),
  for its worktrees, branches and commits.
- The tools of llm_code_and_review_tools, installed and configured. Their
  Python packages are used directly, so their logins, servers and JIRA
  instances apply (the Cloud projects routed as for the `jira` command):
  - `jira_tool` (the `jira` command) and `gerrit_cli` (`gerrit`/`gc`):
    needed for JIRA and Gerrit. Without them, it warns and shows only
    git and the report files, as with `-J -G`.
  - `maloo_tool` (`maloo`), optional: Maloo's test queue, to know that a
    failed session is being run again. Without it, only the retests said
    on Gerrit are seen.
  - `release-priority`, optional: the release priorities and blockers in
    Urgent. Without it, a warning, and Urgent has only the changes with
    the urgent hashtag.
- `tmux`, only for the action scripts that use it.
- Node.js, only to run the tests of the page.

## Usage

```
lustredev-cockpit [--report|-r] [--text|-t] [-p PORT] [-d DAYS] [-n N]
                  [-b BRANCHES] [-J] [-G] [-F] [-c|-C] [-w COLS] [TICKET]
```

| Option | Meaning |
|---|---|
| `-r`, `--report` | The report of what was done instead of the todo list (the default) |
| `-t`, `--text` | Print on the terminal instead of serving the web page |
| `-p PORT`, `--port PORT` | The port of the web page on localhost (default 8765, 0 for any free port) |
| `-d DAYS` | Look back DAYS days, `-1` for no limit (default 300, 7 with `-r`) |
| `-n N` | Only the last N activities of each ticket (default 5, all with `-r`) |
| `-b BRANCHES` | The branches master patches are backported to, comma-separated (default: those of the settings, else none) |
| `-J`, `-G` | Do not query JIRA, Gerrit |
| `-F` | Fetch every detail again, ignoring the cache |
| `-c`, `-C` | Always, never color the output |
| `-w COLS` | Wrap at COLS columns, 0 for none (default: terminal width) |
| `TICKET` | Only what concerns this ticket (e.g. `LU-12345`) |

Examples:

```
lustredev-cockpit                  # the web page, http://localhost:8765/
lustredev-cockpit -t               # what is left to do, on the terminal
lustredev-cockpit -t -r            # what happened in the last 7 days
lustredev-cockpit -t -r -d 14      # in the last 14 days
lustredev-cockpit -t LU-12345      # one ticket
```

The web page answers only on localhost, and only to itself: a request
from another site open in the browser is refused, so that it cannot post
in your name or run your scripts.

## The report (`-r`)

What happened in the period, with your own activity in bold:

- **Summary**: what you did.
- **My tickets**: what happened on each of yours, and why each one waits
  or needs your action.
  Each has a recap of the period, in all and by branch: patch sets
  pushed, days worked on it (days with an activity of yours), comments of
  others you resolved, comments of yours and of others. On the page it
  is a small table (a row per branch), and the tickets can be sorted by
  the totals (last activity, patch sets, days worked, comments resolved,
  comments).
- **My tickets, activity of others only**: your tickets with activity in
  the period, none of it yours.
- **Reviews**: the changes of others you reviewed.
- **Other contributions**: the other tickets you worked on.

Each activity line gives its date, its source and what happened:
- **JIRA**: comments, edits, status changes.
- **Report files**: their dated entries, else their modification.
- **git**: commits and amends from each worktree's reflog. An amend not in
  any patch set of its change is marked as not pushed. In the todo list,
  the commits of a change abandoned (all the changes of its Change-Id on
  its branch abandoned) are left out.
- **Gerrit**: uploads, reviews, votes, comments, CI results.

## The todo list (the default)

Your JIRA tickets and the tickets of your open changes, with everyone's
last activity on them, in sections:

- **The reasons of a ticket**, at its top: a box per change (a change
  and its backports: same Change-Id), with its subject, and a row per
  branch giving the change, then what it needs, one reason per line
  (its details in grey); the JIRA and ticket reasons in boxes of their
  own.
- **Need my action**: each ticket gives its reasons, which are:
  - **Someone else spoke last**, on JIRA or on one of its changes: a
    new comment (resolved or not, on an open change, or on a merged one
    since its merge), or a negative vote still standing.
  - **Unresolved comments** on an open change, with the number of
    defects among them.
  - **A mention of you**, on a JIRA ticket that isn't yours or on a
    change of someone else, with nothing from you since.
  - **A commit not pushed**: a `git commit (amend)` or a commit made by a
    rebase in a worktree, still on its branch, in no remote branch and in
    no patch set of its change, and made after its current patch set (an
    older one was replaced). A rebase onto its remote branch that only
    moves the patch of the current patch set (the same diff) is not one:
    nothing to push.
  - **A backport made from an old patch set** of its master change: its
    `Lustre-commit:` line (`TBD (from <sha>)` or the landed commit) names
    an older patch set than the current one. This applies to the backport
    on Gerrit and to an unpushed local amend of it.
  - **A change of yours based on an old patch set** of another change
    that it no longer applies on: to rebase. Gerrit cherry-picks each
    change on its own, so one that still applies is only shown, in grey,
    on its Status line. Whether it applies:
    - its parent merged: asked to Gerrit (whether it can submit the change
      on its branch now), kept by the change's commit (a conflict until a
      new patch set, applying for a day; `-F` asks again);
    - else, on the parent's current patch set, tried with `git
      merge-tree` (no checkout; the missing commits fetched once, from the
      remote of the change's project).

    When it can't be tried, it says "may conflict, not checked".

    Applying is not being right: the base's own code may have changed
    under it. So it also compares the code of the base's patch set it is
    on with the current one (for a merged base, what landed), the
    commit messages and line numbers left out: "same code", else the
    files whose changes differ, "(also here)" on those it changes too,
    and a "ps2..ps3" link to Gerrit's comparison of the two patch sets.
    A file changed in both is a reason: "check". The ⊘ after it ignores
    that old base patch set.
  - **A bot's notice** on the current patch set:
    - conflicts with master-next, or with another change;
    - not landable, master moved on;
    - cannot be cherry-picked to a branch;
    - removed from master-next;
    - Janitor testing failed;
    - not tested by Maloo (Test-Parameters to fix);
    - a note from another Patch Watcher run.
  - **A change of yours ready but with too few reviewers**: built and
    tested, with no defect left, and fewer than 2 reviewers on master (1
    on other branches).
  - **A change of someone else on a ticket assigned to you**: add
    yourself as a reviewer, and set the ticket to "In Progress" if it is
    still open.
  - **An open ticket with nothing in review**: to start. If its patches
    are all merged, to resolve.
  - **A ticket "In Review" with nothing in review** and nothing it waits
    for: set what it waits for.
  - **Everything it waits for is done**:
    - all its sub-tasks are done: to resolve;
    - a ticket it waits for (set by hand) is done: to handle;
    - the changes it waits for are merged on all their branches: to
      resolve.
  - **A change it waits for missing**: nothing pushed on one of the
    branches it waits for.
  - **A red note**.
  - **Nothing said by you yet** on a ticket of yours with activity, or
    something new after it was marked as handled.
- **Urgent**: the changes that are urgent and concern you.
  - **On master**, from `release-priority me`: the release priorities
    and blockers (`218_review_priority`, `218_review_blocker`) that are
    yours or that you review. The other changes it suggests reviewing are
    left out.
  - **With the urgent hashtag** of the settings (`urgent_hashtag`): the
    open changes that are yours, or that you review and haven't voted on.
  A change whose ticket is in another section shows that ticket's card,
  as there, with why it is urgent, the change, and chips going to the
  ticket in its other sections; another one gives why it is listed, its
  branch, status, who it waits on and the action. A "Why:" filter on the
  page.
- **Being retested**: a change whose every failed enforced test session
  is being run again (a retest said on Gerrit, or the session in Maloo's
  test queue) waits for its results: its -1 from Maloo is not a reason.
- **Waiting for others**: you spoke last, or a change waits for
  review, build or tests.
- **Waiting for other tickets**: blocked by JIRA links or open sub-tasks,
  or set by hand to wait for the changes of other tickets on some branches
  while one of them is in review (nothing pushed, or all merged: Need my
  action); unless someone is to be answered (on JIRA or on a change): then it is in
  Need my action, with what blocks it.
- **Not backported**: your patches merged on master and missing on one of
  the backport branches, plus those of the components followed. Each
  entry lists the branches it is missing on. This is checked on Gerrit
  alone, whatever the local branches and worktrees:
  - **Project:** each branch's own Gerrit project, that of its changes
    (e.g. `fs/lustre-release` for `b2_18`, `ex/lustre-release` for
    `b_es6_0`), found once and saved.
  - **Period:** each branch's patches since it left master. Gerrit tells
    which branches hold a master commit, so the branch point is found by
    halving the dates of your merged changes, and saved.
  - **Backported** means a change on the branch, merged, with the same
    Change-Id, naming that Change-Id in its message, or naming the master
    change in a `Lustre-change:` line (a backport squashing several
    patches). An open one gives a "backport is in review" note.
- **To review**: changes waiting for your review (not voted on their
  current patch set, or asked again after a -1).
- **Tracked**: tickets, changes and components followed (in the terminal;
  on the page, what your own sections are made of).
- **Your own pages** (the page menu, **+ New page**): each shows its own
  sections, and the default sections you add to it from the sections
  menu (its group **Add predefined section**: Need my action...; **✕
  Remove from page** takes one
  out, the todo list keeping it).
- **Your own sections** (on the page): made with **+ New section…** at
  the end of the sections menu, changed with their **Edit** button. Each takes the
  tracked entries of its sources, what any of them brings (components on
  Gerrit and/or JIRA, the changes and tickets you commented on, reviewed,
  watched..., tickets and changes added by hand, those created in JIRA or
  on Gerrit in the last days or between two dates), then keeps those
  passing all its filters (state, ticket, branch, its ticket's sections
  in the todo list and the kinds of its reasons there, your review or
  what you did on it: reviewed, commented, cc..., mine, created, a
  search). The = before a filter row turns into ≠ when
  clicked: its values are then left out ("Author ≠ me": the changes of
  the others). A component brings your changes too. The sources are each
  fetched on their own, the filters applied in the page. A tracked entry
  in none of them is not shown.
- **Ignored**: tickets muted or snoozed. A snoozed ticket comes back with
  something new on it, or on one of its changes to review or tracked; a
  "Woken:" line then says by what, until you act on it.

## The web page (the default)

The same report and todo list as collapsible sections. The report for the
last 7, 14 or 30 days is at `/?report=DAYS`, a ticket alone at
`/?ticket=KEY`. On the page you can:

- **The bar**: the current section (a menu to go to another, ‹ › to the
  previous and the next one), ▲ n/N ▼ to step through its tickets (also
  `j` / `k`; a click on n/N: the list of its tickets, to go to one), 🔍
  (or `/`) opening "Go to ticket" over the bar, the
  time it was generated (with its day once older than a day) and the
  period, ☰ to show the side list of the section's tickets when it is
  hidden (its ⤒: the top of the section, its title: the sections, ‹ ›:
  the previous and the next section), ↶ ↷ back to where a jump left you
  and forward again (a jump to a section, a ticket, a reason...; not the
  steps of ▲ ▼), ↻ to refresh, and a "⋯" menu with
  the views (todo list, reports), Full refresh and Settings. A service
  down shows there in red, in short.
- **Unresolved comments**: "N unresolved comments" on a change, clicked,
  lists its open threads (its change opened if folded). A thread's place
  ("file.c:4377 (ps2)") shows its first comment in the comments of the
  message that published it (all the events shown if that one was not);
  **Gerrit ↗** after a thread or a comment opens it on Gerrit.
- **Add a reviewer**: the **+** after the reviewers of an open change (in
  a ticket's branches, and on a change's card) opens a field: as you
  type, the people Gerrit suggests for that change; Enter or a click
  picks one, and its **Add** button adds it on Gerrit. A "reviewer to
  add" reason opens that field when clicked.
- **Comment on a change**: **💬 Comment…** under the events of each change
  (Git/Gerrit tab, beside "Show all") posts a comment of yours on Gerrit,
  resolved unless "Unresolved" is checked. In it, as in a reply and in
  Ping…, "@" then a few letters completes a person from Gerrit
  (inserted as @<email>, a mention Gerrit notifies).
- **Ping the reviewers**: **Ping…** after the reviewers of an open change
  of your tickets, when one has not voted yet, opens a box with the
  message "ping (except <those who voted>)", to edit, then **Post** (a
  resolved comment on Gerrit, which its reviewers are told of) or
  **Cancel**.
- **Your review on an older patch set**: its chip says what changed
  since, by Gerrit (what a rebase brought left out): "(now ps5, same
  code)", in the colour of your vote, as reviewed on the current one, or
  "(now ps5, code changed in a.c, b.h)", in yellow; a click opens
  Gerrit's comparison of the two patch sets. The "my review outdated"
  filter takes the second only. Kept in `patchset-diffs.json`.
- **A card's title** opens what the card is: a ticket in JIRA, a change
  (To review, Urgent, the changes of your sections) on Gerrit, its ticket
  then behind "Jira ↗". "↗" opens the ticket alone in the cockpit.
- **Refresh** (↻, and the background updates): update the page it is
  run from. From the todo list, the sources of the sections of your other
  pages keep their last answers; from a page of yours, only its sections'
  sources are asked again, the rest kept as last answered. "Full
  refresh" also ignores the cached details.
- **After an action** (a comment, a reply, a status, a reviewer...): if
  it moved its ticket, a box in the corner, above that of the background
  updates, says where it went ("Need my action → Waiting for others",
  or no longer listed), the new section a link to it.
  After a snooze, a mute, "consider again", "handled" or setting what a
  ticket waits for (moved or not), it says what was done, and its
  **Cancel** undoes it.
- **Background updates**: the page stays as it is; a box in the corner
  says what changed (new, moved, other reason, new activity, gone), by
  the section each entry is in (its last activity before on hover; a
  change gone but still tracked says it: "now only tracked (component
  lnet)"), each
  entry with a link to its card as shown and a ↻ that reloads the page
  then shows that card; ↻ Reload applies them all, Dismiss hides them.
  Once reloaded, what changed is listed at the top of the page ("What
  changed since…": new, moved, other reason, new activity, gone), each
  entry with a × to remove it from the list, each group with "× Remove
  all"; an entry hidden by a filter of its section is shown all the same
  when its link is clicked. A moved entry says only why: what woke it
  from a snooze, else the reasons that changed, else "no longer
  snoozed".
- **↻ on a ticket**: update that ticket alone, in a few seconds. The
  tickets depending on it are updated too: JIRA links, sub-tasks, "waits
  for". It does not see new tickets, new changes to review, or mentions
  elsewhere.
- **Write a note** on a ticket. A red note puts it in "Need my action".
- **Ignore an event**: click a red event to ignore it, or to consider it
  again ("ignoring…" on it meanwhile; then the message in the corner
  says it, with a Cancel). You can also mute or snooze a whole ticket.
- **Beta warning**: printed at each start, and shown on the web page at
  the first visit until you click "I understand" (in that browser).
- **Star a ticket**: the ☆ on the left of its title, ★ once starred, on
  all its cards (kept with the page's other choices); a star for its dot
  in the lists of tickets; each section's filters have "★ starred",
  showing only its starred tickets.
- **Mark a ticket as handled**: its events until then ask nothing. A
  ticket marked has a green "handled" button in its header and a green
  line saying since when, each removing the mark.
- **Set what a ticket waits for**: other tickets, maybe on some branches.
  The dialog suggests the tickets linked in JIRA, those sharing a
  worktree, and those named in its description and comments (a backport
  job naming the ticket to backport), the last as buttons filling a row;
  those already in a row are no longer suggested.
- **Track** a ticket, a change, or the open changes of a component.
- **Not backported**: add a component to follow, and filter by branch
  and by why each patch is listed (yours, or its component).
- **Filter** by priority and severity.
- **More filters** in a section's Filters panel, its "More" row: **⧩ Add
  filters…** opens the filters of your sections (state, ticket, people,
  branch, created, me, a search, each row = or ≠), with a preview, on the
  section's entries. The row then says what they keep (click: change
  them, ✕: clear them), as does the panel's "Showing n of N"; Reset
  clears them too. Your own sections have it too, on the entries their
  own filters (Edit) keep.
- **Run an action**: buttons set in Settings > Actions, each with its
  label, its place (on each ticket; on each change: its row in the
  branch boxes; or on each change to review: its card in To review) and
  its script, in bash or in Python (**+ Add a bash action**, **+ Add a
  Python action**, or its language changed in its row), kept in
  `~/.config/lustredev-cockpit/actions/<label>.sh` or `<label>.py`
  (`actions.json` lists them); its first line says its language
  (`#!/usr/bin/env python3`), a Python one reads the variables in
  `os.environ`. Its edit window says where its output goes: not kept
  (shown only when it fails within 2 s), in the terminal running
  lustredev-cockpit (each line after the time, the action and the
  ticket), or in the page (a box at the corner, filled as it writes,
  kept until closed). Actions of the same label share their
  script (one on the tickets and one on the changes, say); a new label
  renames them all, and their script. A script gets `TICKET_NUM`, `TICKET_TITLE`, `TICKET_STATUS`,
  `TICKET_ASSIGNEE`, `TICKET_JIRA_URL`, `TICKET_GERRIT_URL`,
  `TICKET_GERRIT_URLS`, `TICKET_DIR`, `TICKET_TODO_STATE` (its sections
  in the todo list), `TICKET_TODO_REASON` (its reasons there, one line
  per category), `REASON` (the reasons where its
  button is, one per line), `ACTION_TARGET` (what its button is on:
  `ticket`, `change` or `review`) and, on a change, `CHANGE_NUM`, `CHANGE_URL`,
  `CHANGE_BRANCH`, `CHANGE_SUBJECT`, `CHANGE_STATUS`, `CHANGE_OWNER`.
- **See a commit**: the "Commit" button of a change (in the Git/Gerrit
  tab, or in the header of a change's card, as those to review) opens its current patch set's message and files, asked to Gerrit
  then, in a window with a tab each.
- **Jump to a reason**: click the reason of a ticket to show where it
  comes from.
- **Copy** a ticket's key, and **mark all as seen**.
- **Settings**: change the defaults, which are written to the config file.

The collapsed parts and the filters are remembered. A collapsed part opens
again when something new happens in it.

## Configuration

`~/.config/lustredev-cockpit/config.ini` holds the defaults of the options,
in a `[defaults]` section (the Settings dialog writes it):

```ini
[defaults]
days = 7
todos_days = -1
max_events = 0
todos_max_events = 5
branch = b2_15, b2_16
urgent_hashtag = urgent
port = 8765
jira = yes
gerrit = yes
# The local git clone (its directory, whose worktrees and branches are
# read), an absolute path (~ allowed); empty or not set: no git activity
repo = /home/me/lustre/lustre-release
# The report files, <ticket> standing for the ticket (maybe with a
# suffix, e.g. LU-12345_short_summary); default: <ticket>/report.md in
# the repository's directory; empty: none
reports = /home/me/lustre/<ticket>/report.md
# The heading of the dated entries of a report file
report_entry = "# YYYY-MM-DD( HH:MM(:SS))"
# The sections of a ticket (Links, Jira, Git/Gerrit, Files): tabs, or
# dividers (one under the other)
subsections = tabs
# The sections of the todo list in their order (the others after them, as
# made), and those not shown; set in the Settings dialog
sections_order = Need my action, Urgent, To review
sections_hidden = Ignored
```

In `report_entry`:
- `YYYY MM DD HH MM SS` stand for the date and time.
- `(...)` marks an optional part.
- The rest of the heading line is the entry's title.

The ticket of a worktree comes from its path, from the first part that
looks like a ticket key.

## Cached state

In `~/.cache/lustredev-cockpit/`, written from the web page:

| File | Content |
|---|---|
| `notes.json` | The notes on the tickets |
| `ignored.json` | The events ignored |
| `ignored-tickets.json` | The tickets muted or snoozed |
| `woken.json` | What woke each snoozed ticket that came back |
| `backports.json` | What tickets wait for, set by hand |
| `patchset-diffs.json` | The files a change changed between two of its patch sets, by Gerrit |
| `mergeable.json` | Whether Gerrit can submit a change based on an old patch set of a merged one, by its commit |
| `branch-points.json` | The Gerrit project of each backport branch, when it left master, and which master commits it holds, from Gerrit |
| `handled.json` | The tickets marked as handled |
| `tracked.json` | The tickets and changes no longer tracked ("no"), and the components whose backports are followed (`bpcomponent:`) |
| `collapsed.json` | The collapsed parts, the filters, your own sections (`CSECTIONS`), pages (`CPAGES`) and the default sections of each (`CPAGEDEF`) |
| `timings.json` | How long the last runs took, for the progress shown |
| `details-*.json` | Gerrit and JIRA details, fetched again only when their change or ticket was updated |
| `responses-gerrit.json`, `responses-jira.json` | The last answers of Gerrit and JIRA, by request, used when they cannot be reached (dropped after 30 days without being received again) |

When Gerrit or a JIRA instance cannot be reached (no connection, a
timeout, or a server error), its answers come from `responses-*.json`.
The title then ends with the error in red, and the date of the oldest
answer used, e.g.:

```
# Todo report 2026-12-11 11:26 with no time limit (error from JIRA jira.whamcloud.com: HTTP 503, cache from 2026-12-11 10:40)
```

Each JIRA instance is handled separately.

## Tests

`tests/run` runs the tests, offline, in a few seconds, with the Python of
the `gc` command (or `$LD_PYTHON`):

- `tests/test_server.py` (Python): the tickets and changes the server
  gathers and lists for your sections (yours a source brings too, every
  reason kept, tickets by hand and their subtasks, every page of a JIRA
  search, the subtasks and epic tickets, the changes of the main
  sections), the sections switched off, a failed enforced test, Waited
  by.
- `tests/test_rules.py` (Python): why a ticket of yours is in "Need my
  action" or not, one situation each with its reason: a new comment on
  JIRA or on a change (resolved or not; yours last, a bot's, before the
  mark of handled: none), on a merged change since its merge (before it,
  its ticket done: none), a negative vote (being retested: none), an
  enforced test failed, unresolved comments, to start, sub-tasks done.
- `tests/test_http.py` (Python): the web service, a real one on empty
  directories, without JIRA nor Gerrit: the page may use it, another site
  may not (another host, another origin, a form or a text posted).
- `tests/test_page.mjs` (Node): the page's whole script parses; which
  entries a section takes (what any of its sources brings, several
  components included), its filters and their counts, the people of a
  ticket and of a change, the dates, the saved sections of before, what
  the background updates report.

`tests/run --live` also checks, against the real JIRA and Gerrit on a copy
of your state (about two minutes), that the todo list misses none of the
tickets assigned to you, of those created lately, nor of the changes you
are in CC of, and that every open change of yours where someone else
wrote last puts its ticket in "Need my action".

## Layout

```
lustredev-cockpit          the executable
lustredev_cockpit/
  main.py                 entry point
  options.py              command line and config file
  common.py               shared helpers, config and cache files
  tools.py                the jira and gerrit packages
  local.py                git worktrees, branches and report files
  gerrit.py               Gerrit: changes, states, backports
  jira.py                 JIRA: tickets, activity, links
  report.py               gathering, and updating one ticket
  sections.py             sections and reasons
  render.py               text output
  page.py                 the web page, made from:
    page.html             its HTML (a Python format string)
    page.css              its style
    page.js               its script (the server's values in JSON blocks)
  server.py               the local web service
tests/                    the tests (tests/run)
```

## License

BSD 2-Clause. See [LICENSE](LICENSE).
