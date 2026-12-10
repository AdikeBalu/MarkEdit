import { bridge, isDesktopRuntime } from './bridge';
import type { SessionData, SessionTabSnapshot, TabData, ThemePreference, ViewMode } from './types';

const FALLBACK_SESSION_KEY = 'markedit.session.v1';
const FALLBACK_BUFFER_PREFIX = 'markedit.buffer.';

export interface SessionSnapshotProvider {
  getTabs: () => TabData[];
  getActiveTabId: () => string | null;
  getViewMode: () => ViewMode;
  getSplitRatio: () => number;
  getThemePreference: () => ThemePreference;
  getFontSize: () => number;
  getRecentFiles: () => string[];
  syncActiveTabState: () => void;
}

export class SessionManager {
  private debounceTimer: number | null = null;
  private provider: SessionSnapshotProvider;

  constructor(provider: SessionSnapshotProvider) {
    this.provider = provider;
  }

  scheduleSnapshot(delayMs = 2000): void {
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null;
      void this.snapshotNow();
    }, delayMs);
  }

  async snapshotNow(): Promise<void> {
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    this.provider.syncActiveTabState();
    const tabs = this.provider.getTabs();

    const tabSnapshots: SessionTabSnapshot[] = [];

    for (const tab of tabs) {
      const content = tab.editorState.doc.toString();
      const needsBuffer = tab.isDirty || tab.filePath === null;

      if (needsBuffer) {
        await this.writeBuffer(tab.id, content);
      } else {
        await this.deleteBuffer(tab.id);
      }

      const sel = tab.editorState.selection.main;
      tabSnapshots.push({
        id: tab.id,
        filePath: tab.filePath,
        title: tab.title,
        isDirty: tab.isDirty,
        hasBuffer: needsBuffer,
        encoding: tab.encoding,
        hasBom: tab.hasBom,
        lineEnding: tab.lineEnding,
        mtimeMs: tab.mtimeMs,
        cursorAnchor: sel.anchor,
        cursorHead: sel.head,
        scrollTop: tab.scrollTop,
        previewScrollTop: tab.previewScrollTop,
        pinned: Boolean(tab.pinned),
      });
    }

    const session: SessionData = {
      version: 1,
      activeTabId: this.provider.getActiveTabId(),
      viewMode: this.provider.getViewMode(),
      splitRatio: this.provider.getSplitRatio(),
      theme: this.provider.getThemePreference(),
      fontSize: this.provider.getFontSize(),
      recentFiles: this.provider.getRecentFiles(),
      tabs: tabSnapshots,
    };

    const json = JSON.stringify(session, null, 2);

    if (isDesktopRuntime()) {
      try {
        await bridge.saveSession(json);
      } catch (err) {
        console.error('Failed saving session:', err);
      }
    } else {
      localStorage.setItem(FALLBACK_SESSION_KEY, json);
    }
  }

  async loadSession(): Promise<SessionData | null> {
    try {
      let raw: string | null = null;
      if (isDesktopRuntime()) {
        raw = await bridge.loadSession();
      } else {
        raw = localStorage.getItem(FALLBACK_SESSION_KEY);
      }
      if (!raw) return null;
      const parsed = JSON.parse(raw) as SessionData;
      if (!parsed || !Array.isArray(parsed.tabs)) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  async writeBuffer(tabId: string, content: string): Promise<void> {
    if (isDesktopRuntime()) {
      try {
        await bridge.saveBuffer(tabId, content);
      } catch (err) {
        console.error('Failed saving buffer:', err);
      }
    } else {
      localStorage.setItem(`${FALLBACK_BUFFER_PREFIX}${tabId}`, content);
    }
  }

  async readBuffer(tabId: string): Promise<string | null> {
    if (isDesktopRuntime()) {
      try {
        return await bridge.loadBuffer(tabId);
      } catch {
        return null;
      }
    }
    return localStorage.getItem(`${FALLBACK_BUFFER_PREFIX}${tabId}`);
  }

  async deleteBuffer(tabId: string): Promise<void> {
    if (isDesktopRuntime()) {
      try {
        await bridge.deleteBuffer(tabId);
      } catch {
        // Ignore missing buffer
      }
    } else {
      localStorage.removeItem(`${FALLBACK_BUFFER_PREFIX}${tabId}`);
    }
  }
}
