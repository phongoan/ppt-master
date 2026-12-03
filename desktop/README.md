# PPT Master for Windows

A desktop MVP built with Tauri 2, React, and the existing Python SVG-to-PPTX toolchain. It creates editable PowerPoint files without requiring end users to install Python or an agent host.

## Scope

- Paste source content or attach UTF-8 TXT/Markdown and DOCX files.
- Generate 1–6 slides using an OpenAI-compatible Chat Completions endpoint.
- Choose an editorial, midnight, or minimal visual direction.
- Preview generated slides, inspect progress, cancel a task, and reopen local project history.
- Save the resulting editable PPTX using a native Windows save dialog.

The MVP does not support PDF, existing-PPTX editing, image generation, web research, templates, narration, or video. It uses a restricted, text-and-vector subset of the Quick generation pipeline. Slide previews are available after generation, not an interactive SVG editor or the Default workflow's live-preview stage.

An AI provider connection is required unless the user supplies a compatible local inference server. Requests can incur provider charges. Source content and attached document text are sent to the configured endpoint. API keys stay in process memory for the session; they are not saved in project history or frontend storage. The app does not ship a shared key.

## Build the Windows installer

Build on **Windows x64**, with:

1. Python 3.12 x64, including the Python launcher (`py`).
2. Node.js/npm supported by the Vite version in `package.json`.
3. Rust's MSVC toolchain, and Visual Studio Build Tools with **Desktop development with C++** and a Windows SDK.
4. Internet access to download the declared build dependencies and installer tooling.

From the repository root in PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\desktop\scripts\build-windows.ps1
```

The script builds an isolated Python backend, then the React frontend and Tauri NSIS installer. The installer is written under `desktop/src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/`. This is a build command, not a prebuilt installer download. Build dependencies are needed only by the developer; the installed application includes its Python runtime. WebView2 must be available on the target computer; the configured installer bootstraps it when missing and can require an internet connection.

The installer is **unsigned**. Production distribution needs a Windows code-signing certificate and a signed release process; this repository does not contain signing credentials. Windows may display a SmartScreen warning for an unsigned build.

## Windows build automation

The repository includes `.github/workflows/windows-desktop.yml`. It runs on a
Windows Server 2022 x64 runner when the desktop code is pushed to a `hoplite/**`
branch, or can be started manually after the workflow exists on the default
branch. It builds the actual NSIS installer and retains it as the
`ppt-master-windows-x64` Actions artifact together with SHA-256 checksums.
The artifact is unsigned; the workflow does not publish a GitHub Release,
merge branches, or use an AI provider key.

Before bundling, the build now verifies the **packaged executable**, not the
source interpreter: it checks JSON dispatch, runs the canonical SVG quality
gate through frozen tool dispatch, exports a sample PPTX, and checks its native
text. These checks run from a temporary directory without `PYTHONPATH`,
`PYTHONHOME`, or a source-tree skill override. A build cannot succeed merely
because the `list` command works or the frontend was skipped.

## Local development

Install the desktop runtime requirements into a virtual environment, then install the frontend dependencies:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r desktop\requirements-runtime.txt
npm --prefix desktop ci
```

For the native app, prepare the backend using the build script first; see that script for its available options. For browser-only UI development, run the backend and Vite in separate terminals:

```powershell
.\.venv\Scripts\python.exe skills\ppt-master\scripts\desktop_backend.py --serve
npm --prefix desktop run dev
```

Open `http://localhost:1420`. The browser development bridge listens only on loopback; it is not a deployment server. Do not expose its backend port to a network. On Linux/macOS with a repository `.venv`, `bash desktop/scripts/dev-preview.sh` starts both processes for local use. Set `DESKTOP_PREVIEW_PORT=3000` when the managed Preview expects port 3000; this does not change the native app development URL. Native export opens a save dialog; browser development downloads the file instead.

The backend CLI has two public modes and no public flag for changing its bind address or port:

    desktop_backend.py --serve    # loopback HTTP API at 127.0.0.1:8765
    desktop_backend.py --request  # one JSON request on stdin, one response on stdout

The --serve API requires the Vite proxy's exact Origin: http://localhost:1420 for POST /api; it also checks the loopback backend host and only binds to 127.0.0.1. Use http://localhost:1420 in the browser so Vite forwards the expected origin. Do not relax the origin check for remote Preview hostnames or expose port 8765. --help lists the flags; the internal frozen-tool dispatch is not a public mode.

Backend limits are measured on decoded UTF-8 request bodies: **24,000,000 bytes** maximum for either CLI mode; source text up to **1,000,000 bytes**; up to 10 files, **8,000,000 bytes each** and **16,000,000 bytes total**; provider response up to **4,000,000 bytes**; and each SVG up to **350,000 bytes**. PPTX export/save is limited to **64 MiB**. The Tauri request bridge accepts 25 MiB, but the Python backend's 24,000,000-byte limit is the effective cap. The source material is the only factual input: this MVP does not perform topic research or fetch sources.

## Architecture and boundaries

React calls two narrowly scoped Tauri commands: one JSON backend request and one save-presentation command. Rust starts the packaged Python helper directly, with no shell interpolation and no generic filesystem or shell access exposed to the webview. JSON and API credentials travel over stdin, not command-line arguments.

The Python runtime owns project state, document intake, provider calls, bounded validation repairs, and allowlisted checker/exporter execution. The model returns slide content; it cannot execute tools or choose filesystem destinations. Generated SVG passes a restrictive safety check before preview, followed by the existing canonical Quick final quality gate. Export uses the matching quality report and the native DrawingML compiler. Failed or cancelled projects cannot be exported as completed decks. API keys are sent only in the provider Authorization header, held in process memory for the request, and excluded from persisted project state and application logs. Packaged resources, including the original skill integrity guard and assets, are read-only.

Installation assets are read-only resources. User data is kept in the platform application-data directory, separate from the install location. Development and command-line runs may override the data root with `PPT_MASTER_DESKTOP_DATA`; the skill root may be set with `PPT_MASTER_SKILL_DIR`. Project state contains generated slides and metadata, but new projects do not retain the complete original source text. Slides and exported presentations can still contain sensitive content. This directory is not encrypted by the application; treat it as private user data even though API keys are excluded.

## Verification

```powershell
npm --prefix desktop run build
```

Select the desktop regression module directly; its export smoke test uses the real checker and PPTX compiler and requires the desktop runtime dependencies:

```powershell
$env:PYTHONPATH = (Resolve-Path skills\ppt-master\scripts).Path
.\.venv\Scripts\python.exe -m unittest tests.test_desktop_backend
```

A web build or Linux backend test does not establish that the Windows installer works. Before release, build on Windows and exercise a clean installation, DOCX intake, a real provider generation, cancellation, restart/history, native save, and editing the exported shapes in PowerPoint. Provider-backed generation requires the user's own credentials and is not silently run as part of tests.

## Redistribution

Keep the original skill's MIT license, copyright, sponsor attribution, and integrity checks in the packaged resources. The runtime dependency set intentionally omits PyMuPDF and PDF intake; do not substitute the repository-wide `requirements.txt` for the desktop runtime list without reviewing redistribution obligations. Audit the licenses of the actual packaged Python wheels, Rust crates, npm packages, and any future fonts or assets before distributing a release.

Tauri references: [Windows prerequisites](https://v2.tauri.app/start/prerequisites/), [bundled resources](https://v2.tauri.app/develop/resources/), and [Windows installers](https://v2.tauri.app/distribute/windows-installer/).
