// The server's values for this page (page.py)
const PCONF = JSON.parse(document.getElementById("pconf").textContent);
// The settings dialog: all the parameters of the report, saved as the
// defaults; the port, the repository and the report files apply at the next
// start
function settingsDialog() {
  const st = STATE.settings || {};
  const dlg = document.createElement("dialog");
  dlg.className = "setdlg";
  const form = document.createElement("table");
  // [key, label, type, hint, at the next start]; a string: a group
  const fields = [
    "Display",
    ["days", "Days to look back", "number", "-1: no limit"],
    ["events", "Events per ticket", "number", "0: all"],
    ["tabs", "Ticket sections as tabs", "checkbox", ""],
    ["bg", "Background updates", "bg", ""],
    ["sections", "Sections of the todo list", "custom", ""],
    "Sources",
    ["jira", "JIRA", "checkbox", ""],
    ["gerrit", "Gerrit", "checkbox", ""],
    ["branch", "Backport branches", "text", "comma-separated; empty: none"],
    ["urgent_hashtag", "Urgent hashtag", "text",
     "the open changes with this Gerrit hashtag, mine or to review, in"
     + " Urgent; empty: none"],
    ["repo", "Local git clone", "text",
     "the directory of your clone of lustre-release (its worktrees and"
     + " branches read with it), absolute path; empty: no git", true],
    ["reports", "Report files", "text", "e.g. ~/lustre/<ticket>/report.md;"
     + " used in report, empty: disabled", true],
    ["report_entry", "Report entry heading", "text",
     "e.g. # YYYY-MM-DD( HH:MM(:SS))", true],
    "Actions",
    ["actions", "Buttons", "actions", ""],
    "Server",
    ["port", "Port", "number", "", true]];
  // The sections of the todo list: shown or not, in their order
  const secOrder = ALL_SECTIONS.slice();
  const secHidden = new Set(st.sections_hidden || []);
  const secList = document.createElement("div");
  secList.className = "seclist";
  const drawSecs = () => {
    secList.replaceChildren(...secOrder.map((name, i) => {
      const row = document.createElement("div");
      row.className = "secrow";
      const cb = document.createElement("input");
      cb.type = "checkbox"; cb.checked = !secHidden.has(name);
      cb.onchange = () => {
        if (cb.checked) secHidden.delete(name); else secHidden.add(name);
      };
      const lab = document.createElement("span");
      lab.textContent = name;
      const mv = (txt, d, title) => {
        const b = document.createElement("button");
        b.className = "secmv"; b.textContent = txt; b.title = title;
        b.disabled = !secOrder[i + d];
        b.onclick = e => {
          e.preventDefault();
          [secOrder[i], secOrder[i + d]] = [secOrder[i + d], secOrder[i]];
          drawSecs();
        };
        return b;
      };
      row.append(cb, lab, mv("\u25b2", -1, "Move up"),
                 mv("\u25bc", 1, "Move down"));
      return row;
    }));
  };
  drawSecs();
  const inputs = {};
  const later = fields.filter(f => typeof f !== "string" && f[4]);
  const note = document.createElement("p");
  note.className = "snote";
  const changed = () => {
    const names = later.filter(([k]) =>
      String(inputs[k].value) !== String(st[k] === undefined ? "" : st[k]))
      .map(f => f[1]);
    note.textContent = names.length
      ? "Applied at the next start: " + names.join(", ") : "";
  };
  fields.forEach(f => {
    const tr = document.createElement("tr");
    if (typeof f === "string") {
      const th = document.createElement("th");
      th.colSpan = 2; th.textContent = f;
      tr.append(th);
      form.append(tr);
      return;
    }
    const [k, label, type, hint] = f;
    const tl = document.createElement("td");
    const td = document.createElement("td");
    // (the background updates: their interval, kept in the state at once)
    if (type === "bg") {
      tl.textContent = label;
      const sel = document.createElement("select");
      [[0, "off"], [5, "every 5 min"], [10, "every 10 min"],
       [15, "every 15 min"], [30, "every 30 min"]].forEach(([v, t]) => {
        const o = document.createElement("option");
        o.value = v; o.textContent = t;
        sel.append(o);
      });
      sel.value = String(bgMinutes());
      sel.onchange = () => saveCollapsed("UI\u0001bg", sel.value === "10"
                                         ? null : sel.value);
      td.append(sel);
      tr.append(tl, td);
      form.append(tr);
      return;
    }
    // (the sections: their list shown by its button)
    if (type === "custom") {
      tl.textContent = label;
      const b = document.createElement("button");
      b.textContent = "Customize\u2026";
      secList.hidden = true;
      b.onclick = e => {
        e.preventDefault(); secList.hidden = !secList.hidden;
      };
      td.append(b, secList);
      tr.append(tl, td);
      form.append(tr);
      return;
    }
    // (the actions: a row each, its label, where its button is, its script
    // edited in place of the settings; all saved with them)
    if (type === "actions") {
      tl.textContent = label;
      const acts = (st.actions || []).map(a => ({...a}));
      inputs[k] = {acts};
      const box = document.createElement("div");
      box.className = "actlist";
      const WHERE = [["ticket", "on each ticket"],
                     ["change", "on each change"],
                     ["review", "on each change to review"]];
      // (two actions of one label: one script, named by actionId as the
      // server names it)
      const same = (x, y) => actionId(x.label) === actionId(y.label);
      // (its language: by its first line, changed by a menu; a script
      // with nothing else yet: the other one's start in its place)
      const LANGS = {bash: "#!/bin/bash\n",
                     python: "#!/usr/bin/env python3\nimport os\n\n"
                       + "ticket = os.environ.get(\"TICKET_NUM\", \"\")\n"};
      const setLang = (a, l) => {
        const lines = a.script.split("\n");
        if (Object.values(LANGS).some(t => a.script.trim() === t.trim())
            || !a.script.trim()) a.script = LANGS[l];
        else if (lines[0].startsWith("#!"))
          a.script = [LANGS[l].split("\n")[0], ...lines.slice(1)]
            .join("\n");
        else a.script = LANGS[l].split("\n")[0] + "\n" + a.script;
      };
      const draw = () => {
        box.replaceChildren(...acts.map((a, i) => {
          const row = document.createElement("div");
          row.className = "actrow";
          const lb = document.createElement("input");
          lb.value = a.label; lb.size = 10; lb.placeholder = "label";
          lb.title = "Its label (a new one renames its script, for all the "
            + "actions sharing it)";
          // (renamed: with all the actions of its script, the script
          // renamed with them; a label of another script: that one shared)
          lb.onchange = () => {
            const was = {label: a.label}, to = {label: lb.value.trim()};
            if (!to.label) { lb.value = a.label; return; }
            const group = acts.filter(x => same(x, was));
            const o = acts.find(x => !group.includes(x) && same(x, to));
            if (o) {
              if (!confirm("\u201c" + to.label + "\u201d is the label of "
                           + "another action: share its script (this one's "
                           + "lost)?")) { lb.value = a.label; return; }
              group.forEach(x => { x.label = to.label; x.script = o.script; });
            } else group.forEach(x => { x.label = to.label; });
            draw();
          };
          const where = document.createElement("select");
          WHERE.forEach(([v, t]) => {
            const o = document.createElement("option");
            o.value = v; o.textContent = t;
            where.append(o);
          });
          where.value = a.where;
          where.onchange = () => { a.where = where.value; };
          const lang = document.createElement("select");
          lang.title = "The language of its script (its first line)";
          [["bash", "bash"], ["python", "Python"]].forEach(([v, t]) => {
            const o = document.createElement("option");
            o.value = v; o.textContent = t;
            lang.append(o);
          });
          lang.value = scriptExt(a.script) === ".py" ? "python" : "bash";
          lang.onchange = () => {
            acts.filter(x => same(x, a))
              .forEach(x => setLang(x, lang.value));
            draw();
          };
          const n = a.script.trim() ? a.script.trimEnd().split("\n").length
            : 0;
          const ed = button("Edit\u2026", "Edit its script", e => {
            e.preventDefault();
            scriptEditor(dlg, "Action \u201c" + (a.label || "?") + "\u201d",
                         actionHelp(a.label, a.where, a.script), a.script,
                         (v, o) => {
                           // (that of all the actions of its label)
                           acts.filter(x => same(x, a))
                             .forEach(x => { x.script = v; x.output = o; });
                           draw();
                         }, a.output || "none");
          });
          const said = document.createElement("span");
          said.className = "sstate";
          const shared = acts.filter(x => same(x, a)).length;
          said.textContent = actionId(a.label) + scriptExt(a.script) + ", "
            + ({terminal: "output in the terminal, ",
                page: "output in the page, "}[a.output] || "")
            + (n ? n + " line"
            + (n > 1 ? "s" : "") : "empty (no button)") + (shared > 1
              ? ", shared by " + shared + " actions" : "");
          const del = button("\u2715", "Delete this action", e => {
            e.preventDefault();
            if (!confirm("Delete the action \u201c" + a.label + "\u201d?"))
              return;
            acts.splice(i, 1); draw();
          });
          row.append(lb, where, lang, ed, said, del);
          return row;
        }));
        const adder = (l, t) => button("+ Add " + t + " action",
          "A new action, its script in " + t, e => {
            e.preventDefault();
            let n = 1;
            while (acts.some(a => a.id === "a" + n)) n++;
            acts.push({id: "a" + n, label: "", where: "ticket",
                       script: LANGS[l], output: "none"});
            draw();
            box.querySelector(".actrow:last-of-type input").focus();
          });
        box.append(adder("bash", "a bash"), " ", adder("python", "a Python"));
      };
      draw();
      td.append(box);
      tr.append(tl, td);
      form.append(tr);
      return;
    }
    // (a script: said in a line, edited in place of the settings, saved
    // with them)
    if (type === "script") {
      tl.textContent = label;
      const held = {value: st[k] || ""};
      inputs[k] = held;
      const said = document.createElement("span");
      said.className = "sstate";
      const say = () => {
        const n = held.value.trim() ? held.value.trimEnd().split("\n")
          .length : 0;
        said.textContent = n ? n + " line" + (n > 1 ? "s" : "")
          : "none (no button)";
      };
      say();
      const b = button("Edit\u2026", "Edit the script", e => {
        e.preventDefault();
        scriptEditor(dlg, label, hint, held.value, v => {
          held.value = v; say();
        });
      });
      td.append(said, " ", b);
      tr.append(tl, td);
      form.append(tr);
      return;
    }
    const i = document.createElement("input");
    tl.textContent = label;
    i.type = type;
    if (type === "checkbox") i.checked = !!st[k];
    else { i.value = st[k] === undefined ? "" : st[k]; i.size = 30; }
    if (f[4]) i.oninput = changed;
    inputs[k] = i;
    td.append(i);
    // (its help: on hover of its "?", shown under it when clicked)
    if (hint) {
      const q = document.createElement("button");
      q.className = "shelp"; q.textContent = "?"; q.title = hint;
      const h = document.createElement("div");
      h.className = "shint"; h.textContent = hint; h.hidden = true;
      q.onclick = e => { e.preventDefault(); h.hidden = !h.hidden; };
      td.append(q, h);
    }
    tr.append(tl, td);
    form.append(tr);
  });
  const ok = document.createElement("button");
  const no = document.createElement("button");
  ok.textContent = "Save"; no.textContent = "Cancel";
  const close = () => { dlg.close(); dlg.remove(); };
  no.onclick = close;
  ok.onclick = () => {
    const v = {key: ""};
    // (the fields of the server's options: not the sections, nor the
    // background updates, kept apart)
    fields.filter(f => typeof f !== "string" && inputs[f[0]])
      .forEach(([k, , type]) => {
        v[k] = type === "checkbox" ? inputs[k].checked
          : type === "number" ? +inputs[k].value
          // (the marker keeps its spaces, the script its text)
          : k === "report_entry" || type === "script" ? inputs[k].value
          : type === "actions" ? inputs[k].acts
          : inputs[k].value.trim();
      });
    v.sections_order = secOrder;
    v.sections_hidden = secOrder.filter(n => secHidden.has(n));
    close();
    document.getElementById("morebtn").textContent = "\u2026";
    post("/options", v).then(() => location.reload());
  };
  const bar = document.createElement("p");
  bar.append(ok, " ", no);
  dlg.append(form, note, bar);
  document.body.append(dlg);
  dlg.showModal();
}
// The editor of a script of the settings: in place of the settings in
// their window DLG (LABEL, HINT), from TEXT; Done gives the text to DONE,
// both back to the settings (saved with them); OUTPUT (an action's): where
// its output goes, given to DONE too
const OUTPUTS = [["none", "not kept (shown only when it fails at once)"],
                 ["terminal", "in the terminal running lustredev-cockpit"],
                 ["page", "in the page (a box at the corner)"]];
