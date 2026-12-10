from __future__ import annotations

import base64
import ctypes
import json
import mimetypes
import os
import re
import socket
import stat
import subprocess
import sys
import tempfile
import threading
import webbrowser
from pathlib import Path
from typing import Any

import webview

APP_NAME = "MarkEdit"
DEFAULT_WIDTH = 1240
DEFAULT_HEIGHT = 820


def resource_root() -> Path:
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        return Path(sys._MEIPASS)  # type: ignore[attr-defined]
    return Path(__file__).resolve().parent


def app_data_dir() -> Path:
    if sys.platform == "win32":
        base = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        path = Path(base) / APP_NAME
    else:
        path = Path.home() / ".local" / "share" / APP_NAME.lower()
    path.mkdir(parents=True, exist_ok=True)
    return path


def atomic_write_bytes(target: Path, data: bytes) -> None:
    parent = target.parent
    parent.mkdir(parents=True, exist_ok=True)

    if target.exists():
        mode = target.stat().st_mode
        if not (mode & stat.S_IWRITE):
            raise PermissionError(
                f"File '{target}' is read-only. Use Save As to save a copy elsewhere."
            )

    fd, tmp_path = tempfile.mkstemp(prefix=".markedit_", suffix=".tmp", dir=str(parent))
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_path, target)
    except Exception as exc:
        try:
            if os.path.exists(tmp_path):
                os.unlink(tmp_path)
        except OSError:
            pass
        raise RuntimeError(
            f"Could not save '{target}': {exc}. The file may be locked by another program or read-only."
        ) from exc


def detect_line_ending(text: str) -> str:
    crlf = text.count("\r\n")
    lf = text.count("\n") - crlf
    if crlf == 0 and lf == 0:
        return "CRLF" if sys.platform == "win32" else "LF"
    return "CRLF" if crlf >= lf else "LF"


def normalize_to_lf(text: str) -> str:
    return text.replace("\r\n", "\n").replace("\r", "\n")


def apply_line_ending(text: str, line_ending: str) -> str:
    lf = normalize_to_lf(text)
    return lf.replace("\n", "\r\n") if line_ending.upper() == "CRLF" else lf


def sanitize_buffer_id(tab_id: str) -> str:
    clean = re.sub(r"[^A-Za-z0-9_-]", "", tab_id)
    if not clean:
        raise ValueError("Invalid buffer identifier")
    return clean


def file_mtime_ms(path: Path) -> int:
    return int(path.stat().st_mtime * 1000)


def extract_cli_files(argv: list[str]) -> list[str]:
    files: list[str] = []
    for arg in argv[1:]:
        if not arg or arg.startswith("-"):
            continue
        p = Path(arg).expanduser()
        try:
            resolved = p.resolve()
        except OSError:
            resolved = p
        if resolved.is_file():
            files.append(str(resolved))
    return files


def set_windows_titlebar_dark(hwnd: int, dark: bool) -> None:
    if sys.platform != "win32" or not hwnd:
        return
    try:
        dwmapi = ctypes.windll.dwmapi
        value = ctypes.c_int(1 if dark else 0)
        res = dwmapi.DwmSetWindowAttribute(
            ctypes.c_void_p(hwnd), 20, ctypes.byref(value), ctypes.sizeof(value)
        )
        if res != 0:
            dwmapi.DwmSetWindowAttribute(
                ctypes.c_void_p(hwnd), 19, ctypes.byref(value), ctypes.sizeof(value)
            )
    except Exception:
        pass


def bring_window_to_front_win32(hwnd: int) -> None:
    if sys.platform != "win32" or not hwnd:
        return
    try:
        user32 = ctypes.windll.user32
        SW_RESTORE = 9
        SW_SHOW = 5
        HWND_TOPMOST = -1
        HWND_NOTOPMOST = -2
        SWP_NOMOVE = 0x0002
        SWP_NOSIZE = 0x0001
        SWP_SHOWWINDOW = 0x0040

        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, SW_RESTORE)
        else:
            user32.ShowWindow(hwnd, SW_SHOW)

        fg_hwnd = user32.GetForegroundWindow()
        fg_thread = user32.GetWindowThreadProcessId(fg_hwnd, None) if fg_hwnd else 0
        target_thread = user32.GetWindowThreadProcessId(hwnd, None)
        cur_thread = ctypes.windll.kernel32.GetCurrentThreadId()

        attached_fg = False
        attached_target = False
        if fg_thread and fg_thread != cur_thread:
            attached_fg = bool(user32.AttachThreadInput(fg_thread, cur_thread, True))
        if target_thread and target_thread != cur_thread and target_thread != fg_thread:
            attached_target = bool(user32.AttachThreadInput(target_thread, cur_thread, True))

        try:
            user32.SetWindowPos(
                hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW
            )
            user32.SetWindowPos(
                hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW
            )
            user32.BringWindowToTop(hwnd)
            user32.SetForegroundWindow(hwnd)
        finally:
            if attached_target:
                user32.AttachThreadInput(target_thread, cur_thread, False)
            if attached_fg:
                user32.AttachThreadInput(fg_thread, cur_thread, False)
    except Exception:
        pass


