// The page: which entries a section of mine takes and keeps, and what the
// background updates report, by the page's own code (node --test)

import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";

// The code of the page (its script), from the first line matching FROM to
// the last one before TO
const js = readFileSync(new URL("../lustredev_cockpit/page.js",
                                import.meta.url), "utf8");
const part = (from, to) => {
  const a = js.search(from), b = js.slice(a).search(to);
  assert.ok(a >= 0 && b > 0, "not found in the page: " + from);
  return js.slice(a, a + b);
};
const code = part(/^function rawChanges/m, /^\/\/ The page shown: what/m)
  + part(/^function mySections/m, /^\/\/ My sections, made before/m)
  + part(/^\/\/ The severities said at the start/m, /^function threadCard/m);

const DAY = 86400, NOW = Date.now() / 1000;

test("the whole script of the page parses", () => {
  assert.doesNotThrow(() => new vm.Script(js, {filename: "page.js"}));
});
const ME = "Jane Doe";

// The page's code in a context of its own, with its globals: TICKETS
// {ticket: [priority, severity, created, updated, assignee, status,
// resolved, reporter]}, CHANGES {num: [subject, url, branch, Change-Id,
// Maloo, author, [uploaders]]}
function page(tickets = {}, changes = {}) {
  const ctx = {TICKETS: tickets, CHANGES: changes,
               STATE: {me: [ME], collapsed: {}},
               sumText: s => s ? s.title : "", saveCollapsed: () => {}};
  vm.createContext(ctx);
  vm.runInContext(code + "\n;this.api = {bySources, byFilters, entryVals,"
                  + " entrySources, FGROUPS, rawChanges, mySections, SEVERITY_RE,"
                  + " SEVERITIES};", ctx);
  return ctx;
}

// An entry of the page, as dressed: KEY its ticket, SRC its reasons
// (its Tracked line), CHANGE its change (a change's card), CHIPS those
// under its title
function entry({key, src, change, chips = [], title = ""}) {
  const sel = {
    ":scope > .note": {dataset: {key}},
    ":scope > summary": {title: (change ? "" : key + " ") + title},
    ":scope > summary .chip.cchg": change
      ? {textContent: "master " + change} : null};
  const all = {
    ":scope > .line": [{textContent: "  Tracked:   " + src.join(", ")
                        + " [" + (change || key) + "]"}],
    ":scope > summary .chips .chip": chips.map(c => ({textContent: c})),
    ".chip.cchg": change ? [{textContent: "master " + change}] : []};
  return {dataset: change ? {card: "1"} : {},
          querySelector: s => sel[s] ?? null,
          querySelectorAll: s => all[s] || []};
}

test("sources: any one chosen, they add up", () => {
  const {api} = page();
  const i = {src: ["reviewed", "component lnet"], key: "1", ticket: "LU-1"};
  assert.ok(api.bySources(i, {mine: ["reviewed"]}));
  assert.ok(api.bySources(i, {mine: ["reviewed"],
                              comps: [{n: "lnet", g: true}]}));
  assert.ok(api.bySources(i, {mine: ["reviewed", "cc"]}));
  assert.ok(!api.bySources(i, {mine: ["cc"]}));
  // (several components: the entries of each)
  const comps = [{n: "lnet", g: true}, {n: "o2iblnd", g: true}];
  assert.ok(api.bySources(i, {comps}));
  assert.ok(api.bySources({src: ["component o2iblnd"], key: "2",
                           ticket: "LU-2"}, {comps}));
  assert.ok(!api.bySources({src: ["component ptlrpc"], key: "3",
                            ticket: "LU-3"}, {comps}));
  // (no source: nothing)
  assert.ok(!api.bySources(i, {}));
});

test("sources: created in an interval of days", () => {
  const at = d => new Date(d + "T12:00:00").getTime() / 1000;
  const {api} = page({"LU-1": ["", "", at("2026-12-05")],
                      "change:7": ["", "", at("2026-12-15")]});
  const t = {src: [], key: "LU-1", ticket: "LU-1"};
  const c = {src: [], key: "7", ticket: "LU-1"};
  const j = (a, b) => ({jfrom: a, jto: b});
  assert.ok(api.bySources(t, j("2026-12-01", "2026-12-05")));
  assert.ok(!api.bySources(t, j("2026-12-06", "2026-12-31")));
  assert.ok(!api.bySources(t, j("2026-11-01", "2026-12-04")));
  assert.ok(api.bySources(t, j("2026-12-01", "")));
  // (the change by Gerrit's date, not the ticket's)
  assert.ok(api.bySources(c, {gfrom: "2026-12-10", gto: "2026-12-20"}));
  assert.ok(!api.bySources(c, {gfrom: "2026-12-01", gto: "2026-12-09"}));
});

