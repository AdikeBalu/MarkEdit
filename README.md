<p align="center">
  <img src="assets/icon.png" alt="MarkEdit Logo" width="80" />
</p>

<h1 align="center">MarkEdit</h1>

<p align="center">A lightweight, offline Windows Markdown desktop editor with a Sublime Text feel, built with <strong>Python + pywebview (WebView2)</strong> and <strong>CodeMirror 6 + TypeScript</strong>.</p>

---

## Features

### Editor & Writing Experience
- **CodeMirror 6 Engine**: Per-tab undo/redo history, cursor position, and scroll state; soft line wrapping; active line & gutter highlighting; bracket matching; rectangular selection; and multi-cursor editing (`Ctrl+D`).
- **Smart Markdown Editing**:
  - Formatting shortcuts: Bold (`Ctrl+B`), Italic (`Ctrl+I`), Inline Code (`Ctrl+E`), Link (`Ctrl+K`), plus a toggleable **Formatting Toolbar** (`Ctrl+Shift+F`).
  - **Smart Enter**: Automatically continues bullet lists, numbered lists, task lists, and blockquotes (and exits empty list items).
  - **Smart URL Paste**: Pasting an `http(s)://` URL while text is selected automatically wraps it as `[selected text](url)`.
- **Zoom**: `Ctrl++` / `Ctrl+-` / `Ctrl+0` or `Ctrl+Scroll`.
- **Find & Replace**: `Ctrl+F` / `Ctrl+H` with Case Sensitive, Whole Word, and Regular Expression toggles.

### Live Preview & Rendering
- **Three-Way View Switcher**: **Edit**, **Split**, and **Preview** modes (`Ctrl+Alt+1` / `2` / `3`), with a draggable split divider (double-click to reset 50/50) and proportional scroll sync.
- **Rich Markdown Support**:
  - GitHub-style Markdown via `markdown-it` + `DOMPurify` sanitization.
  - Syntax-highlighted code blocks via `highlight.js` (JS, TS, Python, Rust, Bash, JSON, HTML/XML, CSS, SQL, YAML, Markdown, C/C++, Java, Go, PowerShell, Diff).
  - **LaTeX Math**: Inline (`$...$`) and block (`$$...$$`) equations rendered with **KaTeX**.
  - **Diagrams**: `mermaid` fenced code blocks rendered as diagrams.
  - **Task Lists**: `- [ ]` and `- [x]` rendered as checkboxes.
  - **Local Images**: Relative/local images load in live preview (up to 15 MB).
- **Document Outline**: Toggleable heading outline sidebar (`Ctrl+Shift+O`) that tracks your cursor position and jumps to headings on click.
- **Status Bar**: Live word count, estimated reading time, cursor line/column, line ending (`CRLF`/`LF`), and encoding indicator.

### Tabs, Themes & Export
- **Multi-Tab Management**: Dirty indicator dot (turns to `×` on hover), middle-click close, drag-to-reorder, `Ctrl+Shift+T` to reopen closed tabs, duplicate-file focusing, and right-click context menu (*Close*, *Close Others*, *Close All*, *Copy File Path*, *Show in Explorer*).
- **Themes**: Sublime Monokai Dark, Clean Light, and Follow System (`Ctrl+Alt+T`), synced with the native Windows 10/11 title bar and applied before window reveal to prevent white flashes.
- **Export & Print**:
  - **Copy HTML**: Copies sanitized HTML to the clipboard.
  - **Export Standalone HTML**: Saves a clean, light-themed `.html` file with local images embedded as base64 (up to 2 MB per image, with warnings for larger or missing files).
  - **Print / Save as PDF**: `Ctrl+P` opens the system print dialog.

