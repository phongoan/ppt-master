import ast
import importlib.util
import sys
from pathlib import Path

from PyInstaller.utils.hooks import collect_data_files, collect_submodules


desktop_root = Path(SPECPATH).resolve().parent
repo_root = desktop_root.parent
skill_root = repo_root / "skills" / "ppt-master"
scripts_root = skill_root / "scripts"
entrypoint = scripts_root / "desktop_backend.py"
if not entrypoint.is_file():
    raise SystemExit(
        "Missing skills/ppt-master/scripts/desktop_backend.py; the desktop backend "
        "entrypoint must be added before packaging."
    )

datas = []
excluded_directories = {
    "__pycache__", "tests", "local", ".git", ".venv", "venv", "node_modules",
    "build", "dist", "projects",
}
for directory in ("scripts", "references", "workflows", "templates"):
    source_root = skill_root / directory
    for path in source_root.rglob("*"):
        relative = path.relative_to(source_root)
        if (
            path.is_symlink()
            or not path.is_file()
            or path.suffix == ".pyc"
            or path.name.casefold().startswith(".env")
            or any(part.casefold() in excluded_directories for part in relative.parts[:-1])
        ):
            continue
        destination = Path("skill") / directory / relative.parent
        datas.append((str(path), destination.as_posix()))

for filename in ("SKILL.md", "LICENSE", "SPONSORS.md", "SPONSORS_CN.md"):
    datas.append((str(skill_root / filename), "skill"))

hiddenimports = [
    "mammoth",
    "numpy",
    "requests",
    "xlsxwriter",
    "yaml",
]
for package in ("pptx", "PIL", "pathops", "uharfbuzz", "lxml", "mammoth", "requests", "xlsxwriter"):
    hiddenimports += collect_submodules(package)

# Local sources run via runpy, so Analysis cannot see their standard-library imports.
stdlib_imports = set()
for source in scripts_root.rglob("*.py"):
    if any(part in excluded_directories for part in source.relative_to(scripts_root).parts[:-1]):
        continue
    tree = ast.parse(source.read_text(encoding="utf-8"), filename=str(source))
    for node in ast.walk(tree):
        names = []
        if isinstance(node, ast.Import):
            names = [alias.name for alias in node.names]
        elif isinstance(node, ast.ImportFrom) and not node.level and node.module:
            names = [node.module, *(f"{node.module}.{alias.name}" for alias in node.names)]
        for name in names:
            if name.split(".")[0] not in sys.stdlib_module_names:
                continue
            try:
                if importlib.util.find_spec(name) is not None:
                    stdlib_imports.add(name)
            except (ImportError, AttributeError, ValueError):
                continue
hiddenimports += sorted(stdlib_imports)

datas += collect_data_files("pptx")
datas += collect_data_files("PIL")

local_modules = {
    path.stem for path in scripts_root.glob("*.py") if path.name != "desktop_backend.py"
}
local_modules.update(
    path.name
    for path in scripts_root.iterdir()
    if path.is_dir() and path.name.casefold() not in excluded_directories
)

a = Analysis(
    [str(entrypoint)],
    pathex=[str(scripts_root)],
    binaries=[],
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[
        *sorted(local_modules),
        "fitz",
        "pymupdf",
        "edge_tts",
        "google",
        "google.genai",
        "openai",
        "anthropic",
        "fal_client",
        "replicate",
        "flask",
        "cv2",
        "rapidocr",
        "onnxruntime",
    ],
    noarchive=False,
)
pyz = PYZ(a.pure)
exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="ppt-master-backend",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=True,
    disable_windowed_traceback=False,
)
coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name="ppt-master-backend",
)
