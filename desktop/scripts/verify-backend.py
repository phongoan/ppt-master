#!/usr/bin/env python3
"""Verify a packaged desktop backend outside the source checkout.

Usage:
    python desktop/scripts/verify-backend.py --backend <executable>

Dependencies:
    Python standard library
"""

import argparse
import json
import os
import subprocess
import tempfile
import zipfile
from pathlib import Path


SVG = (
    '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" '
    'viewBox="0 0 1280 720" lang="en" font-family="Arial" data-pptx-page-role="content">'
    '<rect id="background" x="0" y="0" width="1280" height="720" '
    'fill="#FFFFFF" data-pptx-role="background"/>'
    '<g id="title" data-pptx-bounds="64 48 1152 110">'
    '<text x="64" y="112" font-size="44" font-weight="bold" fill="#202124">'
    'Windows packaged backend</text></g>'
    '<g id="body" data-pptx-bounds="64 220 1152 380">'
    '<text x="64" y="280" font-size="28" fill="#202124">'
    'Native editable PowerPoint text.</text></g></svg>'
)


def verify_backend(executable: Path) -> None:
    """Require JSON dispatch, canonical checking, and native export to work frozen."""
    executable = executable.resolve(strict=True)
    skill = executable.parent / "_internal" / "skill"
    if not (skill / "scripts" / "svg_quality_checker.py").is_file():
        raise RuntimeError("Packaged skill resources are missing.")
    with tempfile.TemporaryDirectory(prefix="ppt-master-frozen-") as temporary:
        root = Path(temporary)
        env = os.environ.copy()
        for name in ("PYTHONPATH", "PYTHONHOME", "PPT_MASTER_SKILL_DIR"):
            env.pop(name, None)
        env["PPT_MASTER_DESKTOP_DATA"] = str(root / "data")
        env["PYTHONIOENCODING"] = "utf-8"

        def run(arguments: list[str], request: dict | None = None) -> subprocess.CompletedProcess:
            result = subprocess.run(
                [str(executable), *arguments],
                input=json.dumps(request).encode("utf-8") if request is not None else None,
                capture_output=True, cwd=root, env=env, timeout=180, check=False,
            )
            if result.returncode != 0:
                detail = (result.stdout + result.stderr).decode("utf-8", errors="replace")
                raise RuntimeError(f"Packaged backend failed ({arguments[0]}):\n{detail[-12000:]}")
            return result

        result = json.loads(run(["--request"], {"action": "list"}).stdout)
        if result != {"ok": True, "data": {"projects": []}}:
            raise RuntimeError("Packaged JSON request did not return an empty project list.")
        project = root / "smoke-project"
        (project / "svg_output").mkdir(parents=True)
        (project / "validation").mkdir()
        (project / "svg_output" / "01_slide.svg").write_text(SVG, encoding="utf-8")
        run(["--tool", "svg_quality_checker.py", str(project), "--quick-generate",
             "--canonical-authoring", "--stage", "final", "--json"])
        report = json.loads((project / "validation" / "svg_quality_report.json").read_text(encoding="utf-8"))
        if report["categories"]["blocking"]["count"] != 0:
            raise RuntimeError("Packaged checker reported blocking issues.")
        output = project / "smoke.pptx"
        run(["--tool", "svg_to_pptx.py", str(project), "--quick-generate", "--no-notes",
             "--output", str(output)])
        with zipfile.ZipFile(output) as presentation:
            slide = presentation.read("ppt/slides/slide1.xml")
            if b"Windows packaged backend" not in slide or b"Native editable PowerPoint text." not in slide:
                raise RuntimeError("Packaged export did not preserve native text.")
    print("Packaged backend verified: JSON, canonical quality gate, and native PPTX export.")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Smoke-test the packaged desktop backend.")
    parser.add_argument("--backend", required=True, type=Path)
    args = parser.parse_args(argv)
    verify_backend(args.backend)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