test("filters: the ticket's sections and reasons in the todo list", () => {
  const {api} = page({"LU-1": ["", "", 0, 0, "", "Open", false, "",
                               ["Need my action", "Urgent"],
                               ["new comment", "negative vote"]]});
  const v = api.entryVals(entry({key: "LU-1", src: ["cc"]}));
  const row = g => v.vals[api.FGROUPS.findIndex(([n]) => n === g)];
  assert.deepEqual([...row("Todo state")], ["Need my action", "Urgent"]);
  assert.deepEqual([...row("Todo reason")], ["new comment", "negative vote"]);
  assert.ok(api.byFilters(v, {"Todo state": ["Urgent"]}, ""));
  assert.ok(!api.byFilters(v, {"Todo reason": ["blocked"]}, ""));
});

test("sources: by hand, one of them, with subtasks and epic tickets", () => {
  const {api} = page();
  const s = {hand: ["LU-1", "LU-2"]};
  assert.ok(api.bySources({src: ["by hand"], key: "LU-2"}, s));
  assert.ok(api.bySources({src: ["in LU-1"], key: "LU-7"}, s));
  assert.ok(!api.bySources({src: ["by hand"], key: "LU-3"}, s));
  // (with the others too)
  assert.ok(api.bySources({src: ["by hand"], key: "LU-2"},
                          {...s, mine: ["cc"]}));
  assert.ok(api.bySources({src: ["cc"], key: "LU-9"}, {...s, mine: ["cc"]}));
});

test("sources: words of titles, created lately", () => {
  const tickets = {"LU-1": ["", "", NOW - 5 * DAY],
                   "LU-2": ["", "", NOW - 40 * DAY]};
  const changes = {};
  const {api} = page(tickets, changes);
  const j = {comps: [{n: "o2iblnd", j: true}]};
  assert.ok(api.bySources({src: ['title has "o2iblnd"'], key: "LU-1",
                           ticket: "LU-1"}, j));
  assert.ok(api.bySources({src: ["JIRA created"], key: "LU-1",
                           ticket: "LU-1"}, {jdays: 30}));
  assert.ok(!api.bySources({src: ["JIRA created"], key: "LU-2",
                            ticket: "LU-2"}, {jdays: 30}));
});

test("a ticket of mine a source brings: taken (no count of 1)", () => {
  // Mine, tracked too for JIRA created (option B): counted by assignee
  const tickets = {};
  const es = [];
  for (let n = 1; n <= 12; n++) {
    tickets["LU-" + n] = ["Medium", "3", NOW - n * DAY, NOW, ME, "Open",
                          false, ME];
    es.push(entry({key: "LU-" + n, src: ["JIRA created"]}));
  }
  tickets["LU-99"] = ["Medium", "3", NOW, NOW, "WC Triage", "Open", false,
                      "Someone"];
  es.push(entry({key: "LU-99", src: ["JIRA created"]}));
  const {api} = page(tickets);
  const vs = es.map(d => api.entryVals(d))
    .filter(v => api.bySources(v, {jdays: 30}));
  assert.equal(vs.length, 13);
  const kept = vs.filter(v => api.byFilters(v, {Assignee: [ME]}, ""));
  assert.equal(kept.length, 12);
});

test("filters: one of a row, every row", () => {
  const tickets = {"LU-1": ["Critical", "1", NOW, NOW, ME, "Open", false,
                            "Bob"],
                   "LU-2": ["Medium", "3", NOW, NOW, "Ann", "Open", false,
                            "Bob"]};
  const {api} = page(tickets);
  const [a, b] = [entry({key: "LU-1", src: ["watched"]}),
                  entry({key: "LU-2", src: ["watched"]})]
    .map(d => api.entryVals(d));
  const f = {Assignee: [ME, "Ann"]};
  assert.ok(api.byFilters(a, f, "") && api.byFilters(b, f, ""));
  f.Ticket = ["sev 1"];
  assert.ok(api.byFilters(a, f, "") && !api.byFilters(b, f, ""));
  // (its counts: the other rows only)
  const t = api.FGROUPS.findIndex(([g]) => g === "Ticket");
  assert.ok(api.byFilters(b, f, "", t));
  // (the search)
  assert.ok(api.byFilters(a, {}, "lu-1") && !api.byFilters(b, {}, "lu-1"));
});