function scriptEditor(dlg, label, hint, text, done, output = null) {
  const kept = [...dlg.children];
  kept.forEach(c => { c.hidden = true; });
  const box = document.createElement("div");
  box.className = "sedit";
  const h = document.createElement("h3");
  h.textContent = label;
  const p = document.createElement("p");
  p.className = "shint"; p.textContent = hint;
  const ta = document.createElement("textarea");
  ta.className = "sscript";
  ta.rows = 24; ta.spellcheck = false; ta.value = text;
  // (Tab: a tab in the script, not the next field)
  ta.onkeydown = e => {
    if (e.key !== "Tab" || e.shiftKey) return;
    e.preventDefault();
    ta.setRangeText("\t", ta.selectionStart, ta.selectionEnd, "end");
  };
  const back = () => {
    box.remove();
    kept.forEach(c => { c.hidden = false; });
  };
  let out = null;
  if (output !== null) {
    out = document.createElement("select");
    out.title = "Where the output of the script goes when it runs";
    OUTPUTS.forEach(([v, t]) => {
      const o = document.createElement("option");
      o.value = v; o.textContent = t;
      out.append(o);
    });
    out.value = output || "none";
  }
  const ok = button("Done", "Back to the settings, the script kept (saved "
                    + "with them)", e => {
    e.preventDefault(); done(ta.value, out ? out.value : null); back();
  });
  const no = button("Cancel", "Back to the settings, the script unchanged",
                    e => { e.preventDefault(); back(); });
  const bar = document.createElement("p");
  bar.append(ok, " ", no);
  box.append(h, p);
  if (out) {
    const r = document.createElement("p");
    r.className = "soutput";
    r.append("Its output: ", out);
    box.append(r);
  }
  box.append(ta, bar);
  dlg.append(box);
  // (at its start)
  ta.setSelectionRange(0, 0);
  ta.focus();
  ta.scrollTop = 0;
}
// Follow the backports of a component (or no longer), the window kept
// open to change several; the data gathered again once closed
function componentDialog() {
  busy(true);
  fetch("/components?for=backport")
    .finally(() => busy(false)).then(r => r.json()).then(r => {
    const dlg = document.createElement("dialog");
    const p = document.createElement("p");
    p.textContent = "Follow the backports of a component:";
    const list = document.createElement("datalist");
    list.id = "comps";
    r.components.forEach(([n, c]) => {
      const o = document.createElement("option");
      // (the label shown in place of the value by some browsers: both)
      o.value = n;
      o.label = c ? n + " (" + c + " merged on master since the branches "
        + "left it)" : n;
      list.append(o);
    });
    const input = document.createElement("input");
    input.setAttribute("list", "comps"); input.size = 24;
    input.placeholder = "component (e.g. o2iblnd)";
    // (what is followed, kept up to date here)
    const on = new Set(r.tracked);
    let changed = false;
    const cur = document.createElement("div");
    const h = document.createElement("p");
    h.textContent = "Followed:";
    const show = () => {
      cur.textContent = "";
      [...on].sort().forEach(n => {
        const row = document.createElement("div");
        row.append(n + " ", button("stop following", "Stop following the "
                                   + "backports of " + n, () => {
          post("/track", {key: "bpcomponent:" + n, tracked: false,
                          later: true}).then(() => {
            on.delete(n); changed = true; show();
          });
        }));
        cur.append(row);
      });
      h.style.display = on.size ? "" : "none";
    };
    const add = button("+ Follow", "Follow its backports (the window stays "
                       + "open, to add more)", () => {
      const v = input.value.trim();
      if (!/^[A-Za-z0-9_.+/-]+$/.test(v)) return input.focus();
      if (on.has(v)) { input.value = ""; return input.focus(); }
      post("/track", {key: "bpcomponent:" + v, tracked: true, later: true})
        .then(() => {
          on.add(v); changed = true; show();
          input.value = ""; input.focus();
        });
    });
    input.onkeydown = e => {
      if (e.key === "Enter") { e.preventDefault(); add.click(); }
    };
    const close = button("Close", "", () => dlg.close());
    const x = button("\u00d7", "Close", () => dlg.close());
    x.className = "jx";
    const bar = document.createElement("p");
    bar.append(input, " ", add, "   ", close);
    dlg.className = "cdlg";
    dlg.append(x, p, list, bar, h, cur);
    show();
    dlg.addEventListener("close", () => {
      dlg.remove();
      if (changed) refresh("/?refresh=1");
    });
    // (closed by a click out of it)
    dlg.addEventListener("click", e => {
      const b = dlg.getBoundingClientRect();
      if (e.target === dlg && (e.clientX < b.left || e.clientX > b.right
                               || e.clientY < b.top || e.clientY > b.bottom))
        dlg.close();
    });
    document.body.append(dlg);
    dlg.showModal();
    input.focus();
  });
}
// Background updates: every few minutes (UI\u0001bg in the state, in
// minutes: 0 off, 10 by default) the data gathered again by the server,
// the page kept as it is; what changed since the page shown said in a
// message at the corner, folded, the page made again when asked
const bgMinutes = () => {
  const v = (STATE.collapsed || {})["UI\u0001bg"];
  return v === undefined ? 10 : +v;
};
let BGBASE = null, BGTS = 0, BGNOW = null, BGLAST = Date.now();
// (the changes of the page gathered by the check: what a gone one is now)
let BGCH = null;
let BGBUSY = false, BGOPEN = false;
// What each entry of a page not dressed yet (ROOT: the document, or one
// fetched) is, by its key: its sections (the tracked ones by my sections,
// those of none left out), its reasons, its last activity and its title
function rawSnapshot(root) {
  const out = {};
  const defs = mySections().filter(s => !s.off && onPage(s));
  root.querySelectorAll("#content details.l1").forEach(d => {
    const k = entryKey(d);
    const l0 = d.closest("details.l0");
    if (!k || !l0) return;
    let secs = [sumText(l0.querySelector(":scope > summary"))
      .replace(/^# /, "")];
    // (a page of mine: its sections only)
    if (curPage() && secs[0] !== "Tracked"
        && !pageDefaults().includes(secs[0])) return;
    if (secs[0] === "Tracked") {
      const i = entrySources(d);
      secs = defs.filter(s => bySources(i, s)).map(s => s.name);
      if (!secs.length) return;
    }
    const lines = [...d.querySelectorAll(":scope > .line")]
      .map(l => l.textContent.trim());
    const why = lines.filter(l => /^(Reason|Blocked|Ignored|Tracked|Why|Reviewed):/
                             .test(l)).join(" | ");
    const last = (lines.find(l => /^Last:/.test(l)) || "")
      .replace(/^Last:\s*/, "");
    const title = sumText(d.querySelector(":scope > summary"))
      .replace(/^#+ /, "").replace("\u29c9", "").trim();
    if (out[k]) out[k].sec = [...new Set(out[k].sec.concat(secs))].sort();
    else out[k] = {sec: secs.sort(), why, last, title};
  });
  return out;
}
// An entry gone from the sections shown, when its change is still tracked
// (by a source no section of mine takes), as said by CH (the changes of
// the page compared): "now only tracked (component lnet)", else ""
function goneNote(k, ch) {
  const n = (k.match(/(?:^change:| )(\d+)$/) || [])[1];
  const why = n && ((ch || {})[n] || [])[7];
  return why ? "now only tracked (" + why + ")" : "";
}
// What changed between two of them: [{k, kind, title, sec, from, last,
// was (its last before)}]
// (kind: new, moved, reason, activity, gone)
function rawChanges(a, b) {
  const rows = [];
  new Set([...Object.keys(a), ...Object.keys(b)]).forEach(k => {
    const x = a[k], y = b[k];
    const r = {k, title: (y || x).title, sec: (y || x).sec.join(", "),
               from: x ? x.sec.join(", ") : "", last: y ? y.last : "",
               was: x ? x.last : ""};
    if (!x) r.kind = "new";
    else if (!y) r.kind = "gone";
    else if (r.from !== r.sec) r.kind = "moved";
    else if (x.why !== y.why) r.kind = "reason";
    else if (x.last !== y.last) r.kind = "activity";
    else return;
    rows.push(r);
  });
  return rows;
}
// The page shown: what the next changes are compared with (made at each
// setup, before it is dressed)
function bgBase() {
  // (each entry marked with its key there: found again once dressed, its
  // lines moved)
  document.querySelectorAll("#content details.l1").forEach(d => {
    const k = entryKey(d);
    if (k) d.dataset.bgk = k;
  });
  BGBASE = rawSnapshot(document);
  BGTS = Date.now();
  BGNOW = null;
  bgShow();
}
const hhmm = t => {
  const d = new Date(t), p2 = n => String(n).padStart(2, "0");
  return p2(d.getHours()) + ":" + p2(d.getMinutes());
};
// The message: checking, or the changes (folded: a summary; open: by
// kind, each going to its entry), or none
function bgShow(checking) {
  let box = document.getElementById("bgu");
  const rows = BGNOW ? rawChanges(BGBASE, BGNOW) : [];
  if (!checking && !rows.length) { box?.remove(); return; }
  if (!box) {
    box = document.createElement("div");
    box.id = "bgu";
    corner().append(box);
  }
  box.replaceChildren();
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  if (!rows.length) {
    box.className = "pill";
    const h = el("div", "bh");
    h.append(el("span", "bspin"), el("span", "sub",
                                      "Checking for updates\u2026"));
    box.append(h);
    return;
  }
  box.className = BGOPEN ? "open" : "";
  const h = el("div", "bh");
  h.append(el("span", "bdot"), el("b", "", rows.length + " update"
                                   + (rows.length > 1 ? "s" : "")));
  const keys = rows.slice(0, 3).map(r => r.k.replace("change:", ""));
  h.append(el("span", "sub", "since " + hhmm(BGTS) + (BGOPEN ? ""
    : " \u00b7 " + keys.join(", ") + (rows.length > 3 ? " +"
                                      + (rows.length - 3) : ""))));
  if (checking) h.append(el("span", "bspin"));
  const fold = el("span", "chev", BGOPEN ? "\u25be" : "\u25b4");
  h.append(fold);
  h.onclick = () => { BGOPEN = !BGOPEN; bgShow(); };
  h.title = BGOPEN ? "Fold" : "Show what changed";
  box.append(h);
  if (BGOPEN) {
    const list = el("div", "blist");
    // (each group of an entry by the sections it is in, gone from for
    // one gone; the entries of each in the order of the page)
    const groups = [["new", r => "New in " + r.sec], ["moved", () => "Moved"],
                    ["reason", r => "Other reason in " + r.sec],
                    ["activity", r => "New activity in " + r.sec],
                    ["gone", r => "Gone from " + r.sec]];
    const order = [...document.querySelectorAll("#content details.l0")]
      .map(d => sfName(d));
    const rank = s => {
      const i = order.indexOf(s.split(", ")[0]);
      return i < 0 ? order.length : i;
    };
    const seen = new Set();
    groups.forEach(([kind, head]) => rows.filter(r => r.kind === kind)
      .sort((x, y) => rank(x.sec) - rank(y.sec)
            || x.sec.localeCompare(y.sec))
      .forEach(r => {
        const g = head(r);
        if (!seen.has(g)) {
          seen.add(g);
          const gh = el("div", "bgrp");
          // (its section's colour, as on the page)
          if (kind !== "moved") {
            const dot = el("span", "rdot");
            dot.style.background = secColor(r.sec.split(", ")[0]);
            gh.append(dot);
          }
          gh.append(g);
          list.append(gh);
        }
        const it = el("div", "bit");
        // (on the page shown: its card, else a new one, shown once
        // reloaded)
        const cards = [...document.querySelectorAll(
          "#content details.l1[data-bgk=\"" + CSS.escape(r.k) + "\"]")];
        const a = el(cards.length ? "a" : "span", "bk",
                     r.k.replace("change:", ""));
        if (!cards.length)
          a.title = kind === "gone" ? "No longer listed"
            : "Not on the page yet: reload to see it";
        else {
          a.href = "#";
          a.title = "Show it (as shown now: reload for its news)";
          a.onclick = e => {
            e.preventDefault();
            // (a card shown, not hidden by a filter of its section)
            const d = cards.find(d => !d.closest(
              "details.l1[style*='display: none']"));
            if (d) { showTicket(d); return; }
            a.title = "Hidden by a filter of its section";
            a.classList.add("bhid");
          };
        }
        // (reloaded, then this one shown: not for one gone)
        const go = el("button", "bgo", "\u21bb");
        go.title = "Reload the page, then show "
          + r.k.replace("change:", "");
        go.onclick = e => {
          e.preventDefault(); e.stopPropagation();
          // (what it found: in What changed, once reloaded)
          box.remove(); BGNOW = null; COMPARE = true;
          reload(undefined, false,
                 {k: r.k, sec: r.sec.split(", ")[0]});
        };
        const tk = entryTicket(r.k);
        const t = r.title.startsWith(tk) ? r.title.slice(tk.length)
          : r.title;
        if (kind !== "gone") it.append(go);
        const bw = el("span", "bw", kind === "moved" ? undefined
          : kind === "activity" ? r.last + " \u00b7 " + t.replace(/^\s*-?\s*/, "")
          : t.replace(/^\s*-?\s*/, ""));
        if (kind === "moved") bw.append(secMove(r.from, r.sec));
        const gn = kind === "gone" && goneNote(r.k, BGCH);
        if (gn) bw.append(el("span", "bgone", " \u00b7 " + gn));
        if (kind === "activity")
          bw.title = "Last activity: " + (r.was || "none") + " \u2192 "
            + r.last;
        it.append(a, bw);
        list.append(it);
      }));
    box.append(list);
  }
  const foot = el("div", "bfoot");
  const rl = button("\u21bb Reload", "Show the page as gathered now (the "
                    + "same ticket kept at the top), what changed in "
                    + "What changed", () => {
    box.remove(); BGNOW = null; COMPARE = true; reload();
  });
  rl.className = "tfsave";
  foot.append(rl);
  if (BGOPEN) {
    const m = bgMinutes();
    if (m) foot.append(el("span", "sub", "next check "
                          + hhmm(BGLAST + m * 60000)));
  } else {
    const sh = button("Show", "Show what changed", () => {
      BGOPEN = true; bgShow();
    });
    sh.className = "tfreset";
    foot.append(sh);
  }
  const dm = button("Dismiss", "Hide these changes (not said again)", () => {
    BGBASE = BGNOW; BGTS = Date.now(); BGNOW = null; bgShow();
  });
  dm.className = "tfreset bdis";
  foot.append(dm);
  box.append(foot);
}
// Whether something is being written (a comment, a reply, a dialog
// open): no check then
const writing = () => !!document.querySelector("dialog[open]")
  || [...document.querySelectorAll("textarea")].some(t => t.value.trim());
// A check: the data gathered again by the server, compared with the page
// shown
// The page's key for its choices: "" the todo list, "report", or the name
// of a page of mine
const pageKey = () => /[?&]report=/.test(location.search) ? "report"
  : curPage();
// Whether the page is updated in the background: as chosen for it (UI
// \u0001auto:<page>), by default the todo list only
function autoOn() {
  const v = (STATE.collapsed || {})["UI\u0001auto:" + pageKey()];
  return v === undefined ? pageKey() === "" : v === "on";
}
function bgCheck() {
  BGBUSY = true;
  BGLAST = Date.now();
  bgShow(true);
  // (the report: itself gathered again)
  const days = new URLSearchParams(location.search).get("report");
  fetch(days ? "/?report=" + days + "&refresh=1" : withPage("/?refresh=1"))
    .then(r => r.text()).then(t => {
    const doc = new DOMParser().parseFromString(t, "text/html");
    BGNOW = rawSnapshot(doc);
    try {
      BGCH = JSON.parse(doc.getElementById("cmeta").textContent);
    } catch (e) { BGCH = null; }
  }).catch(() => {}).finally(() => {
    BGBUSY = false;
    bgShow();
  });
}
setInterval(() => {
  const m = bgMinutes();
  if (!m || SINGLE || /[?&](ticket|section)=/.test(location.search)
      || !autoOn() || BGBUSY || REFRESHING || writing()
      || Date.now() - BGLAST < m * 60000) return;
  bgCheck();
}, 20000);
// The ticket at the top of the window, kept in the address (#section/key,
// no history entry): a reload, a refresh of the browser or a link come
// back to it
const slug = s => s.replace(/\s*\(\d+\)\s*$/, "").replace(/^# /, "")
  .replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
function hashUpdate() {
  if (SINGLE) return;
  const top = document.querySelector(".bar").getBoundingClientRect().bottom;
  const d = [...document.querySelectorAll("#content details.l1")]
    .find(d => d.offsetParent !== null
          && d.getBoundingClientRect().bottom > top + 10);
  const l0 = d?.closest("details.l0");
  const k = d && ticketKey(d);
  const h = k && l0 ? "#" + slug(sumText(l0.querySelector(
    ":scope > summary"))) + "/" + encodeURIComponent(k) : "";
  if (h !== location.hash)
    history.replaceState(null, "", location.pathname + location.search + h);
}
let HASHT = null;
window.addEventListener("scroll", () => {
  clearTimeout(HASHT);
  HASHT = setTimeout(hashUpdate, 400);
});
// Back to the ticket of the address once the page is set up (else to its
// section)
function hashRestore() {
  const m = location.hash.match(/^#([^/]+)\/(.+)$/);
  if (!m || SINGLE) return;
  const k = decodeURIComponent(m[2]);
  const sec = [...document.querySelectorAll("#content > details.l0")]
    .find(s => slug(sumText(s.querySelector(":scope > summary"))) === m[1]);
  if (!sec) return;
  const d = [...sec.querySelectorAll(":scope > details.l1")]
    .find(d => ticketKey(d) === k && d.style.display !== "none");
  if (d) showTicket(d);
  else { sec.open = true; landOn(sec, "start", false, false); }
}
// The sections listed in the "Go to section" menu
function jumpMenu() {
  const sel = document.getElementById("jump");
  sel.length = 1;
  sel.querySelectorAll("optgroup").forEach(g => g.remove());
  document.querySelectorAll("details.l0").forEach((d, i) => {
    d.id = "sec" + i;
    const o = document.createElement("option");
    o.value = d.id;
    o.textContent = sumText0(d.querySelector(":scope > summary"))
      .replace(/^# /, "");
    sel.append(o);
  });
  // (last, a new section of mine: on the todo list and its pages)
  if (!SINGLE && !/[?&](report|section)=/.test(location.search)) {
    const sep = document.createElement("option");
    sep.disabled = true;
    sep.textContent = "\u2500".repeat(12);
    const o = document.createElement("option");
    o.value = "\u0001new";
    o.textContent = "+ New section\u2026";
    sel.append(sep, o);
    // (a page of mine: the default sections it does not show, to add, in
    // a group)
    const add = curPage() ? DEFSECS.filter(n => n !== "Tracked"
                                           && !pageDefaults().includes(n))
      : [];
    if (add.length) {
      const g = document.createElement("optgroup");
      g.label = "Add predefined section";
      add.forEach(n => {
        const a = document.createElement("option");
        a.value = "\u0001add:" + n;
        a.textContent = n;
        g.append(a);
      });
      sel.append(g);
    }
  }
  // The tickets, by name (their numbers in order), each with its title
  const list = document.getElementById("tjumps"), seen = {};
  document.querySelectorAll("#content details.l1").forEach(d => {
    const k = ticketKey(d);
    if (!k || k.startsWith("change:") || seen[k]) return;
    seen[k] = sumText(d.querySelector(":scope > summary"))
      .replace(/^#+ /, "").replace("\u29c9", "").slice(k.length)
      .replace(/^ - /, "").trim();
  });
  list.replaceChildren(...Object.keys(seen)
    .sort((a, b) => a.localeCompare(b, undefined, {numeric: true}))
    .map(k => {
      const o = document.createElement("option");
      // (the label with the ticket too: some browsers show only it)
      o.value = k; o.label = k + (seen[k] ? " - " + seen[k] : "");
      return o;
    }));
  document.querySelector(".tjwrap").hidden = SINGLE;
  document.getElementById("tnav").hidden = SINGLE;
  document.getElementById("rail").dataset.on =
    (STATE.collapsed || {})["UI\u0001rail"] === "hide" || SINGLE ? ""
    : "1";
  delete document.getElementById("ritems").dataset.sec;
  currentSection();
}
// The sections shown on the page, and the one at the top of the window
// (none above the first)
const shownSections = () => [...document.querySelectorAll(
  "#content > details.l0")].filter(s => s.offsetParent !== null);
const curSection = () =>
  document.getElementById(document.getElementById("jump").value) || null;
// To the section N after the current one (before the first: the first)
function secStep(n) {
  const l = shownSections(), cur = curSection();
  const i = cur ? l.indexOf(cur) : -1;
  const s = l[Math.max(0, Math.min(l.length - 1, i < 0 && n < 0 ? 0
                                   : i + n))];
  if (!s) return;
  s.open = true;
  landOn(s, "start", true);
}
function jump(sel) {
  // (a new section: its dialog, the menu back on the section shown)
  if (sel.value === "\u0001new") {
    sel.value = "";
    currentSection();
    sectionDialog();
    return;
  }
  // (a default section added to the page shown: the page made again)
  if (sel.value.startsWith("\u0001add:")) {
    const n = sel.value.slice(5);
    sel.value = "";
    setPageDefaults(curPage(), pageDefaults().concat(n));
    flushCollapsed().then(() => reload());
    return;
  }
  const d = document.getElementById(sel.value);
  if (!d) return;
  d.open = true;
  landOn(d, "start", true);
}
// The section at the top of the window, shown in the sections' menu
function currentSection() {
  const sel = document.getElementById("jump");
  const bar = document.querySelector(".bar").getBoundingClientRect().bottom;
  let cur = "";
  document.querySelectorAll("details.l0").forEach(d => {
    if (d.offsetParent !== null && d.getBoundingClientRect().top <= bar + 60)
      cur = d.id;
  });
  if (sel.value !== cur) { sel.value = cur; jumpWidth(); }
  const l = shownSections(), i = l.findIndex(s => s.id === cur);
  for (const id of ["sprev", "rsprev"])
    document.getElementById(id).disabled = i <= 0;
  for (const id of ["snext", "rsnext"])
    document.getElementById(id).disabled = i === l.length - 1;
  navUpdate();
}
// The tickets of a section (or the current one), as shown: [{d, key,
// title, why}]
function sectionTickets(sec) {
  // (above the first section: the first one)
  sec = sec || document.getElementById(document.getElementById("jump").value)
    || [...document.querySelectorAll("details.l0")]
      .find(d => d.offsetParent !== null);
  if (!sec) return [];
  return [...sec.querySelectorAll("details.l1")]
    .filter(d => d.style.display !== "none"
                 && !d.parentElement.closest("details.l1"))
    .map(ticketInfo);
}
function ticketInfo(d) {
  const t = sumText(d.querySelector(":scope > summary"))
    .replace(/^#+ /, "").replace("\u29c9", "").trim();
  const key = t.split(" ")[0];
  const why = (d.querySelector(".rcol a.reason")
               || d.querySelector(".chip.cblu, .chips .chip.cred, "
                                  + ".chips .chip.cyel"))?.textContent || "";
  const sec = sumText0(d.closest("details.l0")
    ?.querySelector(":scope > summary") || d).replace(/^# /, "")
    .replace(/ \(\d+\)$/, "");
  return {d: d, key: key, title: t.slice(key.length).replace(/^ - /, ""),
           why: why.trim(), sec: sec};
}
// Whether the ticket K is starred
const starred = k => (STATE.collapsed || {})["STAR\u0001" + k] === "on";
// The mark of the ticket of the card D in a list of tickets: a dot of the
// COLOR of its section, a star of it once starred
function ticketDot(color, d) {
  const e = document.createElement("span");
  const k = d?.querySelector(":scope > .note")?.dataset.key;
  if (k && starred(k)) {
    e.className = "rstar"; e.textContent = "\u2605"; e.style.color = color;
  } else {
    e.className = "rdot"; e.style.background = color;
  }
  return e;
}
// The colour of a section's tickets
function secColor(name) {
  name = name.replace(/^# /, "");
  return /^Need my action/.test(name) ? "#cf222e"
    : /^Urgent/.test(name) ? "#bc4c00"
    : /^Waiting for others\b/.test(name) ? "#54aeff"
    : /^Waiting for other tickets/.test(name) ? "#d4a72c"
    : /^To review/.test(name) ? "#8250df" : "#8c959f";
}
// A move of a ticket from the sections FROM to TO ("A, B"): all of them
// in the order of the page, each in its colour: those left struck and
// faded, those entered after a + in bold, those kept plain
function secMove(from, to) {
  const order = [...document.querySelectorAll("#content details.l0")]
    .map(d => sumText(d.querySelector(":scope > summary"))
      .replace(/^# /, ""));
  const rank = s => {
    const i = order.indexOf(s);
    return i < 0 ? order.length : i;
  };
  const a = from ? from.split(", ") : [], b = to ? to.split(", ") : [];
  const out = document.createElement("span");
  out.className = "smove";
  [...new Set([...a, ...b])].sort((x, y) => rank(x) - rank(y))
    .forEach(s => {
      const e = document.createElement("span");
      const st = !b.includes(s) ? "sgone" : !a.includes(s) ? "scome"
        : "skept";
      e.className = st;
      if (st !== "skept") e.style.color = secColor(s);
      if (st === "scome") {
        const p = document.createElement("span");
        p.className = "splus";
        p.textContent = "+";
        e.append(p);
      }
      const dot = document.createElement("span");
      dot.className = "rdot";
      dot.style.background = secColor(s);
      e.append(dot, s);
      e.title = st === "sgone" ? "Left" : st === "scome" ? "Entered"
        : "Still in it";
      // (a space between them: where a line may break)
      if (out.firstChild) out.append(" ");
      out.append(e);
    });
  return out;
}
// The ticket at the top of the window, among those of its section
function curTicket(list) {
  const bar = document.querySelector(".bar").getBoundingClientRect().bottom;
  let cur = 0;
  list.forEach((x, i) => {
    if (x.d.getBoundingClientRect().top <= bar + 8) cur = i;
  });
  return cur;
}
// The ▲ n/N ▼ of the bar and the side list, for the current section
function navUpdate() {
  if (SINGLE) return;
  const list = sectionTickets(), cur = curTicket(list);
  document.getElementById("tpos").textContent =
    list.length ? (cur + 1) + " / " + list.length : "\u2013";
  const rail = document.getElementById("rail");
  const name = list.length ? sumText0(list[0].d.closest("details.l0")
    .querySelector(":scope > summary")) : "";
  const items = document.getElementById("ritems");
  if (items.dataset.sec !== name || items.childElementCount !== list.length) {
    items.dataset.sec = name;
    const rt = document.getElementById("rtitle");
    rt.textContent = name.replace(/^# /, "") || "Tickets";
    // (its ⤒: to the section's title; its title: the menu of the
    // sections)
    const sec = list.length ? list[0].d.closest("details.l0") : null;
    const top = document.getElementById("rtop");
    top.onclick = sec ? () => landOn(sec, "start", true) : null;
    top.disabled = !sec;
    items.replaceChildren(...list.map((x, i) => {
      const r = document.createElement("div");
      r.className = "ri";
      r.title = x.key + " " + x.title + (x.why ? "\n" + x.why : "");
      const dot = ticketDot(secColor(name), x.d);
      const k = document.createElement("b"); k.textContent = x.key;
      const t = document.createElement("span"); t.textContent = x.title;
      r.append(dot, k, t);
      r.onclick = () => showTicket(x.d);
      return r;
    }));
  }
  [...items.children].forEach((r, i) => r.classList.toggle("cur", i === cur));
  const on = rail.dataset.on === "1";
  rail.hidden = !on || !list.length;
  // (its button: shown while the section has tickets, to show the list or
  // hide it again)
  const ro = document.getElementById("ropen");
  ro.hidden = !list.length;
  ro.classList.toggle("on", on);
  ro.title = on ? "Hide the list of the tickets of this section"
    : "Show the list of the tickets of this section";
  document.body.classList.toggle("railon", on && !!list.length);
}
function navStep(n) {
  const list = sectionTickets();
  if (!list.length) return;
  const i = Math.max(0, Math.min(list.length - 1, curTicket(list) + n));
  landOn(list[i].d, "start", false, false);
  const s = list[i].d.querySelector(":scope > summary");
  s.classList.add("jflash");
  setTimeout(() => s.classList.remove("jflash"), 800);
}
function railShow(on) {
  document.getElementById("rail").dataset.on = on ? "1" : "";
  saveCollapsed("UI\u0001rail", on ? null : "hide");
  navUpdate();
}
// The list of the "Go to ticket" field: the tickets of the current section
// first, then the others under their own sections; what is typed searches
// them all (key, number, title)
let POP = [], POPSEL = 0;
function popShow() {
  const inp = document.getElementById("tjump"), pop =
    document.getElementById("tpop");
  const q = inp.value.trim().toLowerCase();
  const here = sectionTickets();
  const hereSet = new Set(here.map(x => x.d));
  const others = [...document.querySelectorAll("#content details.l1")]
    .filter(d => !hereSet.has(d) && !d.parentElement.closest("details.l1"))
    .map(ticketInfo);
  const match = x => !q || (x.key + " " + x.title).toLowerCase().includes(q)
    || x.key.toLowerCase().endsWith("-" + q);
  const h = here.filter(match), o = others.filter(match);
  POP = []; POPSEL = 0;
  const rows = [];
  const group = (label, n) => {
    const g = document.createElement("div");
    g.className = "pg";
    g.textContent = label + " \u00b7 " + n;
    rows.push(g);
  };
  const row = x => {
    const r = document.createElement("div");
    r.className = "pi";
    const dot = ticketDot(secColor(x.sec), x.d);
    const k = document.createElement("b"); k.textContent = x.key;
    const t = document.createElement("span");
    t.className = "pt"; t.textContent = x.title;
    const w = document.createElement("span");
    w.className = "pw"; w.textContent = x.why;
    r.append(dot, k, t, w);
    const i = POP.length;
    POP.push(x);
    r.onmousedown = e => { e.preventDefault(); popGo(i); };
    rows.push(r);
  };
  const secName = n => n.replace(/^# /, "").replace(/ \(\d+\)$/, "");
  if (h.length) {
    group("In \u201c" + secName(h[0].sec) + "\u201d", h.length);
    h.forEach(row);
  }
  // (the others under their own section, in the order of the page)
  const bySec = new Map();
  o.slice(0, q ? 200 : 60).forEach(x => {
    if (!bySec.has(x.sec)) bySec.set(x.sec, []);
    bySec.get(x.sec).push(x);
  });
  bySec.forEach((xs, sec) => {
    group("In \u201c" + secName(sec) + "\u201d",
          o.filter(x => x.sec === sec).length);
    xs.forEach(row);
  });
  if (!POP.length) {
    const n = document.createElement("div");
    n.className = "pn"; n.textContent = "No ticket found";
    rows.push(n);
  }
  pop.replaceChildren(...rows);
  pop.hidden = false;
  popMark();
}
function popMark() {
  const rs = [...document.querySelectorAll("#tpop .pi")];
  rs.forEach((r, i) => r.classList.toggle("sel", i === POPSEL));
  rs[POPSEL]?.scrollIntoView({block: "nearest"});
}
function popGo(i) {
  const x = POP[i];
  const inp = document.getElementById("tjump");
  document.getElementById("tpop").hidden = true;
  if (!x) return;
  inp.value = ""; inp.blur();
  x.d.style.display = "";
  showTicket(x.d);
}
// A ticket D shown at the top of the window (under the bar), flashed, its
// section opened (it stays folded or open as it was)
// EL scrolled to (BLOCK: "start" or "center", SMOOTH), then put there
// again once the scroll ended: the cards passed, not laid out before
// (content-visibility), take their real height and move it
// The places left by a jump, the last one last (↶ in the bar: back to
// it), and those left by going back (↷: forward again, until a new jump):
// the card at the top of the window and where it was, else the scroll
const BACK = [], FWD = [];
function here() {
  const a = [...document.querySelectorAll("#content details.l1")].find(d =>
    d.offsetParent !== null && d.getBoundingClientRect().bottom > 60);
  return {el: a, top: a ? a.getBoundingClientRect().top : 0,
          y: window.scrollY};
}
function push(list, p) {
  const prev = list[list.length - 1];
  if (prev && prev.el === p.el && Math.abs(prev.top - p.top) < 5) return;
  list.push(p);
  if (list.length > 50) list.shift();
}
function backMark() {
  push(BACK, here());
  FWD.length = 0;
  backUpdate();
}
function backUpdate() {
  const b = document.getElementById("pback"),
        f = document.getElementById("pfwd");
  if (!b || !f) return;
  b.disabled = !BACK.length;
  b.title = BACK.length ? "Back to where you were before the last jump ("
    + BACK.length + ")" : "No jump to go back from";
  f.disabled = !FWD.length;
  f.title = FWD.length ? "Forward again, where you went back from ("
    + FWD.length + ")" : "Nothing to go forward to";
}
// (to the place P)
function goPlace(p) {
  if (p.el && p.el.isConnected && p.el.offsetParent !== null) {
    for (let x = p.el.parentElement?.closest("details"); x;
         x = x.parentElement.closest("details")) x.open = true;
    p.el.scrollIntoView({block: "start"});
    keepAt(p.el, p.top);
  } else window.scrollTo(0, p.y);
}
// (back, or forward with FWD: the place left kept the other way)
function backGo(fwd = false) {
  const from = fwd ? FWD : BACK, to = fwd ? BACK : FWD;
  const p = from.pop();
  if (p) {
    push(to, here());
    goPlace(p);
  }
  backUpdate();
}
// (REC: the place left recorded, to go back to it; not when stepping
// through the tickets, nor when the page is put back as it was)
function landOn(el, block = "start", smooth = false, rec = true) {
  if (rec) backMark();
  el.scrollIntoView({behavior: smooth ? "smooth" : "auto", block});
  let tries = 0, last = null;
  const where = () => {
    const r = el.getBoundingClientRect();
    return block === "center" ? r.top + r.height / 2 - innerHeight / 2
      : r.top - parseFloat(getComputedStyle(el).scrollMarginTop || 0);
  };
  const fix = () => {
    const at = where();
    // (there, or no longer moving: the end of the page)
    if (Math.abs(at) <= 2 || at === last || ++tries > 6) return;
    last = at;
    el.scrollIntoView({block});
    requestAnimationFrame(() => requestAnimationFrame(fix));
  };
  if (smooth && "onscrollend" in window) {
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      requestAnimationFrame(fix);
    };
    window.addEventListener("scrollend", end, {once: true});
    // (no scroll at all: no scrollend)
    setTimeout(end, 1500);
  } else requestAnimationFrame(() => requestAnimationFrame(fix));
}
// EL kept TOP pixels from the top of the window, as it was before the page
// was made again (again once the cards above it laid out move it)
function keepAt(el, top) {
  let tries = 0;
  const fix = () => {
    const d = el.getBoundingClientRect().top - top;
    if (Math.abs(d) <= 1 || ++tries > 6) return;
    window.scrollBy(0, d);
    requestAnimationFrame(() => requestAnimationFrame(fix));
  };
  fix();
}
function showTicket(d) {
  for (let p = d.parentElement.closest("details"); p;
       p = p.parentElement.closest("details")) p.open = true;
  landOn(d, "start", true);
  const s = d.querySelector(":scope > summary");
  s.classList.add("jflash");
  setTimeout(() => s.classList.remove("jflash"), 1500);
}
let SCROLLING = false;
window.addEventListener("scroll", () => {
  if (SCROLLING) return;
  SCROLLING = true;
  requestAnimationFrame(() => { SCROLLING = false; currentSection(); });
});
// The bar: the view shown before the section on a report, the "more" menu
// (the views, Full refresh, Settings), the section menu as wide as its
// choice, the time it was generated (with its day once older than a day)
function barSetup() {
  pageMenu();
  const menu = document.getElementById("moremenu");
  const item = (text, f) => {
    const d = document.createElement("div");
    d.className = "mi"; d.textContent = text;
    d.onclick = () => { menu.hidden = true; f(); };
    return d;
  };
  // (auto update of this page: on or off, at the interval of the
  // settings)
  const m = bgMinutes();
  const au = item((autoOn() && m ? "\u2713 " : "\u2003") + "Auto update"
                  + (m ? "" : " (off in the settings)"), () => {
    if (!m) return settingsDialog();
    const on = !autoOn();
    saveCollapsed("UI\u0001auto:" + pageKey(),
                  on === (pageKey() === "") ? null : on ? "on" : "off");
    // (on: a check soon, not after a whole interval)
    if (on) BGLAST = Date.now() - m * 60000;
    barSetup();
  });
  au.title = m ? "Gather this page again every " + m + " min, its changes "
    + "said at the corner" : "Background updates are off in the settings";
  menu.replaceChildren(
    au,
    item("Full refresh", () => refresh("/?refresh=full")),
    item("Settings\u2026", () => settingsDialog()));
  barTime();
}
// The pages, in a list from the bar: the todo list, the report (from a
// day chosen at its top), my pages (made empty, my sections added to them);
// each opened here, or in a new tab by its arrow; a new one at the end
function pageMenu() {
  const q = new URLSearchParams(location.search);
  const days = q.get("report");
  const col = STATE.collapsed || {};
  const rdays = days || col["UI\u0001rdays"] || "7";
  const pages = [["Todo list", "/"], ["Report", "/?report=" + rdays]]
    .concat(myPages().map(n => [n, "/?page=" + encodeURIComponent(n)]));
  const cur = days ? "Report" : curPage() || (q.get("ticket") ? q.get(
    "ticket") : q.get("section") ? q.get("section") : "Todo list");
  const btn = document.getElementById("pagebtn");
  btn.textContent = cur + " \u25be";
  const menu = document.getElementById("pagemenu");
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const rows = pages.map(([name, url]) => {
    const r = el("div", "pi" + (name === cur ? " on" : ""));
    const a = el("span", "pn", name);
    // (the list closed at once, the page chosen said while it is made)
    a.onclick = () => {
      menu.hidden = true;
      if (name === cur) return;
      btn.textContent = name + " \u2026";
      btn.title = "Opening " + name + "\u2026";
      busy(true);
      location.href = url;
    };
    const o = el("button", "po", "\u2197");
    o.title = "Open " + name + " in a new tab";
    o.onclick = e => { e.stopPropagation(); window.open(url, "_blank"); };
    r.append(a, o);
    // (mine: renamed, its sections and its choices following it)
    if (myPages().includes(name)) {
      const rn = el("button", "po", "\u270e");
      rn.title = "Rename the page " + name;
      rn.onclick = e => {
        e.stopPropagation();
        const n = (prompt("The new name of " + name + ":", name) || "")
          .trim();
        if (!n || n === name) return;
        if (["Todo list", "Report"].includes(n) || myPages().includes(n)) {
          alert("A page is already named \u201c" + n + "\u201d");
          return;
        }
        saveCollapsed("CPAGES", JSON.stringify(myPages()
          .map(x => x === name ? n : x)));
        const secs = mySections();
        if (secs.some(x => x.page === name)) {
          secs.forEach(x => { if (x.page === name) x.page = n; });
          saveCollapsed("CSECTIONS", JSON.stringify(secs));
        }
        const defs = pageDefaults(name);
        if (defs.length) {
          setPageDefaults(n, defs);
          setPageDefaults(name, null);
        }
        const col = STATE.collapsed || {};
        const auto = col["UI\u0001auto:" + name];
        if (auto !== undefined) {
          saveCollapsed("UI\u0001auto:" + n, auto);
          saveCollapsed("UI\u0001auto:" + name, null);
        }
        flushCollapsed().then(() => {
          if (cur === name)
            location.href = "/?page=" + encodeURIComponent(n);
          else pageMenu();
        });
      };
      r.append(rn);
    }
    // (mine: deleted with its sections)
    if (myPages().includes(name)) {
      const x = el("button", "po", "\u2715");
      x.title = "Delete the page " + name + " (and its sections)";
      x.onclick = e => {
        e.stopPropagation();
        if (!confirm("Delete the page \u201c" + name + "\u201d and its "
                     + "sections?")) return;
        const l = myPages().filter(n => n !== name);
        saveCollapsed("CPAGES", l.length ? JSON.stringify(l) : null);
        const secs = mySections().filter(s => (s.page || "") !== name);
        saveCollapsed("CSECTIONS", secs.length ? JSON.stringify(secs)
                      : null);
        setPageDefaults(name, null);
        flushCollapsed().then(() => {
          if (cur === name) location.href = "/"; else pageMenu();
        });
      };
      r.append(x);
    }
    return r;
  });
  const add = el("div", "pi padd", "+ New page");
  add.onclick = () => {
    const n = (prompt("The name of the new page:") || "").trim();
    if (!n) return;
    if (["Todo list", "Report"].includes(n) || myPages().includes(n)) {
      alert("A page is already named \u201c" + n + "\u201d");
      return;
    }
    saveCollapsed("CPAGES", JSON.stringify(myPages().concat(n)));
    flushCollapsed().then(() => {
      location.href = "/?page=" + encodeURIComponent(n);
    });
  };
  menu.replaceChildren(...rows, el("hr"), add);
  btn.onclick = e => { e.stopPropagation(); menu.hidden = !menu.hidden; };
  document.addEventListener("click", e => {
    if (!e.target.closest(".pwrap")) menu.hidden = true;
  });
  // The report: from the day chosen (its number of days kept for the
  // next time)
  const rd = document.getElementById("rdate");
  rd.hidden = !days;
  if (days) {
    const i = document.getElementById("rstart");
    // (its first whole day: the period ends now, it starts DAYS ago at
    // this time of the day before)
    const d = new Date(Date.now() - (days - 1) * 86400000);
    const p2 = n => String(n).padStart(2, "0");
    i.value = d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-"
      + p2(d.getDate());
    i.max = new Date().toISOString().slice(0, 10);
    i.onchange = () => {
      if (!i.value) return;
      const n = Math.max(1, Math.ceil((Date.now()
        - new Date(i.value + "T00:00").getTime()) / 86400000));
      saveCollapsed("UI\u0001rdays", String(n));
      flushCollapsed().then(() => { location.href = "/?report=" + n; });
    };
    if (col["UI\u0001rdays"] !== days) saveCollapsed("UI\u0001rdays", days);
  }
}
function barTime() {
  const g = document.querySelector("#when .gen");
  if (!g) return;
  const ts = +g.dataset.ts, d = new Date(ts * 1000);
  const p = n => String(n).padStart(2, "0");
  const hm = p(d.getHours()) + ":" + p(d.getMinutes());
  g.textContent = Date.now() / 1000 - ts < 86400 ? hm
    : d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate())
      + " " + hm;
  g.title = d.toLocaleString();
}
setInterval(barTime, 60000);
// The section menu as wide as its longest section: the buttons after it
// stay in place from a section to another
function jumpWidth() {
  const sel = document.getElementById("jump");
  const m = document.createElement("span");
  m.style.cssText = "position:absolute;visibility:hidden;font:600 14px "
    + getComputedStyle(sel).fontFamily;
  document.body.append(m);
  const w = Math.max(0, ...[...sel.options].map(o => {
    m.textContent = o.textContent.replace(/^# /, "");
    return m.getBoundingClientRect().width;
  }));
  sel.style.width = (w + 18) + "px";
  m.remove();
}
(() => {
  const b = document.getElementById("morebtn");
  const menu = document.getElementById("moremenu");
  b.onclick = e => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
    // (under its button, toward the side with room: the button wrapped to
    // the start of a line, the menu on its right, in the window)
    if (menu.hidden) return;
    menu.style.left = menu.style.right = "";
    if (menu.getBoundingClientRect().left < 4) {
      menu.style.left = "0";
      menu.style.right = "auto";
    }
  };
  document.addEventListener("click", e => {
    if (!e.target.closest(".mwrap")) menu.hidden = true;
  });
})();
// The height of the bar (one line or more), for where a jump stops
(() => {
  const bar = document.querySelector(".bar");
  const set = () => document.documentElement.style.setProperty(
    "--barh", bar.getBoundingClientRect().height + "px");
  set();
  new ResizeObserver(set).observe(bar);
})();
(() => {
  const inp = document.getElementById("tjump");
  const pop = document.getElementById("tpop");
  const btn = document.getElementById("tsearch");
  // The field, opened from its 🔍 button over the bar's right side (the
  // buttons after it not moved), its list under it, in the window; folded
  // again once left
  const open = () => {
    const r = btn.getBoundingClientRect();
    const w = Math.min(460, window.innerWidth - r.left - 16);
    inp.style.width = Math.max(200, w) + "px";
    // (the list, 560 px wide, moved left as much as the window needs)
    pop.style.left = Math.min(0, window.innerWidth - 16 - r.left - 560)
      + "px";
    inp.hidden = false;
    inp.focus();
  };
  const fold = () => {
    inp.value = "";
    inp.hidden = true;
    pop.hidden = true;
  };
  btn.onclick = e => {
    e.stopPropagation();
    if (inp.hidden) open(); else fold();
  };
  // ("/" anywhere but in a field or a dialog: the field opened)
  document.addEventListener("keydown", e => {
    if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey
        || e.target.closest("input, textarea, select, [contenteditable]")
        || document.querySelector("dialog[open]")
        || document.querySelector(".tjwrap").hidden) return;
    e.preventDefault();
    open();
  });
  inp.addEventListener("focus", popShow);
  inp.addEventListener("input", popShow);
  inp.addEventListener("blur", () => {
    setTimeout(() => {
      if (document.activeElement !== inp) fold();
    }, 150);
  });
  inp.addEventListener("keydown", e => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      POPSEL = Math.max(0, Math.min(POP.length - 1,
                                    POPSEL + (e.key === "ArrowDown" ? 1 : -1)));
      popMark();
    } else if (e.key === "Enter") {
      e.preventDefault();
      popGo(POPSEL);
    } else if (e.key === "Escape") {
      document.getElementById("tpop").hidden = true;
      inp.blur();
    }
  });
  document.getElementById("pback").onclick = () => backGo();
  document.getElementById("pfwd").onclick = () => backGo(true);
  backUpdate();
  document.getElementById("tprev").onclick = () => navStep(-1);
  document.getElementById("tnext").onclick = () => navStep(1);
  // (its place: the list of the tickets of the section, to go to one;
  // the sections around it)
  const tl = document.getElementById("tlist");
  document.getElementById("tpos").onclick = e => {
    e.stopPropagation();
    if (!tl.hidden) { tl.hidden = true; return; }
    const list = sectionTickets(), cur = curTicket(list);
    if (!list.length) return;
    const head = document.createElement("div");
    head.className = "pg";
    head.textContent = sfName(list[0].d.closest("details.l0")) + " \u00b7 "
      + list.length;
    tl.replaceChildren(head, ...list.map((x, i) => {
      const r = document.createElement("div");
      r.className = "pi" + (i === cur ? " sel" : "");
      const dot = ticketDot(secColor(x.sec), x.d);
      const k = document.createElement("b"); k.textContent = x.key;
      const t = document.createElement("span");
      t.className = "pt"; t.textContent = x.title;
      const w = document.createElement("span");
      w.className = "pw"; w.textContent = x.why;
      r.append(dot, k, t, w);
      r.onclick = ev => {
        ev.stopPropagation();
        tl.hidden = true;
        showTicket(x.d);
      };
      return r;
    }));
    // (in the window under the n/N, out of its box, which clips)
    const r = document.getElementById("tnav").getBoundingClientRect();
    tl.hidden = false;
    tl.style.top = (r.bottom + 4) + "px";
    tl.style.left = Math.max(4, Math.min(r.left, window.innerWidth
                                          - tl.offsetWidth - 8)) + "px";
    tl.querySelector(".pi.sel")?.scrollIntoView({block: "nearest"});
  };
  document.addEventListener("click", e => {
    if (!e.target.closest("#tlist")) tl.hidden = true;
  });
  window.addEventListener("scroll", () => { tl.hidden = true; });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") tl.hidden = true;
  });
  document.getElementById("sprev").onclick = () => secStep(-1);
  document.getElementById("snext").onclick = () => secStep(1);
  document.getElementById("rsprev").onclick = () => secStep(-1);
  document.getElementById("rsnext").onclick = () => secStep(1);
  // (in the side list, a click on its title: the sections, to go to one)
  const rs = document.getElementById("rtitle"),
        rp = document.getElementById("rsecpop");
  rs.onclick = e => {
    e.stopPropagation();
    if (!rp.hidden) { rp.hidden = true; return; }
    const cur = curSection();
    rp.replaceChildren(...shownSections().map(s => {
      const r = document.createElement("div");
      r.className = "rs" + (s === cur ? " cur" : "");
      const dot = document.createElement("span");
      dot.className = "rdot"; dot.style.background = secColor(
        sumText0(s.querySelector(":scope > summary")));
      const n = document.createElement("span");
      n.className = "n";
      n.textContent = secCards(s).filter(d => d.style.display !== "none")
        .length;
      r.append(dot, sfName(s), n);
      r.onclick = ev => {
        ev.stopPropagation(); rp.hidden = true;
        s.open = true; landOn(s, "start", true);
      };
      return r;
    }));
    // (placed in the window under the title, out of the side list, whose
    // scroll would cut it when it is short; in the window)
    const r = rs.getBoundingClientRect();
    rp.hidden = false;
    rp.style.top = (r.bottom + 4) + "px";
    rp.style.left = Math.max(4, Math.min(r.left, window.innerWidth
                                          - rp.offsetWidth - 8)) + "px";
  };
  document.addEventListener("click", e => {
    if (!e.target.closest("#rsecpop")) rp.hidden = true;
  });
  // (its place under the title lost once the page or the list scrolls)
  window.addEventListener("scroll", () => { rp.hidden = true; });
  document.getElementById("rail").addEventListener("scroll", () => {
    rp.hidden = true;
  });
  document.getElementById("rclose").onclick = () => railShow(false);
  document.getElementById("ropen").onclick = () =>
    railShow(document.getElementById("rail").dataset.on !== "1");
  document.addEventListener("keydown", e => {
    if (e.target.closest("input, textarea, select, dialog")
        || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "j") navStep(1);
    else if (e.key === "k") navStep(-1);
  });
})();

// The text of a summary, without its buttons
function sumText(s) {
  return sumText0(s).replace(/ \(\d+\)$/, "");
}
function sumText0(s) {
  return [...s.childNodes].filter(n => !(n.classList && (
    n.classList.contains("tbtn") || n.classList.contains("nflag") ||
    n.classList.contains("cpbtn") || n.classList.contains("rbtn") ||
    n.classList.contains("sbtn") || n.classList.contains("chips") ||
    n.classList.contains("actbtn") || n.classList.contains("cmbtn") ||
    n.classList.contains("starbtn") ||
    n.classList.contains("sortby") || n.classList.contains("tchip") ||
    n.classList.contains("creason") ||
    n.classList.contains("sline") || n.classList.contains("fdate"))))
    .map(n => n.textContent).join("");
}
// The latest event in a part: the latest date of its activity lines
// The latest event of someone else in a part (mine do not count as new)
function lastOther(d) {
  const me = STATE.me || [];
  let m = "";
  d.querySelectorAll(".line").forEach(l => {
    const t = l.textContent.trim();
    const x = t.match(/^(\S+ \S+)  (?!git  )(?:\d+ )?([^:]+): /);
    if (x && !me.includes(x[2]) && x[1] > m) m = x[1];
  });
  return m;
}
function lastEvent(d) {
  let m = "";
  d.querySelectorAll(".line").forEach(l => {
    const x = l.textContent.trim()
      .match(/^\d{4}-\d\d-\d\d \d\d:\d\d/);
    if (x && x[0] > m) m = x[0];
  });
  return m;
}
function ticketKey(d) {
  // A change (one Gerrit link in its Links): its number, as several changes
  // of a ticket may be listed
  const links = [...d.querySelectorAll(":scope > details > .line")]
    .filter(l => /^\s*gerrit-/.test(l.textContent))
    .map(l => l.textContent.match(/\/\+\/(\d+)\s*$/)).filter(m => m);
  const n = d.querySelector(":scope > .note");
  if (links.length === 1) return "change:" + links[0][1];
  return n ? n.dataset.key : null;
}
// The key of an entry in the comparisons of the page with an earlier one:
// its ticket's, with the change for a change's card ("LU-1 51234"), as
// several changes of a ticket may be listed
function entryKey(d) {
  const k = ticketKey(d);
  const c = k && !k.startsWith("change:") && changeOf(d);
  return c ? k + " " + c : k;
}
// (the ticket's part of it, that its title starts with)
const entryTicket = k => k.split(" ")[0];
// The key of a collapsible part: in a ticket, the ticket and the path in it
// (the same in every section and on the ticket's page), else its path
function partKey(d) {
  const p = [];
  for (let e = d; e; e = e.parentElement.closest("details")) {
    const k = e.classList.contains("l1") && ticketKey(e);
    if (k) return ["T", k].concat(p).join("");
    // (the JIRA part by its name alone, as before it had its ticket)
    p.unshift(sumText(e.querySelector(":scope > summary"))
      .replace(/^(\s*Jira:) [A-Z][A-Z0-9_]*-\d+/, "$1"));
  }
  return ["S"].concat(p).join("");
}
// What is collapsed {key: latest event then}, the changes sent together
let PENDING = {}, TIMER = null;
function saveCollapsed(k, mark) {
  const col = STATE.collapsed || (STATE.collapsed = {});
  if (mark === null) { if (!(k in col)) return; delete col[k]; }
  else { if (col[k] === mark) return; col[k] = mark; }
  PENDING[k] = mark;
  clearTimeout(TIMER);
  TIMER = setTimeout(() => {
    const marks = PENDING;
    PENDING = {};
    post("/collapse", {key: "", marks: marks}).catch(() => {});
  }, 300);
}
// What is collapsed and not sent yet, sent now
function flushCollapsed() {
  clearTimeout(TIMER);
  const marks = PENDING;
  PENDING = {};
  return Object.keys(marks).length
    ? post("/collapse", {key: "", marks: marks}) : Promise.resolve();
}

// The notes {key: [{text, date, red}]} and the ignored red events, kept by
// the server in its cache directory; a red note puts its ticket in "Tickets
// that need my action"
let STATE = {notes: {}, ignored: []};
function post(path, data) {
  // (an action on a ticket: it; not one on none, as the folded parts
  // saved, which would forget the ticket of an action under way)
  if (data && data.key) ACTED = String(data.key);
  // (a slow answer: the report is made again)
  let shown = false;
  const t = setTimeout(() => { shown = true; busy(true); }, 400);
  return fetch(path, {method: "POST",
                      headers: {"Content-Type": "application/json"},
                      body: JSON.stringify(data)}).then(r => {
    if (!r.ok) throw new Error(r.status);
    return r.json();
  }).catch(e => { alert("Not saved: " + e); throw e; })
    .finally(() => { clearTimeout(t); if (shown) busy(false); });
}
// The notice of a report being made, in a corner (the page still usable
// meanwhile), with how long is left by how long it took last time; shown
// while one of its callers at least needs it
let BUSY = 0;
function busy(on) {
  BUSY = Math.max(0, BUSY + (on ? 1 : -1));
  let b = document.getElementById("busy");
  const bar = document.getElementById("bprog");
  if (!BUSY) {
    if (b) b.remove();
    if (bar) bar.remove();
    return;
  }
  if (b) return;
  b = document.createElement("div");
  b.id = "busy";
  b.innerHTML = '<div class="bh"><span class="bspin"></span>'
    + '<span class="bt">Generating\u2026</span></div>'
    + '<div class="btrack"><div class="bfill"></div></div>'
    + '<div class="beta">\u00a0</div>';
  document.body.append(b);
  const top = document.createElement("div");
  top.id = "bprog";
  top.innerHTML = '<div class="bfill"></div>';
  document.querySelector(".bar")?.append(top);
  const fills = () => document.querySelectorAll("#busy .bfill, #bprog .bfill");
  const tick = () => {
    if (!document.getElementById("busy")) return;
    fetch("/progress").then(r => r.json()).then(p => {
      if (!p.kind) return;
      b.querySelector(".bt").textContent = "Generating the " + p.kind
        + "\u2026";
      const eta = b.querySelector(".beta");
      const s = Math.round(p.elapsed);
      if (p.expected) {
        const left = Math.round(p.expected - p.elapsed);
        const pc = Math.min(97, 100 * p.elapsed / p.expected);
        fills().forEach(f => {
          f.classList.remove("indet"); f.style.width = pc + "%";
        });
        eta.textContent = left >= 1
          ? "About " + left + " s left \u00b7 " + s + " s of ~"
            + Math.round(p.expected) + " s"
          : "Almost done \u00b7 " + s + " s (" + Math.round(p.expected)
            + " s last time)";
      } else {
        fills().forEach(f => f.classList.add("indet"));
        eta.textContent = s + " s \u00b7 no time known yet";
      }
    }).catch(() => {}).finally(() => setTimeout(tick, 500));
  };
  tick();
}
// Leaving for a page to be made (Refresh, another report): the notice, if
// it takes long
let LEAVING = false;
window.addEventListener("beforeunload", () => setTimeout(() => {
  if (!LEAVING) { LEAVING = true; busy(true); }
}, 300));
window.addEventListener("pageshow", () => {
  if (LEAVING) { LEAVING = false; busy(false); }
});
function notesOf(k) { return (STATE.notes[k] || []).slice(); }
function notesSave(k, list) {
  post("/note", {key: k, notes: list}).then(r => {
    if (r.notes.length) STATE.notes[k] = r.notes; else delete STATE.notes[k];
    reload();
  });
}
function button(text, title, f) {
  const b = document.createElement("button");
  b.className = "nbtn"; b.textContent = text; b.title = title; b.onclick = f;
  return b;
}
function noteShow(d) {
  const k = d.dataset.key, list = notesOf(k);
  d.replaceChildren();
  if (list.length) {
    d.append("Notes:");
    const ul = document.createElement("ul");
    list.forEach((n, i) => {
      const li = document.createElement("li"),
            t = document.createElement("span"),
            w = document.createElement("span");
      t.className = "ntext" + (n.red ? " nred" : ""); t.textContent = n.text;
      w.className = "ndate"; w.textContent = " (" + n.date + ")";
      li.append(t, w,
        button("\u270e", "Edit", () => noteEdit(d, i)),
        button(n.red ? "\u2691" : "\u2690",
               n.red ? "Unmark: no longer forces Need my action"
                     : "Mark red: puts the ticket in Need my action",
               () => {
          list[i] = Object.assign({}, n, {red: !n.red});
          notesSave(k, list); }),
        button("\u2715", "Delete", () => {
          if (confirm("Delete this note?")) {
            list.splice(i, 1); notesSave(k, list); } }));
      ul.append(li);
    });
    d.append(ul);
  }
  d.append(button("+ add a note", "Add a note on " + k,
                  () => noteEdit(d, -1)));
  const f = d.parentElement.querySelector(":scope > summary .nflag");
  if (f) {
    f.textContent = list.length
      ? "  \u270e " + list[list.length - 1].text.split("\n")[0]
        + (list.length > 1 ? " (+" + (list.length - 1) + ")" : "")
      : "";
    f.classList.toggle("nred", list.some(n => n.red));
  }
}
function noteEdit(d, i) {
  const k = d.dataset.key, list = notesOf(k), n = list[i],
        a = document.createElement("textarea");
  a.rows = 3; a.value = n ? n.text : "";
  a.placeholder = "A note on " + k + " (Ctrl+Enter to save, Esc to cancel)";
  const save = () => {
    const v = a.value.trim(), date = new Date().toLocaleString();
    if (i < 0) { if (v) list.push({text: v, date: date, red: false}); }
    else if (v) list[i] = Object.assign({}, n, {text: v, date: date});
    else list.splice(i, 1);
    notesSave(k, list);
  };
  const ok = document.createElement("button"),
        no = document.createElement("button");
  ok.textContent = "Save"; ok.onclick = save;
  no.textContent = "Cancel"; no.onclick = () => noteShow(d);
  a.onkeydown = e => {
    if (e.key === "Enter" && e.ctrlKey) save();
    else if (e.key === "Escape") noteShow(d);
  };
  d.append(a, ok, no);
  a.focus();
}

// A Gerrit message of the activity, clicked: its text and inline comments
// (KEEP: shown, not closed when it is; the box, once filled)
function commentsToggle(line, m, keep) {
  const next = line.nextElementSibling;
  if (next && next.classList.contains("cbox")) {
    if (keep) return Promise.resolve(next);
    next.remove(); return Promise.resolve(null);
  }
  const box = document.createElement("div");
  box.className = "cbox"; box.textContent = "Loading...";
  line.after(box);
  const q = new URLSearchParams(
    {change: m[2], date: m[1], author: m[3] || ""});
  return fetch("/comments?" + q).then(r => r.json()).then(r => {
    box.replaceChildren();
    if (!r.found) {
      box.textContent = "Message not found on Gerrit.";
      return;
    }
    box.append(messageHead(r.message), replyBar(line, m[2], null));
    r.comments.forEach(c => {
      const h = document.createElement("div");
      const t = document.createElement("div");
      h.className = "chead";
      h.textContent = c.file + (c.line ? ":" + c.line : "")
        + " (ps" + c.patch_set + ") ";
      // (its thread, resolved now or not)
      const st = document.createElement("span");
      st.className = "chip " + (c.thread_resolved ? "cgrn" : "cyel");
      st.textContent = c.thread_resolved ? "\u2713 resolved"
        : "\u25cf unresolved";
      st.title = c.thread_resolved ? "Its thread is resolved"
        : "Its thread is not resolved";
      h.append(st);
      if (!c.thread_resolved) h.classList.add("cunres");
      h.dataset.cid = c.id || "";
      h.dataset.root = c.root || "";
      if (c.url) h.append(" ", gerritLink(c.url));
      if (c.reply_to) {
        const p = document.createElement("div");
        p.className = "creply"; p.textContent = "\u21b3 " + c.reply_to;
        h.append(p);
      }
      t.className = "ctext"; t.textContent = c.message;
      box.append(h, t, replyBar(line, m[2], c.reply));
    });
    return box;
  }).catch(e => { box.textContent = "Cannot get the comments: " + e; });
}
// A thread of Gerrit comments as a card: a header (its place, its patch
// set, its state, its link; WHERE: a click on its place) and its COMMENTS
// ({author, date, message, url, bot, reply_to}), each with an avatar (a
// bot's purple, mine green), its author, its date and its text (a
// severity said first, "(minor)", as a chip); then BAR (its replies)
// The severities said at the start of a comment, "(minor)" or "[major]",
// and their colors: red, yellow, blue (a remark) or grey (of form)
const SEVERITIES = {defect: "cred", major: "cred", critical: "cred",
                    blocking: "cred", blocker: "cred", minor: "cyel",
                    suggestion: "gsev-rem", question: "gsev-rem",
                    observation: "gsev-rem", info: "gsev-rem",
                    style: "", nit: "", nitpick: "", typo: ""};
const SEVERITY_RE = new RegExp("^\\s*[([](" + Object.keys(SEVERITIES).join("|")
                               + ")[)\\]]\\s*", "i");
function threadCard(th, comments, bar, where) {
  const card = document.createElement("div");
  const state = th.resolved ? "res" : th.defect ? "def" : "unres";
  card.className = "gth gth-" + state;
  const chip = (cls, t, title) => {
    const c = document.createElement("span");
    c.className = "chip " + cls; c.textContent = t;
    if (title) c.title = title;
    return c;
  };
  card.append(threadHead(th, where, chip));
  const me = STATE.me || [];
  comments.forEach(c => {
    const row = document.createElement("div");
    row.className = "gthc";
    const who = c.author || "?";
    const av = document.createElement("span");
    av.className = "gav " + (c.bot ? "gav-bot" : me.includes(who) ? "gav-me"
      : "gav-p" + ([...who].reduce((h, ch) => h + ch.charCodeAt(0), 0)
                   % 4));
    av.textContent = c.bot && /\bAI\b/i.test(who) ? "AI"
      : who.split(/\s+/).filter(w => /^\w/.test(w)).slice(0, 2)
        .map(w => w[0].toUpperCase()).join("") || "?";
    av.title = who;
    const body = document.createElement("div");
    body.className = "gthb";
    const h = document.createElement("div");
    h.className = "gthw";
    const b = document.createElement("b");
    b.textContent = who;
    h.append(b);
    if (c.bot) h.append(chip("gbot", "bot"));
    const d = document.createElement("span");
    d.className = "gwhen"; d.textContent = c.date || "";
    h.append(d);
    if (c.url) h.append(gerritLink(c.url));
    body.append(h);
    if (c.reply_to) {
      const q = document.createElement("div");
      q.className = "gthq"; q.textContent = "\u21b3 " + c.reply_to;
      body.append(q);
    }
    const t = document.createElement("div");
    t.className = "gtht";
    const sev = (c.message || "").match(SEVERITY_RE);
    if (sev) t.append(chip("gsev " + SEVERITIES[sev[1].toLowerCase()],
                           sev[1].toLowerCase()), " ");
    inline(t, sev ? c.message.slice(sev[0].length) : c.message || "");
    body.append(t);
    row.append(av, body);
    card.append(row);
  });
  if (bar) { bar.classList.add("gthbar"); card.append(bar); }
  return card;
}
// The header of a thread of comments TH (threadCard): its place (a click:
// WHERE), its patch set, its state and its link, its chips by CHIP
function threadHead(th, where, chip) {
  const head = document.createElement("div");
  head.className = "chead gthh";
  const place = (th.file || "(change)") + (th.line ? ":" + th.line : "");
  const p = document.createElement(where ? "a" : "span");
  p.className = "gpath"; p.textContent = place;
  if (where) {
    p.href = "#"; p.title = where.title;
    p.onclick = e => { e.preventDefault(); e.stopPropagation(); where.go(); };
  }
  head.append(p, chip("", "ps" + th.patch_set, "Patch set " + th.patch_set),
              th.resolved ? chip("cgrn", "\u2713 resolved",
                                 "Its thread is resolved")
              : chip(th.defect ? "cred" : "cyel", "\u25cf unresolved"
                     + (th.defect ? ", defect" : ""),
                     "Its thread is not resolved"));
  if (th.url) head.append(gerritLink(th.url));
  return head;
}
// The patch set of the Gerrit message of a LINE of the activity ("comment
// ps3", "review ps5:") as a chip, its text the same (the line is known by
// it)
function psChip(line) {
  const w = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const m = n.nodeValue.match(/\b(?:comment|review) (ps\d+)\b/);
    if (!m) continue;
    const at = m.index + m[0].length - m[1].length;
    const ps = n.splitText(at);
    ps.splitText(m[1].length);
    const c = document.createElement("span");
    c.className = "chip pschip";
    c.title = "Patch set " + m[1].slice(2);
    ps.replaceWith(c);
    c.append(ps);
    return;
  }
}
// A Gerrit message, compact: its votes as chips and its count of comments
// on one line ("Patch Set 2: Code-Review-1", "(3 comments)": its patch set
// is on the line of the message), its text under it, without its blank
// lines
function messageHead(text) {
  const msg = document.createElement("div");
  msg.className = "cmsg";
  const top = document.createElement("div");
  top.className = "cmtop";
  let rest = text;
  const ps = rest.match(/^Patch Set (\d+):[ \t]*(.*)/);
  const chip = (cls, t) => {
    const c = document.createElement("span");
    c.className = "chip " + cls; c.textContent = t;
    return c;
  };
  if (ps) {
    ps[2].split(/\s+/).filter(v => v).forEach(v => top.append(
      chip(/[+-]\d+$/.test(v) ? (/-\d+$/.test(v) ? "cred" : "cgrn") : "",
           v)));
    rest = rest.slice(ps[0].length);
  }
  const nc = rest.match(/^\s*\((\d+ comments?)\)\s*$/m);
  if (nc) {
    const n = document.createElement("span");
    n.className = "cmcount"; n.textContent = nc[1];
    top.append(n);
    rest = rest.replace(nc[0], "\n");
  }
  rest = rest.replace(/\n\s*\n+/g, "\n").trim();
  if (top.childNodes.length) msg.append(top);
  if (rest) {
    const t = document.createElement("div");
    t.className = "cmtext"; t.textContent = rest;
    msg.append(t);
  }
  return msg;
}
// A link to a comment on Gerrit
function gerritLink(url) {
  const a = document.createElement("a");
  a.className = "cgo"; a.href = url; a.target = "_blank";
  a.textContent = "Gerrit \u2197"; a.title = "This comment on Gerrit";
  a.onclick = e => e.stopPropagation();
  return a;
}
// The comment TH.root (the first of an unresolved thread of the change NUM,
// in the ticket T) shown in the comments of the message that published it,
// that message shown first; its events all shown when it is not
function goToComment(t, num, root, again) {
  const sel = '.line.gline';
  const find = () => [...t.querySelectorAll(sel)].find(l => {
    const x = l.textContent.trim();
    return x.startsWith(root.date) && x.includes(" " + num + " ")
      && x.includes(root.author + ":");
  });
  const l = find();
  if (!l) {
    // (beyond the events shown: all of them, then again)
    const tk = t.querySelector(":scope > summary .key")?.textContent.trim();
    if (again || !tk) { window.open(root.url, "_blank"); return; }
    const k = t.querySelector(":scope > .note")?.dataset.key;
    post("/events", {key: tk, limit: 0}).then(r => {
      STATE.event_limits = r.event_limits;
      return reload();
    }).then(() => {
      const t2 = [...document.querySelectorAll("#content details.l1")]
        .find(d => d.querySelector(":scope > .note")?.dataset.key === k
              && d.style.display !== "none");
      if (t2) goToComment(t2, num, root, true);
    });
    return;
  }
  // (a line folded among the others: shown)
  l.classList.remove("mhid");
  const m = l.textContent.trim().match(/^(\S+ \S+) +(\d+) (?:([^:]+): )?/);
  commentsToggle(l, m, true).then(box => {
    const h = box && box.querySelector(
      '.chead[data-cid="' + root.id + '"]');
    jumpTo(h || l);
  });
}

// The replies to a Gerrit comment (TARGET: where; none: a new comment on
// the change NUM): Done or Ack at once, or a text written below
function replyBar(line, num, target) {
  const bar = document.createElement("div");
  bar.className = "rbar";
  const key = line.closest("details.l1")?.querySelector(":scope > .note")
    ?.dataset.key || "";
  const send = (msg, resolved, err) => post("/gerrit-reply", Object.assign(
    {key: key, change: num, message: msg, resolved: resolved},
    target || {})).then(r => {
      if (!r.ok) {
        if (err) err.textContent = "Not posted: " + r.error;
        else alert("Not posted: " + r.error);
        return false;
      }
      COMPARE = true;
      reload();
      return true;
    });
  const mk = (text, title, f) => {
    const b = document.createElement("button");
    b.textContent = text; b.title = title;
    b.onclick = e => { e.preventDefault(); e.stopPropagation(); f(b); };
    bar.append(b);
    return b;
  };
  mk(target ? "Reply" : "Comment", target ? "Answer this thread"
     : "Post a new comment on " + num, b => {
    b.disabled = true;
    const w = document.createElement("div");
    w.className = "rcmp";
    const dk = "gdraft:" + num + ":" + (target ? target.id : "new");
    const ta = document.createElement("textarea");
    ta.rows = 3; ta.value = localStorage.getItem(dk) || "";
    ta.oninput = () => localStorage.setItem(dk, ta.value);
    ta.onclick = e => e.stopPropagation();
    ta.placeholder = "@ to mention someone";
    setTimeout(() => gerritMentions(ta));
    const res = document.createElement("label");
    const cb = document.createElement("input");
    cb.type = "checkbox"; cb.checked = !!target;
    res.append(cb, " Resolved");
    const err = document.createElement("span");
    err.className = "cmperr";
    const ok = document.createElement("button");
    ok.className = "trmain"; ok.textContent = "Post";
    ok.onclick = e => {
      e.preventDefault(); e.stopPropagation();
      if (!ta.value.trim()) { err.textContent = "Nothing to post."; return; }
      ok.disabled = true; err.textContent = "Posting\u2026";
      send(ta.value, cb.checked, err).then(done => {
        if (done) localStorage.removeItem(dk);
        else ok.disabled = false;
      });
    };
    const no = document.createElement("button");
    no.textContent = "Cancel";
    no.onclick = e => {
      e.preventDefault(); e.stopPropagation(); w.remove(); b.disabled = false;
    };
    const row = document.createElement("div");
    row.className = "cmpbar";
    const sp = document.createElement("span");
    sp.style.flex = "1";
    row.append(res, sp, err, no, ok);
    w.append(ta, row);
    w.onclick = e => e.stopPropagation();
    bar.after(w);
    ta.focus();
  });
  if (target) {
    mk("Done", "Answer \u201cDone\u201d and resolve the thread",
       b => { b.disabled = true; send("Done", true); });
    mk("Ack", "Answer \u201cAck\u201d and resolve the thread",
       b => { b.disabled = true; send("Ack", true); });
  }
  return bar;
}
// An entry of a report file, clicked: its text
function reportToggle(line, date) {
  const next = line.nextElementSibling;
  if (next && next.classList.contains("cbox")) {
    next.remove(); line.classList.remove("ropen");
    return Promise.resolve();
  }
  const box = document.createElement("div");
  box.className = "cbox rentry"; box.textContent = "Loading...";
  line.after(box);
  line.classList.add("ropen");
  const n = line.closest("details.l1")?.querySelector(":scope > .note");
  const q = new URLSearchParams({ticket: n ? n.dataset.key : "",
                                 date: date});
  return fetch("/report-entry?" + q).then(r => r.json()).then(r => {
    box.replaceChildren(r.found ? entryHtml(r.text || "(no text)")
                        : "Entry not found (refresh the report).");
  }).catch(e => { box.textContent = "Cannot get the entry: " + e; });
}
// The text of a report entry as html: its lists ("- " or "* " lines) as
// lists, its other lines as paragraphs, its URLs as links, `code` as code
// A text put in EL with its URLs as links and `code` as code
function inline(el, s) {
  s.split(/(https?:\/\/\S+|`[^`\n]+`)/).forEach((p, i) => {
    if (i % 2 === 0) { if (p) el.append(p); return; }
    if (p[0] === "`") {
      const c = document.createElement("code");
      c.textContent = p.slice(1, -1); el.append(c);
    } else {
      const a = document.createElement("a");
      a.href = p.replace(/[).,;]+$/, ""); a.target = "_blank";
      a.textContent = a.href;
      el.append(a, p.slice(a.href.length));
    }
  });
}
function entryHtml(text) {
  const frag = document.createDocumentFragment();
  let ul = null;
  text.split("\n").forEach(l => {
    const m = l.match(/^\s*[-*] (.*)$/);
    if (m) {
      if (!ul) { ul = document.createElement("ul"); frag.append(ul); }
      const li = document.createElement("li");
      inline(li, m[1]); ul.append(li);
    } else if (l.trim()) {
      ul = null;
      const p = document.createElement("p");
      inline(p, l); frag.append(p);
    } else ul = null;
  });
  return frag;
}

// The unresolved comments of a change, clicked: their threads
function unresolvedToggle(line, num) {
  const at = line.closest("summary") || line;
  const next = at.nextElementSibling;
  if (next && next.classList.contains("cbox")) { next.remove(); return; }
  // (its change folded: opened, the list jumped to)
  const fold = at.parentElement?.closest("details");
  const was = fold && !fold.open;
  for (let p = at.parentElement?.closest("details"); p;
       p = p.parentElement.closest("details")) p.open = true;
  const box = document.createElement("div");
  box.className = "cbox"; box.textContent = "Loading...";
  at.after(box);
  if (was) landOn(box, "center", true, false);
  const t = line.closest("details.l1");
  fetch("/unresolved?change=" + num).then(r => r.json()).then(r => {
    box.replaceChildren();
    if (!r.threads.length) {
      box.textContent = "No unresolved comment.";
      return;
    }
    r.threads.forEach(th => {
      // (a click on its place: its first comment in the comments of its
      // message)
      box.append(threadCard(
        {file: th.file, line: th.line, patch_set: th.patch_set,
         defect: th.defect},
        th.comments, replyBar(line, num, th.reply),
        {title: "Show it in the comments of " + th.root.author + "'s "
           + "message of " + th.root.date,
         go: () => goToComment(t, num, th.root)}));
    });
  }).catch(e => { box.textContent = "Cannot get the comments: " + e; });
}
// The number of the change of a Status line
function statusNum(line) {
  const own = line.textContent.match(/^\s*Status:\s*(\d+):/);
  if (own) return own[1];
  const a = (line.closest("summary") || line.closest("details.l1"))
    ?.querySelector('a[href*="/+/"]');
  return a ? (a.href.match(/\/(\d+)$/) || [])[1] : null;
}
// A red event, by its ticket and its line
function ignKey(line) {
  const n = line.closest("details.l1")?.querySelector(":scope > .note");
  const t = (n ? n.dataset.key : "") + "|";
  if (!/^\s*Status:/.test(line.textContent)) {
    // (without the notes the page adds)
    const note = line.querySelector(":scope > .cnote");
    const x = line.textContent;
    return t + (note ? x.slice(0, x.length - note.textContent.length)
                : x).trim();
  }
  // The unresolved comments of a change: its number and their count
  return t + statusNum(line) + " " +
    line.textContent.match(/(\d+) unresolved comment/)[1] + " unresolved";
}
function ignUpdate(t) {
  const reds = [...t.querySelectorAll(".line.redline, .unres")];
  const s = t.querySelector(":scope > summary");
  if (s) s.classList.toggle("allign", reds.length > 0 &&
    reds.every(l => l.classList.contains("ignored")));
}
// The reasons of a text: split at its commas out of parentheses
function splitWhy(t) {
  const out = [];
  let depth = 0, cur = "";
  for (const c of t.trim()) {
    depth += c === "(" ? 1 : c === ")" ? -1 : 0;
    if (c === "," && !depth) { out.push(cur.trim()); cur = ""; }
    else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
// What each entry is, by its key: its section, title and reasons (its
// Reason, Blocked, Ignored, Tracked, Why or Reviewed line)
function snapshot() {
  const out = {};
  document.querySelectorAll("#content details.l1").forEach(d => {
    const k = entryKey(d);
    if (!k) return;
    const sec = sumText(d.closest("details.l0")
      .querySelector(":scope > summary")).replace(/^# /, "");
    const lines = [...d.querySelectorAll(":scope > .line")]
      .map(l => l.textContent);
    // Its reasons: [[their category, [[change number or "", [reasons]]]]]
    let parts = [];
    const rp = [...d.querySelectorAll(":scope > details")].find(x =>
      sumText(x.querySelector(":scope > summary")).trim() === "Reason:");
    if (rp)
      parts = rowsByBranch(reasonRows([...rp.querySelectorAll(
        ".line.rcol")]).filter(r => !r[3]))
        .map(([lbl, rs]) => [lbl, rs.map(r => [r[1], splitWhy(
          r[2]?.textContent || "")])]);
    for (const w of ["Reason", "Blocked", "Ignored", "Tracked", "Why",
                     "Reviewed"]) {
      if (parts.length) break;
      const l = lines.find(l => new RegExp("^\\s*" + w + ":").test(l));
      if (l)
        parts = [[w, [["", splitWhy(l.replace(/^\s*\w+:\s*/, ""))]]]];
    }
    const why = JSON.stringify(parts);
    const title = sumText(d.querySelector(":scope > summary"))
      .replace(/^#+ /, "").replace("\u29c9", "");
    // (in a section several times, as in Ignored: once)
    // (its last activity, as the background updates compare it)
    const last = (lines.find(l => /^\s*Last:/.test(l)) || "")
      .replace(/^\s*Last:\s*/, "").trim();
    // (woken from a snooze: by what)
    const woke = (lines.find(l => /^\s*Woken:/.test(l)) || "")
      .replace(/^\s*Woken:\s*(by\s+)?/, "").trim();
    if (out[k]) {
      if (!out[k].sec.split(", ").includes(sec))
        out[k].sec = out[k].sec.split(", ").concat(sec).sort().join(", ");
      // (in several sections: the latest of its cards)
      if (last > out[k].last) out[k].last = last;
      if (woke) out[k].woke = woke;
    } else out[k] = {sec: sec, why: why, parts: parts, title: title, last,
                     woke};
  });
  return out;
}
// After a refresh: the entries come, gone, moved to another section or with
// another reason, since the page shown before (kept in the browser, by page)
let COMPARE = true;
function showChanges() {
  const q = new URLSearchParams(location.search);
  q.delete("refresh");
  // (during a refresh, the pages of the actions meanwhile: the comparison
  // left for its own)
  if (REFRESHING && !IN_REFRESH) return;
  const store = "snapshot:" + location.pathname + "?" + q.toString();
  const now = snapshot();
  let old = null;
  try { old = JSON.parse(localStorage.getItem(store) || "null"); }
  catch (e) {}
  // (a section renamed: its former name read as the new one)
  if (old) Object.values(old).forEach(v => {
    if (typeof v.sec === "string")
      v.sec = v.sec.replace("Waiting for an answer/review",
                            "Waiting for others");
  });
  // (when the page compared with was shown)
  const oldTs = +localStorage.getItem(store + ":ts") || 0;
  // (one of another form, keyed otherwise: not compared)
  if (localStorage.getItem(store + ":v") !== "2") old = null;
  localStorage.setItem(store, JSON.stringify(now));
  localStorage.setItem(store + ":ts", String(Date.now()));
  localStorage.setItem(store + ":v", "2");
  const box = document.getElementById("changes");
  const compare = COMPARE;
  COMPARE = false;
  // (not for a report: what was done, not what is to do)
  if (!compare || !old || q.has("report")) return;
  const rows = [];
  const keys = new Set(Object.keys(old).concat(Object.keys(now)));
  // (a type of change: 0 new, 1 moved, 2 other reason, 3 gone, 4 new
  // activity)
  // (a section once, in order)
  const secOf = e => [...new Set(e.sec.split(", "))].sort().join(", ");
  [...keys].sort().forEach(k => {
    const a = old[k], b = now[k];
    if (a) a.sec = secOf(a);
    // (the reasons of a snapshot of before they had their parts: not
    // compared)
    // (a newer activity only: said too, as the background updates say it;
    // not against a snapshot of before it had them)
    const act = a && b && a.last !== undefined && b.last
      && a.last !== b.last;
    if (a && b && a.sec === b.sec && (a.why === b.why || !a.parts) && !act)
      return;
    const type = !a ? 0 : !b ? 3 : a.sec !== b.sec ? 1
      : a.why !== b.why && a.parts ? 2 : 4;
    rows.push({k: k, type: type, title: (b || a).title, last: b ? b.last : "",
               from: a ? a.sec : "", to: b ? b.sec : "",
               parts: b ? b.parts || [] : [],
               was: type === 2 || type === 1 ? a.parts : null,
               lastWas: a ? a.last || "" : "",
               woke: b ? b.woke || "" : ""});
  });
  // The types of change: the new ones first, then those moved, those with
  // another reason and those gone, each by the order of its section on the
  // page
  const order = [...document.querySelectorAll("#content details.l0")]
    .map(d => sumText(d.querySelector(":scope > summary"))
      .replace(/^# /, ""));
  const rank = s => {
    const i = order.findIndex(o => s.split(", ").includes(o));
    return i < 0 ? order.length : i;
  };
  const sec = r => r.to || r.from;
  const head = r => r.type === 1 ? r.from + " \u2192 " + r.to
    : (r.type === 3 ? "from " : "in ") + sec(r);
  // (in the order of the background updates: new, moved, other reason,
  // new activity, gone)
  const tord = t => [0, 1, 2, 4, 3][t];
  rows.sort((x, y) => tord(x.type) - tord(y.type)
            || rank(sec(x)) - rank(sec(y))
            || head(x).localeCompare(head(y))
            || x.k.localeCompare(y.k, undefined, {numeric: true}));
  box.replaceChildren();
  if (!rows.length) { box.hidden = true; return; }
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const TYPES = [["new", "cnew"], ["moved", "cmov"],
                 ["other reason", "cchg"], ["gone", "cgone"],
                 ["new activity", "cact"]];
  const hd = el("div", "chd");
  const since = (() => {
    if (!oldTs) return "";
    const d = new Date(oldTs), p2 = n => String(n).padStart(2, "0");
    const hm = p2(d.getHours()) + ":" + p2(d.getMinutes());
    return d.toDateString() === new Date().toDateString() ? " since " + hm
      : " since " + d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-"
        + p2(d.getDate()) + " " + hm;
  })();
  hd.append(el("span", "ctl", "What changed" + since));
  // (the counts, said again once entries are removed)
  const counts = () => {
    hd.querySelectorAll(".chip").forEach(c => c.remove());
    const at = hd.querySelector(".xbtn");
    [0, 1, 2, 4, 3].forEach(i => {
      const [name, cls] = TYPES[i];
      const n = box.querySelectorAll('.crow[data-type="' + i + '"]').length;
      if (n) at.before(el("span", "chip " + cls, n + " " + name));
    });
  };
  const close = button("\u00d7", "Hide these changes",
                       () => { box.hidden = true; });
  close.className = "xbtn";
  hd.append(close);
  box.append(hd);
  // (an entry removed from the list: its group too when the last, the box
  // when nothing is left)
  const drop = row => {
    const g = row.closest(".cgrp");
    row.remove();
    const left = g.querySelectorAll(".crow").length;
    if (!left) g.remove();
    else g.querySelector(".cn").textContent = String(left);
    if (!box.querySelector(".crow")) box.hidden = true;
    else counts();
  };
  // The reasons as chips: their category, change and reasons
  const why = w => el("span", "chip " + (
    /^(to answer|new comment|negative vote|commit not pushed|not pushed)|\s-\d/
      .test(w) ? "cred" : /unresolved/.test(w) ? "cyel" : ""), w);
  const reasons = (parts, into) => parts.forEach(([lbl, grps]) => {
    if (lbl) into.append(el("span", "cbr", lbl));
    grps.forEach(([num, whys]) => {
      if (num) into.append(el("span", "cnum", num));
      whys.forEach(w => into.append(why(w)));
    });
  });
  // Only what changed between the reasons WAS and NOW: by category and
  // change, the reasons gone, an arrow, the new ones
  const diff = (was, now, into) => {
    const by = parts => {
      const m = new Map();
      parts.forEach(([lbl, grps]) => grps.forEach(([num, whys]) =>
        m.set(lbl + "\u0001" + num, whys)));
      return m;
    };
    const a = by(was || []), b = by(now || []);
    const strip = w => w.replace(/\s*\([^)]*\)\s*$/, "");
    [...new Set([...a.keys(), ...b.keys()])].forEach(k => {
      const o = a.get(k) || [], n = b.get(k) || [];
      const gone = o.filter(w => !n.includes(w));
      const added = n.filter(w => !o.includes(w));
      if (!gone.length && !added.length) return;
      const [lbl, num] = k.split("\u0001");
      const g = el("span", "cdiff");
      if (lbl) g.append(el("span", "cbr", lbl));
      if (num) g.append(el("span", "cnum", num));
      // (the old ones without their dates, struck when nothing replaces
      // them)
      gone.forEach(w => g.append(el("span", "chip cold" + (added.length
        ? "" : " cstrike"), strip(w))));
      if (gone.length && added.length) g.append(el("span", "carr", "\u2192"));
      added.forEach(w => g.append(why(w)));
      into.append(g);
    });
  };
  let grp = null, last = null;
  rows.forEach(r => {
    if (head(r) !== last || r.type !== grp?.type) {
      last = head(r);
      grp = el("div", "cgrp");
      grp.type = r.type;
      const gh = el("div", "cgh");
      gh.append(el("span", "chip " + TYPES[r.type][1], TYPES[r.type][0]),
                r.type === 1 ? secMove(r.from, r.to)
                  : el("span", "", head(r)),
                el("span", "cn", String(rows.filter(x => x.type === r.type
                                                    && head(x) === last)
                                          .length)));
      // (the whole group removed from the list)
      const g = grp;
      const all = button("\u00d7 Remove all", "Remove all of them from "
                         + "this list", () => {
        [...g.querySelectorAll(".crow")].forEach(drop);
      });
      all.className = "crmall";
      gh.append(all);
      grp.append(gh);
      box.append(grp);
    }
    const row = el("div", "crow" + (r.type === 3 ? " cgone" : ""));
    row.dataset.type = r.type;
    const t = r.title.replace(/^\s*/, "");
    const key = r.type === 3 ? el("span", "ck", r.k) : el("a", "ck", r.k);
    if (r.type !== 3) {
      key.href = "#"; key.title = "Show it";
      key.onclick = e => {
        e.preventDefault();
        // (a card shown first; else one hidden by a filter of its section,
        // shown all the same)
        const ds = [...document.querySelectorAll("#content details.l1")]
          .filter(d => entryKey(d) === r.k);
        let d = ds.find(d => d.style.display !== "none");
        if (!d && ds.length) {
          d = ds[0];
          d.style.display = "";
          key.title = "Hidden by a filter of its section: shown all the "
            + "same";
        }
        // (at the top of the page, open)
        if (d) { d.open = true; showTicket(d); }
      };
    }
    const ct = el("span", "ct", (r.type === 4 ? r.last + " \u00b7 " : "")
                  + t.slice(entryTicket(r.k).length)
                    .replace(/^\s*-?\s*/, ""));
    if (r.type === 4)
      ct.title = "Last activity: " + (r.lastWas || "none") + " \u2192 "
        + r.last;
    // (gone, but still tracked: said, the page being that gathered)
    const gn = r.type === 3 && goneNote(r.k, CHANGES);
    if (gn) ct.append(el("span", "cgonen", " \u00b7 " + gn));
    const rm = el("button", "crm", "\u00d7");
    rm.title = "Remove it from this list";
    rm.onclick = e => { e.preventDefault(); drop(row); };
    ct.append(rm);
    row.append(key, ct);
    if (r.type === 2) {
      const w = el("div", "cwhy");
      diff(r.was, r.parts, w);
      row.append(w);
    } else if (r.type === 1) {
      // Moved: only why (woken from a snooze: by what; else the reasons
      // changed, when it had some before, not only how it was ignored or
      // tracked; else out of Ignored: its snooze over)
      const w = el("div", "cwhy");
      const real = (r.was || []).some(([lbl]) =>
        !["Ignored", "Tracked", "Why", "Reviewed"].includes(lbl));
      if (r.woke) w.append(el("span", "chip cwoke", "woken by " + r.woke));
      else if (real) diff(r.was, r.parts, w);
      else if (/(^|, )Ignored(,|$)/.test(r.from)
               && !/(^|, )Ignored(,|$)/.test(r.to))
        w.append(el("span", "chip cwoke", "no longer snoozed"));
      if (w.childNodes.length) row.append(w);
    } else if (r.parts.length) {
      const w = el("div", "cwhy");
      reasons(r.parts, w);
      row.append(w);
    }
    grp.append(row);
  });
  counts();
  box.hidden = false;
}
// A panel of filters as chips for the entries ITEMS of a section, as the
// tracked ones': GROUPS [{label, values: entry -> its values, key: value ->
// its key in the state, hide: shown unless turned off (else: none on, all;
// some on, those with one of them), always: values offered even with no
// entry, order: of the values}], all the rows together, a search; ID its
// folding kept. The panels sharing keys follow each other (PANELS)
const PANELS = [];
const PSEARCH = {};
// SEC: the section, given its own filter too (the window of my sections'
// filters, in its "More" row; in my sections, on top of those of Edit)
function chipPanel(items, groups, id,
                   sec = items[0]?.closest("details.l0")) {
  const col = () => STATE.collapsed || {};
  // (in every section: its starred tickets, offered even with none)
  groups = groups.concat([{
    label: "Starred", key: v => "ST\u0001" + id + "\u0001" + v,
    always: ["\u2605 starred"], values: d => {
      const k = d.querySelector(":scope > .note")?.dataset.key;
      return k && starred(k) ? ["\u2605 starred"] : [];
    }}]);
  const more = !!sec && !("pool" in sec.dataset)
    && sfName(sec) !== "Tracked";
  const sf = more ? sectionFilter(sfName(sec)) : null;
  if (sf) markSectionFilter(sf, items);
  const vals = new Map(items.map(d => [d, groups.map(g => g.values(d))]));
  const counts = groups.map((g, i) => {
    const c = {};
    (g.always || []).forEach(v => { c[v] = 0; });
    vals.forEach(vs => vs[i].forEach(v => { c[v] = (c[v] || 0) + 1; }));
    return c;
  });
  // (a row with a single value and none always offered: no choice)
  const rows = groups.map((g, i) => i).filter(i =>
    Object.keys(counts[i]).length > 1 || groups[i].always);
  if (!rows.length && !more) return null;
  // (the values of each row, in their order)
  const keys = groups.map((g, i) => Object.keys(counts[i]).sort(g.order
    || ((a, b) => counts[i][b] - counts[i][a] || a.localeCompare(b))));
  const isOn = (i, v) => groups[i].hide
    ? col()[groups[i].key(v)] !== "hide" : col()[groups[i].key(v)] === "on";
  // (the text searched of each entry, made once asked)
  const texts = new Map();
  const textOf = d => {
    if (!texts.has(d)) texts.set(d, entryVals(d).text);
    return texts.get(d);
  };
  const matches = (d, skip) => {
    const vs = vals.get(d), q = (PSEARCH[id] || "").toLowerCase().trim();
    return rows.every(i => {
      if (i === skip) return true;
      if (groups[i].hide) return !vs[i].length
        || vs[i].some(v => isOn(i, v));
      const on = Object.keys(counts[i]).filter(v => isOn(i, v));
      return !on.length || vs[i].some(v => on.includes(v));
    }) && (!q || textOf(d).includes(q));
  };
  const other = d => (d.dataset.hidden || "").split(" ")
    .some(x => x && x !== "CP");
  const pnl = document.createElement("div");
  pnl.className = "tfp";
  const info = document.createElement("div");
  info.className = "tfinfo";
  const tgs = {};
  const apply = () => {
    let n = 0;
    items.forEach(d => {
      const hidden = (d.dataset.hidden || "").split(" ")
        .filter(x => x && x !== "CP");
      if (!matches(d, -1)) hidden.push("CP");
      d.dataset.hidden = hidden.join(" ");
      d.style.display = hidden.length ? "none" : "";
      if (!hidden.length) n++;
    });
    // (the counts: of those the other rows and the search let through)
    rows.forEach(i => {
      const c = {};
      items.forEach(d => {
        if (!other(d) && matches(d, i))
          vals.get(d)[i].forEach(v => { c[v] = (c[v] || 0) + 1; });
      });
      Object.entries(tgs[i] || {}).forEach(([v, t]) => {
        t.classList.toggle("on", isOn(i, v));
        t.querySelector(".n").textContent = c[v] || 0;
        t.classList.toggle("zero", !c[v]);
      });
    });
    // (what is shown, said)
    const parts = [];
    rows.forEach(i => {
      const ks = keys[i], on = ks.filter(v => isOn(i, v));
      if (!groups[i].hide && on.length) parts.push(on.join(" or "));
      if (groups[i].hide && on.length < ks.length)
        parts.push(groups[i].label + ": " + (on.join(", ") || "none"));
    });
    const q = (PSEARCH[id] || "").trim();
    if (q) parts.push("matching \u201c" + q + "\u201d");
    if (sf) parts.push(...describeFilters(sf));
    info.textContent = "Showing " + n + " of " + items.length
      + (parts.length ? " \u00b7 " + parts.join(" \u00b7 ") : "");
  };
  const all = () => PANELS.forEach(p => {
    if (p.isConnected) p.apply(); });
  rows.forEach(i => {
    const g = groups[i];
    const row = document.createElement("div");
    row.className = "tfr";
    const l = document.createElement("span");
    l.className = "tfl"; l.textContent = g.label;
    row.append(l);
    keys[i].forEach(v => {
      const t = document.createElement("button");
      t.className = "tftg";
      t.append(v + " ");
      const c = document.createElement("span");
      c.className = "n";
      t.append(c);
      t.title = g.hide ? "Show or hide those with it"
        : "Show only those with it (or another one on in this row)";
      t.onclick = e => {
        e.preventDefault();
        const on = !isOn(i, v);
        saveCollapsed(g.key(v), g.hide ? (on ? null : "hide")
                      : (on ? "on" : null));
        all();
      };
      (tgs[i] = tgs[i] || {})[v] = t;
      row.append(t);
    });
    pnl.append(row);
  });
  // (more filters: those of my sections, in their window)
  if (more) {
    const mrow = document.createElement("div");
    mrow.className = "tfr";
    const ml = document.createElement("span");
    ml.className = "tfl"; ml.textContent = "More";
    const open = e => { e.preventDefault(); sectionDialog(null, sec); };
    const mb = button(sf ? "\u29e9 " + describeFilters(sf).join(" \u00b7 ")
                      : "\u29e9 Add filters\u2026", sf
                      ? "Change these filters"
                      : "By state, people, branch, created, me\u2026, each "
                      + "kept or left out, with a preview", open);
    mb.className = "tftg" + (sf ? " on" : "");
    mrow.append(ml, mb);
    if (sf) {
      const x = button("\u2715", "Clear these filters", e => {
        e.preventDefault();
        saveCollapsed(sfKey(sfName(sec)), null);
        flushCollapsed().then(() => reload());
      });
      x.className = "tftg";
      mrow.append(x);
    }
    pnl.append(mrow);
  }
  // (the search, and Reset)
  const trow = document.createElement("div");
  trow.className = "tfr tftext";
  const tl = document.createElement("span");
  tl.className = "tfl"; tl.textContent = "Text";
  const q = document.createElement("input");
  q.type = "search"; q.className = "tfq";
  q.placeholder = "\ud83d\udd0d key, title, person\u2026";
  q.value = PSEARCH[id] || "";
  q.oninput = () => { PSEARCH[id] = q.value; apply(); };
  const r = button("Reset", "Clear all the filters (the search too)", e => {
    e.preventDefault();
    rows.forEach(i => Object.keys(counts[i]).forEach(v =>
      saveCollapsed(groups[i].key(v), null)));
    PSEARCH[id] = ""; q.value = "";
    // (the more filters too: the page made again without them)
    if (sf) {
      saveCollapsed(sfKey(sfName(sec)), null);
      flushCollapsed().then(() => reload());
      return;
    }
    all();
  });
  r.className = "tfreset";
  trow.append(tl, q, r);
  pnl.append(trow);
  // (a header folding it, with what is shown; kept folded)
  const head = document.createElement("div");
  head.className = "tfh";
  const arrow = document.createElement("span");
  arrow.className = "tfarrow";
  const ht = document.createElement("span");
  ht.className = "tfhl"; ht.textContent = "Filters";
  head.append(arrow, ht, info);
  const fk = "FP\u0001" + id;
  const fold = closed => {
    pnl.classList.toggle("tfclosed", closed);
    arrow.textContent = closed ? "\u25b8" : "\u25be";
    head.title = closed ? "Show the filters" : "Hide the filters";
  };
  fold(col()[fk] === "closed");
  head.onclick = e => {
    e.preventDefault();
    const closed = !pnl.classList.contains("tfclosed");
    saveCollapsed(fk, closed ? "closed" : null);
    fold(closed);
  };
  pnl.prepend(head);
  pnl.apply = apply;
  // (those of the page drawn before, gone)
  PANELS.splice(0, PANELS.length, ...PANELS.filter(p => p.isConnected));
  PANELS.push(pnl);
  apply();
  return pnl;
}
// My sections (CSECTIONS in the state): [{name, comps: [{n, g, j}] (a
// component, its changes on Gerrit, its tickets in JIRA by their title),
// mine: [why] (commented, reviewed, cc, watched, mentioned...), hand:
// [ticket or change], f: {row: [values]} (none: all), fn: {row: true}
// (its values left out, not kept), q: search}], made
// of the tracked entries (POOL, out of the page once dressed)
// My pages (CPAGES in the state: their names), and the one shown (?page=;
// "": the todo list). A page of mine holds my sections made on it only
function myPages() {
  try { return JSON.parse((STATE.collapsed || {}).CPAGES || "[]"); }
  catch (e) { return []; }
}
const curPage = () => new URLSearchParams(location.search).get("page")
  || "";
// The default sections of my pages ({page: [names]}: those it shows too),
// and the names of the default sections (as made, before a page of mine
// keeps its own)
function pageDefaults(page = curPage()) {
  try {
    return JSON.parse((STATE.collapsed || {}).CPAGEDEF || "{}")[page]
      || [];
  } catch (e) { return []; }
}
function setPageDefaults(page, names) {
  let all = {};
  try { all = JSON.parse((STATE.collapsed || {}).CPAGEDEF || "{}"); }
  catch (e) {}
  if (names && names.length) all[page] = names; else delete all[page];
  saveCollapsed("CPAGEDEF", Object.keys(all).length ? JSON.stringify(all)
                : null);
}
let DEFSECS = [];
const onPage = s => (s.page || "") === curPage();
function mySections() {
  let l;
  try { l = JSON.parse((STATE.collapsed || {}).CSECTIONS || "[]"); }
  catch (e) { return []; }
  // (the filters "JIRA created" and "Gerrit created" of before: one)
  l.forEach(s => {
    const f = s.f || {}, old = (f["JIRA created"] || [])
      .concat(f["Gerrit created"] || []);
    if (!old.length) return;
    f.Created = [...new Set((f.Created || []).concat(old))];
    delete f["JIRA created"]; delete f["Gerrit created"];
  });
  return l;
}
let POOL = null, POOLV = new Map();
// The reasons of mine an entry can be tracked for
const REASONS = ["reviewed", "commented", "cc", "watched", "mentioned"];
// (a ticket or a change by hand: its number, or its key in capitals)
const handKey = v => {
  const m = v.match(/\/\+\/(\d+)/);
  return m ? m[1] : /^\d+$/.test(v.trim()) ? v.trim() : v.trim()
    .toUpperCase();
};
// The reasons an entry is tracked for and its key (ticket or change), on
// its "Tracked:" line ("by hand" for "added")
function entrySources(d) {
  const l = [...d.querySelectorAll(":scope > .line")]
    .find(l => /^\s*Tracked:/.test(l.textContent));
  const m = l && l.textContent.match(/Tracked:\s+(.*?)\s*\[([^\]]+)\]/);
  const ticket = d.querySelector(":scope > .note")?.dataset.key || "";
  // (not tracked, in a section of the page: its change, if a change's)
  if (!m) return {src: [], key: changeOf(d), ticket};
  return {src: m[1].split(/,\s*/).map(w => w === "added" ? "by hand" : w),
          key: m[2], ticket};
}
// When the ticket of an entry (its sources I) was created in JIRA, and
// its change on Gerrit (0: not known, or none)
const createdJira = i => (TICKETS[i.ticket] || [])[2] || 0;
const createdGerrit = i => /^\d+$/.test(i.key)
  ? (TICKETS["change:" + i.key] || [])[2] || 0 : 0;
// The epoch of the start of the day D ("YYYY-MM-DD", local), and the days
// from it to now (what is gathered for an interval starting then)
const dayStart = d => new Date(d + "T00:00:00").getTime() / 1000;
const daysSince = d => d ? Math.max(1, Math.min(730, Math.floor(
  (Date.now() / 1000 - dayStart(d)) / 86400) + 2)) : 0;
// Whether an entry (its sources I) is of the section S by its sources:
// it has any of them (none chosen: none), as the sources add up and the
// filters narrow; the tickets and changes by hand (with the subtasks of a
// ticket, the tickets of an epic); created in the last days (JDAYS in
// JIRA, GDAYS on Gerrit)
function bySources(i, s) {
  const has = [];
  (s.mine || []).forEach(w => has.push(i.src.includes(w)));
  (s.comps || []).forEach(c => {
    if (c.g) has.push(i.src.includes("component " + c.n));
    if (c.j) has.push(i.src.includes("title has \"" + c.n + "\""));
  });
  if ((s.hand || []).length)
    has.push(s.hand.some(k => (i.src.includes("by hand") && i.key === k)
                         || i.src.includes("in " + k)));
  // (created in the last days: the ticket in JIRA, the change on Gerrit)
  const since = days => Date.now() / 1000 - days * 86400;
  if (s.jdays) has.push(createdJira(i) >= since(s.jdays));
  if (s.gdays) has.push(createdGerrit(i) >= since(s.gdays));
  // (created in an interval: from its first day to its last, included)
  const inside = (t, a, b) => !!t && (!a || t >= dayStart(a))
    && (!b || t < dayStart(b) + 86400);
  if (s.jfrom || s.jto) has.push(inside(createdJira(i), s.jfrom, s.jto));
  if (s.gfrom || s.gto) has.push(inside(createdGerrit(i), s.gfrom, s.gto));
  return has.some(x => x);
}
// The periods an entry was created in (the ticket in JIRA, its change on
// Gerrit): those of DAYS it is within
const PERIODS = ["7 days", "14 days", "30 days", "90 days"];
const within = t => !t ? [] : PERIODS.filter(p =>
  t >= Date.now() / 1000 - parseInt(p) * 86400);
// The rows of filters, each with the values of an entry (dressed)
const PRIO_HI = /^(Blocker|Critical|Highest)$/i;
const FGROUPS = [
  ["State", d => {
    const c = d.dataset.card ? cardChips(d)[0] : "";
    return c ? [c] : [];
  }],
  ["Ticket", d => {
    const m = TICKETS[d.querySelector(":scope > .note")?.dataset.key || ""]
      || [], v = [];
    if (!m.length) return v;
    if (String(m[1]) === "1") v.push("sev 1");
    if (String(m[1]) === "2") v.push("sev 2");
    if (PRIO_HI.test(m[0] || "")) v.push("Blocker/Critical");
    if (m.length > 4) {
      if (!m[4]) v.push("unassigned");
      else if ((STATE.me || []).includes(m[4])) v.push("assigned to me");
      if (!m[6]) v.push("not resolved");
    }
    return v;
  }],
  // (a ticket's people in JIRA; a change's on Gerrit)
  ["Assignee", d => {
    const m = !changeOf(d) && TICKETS[d.querySelector(":scope > .note")
      ?.dataset.key || ""] || [];
    return m.length > 4 && m[4] ? [m[4]] : [];
  }],
  ["Reporter", d => {
    const m = !changeOf(d) && TICKETS[d.querySelector(":scope > .note")
      ?.dataset.key || ""] || [];
    return m.length > 7 && m[7] ? [m[7]] : [];
  }],
  ["Author", d => {
    const c = CHANGES[changeOf(d)] || [];
    return c[5] ? [c[5]] : [];
  }],
  ["Uploader", d => (CHANGES[changeOf(d)] || [])[6] || []],
  ["Branch", d => {
    const v = new Set();
    d.querySelectorAll(".chip.cchg").forEach(c =>
      v.add(c.textContent.trim().split(" ")[0]));
    // (the panels of its changes only: they have a change number)
    d.querySelectorAll("details.chg > summary").forEach(s => {
      if (!s.querySelector(".chgnum")) return;
      const b = (s.textContent.match(/^\s*([\w.-]+):/) || [])[1];
      if (b) v.add(b);
    });
    return [...v];
  }],
  // (its ticket in the todo list: its sections, the kinds of its reasons)
  ["Todo state", d => (TICKETS[d.querySelector(":scope > .note")
    ?.dataset.key || ""] || [])[8] || []],
  ["Todo reason", d => (TICKETS[d.querySelector(":scope > .note")
    ?.dataset.key || ""] || [])[9] || []],
  // (a change: on Gerrit; a ticket: in JIRA)
  ["Created", d => {
    const i = entrySources(d);
    return within(changeOf(d) ? createdGerrit(i) : createdJira(i));
  }],
  ["Me", d => {
    const v = [], cs = cardChips(d);
    if (cs.includes("not reviewed by me")) v.push("not reviewed by me");
    if (cs.some(c => /^my review .*\(now ps\d+(?!, same code)/.test(c)))
      v.push("my review outdated");
    if (d.querySelector(".newl, [data-isnew]")) v.push("new since seen");
    // (mine: a change I am the author of, a ticket assigned to me)
    const c = changeOf(d), me = STATE.me || [];
    const t = TICKETS[d.querySelector(":scope > .note")?.dataset.key || ""]
      || [];
    if (me.includes(c ? (CHANGES[c] || [])[5] : t[4])) v.push("mine");
    // (what I did on it, or where I am on it: as the sources of mine)
    const src = entrySources(d).src;
    REASONS.forEach(w => { if (src.includes(w)) v.push(w); });
    return v;
  }]];
// The change of an entry: its number, by its chip ("" for a ticket)
const changeOf = d => d.dataset.card
  ? ((d.querySelector(":scope > summary .chip.cchg")?.textContent || "")
     .match(/(\d+)\s*$/) || [])[1] || "" : "";
// (the ticket's ones always offered, even with none)
const FALWAYS = {Ticket: ["sev 1", "sev 2", "Blocker/Critical",
                          "unassigned", "assigned to me", "not resolved"],
                 Created: PERIODS};
const cardChips = d => [...d.querySelectorAll(":scope > summary .chips "
                                              + ".chip")]
  .map(c => c.textContent.trim());
// What the filters need of an entry
// (its text searched: its keys, its title, and its people)
const PEOPLE = ["Assignee", "Reporter", "Author", "Uploader"];
function entryVals(d) {
  const i = entrySources(d);
  const vals = FGROUPS.map(([, f]) => f(d));
  const people = FGROUPS.flatMap(([g], n) =>
    PEOPLE.includes(g) ? vals[n] : []);
  return {...i, vals,
          text: [i.key, d.querySelector(":scope > .note")?.dataset.key || "",
                 sumText(d.querySelector(":scope > summary")), ...people]
            .join(" ").toLowerCase()};
}
// Whether an entry (its values V) passes the filters F and the search Q,
// but the row SKIP
// (a row of FN, as "Author" true: the entries with its values left out)
function byFilters(v, f, q, skip = -1, fn = {}) {
  return FGROUPS.every(([g], i) => i === skip || !(f[g] || []).length
                       || v.vals[i].some(x => f[g].includes(x)) !== !!fn[g])
    && (!q || v.text.includes(q.toLowerCase().trim()));
}
// What a section holds, said
function describeSection(s) {
  const p = [];
  (s.comps || []).forEach(c => p.push(c.n + (c.g && c.j ? ""
    : c.g ? " (Gerrit)" : " (JIRA)")));
  if ((s.mine || []).length) p.push(s.mine.join(", "));
  if ((s.hand || []).length) p.push(s.hand.join(", "));
  if (s.jdays) p.push("JIRA created in " + s.jdays + " days");
  if (s.gdays) p.push("Gerrit created in " + s.gdays + " days");
  const span = (a, b) => a && b ? a + " to " + b : a ? "since " + a
    : "until " + b;
  if (s.jfrom || s.jto) p.push("JIRA created " + span(s.jfrom, s.jto));
  if (s.gfrom || s.gto) p.push("Gerrit created " + span(s.gfrom, s.gto));
  if (!p.length) p.push("no source");
  return p.concat(describeFilters(s)).join(" \u00b7 ");
}
// What the filters of S (f, fn, q: of a section of mine, or set on a
// section) keep, said: [what each row keeps]
function describeFilters(s) {
  const p = [];
  FGROUPS.forEach(([g]) => {
    if ((s.f?.[g] || []).length)
      p.push(s.fn?.[g] ? g.toLowerCase() + " not " + s.f[g].join(" nor ")
             : (/^Created$/i.test(g) ? "created in " : "")
             + s.f[g].join(" or "));
  });
  if (s.q) p.push("matching \u201c" + s.q + "\u201d");
  return p;
}
// A filter set on a section of the page (SF\u0001<its name> in the state:
// {f, fn, q}, as the filters of my sections, made in their window): its
// entries not passing it hidden
const sfKey = name => "SF\u0001" + name;
// (the cards of a section, those in its groups too, as in Ignored; in a
// section of mine, those its own filters keep)
const secCards = sec => [...sec.querySelectorAll("details.l1")]
  .filter(d => !d.parentElement.closest("details.l1")
          && !(d.dataset.hidden || "").split(" ").includes("CS"));
const sfName = sec => sec.dataset.mine
  || sumText(sec.querySelector(":scope > summary")).replace(/^# /, "")
    .replace(/ \(.*/, "");
function sectionFilter(name) {
  try { return JSON.parse((STATE.collapsed || {})[sfKey(name)] || "null"); }
  catch (e) { return null; }
}
// (its entries ITEMS marked: hidden by it, as by another panel)
function markSectionFilter(s, items) {
  items.forEach(d => {
    const hidden = (d.dataset.hidden || "").split(" ")
      .filter(x => x && x !== "SF");
    if (s && !byFilters(entryVals(d), s.f || {}, s.q || "", -1,
                        s.fn || {}))
      hidden.push("SF");
    d.dataset.hidden = hidden.join(" ");
    d.style.display = hidden.length ? "none" : "";
  });
}
// My sections, made before the page is dressed: a copy each of the
// tracked section (in its place), with the entries of its sources
function customSections() {
  if (SINGLE || /[?&](report|ticket|section)=/.test(location.search))
    return;
  // (the saved sets and filters of the tracked section, gone with it)
  const col = STATE.collapsed || {};
  Object.keys(col).filter(k => /^(TF|W\u0001|FP\u0001Tracked)/.test(k))
    .forEach(k => saveCollapsed(k, null));
  const pool = [...document.querySelectorAll("#content > details.l0")]
    .find(d => sumText(d.querySelector(":scope > summary")) === "# Tracked");
  if (!pool) return;
  pool.dataset.pool = "1";
  // (a page of mine: the main sections out of it, but those it shows)
  DEFSECS = [...document.querySelectorAll("#content > details.l0")]
    .filter(d => d !== pool).map(sfName);
  if (curPage())
    document.querySelectorAll("#content > details.l0").forEach(d => {
      if (d !== pool && !pageDefaults().includes(sfName(d))) d.remove();
    });
  let at = pool;
  // (a page of mine with no section yet: said)
  if (curPage() && !mySections().some(onPage) && !pageDefaults().length) {
    const p = document.createElement("p");
    p.className = "pempty";
    p.textContent = "This page has no section yet: add one with \u201c+ "
      + "New section\u2026\u201d or a default one, in the sections menu.";
    pool.before(p);
  }
  // (a default section on a page of mine: a button taking it out)
  if (curPage())
    document.querySelectorAll("#content > details.l0").forEach(d => {
      if (d === pool || d.dataset.mine) return;
      const name = sfName(d);
      if (!pageDefaults().includes(name)) return;
      const b = button("\u2715 Remove from page", "Show " + name
        + " no longer on this page (it stays on the todo list)", e => {
          e.preventDefault(); e.stopPropagation();
          setPageDefaults(curPage(), pageDefaults()
            .filter(x => x !== name));
          flushCollapsed().then(() => reload());
        });
      b.classList.add("sbtn");
      d.querySelector(":scope > summary").append(b);
    });
  mySections().filter(onPage).forEach(s => {
    const c = pool.cloneNode(true);
    c.dataset.mine = s.name;
    c.removeAttribute("data-pool");
    // (switched off: no entries, its data not gathered)
    if (s.off) c.dataset.off = "1";
    c.querySelectorAll(":scope > details.l1").forEach(d => {
      if (s.off || !bySources(entrySources(d), s)) d.remove();
    });
    const w = document.createTreeWalker(c.querySelector(":scope > summary"),
                                        NodeFilter.SHOW_TEXT);
    let t;
    while ((t = w.nextNode()) && !/Tracked/.test(t.textContent)) ;
    if (!t) return;
    t.textContent = t.textContent.replace("Tracked", s.name)
      .replace(/\(\d+\)/, "(" + c.querySelectorAll(":scope > details.l1")
               .length + ")");
    at.after(c);
    at = c;
  });
}
// Once dressed: the entries of my sections not passing their filters
// hidden, their title with what they hold and a button to edit them; the
// tracked section kept out of the page (for the window making them)
function applySections(pool) {
  POOL = pool;
  POOLV = new Map([...pool.querySelectorAll(":scope > details.l1")]
    .map(d => [d, entryVals(d)]));
  const defs = mySections();
  document.querySelectorAll("#content > details.l0[data-mine]").forEach(
    sec => {
      const s = defs.find(x => x.name === sec.dataset.mine);
      if (!s) return;
      let n = 0;
      sec.querySelectorAll(":scope > details.l1").forEach(d => {
        const hidden = (d.dataset.hidden || "").split(" ")
          .filter(x => x && x !== "CS");
        if (!byFilters(entryVals(d), s.f || {}, s.q || "", -1,
                       s.fn || {}))
          hidden.push("CS");
        d.dataset.hidden = hidden.join(" ");
        d.style.display = hidden.length ? "none" : "";
        if (!hidden.length) n++;
      });
      const sum = sec.querySelector(":scope > summary");
      const c = sum.querySelector(".cnt");
      if (c) { c.dataset.n = n; c.textContent = " (" + n + ")"; }
      if (c && s.off) c.remove();
      // (its switch: off, its data no longer gathered)
      const sw = el0("button", "csswitch" + (s.off ? "" : " on"));
      sw.append(el0("span", "knob"));
      sw.title = s.off ? "Switch this section on (its data gathered again)"
        : "Switch this section off (its data no longer gathered: the page "
          + "is made faster)";
      sw.onclick = e => {
        e.preventDefault(); e.stopPropagation();
        switchSection(s.name, !s.off);
      };
      sum.append(sw);
      const b = button("\u270e Edit", "Change what this section holds",
        e => {
          e.preventDefault(); e.stopPropagation(); sectionDialog(s.name);
        });
      b.classList.add("sbtn");
      sum.append(b);
      const desc = document.createElement("div");
      desc.className = "csdesc";
      desc.textContent = (s.off ? "off \u00b7 " : "") + describeSection(s);
      sum.after(desc);
    });
  pool.remove();
  jumpMenu();
}
// An element of a TAG and class CLS
const el0 = (tag, cls) => {
  const e = document.createElement(tag);
  e.className = cls;
  return e;
};
// A section of mine switched off (OFF) or on: on, its sources gathered at
// once
function switchSection(name, off) {
  const defs = mySections();
  const s = defs.find(d => d.name === name);
  if (!s) return;
  if (off) s.off = true;
  else delete s.off;
  saveCollapsed("CSECTIONS", JSON.stringify(defs));
  busy(true);
  flushCollapsed().then(() => off ? null : post("/add-sources", {
    key: "", hand: s.hand || [],
    comps: (s.comps || []).filter(c => c.g).map(c => c.n),
    words: (s.comps || []).filter(c => c.j).map(c => c.n),
    jdays: Math.max(s.jdays || 0, daysSince(s.jfrom)),
    gdays: Math.max(s.gdays || 0, daysSince(s.gfrom))}))
    .then(() => reload()).finally(() => busy(false));
}
// The window making a section of mine (NAME: changing that one), as
// chosen: where its entries come from, the filters, a preview of them;
// SEC (a section of the page): its filters only, on its entries
function sectionDialog(name, sec = null) {
  const defs = mySections();
  const old = name ? defs.find(s => s.name === name) : null;
  const cur = sec ? sectionFilter(sfName(sec)) || {} : null;
  const s = sec ? {name: "", comps: [], mine: [], hand: [], f: cur.f || {},
                   fn: cur.fn || {}, q: cur.q || ""}
    : old ? JSON.parse(JSON.stringify(old))
    : {name: "", comps: [], mine: [], hand: [], f: {}, q: "",
       page: curPage() || undefined};
  // (a section's entries, as they are on the page)
  const own = sec ? secCards(sec).map(d => [d, entryVals(d)]) : null;
  s.f = s.f || {};
  s.fn = s.fn || {};
  // (the tracked entries, made again once new sources gathered)
  let pool = [...POOLV.entries()];
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const dlg = el("dialog", "csdlg");
  const x = button("\u00d7", "Close", () => dlg.close());
  x.className = "jx";
  const nrow = el("div", "tfr csname");
  const nin = el("input");
  nin.value = s.name;
  nrow.append(el("span", "tfl", "Name"), nin);
  const left = el("div"), right = el("div", "csprev");
  const grid = el("div", "csgrid");
  grid.append(left, right);
  // (a row of toggles: LABEL, its values with their counts, ON, TOGGLE)
  // (a row of toggles: its values VALS [value, count] in their order, ON
  // and FLIP; a long one: the first ones and those on, the others in a
  // list opened below, with a search, kept open across the redraws)
  const LONG = 10;
  let popRow = "", popQ = "";
  const toggle = (v, n, on, flip, cls = "tftg") => {
    // (greyed when it would bring none; no count: not known yet)
    const t = el("button", cls + (on(v) ? " on" : "")
                 + (n === 0 ? " zero" : ""));
    t.append(v + " ");
    t.append(el("span", "n", n));
    t.onclick = e => { e.preventDefault(); flip(v); draw(); };
    return t;
  };
  const toggles = (row, vals, on, flip) => {
    const label = row.firstChild?.textContent || "";
    const shown = vals.length <= LONG ? vals
      : vals.filter(([v], i) => i < LONG - 2 || on(v));
    shown.forEach(([v, n]) => row.append(toggle(v, n, on, flip)));
    const rest = vals.filter(x => !shown.includes(x));
    if (!rest.length) return;
    // (the others: a field; typed in, those matching, else all, in a list
    // under it; Enter: the first one on)
    const more = el("input", "tfq tfmore");
    more.type = "search";
    more.placeholder = "+ " + rest.length + " more\u2026";
    more.title = "Type to find the others, or click to list them";
    row.append(more);
    const pop = el("div", "cspop");
    const list = el("div", "cspoplist");
    const matching = () => {
      const t = more.value.toLowerCase().trim();
      return rest.filter(([v]) => v.toLowerCase().includes(t));
    };
    const pick = v => { popRow = label; popQ = more.value; flip(v); };
    const fill = () => {
      const m = matching();
      list.replaceChildren(...(m.length ? m.map(([v, n]) => {
        const b = toggle(v, n, on, () => pick(v), "tftg cspopitem");
        // (picked before the field loses its focus)
        b.onmousedown = e => e.preventDefault();
        return b;
      }) : [el("div", "shint", "None")]));
    };
    pop.append(list);
    const open = () => {
      if (!pop.isConnected) row.append(pop);
      fill();
    };
    const close = () => { pop.remove(); popRow = ""; popQ = ""; };
    more.onfocus = () => { popRow = label; open(); };
    more.onclick = () => { popRow = label; open(); };
    more.oninput = () => { popQ = more.value; open(); };
    // (closed once its field is left: another list opened, a click
    // elsewhere; not when a pick draws the row again, its field then gone)
    more.onblur = () => setTimeout(() => {
      if (!more.isConnected || document.activeElement === more) return;
      more.value = "";
      pop.remove();
      if (popRow === label) { popRow = ""; popQ = ""; }
    });
    more.onkeydown = e => {
      if (e.key === "Enter") {
        e.preventDefault();
        const m = matching();
        if (m.length) { pick(m[0][0]); draw(); }
      } else if (e.key === "Escape") {
        // (the list closed, not the window)
        e.preventDefault(); e.stopPropagation();
        more.value = ""; close(); more.blur();
      }
    };
    // (open before a redraw: open again, as typed, the field focused)
    if (popRow === label) {
      more.value = popQ;
      open();
      setTimeout(() => {
        more.focus();
        more.setSelectionRange(more.value.length, more.value.length);
      });
    }
  };
  // (a chip with a cross)
  const chip = (text, tags, drop) => {
    const c = el("span", "cscomp", text + " ");
    tags.forEach(([t, cls]) => c.append(el("span", "cstag " + cls, t)));
    const d = el("span", "csx", "\u2715");
    d.title = "Remove it";
    d.onclick = () => { drop(); draw(); };
    c.append(d);
    return c;
  };
  // (the components to offer, and what is gathered already: its entries
  // there, no refresh needed for them)
  let comps = [];
  const haveOf = () => new Set(pool.flatMap(([, v]) => v.src.map(w => {
    const m = w.match(/^component (.+)$|^title has "(.+)"$/);
    return m ? (m[1] ? "component:" + m[1] : "jiraword:" + m[2])
      : w === "by hand" ? v.key : "";
  }).filter(k => k)));
  let have = haveOf();
  // (the created ones gathered: for the most days of my sections)
  defs.forEach(d => ["jdays", "gdays"].forEach(f => {
    for (const n of [7, 14, 30, 90]) if (n <= (d[f] || 0))
      have.add(f + ":" + n);
  }));
  const haveDays = new Set([...have].filter(k => /^[jg]days:/.test(k)));
  // (the sources not gathered yet, asked to the server at once: those
  // asked, and those being asked)
  const asked = new Set(), asking = new Set();
  const known = k => have.has(k) || (asked.has(k) && !asking.has(k));
  const fetchNew = () => {
    const ks = [...keysOf([s])].filter(k => !have.has(k) && !asked.has(k));
    if (!ks.length) return;
    ks.forEach(k => { asked.add(k); asking.add(k); });
    const of = p => ks.filter(k => k.startsWith(p))
      .map(k => k.slice(p.length));
    const most = f => Math.max(0, ...of(f + ":").map(Number));
    post("/add-sources", {key: "",
                          hand: ks.filter(k => !k.includes(":")),
                          comps: of("component:"), words: of("jiraword:"),
                          jdays: most("jdays"), gdays: most("gdays")})
      .then(() => reload())
      .finally(() => {
        ks.forEach(k => asking.delete(k));
        pool = [...POOLV.entries()];
        have = new Set([...haveOf(), ...haveDays]);
        if (dlg.open) draw();
      });
  };
  fetch("/components").then(r => r.json()).then(r => {
    comps = r.components || [];
    draw();
  }).catch(() => {});
  // (the entries the section would hold with a source on too: MOD
  // turning it on in a copy)
  const withOn = mod => {
    const t = JSON.parse(JSON.stringify(s));
    mod(t);
    return pool.filter(([, v]) => bySources(v, t)).length;
  };
  const keysOf = l => new Set(l.flatMap(d => (d.comps || []).flatMap(c =>
    [c.g && "component:" + c.n, c.j && "jiraword:" + c.n])
    .concat(d.hand || [], d.jdays ? ["jdays:" + d.jdays] : [],
            d.gdays ? ["gdays:" + d.gdays] : [],
            d.jfrom ? ["jdays:" + daysSince(d.jfrom)] : [],
            d.gfrom ? ["gdays:" + daysSince(d.gfrom)] : []).filter(k => k)));
  // (the inputs, kept across the redraws)
  const cin = el("input", "tfq csin");
  cin.placeholder = "+ components\u2026";
  cin.setAttribute("list", "cscomps");
  const cg = el("input"), cj = el("input");
  cg.type = cj.type = "checkbox"; cg.checked = true;
  // (several at once: separated by commas or spaces)
  const addComp = () => {
    const ns = cin.value.split(/[\s,]+/).filter(n =>
      /^[A-Za-z0-9_.+/-]+$/.test(n));
    if (!ns.length || (!cg.checked && !cj.checked)) return;
    ns.forEach(n => {
      const c = s.comps.find(c => c.n === n);
      if (c) { c.g = c.g || cg.checked; c.j = c.j || cj.checked; }
      else s.comps.push({n, g: cg.checked, j: cj.checked});
    });
    cin.value = "";
    draw();
    cin.focus();
  };
  cin.onkeydown = e => {
    if (e.key === "Enter") { e.preventDefault(); addComp(); }
  };
  const cadd = button("Add", "Add the components typed (several: "
                      + "separated by commas or spaces)", addComp);
  const hin = el("input", "tfq csin");
  hin.placeholder = "+ ticket or change (number or URL)";
  const addHand = () => {
    const k = handKey(hin.value);
    if (!k) return hin.focus();
    if (!s.hand.includes(k)) s.hand.push(k);
    hin.value = "";
    draw();
    hin.focus();
  };
  hin.onkeydown = e => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    addHand();
  };
  const hadd = button("Add", "Add the ticket or change typed", addHand);
  const qin = el("input", "tfq");
  qin.type = "search";
  qin.placeholder = "\ud83d\udd0d key, title, person\u2026";
  qin.value = s.q || "";
  qin.oninput = () => { s.q = qin.value; draw(false); };
  const list = el("datalist");
  list.id = "cscomps";
  const box = (title, hint) => {
    const b = el("div", "csbox");
    const h = el("div", "csh", title);
    if (hint) h.append(el("span", "shint", " " + hint));
    b.append(h);
    return b;
  };
  // (the filters' box, its search kept as typed)
  const b2 = box("Filters", "what all of them keep");
  const tr = el("div", "tfr");
  tr.append(el("span", "tfl", "Text"), qin);
  b2.append(tr);
  // (everything drawn again, the inputs kept; ALL: the sources too, else
  // the filters and the preview only)
  const draw = (all = true) => {
    // (what was just added and not gathered yet, asked for)
    fetchNew();
    // (no source: nothing; a section's: its entries)
    const src = own || pool.filter(([, v]) => bySources(v, s));
    if (all && own) {
      left.replaceChildren(b2);
      all = false;
    }
    if (all) {
      left.replaceChildren();
      list.replaceChildren(...comps.map(([n, c]) => {
        const o = el("option");
        o.value = n; o.label = c ? n + " (" + c + " open changes)" : n;
        return o;
      }));
      const b1 = box("Sources", "what any of them brings");
      let row = el("div", "tfr");
      row.append(el("span", "tfl", "Components"));
      // (the components of this section, on Gerrit and in JIRA, each
      // with its entries, or new: gathered once saved)
      s.comps.forEach(c => {
        const box = el("span", "cscomp", c.n + " ");
        [["g", "Gerrit"], ["j", "JIRA"]].forEach(([w, t]) => {
          const key = (w === "g" ? "component:" : "jiraword:") + c.n;
          const n = withOn(t => {
            t.comps.find(y => y.n === c.n)[w] = true;
          });
          const b = el("button", "tftg" + (c[w] ? " on" : ""));
          b.append(t + " ", el("span", "n", known(key) ? n
                                    : c[w] ? "\u2026" : ""));
          b.title = w === "g" ? "Its open changes (LU-nnnnn " + c.n
            + ": \u2026)" : "Its unresolved tickets with \u201c" + c.n
            + "\u201d in their title, updated in the last 30 days";
          b.onclick = e => {
            e.preventDefault();
            c[w] = !c[w];
            if (!c.g && !c.j) s.comps = s.comps.filter(y => y !== c);
            draw();
          };
          box.append(b);
        });
        const d = el("span", "csx", "\u2715");
        d.title = "Remove it";
        d.onclick = () => {
          s.comps = s.comps.filter(y => y !== c); draw();
        };
        box.append(d);
        row.append(box);
      });
      const lg = el("label", "csck"), lj = el("label", "csck");
      lg.append(cg, " Gerrit");
      lj.append(cj, " JIRA");
      lg.title = "Its open changes, whose subject is "
        + "\u201cLU-nnnnn <component>: \u2026\u201d";
      lj.title = "Its unresolved tickets with the word in their title, "
        + "updated in the last 30 days";
      // (adding one: kept together)
      const add = el("span", "csadd");
      add.append(cin, lg, lj, cadd);
      row.append(add);
      b1.append(row);
      // (the reasons of mine, all offered, each with the entries the
      // section would hold with it on)
      row = el("div", "tfr");
      row.append(el("span", "tfl", "Mine"));
      toggles(row, REASONS.map(w => [w, withOn(t => {
        if (!t.mine.includes(w)) t.mine.push(w);
      })]),
              v => s.mine.includes(v), v => {
                s.mine = s.mine.includes(v) ? s.mine.filter(y => y !== v)
                  : s.mine.concat(v);
              });
      b1.append(row);
      row = el("div", "tfr");
      row.append(el("span", "tfl", "By hand"));
      s.hand.forEach(k => row.append(chip(k, [], () => {
        s.hand = s.hand.filter(y => y !== k);
      })));
      const hbox = el("span", "csadd");
      hbox.append(hin, hadd);
      row.append(hbox);
      b1.append(row);
      // (the tickets or changes created in the last days: each with the
      // entries the section would hold with it on, or being fetched)
      [["jdays", "JIRA created"], ["gdays", "Gerrit created"]].forEach(
        ([f, label]) => {
          row = el("div", "tfr");
          row.append(el("span", "tfl", label));
          // (no count before it is fetched: it would be wrong)
          const a = f[0] + "from", z = f[0] + "to";
          toggles(row, [7, 14, 30, 90].map(n => [n + " days",
            known(f + ":" + n) ? withOn(t => { t[f] = n; })
              : s[f] === n ? "\u2026" : ""]),
            v => s[f] === parseInt(v), v => {
              s[f] = s[f] === parseInt(v) ? 0 : parseInt(v);
              // (a period of days: in place of an interval)
              if (s[f]) { delete s[a]; delete s[z]; }
            });
          // (or an interval of days, the first or the last one empty: no
          // bound; in place of a period of days)
          const span = el("span", "csspan");
          const date = (k, title) => {
            const i = el("input");
            i.type = "date"; i.value = s[k] || ""; i.title = title;
            i.max = new Date().toISOString().slice(0, 10);
            i.onchange = () => {
              if (i.value) s[k] = i.value; else delete s[k];
              // (a last day without a first one: the 30 days before it,
              // as what was created before has to be gathered from a day)
              if (s[z] && !s[a])
                s[a] = new Date((dayStart(s[z]) - 30 * 86400) * 1000)
                  .toISOString().slice(0, 10);
              if (s[a] || s[z]) s[f] = 0;
              draw();
            };
            return i;
          };
          const on = s[a] || s[z];
          span.append("from ", date(a, "Created from this day"),
                      " to ", date(z, "Created until this day, included "
                                   + "(empty: until today)"));
          span.classList.toggle("on", !!on);
          row.append(span);
          b1.append(row);
        });
      left.append(b1, b2);
    }
    // (the filters: their counts of the entries the other rows let through)
    b2.querySelectorAll(".csfr").forEach(r => r.remove());
    FGROUPS.forEach(([g], i) => {
      const c = {};
      (FALWAYS[g] || []).forEach(v => { c[v] = 0; });
      // (me always offered as a person of them, first)
      const me = /^(Assignee|Reporter|Author|Uploader)$/.test(g)
        ? STATE.me || [] : [];
      me.forEach(v => { c[v] = 0; });
      src.forEach(([, v]) => v.vals[i].forEach(x => { c[x] = c[x] || 0; }));
      (s.f[g] || []).forEach(v => { c[v] = c[v] || 0; });
      src.filter(([, v]) => byFilters(v, s.f, s.q, i, s.fn))
        .forEach(([, v]) => v.vals[i].forEach(x => { c[x]++; }));
      const row = el("div", "tfr csfr" + (s.fn[g] ? " neg" : ""));
      row.append(el("span", "tfl", g));
      // (its values kept, or left out)
      const ng = el("button", "tfneg", s.fn[g] ? "\u2260" : "=");
      ng.title = s.fn[g]
        ? "Leaves out the entries with these values (click: keep them)"
        : "Keeps the entries with these values (click: leave them out)";
      ng.onclick = e => {
        e.preventDefault();
        if (s.fn[g]) delete s.fn[g]; else s.fn[g] = true;
        draw();
      };
      row.append(ng);
      // (new sources being fetched: no count yet, it would be wrong)
      toggles(row, Object.entries(c).sort((a, b) => /^Created$/.test(g)
        ? PERIODS.indexOf(a[0]) - PERIODS.indexOf(b[0])
        : me.includes(b[0]) - me.includes(a[0]) || b[1] - a[1]
          || a[0].localeCompare(b[0]))
        .map(([v, n]) => [v, asking.size ? "\u2026" : n]),
              v => (s.f[g] || []).includes(v), v => {
                const on = s.f[g] || [];
                s.f[g] = on.includes(v) ? on.filter(y => y !== v)
                  : on.concat(v);
              });
      tr.before(row);
    });
    // (the preview)
    const shown = src.filter(([, v]) => byFilters(v, s.f, s.q, -1, s.fn));
    const filtered = FGROUPS.some(([g]) => (s.f[g] || []).length)
      || (s.q || "").trim();
    right.replaceChildren(el("div", "csh", !src.length ? "No entries"
      : filtered ? shown.length + " entries (" + src.length
        + (own ? " in the section, " : " from the sources, ")
        + (src.length - shown.length)
        + " left out by the filters)"
      : shown.length + " entries"));
    if (asking.size) right.append(el("div", "shint", "Fetching the new "
                                     + "sources\u2026"));
    shown.slice(0, 40).forEach(([d, v]) => {
      const it = el("div", "csitem");
      const k = d.querySelector(":scope > .note")?.dataset.key || v.key;
      // (its title, without its author and what follows: its buttons)
      const t = sumText(d.querySelector(":scope > summary"))
        .replace(/^#+ /, "").replace("\u29c9", "").replace(k, "")
        .replace(/^\s*-?\s*/, "");
      const by = t.lastIndexOf(" by ");
      it.append(el("b", "", k), " ", (by > 0 ? t.slice(0, by) : t)
        .replace(/\s*\(\d{4}-.*$/, "").slice(0, 80));
      const cs = el("div");
      const at = g => v.vals[FGROUPS.findIndex(([n]) => n === g)];
      at("State").concat(at("Branch")).forEach(t => cs.append(
        el("span", "chip", t), " "));
      const who = by > 0 && t.slice(by + 4).match(/^[^\u2713(\u21bb]+/);
      if (who) cs.append(el("span", "shint", who[0].trim()));
      it.append(cs);
      right.append(it);
    });
    if (shown.length > 40)
      right.append(el("div", "shint", "\u2026 " + (shown.length - 40)
                      + " more"));
    save.textContent = own ? "Apply" : old ? "Save" : "Create section";
  };
  const save = button("Create section", "", e => {
    e.preventDefault();
    // (a section's filter: kept, none chosen: none)
    if (own) {
      const on = FGROUPS.some(([g]) => (s.f[g] || []).length)
        || s.q.trim();
      saveCollapsed(sfKey(sfName(sec)), on ? JSON.stringify(
        {f: s.f, fn: s.fn, q: s.q.trim()}) : null);
      dlg.close();
      flushCollapsed().then(() => reload());
      return;
    }
    const n = nin.value.trim();
    if (!n) return nin.focus();
    if (!s.comps.length && !s.mine.length && !s.hand.length && !s.jdays
        && !s.gdays && !s.jfrom && !s.jto && !s.gfrom && !s.gto) {
      alert("Choose its sources first");
      return;
    }
    if (n !== name && (n === "Tracked" || ALL_SECTIONS.includes(n)
                       || defs.some(d => d.name === n))) {
      alert("A section is already named \u201c" + n + "\u201d");
      return nin.focus();
    }
    s.name = n;
    s.q = (s.q || "").trim();
    const after = defs.filter(d => d.name !== name).concat(s);
    saveCollapsed("CSECTIONS", JSON.stringify(after));
    dlg.close();
    // (the data gathered again for what is not gathered yet: the server
    // gathers what my sections take)
    flushCollapsed().then(() => [...keysOf([s])].some(k => !known(k))
      ? refresh("/?refresh=1") : reload());
  });
  save.className = "tfsave";
  const cancel = button("Cancel", "", e => {
    e.preventDefault(); dlg.close();
  });
  const foot = el("div", "csfoot");
  if (old) {
    const del = button("Delete section", "Delete this section", e => {
      e.preventDefault();
      if (!confirm("Delete the section \u201c" + name + "\u201d?")) return;
      const after = defs.filter(d => d.name !== name);
      saveCollapsed("CSECTIONS", after.length ? JSON.stringify(after)
                    : null);
      dlg.close();
      flushCollapsed().then(() => reload());
    });
    del.className = "csdel";
    foot.append(del);
  }
  if (own && cur.f) {
    const clr = button("Clear the filter", "Show all the entries of the "
                       + "section again", e => {
        e.preventDefault();
        saveCollapsed(sfKey(sfName(sec)), null);
        dlg.close();
        flushCollapsed().then(() => reload());
      });
    clr.className = "csdel";
    foot.append(clr);
  }
  foot.append(el("span", "csgap"), cancel, save);
  dlg.append(x, el("h3", "", own ? "Filter: " + sfName(sec)
                   : old ? "Edit section" : "New section"),
             ...(own ? [] : [nrow]), grid, foot, list);
  dlg.addEventListener("close", () => dlg.remove());
  // (a list of values open: closed by a click out of it)
  dlg.addEventListener("mousedown", e => {
    if (!popRow || e.target.closest(".cspop, .tfmore")) return;
    dlg.querySelectorAll(".cspop").forEach(p => p.remove());
    popRow = "";
  });
  dlg.addEventListener("click", e => {
    const b = dlg.getBoundingClientRect();
    if (e.target === dlg && (e.clientX < b.left || e.clientX > b.right
                             || e.clientY < b.top || e.clientY > b.bottom))
      dlg.close();
  });
  document.body.append(dlg);
  draw();
  dlg.showModal();
  if (!own) nin.focus();
}
// The sections given the tools acting on all their entries (filters, "mark
// all as seen", adding a component): none on the page of one ticket
const SINGLE = PCONF.single;
function sectionTools() {
  return SINGLE ? [] : [...document.querySelectorAll("details.l0")];
}
// The cards design, set on the page as made (its text kept as it is, for
// what is read of it): the "#" of the titles hidden, the counts as badges,
// the labels of the lines in a column, the reasons in a box, and each
// ticket's state as chips in its title
function dress() {
  // (the text of a node, split at N: the start in a span of class CLS)
  const split = (node, n, cls) => {
    const s = document.createElement("span");
    s.className = cls;
    s.textContent = node.textContent.slice(0, n);
    node.textContent = node.textContent.slice(n);
    node.before(s);
    return s;
  };
  const firstText = el => {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let t;
    while ((t = w.nextNode()) && (!t.textContent.trim()
                                  || t.parentElement.closest(".hash"))) ;
    return t;
  };
  document.querySelectorAll("details.l0, details.l1").forEach(d => {
    const sum = d.querySelector(":scope > summary");
    const t = firstText(sum);
    const m = t && t.textContent.match(/^(\s*#+ )/);
    if (m) split(t, m[1].length, "hash");
    if (d.classList.contains("l1")) {
      const key = d.querySelector(":scope > .note")?.dataset.key || "";
      const t2 = key && firstText(sum.querySelector("a.tlink") || sum);
      if (t2 && t2.textContent.startsWith(key)) {
        const s = split(t2, key.length, "key");
        if (!t2.textContent) t2.remove();
        s.after(s.nextSibling || "");
      }
    } else {
      // (the count, as a badge)
      const w = document.createTreeWalker(sum, NodeFilter.SHOW_TEXT);
      let n, last = null;
      while ((n = w.nextNode())) if (/\(\d+\)\s*$/.test(n.textContent))
        last = n;
      if (last) {
        const m2 = last.textContent.match(/^(.*?)( ?\((\d+)\))\s*$/s);
        const c = document.createElement("span");
        c.className = "cnt"; c.textContent = m2[2]; c.dataset.n = m2[3];
        const name = sumText0(sum).replace(/^# /, "");
        if (/^Need my action/.test(name)) c.classList.add("hot");
        if (/^Urgent/.test(name)) c.classList.add("warm");
        last.textContent = m2[1];
        last.after(c);
      }
      if (/^# Ignored/.test(sumText0(sum))) d.classList.add("ignsec");
    }
  });
  // The labels of the lines of a ticket, and of its reasons, in a column
  const kv = line => {
    const t = line.firstChild;
    if (!t || t.nodeType !== 3) return;
    const m = t.textContent.match(/^(\s*[A-Za-z][\w ./-]{0,20}:\s+)/);
    if (!m) return;
    split(t, m[1].length, "lbl");
    const v = document.createElement("span");
    v.className = "val";
    [...line.childNodes].slice(1).forEach(x => v.append(x));
    line.append(v);
    line.classList.add("kv");
  };
  document.querySelectorAll("details.l1 > .line").forEach(kv);
  document.querySelectorAll("details.l1 > details").forEach(x => {
    if (sumText(x.querySelector(":scope > summary")).trim() !== "Reason:")
      return;
    x.classList.add("rbox");
    x.querySelectorAll(":scope > .line").forEach(kv);
  });
  // The activity lines in columns: date, change, who, what, the rest
  const year = String(new Date().getFullYear()) + "-";
  document.querySelectorAll(".l1 details .line").forEach(l => {
    if (l.closest("details.rbox")) return;
    const m = l.textContent.match(
      /^(\d{4}-\d\d-\d\d \d\d:\d\d)(\s+)(?:(\d{4,}|git)(\s+))?([\s\S]*)$/);
    if (!m) return;
    const a = m[1].length, b = a + m[2].length;
    const c = m[3] ? b + m[3].length : b;
    const e = m[3] ? c + m[4].length : b;
    const body = m[5];
    const who = body.match(/^([^:]{1,40}?): /);
    const w1 = who ? e + who[1].length : e;
    const dash = body.indexOf(" - ", who ? who[0].length : 0);
    const t0 = dash >= 0 ? e + dash : -1;
    const n = l.textContent.length;
    // (from the end, so that the offsets before stay right)
    const bd = wrapRange(l, e, n, "abody");
    if (t0 >= 0) wrapRange(bd, t0 - e, n - e, "atext");
    if (who) wrapRange(bd, 0, w1 - e, "awho");
    if (m[3]) wrapRange(l, b, c, "anum" + (m[3] === "git" ? " git" : ""));
    const dt = wrapRange(l, 0, a, "adate");
    if (m[1].startsWith(year)) wrapRange(dt, 0, 5, "ayear");
    // (a red date: its span, the one in the first column)
    const cell = dt.parentElement === l ? dt : dt.parentElement;
    // (a local commit: what the unpushed check found of it)
    if (m[3] === "git") {
      const h = (body.match(/^[^:]+: ([0-9a-f]{7,})(\s|$)/) || [])[1];
      const c = h && COMMITS[h];
      if (c) {
        const sp = document.createElement("span");
        sp.className = "cnote" + (c[0] ? " cred2" : "");
        sp.textContent = " \u00b7 " + c[1];
        sp.title = c[2];
        l.append(sp);
      }
    }
    if (!m[3]) {
      const sp = document.createElement("span");
      sp.className = "nonum";
      cell.after(sp);
    }
    l.classList.add("aline");
  });
  document.querySelectorAll("details.l1").forEach(d => {
    const sum = d.querySelector(":scope > summary");
    const lines = [...d.querySelectorAll(":scope > .line")];
    const val = re => {
      const l = lines.find(l => re.test(l.textContent));
      return l ? [l, l.textContent.replace(re, "").trim()] : [null, ""];
    };
    const chips = document.createElement("span");
    chips.className = "chips";
    const chip = (text, cls, target) => {
      const c = document.createElement("span");
      c.className = "chip" + (cls ? " " + cls : "");
      c.textContent = text;
      if (target) {
        c.classList.add("jmp");
        // (its line: the change of a vote in it)
        c.sline = target;
        c.title = "Show it";
        c.onclick = e => {
          e.preventDefault(); e.stopPropagation();
          d.open = true;
          jumpTo(target);
        };
      }
      chips.append(c);
    };
    // Its status and priority, as chips (their lines hidden)
    const [sl, st] = val(/^\s*Status:\s*/);
    if (sl && !/[;\[]/.test(st) && st.length < 30) {
      chip(st, /^(Resolved|Closed|Done|Fixed)/.test(st) ? "cgrn" : "");
      sl.classList.add("hid");
    }
    const [pl, pr] = val(/^\s*Priority:\s*/);
    if (pl) {
      const [p, sev] = pr.split(/,\s*severity\s*/);
      chip(p + (sev ? " \u00b7 sev " + sev : ""),
           /^(Blocker|Critical|Major|Highest|High)/.test(p) ? "cred"
           : /^(Medium|Normal)/.test(p) ? "cyel" : "");
      pl.classList.add("hid");
    }
    // (its creation and its last activity, then its reporter and its
    // assignee, after them; its last activity no longer in its title)
    const [cl, cr] = val(/^\s*Created:\s*/);
    if (cl) {
      const [ll, lr] = val(/^\s*Last:\s*/);
      const lm = (lr || "").match(/^(\d{4})-(\S+ \S+)\s*(?:\((.*)\))?$/);
      const last = lm ? lm[1] + "-" + lm[2]
        + (lm[3] ? " \u00b7 " + lm[3] : "") : "";
      chip(cr.slice(0, 10) + (last ? " \u2013 " + last : ""), "cdates");
      chips.lastChild.title = "Created " + cr
        + (lr ? "\nLast activity " + lr : "");
      cl.classList.add("hid");
      if (ll && lm) ll.classList.add("hid");
    }
    // (its reporter, then its assignee when not me: with their avatars,
    // as in the activity)
    const [rl, rr] = val(/^\s*Reporter:\s*/);
    const [al, ar] = val(/^\s*Assignee:\s*/);
    if (rr || ar) {
      const pp = document.createElement("span");
      pp.className = "ppl";
      const who = name => {
        const r = document.createElement("span");
        r.className = "rev"; r.textContent = name;
        if (name !== "unassigned") {
          r.dataset.ini = initials(name);
          r.style.setProperty("--av", avColor(name));
        } else r.classList.add("rnone");
        return r;
      };
      if (rr) pp.append(who(rr));
      if (ar) pp.append(document.createTextNode(" \u2192 "), who(ar));
      pp.title = (rr ? "Reporter: " + rr : "")
        + (ar ? (rr ? "\n" : "") + "Assignee: " + ar : "");
      chips.append(pp);
    }
    if (rl) rl.classList.add("hid");
    if (al) al.classList.add("hid");
    // Each branch of its changes: its state, a jump to its Status line
    d.querySelectorAll("details").forEach(b => {
      const s = b.querySelector(":scope > summary");
      const sline = s && s.querySelector(".sline");
      if (!sline || !/^\s*Status:/.test(sline.textContent)) return;
      const name = (firstText(s) || {}).textContent || "";
      const br = name.replace(/:\s*$/, "").trim();
      const txt = sline.textContent.replace(/^\s*Status:\s*/, "");
      const red = [...sline.querySelectorAll('span[style*="#c62828"]')]
        .map(x => x.textContent.trim()).filter(x => /^-\d/.test(x));
      const un = txt.match(/(\d+) unresolved comment/);
      const state = txt.split(";")[0].trim();
      if (red.length)
        chip(br + " " + red.join(", ").replace(/-/g, "\u2212"), "cred",
             sline);
      else if (un)
        chip(br + " " + un[1] + " unresolved", "cyel", sline);
      else if (/^(merged|ready to submit)/.test(state))
        chip(br + " " + state, "cgrn", sline);
      else if (/Verified \+1 jenkins/.test(txt) && /\+1 Maloo/.test(txt))
        chip(br + " verified", "cgrn", sline);
      else
        chip(br + " " + state, "", sline);
    });
    // The report: what I did on it, in all and by branch, as a table
    const rp = [...d.querySelectorAll(":scope > details")].find(x =>
      sumText(x.querySelector(":scope > summary")).trim() === "Recap:");
    if (rp) recapTable(rp);
    // Why it is there (the urgent ones, the patches not backported)
    const [wl, why] = val(/^\s*Why:\s*/);
    if (why) { chip(why, "cblu"); wl.classList.add("hid"); }
    if (chips.childNodes.length) sum.append(chips);
    // Its reason in a box; what it waits for in another
    lines.forEach(l => {
      // (woken from a snooze: by what, in a box of its own)
      if (/^\s*Woken:/.test(l.textContent)) l.classList.add("wkline");
      if (/^\s*Reason:/.test(l.textContent)) l.classList.add("rbox");
      else if (/^\s*(Blocked|Waits for):/.test(l.textContent))
        l.classList.add("rbox", "block");
    });
    if (d.closest("details.l0") && /^Waiting for others\b/.test(
        sumText0(d.closest("details.l0").querySelector(":scope > summary"))
          .replace(/^# /, "")))
      d.querySelectorAll(":scope > .line.rbox, :scope > details.rbox")
        .forEach(x => x.classList.add("wait"));
  });
  panels();
  links();
  changeCards();
}
// The cards of the changes of others (to review, tracked, mentioned): as
// the cards of the tickets, their author muted in the title; their state,
// change, patch sets and my review as chips; their status as chips and
// their reviewers with their avatars (the lines they come from hidden)
function changeCards() {
  const NAMES = {g: ["ready", "cgrn"], m: ["waiting for Maloo", "cblu"],
                 y: ["unresolved", "cyel"], r: ["negative vote", "cred"],
                 n: ["not built yet", ""]};
  document.querySelectorAll("details.l1").forEach(d => {
    if (d.dataset.card) return;
    const lines = [...d.querySelectorAll(":scope > .line.kv")];
    const line = re => lines.find(l => re.test(l.textContent));
    const pl = line(/^\s*Patches:/), rl = line(/^\s*Reviewed:/);
    if (!pl || !rl) return;
    d.dataset.card = "1";
    const sum = d.querySelector(":scope > summary");
    // (the title in the color of the text, its author muted)
    sum.querySelectorAll(".tlink span[style*=color]").forEach(sp => {
      sp.style.color = "";
      const w = document.createTreeWalker(sp, NodeFilter.SHOW_TEXT);
      let n, last = null;
      while ((n = w.nextNode())) last = n;
      const m = last && last.textContent.match(/^(.*) \[([^\]]+)\]\s*$/);
      if (!m) return;
      last.textContent = m[1] + " ";
      // (its author with its avatar, as the people elsewhere)
      const o = document.createElement("span");
      o.className = "cowner";
      const r = document.createElement("span");
      r.className = "rev"; r.textContent = m[2];
      r.dataset.ini = initials(m[2]);
      r.style.setProperty("--av", avColor(m[2]));
      o.append("by ", r);
      last.after(o);
    });
    let chips = sum.querySelector(":scope > .chips");
    if (!chips) {
      chips = document.createElement("span");
      chips.className = "chips";
      sum.append(chips);
    }
    const chip = (text, cls, title, href) => {
      const c = document.createElement(href ? "a" : "span");
      c.className = "chip" + (cls ? " " + cls : "");
      c.textContent = text;
      if (title) c.title = title;
      if (href) {
        c.href = href; c.target = "_blank";
        c.onclick = e => e.stopPropagation();
      }
      chips.append(c);
      return c;
    };
    // (its state: by its colour, else by its status: merged, abandoned)
    const stt = (line(/^\s*Status:/)?.textContent || "")
      .replace(/^\s*Status:\s*/, "");
    const st0 = stt.split(";")[0].trim();
    const col = d.dataset.col || (/(^|\s)-\d/.test(stt) ? "r"
      : /[1-9]\d* unresolved/.test(stt) ? "y"
      : /Verified \+1/.test(stt) && /\+1 Maloo|Maloo.*\+1/.test(stt)
        && /jenkins/.test(stt) ? "g"
      : /waiting for Maloo/.test(stt) ? "m" : "n");
    // (an enforced test failed, Maloo not voted yet: said so)
    const [name, cls] = /^merged/.test(st0) ? ["merged", "cgrn"]
      : /^abandoned/.test(st0) ? ["abandoned", ""]
      : /enforced test failed/.test(stt) && !/(^|\s)-\d/.test(stt)
        ? ["test failed", "cred"] : NAMES[col];
    chip(name, cls);
    // (its change: its branch and number, to Gerrit; the Links part
    // saying nothing else hidden)
    const lk = [...d.querySelectorAll(":scope > details.lnk")][0];
    const a = lk && lk.querySelector('a[href*="/+/"]');
    if (a) {
      const br = a.closest(".lrow")?.querySelector(".chip")?.textContent
        || "";
      chip((br ? br + " " : "") + a.textContent.trim(), "cchg",
           "Open it in Gerrit", a.href);
      if (lk.querySelectorAll(".lrow").length === 1) lk.classList.add("hid");
    }
    const pv = pl.textContent.replace(/^\s*Patches:\s*/, "").trim();
    const pm = pv.match(/^(\d+), first (\S+ \S+), last (\S+ \S+)/);
    if (pm)
      chip("ps" + pm[1] + " \u00b7 " + pm[3], "",
           pm[1] + " patch sets, the first " + pm[2] + ", the last "
           + pm[3]);
    pl.classList.add("hid");
    const rv = rl.textContent.replace(/^\s*Reviewed:\s*/, "").trim();
    const rm = rv.match(/^ps(\d+), (\S+ \S+): (.*?)(?: \(since: (.*)\))?$/);
    if (rm) {
      const old = pm && +rm[1] < +pm[1];
      // (on an older patch set: the same code since, or what changed, by
      // Gerrit; the same code: as reviewed on the current one)
      const same = old && rm[4] === "same code";
      // (the change's page: its link)
      const cu = ["", a ? a.href.replace(/\/+$/, "") : ""];
      chip("my review ps" + rm[1] + ": " + rm[3]
           + (old ? " (now ps" + pm[1] + (rm[4] ? ", " + rm[4] : "")
              + ")" : ""),
           old && !same ? "cyel" : /[-]\d/.test(rm[3]) ? "cred"
           : /\+\d/.test(rm[3]) ? "cgrn" : "", "On " + rm[2]
           + (old && cu[1] ? "\nClick: what changed from ps" + rm[1]
              + " to ps" + pm[1] + ", on Gerrit" : ""),
           old && cu[1] ? cu[1] + "/" + rm[1] + ".." + pm[1] : "");
    } else chip("not reviewed by me", "cnone");
    rl.classList.add("hid");
    // Its ticket's priority and assignee (when known: asked for the
    // filters)
    const tm = TICKETS[d.querySelector(":scope > .note")?.dataset.key || ""];
    if (tm && tm.length > 4) {
      const [p, sv] = tm;
      if (p || sv) chip((p || "") + (sv ? " \u00b7 sev " + sv : ""),
        /^(Blocker|Critical|Major|Highest|High)/.test(p) || String(sv) === "1"
          ? "cred" : /^(Medium|Normal)/.test(p) ? "cyel" : "");
      if (!tm[4]) chip("unassigned", "cyel");
    }
    // Why it is tracked, as a chip (stopped from its title's button)
    const tl = line(/^\s*Tracked:/);
    if (tl) {
      const w = tl.textContent.replace(/^\s*Tracked:\s*/, "")
        .replace(/\s*\[[^\]]*\][\s\S]*$/, "").trim();
      if (w) {
        chip(w, "cblu");
        chips.lastChild.title = "Why it is tracked";
      }
      tl.classList.add("hid");
    }
    // Its status as chips, its reviewers with their avatars
    const segsOf = (el, sep) => {
      const t = el.textContent, out = [];
      let i = 0;
      t.split(sep).forEach(p => {
        out.push([i, i + p.length]); i += p.length + sep.length;
      });
      return out.filter(([x, y]) => t.slice(x, y).trim());
    };
    const sv = line(/^\s*Status:/)?.querySelector(".val");
    if (sv) {
      for (const [x, y] of segsOf(sv, "; ").reverse()) {
        const txt = sv.textContent.slice(x, y);
        wrapRange(sv, x, y, "chip " + (/(^|\s)-\d|^enforced test failed/
          .test(txt) ? "cred"
          : /^\d+ unresolved/.test(txt) ? "cyel"
          : /^(merged|ready to submit)|Verified \+1/.test(txt) ? "cgrn"
          : /waiting for Maloo/.test(txt) ? "cblu" : ""));
      }
      // (the separators: the chips are apart)
      [...sv.childNodes].filter(n => n.nodeType === 3 && /^;\s*$/
                                .test(n.textContent))
        .forEach(n => n.remove());
      sv.classList.add("vchips");
    }
    const vv = line(/^\s*Reviewers:/)?.querySelector(".val");
    if (vv && vv.textContent.trim() !== "none") {
      for (const [x, y] of segsOf(vv, ", ").reverse()) {
        const txt = vv.textContent.slice(x, y).trim();
        const r = wrapRange(vv, x, y, "rev");
        const who = txt.replace(/\s+[-+]?\d+$/, "");
        r.dataset.ini = initials(who);
        r.style.setProperty("--av", avColor(who));
        const v = txt.match(/([-+]\d+)$/);
        if (v) r.classList.add(+v[1] > 0 ? "rplus" : "rminus");
      }
      [...vv.childNodes].filter(n => n.nodeType === 3 && /^,\s*$/
                                .test(n.textContent))
        .forEach(n => n.remove());
      vv.classList.add("vchips");
    }
  });
}
// The links of a ticket: by relation, one ticket per line with its key (to
// it on the page, else in JIRA), its status as a chip, its title and a link
// to JIRA, those done greyed; the Gerrit links by branch
function links() {
  const statusCls = st =>
    /^(Resolved|Closed|Done|Fixed|Fix Verified|Won't)/i.test(st) ? "s-done"
    : /In Review|Review/i.test(st) ? "s-rev"
    : /In Progress|Progress/i.test(st) ? "s-prog" : "s-open";
  document.querySelectorAll(".l1 details").forEach(d => {
    const s = d.querySelector(":scope > summary");
    if (!s || sumText(s).trim() !== "Links:" || d.classList.contains("lnk"))
      return;
    d.classList.add("lnk");
    let prev = null;
    d.querySelectorAll(".line, details > summary").forEach(l => {
      if (l === s) return;
      const t = l.textContent.trim();
      const el = (tag, cls, text) => {
        const x = document.createElement(tag);
        if (cls) x.className = cls;
        if (text !== undefined) x.textContent = text;
        return x;
      };
      if (/^\u2192/.test(t)) { l.classList.add("lnote"); return; }
      let m = t.match(/^gerrit-(\S+)\s+(https?:\/\/\S+?(\d+))\s*$/);
      if (m) {
        const rel = el("span", "lrel", prev === "Gerrit" ? "" : "Gerrit");
        prev = "Gerrit";
        const row = el("span", "ltk");
        const a = el("a", "key", m[3]);
        a.href = m[2]; a.target = "_blank";
        row.append(el("span", "chip", m[1]), a);
        l.replaceChildren(rel, row);
        l.classList.add("lrow");
        return;
      }
      m = t.match(/^(.+?): ([A-Z][A-Z0-9]*-\d+)(?: - ([\s\S]*?))?(?: \[([^\]]+)\])?(?: \((https?:\/\/\S+)\))?$/);
      if (!m) return;
      const [, relText, key, title, st, url] = m;
      let rel = relText, where = "";
      const w = relText.match(/^worked on in (.*)$/);
      if (w) { rel = "worked on in"; where = w[1].split("/").pop(); }
      const rl = el("span", "lrel", prev === relText ? "" : rel);
      if (where && prev !== relText) rl.append(el("span", "lwhere", where));
      prev = relText;
      const row = el("span", "ltk");
      const a = el("a", "key jump", key);
      a.dataset.key = key; a.href = url || "#";
      row.append(a);
      if (st) row.append(el("span", "chip " + statusCls(st), st));
      row.append(el("span", "ltitle", title || ""));
      if (url) {
        const x = el("a", "lext", "\u2197 Jira");
        x.href = url; x.target = "_blank";
        row.append(x);
      }
      if (st && statusCls(st) === "s-done") row.classList.add("ldone");
      l.replaceChildren(rl, row);
      l.classList.add("lrow");
    });
  });
}
// The Recap part of a ticket (a line per branch, "all" first) as a table:
// a row per branch, a column per number, the zeros greyed
function recapTable(rp) {
  const cols = [["patch set", "patch sets"], ["worked", "days worked"],
                ["resolved", "comments resolved"], ["of mine", "mine"],
                ["of others", "others"]];
  const t = document.createElement("table");
  t.className = "recap";
  const h = t.insertRow();
  ["", ...cols.map(c => c[1])].forEach(x => {
    const th = document.createElement("th"); th.textContent = x;
    h.append(th);
  });
  rp.querySelectorAll(":scope > .line").forEach((l, i) => {
    const m = l.textContent.trim().match(/^([^:]+):\s*(.*)$/);
    if (!m) return;
    const r = t.insertRow();
    if (m[1] === "all") r.className = "rall";
    const th = document.createElement("th"); th.textContent = m[1];
    r.append(th);
    const parts = m[2].split(" \u00b7 ");
    cols.forEach(([k]) => {
      const p = parts.find(x => x.includes(k)) || "0";
      const c = r.insertCell();
      c.textContent = p.match(/^\d+/)[0];
      if (c.textContent === "0") c.className = "z";
    });
  });
  rp.classList.add("rechid");
  rp.after(t);
}
// The beta warning, until discarded (in this browser)
function betaShow() {
  const KEY = "beta-warning-discarded";
  if (localStorage.getItem(KEY) || !PCONF.beta) return;
  const dlg = document.createElement("dialog");
  dlg.className = "beta";
  const p = document.createElement("p");
  p.textContent = "\u26a0 " + PCONF.beta;
  const ok = document.createElement("button");
  ok.textContent = "I understand";
  ok.onclick = () => {
    localStorage.setItem(KEY, String(Date.now()));
    dlg.close();
    dlg.remove();
  };
  // (Escape closes it for now: shown again next time)
  dlg.onclose = () => dlg.remove();
  dlg.append(p, ok);
  document.body.append(dlg);
  dlg.showModal();
  ok.focus();
}
// Initials of a NAME, for its avatar ("AI" for the AI review)
function initials(name) {
  if (/\bAI\b/.test(name)) return "AI";
  const w = name.replace(/[^\p{L} ]/gu, "").trim().split(/\s+/);
  return ((w[0] || "?")[0] + (w.length > 1 ? w[w.length - 1][0] : ""))
    .toUpperCase();
}
// The colour of a NAME's avatar, always the same for one name
function avColor(name) {
  if (/^(Maloo|jenkins|Janitor|Autotest|patrick bot|Misc Code Checks|wc-)/i
      .test(name)) return "#6e7781";
  const c = ["#8250df", "#1f883d", "#bf3989", "#0969da", "#bc4c00",
             "#1b7c83", "#9a6700", "#cf222e"];
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return c[h % c.length];
}
// The parts of the activity of a ticket as panels: a change's branch with
// its state as chips and its reviewers with avatars in its header, its last
// events under it (the others shown on demand); the JIRA and report files
// parts the same way
function copyText(text, done) {
  if (navigator.clipboard && window.isSecureContext)
    navigator.clipboard.writeText(text).then(done);
  else {
    const t = document.createElement("textarea");
    t.value = text; document.body.append(t); t.select();
    document.execCommand("copy"); t.remove(); done();
  }
}
function panels() {
  const segs = (el, sep, from) => {
    // (the ranges of the text of EL after FROM, split at SEP)
    const t = el.textContent, out = [];
    let i = from;
    t.slice(from).split(sep).forEach(p => {
      out.push([i, i + p.length]);
      i += p.length + sep.length;
    });
    return out.filter(([a, b]) => t.slice(a, b).trim());
  };
  document.querySelectorAll(".l1 details").forEach(d => {
    if (d.classList.contains("rbox") || d.classList.contains("chg")) return;
    const lines = [...d.querySelectorAll(":scope > .line.aline")];
    if (!lines.length) return;
    d.classList.add("chg");
    const s = d.querySelector(":scope > summary");
    // The change's link: its number shown
    const a = s.querySelector('a[href*="/+/"]');
    if (a) {
      a.classList.add("chgnum");
      a.dataset.n = (a.href.match(/\/(\d+)\/?$/) || [])[1] || "";
      // (buttons copying its number and its URL; their glyphs in CSS, out
      // of the summary's text)
      // (and one showing its commit: its message and its files)
      const cm = document.createElement("button");
      cm.className = "cmbtn";
      cm.textContent = "Commit";
      cm.title = "Show the commit message and the files of "
        + a.dataset.n;
      cm.onclick = e => {
        e.preventDefault(); e.stopPropagation();
        commitDialog(a.dataset.n);
      };
      a.after(cm);
      [["ccpu", a.href, "Copy " + a.href],
       ["ccpn", a.dataset.n, "Copy " + a.dataset.n]]
        .forEach(([cls, text, title]) => {
        const b = document.createElement("button");
        b.className = "ccp " + cls; b.title = title;
        b.onclick = e => {
          e.preventDefault(); e.stopPropagation();
          copyText(text, () => {
            b.classList.add("copied");
            setTimeout(() => b.classList.remove("copied"), 1000);
          });
        };
        a.after(b);
      });
    }
    // Its directory, muted
    [...s.childNodes].filter(n => n.nodeType === 3
                             && /^\s*\.?\//.test(n.textContent))
      .forEach(n => {
        const sp = document.createElement("span");
        sp.className = "cpath";
        n.before(sp); sp.append(n);
      });
    // Its state as chips
    s.querySelectorAll(".sline").forEach(sl => {
      const m = sl.textContent.match(/^\s*(Status|Reviewers):\s*/);
      if (!m) return;
      const parts = segs(sl, m[1] === "Status" ? "; " : ", ", m[0].length);
      for (const [x, y] of parts.reverse()) {
        const txt = sl.textContent.slice(x, y);
        if (m[1] === "Status") {
          const cls = /(^|\s)-\d/.test(txt) || /to update|to rebase/
            .test(txt) ? "cred" : /^\d+ unresolved/.test(txt) ? "cyel"
            : /^(merged|ready to submit)|Verified \+1/.test(txt) ? "cgrn"
            : "";
          wrapRange(sl, x, y, "chip " + cls);
        } else {
          if (txt.trim() === "none") continue;
          const r = wrapRange(sl, x, y, "rev");
          const who = txt.replace(/\s+[-+]?\d+$/, "");
          r.dataset.ini = initials(who);
          r.style.setProperty("--av", avColor(who));
          const v = txt.match(/([-+]\d+)$/);
          if (v) r.classList.add(+v[1] > 0 ? "rplus" : "rminus");
        }
      }
      wrapRange(sl, 0, m[0].length, m[1] === "Status" ? "slbl hidl"
                : "slbl");
      sl.classList.add(m[1] === "Status" ? "schips" : "srevs");
    });
    // The report files: their entries opened or closed all at once, the
    // file as a chip (no avatar)
    const files = sumText(s).trim() === "Files:";
    if (files) {
      d.classList.add("files");
      lines.forEach(l => {
        l.classList.add("fline");
        const af = l.querySelector(".awho");
        if (!af) return;
        af.classList.add("afile");
        // (the ": " after the file hidden: the chip says it)
        const t = l.textContent;
        const at = t.indexOf(af.textContent) + af.textContent.length;
        if (t.slice(at, at + 2) === ": ") wrapRange(l, at, at + 2, "hsep");
      });
      const b = document.createElement("button");
      b.className = "sbtn fall";
      b.textContent = "Expand all";
      b.title = "Show the text of every entry, or hide them all";
      b.onclick = e => {
        e.preventDefault(); e.stopPropagation();
        const open = b.textContent === "Expand all";
        d.open = true;
        // (the entries shown only: those behind "Show more" stay so)
        d.querySelectorAll(":scope > .line.fline").forEach(l => {
          const shown = !!l.nextElementSibling?.classList.contains("cbox");
          if (open && l.classList.contains("mhid")) return;
          if (shown !== open) l.onclick({target: l});
        });
        b.textContent = open ? "Collapse all" : "Expand all";
      };
      s.append(b);
    }
    // Who did each event: an avatar
    lines.forEach(l => {
      const w = l.querySelector(".awho");
      if (!w || l.querySelector(".anum.git") || files) return;
      const name = w.textContent.trim();
      w.dataset.ini = initials(name);
      w.style.setProperty("--av", avColor(name));
    });
    // The events left out by the limit: 5 more or all of them on demand,
    // and back to the limit set
    const tk = d.closest("details.l1")
      ?.querySelector(":scope > summary .key")?.textContent.trim();
    const lim = (STATE.event_limits || {})[tk];
    const setLimit = limit => post("/events", {key: tk, limit: limit})
      .then(r => { STATE.event_limits = r.event_limits; return reload(); });
    const bbar = document.createElement("div");
    bbar.className = "morebar";
    const mb = (text, title, f) => {
      const b = document.createElement("button");
      b.className = "morebtn"; b.textContent = text; b.title = title;
      b.onclick = e => { e.preventDefault(); f(); };
      bbar.append(b);
    };
    [...d.querySelectorAll(":scope > .line")].forEach(l => {
      const m = l.textContent.trim().match(/^\[(\d+) more\]$/);
      if (!m) return;
      const left = +m[1];
      const cur = lim || (STATE.settings || {}).events || 5;
      if (left > 5)
        mb("Show 5 more", "Show 5 more events of " + tk,
           () => setLimit(cur + 5));
      mb("Show all (" + left + " more)", "Show all the events of " + tk,
         () => setLimit(0));
      l.remove();
    });
    if (lim !== undefined && tk)
      mb("Show less", "Back to the last events only", () => setLimit(null));
    // (a change: a comment of mine posted on it, after these)
    const cn = a?.dataset.n;
    const comment = () => {
      if (!cn) return;
      mb("\ud83d\udcac Comment\u2026", "Post a comment on " + cn
         + " on Gerrit", () => commentDialog(cn, d.closest("details.l1")
           ?.querySelector(":scope > .note")?.dataset.key || ""));
    };
    if (bbar.childNodes.length) { comment(); d.append(bbar); return; }
    // The last events shown, the others on demand (a red or new one always)
    const keep = 4;
    const extra = lines.slice(keep).filter(l => !l.querySelector(".redev")
                                                && !l.classList.contains("newl"));
    if (extra.length > 1) {
      extra.forEach(l => l.classList.add("mhid"));
      const b = document.createElement("div");
      b.className = "morebtn";
      b.textContent = "Show " + extra.length + " more";
      b.onclick = () => {
        const on = !extra[0].classList.contains("mhid");
        extra.forEach(l => {
          l.classList.toggle("mhid", on);
          // (an entry's text hidden with it)
          const nx = l.nextElementSibling;
          if (nx && nx.classList.contains("cbox")) nx.hidden = on;
        });
        b.textContent = on ? "Show " + extra.length + " more" : "Show less";
      };
      bbar.append(b);
    }
    comment();
    if (bbar.childNodes.length) d.append(bbar);
  });
}
// The characters A to B of the text of EL in a span of class CLS (across
// its nodes; the text unchanged): the span. (One range for them all: each
// live range is updated at every change of the page, thousands of them
// made it slow)
const WRANGE = document.createRange();
function wrapRange(el, a, b, cls) {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const r = WRANGE;
  let pos = 0, n, start = false;
  while ((n = w.nextNode())) {
    const len = n.textContent.length;
    if (!start && a <= pos + len) { r.setStart(n, a - pos); start = true; }
    if (start && b <= pos + len) { r.setEnd(n, b - pos); break; }
    pos += len;
  }
  const s = document.createElement("span");
  s.className = cls;
  s.append(r.extractContents());
  r.insertNode(s);
  return s;
}
// What the unpushed check found of the local commits: {hash: [red, note,
// sentence]}
const COMMITS = PCONF.commits;
// The tickets for sorting: {key: [priority, severity, created, updated]}
// (made again with each page asked: see reload)
let TICKETS = JSON.parse(document.getElementById("tmeta").textContent);
// The changes known: {num: [subject, url, branch, Change-Id]}
// (made again with each page asked: see reload)
let CHANGES = JSON.parse(document.getElementById("cmeta").textContent);
// The change numbers in the status lines and the reasons: their subject on
// hover, and in the status lines a link to the change
function changeLinks() {
  const title = n => {
    const c = CHANGES[n];
    return c ? n + (c[2] ? " (" + c[2] + ")" : "") + ": " + c[0] : "";
  };
  document.querySelectorAll(".sline .chip, .sline > span").forEach(el => {
    if (el.querySelector("a") || el.closest("a")) return;
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let n;
    while ((n = w.nextNode())) nodes.push(n);
    nodes.forEach(t => {
      const parts = t.textContent.split(/(?<![\w-])(\d{5,})\b/);
      if (parts.length < 2) return;
      const frag = parts.map((p, i) => {
        if (i % 2 === 0 || !CHANGES[p]) return document.createTextNode(p);
        const a = document.createElement("a");
        a.textContent = p; a.className = "clink"; a.title = title(p);
        a.href = CHANGES[p][1] || "#"; a.target = "_blank";
        a.onclick = e => e.stopPropagation();
        return a;
      });
      t.replaceWith(...frag);
    });
  });
  // (an old base: "ps9..ps10" to Gerrit's comparison of its patch sets)
  document.querySelectorAll(".sline .chip, .sline > span").forEach(el => {
    const m = el.textContent.match(/based on (\d+) ps/);
    if (!m || !CHANGES[m[1]] || el.closest("a")) return;
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let t;
    while ((t = w.nextNode())) {
      const r = t.textContent.match(/ps(\d+)\.\.ps(\d+)/);
      if (!r) continue;
      const a = document.createElement("a");
      a.textContent = r[0]; a.className = "clink";
      a.href = CHANGES[m[1]][1] + "/" + r[1] + ".." + r[2];
      a.target = "_blank";
      a.title = "What changed in " + m[1] + " from ps" + r[1] + " to ps"
        + r[2] + ", in Gerrit";
      a.onclick = e => e.stopPropagation();
      const rest = t.splitText(r.index);
      rest.textContent = rest.textContent.slice(r[0].length);
      rest.before(a);
      break;
    }
  });
  // (the reasons are links already: their changes said on hover)
  document.querySelectorAll("a.reason").forEach(a => {
    const ns = [...new Set(a.textContent.match(/(?<![\w-])\d{5,}\b/g)
                           || [])]
      .filter(n => CHANGES[n]);
    if (ns.length) a.title = ns.map(title).join("\n")
      + "\n(click: show it in the ticket)";
  });
}
// The button of each ticket (its command set in the settings): the
// command run for it, said at the corner (its error and output, kept
// until closed)
// The help of the script of an action: where it is, its variables
// The id of the action labelled LABEL: its script's name (as the server
// makes it)
const actionId = label => label.toLowerCase().replace(/[^a-z0-9_-]+/g, "-")
  .replace(/^-+|-+$/g, "") || "action";
// The extension of a script by its first line (as the server names it)
const scriptExt = s => /^#!.*\bpython/.test(s.split("\n")[0]) ? ".py"
  : ".sh";
function actionHelp(label, where, script = "") {
  const id = actionId(label), py = scriptExt(script) === ".py";
  return "Script is ~/.config/lustredev-cockpit/actions/" + id
    + scriptExt(script) + " (Python with a first line as "
    + "\u201c#!/usr/bin/env python3\u201d, else bash)\n"
    + (py ? "Variables in os.environ: " : "Special variables: ")
    + "TICKET_NUM, TICKET_TITLE, TICKET_STATUS, "
    + "TICKET_ASSIGNEE, TICKET_JIRA_URL, TICKET_GERRIT_URL, "
    + "TICKET_GERRIT_URLS (one per line), TICKET_DIR, TICKET_TODO_STATE "
    + "(its sections in the todo list, its main one first), "
    + "TICKET_TODO_REASON (its reasons there, one line per category), "
    + "REASON (the reasons said where its button is, one per line), "
    + "ACTION_TARGET (what its button is on: ticket, change or review)"
    + (where !== "ticket" ? ", CHANGE_NUM, CHANGE_URL, CHANGE_BRANCH, "
       + "CHANGE_SUBJECT, CHANGE_STATUS, CHANGE_OWNER" : "") + ".";
}
// The buttons of the actions (set in the settings): on each ticket (its
// title), or on each change of its branch boxes (their rows); a click runs
// the action for it, said at the corner (its error and output, kept until
// closed)
function actionButtons() {
  const acts = ((STATE.settings || {}).actions || [])
    .filter(a => a.script.trim());
  const run = (a, key, change, reason) => post("/action", {
    key, id: a.id, where: a.where, change: change || "", reason})
    .then(r => actionSaid(a.label + " " + (change || key), r));
  const mk = (a, title, f) => {
    const b = button("\u25b6 " + a.label, title, e => {
      e.preventDefault(); e.stopPropagation(); f();
    });
    b.className = "actbtn";
    return b;
  };
  document.querySelectorAll("#content details.l1").forEach(d => {
    const key = d.querySelector(":scope > .note")?.dataset.key || "";
    const sum = d.querySelector(":scope > summary");
    if (!/^[A-Z][A-Z0-9]*-\d+$/.test(key) || !sum
        || sum.querySelector(".actbtn")) return;
    // (a change's card: its change, by its chip)
    const ch = d.dataset.card
      ? (d.querySelector(":scope > summary .chip.cchg")?.textContent || "")
        .match(/(\d+)\s*$/) : null;
    // (its reasons, one per line: "<where>: <change> <reasons>", as in its
    // box)
    const txt = e => (e?.textContent || "").replace(/\s+/g, " ").trim();
    const reasons = () => reasonRows([...d.querySelectorAll(".line.rcol")])
      .filter(r => !r[3])
      .map(([lbl, n, t]) => [lbl, (n + " " + txt(t)).trim()])
      .filter(([, r]) => r)
      .map(([lbl, r]) => (lbl ? lbl + ": " : "") + r).join("\n");
    const at = sum.querySelector(".rbtn, .tbtn, .chips");
    acts.filter(a => a.where === "ticket").forEach(a => {
      const b = mk(a, "Run \u201c" + a.label + "\u201d for " + key,
                   () => run(a, key, ch ? ch[1] : "", reasons()));
      if (at) at.before(b); else sum.append(b);
    });
    // (a change to review: its own actions, for its change)
    const rn = d.dataset.card && /^To review/.test(sfName(
      d.closest("details.l0") || d)) && changeOf(d);
    if (rn) acts.filter(a => a.where === "review").forEach(a => {
      const b = mk(a, "Run \u201c" + a.label + "\u201d for " + rn,
                   () => run(a, key, rn, reasons()));
      if (at) at.before(b); else sum.append(b);
    });
    // (the changes of its branch boxes)
    const cacts = acts.filter(a => a.where === "change");
    if (!cacts.length) return;
    d.querySelectorAll(".rgrp").forEach(g => {
      const n = (g.querySelector(".rchip")?.textContent || "").trim();
      if (!/^\d+$/.test(n) || g.querySelector(".actbtn")) return;
      const why = (g.querySelector(".rtxt")?.textContent || "")
        .replace(/\s+/g, " ").trim();
      cacts.forEach(a => g.append(mk(a, "Run \u201c" + a.label + "\u201d "
                                       + "for " + n, () => run(a, key, n,
                                                               why))));
    });
  });
}
// (a run whose output goes to the page: followed in the box until it ends
// and its output is read, the box kept until closed)
let actFollow = 0;
function actionSaid(what, r) {
  document.getElementById("actmsg")?.remove();
  const m = document.createElement("div");
  m.id = "actmsg";
  const follow = ++actFollow;
  if (r.ok && r.run) {
    const h = document.createElement("div");
    h.className = "aok"; h.textContent = "\u25b6 " + what;
    const sub = document.createElement("span");
    sub.className = "sub"; sub.textContent = " running\u2026";
    const x = button("\u00d7", "Close", () => { actFollow++; m.remove(); });
    x.className = "jx";
    h.append(sub, x);
    h.style.display = "flex"; h.style.alignItems = "baseline";
    h.style.gap = "4px";
    const o = document.createElement("pre");
    o.textContent = "";
    m.append(h, o);
    document.body.append(m);
    let at = 0;
    const poll = () => {
      if (follow !== actFollow) return;
      fetch("/action-output?run=" + r.run + "&from=" + at)
        .then(x => x.ok ? x.json() : null).then(d => {
          if (!d || follow !== actFollow) return;
          if (d.text) {
            const end = o.scrollTop + o.clientHeight >= o.scrollHeight - 4;
            o.textContent += d.text;
            if (end) o.scrollTop = o.scrollHeight;
          }
          at = d.next;
          if (d.code === null) { setTimeout(poll, 1000); return; }
          // (ended: what it wrote last read once more)
          h.className = d.code ? "aerr" : "aok";
          sub.textContent = d.code ? " failed (exit " + d.code + ")"
            : " done";
          if (!o.textContent) o.textContent = "(no output)";
          fetch("/action-output?run=" + r.run + "&from=" + at)
            .then(x => x.ok ? x.json() : null)
            .then(e => { if (e && e.text) o.textContent += e.text; });
        }).catch(() => setTimeout(poll, 3000));
    };
    poll();
    return;
  }
  const h = document.createElement("div");
  h.className = r.ok ? "aok" : "aerr";
  h.textContent = r.ok ? "\u25b6 " + what : "\u2715 " + what + " failed";
  const sub = document.createElement("span");
  sub.className = "sub";
  sub.textContent = r.ok ? " started" : " (" + r.error + ")";
  h.append(sub);
  m.append(h);
  if (r.ok) setTimeout(() => m.remove(), 3000);
  else {
    const x = button("\u00d7", "Close", () => m.remove());
    x.className = "jx";
    h.append(x);
    if (r.output) {
      const o = document.createElement("pre");
      o.textContent = r.output;
      m.append(o);
    }
  }
  document.body.append(m);
}
function setup() {
  bgBase();
  customSections();
  sectionLayout();
  lazyJira();
  sections();
  dress();
  titleChips();
  reviewerAdders();
  barSetup();
  jumpMenu();
  document.querySelectorAll(".note").forEach(noteShow);
  // The date of the last update of a ticket, shown when it is folded
  document.querySelectorAll("details.l1").forEach(d => {
    const last = [...d.querySelectorAll(":scope > .line")]
      .map(l => l.textContent.match(/^\s*Last:\s*(.*)$/)).find(x => x);
    // (not when its dates are a chip)
    if (!last || d.querySelector(":scope > summary .cdates")) return;
    const f = document.createElement("span");
    f.className = "fdate"; f.textContent = "  (" + last[1].trim() + ")";
    d.querySelector(":scope > summary").append(f);
  });
  // An entry of a report file shows its text when clicked
  document.querySelectorAll(".line").forEach(line => {
    const m = line.textContent.trim().match(/^(\S+ \S+)  \S+: /);
    if (!m || !inPart(line, "Files:")) return;
    line.classList.add("gline");
    line.title = "Click to show the entry";
    line.onclick = e => {
      if (e.target.closest(".redev, a")) return;
      reportToggle(line, m[1]);
    };
  });
  // A JIRA comment shows its whole text in a window when clicked
  document.querySelectorAll(".line").forEach(line => {
    const m = line.textContent.trim().match(/^(\S+ \S+)\s+([^:]+): comment: /);
    if (!m || !inPart(line, "Jira:")) return;
    const k = line.closest("details.l1")?.querySelector(":scope > .note")
      ?.dataset.key;
    if (!k) return;
    line.classList.add("gline");
    line.title = "Click to show the whole comment";
    line.onclick = e => {
      if (e.target.closest(".redev, a, button")) return;
      jiraComment(k, m[1]);
    };
  });
  // A Gerrit message shows its text and inline comments when clicked
  document.querySelectorAll(".line").forEach(line => {
    const m = line.textContent.trim().match(
      /^(\S+ \S+) +(\d+) (?:([^:]+): )?/);
    const rest = m ? line.textContent.trim().slice(m[0].length) : "";
    if (!m || /^(push|merged)/.test(rest)) return;
    line.classList.add("gline");
    psChip(line);
    line.title = "Click to show the message and its comments";
    line.onclick = e => {
      if (e.target.closest(".redev, a")) return;
      commentsToggle(line, m);
    };
  });
  // A star on the left of each ticket: on or off, the same for all its
  // cards (kept with the other marks of the page)
  const starShow = (b, k) => {
    const on = starred(k);
    b.textContent = on ? "\u2605" : "\u2606";
    b.classList.toggle("on", on);
    b.title = on ? "Starred: click to remove the star" : "Star " + k;
  };
  document.querySelectorAll("#content details.l1 > summary").forEach(s => {
    const k = s.parentElement.querySelector(":scope > .note")?.dataset.key;
    const tl = s.querySelector(":scope > a.tlink");
    if (!k || !tl || s.querySelector(":scope > .starbtn")) return;
    // (a span acting as a button: the chips put before the header's first
    // button stay after the title)
    const b = document.createElement("span");
    b.className = "starbtn";
    b.setAttribute("role", "button");
    b.tabIndex = 0;
    b.dataset.key = k;
    starShow(b, k);
    b.onclick = e => {
      e.preventDefault(); e.stopPropagation();
      saveCollapsed("STAR\u0001" + k, starred(k) ? null : "on");
      document.querySelectorAll(".starbtn").forEach(x => {
        if (x.dataset.key === k) starShow(x, k);
      });
      // (the side list made again: its star; the page made again when a
      // section shows its starred tickets only)
      delete document.getElementById("ritems").dataset.sec;
      navUpdate();
      if (Object.entries(STATE.collapsed || {}).some(([x, v]) =>
          x.startsWith("ST\u0001") && v === "on"))
        setTimeout(() => reload(), 400);
    };
    b.onkeydown = e => {
      if (e.key === "Enter" || e.key === " ") b.onclick(e);
    };
    tl.before(b);
  });
  // What is collapsed stays so, until a new event in it
  const col = STATE.collapsed || {};
  // A ticket's title opens its page in a new tab, its sign collapses it
  document.querySelectorAll("summary a.tlink").forEach(a => {
    a.onclick = e => {
      e.preventDefault();
      e.stopPropagation();
      window.open(a.href, "_blank");
    };
  });
  // A ticket blocking or waited for: its section on the page (its own,
  // else one of its changes), else its page in a new tab
  document.querySelectorAll("a.jump").forEach(a => {
    a.onclick = e => {
      e.preventDefault();
      e.stopPropagation();
      const k = a.dataset.key;
      const all = [...document.querySelectorAll("details.l1")].filter(d => {
        const n = d.querySelector(":scope > .note");
        return n && n.dataset.key === k && !d.contains(a);
      });
      const d = all.find(d => sumText(d.querySelector(":scope > summary"))
                                .includes(k + " - ")) || all[0];
      if (!d) {
        window.open(a.href, "_blank");
        return;
      }
      for (let p = d; p; p = p.parentElement.closest("details"))
        p.open = true;
      landOn(d, "start", true);
      d.classList.add("flash");
      setTimeout(() => d.classList.remove("flash"), 1500);
    };
  });
  document.querySelectorAll("details.fixed > summary").forEach(s => {
    s.onclick = e => {
      if (!e.target.closest("button, a")) e.preventDefault();
    };
  });
  document.querySelectorAll("details").forEach(d => {
    if (d.classList.contains("fixed")) { d.open = true; return; }
    const k = partKey(d);
    // (a JIRA part asked when shown: closed, unless left open)
    if (d.dataset.lazy && !d.classList.contains("tabsect")) {
      d.open = col[k] === "+open";
      d.addEventListener("toggle",
                         () => saveCollapsed(k, d.open ? "+open" : null));
      if (d.open) loadJira(d);
      return;
    }
    // A section as a tab: open; a tracked one marks what is new, "seen"
    // leaving it shown
    if (d.classList.contains("tabsect")) {
      d.open = true;
      if (!d.classList.contains("track")) return;
      if (!(k in col)) saveCollapsed(k, lastOther(d) || "0");
      const mark = (STATE.collapsed || {})[k] || "0";
      if (lastOther(d) <= mark) return;
      d.dataset.isnew = "1";
      d.querySelectorAll(".line").forEach(l => {
        const x = l.textContent.trim().match(/^\S+ \S+/);
        if (x && /^\d{4}-/.test(x[0]) && x[0] > mark)
          l.classList.add("newl");
      });
      d.querySelector(":scope > summary").append(button("\u2713 seen",
        "Mark it as seen, until something new", e => {
          e.preventDefault(); e.stopPropagation();
          saveCollapsed(k, lastOther(d) || "0");
          d.querySelectorAll(".newl")
            .forEach(l => l.classList.remove("newl"));
          delete d.dataset.isnew;
          d.closest("details.l1")?.querySelector(
            ":scope > .stabs > .stab.on .tnew")?.remove();
          e.target.remove();
        }));
      return;
    }
    // A tracked entry: folded until someone else adds something, its new
    // lines marked, folded again by "seen"
    if (d.classList.contains("track")) {
      if (!(k in col)) saveCollapsed(k, lastOther(d) || "0");
      const mark = (STATE.collapsed || {})[k] || "0";
      d.open = lastOther(d) > mark;
      d.querySelectorAll(".line").forEach(l => {
        const x = l.textContent.trim().match(/^\S+ \S+/);
        if (x && /^\d{4}-/.test(x[0]) && x[0] > mark)
          l.classList.add("newl");
      });
      const s = d.querySelector(":scope > summary");
      if (d.open) s.append(button("\u2713 seen", "Fold it until something "
        + "new", e => {
          e.preventDefault(); e.stopPropagation();
          saveCollapsed(k, lastOther(d) || "0");
          d.querySelectorAll(".newl")
            .forEach(l => l.classList.remove("newl"));
          d.open = false;
          e.target.remove();
        }));
      d.addEventListener("toggle", () => {
        if (!d.open) saveCollapsed(k, lastOther(d) || "0");
      });
      return;
    }
    // A part done (merged or ready to submit) is collapsed unless opened
    if (d.classList.contains("done")) {
      d.open = col[k] === "+open";
      d.addEventListener("toggle",
                         () => saveCollapsed(k, d.open ? "+open" : null));
      return;
    }
    if (k in col && lastEvent(d) <= col[k]) d.open = false;
    d.addEventListener("toggle",
                       () => saveCollapsed(k, d.open ? null : lastEvent(d)));
  });
  // Stop tracking a ticket or a change of the tracked sections
  document.querySelectorAll(".line").forEach(line => {
    const m = line.textContent.match(/^\s*Tracked:.*\[([^\]]+)\]\s*$/);
    if (!m) return;
    const stop = e => {
      e.preventDefault(); e.stopPropagation();
      post("/track", {key: m[1], tracked: false})
        .then(() => reload());
    };
    line.append(" ", button("stop tracking", "Stop tracking " + m[1], stop));
    // (in its title too, shown when it is folded)
    const sum = line.closest("details.l1")?.querySelector(":scope > summary");
    if (sum) {
      const b = button("✕ untrack", "Stop tracking " + m[1], stop);
      b.classList.add("sbtn");
      sum.append(b);
    }
  });
  // The filter by color of the sections with colored titles
  const names = {g: "ready", m: "waiting for Maloo", n: "not built yet",
                 y: "unresolved", r: "negative vote", f: "test failed"};
  sectionTools().forEach(sec => {
    const items = [...sec.querySelectorAll(":scope > details.l1[data-col]")];
    if (!items.length) return;
    const letter = Object.fromEntries(Object.entries(names)
      .map(([k, v]) => [v, k]));
    const chipsOf = d => [...d.querySelectorAll(":scope > summary .chips "
                                                + ".chip")]
      .map(c => c.textContent.trim());
    const pnl = chipPanel(items, [
      {label: "State", key: v => "F\u0001" + letter[v], hide: true,
       // (red for an enforced test failed, Maloo not voted yet: its own)
       values: d => [cardChips(d)[0] === "test failed" ? "test failed"
                     : names[d.dataset.col] || "not built yet"],
       order: (a, b) => "gmnyfr".indexOf(letter[a])
         - "gmnyfr".indexOf(letter[b])},
      // (my review: none yet, or on an older patch set)
      {label: "Me", key: v => "FR\u0001" + v, always: ["not reviewed by me",
                                                    "my review outdated"],
       values: d => {
         const cs = chipsOf(d), v = [];
         if (cs.includes("not reviewed by me")) v.push("not reviewed by me");
         if (cs.some(c => /^my review .*\(now ps\d+(?!, same code)/.test(c)))
           v.push("my review outdated");
         return v;
       }}], sumText(sec.querySelector(":scope > summary"))
      .replace(/^# /, "").replace(/ \(.*/, ""));
    // Sorted by date (as made) or by status, the most ready first
    const rank = {g: 0, m: 1, n: 2, y: 3, r: 4};
    const sk = "O" + sumText(sec.querySelector(":scope > summary"));
    const sort = document.createElement("select");
    [["date", "date"], ["status", "status"]]
      .forEach(([v, t]) => {
        const opt = document.createElement("option");
        opt.value = v; opt.textContent = t;
        sort.append(opt);
      });
    sort.value = col[sk] === "status" ? "status" : "date";
    const order = () => {
      const by = sort.value === "status"
        ? (a, b) => rank[a.dataset.col] - rank[b.dataset.col]
          || items.indexOf(a) - items.indexOf(b)
        : (a, b) => items.indexOf(a) - items.indexOf(b);
      const after = items[items.length - 1].nextSibling;
      [...items].sort(by).forEach(d => sec.insertBefore(d, after));
    };
    sort.onchange = () => {
      order();
      saveCollapsed(sk, sort.value === "status" ? "status" : null);
    };
    order();
    const sl = document.createElement("label");
    sl.className = "sortby";
    sl.onclick = e => e.stopPropagation();
    sort.title = "By date, or by status: ready, waiting for Maloo, "
      + "unresolved, negative vote";
    sl.append("Sort by ", sort);
    sec.querySelector(":scope > summary").append(sl);
    if (pnl) sec.querySelector(":scope > summary").after(pnl);
  });
  // The todo list's sections: sorted by priority, creation or update (of
  // the JIRA ticket) or key, else as made (by last activity)
  if (!/[?&]report=/.test(location.search)) sectionTools().forEach(sec => {
    const sum = sec.querySelector(":scope > summary");
    const name = sumText(sum).replace(/^# /, "");
    if (/^To review/.test(name) || /^Ignored/.test(name)) return;
    const items = [...sec.querySelectorAll(":scope > details.l1")];
    if (items.length < 2) return;
    const PRIO = {blocker: 0, highest: 0, critical: 1, high: 1, major: 2,
                  medium: 3, normal: 3, minor: 4, low: 4, trivial: 5,
                  lowest: 5};
    const vals = new Map(items.map((d, i) => {
      const k = ticketKey(d) || "";
      const m = TICKETS[k] || ["", "", 0, 0];
      const sev = parseInt(m[1]) || 9;
      return [d, {i: i, key: k, prio: (PRIO[(m[0] || "").toLowerCase()]
                                        ?? 8) * 10 + sev,
                  created: m[2] || 0, updated: m[3] || 0}];
    }));
    const sk = "ST\u0001" + name;
    const sort = document.createElement("select");
    [["last", "last activity"], ["prio", "priority"],
     ["updated", "updated"], ["created", "created"],
     ["key", "ticket"]].forEach(([v, t]) => {
      const o = document.createElement("option");
      o.value = v; o.textContent = t; sort.append(o);
    });
    sort.value = (STATE.collapsed || {})[sk] || "last";
    const cmp = (a, b) => {
      const x = vals.get(a), y = vals.get(b), k = sort.value;
      const r = k === "prio" ? x.prio - y.prio
        : k === "updated" || k === "created" ? y[k] - x[k]
        : k === "key" ? x.key.localeCompare(y.key, undefined,
                                              {numeric: true})
        : 0;
      return r || x.i - y.i;
    };
    const order = () => {
      const anchor = sec.querySelector(":scope > details.l1")
        .previousElementSibling;
      [...items].sort(cmp).reverse().forEach(d => anchor.after(d));
    };
    sort.onchange = () => {
      order();
      saveCollapsed(sk, sort.value === "last" ? null : sort.value);
      delete document.getElementById("ritems").dataset.sec;
      navUpdate();
    };
    order();
    const lab = document.createElement("span");
    lab.className = "sortby";
    lab.append("Sort by ", sort);
    lab.onclick = e => e.stopPropagation();
    sum.append(lab);
  });
  // The report's tickets: sorted by what I did on them (their Recap line)
  sectionTools().forEach(sec => {
    const items = [...sec.querySelectorAll(":scope > details.l1")];
    const recap = d => {
      const rp = [...d.querySelectorAll(":scope > details")].find(x =>
        sumText(x.querySelector(":scope > summary")).trim() === "Recap:");
      const l = rp && rp.querySelector(":scope > .line");
      const t = l ? l.textContent : "";
      const num = re => +((t.match(re) || [])[1] || 0);
      return {ps: num(/(\d+) patch sets?/), days: num(/(\d+) days? worked/),
               res: num(/(\d+) comments? resolved/),
               com: num(/(\d+) comments? of mine/)
                 + num(/(\d+) comments? of others/)};
    };
    if (!items.length || !items.some(d => [...d.querySelectorAll(
        ":scope > details > summary")].some(s => s.textContent.trim()
                                             === "Recap:")))
      return;
    const vals = new Map(items.map((d, i) => [d, {...recap(d), i: i}]));
    const sk = "SR\u0001" + sumText(sec.querySelector(":scope > summary"));
    const sort = document.createElement("select");
    [["last", "last activity"], ["ps", "patch sets"], ["days", "days worked"],
     ["res", "comments resolved"], ["com", "comments"]].forEach(([v, t]) => {
      const o = document.createElement("option");
      o.value = v; o.textContent = t; sort.append(o);
    });
    sort.value = (STATE.collapsed || {})[sk] || "last";
    const order = () => {
      const k = sort.value;
      const anchor = sec.querySelector(":scope > details.l1")
        .previousElementSibling;
      [...items].sort((a, b) => k === "last"
        ? vals.get(a).i - vals.get(b).i
        : vals.get(b)[k] - vals.get(a)[k] || vals.get(a).i - vals.get(b).i)
        .reverse().forEach(d => anchor.after(d));
    };
    sort.onchange = () => {
      order();
      saveCollapsed(sk, sort.value === "last" ? null : sort.value);
    };
    order();
    const bar = document.createElement("div");
    bar.className = "fbar";
    bar.append("Sort by: ", sort);
    sec.querySelector(":scope > summary").after(bar);
  });
  // In each section with parts folded until something new (the tracked
  // entries, the JIRA parts of the tickets): all those shown (not hidden by
  // a filter) marked as seen, each folded until something new
  sectionTools().forEach(sec => {
    const parts = () => [...sec.querySelectorAll("details.track")]
      .filter(d => !d.closest('details.l1[style*="display: none"]'));
    if (!parts().length) return;
    const all = button("✓ Mark all as seen", "Fold every part shown "
      + "that is folded until something new, until something new happens "
      + "on it", e => {
        e.preventDefault(); e.stopPropagation();
        parts().forEach(d => {
          saveCollapsed(partKey(d), lastOther(d) || "0");
          d.querySelectorAll(".newl")
            .forEach(l => l.classList.remove("newl"));
          d.querySelector(":scope > summary").querySelectorAll("button")
            .forEach(x => {
              if (/seen$/.test(x.textContent)) x.remove();
            });
          if (!d.classList.contains("tabsect")) d.open = false;
          else {
            delete d.dataset.isnew;
            d.closest("details.l1")?.querySelectorAll(".stab .tnew")
              .forEach(x => { if (x.parentElement.sect === d) x.remove(); });
          }
        });
      });
    all.classList.add("sbtn");
    sec.querySelector(":scope > summary").append(all);
  });
  // The tracked ones and the patches not backported: a filter by why they
  // are there (their "Tracked:" or "Why:" line); the patches not
  // backported: a filter by the branches they are missing on
  sectionTools().forEach(sec => {
    const name = sumText(sec.querySelector(":scope > summary"))
      .replace(/^# /, "");
    if (name !== "Tracked" && name !== "Urgent"
        && !/^Not backported/.test(name)) return;
    const items = [...sec.querySelectorAll(":scope > details.l1")];
    const line = (d, re) => {
      const l = [...d.querySelectorAll(":scope > .line")]
        .find(l => re.test(l.textContent));
      return l ? l.textContent : "";
    };
    // (the choices of each section kept apart)
    const kp = name === "Tracked" ? "W\u0001" : name === "Urgent"
      ? "WU\u0001" : "WB\u0001";
    // (the tracked ones: their own panel of filters)
    // (the tracked ones: what my sections are made of, then out of the
    // page)
    if (name === "Tracked") {
      if (sec.dataset.pool) applySections(sec);
      return;
    }
    // (in the urgent ones, every reason offered, even with no entry)
    const groups = [{label: "Why", key: v => kp + v, hide: true,
      always: name === "Urgent" ? PCONF.urgent_whys : null, values: d => {
        const m = line(d, /^\s*(Tracked|Why):/).match(
          /(?:Tracked|Why):\s+(.*?)\s*(\[|$)/);
        return [m ? m[1] : "other"];
      }}];
    // (every backport branch offered, even with nothing to backport to it)
    if (/^Not backported/.test(name))
      groups.push({label: "Branches", key: v => "BR\u0001" + v, hide: true,
        always: PCONF.backport_branches, values: d => {
          const m = line(d, /^\s*Branches:/)
            .match(/Branches:\s+(.*?)\s*$/);
          return m ? m[1].split(/,\s*/) : ["other"];
        }});
    const pnl = chipPanel(items, groups, name.replace(/ \(.*/, ""));
    if (pnl) sec.querySelector(":scope > summary").after(pnl);
  });
  // The button to follow the backports of a component, in the title of the
  // patches not backported
  sectionTools().forEach(sec => {
    const sum = sec.querySelector(":scope > summary");
    if (!/^# Not backported/.test(sumText(sum))) return;
    const b = button("+ Add a component", "Also list the patches of a "
      + "component merged on master and not backported, whoever wrote "
      + "them", e => {
        e.preventDefault(); e.stopPropagation(); componentDialog();
      });
    b.classList.add("sbtn");
    sum.append(b);
  });
  // The sections of my tickets: filters by priority and by severity, as
  // in their Status lines (the same choice in each of them)
  const mine = ["Need my action",
                "Waiting for others", "Waiting for other tickets"];
  sectionTools().forEach(sec => {
    const name = sumText(sec.querySelector(":scope > summary"))
      .replace(/^# /, "");
    if (!mine.includes(name)) return;
    const items = [...sec.querySelectorAll(":scope > details.l1")];
    // (on its Priority line: "Priority:  <priority>, severity <severity>")
    const of = (d, what) => {
      const l = [...d.querySelectorAll(":scope > .line")]
        .find(l => /^\s*Priority:/.test(l.textContent));
      const m = l && l.textContent.match(what === "priority"
        ? /Priority:\s+([^,]+?)\s*(,|$)/ : /severity ([^,]+)/);
      return m ? m[1].trim() : "none";
    };
    // (the priorities by rank, the severities by number, "none" last)
    const RANK = {blocker: 0, highest: 0, critical: 1, high: 1, major: 2,
                  medium: 3, normal: 3, minor: 4, low: 4, trivial: 5};
    const rank = v => v === "none" ? 99 : RANK[v.toLowerCase()] ?? 50;
    const pnl = chipPanel(items, [
      {label: "Priority", key: v => "P\u0001" + v, hide: true,
       values: d => [of(d, "priority")],
       order: (a, b) => rank(a) - rank(b) || a.localeCompare(b)},
      {label: "Severity", key: v => "V\u0001" + v, hide: true,
       values: d => [of(d, "severity")],
       order: (a, b) => (a === "none") - (b === "none")
         || a.localeCompare(b)}], name);
    if (pnl) sec.querySelector(":scope > summary").after(pnl);
  });
  // The sections with no panel of filters yet: one, for the more filters
  // and the search
  sectionTools().forEach(sec => {
    const sum = sec.querySelector(":scope > summary");
    if (sum.nextElementSibling?.classList.contains("tfp")) return;
    const pnl = chipPanel(secCards(sec), [], sfName(sec), sec);
    if (pnl) sum.after(pnl);
  });
  // A ticket waiting for the changes of others, set by hand in a dialog,
  // with the guesses from its links and directories as buttons
  document.querySelectorAll(".bbtn").forEach(b => {
    const k = b.dataset.key, r = (STATE.backports || {})[k];
    b.textContent = r ? "\ud83d\udd17 waits for "
      + r.map(w => w.of).join(", ") : "\ud83d\udd17";
    b.title = "Set the tickets " + k + " waits for, and the branches";
    b.onclick = e => {
      e.preventDefault(); e.stopPropagation();
      backportDialog(b, k, r);
    };
  });
  // Snooze a ticket (until something new happens) or mute it (for good),
  // each with its button, or consider it again
  const itk = STATE.ignored_tickets || {};
  // Update one ticket alone
  document.querySelectorAll(".rbtn").forEach(b => {
    b.onclick = e => {
      e.preventDefault(); e.stopPropagation();
      busy(true);
      post("/refresh-ticket", {key: b.dataset.key})
        .then(() => { COMPARE = true; return reload(); })
        .finally(() => busy(false));
    };
  });
  // Copy the ticket's name
  document.querySelectorAll(".cpbtn").forEach(b => {
    b.onclick = e => {
      e.preventDefault(); e.stopPropagation();
      copyText(b.dataset.key, () => {
        b.textContent = "\u2713";
        setTimeout(() => { b.textContent = "\u29c9"; }, 1000);
      });
    };
  });
  document.querySelectorAll(".tbtn:not(.bbtn)").forEach(b => {
    const k = b.dataset.key, on = !(k in itk);
    // (ignored as MODE, or considered again: undone from the message
    // after it, back to how it was)
    const was = (itk[k] || {}).mode;
    const ign = (ignored, mode) => post("/ignore-ticket",
                                        {key: k, ignored, mode})
      .then(r => { STATE.ignored_tickets = r.ignored_tickets; reload(); });
    const send = mode => {
      UNDO = on ? {what: mode === "snooze" ? "Snoozed" : "Muted",
                   cancel: mode,
                   f: () => ign(false, "")}
        : {what: "Considered again",
           cancel: "consider again",
           f: () => ign(true, was)};
      return ign(on, mode);
    };
    const click = f => e => {
      e.preventDefault(); e.stopPropagation(); f();
    };
    // Handled: what came before now asks nothing, or again
    const hd = k in (STATE.handled || {});
    const h = document.createElement("button");
    h.className = "tbtn";
    h.textContent = hd ? "↺✓" : "✓";
    h.title = hd ? "No longer handled: its events ask something again"
      : "Handled: its events until now ask nothing of me (new ones will)";
    const handled = v => post("/handled", {key: k, handled: v})
      .then(r => { STATE.handled = r.handled; reload(); });
    h.onclick = click(() => {
      UNDO = {what: hd ? "No longer handled" : "Marked as handled",
              cancel: hd ? "not handled" : "handled",
              f: () => handled(hd)};
      return handled(!hd);
    });
    b.before(h);
    // (marked: said in its header and in a line of its own, each with a
    // way to remove the mark)
    if (hd) {
      h.className = "tbtn hdon";
      h.textContent = "\u2713 handled \u00d7";
      h.title = "Remove the handled mark: its events ask something again";
      const card = b.closest("details.l1");
      const hl = card && [...card.querySelectorAll(":scope > .line")]
        .find(l => /^\s*Handled:/.test(l.textContent));
      if (hl && !hl.querySelector(".hrm")) {
        hl.classList.add("hline");
        const r = document.createElement("button");
        r.className = "hrm";
        r.textContent = "Remove the mark";
        r.title = h.title;
        r.onclick = h.onclick;
        hl.append(r);
      }
    }
    if (!on) {
      b.textContent = "\u21ba";
      b.title = "Consider " + k + " again";
      b.onclick = click(() => send(""));
      // The other way of ignoring it: snoozed to muted, or muted to snoozed
      const muted = (itk[k] || {}).mode === "mute";
      const o = document.createElement("button");
      o.className = "tbtn";
      o.textContent = muted ? "\ud83d\udca4" : "\ud83d\udd07";
      o.title = muted
        ? "Snooze " + k + " instead: ignored until something new happens"
        : "Mute " + k + " instead: ignored for good, until considered again";
      o.onclick = click(() => {
        UNDO = {what: muted ? "Snoozed instead" : "Muted instead",
                cancel: muted ? "snooze instead" : "mute instead",
                f: () => ign(true, muted ? "mute" : "snooze")};
        return ign(true, muted ? "snooze" : "mute");
      });
      b.after(o);
      return;
    }
    b.textContent = "\ud83d\udca4";
    b.title = "Snooze " + k + ": ignored until something new happens on it";
    b.onclick = click(() => send("snooze"));
    const m = document.createElement("button");
    m.className = "tbtn";
    m.textContent = "\ud83d\udd07";
    m.title = "Mute " + k + ": ignored for good, until considered again";
    m.onclick = click(() => send("mute"));
    b.after(m);
  });
  const ignored = new Set(STATE.ignored);
  // The unresolved comments of a Status line: shown when clicked, ignored
  // with the button after them
  document.querySelectorAll(".line, .sline").forEach(line => {
    if (!/^\s*Status:/.test(line.textContent)) return;
    // (the innermost span saying how many)
    const d = [...line.querySelectorAll("span:not(.val):not(.lbl)")]
      .filter(x => /\d+ unresolved comment/.test(x.textContent)).pop();
    const num = statusNum(line);
    if (!d || !num) return;
    d.classList.add("unres");
    d.title = "Click to show the unresolved comments";
    d.onclick = e => {
      e.preventDefault(); e.stopPropagation();
      unresolvedToggle(line, num);
    };
    const k = ignKey(line), on = !ignored.has(k);
    d.classList.toggle("ignored", !on);
    const b = button(on ? "\u2298" : "\u21ba", on
      ? "Ignore these unresolved comments (no longer a reason to act)"
      : "Consider these unresolved comments again", e => {
        e.preventDefault(); e.stopPropagation();
        post("/ignore", {key: k, ignored: on}).then(() => {
          STATE.ignored = STATE.ignored.filter(x => x !== k);
          if (on) STATE.ignored.push(k);
          reload();
        });
      });
    d.after(b);
  });
  // An old base a change no longer applies on: ignored with the button
  // after it (that base patch set no longer a reason to act)
  document.querySelectorAll(".line, .sline").forEach(line => {
    if (!/^\s*Status:/.test(line.textContent)) return;
    const d = [...line.querySelectorAll("span:not(.val):not(.lbl)")]
      .filter(x => /based on \d+ ps\d+ .*(to rebase|check)/
              .test(x.textContent))
      .pop();
    const num = statusNum(line);
    const n = line.closest("details.l1")?.querySelector(":scope > .note");
    if (!d || !num || !n) return;
    const m = d.textContent.match(/based on (\d+) ps(\d+)/);
    const k = n.dataset.key + "|" + num + " based on " + m[1] + " ps" + m[2];
    const on = !ignored.has(k);
    d.classList.toggle("ignored", !on);
    const b = button(on ? "\u2298" : "\u21ba", on
      ? "Ignore this old base (no longer a reason to act)"
      : "Consider this old base again", e => {
        e.preventDefault(); e.stopPropagation();
        post("/ignore", {key: k, ignored: on}).then(() => {
          STATE.ignored = STATE.ignored.filter(x => x !== k);
          if (on) STATE.ignored.push(k);
          reload();
        });
      });
    d.after(b);
  });
  document.querySelectorAll(".line").forEach(line => {
    if (isReason(line)) reasonLinks(line);
  });
  // A ticket to start: a click shows its JIRA part, where its status
  // can be changed
  document.querySelectorAll("a.reason").forEach(a => {
    if (!/, nothing in review: to start$/.test(a.textContent.trim())) return;
    a.title = "Show its JIRA status, to change it";
    a.onclick = e => {
      e.preventDefault(); e.stopPropagation();
      const t = a.closest("details.l1");
      const c = t && t.querySelector(".jstatus");
      if (!c) return;
      const x = t.querySelector(":scope > details.sect[data-name=Jira]");
      if (x) selectTab(x, false);
      jumpTo(c);
    };
  });
  // The urgent changes as the other cards: the sections their ticket is
  // in as chips going to it there; of a change alone (no card of its
  // ticket elsewhere), its branch and state as chips (their lines hidden)
  document.querySelectorAll("details.l0").forEach(sec => {
    if (sumText(sec.querySelector(":scope > summary")) !== "# Urgent")
      return;
    sec.querySelectorAll(":scope > details.l1").forEach(d => {
      const sum = d.querySelector(":scope > summary");
      const key = sumText(sum).replace(/^#+ /, "").replace("\u29c9", "")
        .split(" ")[0];
      let chips = sum.querySelector(".chips");
      if (!chips) {
        chips = document.createElement("span");
        chips.className = "chips";
        sum.append(chips);
      }
      const lineOf = re => [...d.querySelectorAll(":scope > .line")]
        .find(l => re.test(l.textContent));
      const chip = (text, cls, f, title) => {
        const c = document.createElement("span");
        c.className = "chip" + (cls ? " " + cls : "");
        c.textContent = text;
        if (title) c.title = title;
        if (f) {
          c.classList.add("jmp");
          c.onclick = e => { e.preventDefault(); e.stopPropagation(); f(); };
        }
        chips.append(c);
      };
      const go = name => chip("\u2192 " + name, "cblu", () => {
        const s = [...document.querySelectorAll("details.l0")].find(x =>
          sumText(x.querySelector(":scope > summary"))
            .replace(/^# /, "") === name);
        const t = s && [...s.querySelectorAll("details.l1")].find(x =>
          sumText(x.querySelector(":scope > summary"))
            .replace(/^#+ /, "").replace("\u29c9", "")
            .split(" ")[0] === key);
        if (t) { t.style.display = ""; showTicket(t); }
      }, "Show " + key + " in " + name);
      const il = lineOf(/^\s*In:/);
      if (il) {
        il.textContent.replace(/^\s*In:\s*/, "").trim().split(", ")
          .filter(x => x).forEach(go);
        il.classList.add("hid");
        return;
      }
      const bl = lineOf(/^\s*Branch:/);
      if (bl) {
        chip(bl.textContent.replace(/^\s*Branch:\s*/, "").trim(), "cbr");
        bl.classList.add("hid");
      }
      const sl = lineOf(/^\s*Status:/);
      if (sl && !sl.classList.contains("hid")) {
        const m = sl.textContent.replace(/^\s*Status:\s*/, "").trim()
          .match(/^(?:\[([^\]]+)\]\s*)?([\s\S]*)$/);
        (m[2] || "").split(/;\s*/).filter(x => x).forEach(x => {
          chip(x, /(^|\s)-\d/.test(x) ? "cred"
               : /^[1-9]\d* unresolved/.test(x) ? "cyel"
               : /^(merged|ready)|Verified \+1|\+1 .*\+1/.test(x) ? "cgrn"
               : "");
        });
        (m[1] ? m[1].split(", ") : []).forEach(go);
        sl.classList.add("hid");
      }
    });
  });
  document.querySelectorAll(".line, .sline").forEach(line => {
    if (/^\s*Status:/.test(line.textContent) || isReason(line)) return;
    const d = line.querySelector('span[style*="#c62828"]');
    if (!d) return;
    line.classList.add("redline");
    d.classList.add("redev");
    d.title = "Click to ignore this, or to consider it again";
    line.classList.toggle("ignored", ignored.has(ignKey(line)));
    d.onclick = e => {
      e.preventDefault(); e.stopPropagation();
      if (line.classList.contains("ignbusy")) return;
      const on = !line.classList.contains("ignored");
      const k = ignKey(line);
      const tk = k.split("|")[0];
      // (said in the message after it: the event, short)
      const ev = k.slice(tk.length + 1).replace(/\s+/g, " ");
      const said = ev.length > 70 ? ev.slice(0, 70) + "\u2026" : ev;
      // (ignored or considered again, then the page made again; the
      // message after it, in the corner, saying it with a Cancel doing the
      // other, and so on)
      const toggle = v => post("/ignore", {key: k, ignored: v}).then(() => {
        STATE.ignored = STATE.ignored.filter(x => x !== k);
        if (v) STATE.ignored.push(k);
        ACTED = tk;
        return reload();
      });
      const undo = v => ({
        head: (v ? "Ignored on " : "Considered again on ") + tk + ": "
          + said,
        cancel: v ? "ignore" : "consider again",
        f: () => { UNDO = undo(!v); return toggle(!v); }});
      // (under way: said on the event at once)
      // (by its style: its text, which makes its key, unchanged)
      line.classList.add("ignbusy");
      d.dataset.wait = on ? " ignoring\u2026" : " considering again\u2026";
      UNDO = undo(on);
      toggle(on).catch(() => {
        line.classList.remove("ignbusy"); UNDO = null;
      });
    };
  });
  document.querySelectorAll("details.l1").forEach(ignUpdate);
  document.querySelectorAll("details.rbox").forEach(reasonColumns);
  changeLinks();
  // The ticket of the JIRA part of an activity: a link to its JIRA page
  document.querySelectorAll("details.l1 details > summary").forEach(s => {
    const m = sumText(s).match(/^\s*Jira: ([A-Z][A-Z0-9_]*-\d+)/);
    if (!m || s.querySelector("a.jkey")) return;
    const u = [...s.closest("details.l1").querySelectorAll(
      ":scope > .line a[href]")].find(a => /\/browse\//.test(a.href));
    if (!u) return;
    const w = [...s.childNodes].find(n => n.nodeType === 3
                                     && n.textContent.includes(m[1]));
    if (!w) return;
    const i = w.textContent.indexOf(m[1]);
    const a = document.createElement("a");
    a.className = "jkey"; a.href = u.href; a.target = "_blank";
    a.textContent = m[1]; a.title = "Open " + m[1] + " in JIRA";
    a.onclick = e => e.stopPropagation();
    const rest = w.splitText(i);
    rest.textContent = rest.textContent.slice(m[1].length);
    rest.before(a);
  });
  reasonBranches();
  collapsedReasons();
  // (once the reasons are in their columns, which it reads)
  showChanges();
  sectionBadges();
  tabs();
  malooLinks();
  // (once the reasons are in their boxes, where the changes' are)
  actionButtons();
}
// Maloo's vote in the Status line of a change (0: not voted yet), going to
// its results (of its current patch set)
function malooLinks() {
  // (the vote in the text nodes of EL made a link to URL)
  const link = (el, url) => {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const hits = [];
    let t;
    while ((t = w.nextNode()))
      if (/[+\-\u2212]?\d+ Maloo\b/.test(t.textContent)) hits.push(t);
    hits.forEach(t => {
      const m = t.textContent.match(/[+\-\u2212]?\d+ Maloo\b/);
      const rest = t.splitText(m.index);
      rest.splitText(m[0].length);
      const a = document.createElement("a");
      a.className = "mlink"; a.href = url; a.target = "_blank";
      a.title = "Maloo's results of this change";
      a.textContent = rest.textContent;
      a.onclick = e => e.stopPropagation();
      rest.replaceWith(a);
    });
  };
  // (the change of a Status line: of the panel it is in, else of the
  // change's card; a card not dressed, in Ignored: its Gerrit link)
  const numOf = l => {
    const d = l.closest("details.chg, details.l1");
    return d?.classList.contains("chg")
      ? d.querySelector(":scope > summary .chgnum")?.dataset.n
      : ((d?.querySelector(":scope > summary .chip.cchg")?.textContent
          || "").match(/(\d+)\s*$/) || [])[1]
        || ((d && ticketKey(d)) || "").replace(/^change:/, "");
  };
  const urlOf = l => {
    const num = numOf(l);
    return num && (CHANGES[num] || [])[4];
  };
  // The Status lines: of the cards, and of the changes in a ticket's card
  document.querySelectorAll("#content .line, #content .sline").forEach(l => {
    if (!/^\s*Status:/.test(l.textContent) || l.querySelector(".mlink"))
      return;
    const url = urlOf(l);
    if (url) link(l, url);
  });
  // The chips of a ticket's title saying a branch's vote ("b2_15 -1
  // Maloo"): the vote to the results, the rest of the chip to its line
  document.querySelectorAll("#content .chips .chip.jmp").forEach(c => {
    if (!c.sline || c.querySelector(".mlink")) return;
    const url = urlOf(c.sline);
    if (url) link(c, url);
  });
  // The reasons about Maloo (its vote, a test failed) of a change: its
  // results after them (the reasons being links to their events)
  document.querySelectorAll("#content .rgrp, #content .crgrp").forEach(g => {
    const n = (g.querySelector(".rchip, .crnum")?.textContent || "").trim();
    const url = (CHANGES[n] || [])[4];
    if (!url || g.querySelector(".mres")
        || !/Maloo|enforced test failed/.test(g.textContent)) return;
    const a = document.createElement("a");
    a.className = "mres"; a.href = url; a.target = "_blank";
    a.textContent = "Maloo results \u2197";
    a.title = "Maloo's results of " + n;
    a.onclick = e => e.stopPropagation();
    g.append(a);
  });
}
// A ticket's JIRA page as a chip after its title (its Jira line hidden);
// a patch's changes on every branch (its Change-Id on Gerrit) as a chip
// after its subject
function titleChips() {
  const mk = (text, href, title) => {
    const a = document.createElement("a");
    a.className = "tchip"; a.textContent = text; a.href = href;
    a.target = "_blank"; a.title = title;
    a.onclick = e => e.stopPropagation();
    return a;
  };
  // (the JIRA page of each project, from the tickets with a Jira line: for
  // the cards with none, of changes)
  const base = {};
  document.querySelectorAll("details.l1 > .line.kv").forEach(l => {
    const m = /^\s*Jira:/.test(l.textContent) && (l.querySelector("a[href]")
      ?.href || "").match(/^(.*\/browse\/)([A-Z][A-Z0-9]*)-\d+$/);
    if (m) base[m[2]] = m[1];
  });
  document.querySelectorAll("details.l1").forEach(d => {
    const s = d.querySelector(":scope > summary");
    if (s.querySelector(":scope > .tchip")) return;
    const l = [...d.querySelectorAll(":scope > .line.kv")]
      .find(l => /^\s*Jira:/.test(l.textContent));
    const key = d.querySelector(":scope > .note")?.dataset.key || "";
    const p = key.match(/^([A-Z][A-Z0-9]*)-\d+$/);
    const u = l?.querySelector("a[href]")
      || (p && base[p[1]] && {href: base[p[1]] + key});
    // (a change's card: its title to it on Gerrit, even with no ticket)
    const tl = s.querySelector("a.tlink");
    // (its change: by its chip, else its one Gerrit link, as in Urgent:
    // a change's entry, not a ticket's)
    const gl = [...new Set([...d.querySelectorAll(":scope > details a[href]")]
      .map(a => (a.href.match(/\/\+\/(\d+)\/?$/) || [])[1]).filter(n => n))];
    const cn = changeOf(d) || (d.closest("details.l0")?.querySelector(
      ":scope > summary")?.textContent.includes("Urgent") && gl.length === 1
      ? gl[0] : "");
    const chg = CHANGES[cn];
    const dash = tl && /[?&]ticket=/.test(tl.getAttribute("href") || "")
      ? tl.getAttribute("href") : "";
    if (tl && chg && chg[1]) {
      tl.href = chg[1];
      tl.target = "_blank";
      tl.title = "Open " + cn + " on Gerrit";
    }
    // (a change's card: its commit, in a window, after its other chips)
    const commit = () => {
      if (!tl || !chg) return;
      const cm = mk("Commit", "#", "Show the commit message and the files "
                    + "of " + cn);
      cm.removeAttribute("target");
      cm.onclick = e => {
        e.preventDefault(); e.stopPropagation(); commitDialog(cn);
      };
      const last = [...s.querySelectorAll(":scope > .tchip")].pop();
      const at = s.querySelector(":scope > button, :scope > .nflag");
      if (last) last.after(cm);
      else if (at) at.before(cm);
      else s.append(cm);
    };
    if (!u) { commit(); return; }
    if (l) l.classList.add("hid");
    // (right after the title, before its buttons; the title going to
    // what the card is: a change's to it on Gerrit, its ticket to JIRA by
    // a chip; a ticket's to JIRA; the chip "\u2197" to the ticket alone,
    // in a new tab)
    const at = s.querySelector(":scope > button, :scope > .nflag");
    let c;
    if (tl && chg && chg[1]) {
      c = mk("Jira \u2197", u.href, "Open its ticket in JIRA");
      if (at) at.before(c); else s.append(c);
      if (dash) {
        const a = mk("\u2197", dash,
                     "Open its ticket alone in the dashboard, in a new tab");
        c.after(a);
        c = a;
      }
    } else {
      if (dash) {
        c = mk("\u2197", dash, "Open it alone in the dashboard, in a new tab");
        tl.href = u.href;
        tl.title = "Open it in JIRA";
      } else c = mk("Jira \u2197", u.href, "Open it in JIRA");
      if (at) at.before(c); else s.append(c);
    }
    // (its description, in a window)
    const k = d.querySelector(":scope > .note")?.dataset.key;
    if (k) {
      const ds = mk("Description", "#", "Show its description");
      ds.removeAttribute("target");
      ds.onclick = e => {
        e.preventDefault(); e.stopPropagation(); jiraComment(k, null);
      };
      c.after(ds);
    }
    commit();
  });
  document.querySelectorAll("details.l1 details").forEach(p => {
    const s = p.querySelector(":scope > summary");
    if (!s || s.querySelector(":scope > .tchip")
        || p.classList.contains("chg") || p.classList.contains("sect"))
      return;
    const nums = [...p.querySelectorAll(":scope > details.chg > summary "
                                        + ".chgnum")].map(a => a.dataset.n);
    const c = nums.map(n => CHANGES[n]).find(c => c && c[3] && c[1]);
    if (!c) return;
    const href = new URL(c[1]).origin + "/q/" + encodeURIComponent(c[3]);
    s.append(mk("Gerrit \u2197", href, "Its changes on every branch ("
                + c[3] + ")"));
  });
}
// The sections of the todo list: in the order set (the others after them,
// as made), those hidden left out; all their names kept for the settings
let ALL_SECTIONS = [];
const secName = d => sumText(d.querySelector(":scope > summary"))
  .replace(/^# /, "").trim();
function sectionLayout() {
  const st = STATE.settings || {};
  const order = st.sections_order || [], hidden = st.sections_hidden || [];
  const secs = [...document.querySelectorAll("#content > details.l0")];
  // (not the tracked one: what my sections are made of)
  ALL_SECTIONS = [...new Set(order.concat(secs.map(secName)))]
    .filter(n => n !== "Tracked");
  if (/[?&](report|ticket|section)=/.test(location.search)) return;
  const rank = d => {
    const i = order.indexOf(secName(d));
    return i < 0 ? order.length : i;
  };
  const sorted = secs.map((d, i) => [d, i])
    .sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(x => x[0]);
  // (in place of the last one: what comes after them stays after them)
  const end = document.createComment("");
  secs[secs.length - 1]?.after(end);
  sorted.forEach(d => {
    if (hidden.includes(secName(d))) d.remove();
    else end.before(d);
  });
  end.remove();
}
// The text of a JIRA comment as HTML: escaped, its {noformat} and {code}
// blocks as such, its links and mentions
function jiraHtml(t) {
  const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const inline = s => esc(s)
    .replace(/\[~([^\]]+)\]/g, '<b>@$1</b>')
    .replace(/@\[([^|\]]+)\|[^\]]+\]/g, '<b>@$1</b>')
    .replace(/\[([^|\]\n]+)\|(https?:[^\]\s]+)\]/g,
             '<a href="$2" target="_blank">$1</a>')
    .replace(/(^|[\s(])(https?:\/\/[^\s<)\]]+)/g,
             '$1<a href="$2" target="_blank">$2</a>')
    .replace(/\{\{([^}]+)\}\}/g, "<code>$1</code>")
    .replace(/(^|\s)\*([^*\n]+)\*(?=\s|$|[.,;:])/g, "$1<b>$2</b>")
    // (the Markdown of the Cloud JIRA)
    .replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>")
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/^#{1,6} (.*)$/gm, '<b class="jh">$1</b>');
  return t.split(/(\{(?:noformat|code)[^}]*\}[\s\S]*?\{(?:noformat|code)\}|```[\s\S]*?```)/)
    .map(p => {
      const m = p.match(/^\{(noformat|code)[^}]*\}([\s\S]*?)\{\1\}$/)
        || p.match(/^```()[^\n]*\n?([\s\S]*?)```$/);
      return m ? "<pre>" + esc(m[2].replace(/^\n|\n$/g, "")) + "</pre>"
        : '<div class="jtext">' + inline(p) + "</div>";
    }).join("");
}
// The commit of the change N in a window (asked to Gerrit): its message
// and its files, each in a tab
function commitDialog(n) {
  const dlg = document.createElement("dialog");
  dlg.className = "jdlg cmdlg";
  const head = document.createElement("div");
  head.className = "jhead";
  const t = document.createElement("span");
  t.className = "jwho";
  t.textContent = n + " \u00b7 " + ((CHANGES[n] || [])[0] || "");
  const x = button("\u00d7", "Close", () => dlg.close());
  x.className = "jx";
  head.append(t, x);
  const tabs = document.createElement("div");
  tabs.className = "cmtabs";
  const body = document.createElement("div");
  body.className = "jbody";
  body.textContent = "\u2026";
  dlg.append(head, tabs, body);
  dlg.addEventListener("close", () => dlg.remove());
  dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });
  document.body.append(dlg);
  dlg.showModal();
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  fetch("/commit?change=" + encodeURIComponent(n))
    .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(c => {
      // The message: its subject, then the rest as written
      const lines = c.message.replace(/\n+$/, "").split("\n");
      const msg = el("div", "cmmsg");
      msg.append(el("div", "cmsubj", lines[0]),
                 el("pre", "", lines.slice(1).join("\n")
                    .replace(/^\n+/, "")));
      // The files: status, path (its name in bold), +/- and a bar
      const fs = Object.entries(c.files);
      const top = Math.max(1, ...fs.map(([, v]) => v[0] + v[1]));
      const files = el("div", "cmfiles");
      const ins = fs.reduce((s, [, v]) => s + v[0], 0);
      const del = fs.reduce((s, [, v]) => s + v[1], 0);
      const fh = el("div", "cmfh", fs.length + " files ");
      fh.append(el("span", "cmins", "+" + ins), " ",
                el("span", "cmdel", "\u2212" + del));
      files.append(fh);
      fs.forEach(([f, [i, d, st]]) => {
        const r = el("div", "cmf");
        const at = f.lastIndexOf("/") + 1;
        const p = el("span", "cmpath", f.slice(0, at));
        p.append(el("b", "", f.slice(at)));
        p.title = f;
        const bar = el("span", "cmbar");
        const bi = el("span", "cmbi"), bd = el("span", "cmbd");
        bi.style.width = Math.round(60 * i / top) + "px";
        bd.style.width = Math.round(60 * d / top) + "px";
        bar.append(bi, bd);
        const cnt = el("span", "cmn");
        cnt.append(el("span", "cmins", "+" + i), " ",
                   el("span", "cmdel", "\u2212" + d));
        r.append(el("span", "cmst cmst" + st, st), p, cnt, bar);
        files.append(r);
      });
      const show = (which, b) => {
        tabs.querySelectorAll("button").forEach(x =>
          x.classList.toggle("sel", x === b));
        body.replaceChildren(which);
      };
      const bm = button("Message", "The commit message", () => show(msg, bm));
      const bf = button("Files (" + fs.length + ")", "The files it changes",
                        () => show(files, bf));
      tabs.append(bm, bf, el("span", "cmps", "patch set " + c.patch_set
                                + " \u00b7 Gerrit"));
      show(msg, bm);
    })
    .catch(() => { body.textContent = "Gerrit did not answer."; });
}
// A JIRA text, whole, in a window: a comment (by its ticket K and DATE),
// else the ticket's description (asked to JIRA)
function jiraComment(k, date) {
  const dlg = document.createElement("dialog");
  dlg.className = "jdlg";
  const head = document.createElement("div");
  head.className = "jhead";
  const body = document.createElement("div");
  body.className = "jbody";
  const x = button("\u00d7", "Close", () => dlg.close());
  x.className = "jx";
  dlg.append(head, body);
  dlg.addEventListener("close", () => dlg.remove());
  // (closed by a click out of it)
  dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });
  document.body.append(dlg);
  dlg.showModal();
  const q = "ticket=" + encodeURIComponent(k);
  // (the dates of the comments of the ticket, oldest first: the
  // description before them, browsed with the buttons or the arrows)
  let dates = null, cur = date;
  const step = d => {
    if (!dates) return;
    const i = cur ? dates.indexOf(cur) : -1;
    const j = i + d;
    if (j < -1 || j >= dates.length) return;
    load(j < 0 ? null : dates[j]);
  };
  dlg.addEventListener("keydown", e => {
    if (e.target.closest("textarea, input")) return;
    if (e.key === "ArrowLeft") { e.preventDefault(); step(-1); }
    if (e.key === "ArrowRight") { e.preventDefault(); step(1); }
  });
  const load = d => {
    cur = d;
    head.replaceChildren();
    dlg.querySelectorAll(":scope > :not(.jhead):not(.jbody)")
      .forEach(e => e.remove());
    body.textContent = "\u2026";
    const one = d ? fetch("/jira-comment?" + q + "&date="
                          + encodeURIComponent(d)).then(r => r.json())
      : fetch("/jira-description?" + q).then(r => r.json());
    const all = dates ? Promise.resolve({dates})
      : fetch("/jira-comment?" + q).then(r => r.json());
    Promise.all([one, all]).then(([r, l]) => {
      if (cur !== d) return;
      dates = l.dates || [];
      // (the place among them, and the buttons to the others)
      const i = d ? dates.indexOf(d) : -1;
      const nav = document.createElement("span");
      nav.className = "jnav";
      const prev = button("\u2039", "The comment before (\u2190)",
                          () => step(-1));
      const next = button("\u203a", "The comment after (\u2192)",
                          () => step(1));
      prev.disabled = i < 0;
      next.disabled = i >= dates.length - 1;
      const pos = document.createElement("span");
      pos.className = "jpos";
      pos.textContent = d ? (i + 1) + " / " + dates.length
        : "description";
      nav.append(prev, pos, next);
      head.append(nav);
      const t = document.createElement("span");
      t.className = "jwho";
      t.textContent = (d ? "" : "Description \u00b7 ") + (r.author || "")
        + " \u00b7 " + k + " \u00b7 " + (d || r.date || "");
      head.append(t);
      if (r.url) {
        const a = document.createElement("a");
        a.className = "tchip"; a.href = r.url; a.target = "_blank";
        a.textContent = "Jira \u2197"; a.title = "Open it in JIRA";
        head.append(a);
      }
      // (a comment: answered from here)
      if (d && r.found) {
        const rp = document.createElement("button");
        rp.className = "jreply"; rp.textContent = "Reply";
        rp.title = "Answer it in a new comment" + (r.mention
          ? " mentioning " + (r.author || "its author") : "");
        rp.onclick = () => {
          rp.disabled = true;
          const box = document.createElement("div");
          dlg.append(box);
          // (not mentioning me)
          commentComposer(box, k, {parent: r.id, mention:
                                     (STATE.me || []).includes(r.author)
                                     ? "" : r.mention,
                                   close: () => dlg.close()});
          box.scrollIntoView({block: "nearest"});
        };
        head.append(rp);
      }
      head.append(x);
      if (!r.found) {
        body.textContent = r.error ? "Cannot get it: " + r.error
          : "Not found: refresh to get it.";
        return;
      }
      body.innerHTML = jiraHtml(r.body);
      body.scrollTop = 0;
    }).catch(e => { body.textContent = "Cannot get it: " + e; });
  };
  load(date);
}
// The reasons naming tickets on branches ("waits for LU-1 on b2_15,
// LU-1 on b2_16: ..."): each ticket once, its branches as chips
function reasonBranches() {
  document.querySelectorAll("a.reason").forEach(a => {
    if (a.querySelector(".brchip")) return;
    const m = a.textContent.trim().match(/^(waits for )(.+?)(: .*)$/);
    if (!m) return;
    const by = new Map();
    for (const p of m[2].split(/,\s*/)) {
      const x = p.match(/^(\S+) on (\S+)$/);
      if (!x) return;
      if (!by.has(x[1])) by.set(x[1], []);
      by.get(x[1]).push(x[2]);
    }
    a.replaceChildren(m[1]);
    [...by].forEach(([k, bs], i) => {
      if (i) a.append(", ");
      a.append(k + " ");
      bs.forEach(b => {
        const c = document.createElement("span");
        c.className = "brchip"; c.textContent = b;
        a.append(c);
      });
    });
    a.append(m[3]);
  });
}
// The reasons of a ticket in its title too, shown when it is collapsed:
// by category, each change's number then its reasons
function collapsedReasons() {
  document.querySelectorAll("details.l1").forEach(d => {
    const s = d.querySelector(":scope > summary");
    if (!s || s.querySelector(":scope > .creason")) return;
    const out = document.createElement("span");
    out.className = "creason";
    // (waiting: what it waits for, not in red)
    const sec = d.closest("details.l0");
    const wait = !!sec && /^Waiting/.test(secName(sec));
    const add = (lbl, parts, cls) => {
      const g = document.createElement("span");
      g.className = "crgrp" + (cls ? " " + cls : "");
      if (lbl) {
        const b = document.createElement("b");
        b.textContent = lbl;
        g.append(b);
      }
      parts.forEach(([n, t]) => {
        if (n) {
          const c = document.createElement("span");
          c.className = "crnum"; c.textContent = n;
          g.append(c);
        }
        // (a text, or the nodes of a reason: its branch chips kept)
        if (typeof t === "string") g.append(" " + t.trim());
        else {
          g.append(" ", ...[...t.childNodes].map(x => x.cloneNode(true)));
          // (its reasons do what those they copy do)
          const orig = [...t.querySelectorAll("a.reason")];
          [...g.querySelectorAll("a.reason")].slice(-orig.length)
            .forEach((a, i) => {
              a.onclick = e => {
                e.preventDefault(); e.stopPropagation();
                d.open = true;
                orig[i].click();
              };
            });
        }
      });
      out.append(g);
    };
    const rcols = [...d.querySelectorAll(":scope > details.rbox .rcol")];
    rowsByBranch(reasonRows(rcols).filter(r => !r[3]))
      .forEach(([lbl, rs]) => add(lbl, rs.map(([, n, t]) => [n, n ? t || ""
        : (t?.textContent || "").replace(/;\s*/g, ", ")]),
        wait || rcols.some(c => c.classList.contains("rwait")) ? "cwait"
          : ""));
    d.querySelectorAll(":scope > .line.rbox").forEach(l => {
      const m = l.textContent.match(/^\s*(Reason|Blocked|Waits for):\s*(.*)$/s);
      if (m) add(m[1] === "Reason" ? "" : m[1],
                 [["", m[2]]], m[1] === "Reason" ? "" : "cwait");
    });
    if (out.childNodes.length) s.append(out);
  });
}
// The statuses the ticket K can be moved to in JIRA, "In Progress" first:
// a click on one moves it (and gathers it again)
function transitionDialog(k) {
  const dlg = document.createElement("dialog");
  dlg.className = "trdlg";
  const p = document.createElement("p");
  p.textContent = "Move " + k + " in JIRA to:";
  const row = document.createElement("p");
  row.textContent = "\u2026";
  const no = button("Cancel", "", () => dlg.close());
  dlg.append(p, row, no);
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  fetch("/jira-transitions?ticket=" + encodeURIComponent(k))
    .then(r => r.json()).then(r => {
      row.replaceChildren();
      if (!r.ok) { row.textContent = "Cannot get them: " + r.error; return; }
      const ts = r.transitions.sort((x, y) =>
        (/progress/i.test(y.to) ? 1 : 0) - (/progress/i.test(x.to) ? 1 : 0));
      if (!ts.length) row.textContent = "None.";
      ts.forEach((t, i) => {
        const b = document.createElement("button");
        b.textContent = t.to || t.name;
        b.title = t.name;
        if (i === 0 && /progress/i.test(t.to)) b.className = "trmain";
        b.onclick = () => {
          dlg.close();
          busy(true);
          post("/jira-transition", {key: k, id: t.id}).then(r => {
            if (!r.ok) alert("Not moved: " + r.error);
            COMPARE = true;
            return reload();
          }).finally(() => busy(false));
        };
        row.append(b, " ");
      });
    }).catch(e => { row.textContent = "Cannot get them: " + e; });
}
// A new comment on the ticket K, in a window
function newComment(k) {
  const dlg = document.createElement("dialog");
  dlg.className = "jdlg";
  const head = document.createElement("div");
  head.className = "jhead";
  const t = document.createElement("span");
  t.textContent = "New comment \u00b7 " + k;
  const x = button("\u00d7", "Close", () => dlg.close());
  x.className = "jx";
  head.append(t, x);
  const box = document.createElement("div");
  dlg.append(head, box);
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  commentComposer(box, k, {close: () => dlg.close()});
}
// The people mentioned in a Gerrit comment written in TA: completed after
// "@" from those Gerrit finds (inserted as @<email>, as Gerrit does)
function gerritMentions(ta) {
  const ac = document.createElement("div");
  ac.className = "cmpac"; ac.hidden = true;
  (ta.closest("dialog") || document.body).append(ac);
  let items = [], sel = 0, timer = null, at = null;
  const close = () => { ac.hidden = true; items = []; };
  const pick = i => {
    const p = items[i];
    if (!p || at === null) return;
    const before = ta.value.slice(0, at);
    const after = ta.value.slice(ta.selectionStart);
    ta.value = before + "@" + p.email + " " + after;
    const pos = before.length + p.email.length + 2;
    ta.setSelectionRange(pos, pos);
    close();
    ta.dispatchEvent(new Event("input"));
    ta.focus();
  };
  const show = () => {
    ac.replaceChildren(...items.map((p, i) => {
      const d = document.createElement("div");
      d.className = "cmpi" + (i === sel ? " on" : "");
      const r = document.createElement("span");
      r.className = "rev"; r.textContent = p.name || p.email;
      r.dataset.ini = initials(p.name || p.email);
      r.style.setProperty("--av", avColor(p.name || p.email));
      const e = document.createElement("span");
      e.className = "cmpe"; e.textContent = p.email;
      d.append(r, " ", e);
      d.onmousedown = ev => { ev.preventDefault(); pick(i); };
      return d;
    }));
    ac.hidden = !items.length;
    if (!ac.hidden) {
      const r = ta.getBoundingClientRect();
      ac.style.left = (r.left + 8) + "px";
      const h = ac.offsetHeight;
      ac.style.top = (r.bottom + h + 8 < window.innerHeight
                      ? r.bottom + 4 : Math.max(8, r.top - h - 4)) + "px";
    }
  };
  ta.addEventListener("input", () => {
    const upto = ta.value.slice(0, ta.selectionStart);
    const m = upto.match(/(^|\s)@([^\s@]{2,})$/);
    clearTimeout(timer);
    if (!m) { close(); return; }
    at = upto.length - m[2].length - 1;
    timer = setTimeout(() => fetch("/gerrit-people?q="
      + encodeURIComponent(m[2])).then(r => r.json()).then(r => {
        items = r.people || []; sel = 0; show();
      }).catch(close), 200);
  });
  ta.addEventListener("keydown", e => {
    if (ac.hidden) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      sel = (sel + (e.key === "ArrowDown" ? 1 : items.length - 1))
        % items.length;
      show();
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault(); pick(sel);
    } else if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation(); close();
    }
  });
  ta.addEventListener("blur", () => setTimeout(close, 150));
}
// The writing of a comment on the ticket K in BOX: its text (kept as a
// draft in the browser), the people it mentions completed after "@", who
// may see it, a preview; posted when asked (O: parent, mention, close)
function commentComposer(box, k, o) {
  box.className = "cmp";
  const dk = "draft:" + k + ":" + (o.parent || "new");
  const ta = document.createElement("textarea");
  ta.rows = 7;
  ta.placeholder = "Comment (@ to mention someone)";
  ta.value = localStorage.getItem(dk) || (o.mention ? o.mention + " " : "");
  const pv = document.createElement("div");
  pv.className = "jbody cmppv"; pv.hidden = true;
  const ac = document.createElement("div");
  ac.className = "cmpac"; ac.hidden = true;
  const vis = document.createElement("select");
  vis.title = "Who may see it";
  vis.append(new Option("Visible to everyone", ""));
  fetch("/jira-roles?ticket=" + encodeURIComponent(k)).then(r => r.json())
    .then(r => (r.roles || []).forEach(v =>
      vis.append(new Option("Restricted to " + v.value + " ("
                            + v.type + ")", JSON.stringify(v)))))
    .catch(() => {});
  const prev = document.createElement("button");
  prev.textContent = "Preview";
  prev.onclick = () => {
    const on = pv.hidden;
    pv.hidden = !on; ta.hidden = on;
    if (on) pv.innerHTML = jiraHtml(ta.value || "(empty)");
    prev.textContent = on ? "Edit" : "Preview";
  };
  const err = document.createElement("span");
  err.className = "cmperr";
  const send = document.createElement("button");
  send.className = "trmain"; send.textContent = "Post";
  const cancel = document.createElement("button");
  cancel.textContent = "Cancel";
  cancel.onclick = () => o.close();
  const bar = document.createElement("div");
  bar.className = "cmpbar";
  const sp = document.createElement("span");
  sp.style.flex = "1";
  bar.append(vis, prev, sp, err, cancel, send);
  const wrap = document.createElement("div");
  wrap.className = "cmpwrap";
  wrap.append(ta, ac);
  box.append(wrap, pv, bar);
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
  // The people mentioned: completed from those of the ticket, and those
  // JIRA finds
  let items = [], sel = 0, timer = null, at = null;
  const close = () => { ac.hidden = true; items = []; };
  const pick = i => {
    const p = items[i];
    if (!p || !at) return;
    const before = ta.value.slice(0, at.start);
    const after = ta.value.slice(ta.selectionStart);
    ta.value = before + p.mention + " " + after;
    const pos = before.length + p.mention.length + 1;
    ta.setSelectionRange(pos, pos);
    close();
    ta.dispatchEvent(new Event("input"));
    ta.focus();
  };
  const show = () => {
    ac.replaceChildren(...items.map((p, i) => {
      const d = document.createElement("div");
      d.className = "cmpi" + (i === sel ? " on" : "");
      const r = document.createElement("span");
      r.className = "rev"; r.textContent = p.name;
      r.dataset.ini = initials(p.name);
      r.style.setProperty("--av", avColor(p.name));
      d.append(r);
      d.onmousedown = e => { e.preventDefault(); pick(i); };
      return d;
    }));
    ac.hidden = !items.length;
    // (under the text, or above it when there is no room: out of the
    // window's scroll)
    if (!ac.hidden) {
      const r = ta.getBoundingClientRect();
      ac.style.left = (r.left + 8) + "px";
      const h = ac.offsetHeight;
      ac.style.top = (r.bottom + h + 8 < window.innerHeight
                      ? r.bottom + 4 : Math.max(8, r.top - h - 4)) + "px";
    }
  };
  const complete = () => {
    const upto = ta.value.slice(0, ta.selectionStart);
    const m = upto.match(/(^|\s)@([^\s@\[\]|]*(?: [^\s@\[\]|]*)?)$/);
    if (!m) { close(); return; }
    at = {start: upto.length - m[2].length - 1};
    clearTimeout(timer);
    timer = setTimeout(() => fetch("/jira-people?ticket="
      + encodeURIComponent(k) + "&q=" + encodeURIComponent(m[2].trim()))
      .then(r => r.json()).then(r => {
        items = r.people || []; sel = 0; show();
      }).catch(close), 200);
  };
  ta.addEventListener("input", () => {
    localStorage.setItem(dk, ta.value);
    complete();
  });
  ta.addEventListener("keydown", e => {
    if (ac.hidden) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      sel = (sel + (e.key === "ArrowDown" ? 1 : items.length - 1))
        % items.length;
      show();
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault(); pick(sel);
    } else if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation(); close();
    }
  });
  ta.addEventListener("blur", () => setTimeout(close, 150));
  send.onclick = () => {
    if (!ta.value.trim()) { err.textContent = "Nothing to post."; return; }
    send.disabled = true; err.textContent = "Posting\u2026";
    post("/jira-comment-add", {key: k, body: ta.value,
                                visibility: vis.value
                                  ? JSON.parse(vis.value) : null,
                                parent: o.parent || ""}).then(r => {
      if (!r.ok) {
        err.textContent = "Not posted: " + r.error;
        send.disabled = false;
        return;
      }
      localStorage.removeItem(dk);
      o.close();
      COMPARE = true;
      return reload();
    }).catch(() => { send.disabled = false; err.textContent = ""; });
  };
}
// The cards of changes whose ticket was not gathered (tracked, to review):
// a JIRA part, its activity asked when shown (its tab chosen, or opened)
function lazyJira() {
  document.querySelectorAll("details.l1").forEach(d => {
    // (a change's card, or a ticket's with no JIRA activity: tracked by a
    // word of its title)
    if (!(ticketKey(d) || "").startsWith("change:")
        && ![...d.querySelectorAll(":scope > .line")].some(l =>
          /^\s*Tracked:\s+title has /.test(l.textContent))) return;
    const k = d.querySelector(":scope > .note")?.dataset.key || "";
    if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(k) || /-0+$/.test(k)
        || d.querySelector(":scope > details[data-lazy]")) return;
    // (a ticket of the page has its own: not twice)
    if ([...d.querySelectorAll(":scope > details > summary")]
        .some(s => /^\s*Jira:/.test(sumText(s)))) return;
    const x = document.createElement("details");
    x.dataset.lazy = k;
    const s = document.createElement("summary");
    s.textContent = "Jira: " + k;
    const w = document.createElement("div");
    w.className = "jlazy"; w.textContent = "\u2026";
    x.append(s, w);
    // (after its links, before its activity)
    const lk = d.querySelector(":scope > details.lnk");
    const act = [...d.querySelectorAll(":scope > details")]
      .find(y => sumText(y.querySelector(":scope > summary")).trim()
            === "Activity:");
    if (act) act.before(x); else if (lk) lk.after(x); else d.append(x);
    // (shown: opened, or its tab chosen)
    x.addEventListener("toggle", () => {
      if (x.open && (!x.classList.contains("tabsect")
                     || x.classList.contains("ton"))) loadJira(x);
    });
  });
}
function loadJira(x) {
  if (!x.dataset.lazy || x.dataset.loaded) return;
  x.dataset.loaded = "1";
  const k = x.dataset.lazy;
  const w = x.querySelector(".jlazy");
  fetch("/jira-activity?ticket=" + encodeURIComponent(k))
    .then(r => r.json()).then(r => {
      if (!r.found) {
        w.textContent = r.error ? "Cannot get it: " + r.error
          : "Not found in JIRA.";
        return;
      }
      const rows = r.events.slice(0, 10).map(e => {
        const l = document.createElement("div");
        l.className = "jline";
        const d = document.createElement("span");
        d.className = "jdate"; d.textContent = e.date.slice(5);
        d.title = e.date;
        const m = e.text.match(/^([^:]{1,40}): ([\s\S]*)$/);
        const b = document.createElement("span");
        b.className = "abody";
        if (m) {
          const who = document.createElement("span");
          who.className = "rev jwho"; who.textContent = m[1];
          who.dataset.ini = initials(m[1]);
          who.style.setProperty("--av", avColor(m[1]));
          b.append(who, ": " + m[2]);
          // (a comment: whole in its window)
          if (/^comment: /.test(m[2])) {
            l.classList.add("gline");
            l.title = "Click to show the whole comment";
            l.onclick = () => jiraComment(k, e.date);
          }
        } else b.textContent = e.text;
        l.append(d, b);
        return l;
      });
      w.replaceChildren(...rows);
      if (!rows.length) w.textContent = "No activity.";
      if (r.events.length > 10) {
        const a = document.createElement("a");
        a.className = "morebtn"; a.href = r.url; a.target = "_blank";
        a.textContent = "All in JIRA (" + r.events.length + ")";
        w.append(a);
      }
      // (its count and status in its tab or heading)
      const n = String(r.events.length);
      x.dataset.count = n;
      const tab = [...(x.closest("details.l1")?.querySelectorAll(".stab")
                       || [])].find(t => t.sect === x);
      if (tab && !tab.querySelector(".tcnt")) {
        const c = document.createElement("span");
        c.className = "tcnt"; c.textContent = n;
        tab.firstChild.after(c);
      }
      const sb = x.querySelector(":scope > summary > .sbadge");
      if (sb) sb.dataset.n = n;
      // (unless it has one already: shown by its Status line)
      const sc = r.status && !(tab || x.querySelector(":scope > summary"))
        ?.querySelector(".jstatus")
        && jiraStatusChip(x.closest("details.l1"), r.status);
      if (sc) {
        if (tab) tab.append(sc);
        else if (sb) sb.after(sc);
      }
    }).catch(e => { w.textContent = "Cannot get it: " + e; });
}
// Whether the sections of a ticket are tabs (else one under the other)
let TABS = true;
// The sections of a ticket (its links, JIRA, Git/Gerrit and files parts):
// all at its own level (no Activity part above some), their name without
// its colon and its count (as a badge) apart; as tabs, kept open (what is
// folded is the A layout's)
function sections() {
  TABS = (STATE.settings || {}).tabs !== false;
  // (what was folded under Activity: kept for the part at its new place)
  const col = STATE.collapsed || {};
  Object.keys(col).filter(k => k.includes("\u0001Activity:\u0001"))
    .forEach(k => {
      const nk = k.replace("\u0001Activity:\u0001", "\u0001");
      if (!(nk in col)) saveCollapsed(nk, col[k]);
      saveCollapsed(k, null);
    });
  document.querySelectorAll("details.l1").forEach(d => {
    [...d.querySelectorAll(":scope > details")].forEach(a => {
      if (sumText(a.querySelector(":scope > summary")).trim()
          !== "Activity:") return;
      [...a.children].filter(c => c.tagName !== "SUMMARY")
        .forEach(c => a.before(c));
      a.remove();
    });
    d.querySelectorAll(":scope > details:not(.rbox)").forEach(x => {
      const s = x.querySelector(":scope > summary");
      const n = [...s.childNodes].find(n => n.nodeType === 3
                                        && n.textContent.trim());
      const m = n && n.textContent.match(
        /^(\s*)([^:(]*?)(\s*\(([^)]*)\))?(:)([\s\S]*)$/);
      // (its reasons: a box of their own, above)
      if (!m || m[2].trim() === "Reason") return;
      x.classList.add("sect");
      if (TABS) x.classList.add("tabsect");
      x.dataset.name = m[2].trim();
      if (m[4]) x.dataset.n = m[4];
      const lbl = document.createElement("span");
      lbl.className = "slbl"; lbl.textContent = m[1] + m[2];
      const sep = document.createElement("span");
      sep.className = "hsep"; sep.textContent = (m[3] || "") + m[5];
      const b = document.createElement("span");
      b.className = "sbadge";
      n.replaceWith(lbl, sep, document.createTextNode(m[6]), b);
      // (its name: not a toggle when its section is a tab)
      if (TABS) s.addEventListener("click", e => {
        if (!e.target.closest("button, a")) e.preventDefault();
      });
    });
  });
}
// The count of each section, as a badge after its name: its links, its
// events, else what its name said (the patches)
function sectionBadges() {
  document.querySelectorAll("details.sect").forEach(x => {
    let n = x.dataset.n || "";
    if (!n) {
      const c = x.classList.contains("lnk")
        ? x.querySelectorAll(".lrow").length
        : x.querySelectorAll(":scope > .line.aline").length;
      n = c ? String(c) : "";
    }
    x.dataset.count = n;
    const b = x.querySelector(":scope > summary > .sbadge");
    if (b) b.dataset.n = n;
    // (the JIRA part: its ticket's status, a click to change it; in its
    // tab when the parts are tabs)
    if (x.dataset.name === "Jira" && !TABS) {
      const c = jiraStatusChip(x.closest("details.l1"));
      if (c) b.after(c);
    }
    // (a new comment on it)
    const k = x.closest("details.l1")?.querySelector(":scope > .note")
      ?.dataset.key;
    if (x.dataset.name === "Jira" && k
        && !x.querySelector(":scope > summary > .jnew")) {
      const nb = button("+ Comment", "Post a comment on " + k + " in JIRA",
        e => { e.preventDefault(); e.stopPropagation(); newComment(k); });
      nb.className = "sbtn jnew";
      x.querySelector(":scope > summary").append(nb);
    }
  });
}
// The status of the ticket D (its Status line, else ST) as a chip changing
// it in JIRA when clicked; none for a change's card (its Status line its
// change's) but with ST
function jiraStatusChip(d, st) {
  const k = d?.querySelector(":scope > .note")?.dataset.key;
  if (!st && (d?.dataset.card || (ticketKey(d) || "").startsWith("change:")))
    return null;
  const l = !st && d && [...d.querySelectorAll(":scope > .line.kv")]
    .find(l => /^\s*Status:/.test(l.textContent));
  st = st || (l ? l.textContent.replace(/^\s*Status:\s*/, "").trim() : "");
  if (!k || !st || /[;\[]/.test(st)) return null;
  const c = document.createElement("span");
  c.className = "chip jstatus";
  c.textContent = st + " \u25be";
  c.title = "Change the status of " + k + " in JIRA";
  c.onclick = e => {
    e.preventDefault(); e.stopPropagation(); transitionDialog(k);
  };
  return c;
}
// The sections of each ticket as tabs: the one chosen last (kept by
// ticket), else the one of its reason (JIRA, or one of its changes), else
// the one with something new, else Git/Gerrit, JIRA, the files, the links;
// a jump into another one selects it (see jumpTo)
function selectTab(x, save) {
  const t = x.closest("details.l1");
  if (!t || !t.classList.contains("tabbed")) return;
  t.querySelectorAll(":scope > details.sect").forEach(y =>
    y.classList.toggle("ton", y === x));
  t.querySelectorAll(":scope > .stabs > .stab").forEach(b =>
    b.classList.toggle("on", b.sect === x));
  x.open = true;
  loadJira(x);
  if (save) saveCollapsed("TAB\u0001" + ticketKey(t), x.dataset.name);
}
function tabs() {
  if (!TABS) return;
  const col = STATE.collapsed || {};
  document.querySelectorAll("details.l1").forEach(t => {
    if (t.querySelector(":scope > .stabs")) return;
    const xs = [...t.querySelectorAll(":scope > details.tabsect")]
      .filter(x => !x.classList.contains("hid"));
    if (!xs.length) return;
    t.classList.add("tabbed");
    const bar = document.createElement("div");
    bar.className = "stabs";
    xs.forEach(x => {
      const b = document.createElement("button");
      b.className = "stab"; b.sect = x;
      b.textContent = x.dataset.name;
      if (x.dataset.count) {
        const c = document.createElement("span");
        c.className = "tcnt"; c.textContent = x.dataset.count;
        b.append(c);
      }
      if (x.dataset.name === "Jira") {
        const c = jiraStatusChip(t);
        if (c) b.append(c);
      }
      if (x.dataset.isnew) {
        const dot = document.createElement("span");
        dot.className = "tnew"; dot.title = "Something new";
        b.append(dot);
      }
      b.onclick = e => {
        e.preventDefault(); e.stopPropagation(); selectTab(x, true);
      };
      bar.append(b);
    });
    xs[0].before(bar);
    const byName = name => xs.find(x => x.dataset.name === name);
    const reasons = [...t.querySelectorAll(".rcol")];
    const pick = byName(col["TAB\u0001" + ticketKey(t)])
      || (reasons.some(r => r.classList.contains("rjira"))
          && !reasons.some(r => !r.classList.contains("rjira")
                           && !r.classList.contains("rok"))
          && byName("Jira"))
      || xs.find(x => x.dataset.isnew)
      || xs.find(x => /Gerrit/.test(x.dataset.name))
      || xs.find(x => x.dataset.name === "Jira" && !x.dataset.lazy)
      || byName("Files") || xs.find(x => !x.dataset.lazy) || xs[0];
    selectTab(pick, false);
  });
}
// Whether LINE gives reasons: a Reason line, or a category under one
function isReason(line) {
  if (/^\s*Reason:/.test(line.textContent)) return true;
  const p = line.closest("details");
  return !!p && !line.classList.contains("sline")
    && sumText(p.querySelector(":scope > summary")).trim() === "Reason:";
}
// The number of the change N as a chip: its subject on hover; a click
// goes to its details in the ticket (its panel), else to Gerrit
function changeChip(n) {
  const c = CHANGES[n];
  const chip = document.createElement(c && c[1] ? "a" : "span");
  chip.className = "rchip";
  chip.textContent = n;
  if (c) {
    chip.title = n + (c[2] ? " (" + c[2] + ")" : "") + ": " + c[0];
    if (c[1]) { chip.href = c[1]; chip.target = "_blank"; }
  }
  chip.onclick = e => {
    e.stopPropagation();
    const panel = [...(chip.closest("details.l1")?.querySelectorAll(
      "details.chg") || [])].find(p => p.querySelector(
        ":scope > summary .chgnum")?.dataset.n === n);
    if (!panel) return;
    e.preventDefault();
    jumpTo(panel);
  };
  if (c && c[1]) chip.title += "\n(a click: its details here; Gerrit from "
    + "its details)";
  return chip;
}
// The reasons of a column grouped by the change they are about: a row per
// change, its number as a chip (its subject on hover, a link to it), its
// reasons after it without the number; the others (about no change) apart
function reasonByChange(col) {
  const val = col.querySelector(".val");
  if (!val) return;
  const links = [...val.querySelectorAll("a.reason")];
  // (their colour and weight, as said)
  const st = val.querySelector("span[style]")?.getAttribute("style") || "";
  const groups = new Map(), rest = [];
  links.forEach(a => {
    // (a change number, not a ticket's: LU-12345)
    const m = a.textContent.match(/(?<![\w-])(\d{5,})\b/);
    if (!m) { rest.push(a); return; }
    const n = m[1];
    a.textContent = a.textContent
      .replace(new RegExp("^" + n + "\\s+"), "")
      .replace(new RegExp("\\s+on " + n + "\\b"), "")
      .replace(new RegExp("(?<![\\w-])" + n + "\\s*"), "").trim();
    if (!groups.has(n)) groups.set(n, []);
    groups.get(n).push(a);
  });
  if (!groups.size) return;
  const out = document.createElement("div");
  out.className = "rgroups";
  groups.forEach((as, n) => {
    const row = document.createElement("div");
    // (its reasons under its chips, one per line, what is in parentheses
    // at their end muted; the commas between them kept in the text,
    // hidden)
    row.className = "rgrp rlist";
    const chip = changeChip(n);
    const txt = document.createElement("span");
    txt.className = "rtxt";
    txt.setAttribute("style", st);
    as.forEach((a, i) => {
      if (i) {
        const c = document.createElement("span");
        c.className = "rcomma";
        c.textContent = ", ";
        txt.append(c);
      }
      const m = a.childNodes.length === 1 && a.firstChild.nodeType === 3
        && a.textContent.match(/^(.*?)( \([^()]*\))$/s);
      if (m) {
        const dim = document.createElement("span");
        dim.className = "rdim";
        dim.textContent = m[2];
        a.replaceChildren(m[1], dim);
      }
      if (!a.title) a.title = a.textContent;
      txt.append(a);
    });
    row.append(chip, txt);
    out.append(row);
  });
  rest.forEach(a => {
    const row = document.createElement("div");
    row.className = "rgrp rnone2";
    const txt = document.createElement("span");
    txt.className = "rtxt";
    txt.setAttribute("style", st);
    txt.append(a);
    row.append(txt);
    out.append(row);
  });
  val.replaceChildren(out);
}
// The reasons of a ticket in columns, one per branch (and JIRA, the
// ticket), its reasons as a list; a column "nothing to do" for each branch
// of its changes with none
function reasonColumns(d) {
  if (d.querySelector(":scope > .rcols")) return;
  const lines = [...d.querySelectorAll(":scope > .line")];
  if (!lines.length) return;
  const box = document.createElement("div");
  box.className = "rcols";
  d.querySelector(":scope > summary").after(box);
  const sec = sumText0(d.closest("details.l0")
    ?.querySelector(":scope > summary") || d).replace(/^# /, "");
  const wait = /^Waiting/.test(sec);
  const seen = new Set();
  lines.forEach(l => {
    box.append(l);
    l.classList.add("rcol");
    const lbl = l.querySelector(".lbl");
    const name = lbl ? lbl.textContent.replace(/:\s*$/, "").trim() : "";
    // (its colon hidden)
    if (lbl) wrapRange(lbl, lbl.textContent.indexOf(":"),
                       lbl.textContent.length, "rsep");
    seen.add(name);
    l.classList.add(name === "JIRA" ? "rjira" : name === "ticket" ? "rtick"
                    : wait ? "rwait" : "rbr");
    // (the separators of the reasons hidden: one per line)
    const w = document.createTreeWalker(l, NodeFilter.SHOW_TEXT);
    const seps = [];
    let n;
    while ((n = w.nextNode())) if (n.textContent === "; ") seps.push(n);
    seps.forEach(x => {
      const s = document.createElement("span");
      s.className = "rsep";
      x.before(s); s.append(x);
    });
    reasonByChange(l);
  });
  // The branches of its changes with nothing to do
  const t = d.closest("details.l1");
  // (each with its changes, their number as a chip, as when there is)
  const branches = new Map();
  t && t.querySelectorAll("details.chg > summary").forEach(s => {
    const n = s.querySelector(".chgnum")?.dataset.n;
    if (!n) return;
    const b = (s.textContent.match(/^\s*([\w.-]+):/) || [])[1];
    if (!b) return;
    if (!branches.has(b)) branches.set(b, []);
    if (!branches.get(b).includes(n)) branches.get(b).push(n);
  });
  [...branches].filter(([b]) => !seen.has(b)).forEach(([b, nums]) => {
    const c = document.createElement("div");
    c.className = "rcol rok";
    const h = document.createElement("div");
    h.className = "rhead"; h.textContent = b;
    const g = document.createElement("div");
    g.className = "rgroups";
    nums.forEach(n => {
      const row = document.createElement("div");
      row.className = "rgrp";
      const x = document.createElement("span");
      x.className = "rtxt rnone"; x.textContent = "nothing to do";
      row.append(changeChip(n), x);
      g.append(row);
    });
    c.append(h, g);
    box.append(c);
  });
  byChangeId(box);
}
// The columns of the branches regrouped by change: a column per Change-Id
// (a change and its backports), its subject and Change-Id on top, a row
// per branch (the branch as a chip, kept on the row as data-br); the
// reasons about no change left in the column of their branch
function byChangeId(box) {
  const cols = [...box.children].filter(c => c.classList.contains("rbr")
    || c.classList.contains("rwait") || c.classList.contains("rok"));
  const groups = new Map();
  cols.forEach(c => {
    const br = (c.querySelector(":scope > .lbl, :scope > .rhead")
      ?.textContent || "").replace(/:\s*$/, "").trim();
    const cls = ["rbr", "rwait", "rok"].find(x => c.classList.contains(x));
    c.querySelectorAll(".rgrp").forEach(g => {
      const n = g.querySelector(".rchip")?.textContent.trim();
      if (!n) return;
      const ch = CHANGES[n] || [];
      const id = ch[3] || "#" + n;
      if (!groups.has(id))
        groups.set(id, {subject: ch[0] || "", rows: [], cls: new Set()});
      const x = groups.get(id);
      x.rows.push({g, br});
      x.cls.add(cls);
    });
  });
  if (!groups.size) return;
  const order = b => b === "master" ? "" : b;
  const at = cols[0];
  groups.forEach((x, id) => {
    const col = document.createElement("div");
    col.className = "line rcol rchg " + (x.cls.has("rbr") ? "rbr"
      : x.cls.has("rwait") ? "rwait" : "rok");
    const h = document.createElement("div");
    h.className = "rhead";
    const sub = document.createElement("span");
    sub.className = "rsub";
    sub.textContent = x.subject.replace(/^[A-Z][A-Z0-9]*-\d+\s+/, "")
      || id;
    sub.title = x.subject;
    h.append(sub);
    if (!id.startsWith("#")) {
      const cid = document.createElement("span");
      cid.className = "rcid";
      cid.textContent = id.slice(0, 9);
      cid.title = id;
      h.append(cid);
    }
    const val = document.createElement("div");
    val.className = "val";
    const rg = document.createElement("div");
    rg.className = "rgroups";
    x.rows.sort((a, b) => order(a.br).localeCompare(order(b.br)))
      .forEach(({g, br}) => {
        g.dataset.br = br;
        const b = document.createElement("span");
        b.className = "rbrc";
        b.textContent = br;
        g.prepend(b);
        rg.append(g);
      });
    val.append(rg);
    col.append(h, val);
    at.before(col);
  });
  // (the columns left with nothing)
  cols.forEach(c => {
    c.querySelectorAll(".rgroups").forEach(r => {
      if (!r.children.length) r.remove();
    });
    const v = c.querySelector(":scope > .val") || c;
    if (!c.querySelector(".rgrp") && !(c.querySelector(":scope > .val")
        && v.textContent.trim())) c.remove();
  });
}
// The rows of the reason columns COLS: [[branch, change, its reasons (an
// element), whether it is a "nothing to do"]], the branch of a row
// regrouped by change its own, else its column's
function reasonRows(cols) {
  return cols.flatMap(c => {
    const lbl = (c.querySelector(":scope > .lbl, :scope > .rhead")
      ?.textContent || "").replace(/:\s*$/, "").trim();
    const grps = [...c.querySelectorAll(".rgrp")];
    if (!grps.length)
      return [[lbl, "", c.querySelector(".val") || c, false]];
    return grps.map(g => [g.dataset.br || lbl,
                          g.querySelector(".rchip")?.textContent || "",
                          g.querySelector(".rtxt"),
                          !!g.querySelector(".rtxt.rnone")]);
  });
}
// The rows of REASONROWS by branch, in their order: [[branch, [rows]]]
function rowsByBranch(rows) {
  const m = new Map();
  rows.forEach(r => {
    if (!m.has(r[0])) m.set(r[0], []);
    m.get(r[0]).push(r);
  });
  return [...m];
}
// The reasons of a Reason line, each a link to where it is in its ticket
// A "+" adding a reviewer to the change NUM (of the ticket KEY) on Gerrit:
// a field, with the people Gerrit suggests for what is typed
function reviewerAdder(num, key) {
  const w = document.createElement("span");
  w.className = "radd";
  const b = document.createElement("button");
  b.className = "raddb"; b.textContent = "+";
  b.title = "Add a reviewer to " + num + " on Gerrit";
  const box = document.createElement("span");
  box.className = "raddbox"; box.hidden = true;
  const inp = document.createElement("input");
  inp.placeholder = "Add a reviewer\u2026";
  inp.size = 22;
  const pop = document.createElement("div");
  pop.className = "raddpop"; pop.hidden = true;
  // (the one picked, added only with this button)
  const go = document.createElement("button");
  go.className = "raddgo"; go.textContent = "Add"; go.disabled = true;
  go.title = "Pick someone in the list first";
  box.append(inp, go, pop);
  w.append(b, box);
  let people = [], sel = 0, timer = null, seq = 0, chosen = null;
  const pick = p => {
    chosen = p;
    inp.value = p.name || p.email;
    pop.hidden = true;
    go.disabled = false;
    go.title = "Add " + (p.name || p.email) + " as a reviewer of " + num
      + " on Gerrit";
    go.focus();
  };
  const show = () => {
    pop.replaceChildren(...people.map((p, i) => {
      const r = document.createElement("div");
      r.className = "rpi" + (i === sel ? " sel" : "");
      const a = document.createElement("span");
      a.className = "rev"; a.textContent = p.name || p.email;
      a.dataset.ini = initials(p.name || p.email);
      a.style.setProperty("--av", avColor(p.name || p.email));
      const m = document.createElement("span");
      m.className = "rpm"; m.textContent = p.email;
      r.append(a, m);
      r.onmousedown = e => { e.preventDefault(); pick(p); };
      return r;
    }));
    pop.hidden = !people.length;
  };
  const ask = () => {
    const q = inp.value.trim(), s = ++seq;
    if (q.length < 2) { people = []; show(); return; }
    fetch("/reviewer-suggest?change=" + num + "&q=" + encodeURIComponent(q))
      .then(r => r.json()).then(r => {
        if (s !== seq) return;
        people = r.people || []; sel = 0; show();
      }).catch(() => {});
  };
  const add = p => {
    inp.disabled = true; pop.hidden = true; go.disabled = true;
    inp.value = "Adding " + (p.name || p.email) + "\u2026";
    post("/add-reviewer", {key: key, change: num, reviewer: String(p.id)})
      .then(r => {
        if (!r.ok) {
          alert("Not added: " + r.error);
          inp.disabled = false; inp.value = ""; chosen = null;
          go.title = "Pick someone in the list first";
          inp.focus();
          return;
        }
        reload();
      }).catch(() => { inp.disabled = false; });
  };
  const open = () => {
    b.hidden = true; box.hidden = false; inp.value = ""; inp.focus();
    chosen = null; go.disabled = true;
  };
  const close = () => {
    box.hidden = true; pop.hidden = true; b.hidden = false;
  };
  b.onclick = e => { e.preventDefault(); e.stopPropagation(); open(); };
  inp.onclick = e => e.stopPropagation();
  inp.oninput = () => {
    // (typed again: the one picked no longer)
    chosen = null; go.disabled = true;
    go.title = "Pick someone in the list first";
    clearTimeout(timer); timer = setTimeout(ask, 200);
  };
  go.onclick = e => {
    e.preventDefault(); e.stopPropagation();
    if (chosen) add(chosen);
  };
  go.onkeydown = e => {
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); close(); }
  };
  inp.onkeydown = e => {
    e.stopPropagation();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!people.length) return;
      sel = (sel + (e.key === "ArrowDown" ? 1 : people.length - 1))
        % people.length;
      show();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (!pop.hidden && people[sel]) pick(people[sel]);
    } else if (e.key === "Escape") {
      e.preventDefault(); close();
    }
  };
  // (left for elsewhere, the Add button aside: closed)
  const leave = () => setTimeout(() => {
    if (!inp.disabled && !box.contains(document.activeElement)) close();
  }, 150);
  inp.onblur = leave;
  go.onblur = leave;
  w.open = open;
  return w;
}
// The message pinging the reviewers of the change NUM (of the ticket KEY),
// those who voted DONE said apart: edited, then posted on Gerrit (a
// resolved comment) or not
// A comment of mine on the change NUM (of the ticket KEY), on Gerrit:
// written, resolved unless asked, then posted or cancelled
function commentDialog(num, key) {
  const dlg = document.createElement("dialog");
  dlg.className = "pingdlg";
  const h = document.createElement("p");
  h.textContent = "Comment on " + num + " on Gerrit"
    + (CHANGES[num] ? " (" + CHANGES[num][0] + ")" : "") + ":";
  const ta = document.createElement("textarea");
  ta.rows = 6; ta.cols = 70;
  ta.placeholder = "Comment (@ to mention someone)";
  const ul = document.createElement("label");
  const cb = document.createElement("input");
  cb.type = "checkbox";
  ul.append(cb, " Unresolved (asks for an answer)");
  const err = document.createElement("span");
  err.className = "cmperr";
  const ok = document.createElement("button");
  ok.className = "trmain"; ok.textContent = "Post";
  const no = document.createElement("button");
  no.textContent = "Cancel";
  const close = () => { dlg.close(); dlg.remove(); };
  no.onclick = close;
  ok.onclick = () => {
    if (!ta.value.trim()) { err.textContent = "Nothing to post."; return; }
    ok.disabled = true; err.textContent = "Posting\u2026";
    post("/gerrit-reply", {key, change: num, message: ta.value,
                           resolved: !cb.checked}).then(r => {
      if (!r.ok) {
        ok.disabled = false; err.textContent = "Not posted: " + r.error;
        return;
      }
      close();
      COMPARE = true;
      reload();
    }).catch(() => { ok.disabled = false; err.textContent = ""; });
  };
  const bar = document.createElement("p");
  bar.append(ok, " ", no, " ", err);
  dlg.append(h, ta, document.createElement("br"), ul, bar);
  document.body.append(dlg);
  dlg.showModal();
  ta.focus();
  gerritMentions(ta);
}
function pingDialog(num, key, done) {
  const dlg = document.createElement("dialog");
  dlg.className = "pingdlg";
  const h = document.createElement("p");
  h.textContent = "Ping the reviewers of " + num + " on Gerrit:";
  const ta = document.createElement("textarea");
  ta.rows = 3; ta.cols = 60;
  ta.value = "ping" + (done.length ? " (except " + done.join(", ") + ")"
                       : "");
  const err = document.createElement("span");
  err.className = "cmperr";
  const ok = document.createElement("button");
  ok.className = "trmain"; ok.textContent = "Post";
  const no = document.createElement("button");
  no.textContent = "Cancel";
  const close = () => { dlg.close(); dlg.remove(); };
  no.onclick = close;
  ok.onclick = () => {
    if (!ta.value.trim()) { err.textContent = "Nothing to post."; return; }
    ok.disabled = true; err.textContent = "Posting\u2026";
    post("/gerrit-reply", {key, change: num, message: ta.value,
                           resolved: true}).then(r => {
      if (!r.ok) {
        ok.disabled = false; err.textContent = "Not posted: " + r.error;
        return;
      }
      close();
      reload();
    }).catch(() => { ok.disabled = false; err.textContent = ""; });
  };
  const bar = document.createElement("p");
  bar.append(ok, " ", no, " ", err);
  dlg.append(h, ta, bar);
  document.body.append(dlg);
  dlg.showModal();
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);  gerritMentions(ta);
}
// The reviewers' lines of the open changes: a "+" adding one (in the
// branches of a ticket, and on a change's card)
function reviewerAdders() {
  document.querySelectorAll(".sline.srevs").forEach(sl => {
    if (sl.querySelector(".radd")) return;
    // (its change: that of the Status line before it)
    let st = sl.previousElementSibling;
    while (st && !(st.classList.contains("sline")
                   && /^\s*Status:/.test(st.textContent)))
      st = st.previousElementSibling;
    const num = st ? statusNum(st) : statusNum(sl);
    if (!num || /^\s*Status:\s*(\d+:\s*)?(merged|abandoned)/
        .test(st?.textContent || "")) return;
    const key = sl.closest("details.l1")?.querySelector(":scope > .note")
      ?.dataset.key || "";
    sl.dataset.num = num;
    sl.append(reviewerAdder(num, key));
    // (a ping of its reviewers, when one has not voted yet)
    const revs = [...sl.querySelectorAll(".rev")].map(r => r.textContent
      .trim().match(/^(.*?)\s+([-+]?\d+)\+?$/)).filter(m => m);
    const done = revs.filter(m => +m[2] !== 0).map(m => m[1]);
    if (revs.length > done.length) {
      const pb = button("Ping\u2026", "Ask its reviewers to review " + num
                        + ", in a message on Gerrit (edited first)", e => {
        e.preventDefault(); e.stopPropagation();
        pingDialog(num, key, done);
      });
      pb.className = "rping";
      sl.append(pb);
    }
  });
  document.querySelectorAll("details.l1[data-card]").forEach(d => {
    const l = [...d.querySelectorAll(":scope > .line.kv")]
      .find(l => /^\s*Reviewers:/.test(l.textContent));
    const num = changeOf(d);
    if (!l || !num || l.querySelector(".radd")
        || /^(merged|abandoned)$/.test(cardChips(d)[0] || "")) return;
    const key = d.querySelector(":scope > .note")?.dataset.key || "";
    l.dataset.num = num;
    (l.querySelector(".val") || l).append(reviewerAdder(num, key));
  });
}
function reasonLinks(line) {
  const span = line.querySelector('span[style*="#c62828"]')
    || line.querySelector("span[style]");
  if (!span) return;
  const t = line.closest("details.l1");
  const parts = span.textContent.split("; ");
  span.replaceChildren();
  parts.forEach((r, i) => {
    if (i) span.append("; ");
    const a = document.createElement("a");
    a.href = "#";
    a.className = "reason";
    a.textContent = r;
    a.title = "Show it in the ticket";
    // (reviewers to add: their line, its field opened)
    const rv = /reviewers? to add/.test(r);
    if (rv) a.title = "Add a reviewer";
    a.onclick = e => {
      e.preventDefault(); e.stopPropagation();
      // (its change: said in it, else by the chip of its group)
      const g = a.closest(".rgrp, .crgrp");
      const n = rv && ((r.match(/(\d{4,})\b/) || [])[1]
        || ((g?.querySelector('.rchip, a[href*="/+/"]')?.textContent
             || g?.textContent || "").match(/(\d{4,})/) || [])[1]);
      const rl = n && t.querySelector(
        '.sline.srevs[data-num="' + n + '"]');
      if (rl) {
        jumpTo(rl);
        rl.querySelector(".radd")?.open();
        return;
      }
      jumpTo(reasonTarget(t, r) || t.querySelector(":scope > summary"));
    };
    span.append(a);
  });
}
// Whether a line L is in the part of the activity named NAME ("Jira:")
function inPart(l, name) {
  for (let d = l.closest("details"); d; d = d.parentElement.closest("details"))
    if (sumText(d.querySelector(":scope > summary")).trim().startsWith(name))
      return true;
  return false;
}
// Where a reason R is in the ticket T
function reasonTarget(t, r) {
  const lines = sel => [...t.querySelectorAll(sel)];
  // A mention: its event, by its date and author
  let m = r.match(
    /^mentioned by (.+) on (\S+) \((\d{4}-\d\d-\d\d \d\d:\d\d)\)/);
  if (m) {
    const [, by, where, date] = m;
    const l = lines(".line").filter(l => {
      const x = l.textContent.trim();
      return x.startsWith(date) && x.includes(by + ":");
    });
    return l.find(l => inPart(l, where === "JIRA" ? "Jira:" : where))
      || l[0];
  }
  // An event: by its date and author
  m = r.match(/\(([^,()]+), (\d{4}-\d\d-\d\d \d\d:\d\d)\)$/);
  if (m) return lines(".line").find(l => {
    const x = l.textContent.trim();
    return x.startsWith(m[2]) && x.includes(m[1] + ":");
  });
  // My answer on JIRA: its event, by its date
  m = r.match(/^answered on JIRA (\d{4}-\d\d-\d\d \d\d:\d\d)$/);
  if (m) return lines(".line").find(l => {
    const x = l.textContent.trim();
    return x.startsWith(m[1]) && inPart(l, "Jira:");
  });
  // A change: the Status line of its branch
  m = r.match(/(?:^|on |by |of )(\d{4,})\b/);
  if (m) {
    const b = lines("details").find(d => sumText(
      d.querySelector(":scope > summary"))
      .match(new RegExp("/\\+/" + m[1] + "\\b")));
    if (b) return b.querySelector(".sline") || b;
  }
  m = r.match(/^commit ([0-9a-f]+) /);
  if (m) return lines(".line").find(l => /^\S+ \S+  git/.test(
    l.textContent.trim()) && l.textContent.includes(": " + m[1] + " "));
  if (/not pushed/.test(r))
    return lines(".line").find(l => /^\S+ \S+  git  /.test(
                                 l.textContent.trim())
                               && l.querySelector('span[style*="#c62828"]'));
  if (/red note/.test(r)) return t.querySelector(":scope > .note");
  // Done on master, its backports in review: the first of them still open
  if (/^done on master, backports in review/.test(r)) {
    const b = lines("details.chg").find(d => {
      const s = d.querySelector(":scope > summary");
      const br = (sumText(s).match(/^\s*([\w.-]+):/) || [])[1];
      return br && br !== "master"
        && /^\s*Status:\s*active/.test(s.querySelector(".sline")
                                         ?.textContent || "");
    });
    if (b) return b.querySelector(".sline") || b;
  }
  if (/^waits|waited-for|waits for nothing/.test(r))
    return lines(".line").find(l => /^\s*Waits for:/.test(l.textContent))
      || lines(".line").find(l => /^\s*Status:/.test(l.textContent));
  return lines(".line").find(l => /^\s*Status:/.test(l.textContent));
}
// Show EL: its parts opened, scrolled to and flashed
function jumpTo(el) {
  if (!el) return;
  const sx = el.closest("details.tabsect");
  if (sx) selectTab(sx, false);
  for (let p = el.closest("details"); p;
       p = p.parentElement.closest("details"))
    p.open = true;
  landOn(el, "center", true);
  el.classList.add("jflash");
  setTimeout(() => el.classList.remove("jflash"), 1500);
}
// The dialog setting what the ticket K waits for: rows of a ticket (picked
// from its candidates, or typed) and its branches (checkboxes)
function backportDialog(b, k, r) {
  const cands = (STATE.guesses || {})[k] || [];
  const dlg = document.createElement("dialog");
  const p = document.createElement("p");
  p.textContent = k + " waits for the changes of (no branch checked: "
    + "for the ticket itself):";
  const list = document.createElement("datalist");
  list.id = "wcands";
  // (the suggestions: those not in a row yet, in the list and as buttons)
  const used = () => new Set([...dlg.querySelectorAll(".wrow input[list]")]
    .map(i => i.value.trim()).filter(t => t));
  const offered = () => {
    const u = used();
    list.replaceChildren(...cands.filter(c => !u.has(c.ticket)).map(c => {
      const opt = document.createElement("option");
      opt.value = c.ticket;
      opt.label = c.ticket + (c.title ? " - " + c.title : "");
      return opt;
    }));
    dlg.querySelectorAll(".wnamed .wn").forEach(s => {
      s.hidden = u.has(s.dataset.t);
    });
    const nm = dlg.querySelector(".wnamed");
    if (nm && nm.dataset.done)
      nm.hidden = ![...nm.querySelectorAll(".wn")].some(s => !s.hidden);
  };
  const rows = document.createElement("div");
  const branchesOf = t => {
    const c = cands.find(c => c.ticket === t);
    return [...new Set(PCONF.wait_branches
                       .concat(c ? c.branches : []))];
  };
  const addRow = w => {
    const row = document.createElement("div");
    row.className = "wrow";
    const input = document.createElement("input");
    input.setAttribute("list", "wcands");
    input.size = 14; input.placeholder = "TICKET";
    input.value = w ? w.of : "";
    const boxes = document.createElement("span");
    const fill = checked => {
      boxes.replaceChildren();
      branchesOf(input.value.trim()).forEach(br => {
        const l = document.createElement("label"),
              c = document.createElement("input");
        c.type = "checkbox"; c.value = br; c.checked = checked.includes(br);
        l.append(c, " " + br + "  ");
        boxes.append(l);
      });
    };
    // (as typed or picked, not once the field is left: a box clicked
    // then would be replaced under the click; those checked stay, a
    // ticket of the guesses adding its own)
    let shown = "";
    input.oninput = () => {
      offered();
      const t = input.value.trim();
      const c = cands.find(c => c.ticket === t);
      const list = branchesOf(t).join(",");
      if (!c && list === shown) return;
      fill([...boxes.querySelectorAll("input:checked")].map(x => x.value)
        .concat(c ? c.checked : []));
      shown = list;
    };
    fill(w ? w.branches : []);
    shown = branchesOf(input.value.trim()).join(",");
    const del = button("\u2715", "Remove this ticket", () => {
      row.remove(); offered();
    });
    row.append(input, " ", boxes, del);
    rows.append(row);
  };
  (r && r.length ? r : [null]).forEach(addRow);
  const add = button("+ add a ticket", "Wait for another ticket",
                     () => addRow(null));
  // The tickets named in its description and comments (a backport job
  // naming the ticket to backport): offered too, each a button filling an
  // empty row (else a new one)
  const named = document.createElement("p");
  named.className = "wnamed";
  named.textContent = "Looking for the tickets named in " + k + "\u2026";
  fetch("/mentioned?ticket=" + encodeURIComponent(k)).then(x => x.json())
    .then(x => {
      const ts = (x.tickets || []).filter(c => c.ticket !== k);
      named.replaceChildren();
      if (!ts.length) {
        named.textContent = "No other ticket named in " + k + ".";
        return;
      }
      named.append("Named in " + k + ": ");
      ts.forEach(c => {
        if (!cands.some(o => o.ticket === c.ticket)) cands.push(c);
        const sp = document.createElement("span");
        sp.className = "wn"; sp.dataset.t = c.ticket;
        const nb = button(c.ticket, c.title || c.ticket, e => {
          e.preventDefault();
          const used = [...rows.querySelectorAll("input[list]")];
          if (used.some(i => i.value.trim() === c.ticket)) return;
          let i = used.find(i => !i.value.trim());
          if (!i) {
            addRow(null);
            i = [...rows.querySelectorAll("input[list]")].pop();
          }
          i.value = c.ticket;
          i.dispatchEvent(new Event("input"));
        });
        nb.className = "wnb";
        sp.append(nb, c.title ? " " + c.title + "  " : "  ");
        named.append(sp);
      });
      named.dataset.done = "1";
      offered();
    }).catch(() => { named.textContent = ""; });
  const ok = document.createElement("button");
  const no = document.createElement("button");
  ok.textContent = "Save"; no.textContent = "Cancel";
  const close = () => { dlg.close(); dlg.remove(); };
  no.onclick = close;
  ok.onclick = () => {
    const waits = [...rows.querySelectorAll(".wrow")].map(row => ({
      of: row.querySelector("input[list]").value.trim(),
      branches: [...row.querySelectorAll("input[type=checkbox]:checked")]
        .map(c => c.value)})).filter(w => w.of);
    close();
    // (the ticket followed: at the same height in the window, in its
    // section if still there, else where it moved)
    const save = (w, bt) => {
      const card = bt && bt.isConnected ? bt.closest("details.l1")
        : [...document.querySelectorAll("#content details.l1")].find(d =>
          d.querySelector(":scope > .note")?.dataset.key === k
          && d.offsetParent !== null && d.style.display !== "none");
      const at = card && card.getBoundingClientRect().top;
      const sec = card && card.closest("details.l0");
      if (bt) bt.textContent = "\ud83d\udd17 saving, the report is made "
        + "again...";
      return post("/backport", {key: k, waits: w}).then(() => reload(
        undefined, false, card ? {k: entryKey(card), sec: sfName(sec),
                                  top: at} : undefined));
    };
    // (said in the message after it, undone there: back to how it was)
    const said = ws => k + " waits for " + (ws.length ? ws.map(w => w.of
      + (w.branches.length ? " (" + w.branches.join(", ") + ")" : ""))
      .join(", ") : "nothing");
    const before = (r || []).map(w => ({of: w.of,
                                        branches: [...w.branches]}));
    // (SET just saved, said, its Cancel saving BACK; cancelled: said too,
    // and that cancelled in turn)
    const undo = (back, set) => ({head: said(set),
                                  cancel: "wait for " + said(set)
                                    .slice((k + " waits for ").length),
                                  f: () => {
      UNDO = undo(set, back);
      return save(back, null);
    }});
    UNDO = undo(before, waits);
    save(waits, b);
  };
  const bar = document.createElement("p");
  bar.append(ok, " ", no);
  dlg.append(p, list, rows, add, named, bar);
  offered();
  document.body.append(dlg);
  // (the focus on the dialog, not on a ticket's field: its list of
  // suggestions shown only once the field is clicked or typed in)
  dlg.tabIndex = -1;
  dlg.showModal();
  dlg.focus();
}
// The page made again by the server (the tickets may change of section),
// keeping what is collapsed and what is seen where it is: the first entry
// shown at the top of the window (not the one acted on, which may move)
// stays at the same place
// The pages asked (counted), the last refresh shown, whether one is under
// way, and whether the page set up is the one of a refresh
let LOADS = 0, SHOWN_REFRESH = 0, REFRESHING = false, IN_REFRESH = false;
// The corner of the window holding the message after an action of mine
// (above) and that of the background updates (below), apart
function corner() {
  let c = document.getElementById("corner");
  if (!c) {
    c = document.createElement("div");
    c.id = "corner";
    document.body.append(c);
  }
  return c;
}
// The sections the ticket (or change) K is in, as shown: {section: a card
// of it shown there, else null (hidden by a filter)}
function placesOf(k) {
  const out = {};
  document.querySelectorAll("#content details.l1").forEach(d => {
    if (d.parentElement.closest("details.l1")) return;
    const n = d.querySelector(":scope > .note");
    if (!(n && n.dataset.key === k) && ticketKey(d) !== "change:" + k)
      return;
    const s = d.closest("details.l0");
    if (!s || s.offsetParent === null) return;
    const name = sfName(s);
    const seen = d.style.display !== "none";
    if (!(name in out) || (seen && !out[name])) out[name] = seen ? d : null;
  });
  return out;
}
// After an action of mine on K moved it (its sections BEFORE, now AFTER):
// where it is now, in the corner (not one of the background updates)
// UNDO ({what, f}): what it was, and how to undo it (a Cancel button)
function actedShow(k, before, after, undo) {
  const was = Object.keys(before), now = Object.keys(after);
  document.getElementById("acted")?.remove();
  const same = was.join("\u0001") === now.join("\u0001");
  if (same && !undo) return;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const box = el("div");
  box.id = "acted";
  const h = el("div", "ah");
  h.append(el("span", "", undo && undo.head ? undo.head
              : (undo ? undo.what : "After your action") + ": " + k));
  const x = el("button", "ax", "\u00d7");
  x.title = "Close";
  x.onclick = () => box.remove();
  h.append(x);
  const w = el("div", "aw");
  const gone = was.filter(s => !now.includes(s));
  const come = now.filter(s => !was.includes(s));
  if (same) w.append(now.length ? "Still in " : "Not listed on this page",
                     ...(now.length ? [el("b", "", now.join(", "))] : []));
  else if (!now.length) w.append("No longer listed on this page (was in ",
                            el("b", "", was.join(", ")), ")");
  else {
    if (gone.length) w.append(el("b", "", gone.join(", ")), " \u2192 ");
    else w.append("Now also in ");
    come.forEach((s, i) => {
      if (i) w.append(", ");
      const d = after[s];
      const a = el(d ? "a" : "b", "", s);
      if (d) {
        a.title = "Show it there";
        a.onclick = e => { e.preventDefault(); showTicket(d); };
      } else a.title = "Hidden there by a filter of the section";
      w.append(a);
    });
    if (!come.length) w.append(el("b", "", now.join(", ")));
  }
  box.append(h, w);
  if (undo) {
    const c = el("button", "acancel", undo.cancel ? "Cancel " + undo.cancel
                 : "Cancel");
    c.title = "Undo it: " + k + " as it was before";
    c.onclick = () => {
      c.disabled = true; c.textContent = "Cancelling\u2026";
      undo.f();
    };
    box.append(c);
  }
  corner().prepend(box);
}
// GOTO ({k, sec}): the entry of key K (in the section SEC if there) shown
// once made again, not the place kept
function reload(url, isRefresh, goto) {
  const seq = ++LOADS;
  // (a card by its section, without its count, and its key)
  const secOf = d => {
    const s = d.closest("details.l0");
    return s ? sfName(s) : sumText(d.querySelector("summary"));
  };
  // (a change's card by its change too: several of a ticket listed)
  const anchorOf = d => [secOf(d), partKey(d), entryKey(d) || ""]
    .join("\u0002");
  const acted = d => {
    const n = d.querySelector(":scope > .note");
    return ACTED && n && (n.dataset.key === ACTED
                          || ticketKey(d) === "change:" + ACTED);
  };
  // (the one acted on: where it was, to say where it went)
  const actedKey = ACTED, wasAt = ACTED ? placesOf(ACTED) : null;
  const undo = UNDO;
  UNDO = null;
  const shown = [...document.querySelectorAll("details.l1")].filter(d =>
    d.offsetParent !== null && d.getBoundingClientRect().bottom > 0
    && !acted(d));
  const a = shown[0], top = a ? a.getBoundingClientRect().top : 0;
  const key = a ? anchorOf(a) : null, y = window.scrollY;
  // (in case it is gone: the cards after it in its section, then those
  // before it, nearest first, and its section)
  const sec = a ? secOf(a) : "";
  const mates = a ? [...a.closest("details.l0")?.querySelectorAll(
    "details.l1") || []].filter(d => d.offsetParent !== null
      && !d.parentElement.closest("details.l1")) : [];
  const at = mates.indexOf(a);
  const subs = at < 0 ? [] : mates.slice(at + 1)
    .concat(mates.slice(0, at).reverse()).map(anchorOf);
  return fetch(url || location.href).then(r => r.text()).then(t => {
    // (a page asked before a refresh shown since: older, dropped)
    if (seq < SHOWN_REFRESH) return;
    if (isRefresh) SHOWN_REFRESH = seq;
    const doc = new DOMParser().parseFromString(t, "text/html");
    document.getElementById("content")
      .replaceWith(doc.getElementById("content"));
    // (the tickets' fields, of those gathered since too)
    const tm = doc.getElementById("tmeta");
    if (tm) TICKETS = JSON.parse(tm.textContent);
    const cm = doc.getElementById("cmeta");
    if (cm) CHANGES = JSON.parse(cm.textContent);
    // (when it was generated)
    const w = doc.getElementById("when");
    const v = document.getElementById("when");
    if (w && v) v.innerHTML = w.innerHTML;
    IN_REFRESH = !!isRefresh;
    try { setup(); } finally { IN_REFRESH = false; }
    if (actedKey) actedShow(actedKey, wasAt, placesOf(actedKey), undo);
    const cards = new Map();
    document.querySelectorAll("details.l1").forEach(d => {
      if (d.offsetParent === null) return;
      const k = anchorOf(d);
      if (!cards.has(k)) cards.set(k, d);
    });
    const same = key && cards.get(key);
    const b = same || key && cards.get(subs.find(k => cards.has(k)));
    const s0 = !b && sec && [...document.querySelectorAll(
      "#content > details.l0")].find(s => sfName(s) === sec);
    // (an entry asked: shown, a card of it seen, in its section first)
    const gc = goto && [...document.querySelectorAll("#content details.l1")]
      .filter(d => entryKey(d) === goto.k && d.style.display !== "none")
      .sort((x, y) => (secOf(y) === goto.sec) - (secOf(x) === goto.sec))[0];
    if (gc) {
      ACTED = null;
      // (at a height asked: kept there, else at the top)
      if (goto.top !== undefined) {
        for (let x = gc.parentElement?.closest("details"); x;
             x = x.parentElement.closest("details")) x.open = true;
        gc.scrollIntoView({block: "start"});
        keepAt(gc, Math.max(goto.top, 60));
      } else showTicket(gc);
      return;
    }
    // (the card in place of the one gone: at the top, under the bar)
    if (same) keepAt(b, top);
    else if (b) landOn(b, "start", false, false);
    else if (s0) landOn(s0, "start", false, false);
    else window.scrollTo(0, y);
    ACTED = null;
  });
}
// The report gathered again (URL: the Refresh one), in place, its progress
// shown meanwhile
// (a page of mine: its sections' sources only asked again, the others as
// gathered last)
const withPage = url => curPage() && /[?&]refresh=/.test(url)
  && !/[?&]report=/.test(url)
  ? url + "&page=" + encodeURIComponent(curPage()) : url;
function refresh(url) {
  if (REFRESHING) return;
  url = withPage(url);
  ACTED = null;
  COMPARE = true;
  REFRESHING = true;
  const btn = document.getElementById("rbtn");
  if (btn) { btn.classList.add("spin"); btn.title = "Refreshing\u2026"; }
  busy(true);
  reload(url, true).catch(() => { location.href = url; })
    .finally(() => {
      REFRESHING = false;
      const b = document.getElementById("rbtn");
      if (b) { b.classList.remove("spin"); b.title = "Refresh"; }
      busy(false);
    });
}
// The ticket or change acted on last (not kept in place by reload)
let ACTED = null;
// How to undo the action of mine reloading the page ({what, f}), offered
// in the message after it
let UNDO = null;
fetch("/state").then(r => r.json()).then(s => { STATE = s; })
  .catch(() => {}).finally(() => { setup(); hashRestore(); betaShow(); });
