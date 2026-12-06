"""Local-first test server: serves docs/testing/fixtures, logs /__log?..., answers /__order?status=N, /file?k=ok|empty|html|big.
Usage: python lf_server.py <port> <logfile>"""
import sys, time, functools
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlparse, parse_qs, unquote

LOG = Path(sys.argv[2])


class H(SimpleHTTPRequestHandler):
    def _log(self, s):
        with LOG.open("a", encoding="utf-8") as f:
            f.write(f"{time.time():.1f} {s}\n")

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _send(self, code, body=b"", ctype="text/plain", extra=()):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        for k, v in extra:
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):  # noqa: N802
        u = urlparse(self.path)
        if u.path == "/__log":
            self._log(unquote(u.query))
            return self._send(204)
        if u.path == "/file":
            k = parse_qs(u.query).get("k", ["ok"])[0]
            if k == "404":
                return self._send(404, b"<h1>Not found</h1>", "text/html")
            body = {"empty": b"", "html": b"<!doctype html><h1>Your session expired. Error 500</h1>"}.get(k, b"date,amount\n2026-01-01,100\n")
            return self._send(200, body, "application/octet-stream", [("Content-Disposition", 'attachment; filename="statement.csv"')])
        return super().do_GET()

    def do_POST(self):  # noqa: N802
        u = urlparse(self.path)
        n = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(n).decode("utf-8", "replace")
        if u.path == "/__order":
            code = int(parse_qs(u.query).get("status", ["200"])[0])
            self._log(f"ORDER {code} {body}")
            return self._send(code, b'{"ok":%s}' % (b"true" if code < 400 else b"false"), "application/json")
        self._log("POST " + self.path)
        return self._send(204)

    def log_message(self, *a):
        pass


root = Path(__file__).resolve().parent.parent
ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), functools.partial(H, directory=str(root))).serve_forever()
