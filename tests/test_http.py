"""The web server: only the page itself may use it, not another site open
in the browser (python3 -m unittest, from the tests directory)"""

import http.client
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
TOOL = os.path.join(HERE, "..", "lustredev-cockpit")


class Server(unittest.TestCase):
    """A server without JIRA nor Gerrit, on empty config and cache
    directories, asked as the page and as another site"""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        env = dict(os.environ, XDG_CONFIG_HOME=cls.tmp.name + "/config",
                   XDG_CACHE_HOME=cls.tmp.name + "/cache")
        os.makedirs(env["XDG_CONFIG_HOME"] + "/lustredev-cockpit")
        with open(env["XDG_CONFIG_HOME"] + "/lustredev-cockpit/config.ini",
                  "w") as f:
            f.write("[defaults]\nrepo =\nreports =\n")
        cls.proc = subprocess.Popen(
            [sys.executable, TOOL, "-J", "-G", "-p", "0"], env=env,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        cls.port = None
        deadline = time.time() + 60
        while time.time() < deadline and cls.port is None:
            line = cls.proc.stdout.readline()
            m = re.search(r"http://localhost:(\d+)/", line)
            if m:
                cls.port = int(m.group(1))
        if cls.port is None:
            cls.proc.kill()
            raise RuntimeError("the server did not start")

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        cls.proc.wait(10)
        cls.proc.stdout.close()
        cls.tmp.cleanup()

    def ask(self, method, path, body=None, headers=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=30)
        h = {"Host": f"localhost:{self.port}"}
        h.update(headers or {})
        c.request(method, path, body=body, headers=h)
        r = c.getresponse()
        r.read()
        c.close()
        return r.status

    def note(self, headers):
        return self.ask("POST", "/note", json.dumps(
            {"key": "LU-1", "text": "a note"}), headers)

    def test_page(self):
        self.assertEqual(self.ask("GET", "/state"), 200)
        self.assertEqual(self.ask("GET", "/state", headers={
            "Host": f"127.0.0.1:{self.port}"}), 200)

    def test_other_host(self):
        # (a name of another site pointing here: refused, nothing read)
        self.assertEqual(self.ask("GET", "/state", headers={
            "Host": f"evil.example:{self.port}"}), 403)
        self.assertEqual(self.ask("GET", "/state", headers={
            "Host": "localhost:1"}), 403)

    def test_post_of_the_page(self):
        self.assertEqual(self.note({
            "Content-Type": "application/json",
            "Origin": f"http://localhost:{self.port}"}), 200)

    def test_post_of_another_site(self):
        self.assertEqual(self.note({
            "Content-Type": "application/json",
            "Origin": "https://evil.example"}), 403)

    def test_post_not_json(self):
        # (what another site may send without asking: a form, a text)
        for t in ("text/plain", "application/x-www-form-urlencoded",
                  "multipart/form-data; boundary=x"):
            self.assertEqual(self.note({"Content-Type": t}), 415)


if __name__ == "__main__":
    unittest.main()