### File Safety & Windows Integration
- **Atomic Saves**: Writes via temporary file + `os.replace` to prevent file corruption.
- **Encoding & Line Endings**: Preserves UTF-8 BOM and `CRLF`/`LF` line endings; warns on non-UTF-8 files and read-only files (with Save As fallback).
- **External Change Detection**: Prompts to **Reload** or **Keep Mine** when an open file is modified on disk.
- **Hot Exit / Crash Recovery**: Automatically snapshots open tabs and unsaved buffers to `%LOCALAPPDATA%\MarkEdit\`.
- **Single-Instance & Drag-and-Drop**: Opening `.md` files from Explorer or the CLI focuses the existing window and opens them as new tabs; supports dragging files directly onto the window.

---

## Installation & Running

### Option 1: Standalone Windows EXE (Recommended for End Users)
If you have the packaged `MarkEdit` folder (`MarkEdit.exe` + `_internal/`):
1. Place the `MarkEdit` folder anywhere permanent (e.g., `C:\Users\<YourName>\Apps\MarkEdit\`).
2. Double-click **`MarkEdit.exe`** to launch.
3. *(Optional)* Right-click any `.md` / `.markdown` file → **Open with** → **Choose another app** → select `MarkEdit.exe` and choose **Always**.

### Option 2: Run from Source (Python + Node.js)

**Prerequisites:**
- **Windows 10/11** (uses built-in Microsoft Edge WebView2)
- **Python 3.10+** (with `pythonw` in `PATH`)
- **Node.js 18+** & **npm** (to build the frontend)

**Steps:**
```bat
:: 1. Install frontend dependencies & build dist/
npm install
npm run build

:: 2. Run the desktop app (auto-installs pywebview if missing)
run-markedit.bat
```

- *(Optional)* Run **`register-md-association.bat`** to associate `.md` and `.markdown` files with `markedit_app.py` (no admin rights required).
- *(Optional)* Run **`build-exe.bat`** to package a standalone `build_exe\MarkEdit\MarkEdit.exe` using PyInstaller.

---

## Keyboard Shortcuts

| Action | Shortcut |
|---|---|
| New / Open / Save | `Ctrl+N` / `Ctrl+O` / `Ctrl+S` |
| Save As / Save All | `Ctrl+Shift+S` / `Ctrl+Alt+S` |
| Print / Export PDF | `Ctrl+P` |
| Close Tab / Reopen Closed Tab | `Ctrl+W` / `Ctrl+Shift+T` |
| Next / Previous Tab | `Ctrl+Tab` / `Ctrl+Shift+Tab` |
| Jump to Tab 1–9 | `Alt+1` – `Alt+9` |
| Edit / Split / Preview View | `Ctrl+Alt+1` / `Ctrl+Alt+2` / `Ctrl+Alt+3` |
| Toggle Document Outline | `Ctrl+Shift+O` |
| Toggle Formatting Toolbar | `Ctrl+Shift+F` |
| Cycle Theme (Dark / Light / System) | `Ctrl+Alt+T` |
| Find / Replace | `Ctrl+F` / `Ctrl+H` |
| Bold / Italic / Link / Inline Code | `Ctrl+B` / `Ctrl+I` / `Ctrl+K` / `Ctrl+E` |
| Multi-Cursor Next Match | `Ctrl+D` |
| Zoom In / Out / Reset | `Ctrl++` / `Ctrl+-` / `Ctrl+0` (or `Ctrl+Scroll`) |

---

## Project Structure

```text
MarkEdit/
├── markedit_app.py             # Python desktop host, pywebview JS API, atomic I/O, single-instance IPC
├── requirements.txt            # Python dependency (pywebview)
├── package.json                # Frontend dependencies & Vite/TypeScript scripts
├── tsconfig.json               # TypeScript compiler configuration
├── vite.config.ts              # Vite bundler configuration
├── run-markedit.bat            # Launch script (installs pywebview if needed, runs pythonw)
├── build-exe.bat               # PyInstaller standalone Windows build script
├── register-md-association.bat # Per-user .md/.markdown registry association script
├── assets/                     # Application icon (icon.ico, etc.)
└── src/                        # Frontend TypeScript & CSS source
    ├── index.html              # App shell markup
    ├── main.ts                 # App controller, shortcuts, outline, format bar, file handling
    ├── editor.ts               # CodeMirror 6 wrapper, syntax highlighting, smart Enter/paste
    ├── preview.ts              # markdown-it, DOMPurify, highlight.js, KaTeX, Mermaid rendering
    ├── export.ts               # Clipboard HTML copy & standalone HTML export with base64 images
    ├── tabs.ts                 # Multi-tab state, drag-reorder, context menu
    ├── findbar.ts              # Find & Replace bar
    ├── theme.ts                # Dark / Light / System theme management
    ├── session.ts              # Hot-exit session snapshot persistence
    ├── bridge.ts               # pywebview JS-to-Python bridge
    ├── ui.ts                   # Modals, toasts, and path helpers
    ├── types.ts                # Shared TypeScript interfaces
    └── styles/                 # Layout, theme tokens, and preview stylesheets
```

### Development Commands
- `npm run dev` — Start Vite dev server for frontend UI work.
- `npm run build` — Type-check (`tsc --noEmit`) and bundle frontend into `dist/`.