test("filters: a row left out (\u2260)", () => {
  const tickets = {"LU-1": ["Critical", "1", NOW, NOW, ME, "Open", false,
                            "Bob"],
                   "LU-2": ["Medium", "3", NOW, NOW, "Ann", "Open", false,
                            "Bob"],
                   "LU-3": ["Medium", "3", NOW, NOW, "", "Open", false,
                            "Joe"]};
  const {api} = page(tickets);
  const [a, b, c] = ["LU-1", "LU-2", "LU-3"]
    .map(k => api.entryVals(entry({key: k, src: ["watched"]})));
  const fn = {Assignee: true};
  // (every value left out: those with none of them kept)
  const f = {Assignee: [ME, "Ann"]};
  assert.ok(!api.byFilters(a, f, "", -1, fn));
  assert.ok(!api.byFilters(b, f, "", -1, fn));
  assert.ok(api.byFilters(c, f, "", -1, fn));
  // (no value chosen: nothing left out)
  assert.ok(api.byFilters(a, {}, "", -1, fn));
  // (with a row kept: both)
  const g = {Assignee: [ME], Reporter: ["Bob"]};
  assert.ok(api.byFilters(b, g, "", -1, fn) && !api.byFilters(c, g, "", -1,
                                                                 fn));
});

test("filters: a ticket's people in JIRA, a change's on Gerrit", () => {
  const tickets = {"LU-1": ["", "", NOW - 3 * DAY, NOW, ME, "Open", false,
                            "Bob"]};
  const changes = {"100": ["LU-1 lnet: x", "", "master", "", "", "Ann",
                           ["Ann", "Bot"]]};
  const {api} = page(tickets, changes);
  const g = n => api.FGROUPS.findIndex(([x]) => x === n);
  const t = api.entryVals(entry({key: "LU-1", src: ["watched"]}));
  const c = api.entryVals(entry({key: "LU-1", src: ["reviewed"],
                                 change: "100"}));
  assert.deepEqual([...t.vals[g("Assignee")]], [ME]);
  assert.deepEqual([...t.vals[g("Reporter")]], ["Bob"]);
  assert.deepEqual([...t.vals[g("Author")]], []);
  assert.deepEqual([...c.vals[g("Assignee")]], []);
  assert.deepEqual([...c.vals[g("Author")]], ["Ann"]);
  assert.deepEqual([...c.vals[g("Uploader")]], ["Ann", "Bot"]);
});

test("filters: created, by the entry's own date", () => {
  const tickets = {"LU-1": ["", "", NOW - 3 * DAY], "change:100":
                   ["", "", NOW - 50 * DAY]};
  const {api} = page(tickets);
  const g = api.FGROUPS.findIndex(([x]) => x === "Created");
  const t = api.entryVals(entry({key: "LU-1", src: ["watched"]}));
  const c = api.entryVals(entry({key: "LU-1", src: ["reviewed"],
                                 change: "100"}));
  assert.deepEqual([...t.vals[g]],
                   ["7 days", "14 days", "30 days", "90 days"]);
  assert.deepEqual([...c.vals[g]], ["90 days"]);
});

test("saved sections: the created filters of before, kept", () => {
  const ctx = page();
  ctx.STATE.collapsed.CSECTIONS = JSON.stringify([
    {name: "Old", mine: ["reviewed"], f: {"Gerrit created": ["30 days"],
                                          "JIRA created": ["7 days"]}}]);
  const f = ctx.api.mySections()[0].f;
  assert.deepEqual(Object.keys(f), ["Created"]);
  assert.deepEqual([...f.Created].sort(), ["30 days", "7 days"]);
});

test("background updates: new, gone, moved, other reason, activity", () => {
  const {api} = page();
  const e = (sec, why = "r", last = "1") => ({sec: [sec], why, last,
                                              title: "t"});
  const a = {A: e("S1"), B: e("S1"), C: e("S1"), D: e("S1"), E: e("S1")};
  const b = {A: e("S1"), C: e("S2"), D: e("S1", "x"), E: e("S1", "r", "2"),
             F: e("S1")};
  const kinds = Object.fromEntries(api.rawChanges(a, b)
    .map(r => [r.k, r.kind]));
  assert.deepEqual(kinds, {B: "gone", C: "moved", D: "reason",
                           E: "activity", F: "new"});
});

test("comments: the severity said first, and its color", () => {
  const {api} = page();
  const sev = t => {
    const m = t.match(api.SEVERITY_RE);
    return m ? [m[1].toLowerCase(), api.SEVERITIES[m[1].toLowerCase()]]
      : null;
  };
  assert.deepEqual(sev("(minor) x"), ["minor", "cyel"]);
  assert.deepEqual(sev("[major] y"), ["major", "cred"]);
  assert.deepEqual(sev("(Defect) z"), ["defect", "cred"]);
  assert.deepEqual(sev("(suggestion) a"), ["suggestion", "gsev-rem"]);
  assert.deepEqual(sev("  (style)  Console"), ["style", ""]);
  // (a source, not a severity; a longer word)
  for (const t of ["[Marc Bot] x", "(AI-generated) x", "(minorly) x",
                   "x (minor)"])
    assert.equal(sev(t), null);
});
