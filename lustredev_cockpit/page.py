"""The web page: the colored text report made into html"""

import html
import json
import os
import re
import time
from urllib.parse import quote

from .common import (ANSI_RE, BETA_TEXT, TICKET_RE,
                     backport_branches, subject_key)

# --- Web page ---
# The page is made from the colored text report: the indentation of its lines
# gives their nesting, "#" and "##" lines starting a section and a ticket.
ANSI_STYLES = {"1": "font-weight:bold", "2": "opacity:.6",
               "4": "text-decoration:underline",
               "9": "text-decoration:line-through;opacity:.6",
               "31": "color:#c62828", "32": "color:#2e7d32",
               "33": "color:#b26a00", "34": "color:#1565c0",
               "35": "color:#8e24aa", "36": "color:#00838f"}
URL_RE = re.compile(r"https?://[^\s<>\"')]+[^\s<>\"').,;:]")


# The page: its HTML (a format string of the values of each report), its
# style and its script (plain files, put in as they are)
def _read(name):
    with open(os.path.join(os.path.dirname(__file__), name)) as f:
        return f.read()


PAGE, PAGE_CSS, PAGE_JS = _read("page.html"), _read("page.css"), \
    _read("page.js")


def ansi_to_html(s):
    """S, escaped, its colors as spans and its URLs as links"""
    out, open_span = [], False
    for part in re.split(r"(\x1b\[[0-9;]*m)", s):
        m = re.fullmatch(r"\x1b\[([0-9;]*)m", part)
        if m:
            if open_span:
                out.append("</span>")
                open_span = False
            styles = [ANSI_STYLES[c] for c in m.group(1).split(";")
                      if c in ANSI_STYLES]
            if styles:
                out.append(f'<span style="{";".join(styles)}">')
                open_span = True
        elif part:
            esc = html.escape(part, quote=False)
            out.append(URL_RE.sub(
                lambda u: f'<a href="{u.group(0)}" target="_blank">'
                          f'{u.group(0)}</a>', esc))
    if open_span:
        out.append("</span>")
    return "".join(out)


def after_text(content, text, add):
    """The html CONTENT with ADD after the first TEXT out of its tags"""
    out, done = [], False
    for part in re.split(r"(<[^>]+>)", content):
        if not done and not part.startswith("<") and text in part:
            part = part.replace(text, text + add, 1)
            done = True
        out.append(part)
    return "".join(out)


def jump_links(content):
    """The ticket keys of the html CONTENT, out of its tags and links, as
    links jumping to their sections"""
    out, in_a = [], False
    for part in re.split(r"(<[^>]+>)", content):
        if part.startswith("<"):
            in_a = (part.startswith("<a ") or in_a) and part != "</a>"
        elif not in_a:
            part = re.sub(r"\b[A-Z][A-Z0-9]*-[0-9]+\b",
                          lambda m: f'<a class="jump" data-key="{m[0]}" '
                                    f'href="/?ticket={m[0]}">{m[0]}</a>',
                          part)
        out.append(part)
    return "".join(out)


def bar_info(rep):
    """What the page's bar says of the report REP after when it was
    generated: the period, and the services not reached (in red, short,
    their errors in full on hover)"""
    out = f' <span class="per">\u00b7 {rep.period()}</span>'
    for s, (err, oldest) in sorted(rep.fallback.down.items()):
        short = f"{s.split()[0]} down" + (
            f" \u00b7 cache {time.strftime('%H:%M', time.localtime(oldest))}"
            if oldest else " \u00b7 no cache")
        full = f"error from {s}: {err}, " + (
            f"cache from {rep.fmt(oldest)}" if oldest else "no cache")
        out += (f' <span class="down" title="{html.escape(full)}">'
                f'{html.escape(short)}</span>')
    return out


