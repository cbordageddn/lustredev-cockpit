"""The entry point"""

import locale
import os
import sys

from .common import BETA_CONSOLE, CONFIG_FILE, warn
from .options import parse_args
from .report import Report
from .server import serve
from .tools import HAVE_TOOLS


def main():
    locale.setlocale(locale.LC_ALL, "")
    o = parse_args()
    print(BETA_CONSOLE, file=sys.stderr, flush=True)
    if (o.use_jira or o.use_gerrit) and not HAVE_TOOLS:
        warn("the jira_tool and gerrit_cli packages are not available, "
             "-J -G implied")
        o.use_jira = o.use_gerrit = False
    if o.repo and not os.path.isdir(o.repo):
        sys.exit(f"{o.repo}: no such repository (repo in {CONFIG_FILE})")
    if o.serve is not None:
        serve(o)
    else:
        Report(o).run()