class SingleInstanceServer:
    """Forwards CLI file paths from secondary launches to the running MarkEdit window."""

    def __init__(self, on_files_received):
        self._port_file = app_data_dir() / "instance.port"
        self._on_files_received = on_files_received
        self._sock: socket.socket | None = None
        self._stop = threading.Event()

    def try_forward_to_existing(self, files: list[str]) -> bool:
        if not self._port_file.exists():
            return False
        try:
            port = int(self._port_file.read_text(encoding="utf-8").strip())
        except Exception:
            return False

        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.6) as conn:
                payload = json.dumps({"files": files}).encode("utf-8")
                conn.sendall(payload)
            return True
        except OSError:
            return False

    def start(self) -> None:
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind(("127.0.0.1", 0))
        sock.listen(5)
        sock.settimeout(0.5)
        port = sock.getsockname()[1]
        self._sock = sock
        try:
            atomic_write_bytes(self._port_file, str(port).encode("utf-8"))
        except Exception:
            pass

        thread = threading.Thread(target=self._serve, daemon=True)
        thread.start()

    def _serve(self) -> None:
        assert self._sock is not None
        while not self._stop.is_set():
            try:
                conn, _ = self._sock.accept()
            except socket.timeout:
                continue
            except OSError:
                break
            with conn:
                try:
                    chunks: list[bytes] = []
                    while True:
                        data = conn.recv(4096)
                        if not data:
                            break
                        chunks.append(data)
                    msg = json.loads(b"".join(chunks).decode("utf-8"))
                    files = msg.get("files", [])
                    self._on_files_received(files)
                except Exception:
                    pass

    def stop(self) -> None:
        self._stop.set()
        if self._sock:
            try:
                self._sock.close()
            except OSError:
                pass
        try:
            if self._port_file.exists():
                self._port_file.unlink()
        except OSError:
            pass