def text_to_html(text, title, ticket=None, section=None, report=None,
                 rep=None):
    """The page of a text report, each line with deeper ones under it
    collapsible, all of them open; TICKET or SECTION the one it is limited
    to; REPORT the days of the report (what was done), else the todo
    list; REP the report, for the bar (its title line is left out)"""
    lines = []
    for raw in text.split("\n"):
        plain = ANSI_RE.sub("", raw)
        if not plain.strip():
            continue
        if plain.startswith("### "):
            level = -1.5
        elif plain.startswith("## "):
            level = -1
        elif plain.startswith("# "):
            level = -2
        else:
            level = len(plain) - len(plain.lstrip(" "))
        content = ansi_to_html(raw.strip(" ") if level >= 0 else raw)
        # The tickets a ticket is blocked by, waits for or is waited by:
        # links to them
        if plain.strip().startswith(("Blocked:", "Waits for:",
                                     "Waited by:")):
            content = jump_links(content)
        lines.append((level, content, plain))
    out = []
    cur = {"section": ""}

    def emit(i, end):
        """Lines I to END as html, each with the deeper ones after it under
        it"""
        while i < end:
            level, content, plain = lines[i]
            j = i + 1
            while j < end and lines[j][0] > level:
                j += 1
            if j > i + 1:
                cls = {-2: "l0", -1: "l1"}.get(level, "")
                if level == -1:
                    # A ticket, or a change: its note, by its key, and its
                    # title as a link to the page of its ticket alone
                    words = plain[3:].split(" ")
                    words[0] = subject_key(words[0])
                    key = html.escape(words[0])
                    tk = next((w for w in words[:2] if TICKET_RE.match(w)),
                              None)
                    # The button copying the ticket's name, right after it
                    if TICKET_RE.match(words[0]):
                        content = after_text(
                            content, key,
                            f'<button class="cpbtn" data-key="{key}" '
                            f'title="Copy {key}">\u29c9</button>')
                    if tk and tk != ticket:
                        content = (f'<a class="tlink" '
                                   f'href="/?ticket={quote(tk)}" '
                                   f'target="_blank" '
                                   f'title="Open {tk} alone in a new tab">'
                                   f'{content}</a>')
                    # The color of a change to review, to filter by
                    col = ""
                    if cur["section"].startswith("To review"):
                        c = {"#c62828": "r", "#b26a00": "y",
                             "#2e7d32": "g", "#00838f": "m"}
                        col = next((v for k2, v in c.items()
                                    if k2 in content), "n")
                        col = f' data-col="{col}"'
                    tbtn = (f'<button class="rbtn" data-key="{key}" '
                            f'title="Update {key} alone (a few seconds), '
                            f'less complete than Refresh: new tickets, '
                            f'changes to review and mentions elsewhere are '
                            f'not seen">\u21bb</button>'
                            f'<button class="tbtn" data-key="{key}"></button>'
                            f'<button class="tbtn bbtn" data-key="{key}">'
                            f'</button>'
                            if TICKET_RE.match(words[0]) else "")
                    # On the page of a ticket, its own section is not
                    # collapsible
                    fixed = " fixed" if ticket and words[0] == ticket else ""
                    if cur["section"] == "Tracked":
                        cls += " track"
                    out.append(f'<details open class="{cls}{fixed}"{col}>'
                               f'<summary>{content}{tbtn}'
                               f'<span class="nflag"></span></summary>'
                               f'<div class="note" data-key="{key}"></div>')
                    emit(i + 1, j)
                else:
                    # The Status lines of a branch stay shown when it is
                    # collapsed
                    k = i + 1
                    status = []
                    while (level >= 0 and k < j
                           and lines[k][2].strip().startswith(
                               ("Status:", "Reviewers:"))):
                        status.append(
                            f'<div class="sline">{lines[k][1]}</div>')
                        k += 1
                    # On the page of a ticket or a section, the sections are
                    # not collapsible; on the main one, their titles open
                    # their pages
                    alone = ticket or section
                    # (the reasons by category: always open)
                    fixed = (" fixed" if alone and level == -2
                             or plain.strip() in ("Reason:", "Recap:")
                             else "")
                    if level == -2 and not alone and report is None:
                        name = quote(section_name(plain))
                        content = (f'<a class="tlink" href="/?section={name}"'
                                   f' target="_blank" title="Open this '
                                   f'section alone in a new tab">{content}'
                                   f'</a>')
                    # A branch whose changes are all merged or ready to
                    # submit: collapsed by default
                    if level == -2:
                        cur["section"] = section_name(plain)
                    done = (" done" if status and all(
                        re.match(r"\s*Status:\s*(\d+:\s*)?(merged|ready to "
                                 r"submit);", lines[n][2])
                        for n in range(i + 1, k)) else "")
                    # The JIRA part of an activity in the todo list: folded
                    # until someone else adds something
                    if report is None and re.match(r"\s*Jira:( \S+)?$",
                                                   plain):
                        cls += " track"
                    out.append(f'<details open class="{cls}{fixed}{done}">'
                               f'<summary>{content}{"".join(status)}'
                               f'</summary>')
                    emit(k, j)
                out.append("</details>")
            elif level == -2 and not out:
                # (the report's title: said in the bar)
                if not (rep and re.match(r"# (Todo report|Report:) ",
                                         plain)):
                    out.append(f"<h1>{content}</h1>")
            else:
                out.append(f'<div class="line">{content}</div>')
            i = j

    emit(0, len(lines))
    # (the values of the script, in a JSON block: "</" escaped)
    conf = {"single": bool(ticket),
            "wait_branches": ["master"] + (backport_branches(rep.o)
                                           if rep else []),
            "backport_branches": backport_branches(rep.o) if rep else [],
            "urgent_whys": rep.urgent_whys if rep else [],
            "commits": rep.commit_note if rep else {},
            "beta": BETA_TEXT}
    return PAGE.format(title=html.escape(title), css=PAGE_CSS, js=PAGE_JS,
                       conf=json.dumps(conf).replace("</", "<\\/"),
                       when=f'<span class="gen" data-ts="{int(time.time())}">'
                       f'{time.strftime("%Y-%m-%d %H:%M")}</span>'
                       + (bar_info(rep) if rep else ""),
                       body="\n".join(out),
                       tickets=json.dumps(rep.ticket_meta() if rep
                                          else {}).replace("</", "<\\/"),
                       changes=json.dumps(rep.change_links() if rep
                                          else {}).replace("</", "<\\/"),
                       ticket_arg=(f"&report={report}" if report is not None
                                   else f"&ticket={quote(ticket)}" if ticket
                                   else f"&section={quote(section)}"
                                   if section else ""))


