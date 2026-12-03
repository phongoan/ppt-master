#!/usr/bin/env python3
"""
PPT Master Desktop Backend Tests

Exercise input validation, project actions, and safe model/API boundaries.

Usage:
    cd skills/ppt-master/scripts && python3 -m unittest tests.test_desktop_backend

Examples:
    python3 -m unittest tests.test_desktop_backend

Dependencies:
    Standard library
"""

from __future__ import annotations

import base64
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
import uuid
import zipfile
from io import BytesIO
from pathlib import Path
from threading import Event, Thread
from types import SimpleNamespace
from unittest.mock import patch

from desktop_backend import _Handler
from desktop_runtime.core import (
    BackendError,
    DesktopBackend,
    _decode_source,
    _docx_text,
    _chat,
    _load_design_rules,
    _prompt,
    _validate_api,
    validate_svg,
)


SVG = (
    '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" '
    'viewBox="0 0 1280 720" lang="en" font-family="Arial" data-pptx-page-role="content">'
    '<rect id="background" x="0" y="0" width="1280" height="720" '
    'fill="#FFFFFF" data-pptx-role="background"/>'
    '<g id="title" data-pptx-bounds="64 48 1152 110"><text x="64" y="112" font-size="44" '
    'font-weight="bold" fill="#202124">A clear presentation title</text></g>'
    '<g id="support" data-pptx-bounds="64 220 1152 380"><text x="64" y="280" font-size="28" '
    'fill="#202124">A concise supporting point, presented as editable text.</text></g></svg>'
)