class MarkEditApi:
    def __init__(self, startup_files: list[str]) -> None:
        self._startup_files = list(startup_files)
        self._window: webview.Window | None = None
        self._current_title = APP_NAME
        self._current_theme = "dark"
        self._shown = False

    def attach_window(self, window: webview.Window) -> None:
        self._window = window

    def _get_hwnd(self) -> int:
        if sys.platform != "win32" or self._window is None:
            return 0
        try:
            native = getattr(self._window, "native", None)
            if native is not None and hasattr(native, "Handle"):
                return int(native.Handle.ToInt32())
        except Exception:
            pass
        try:
            return int(ctypes.windll.user32.FindWindowW(None, self._current_title))
        except Exception:
            return 0

    def _apply_window_icon(self) -> None:
        if sys.platform != "win32" or self._window is None:
            return
        icon_path = resource_root() / "assets" / "icon.ico"
        if not icon_path.exists():
            return
        try:
            native = getattr(self._window, "native", None)
            if native is not None:
                import System.Drawing  # type: ignore[import-not-found]
                native.Icon = System.Drawing.Icon(str(icon_path))
        except Exception:
            pass

    def get_startup_files(self) -> list[str]:
        files = list(self._startup_files)
        self._startup_files.clear()
        return files

    def open_file_dialog(self) -> list[str]:
        if self._window is None:
            return []
        dialog_enum = getattr(webview, "FileDialog", None)
        dialog_type = dialog_enum.OPEN if dialog_enum else webview.OPEN_DIALOG
        result = self._window.create_file_dialog(
            dialog_type,
            allow_multiple=True,
            file_types=(
                "Markdown Files (*.md;*.markdown;*.mdown;*.mkd;*.txt)",
                "All Files (*.*)",
            ),
        )
        if not result:
            return []
        return [str(p) for p in result]

    def save_file_dialog(self, default_path: str, kind: str) -> str | None:
        if self._window is None:
            return None
        dialog_enum = getattr(webview, "FileDialog", None)
        dialog_type = dialog_enum.SAVE if dialog_enum else webview.SAVE_DIALOG

        p = Path(default_path) if default_path else Path("Untitled.md")
        directory = str(p.parent) if p.parent and str(p.parent) != "." and p.parent.exists() else ""
        filename = p.name

        file_types = (
            ("HTML Document (*.html;*.htm)", "All Files (*.*)")
            if kind == "html"
            else ("Markdown Document (*.md;*.markdown)", "All Files (*.*)")
        )

        result = self._window.create_file_dialog(
            dialog_type,
            directory=directory,
            save_filename=filename,
            file_types=file_types,
        )
        if not result:
            return None
        if isinstance(result, (list, tuple)):
            return str(result[0]) if result else None
        return str(result)

    def read_markdown_file(self, path: str, allow_lossy: bool = False) -> dict[str, Any]:
        target = Path(path).expanduser()
        try:
            canonical = target.resolve()
        except OSError:
            canonical = target

        raw = canonical.read_bytes()
        has_bom = raw.startswith(b"\xef\xbb\xbf")
        payload = raw[3:] if has_bom else raw

        invalid_utf8 = False
        try:
            text = payload.decode("utf-8")
        except UnicodeDecodeError as exc:
            if allow_lossy:
                text = payload.decode("utf-8", errors="replace")
                invalid_utf8 = True
            else:
                raise ValueError("INVALID_UTF8") from exc

        line_ending = detect_line_ending(text)
        content = normalize_to_lf(text)
        mtime_ms = file_mtime_ms(canonical)

        return {
            "path": str(canonical),
            "content": content,
            "hasBom": has_bom,
            "lineEnding": line_ending,
            "encoding": "UTF-8 BOM" if has_bom else "UTF-8",
            "mtimeMs": mtime_ms,
            "invalidUtf8": invalid_utf8,
        }

    def write_markdown_file(
        self, path: str, content: str, has_bom: bool, line_ending: str
    ) -> dict[str, Any]:
        target = Path(path).expanduser()
        converted = apply_line_ending(content, line_ending)
        data = (b"\xef\xbb\xbf" if has_bom else b"") + converted.encode("utf-8")
        atomic_write_bytes(target, data)

        try:
            canonical = target.resolve()
        except OSError:
            canonical = target

        return {
            "path": str(canonical),
            "mtimeMs": file_mtime_ms(canonical),
        }

    def write_text_file_atomic(self, path: str, content: str) -> bool:
        atomic_write_bytes(Path(path).expanduser(), content.encode("utf-8"))
        return True

    def get_file_mtime(self, path: str) -> int | None:
        try:
            return file_mtime_ms(Path(path))
        except OSError:
            return None

    def save_session(self, session_json: str) -> bool:
        path = app_data_dir() / "session.json"
        atomic_write_bytes(path, session_json.encode("utf-8"))
        return True

    def load_session(self) -> str | None:
        path = app_data_dir() / "session.json"
        if not path.exists():
            return None
        return path.read_text(encoding="utf-8")

    def save_buffer(self, tab_id: str, content: str) -> bool:
        safe = sanitize_buffer_id(tab_id)
        path = app_data_dir() / "buffers" / f"{safe}.md"
        atomic_write_bytes(path, content.encode("utf-8"))
        return True

    def load_buffer(self, tab_id: str) -> str | None:
        safe = sanitize_buffer_id(tab_id)
        path = app_data_dir() / "buffers" / f"{safe}.md"
        if not path.exists():
            return None
        return path.read_text(encoding="utf-8")

    def delete_buffer(self, tab_id: str) -> bool:
        safe = sanitize_buffer_id(tab_id)
        path = app_data_dir() / "buffers" / f"{safe}.md"
        if path.exists():
            path.unlink()
        return True

    def read_image_base64(
        self, base_file_path: str, src_path: str, max_bytes: int
    ) -> dict[str, Any]:
        parent = Path(base_file_path).parent
        rel = Path(src_path)
        combined = rel if rel.is_absolute() else (parent / rel)

        try:
            resolved = combined.resolve(strict=True)
        except OSError:
            return {
                "dataUrl": None,
                "skippedTooLarge": False,
                "notFound": True,
                "sizeBytes": 0,
                "resolvedPath": str(combined),
            }

        size_bytes = resolved.stat().st_size
        if size_bytes > max_bytes:
            return {
                "dataUrl": None,
                "skippedTooLarge": True,
                "notFound": False,
                "sizeBytes": size_bytes,
                "resolvedPath": str(resolved),
            }

        mime, _ = mimetypes.guess_type(str(resolved))
        if not mime:
            mime = "application/octet-stream"
        b64 = base64.b64encode(resolved.read_bytes()).decode("ascii")
        return {
            "dataUrl": f"data:{mime};base64,{b64}",
            "skippedTooLarge": False,
            "notFound": False,
            "sizeBytes": size_bytes,
            "resolvedPath": str(resolved),
        }

    def open_external_url(self, url: str) -> bool:
        if re.match(r"^(https?:|mailto:)", url, re.IGNORECASE):
            webbrowser.open(url)
            return True
        return False

    def reveal_in_explorer(self, path: str) -> bool:
        target = Path(path)
        if not target.exists():
            return False
        if sys.platform == "win32":
            subprocess.Popen(["explorer", f"/select,{target}"])
        elif sys.platform == "darwin":
            subprocess.Popen(["open", "-R", str(target)])
        else:
            subprocess.Popen(["xdg-open", str(target.parent)])
        return True

    def copy_text(self, text: str) -> bool:
        if sys.platform == "win32":
            try:
                proc = subprocess.Popen(
                    ["clip"],
                    stdin=subprocess.PIPE,
                    creationflags=subprocess.CREATE_NO_WINDOW,
                )
                proc.communicate(input=text.encode("utf-16le"))
                if proc.returncode == 0:
                    return True
            except Exception:
                pass
        try:
            import tkinter as tk

            r = tk.Tk()
            r.withdraw()
            r.clipboard_clear()
            r.clipboard_append(text)
            r.update()
            r.destroy()
            return True
        except Exception:
            return False

    def set_window_theme(self, theme: str) -> bool:
        self._current_theme = "light" if theme == "light" else "dark"
        set_windows_titlebar_dark(self._get_hwnd(), self._current_theme == "dark")
        return True

    def set_window_title(self, title: str) -> bool:
        self._current_title = title
        if self._window is not None:
            self._window.set_title(title)
        return True

    def show_window(self) -> bool:
        if self._window is not None:
            if not self._shown:
                self._shown = True
                self._apply_window_icon()
                set_windows_titlebar_dark(self._get_hwnd(), self._current_theme == "dark")
                self._window.show()
                set_windows_titlebar_dark(self._get_hwnd(), self._current_theme == "dark")
            bring_window_to_front_win32(self._get_hwnd())
        return True

    def focus_and_open_files(self, files: list[str]) -> None:
        if self._window is None:
            return
        if not self._shown:
            self.show_window()
        bring_window_to_front_win32(self._get_hwnd())
        if files:
            payload = json.dumps(files)
            self._window.evaluate_js(
                f"window.__markeditOpenFiles && window.__markeditOpenFiles({payload});"
            )


