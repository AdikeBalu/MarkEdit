import type {
  ImageBase64Result,
  LineEnding,
  ReadFileResult,
  ResolvedTheme,
  WriteFileResult,
} from './types';

interface PyWebViewApi {
  get_startup_files(): Promise<string[]>;
  open_file_dialog(): Promise<string[]>;
  save_file_dialog(defaultPath: string, kind: 'markdown' | 'html'): Promise<string | null>;
  read_markdown_file(path: string, allowLossy: boolean): Promise<ReadFileResult>;
  write_markdown_file(
    path: string,
    content: string,
    hasBom: boolean,
    lineEnding: LineEnding
  ): Promise<WriteFileResult>;
  write_text_file_atomic(path: string, content: string): Promise<boolean>;
  get_file_mtime(path: string): Promise<number | null>;
  save_session(sessionJson: string): Promise<boolean>;
  load_session(): Promise<string | null>;
  save_buffer(tabId: string, content: string): Promise<boolean>;
  load_buffer(tabId: string): Promise<string | null>;
  delete_buffer(tabId: string): Promise<boolean>;
  read_image_base64(
    baseFilePath: string,
    srcPath: string,
    maxBytes: number
  ): Promise<ImageBase64Result>;
  open_external_url(url: string): Promise<boolean>;
  reveal_in_explorer(path: string): Promise<boolean>;
  copy_text(text: string): Promise<boolean>;
  set_window_theme(theme: ResolvedTheme): Promise<boolean>;
  set_window_title(title: string): Promise<boolean>;
  show_window(): Promise<boolean>;
}

declare global {
  interface Window {
    pywebview?: {
      api?: PyWebViewApi;
    };
    __markeditOpenFiles?: (paths: string[]) => void;
    __markeditPrepareClose?: () => Promise<void>;
  }
}

export function waitForDesktopBridge(timeoutMs = 1500): Promise<boolean> {
  if (window.pywebview?.api) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    let settled = false;
    const done = (val: boolean) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('pywebviewready', onReady);
      resolve(val);
    };
    const onReady = () => done(Boolean(window.pywebview?.api));
    window.addEventListener('pywebviewready', onReady);
    window.setTimeout(() => done(Boolean(window.pywebview?.api)), timeoutMs);
  });
}

export function isDesktopRuntime(): boolean {
  return Boolean(window.pywebview?.api);
}

function api(): PyWebViewApi {
  if (!window.pywebview?.api) {
    throw new Error('Desktop bridge is not available.');
  }
  return window.pywebview.api;
}

export const bridge = {
  getStartupFiles: () => api().get_startup_files(),
  openFileDialog: () => api().open_file_dialog(),
  saveFileDialog: (defaultPath: string, kind: 'markdown' | 'html') =>
    api().save_file_dialog(defaultPath, kind),
  readMarkdownFile: (path: string, allowLossy = false) =>
    api().read_markdown_file(path, allowLossy),
  writeMarkdownFile: (args: {
    path: string;
    content: string;
    hasBom: boolean;
    lineEnding: LineEnding;
  }) => api().write_markdown_file(args.path, args.content, args.hasBom, args.lineEnding),
  writeTextFileAtomic: (path: string, content: string) =>
    api().write_text_file_atomic(path, content),
  getFileMtime: (path: string) => api().get_file_mtime(path),
  saveSession: (sessionJson: string) => api().save_session(sessionJson),
  loadSession: () => api().load_session(),
  saveBuffer: (tabId: string, content: string) => api().save_buffer(tabId, content),
  loadBuffer: (tabId: string) => api().load_buffer(tabId),
  deleteBuffer: (tabId: string) => api().delete_buffer(tabId),
  readImageBase64: (baseFilePath: string, srcPath: string, maxBytes: number) =>
    api().read_image_base64(baseFilePath, srcPath, maxBytes),
  openExternalUrl: (url: string) => api().open_external_url(url),
  revealInExplorer: (path: string) => api().reveal_in_explorer(path),
  copyText: (text: string) => api().copy_text(text),
  setWindowTheme: (theme: ResolvedTheme) => api().set_window_theme(theme),
  setWindowTitle: (title: string) => api().set_window_title(title),
  showWindow: () => api().show_window(),
};
