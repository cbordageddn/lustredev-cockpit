"""The jira and gerrit tools' Python packages, the script re-run with their
interpreter when needed"""

import os
import shutil
import sys

__all__ = ["HAVE_TOOLS", "GerritCommentsClient", "MalooClient",
           "_adf_to_text", "_get_cloud_projects", "click", "get_client",
           "maloo_config"]


def _tools_python():
    """The interpreter of the gc or jira command, if it is another one."""
    for cmd in ("gc", "jira"):
        path = shutil.which(cmd)
        if not path:
            continue
        try:
            with open(os.path.realpath(path)) as f:
                first = f.readline()
        except OSError:
            continue
        if first.startswith("#!"):
            interp = first[2:].strip().split()[0]
            if os.path.abspath(interp) != os.path.abspath(sys.executable):
                return interp
    return None


try:
    import click
    from gerrit_cli.client import GerritCommentsClient
    from jira_tool.client import _adf_to_text
    from jira_tool.commands._helpers import _get_cloud_projects, get_client
    HAVE_TOOLS = True
except ImportError:
    interp = _tools_python()
    if interp and not os.environ.get("LUSTREDEV_COCKPIT_REEXEC"):
        os.environ["LUSTREDEV_COCKPIT_REEXEC"] = "1"
        os.execv(interp, [interp, os.path.abspath(sys.argv[0])]
                 + sys.argv[1:])
    HAVE_TOOLS = False
    click = GerritCommentsClient = _adf_to_text = None
    _get_cloud_projects = get_client = None

# (Maloo's test queue: optional)
try:
    from maloo_tool.client import MalooClient
    from maloo_tool.config import load_config as maloo_config
except ImportError:
    MalooClient = maloo_config = None