def load_window_state() -> dict[str, Any]:
    path = app_data_dir() / "window-state.json"
    if not path.exists():
        return {}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}


def save_window_state(window: webview.Window) -> None:
    try:
        state = {
            "width": max(640, int(window.width)),
            "height": max(420, int(window.height)),
            "x": int(window.x),
            "y": int(window.y),
        }
        atomic_write_bytes(
            app_data_dir() / "window-state.json",
            json.dumps(state, indent=2).encode("utf-8"),
        )
    except Exception:
        pass


def saved_background_color() -> str:
    try:
        session_path = app_data_dir() / "session.json"
        if session_path.exists():
            data = json.loads(session_path.read_text(encoding="utf-8"))
            if data.get("theme") == "light":
                return "#f3f3f3"
    except Exception:
        pass
    return "#1e1f1c"


def main() -> None:
    startup_files = extract_cli_files(sys.argv)
    api = MarkEditApi(startup_files)

    instance_server = SingleInstanceServer(api.focus_and_open_files)
    if instance_server.try_forward_to_existing(startup_files):
        sys.exit(0)
    instance_server.start()

    dist_index = resource_root() / "dist" / "index.html"
    if not dist_index.exists():
        raise FileNotFoundError(
            f"Frontend bundle not found at '{dist_index}'. Run 'npm run build' first."
        )

    win_state = load_window_state()
    bg_color = saved_background_color()

    window = webview.create_window(
        title=APP_NAME,
        url=str(dist_index),
        js_api=api,
        width=int(win_state.get("width", DEFAULT_WIDTH)),
        height=int(win_state.get("height", DEFAULT_HEIGHT)),
        x=win_state.get("x"),
        y=win_state.get("y"),
        min_size=(640, 420),
        hidden=False,
        background_color=bg_color,
        text_select=True,
    )
    api.attach_window(window)

    def on_loaded() -> None:
        api.show_window()

        try:
            def on_drop(e: dict[str, Any]) -> None:
                files = e.get("dataTransfer", {}).get("files", [])
                paths = [
                    f["pywebviewFullPath"]
                    for f in files
                    if isinstance(f, dict) and f.get("pywebviewFullPath")
                ]
                if paths:
                    api.focus_and_open_files(paths)

            window.dom.document.events.drop += on_drop
        except Exception:
            pass

    def on_closing() -> bool:
        # Never call window.evaluate_js() here: on Windows WinForms/WebView2,
        # on_closing runs on the UI thread, so synchronous evaluate_js deadlocks.
        # Hot-exit snapshots already run automatically while typing and on blur.
        save_window_state(window)
        instance_server.stop()
        return True

    window.events.loaded += on_loaded
    window.events.closing += on_closing

    gui = "edgechromium" if sys.platform == "win32" else None
    webview.start(gui=gui, http_server=True, debug=False)
    instance_server.stop()
    os._exit(0)


if __name__ == "__main__":
    main()