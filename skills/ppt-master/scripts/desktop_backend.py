#!/usr/bin/env python3
"""
PPT Master Windows Desktop Backend

Provide one-shot JSON commands and a localhost-only development HTTP API.

Usage:
    python3 scripts/desktop_backend.py --request   # one JSON object from stdin
    python3 scripts/desktop_backend.py --serve     # HTTP API on 127.0.0.1:8765

Examples:
    echo '{"action":"list"}' | python3 scripts/desktop_backend.py --request

Request limits:
    Maximum request body: 24,000,000 UTF-8 bytes.
    Source text: 1,000,000 bytes; at most 10 files, 8,000,000 bytes each and
    16,000,000 bytes total; provider response: 4,000,000 bytes; SVG: 350,000 bytes each.
    PPTX save/export: 64 MiB. --serve has no configurable CLI flags.

Dependencies:
    Standard library and the bundled PPT Master scripts
"""

from __future__ import annotations

import argparse
import contextlib
import json
import runpy
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Optional

_SCRIPTS_DIR = Path(__file__).resolve().parent
if str(_SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(_SCRIPTS_DIR))
if getattr(sys, "frozen", False):
    _BUNDLED_SCRIPTS_DIR = Path(sys._MEIPASS) / "skill" / "scripts"
    sys.path.insert(0, str(_BUNDLED_SCRIPTS_DIR))

from console_encoding import configure_utf8_stdio  # noqa: E402
from desktop_runtime.core import MAX_REQUEST_BYTES, BackendError, DesktopBackend  # noqa: E402

configure_utf8_stdio()


def _dispatch_tool(argv: list[str]) -> int:
    """Run one allowlisted bundled script under the frozen interpreter."""
    if len(argv) < 1 or argv[0] not in {"svg_quality_checker.py", "svg_to_pptx.py"}:
        print("Unknown bundled tool.", file=sys.stderr)
        return 2
    tool = argv[0]
    root = Path(getattr(sys, "_MEIPASS", _SCRIPTS_DIR.parent)) / "skill"
    script = root / "scripts" / tool
    if not script.is_file():
        print("Bundled PPT Master tool is unavailable.", file=sys.stderr)
        return 2
    script_dir = str(script.parent)
    if script_dir not in sys.path:
        sys.path.insert(0, script_dir)
    sys.argv = [str(script), *argv[1:]]
    try:
        runpy.run_path(str(script), run_name="__main__")
    except SystemExit as exc:
        return int(exc.code) if isinstance(exc.code, int) else 0
    return 0


class _Handler(BaseHTTPRequestHandler):
    backend: DesktopBackend
    server_version = "PPTMasterDesktop/1"
    sys_version = ""

    def _send(self, code: int, value: dict[str, object]) -> None:
        raw = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(raw)

    def _origin_ok(self, *, required: bool) -> bool:
        origin = self.headers.get("Origin")
        return origin == "http://localhost:1420" or (not required and origin is None)

    def _host_ok(self) -> bool:
        return self.headers.get("Host", "").casefold() in {
            "localhost:8765", "127.0.0.1:8765",
        }

    def do_GET(self) -> None:
        if not self._host_ok() or not self._origin_ok(required=False):
            self._send(403, {"ok": False, "error": "Request origin is not allowed."})
            return
        if self.path != "/health":
            self._send(404, {"ok": False, "error": "Not found."})
            return
        self._send(200, {"ok": True, "data": {"status": "ready"}})

    def do_POST(self) -> None:
        if self.path != "/api" or not self._host_ok() or not self._origin_ok(required=True):
            self._send(403, {"ok": False, "error": "Request origin is not allowed."})
            return
        if self.headers.get_content_type() != "application/json":
            self._send(415, {"ok": False, "error": "Content-Type must be application/json."})
            return
        try:
            length = int(self.headers.get("Content-Length", "-1"))
        except ValueError:
            length = -1
        if length < 0 or length > MAX_REQUEST_BYTES:
            self._send(413, {"ok": False, "error": "Request body is missing or too large."})
            return
        try:
            request = json.loads(self.rfile.read(length).decode("utf-8"))
            result = self.backend.dispatch(request, background=True)
            self._send(200, {"ok": True, "data": result})
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send(400, {"ok": False, "error": "Request body is not valid JSON."})
        except BackendError as exc:
            self._send(400, {"ok": False, "error": str(exc)})
        except (OSError, ValueError):
            self._send(400, {"ok": False, "error": "Request could not be completed safely."})

    def log_message(self, format: str, *args: object) -> None:
        print("[desktop-http] " + (format % args), file=sys.stderr)


def build_parser() -> argparse.ArgumentParser:
    """Build the desktop backend command line parser."""
    parser = argparse.ArgumentParser(
        description="PPT Master Windows desktop JSON backend.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--request", action="store_true", help="Read one JSON request from stdin")
    mode.add_argument("--serve", action="store_true", help="Serve the localhost development API")
    mode.add_argument("--tool", metavar="SCRIPT", help=argparse.SUPPRESS)
    return parser


def main(argv: Optional[list[str]] = None) -> int:
    """Run one JSON request, the local API, or a bundled frozen tool."""
    values = list(sys.argv[1:] if argv is None else argv)
    if values and values[0] == "--tool":
        return _dispatch_tool(values[1:])
    parser = build_parser()
    args = parser.parse_args(values)
    if args.tool:
        parser.error("--tool must be the first argument")
    try:
        backend = DesktopBackend()
        if args.serve:
            server = ThreadingHTTPServer(("127.0.0.1", 8765), _Handler)
            server.daemon_threads = True
            backend.recover_interrupted()
            _Handler.backend = backend
            print("Desktop API ready on 127.0.0.1:8765", file=sys.stderr)
            try:
                server.serve_forever()
            finally:
                server.server_close()
            return 0
        try:
            raw = sys.stdin.buffer.read(MAX_REQUEST_BYTES + 1)
            if len(raw) > MAX_REQUEST_BYTES:
                response = {"ok": False, "error": "Request body is too large."}
                print(json.dumps(response, ensure_ascii=False, separators=(",", ":")))
                return 1
            request = json.loads(raw.decode("utf-8"))
            with contextlib.redirect_stdout(sys.stderr):
                data = backend.dispatch(request)
            response = {"ok": True, "data": data}
        except BackendError as exc:
            response = {"ok": False, "error": str(exc)}
        except (json.JSONDecodeError, UnicodeDecodeError):
            response = {"ok": False, "error": "Request body is not valid JSON."}
        except (OSError, ValueError, TypeError):
            response = {"ok": False, "error": "Request could not be completed safely."}
        print(json.dumps(response, ensure_ascii=False, separators=(",", ":")))
        return 0 if response["ok"] else 1
    except BackendError as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        return 1
    except (OSError, ValueError):
        print(json.dumps({"ok": False, "error": "Desktop backend could not start safely."}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