class DesktopBackendTests(unittest.TestCase):
    def test_server_origin_and_host_allow_only_vite_loopback_bridge(self) -> None:
        for origin, allowed in (
            ("http://localhost:1420", True),
            ("https://preview.example.test", False),
            (None, False),
        ):
            request = SimpleNamespace(headers={"Origin": origin} if origin else {})
            self.assertEqual(_Handler._origin_ok(request, required=True), allowed)
        for host, allowed in (("localhost:8765", True), ("127.0.0.1:8765", True),
                              ("preview.example.test", False)):
            request = SimpleNamespace(headers={"Host": host})
            self.assertEqual(_Handler._host_ok(request), allowed)

    def test_svg_allowlist_rejects_active_and_external_content(self) -> None:
        self.assertIn("viewBox", validate_svg(SVG, 1))
        single_quoted_namespace = SVG.replace(
            'xmlns="http://www.w3.org/2000/svg"', "xmlns='http://www.w3.org/2000/svg'", 1
        )
        normalized = validate_svg(single_quoted_namespace, 1)
        self.assertNotIn("ns0:", normalized)
        self.assertIn('data-pptx-page-role="content"', normalized)
        small_rect = SVG.replace(
            'x="0" y="0" width="1280" height="720"',
            'x="0" y="0" width="40" height="30"', 1,
        )
        self.assertIn('width="40"', validate_svg(small_rect, 1))
        for malformed in (
            SVG.replace('width="1280"', 'width="720"', 1),
            SVG.replace('height="720"', 'height="1280"', 1),
            SVG.replace('data-pptx-page-role="content"', 'data-pptx-page-role="invalid"', 1),
            SVG.replace('id="background" ', ""),
        ):
            with self.subTest(svg=malformed), self.assertRaises(BackendError):
                validate_svg(malformed, 1)
        for text in (
            SVG.replace("<text", '<script id="s"').replace("</text>", "</script>"),
            SVG.replace("#FFFFFF", "url(https://example.invalid/a.svg)"),
            SVG.replace("width=\"1280\"", "onload=\"alert(1)\" width=\"1280\""),
            SVG.replace("</svg>", '<g><svg viewBox="0 0 1280 720"/></g></svg>', 1),
        ):
            with self.subTest(svg=text), self.assertRaises(BackendError):
                validate_svg(text, 1)

    def test_api_requires_https_or_local_http(self) -> None:
        self.assertEqual(_validate_api({"base_url": "http://localhost:11434/v1",
                                        "model": "local", "api_key": "x"})[1], "local")
        self.assertEqual(_validate_api({"base_url": "http://127.0.0.2:9000/v1",
                                        "model": "local", "api_key": "x"})[1], "local")
        for url in ("http://example.com/v1", "https://user:pass@example.com/v1",
                    "file:///tmp/api"):
            with self.subTest(url=url), self.assertRaises(BackendError):
                _validate_api({"base_url": url, "model": "m", "api_key": "k"})

        for api in (
            {"base_url": 123, "model": "m", "api_key": "k"},
            {"base_url": "https://example.com:99999/v1", "model": "m", "api_key": "k"},
        ):
            with self.subTest(api=api), self.assertRaises(BackendError):
                _validate_api(api)

    def test_provider_wait_is_interruptible_without_exposing_credentials(self) -> None:
        started, release = Event(), Event()

        class SlowOpener:
            def open(self, request: object, timeout: int) -> object:
                started.set()
                release.wait(2)
                raise OSError("transport detail")

        with tempfile.TemporaryDirectory() as temporary:
            cancel_path = Path(temporary) / "cancel"
            outcome: list[BaseException] = []

            def request() -> None:
                try:
                    _chat(
                        ("https://provider.example/v1", "model", "private-key"),
                        [{"role": "user", "content": "source"}],
                        Event(), cancel_path,
                    )
                except BaseException as exc:
                    outcome.append(exc)

            with patch("desktop_runtime.core.build_opener", return_value=SlowOpener()):
                worker = Thread(target=request)
                worker.start()
                self.assertTrue(started.wait(1))
                cancel_path.touch()
                worker.join(0.5)
                release.set()
            self.assertFalse(worker.is_alive())
            self.assertEqual(len(outcome), 1)
            self.assertIsInstance(outcome[0], BackendError)
            self.assertEqual(str(outcome[0]), "Generation cancelled.")
            self.assertNotIn("private-key", str(outcome[0]))

    def test_text_and_docx_source_formats(self) -> None:
        self.assertEqual(_decode_source({"source": "brief"}), "brief")
        document = BytesIO()
        xml = (b'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
               b'<w:body><w:p><w:r><w:t>DOCX text</w:t></w:r></w:p></w:body></w:document>')
        with zipfile.ZipFile(document, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("word/document.xml", xml)
        content = base64.b64encode(document.getvalue()).decode("ascii")
        result = _decode_source({"files": [{"name": "source.docx", "content_base64": content}]})
        self.assertEqual(result, "DOCX text")
        with self.assertRaises(BackendError):
            _docx_text(b"not a zip archive")

    def test_prompt_matches_required_root_and_missing_rules_fail_closed(self) -> None:
        system = _prompt("fact", "title", 1, "minimal", "")[0]["content"]
        self.assertIn('width="1280" height="720"', system)
        self.assertIn('data-pptx-page-role="content"', system)
        with tempfile.TemporaryDirectory() as temporary:
            with self.assertRaises(BackendError):
                _load_design_rules(Path(temporary))

    def test_generate_persists_no_api_key_and_uses_canonical_tools(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            backend = DesktopBackend(Path(temporary), Path(__file__).resolve().parents[2])
            identifier = str(uuid.uuid4())
            request = {
                "action": "generate", "id": identifier, "title": "Test deck", "source": "Brief",
                "slide_count": 1, "style": "minimal",
                "api": {"base_url": "https://api.example.test/v1", "model": "test", "api_key": "secret-key"},
            }
            response = json.dumps({"slides": [{"svg": SVG}]})
            calls: list[tuple[str, list[str]]] = []
            checker_calls = 0

            def fake_tool(name: str, args: list[str], project: dict[str, object]) -> tuple[int, str]:
                nonlocal checker_calls
                calls.append((name, args))
                if name == "svg_quality_checker.py":
                    checker_calls += 1
                    validation = backend._project_dir(identifier) / "validation"
                    (validation / "svg_quality_report.json").write_text(
                        json.dumps({"categories": {"blocking": {
                            "count": 1 if checker_calls == 1 else 0,
                            "issues": [{"message": "Use bounded root groups"}] if checker_calls == 1 else [],
                        }}}), encoding="utf-8")
                    if checker_calls == 1:
                        return 1, "checker findings"
                else:
                    output = Path(args[args.index("--output") + 1])
                    output.write_bytes(b"PPTX fixture")
                return 0, ""

            with patch("desktop_runtime.core._chat", side_effect=[response, response]) as chat, patch.object(
                backend, "_tool", side_effect=fake_tool
            ):
                project = backend.dispatch(request)
            self.assertEqual(project["status"], "completed")
            self.assertEqual(chat.call_count, 2)
            self.assertIn("Use bounded root groups", chat.call_args_list[1].args[1][-1]["content"])
            state = (backend._project_dir(identifier) / "project.json").read_text(encoding="utf-8")
            self.assertNotIn("secret-key", state)
            self.assertNotIn('"source"', state)
            self.assertIn("--canonical-authoring", calls[0][1])
            self.assertIn("--quick-generate", calls[0][1])
            self.assertIn("--no-notes", calls[2][1])
            self.assertEqual(backend.dispatch({"action": "export", "id": identifier})["name"],
                             "Test_deck.pptx")

    def test_saved_preview_is_revalidated_before_return(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            backend = DesktopBackend(Path(temporary), Path(__file__).resolve().parents[2])
            project = {"id": str(uuid.uuid4()), "status": "running", "slides": [
                {"name": "01_slide.svg", "svg": SVG.replace("</svg>", "<script>alert(1)</script></svg>")},
            ]}
            self.assertEqual(backend._public(project)["slides"], [])

    @unittest.skipUnless(importlib.util.find_spec("pptx"), "Requires desktop runtime dependencies")
    def test_real_canonical_export_smoke(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            backend = DesktopBackend(Path(temporary), Path(__file__).resolve().parents[2])
            identifier = str(uuid.uuid4())
            project_dir = backend._project_dir(identifier)
            (project_dir / "svg_output").mkdir(parents=True)
            (project_dir / "validation").mkdir()
            (project_dir / "svg_output" / "01_slide.svg").write_text(SVG, encoding="utf-8")
            checker = subprocess.run(
                [
                sys.executable,
                    str(backend.skill / "scripts" / "svg_quality_checker.py"),
                    str(project_dir), "--quick-generate", "--canonical-authoring", "--stage", "final", "--json",
                ],
                capture_output=True, text=True, timeout=120, check=False,
            )
            self.assertEqual(checker.returncode, 0, checker.stdout[-3000:] + checker.stderr[-3000:])
            report_path = project_dir / "validation" / "svg_quality_report.json"
            report = json.loads(report_path.read_text(encoding="utf-8"))
            self.assertIsInstance(report["categories"]["blocking"]["issues"], list)
            report["categories"]["blocking"] = {
                "count": 1, "issues": [{"message": "fixture blocking issue"}],
            }
            report_path.write_text(json.dumps(report), encoding="utf-8")
            self.assertIn("fixture blocking issue", DesktopBackend._checker_findings(project_dir))
            report["categories"]["blocking"] = {"count": 0, "issues": []}
            report_path.write_text(json.dumps(report), encoding="utf-8")
            output = project_dir / "output.pptx"
            code, details = backend._tool(
                "svg_to_pptx.py",
                [str(project_dir), "--quick-generate", "--no-notes", "--output", str(output)],
                {"id": identifier},
            )
            self.assertEqual(code, 0, details)
            self.assertTrue(output.is_file())
            with zipfile.ZipFile(output) as presentation:
                slide_xml = presentation.read("ppt/slides/slide1.xml")
                self.assertIn(b"A clear presentation title", slide_xml)
                self.assertIn(b"A concise supporting point", slide_xml)

    def test_one_shot_status_preserves_live_generation_and_recovers_dead_process(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            backend = DesktopBackend(Path(temporary), Path(__file__).resolve().parents[2])
            identifier = str(uuid.uuid4())
            project_dir = backend._project_dir(identifier)
            for folder in ("svg_output", "validation", "exports"):
                (project_dir / folder).mkdir(parents=True, exist_ok=True)
            project = {
                "id": identifier,
                "title": "Running",
                "generation_pid": os.getpid(),
                "generation_process_identity": backend._process_identity(os.getpid()),
                "status": "running",
                "stage": "authoring",
                "progress": 15,
                "slides": [],
                "created_at": "2026-01-01T00:00:00+00:00",
            }
            backend._save(project)
            active = backend.dispatch({"action": "status", "id": identifier})
            self.assertEqual(active["status"], "running")
            self.assertNotIn("source", active)
            backend.recover_interrupted()
            self.assertEqual(backend.dispatch({"action": "status", "id": identifier})["status"], "running")
            project["generation_process_identity"] = "another-process-instance"
            backend._save(project)
            stale = backend.dispatch({"action": "status", "id": identifier})
            self.assertEqual(stale["status"], "failed")
            self.assertIn("interrupted", stale["stage"])
            project.update(
                status="running",
                generation_process_identity=backend._process_identity(os.getpid()),
            )
            project["generation_pid"] = 2_147_483_647
            backend._save(project)
            backend.recover_interrupted()
            stale = backend.dispatch({"action": "status", "id": identifier})
            self.assertEqual(stale["status"], "failed")
            self.assertIn("interrupted", stale["stage"])

    def test_project_ids_are_strict(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            backend = DesktopBackend(Path(temporary), Path(__file__).resolve().parents[2])
            with self.assertRaises(BackendError):
                backend.dispatch({"action": "status", "id": "../outside"})
