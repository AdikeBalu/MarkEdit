import type { EditorState } from '@codemirror/state';

export type ViewMode = 'edit' | 'split' | 'preview';
export type ThemePreference = 'dark' | 'light';
export type ResolvedTheme = 'dark' | 'light';
export type LineEnding = 'CRLF' | 'LF';

export interface ReadFileResult {
  path: string;
  content: string;
  hasBom: boolean;
  lineEnding: LineEnding;
  encoding: string;
  mtimeMs: number;
  invalidUtf8: boolean;
}

export interface WriteFileResult {
  path: string;
  mtimeMs: number;
}

export interface ImageBase64Result {
  dataUrl: string | null;
  skippedTooLarge: boolean;
  notFound: boolean;
  sizeBytes: number;
  resolvedPath: string;
}

export interface TabData {
  id: string;
  filePath: string | null;
  title: string;
  savedContent: string;
  isDirty: boolean;
  encoding: string;
  hasBom: boolean;
  lineEnding: LineEnding;
  mtimeMs: number | null;
  scrollTop: number;
  previewScrollTop: number;
  externalChangeDetected: boolean;
  pinned?: boolean;
  editorState: EditorState;
}

export interface ClosedTabRecord {
  filePath: string | null;
  title: string;
  content: string;
  encoding: string;
  hasBom: boolean;
  lineEnding: LineEnding;
}

export interface SessionTabSnapshot {
  id: string;
  filePath: string | null;
  title: string;
  isDirty: boolean;
  hasBuffer: boolean;
  encoding: string;
  hasBom: boolean;
  lineEnding: LineEnding;
  mtimeMs: number | null;
  cursorAnchor: number;
  cursorHead: number;
  scrollTop: number;
  previewScrollTop: number;
  pinned?: boolean;
}

export interface SessionData {
  version: number;
  activeTabId: string | null;
  viewMode: ViewMode;
  splitRatio: number;
  theme: ThemePreference;
  fontSize: number;
  recentFiles: string[];
  tabs: SessionTabSnapshot[];
}
