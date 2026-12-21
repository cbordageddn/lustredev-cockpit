# Working on lustredev-cockpit

How the code is organised is in README.md ("Layout"). The rules below
are what an agent needs before changing it.

## Checks

- Run `tests/run` after a change (Python and Node tests, offline, a few
  seconds). It uses the Python of the `gc` command, or `$LD_PYTHON`.
- Python: PEP 8, 79 columns at most; `pyflakes` and
  `pycodestyle --max-line-length=79` on the files changed.
- Check the page in a browser (Playwright and chromium work) on a server
  started on a copy of the user's state, never on the user's own:
  ```
  mkdir -p /tmp/ldtest/cache /tmp/ldtest/config
  cp -r ~/.cache/lustredev-cockpit /tmp/ldtest/cache/
  cp -r ~/.config/lustredev-cockpit /tmp/ldtest/config/
  XDG_CACHE_HOME=/tmp/ldtest/cache XDG_CONFIG_HOME=/tmp/ldtest/config \
      ./lustredev-cockpit -p 8787
  ```
  Stop it and remove the copy afterwards. The server reads its files
  when it starts: restart it to test a change.
- Never post anything on Gerrit or JIRA in a test (a comment, a reply, a
  reviewer, a status): intercept the request (Playwright's `page.route`)
  and answer it locally. The user's own scripts (actions) are not run
  either: replace them in the copy.

## The page: page.html, page.css, page.js

- `page.html` is a Python format string (`page.py` fills it): its own
  braces are doubled (`{{ }}`), and `{name}` stands for a value.
- `page.css` and `page.js` are plain files, put in as they are: braces as
  in normal CSS and JS, never `{name}`.
- The script gets the server's values from JSON blocks: `pconf` (add a
  value to `conf` in `page.py`, read it from `PCONF`), `tmeta`
  (`TICKETS`) and `cmeta` (`CHANGES`).
- A name defined twice at the top level of `page.js` stops the whole
  script: `tests/run` checks that it parses, run it.

## The web service

It answers only the page itself (`allowed` in `server.py`): the right
`Host`, no other `Origin`, POSTs in JSON. Keep it so for any new
endpoint; `tests/test_http.py` checks it.

## Commits

End the message with the model actually running:
`Co-authored-by: <model name> <noreply@anthropic.com>`, e.g.
`Co-authored-by: Claude Opus 5.5 <noreply@anthropic.com>`.