def section_name(heading):
    """The name of a section by its heading, without "# " and its count"""
    return re.sub(r" \(\d+\)$", "", heading[2:])


def section_text(text, section):
    """The part of a text report under the "#" heading SECTION, after its
    title"""
    out, keep = [], False
    for line in text.split("\n"):
        plain = ANSI_RE.sub("", line)
        if plain.startswith("# "):
            if not out:
                out += [line, ""]
                continue
            keep = section_name(plain) == section
        if keep:
            out.append(line)
    if len(out) <= 2:
        out.append(f"No section {section}.")
    return "\n".join(out)


def ticket_text(text, ticket):
    """The parts of a text report about TICKET: its title, and the "##"
    sections of the ticket or of its changes, under their "#" headings"""
    out, heading, block = [], None, None
    for line in text.split("\n") + ["# "]:
        plain = ANSI_RE.sub("", line)
        if plain.startswith("# ") or plain.startswith("## "):
            if block and ticket in (ANSI_RE.sub("", block[0])[3:]
                                    .split(" ")[:2]):
                if heading:
                    out += [heading, ""]
                    heading = None
                out += block
            block = None
            if plain.startswith("## "):
                block = [line]
            elif not out:
                out += [re.sub(r"(\x1b\[0m)?$",
                               lambda m: f" for {ticket}" + (m.group(1) or ""),
                               line, count=1), ""]
            else:
                # (its count, of the whole section, left out)
                heading = re.sub(r" \(\d+\)(?=(\x1b\[0m)?$)", "", line)
        elif block is not None:
            block.append(line)
    if len(out) <= 2:
        out.append(f"Nothing found for {ticket}.")
    return "\n".join(out)
