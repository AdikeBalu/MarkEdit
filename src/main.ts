import { bridge, isDesktopRuntime, waitForDesktopBridge } from './bridge';
import { MarkdownEditor } from './editor';
import { copyHtmlToClipboard, downloadStandaloneHtml } from './export';
import { FindReplaceBar } from './findbar';
import { MarkdownPreview } from './preview';
import { SessionManager } from './session';
import { TabManager } from './tabs';
import { ThemeManager } from './theme';
import type { TabData, ViewMode } from './types';
import { basename, normalizePathKey, showModal, showToast } from './ui';

const MAX_RECENT_FILES = 12;

class MarkEditApp {
  private themeManager: ThemeManager;
  private editor!: MarkdownEditor;
  private preview!: MarkdownPreview;
  private findBar!: FindReplaceBar;
  private tabManager!: TabManager;
  private sessionManager!: SessionManager;

  private viewMode: ViewMode = 'split';
  private splitRatio = 0.5;
  private recentFiles: string[] = [];
  private isSyncingScroll = false;
  private outlineVisible = false;
  private formatBarVisible = localStorage.getItem('markedit.formatBar') !== 'false';
  private currentCursorLine = 1;

  private workspaceEl = document.getElementById('workspace')!;
  private outlinePaneEl = document.getElementById('outline-pane')!;
  private outlineListEl = document.getElementById('outline-list')!;
  private formatBarEl = document.getElementById('format-bar')!;
  private editorPaneEl = document.getElementById('editor-pane')!;
  private previewPaneEl = document.getElementById('preview-pane')!;
  private previewContentEl = document.getElementById('preview-content')!;
  private dividerEl = document.getElementById('split-divider')!;
  private externalBannerEl = document.getElementById('external-banner')!;
  private externalBannerTextEl = document.getElementById('external-banner-text')!;
  private recentMenuEl = document.getElementById('recent-menu')!;
  private dropOverlayEl = document.getElementById('drop-overlay')!;

  private statusFilenameEl = document.getElementById('status-filename')!;
  private statusSavedEl = document.getElementById('status-saved')!;
  private statusCursorEl = document.getElementById('status-cursor')!;
  private statusWordsEl = document.getElementById('status-words')!;
  private statusCharsEl = document.getElementById('status-chars')!;
  private statusReadtimeEl = document.getElementById('status-readtime')!;
  private statusZoomEl = document.getElementById('status-zoom')!;
  private statusEncodingEl = document.getElementById('status-encoding')!;
  private statusEolEl = document.getElementById('status-eol')!;

  constructor() {
    this.themeManager = new ThemeManager();
  }

  async init(): Promise<void> {
    // Wait for pywebview API bridge if running as desktop app
    await waitForDesktopBridge(1500);

    // 1. Apply theme before showing window (no white flash)
    await this.themeManager.apply();

    // 2. Initialize Editor & Preview
    this.editor = new MarkdownEditor(
      this.editorPaneEl,
      this.themeManager.getResolvedTheme(),
      14,
      {
        onDocChanged: (content) => this.handleDocChanged(content),
        onCursorChanged: (line, col) => this.updateCursorStatus(line, col),
        onScroll: (scrollTop, ratio) => this.handleEditorScroll(scrollTop, ratio),
        onFontSizeChanged: (size) => this.updateZoomStatus(size),
      }
    );
    this.applyFormatBarVisibility();

    this.preview = new MarkdownPreview(
      this.previewPaneEl,
      this.previewContentEl,
      (scrollTop, ratio) => this.handlePreviewScroll(scrollTop, ratio)
    );

    this.findBar = new FindReplaceBar(this.editor);

    this.tabManager = new TabManager(this.editor, {
      onActiveTabChanged: (tab) => this.handleActiveTabChanged(tab),
      onRequestCloseTab: (tabId) => this.closeTabWithPrompt(tabId),
      onCopyFilePath: (filePath) => void this.copyPath(filePath),
      onRevealInExplorer: (filePath) => void this.revealInExplorer(filePath),
      onTabsMutated: () => this.sessionManager.scheduleSnapshot(1000),
    });

    this.sessionManager = new SessionManager({
      getTabs: () => this.tabManager.getTabs(),
      getActiveTabId: () => this.tabManager.getActiveTabId(),
      getViewMode: () => this.viewMode,
      getSplitRatio: () => this.splitRatio,
      getThemePreference: () => this.themeManager.getPreference(),
      getFontSize: () => this.editor.getFontSize(),
      getRecentFiles: () => this.recentFiles,
      syncActiveTabState: () => this.syncActiveTabState(),
    });

    this.themeManager.onChange((resolved) => {
      this.editor.setTheme(resolved);
      const tab = this.tabManager.getActiveTab();
      if (tab && this.viewMode !== 'edit') {
        void this.preview.renderNow(this.editor.getContent(), tab.filePath);
      }
      this.sessionManager.scheduleSnapshot(800);
    });

    // Expose hooks for Python single-instance forwarding, drag-drop, and hot-exit close
    window.__markeditOpenFiles = (paths: string[]) => {
      for (const p of paths) {
        void this.openFilePath(p);
      }
    };

    window.__markeditPrepareClose = async () => {
      await this.sessionManager.snapshotNow();
    };

    // 3. Bind UI, shortcuts, divider, and drag-drop visual feedback
    this.bindToolbarEvents();
    this.bindDividerDrag();
    this.bindKeyboardShortcuts();
    this.bindWindowEvents();

    // 4. Restore previous session (hot exit)
    await this.restoreSession();

    // 5. Open any CLI startup files
    if (isDesktopRuntime()) {
      try {
        const startupFiles = await bridge.getStartupFiles();
        for (const path of startupFiles) {
          await this.openFilePath(path);
        }
      } catch (err) {
        console.error('Failed reading startup files:', err);
      }

      // Reveal native window after theme + session are applied
      try {
        await bridge.showWindow();
      } catch {
        // Ignore
      }
    }
  }

  private syncActiveTabState(): void {
    const active = this.tabManager.getActiveTab();
    if (!active) return;
    active.editorState = this.editor.getState();
    active.scrollTop = this.editor.getScrollTop();
    active.previewScrollTop = this.preview.getScrollTop();
  }

  private async restoreSession(): Promise<void> {
    const session = await this.sessionManager.loadSession();
    if (!session) {
      this.tabManager.createTab({ activate: true });
      return;
    }

    if (session.theme) {
      await this.themeManager.setPreference(session.theme);
    }
    if (session.fontSize) {
      this.editor.setFontSize(session.fontSize);
    }
    if (session.viewMode) {
      this.setViewMode(session.viewMode, false);
    }
    if (typeof session.splitRatio === 'number') {
      this.applySplitRatio(session.splitRatio);
    }
    if (Array.isArray(session.recentFiles)) {
      this.recentFiles = session.recentFiles.slice(0, MAX_RECENT_FILES);
    }

    if (session.tabs.length === 0) {
      this.tabManager.createTab({ activate: true });
      return;
    }

    for (const snap of session.tabs) {
      let content = '';
      let savedContent = '';
      let isDirty = snap.isDirty;
      let encoding = snap.encoding || 'UTF-8';
      let hasBom = Boolean(snap.hasBom);
      let lineEnding = snap.lineEnding || 'CRLF';
      let mtimeMs = snap.mtimeMs ?? null;
      let externalChangeDetected = false;

      if (snap.hasBuffer) {
        const buf = await this.sessionManager.readBuffer(snap.id);
        if (buf !== null) {
          content = buf;
        }
      }

      if (snap.filePath && isDesktopRuntime()) {
        try {
          const disk = await bridge.readMarkdownFile(snap.filePath, true);
          savedContent = disk.content;
          encoding = disk.encoding;
          hasBom = disk.hasBom;
          lineEnding = disk.lineEnding;

          if (snap.hasBuffer) {
            if (snap.mtimeMs !== null && disk.mtimeMs !== snap.mtimeMs) {
              externalChangeDetected = true;
            }
          } else {
            content = disk.content;
            mtimeMs = disk.mtimeMs;
            isDirty = false;
          }
        } catch {
          if (!snap.hasBuffer) {
            continue;
          }
          isDirty = true;
        }
      } else if (!snap.hasBuffer) {
        savedContent = content;
      }

      this.tabManager.createTab({
        id: snap.id,
        filePath: snap.filePath,
        title: snap.title,
        content,
        savedContent,
        isDirty,
        encoding,
        hasBom,
        lineEnding,
        mtimeMs,
        cursorAnchor: snap.cursorAnchor,
        cursorHead: snap.cursorHead,
        scrollTop: snap.scrollTop,
        previewScrollTop: snap.previewScrollTop,
        externalChangeDetected,
        pinned: Boolean(snap.pinned),
        activate: false,
      });
    }

    if (this.tabManager.getTabs().length === 0) {
      this.tabManager.createTab({ activate: true });
    } else {
      const targetId =
        session.activeTabId && this.tabManager.getTabById(session.activeTabId)
          ? session.activeTabId
          : this.tabManager.getTabs()[0].id;
      this.tabManager.activateTab(targetId);
    }
  }

  private handleActiveTabChanged(tab: TabData | null): void {
    if (!tab) return;

    this.editor.setState(tab.editorState, tab.scrollTop);
    const content = tab.editorState.doc.toString();
    void this.preview.renderNow(content, tab.filePath).then(() => {
      this.preview.setScrollTop(tab.previewScrollTop);
    });

    if (this.findBar.isOpen()) {
      this.findBar.applyQuery();
    }

    this.updateStatusBar(tab, content);
    this.updateOutline(content);
    this.updateWindowTitle(tab);
    this.updateExternalBanner(tab);
    void this.checkExternalChange(tab);
    this.editor.focus();
  }

  private handleDocChanged(content: string): void {
    const tab = this.tabManager.getActiveTab();
    if (!tab) return;

    tab.editorState = this.editor.getState();
    const nowDirty = tab.filePath === null ? content.length > 0 : content !== tab.savedContent;

    if (tab.isDirty !== nowDirty) {
      tab.isDirty = nowDirty;
      this.tabManager.render();
      this.updateWindowTitle(tab);
    }

    this.updateStatusBar(tab, content);
    this.updateOutline(content);
    this.preview.scheduleRender(content, tab.filePath, 100);
    if (this.findBar.isOpen()) {
      this.findBar.applyQuery();
    }

    this.sessionManager.scheduleSnapshot(2000);
  }

  private handleEditorScroll(scrollTop: number, ratio: number): void {
    const tab = this.tabManager.getActiveTab();
    if (tab) tab.scrollTop = scrollTop;

    if (this.viewMode !== 'split' || this.isSyncingScroll) return;
    this.isSyncingScroll = true;
    this.preview.setScrollRatio(ratio);
    requestAnimationFrame(() => {
      this.isSyncingScroll = false;
    });
  }

  private handlePreviewScroll(scrollTop: number, ratio: number): void {
    const tab = this.tabManager.getActiveTab();
    if (tab) tab.previewScrollTop = scrollTop;

    if (this.viewMode !== 'split' || this.isSyncingScroll) return;
    this.isSyncingScroll = true;
    this.editor.setScrollRatio(ratio);
    requestAnimationFrame(() => {
      this.isSyncingScroll = false;
    });
  }

  private updateCursorStatus(line: number, col: number): void {
    this.currentCursorLine = line;
    this.statusCursorEl.textContent = `Ln ${line}, Col ${col}`;
    this.updateActiveOutlineHeading(line);
  }

  private updateZoomStatus(fontSize: number): void {
    const pct = Math.round((fontSize / 14) * 100);
    this.statusZoomEl.textContent = `${pct}%`;
    this.statusZoomEl.classList.toggle('hidden', fontSize === 14);
  }

  private updateStatusBar(tab: TabData, content: string): void {
    this.statusFilenameEl.textContent = tab.title;
    this.statusFilenameEl.title = tab.filePath ?? tab.title;

    if (tab.isDirty) {
      this.statusSavedEl.textContent = 'Unsaved';
      this.statusSavedEl.classList.add('dirty');
    } else if (tab.filePath) {
      this.statusSavedEl.textContent = 'Saved';
      this.statusSavedEl.classList.remove('dirty');
    } else {
      this.statusSavedEl.textContent = 'New';
      this.statusSavedEl.classList.remove('dirty');
    }

    const trimmed = content.trim();
    const words = trimmed ? trimmed.split(/\s+/).length : 0;
    const chars = content.length;
    const readMinutes = words === 0 ? 0 : Math.max(1, Math.ceil(words / 200));
    this.statusWordsEl.textContent = words === 1 ? '1 word' : `${words.toLocaleString()} words`;
    this.statusCharsEl.textContent = chars === 1 ? '1 char' : `${chars.toLocaleString()} chars`;
    this.statusReadtimeEl.textContent =
      words === 0 ? '0 min read' : words < 200 ? '< 1 min read' : `~${readMinutes} min read`;
    this.statusEncodingEl.textContent = tab.encoding;
    this.statusEolEl.textContent = tab.lineEnding;
  }

  private updateWindowTitle(tab: TabData): void {
    const dirtyPrefix = tab.isDirty ? '● ' : '';
    const title = `${dirtyPrefix}${tab.title} — MarkEdit`;
    document.title = title;
    if (isDesktopRuntime()) {
      void bridge.setWindowTitle(title);
    }
  }

  private setViewMode(mode: ViewMode, saveSnapshot = true): void {
    this.viewMode = mode;
    this.workspaceEl.classList.remove('view-edit', 'view-split', 'view-preview');
    this.workspaceEl.classList.add(`view-${mode}`);

    document.querySelectorAll<HTMLButtonElement>('.view-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === mode);
    });

    this.formatBarEl.classList.toggle('hidden', mode === 'preview' || !this.formatBarVisible);

    if (mode === 'split') {
      this.applySplitRatio(this.splitRatio);
    } else {
      this.editorPaneEl.style.flex = '';
      this.previewPaneEl.style.flex = '';
    }

    const tab = this.tabManager.getActiveTab();
    if (tab && mode !== 'edit') {
      void this.preview.renderNow(this.editor.getContent(), tab.filePath);
    }

    if (saveSnapshot) {
      this.sessionManager.scheduleSnapshot(600);
    }
  }

  private applySplitRatio(ratio: number): void {
    const clamped = Math.min(0.82, Math.max(0.18, ratio));
    this.splitRatio = clamped;
    if (this.viewMode === 'split') {
      this.editorPaneEl.style.flex = `0 0 ${(clamped * 100).toFixed(2)}%`;
      this.previewPaneEl.style.flex = `1 1 auto`;
    }
  }

  private bindToolbarEvents(): void {
    const newTabBtn = document.getElementById('btn-new-tab');
    newTabBtn?.addEventListener('mousedown', (e: MouseEvent) => e.preventDefault());
    newTabBtn?.addEventListener('click', () => {
      this.tabManager.createTab({ activate: true });
    });

    document.getElementById('btn-format-bar')?.addEventListener('click', () => this.toggleFormatBar());
    document.getElementById('btn-outline')?.addEventListener('click', () => this.toggleOutline());
    document.getElementById('btn-outline-close')?.addEventListener('click', () => this.toggleOutline(false));

    this.statusZoomEl.addEventListener('click', () => {
      this.editor.setFontSize(14);
      this.sessionManager.scheduleSnapshot(1000);
    });

    document.getElementById('btn-print-pdf')?.addEventListener('click', () => {
      void this.printDocument();
    });

    this.formatBarEl.querySelectorAll<HTMLButtonElement>('.fmt-btn').forEach((btn) => {
      btn.addEventListener('mousedown', (e: MouseEvent) => e.preventDefault());
      btn.addEventListener('click', () => {
        const fmt = btn.dataset.fmt;
        if (!fmt) return;
        this.applyFormatting(fmt);
      });
    });

    document.querySelectorAll<HTMLButtonElement>('.view-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.view as ViewMode | undefined;
        if (mode) this.setViewMode(mode);
      });
    });

    document.getElementById('btn-open')?.addEventListener('click', () => void this.openFileDialog());
    document.getElementById('btn-save')?.addEventListener('click', () => void this.saveActiveTab());

    document.getElementById('btn-copy-html')?.addEventListener('click', () => {
      void copyHtmlToClipboard(this.editor.getContent());
    });

    document.getElementById('btn-download-html')?.addEventListener('click', () => {
      const tab = this.tabManager.getActiveTab();
      if (tab) {
        void downloadStandaloneHtml(tab, this.editor.getContent());
      }
    });

    document.getElementById('btn-theme')?.addEventListener('click', () => {
      void this.themeManager.cycle();
    });

    this.statusEolEl.addEventListener('click', () => {
      const tab = this.tabManager.getActiveTab();
      if (!tab) return;
      tab.lineEnding = tab.lineEnding === 'CRLF' ? 'LF' : 'CRLF';
      tab.isDirty = true;
      this.tabManager.render();
      this.updateStatusBar(tab, this.editor.getContent());
      this.updateWindowTitle(tab);
      this.sessionManager.scheduleSnapshot(1000);
    });

    const recentBtn = document.getElementById('btn-recent');
    recentBtn?.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      const isHidden = this.recentMenuEl.classList.contains('hidden');
      if (isHidden) {
        this.renderRecentMenu();
        this.recentMenuEl.classList.remove('hidden');
        recentBtn.setAttribute('aria-expanded', 'true');
      } else {
        this.recentMenuEl.classList.add('hidden');
        recentBtn.setAttribute('aria-expanded', 'false');
      }
    });

    document.addEventListener('click', (e: MouseEvent) => {
      if (!this.recentMenuEl.contains(e.target as Node) && e.target !== recentBtn) {
        this.recentMenuEl.classList.add('hidden');
        recentBtn?.setAttribute('aria-expanded', 'false');
      }
    });

    document.getElementById('btn-banner-reload')?.addEventListener('click', () => {
      const tab = this.tabManager.getActiveTab();
      if (tab) void this.reloadTabFromDisk(tab);
    });

    document.getElementById('btn-banner-keep')?.addEventListener('click', () => {
      const tab = this.tabManager.getActiveTab();
      if (!tab || !tab.filePath) return;
      tab.externalChangeDetected = false;
      tab.isDirty = true;
      void bridge.getFileMtime(tab.filePath).then((mtime) => {
        if (mtime !== null) tab.mtimeMs = mtime;
      });
      this.tabManager.render();
      this.updateExternalBanner(tab);
      this.updateWindowTitle(tab);
    });
  }

  private renderRecentMenu(): void {
    this.recentMenuEl.innerHTML = '';
    if (this.recentFiles.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'dropdown-empty';
      empty.textContent = 'No recent files yet';
      this.recentMenuEl.appendChild(empty);
      return;
    }

    for (const filePath of this.recentFiles) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dropdown-item';
      btn.role = 'menuitem';

      const name = document.createElement('span');
      name.className = 'dropdown-item-name';
      name.textContent = basename(filePath);

      const pathSpan = document.createElement('span');
      pathSpan.className = 'dropdown-item-path';
      pathSpan.textContent = filePath;

      btn.appendChild(name);
      btn.appendChild(pathSpan);
      btn.addEventListener('click', () => {
        this.recentMenuEl.classList.add('hidden');
        void this.openFilePath(filePath);
      });
      this.recentMenuEl.appendChild(btn);
    }

    const sep = document.createElement('div');
    sep.className = 'context-sep';
    this.recentMenuEl.appendChild(sep);

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'dropdown-clear-btn';
    clearBtn.textContent = 'Clear Recent';
    clearBtn.addEventListener('click', () => {
      this.recentFiles = [];
      this.recentMenuEl.classList.add('hidden');
      document.getElementById('btn-recent')?.setAttribute('aria-expanded', 'false');
      this.sessionManager.scheduleSnapshot(400);
    });
    this.recentMenuEl.appendChild(clearBtn);
  }

  private addRecentFile(filePath: string): void {
    const key = normalizePathKey(filePath);
    this.recentFiles = [
      filePath,
      ...this.recentFiles.filter((p) => normalizePathKey(p) !== key),
    ].slice(0, MAX_RECENT_FILES);
  }

  private bindDividerDrag(): void {
    let dragging = false;

    this.dividerEl.addEventListener('mousedown', (e: MouseEvent) => {
      if (this.viewMode !== 'split') return;
      e.preventDefault();
      dragging = true;
      this.dividerEl.classList.add('dragging');
      document.body.style.cursor = 'col-resize';
    });

    window.addEventListener('mousemove', (e: MouseEvent) => {
      if (!dragging) return;
      const rect = this.workspaceEl.getBoundingClientRect();
      const ratio = (e.clientX - rect.left) / rect.width;
      this.applySplitRatio(ratio);
    });

    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      this.dividerEl.classList.remove('dragging');
      document.body.style.cursor = '';
      this.sessionManager.scheduleSnapshot(600);
    });

    this.dividerEl.addEventListener('dblclick', () => {
      if (this.viewMode !== 'split') return;
      this.applySplitRatio(0.5);
      this.sessionManager.scheduleSnapshot(600);
    });
  }

  private bindKeyboardShortcuts(): void {
    window.addEventListener('keydown', (e: KeyboardEvent) => {
      const ctrl = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (ctrl && !e.altKey && !e.shiftKey) {
        if (key === 'n') {
          e.preventDefault();
          this.tabManager.createTab({ activate: true });
        } else if (key === 'o') {
          e.preventDefault();
          void this.openFileDialog();
        } else if (key === 'p') {
          e.preventDefault();
          void this.printDocument();
        } else if (key === 's') {
          e.preventDefault();
          void this.saveActiveTab();
        } else if (key === 'w') {
          e.preventDefault();
          const active = this.tabManager.getActiveTab();
          if (active) void this.closeTabWithPrompt(active.id);
        } else if (key === 'f') {
          e.preventDefault();
          this.findBar.open(false);
        } else if (key === 'h') {
          e.preventDefault();
          this.findBar.open(true);
        } else if (key === 'tab') {
          e.preventDefault();
          this.tabManager.cycleTab(1);
        } else if (key === '=' || key === '+') {
          e.preventDefault();
          this.editor.adjustFontSize(1);
          this.sessionManager.scheduleSnapshot(1000);
        } else if (key === '-') {
          e.preventDefault();
          this.editor.adjustFontSize(-1);
          this.sessionManager.scheduleSnapshot(1000);
        } else if (key === '0') {
          e.preventDefault();
          this.editor.setFontSize(14);
          this.sessionManager.scheduleSnapshot(1000);
        }
      } else if (ctrl && e.shiftKey && !e.altKey) {
        if (key === 's') {
          e.preventDefault();
          void this.saveActiveTabAs();
        } else if (key === 't') {
          e.preventDefault();
          void this.reopenClosedTab();
        } else if (key === 'o') {
          e.preventDefault();
          this.toggleOutline();
        } else if (key === 'f') {
          e.preventDefault();
          this.toggleFormatBar();
        } else if (key === 'tab') {
          e.preventDefault();
          this.tabManager.cycleTab(-1);
        }
      } else if (ctrl && e.altKey && !e.shiftKey) {
        if (key === 's') {
          e.preventDefault();
          void this.saveAllTabs();
        } else if (key === '1') {
          e.preventDefault();
          this.setViewMode('edit');
        } else if (key === '2') {
          e.preventDefault();
          this.setViewMode('split');
        } else if (key === '3') {
          e.preventDefault();
          this.setViewMode('preview');
        } else if (key === 't') {
          e.preventDefault();
          void this.themeManager.cycle();
        }
      } else if (e.altKey && !ctrl && !e.shiftKey && /^[1-9]$/.test(e.key)) {
        e.preventDefault();
        this.tabManager.activateByIndex(Number(e.key));
      }
    });
  }

  private bindWindowEvents(): void {
    window.addEventListener('blur', () => {
      void this.sessionManager.snapshotNow();
    });

    window.addEventListener('focus', () => {
      const tab = this.tabManager.getActiveTab();
      if (tab) void this.checkExternalChange(tab);
    });

    // Drag-and-drop visual overlay for external files (pywebview captures full paths natively)
    let dragDepth = 0;
    const isFileDrag = (e: DragEvent) =>
      Boolean(e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files'));

    window.addEventListener('dragenter', (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      dragDepth++;
      this.dropOverlayEl.classList.remove('hidden');
    });

    window.addEventListener('dragover', (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
    });

    window.addEventListener('dragleave', (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        this.dropOverlayEl.classList.add('hidden');
      }
    });

    window.addEventListener('drop', (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      dragDepth = 0;
      this.dropOverlayEl.classList.add('hidden');
    });
  }

  private async openFileDialog(): Promise<void> {
    if (!isDesktopRuntime()) {
      showToast('Native file open requires the Windows desktop app.');
      return;
    }

    const paths = await bridge.openFileDialog();
    if (!paths || paths.length === 0) return;
    for (const path of paths) {
      await this.openFilePath(path);
    }
  }

  async openFilePath(filePath: string, allowLossy = false): Promise<void> {
    const existing = this.tabManager.findTabByPath(filePath);
    if (existing) {
      this.tabManager.activateTab(existing.id);
      return;
    }

    if (!isDesktopRuntime()) return;

    try {
      const res = await bridge.readMarkdownFile(filePath, allowLossy);

      this.addRecentFile(res.path);

      const tabs = this.tabManager.getTabs();
      const replaceEmptyUntitled =
        tabs.length === 1 &&
        tabs[0].filePath === null &&
        !tabs[0].isDirty &&
        tabs[0].editorState.doc.length === 0;

      const emptyId = replaceEmptyUntitled ? tabs[0].id : null;

      this.tabManager.createTab({
        filePath: res.path,
        title: basename(res.path),
        content: res.content,
        savedContent: res.content,
        isDirty: false,
        encoding: res.encoding,
        hasBom: res.hasBom,
        lineEnding: res.lineEnding,
        mtimeMs: res.mtimeMs,
        activate: true,
      });

      if (emptyId) {
        this.tabManager.removeTab(emptyId, false);
      }

      this.focusEditorAtStart();

      if (res.invalidUtf8) {
        showToast('Opened with lossy UTF-8 decoding. Invalid bytes were replaced.', 4000);
      }
    } catch (err) {
      const msg = String(err);
      if (msg.includes('INVALID_UTF8') && !allowLossy) {
        const choice = await showModal(
          'Non-UTF-8 File Detected',
          `"${basename(filePath)}" is not valid UTF-8. Opening it may replace unreadable characters. Open anyway?`,
          [
            { id: 'cancel', label: 'Cancel' },
            { id: 'open', label: 'Open Anyway', variant: 'danger' },
          ]
        );
        if (choice === 'open') {
          await this.openFilePath(filePath, true);
        }
      } else {
        await showModal('Could Not Open File', msg, [
          { id: 'ok', label: 'OK', variant: 'primary' },
        ]);
      }
    }
  }

  private async saveTab(tab: TabData, forceSaveAs = false): Promise<boolean> {
    if (tab.id === this.tabManager.getActiveTabId()) {
      this.syncActiveTabState();
    }

    let targetPath = forceSaveAs ? null : tab.filePath;

    if (!targetPath) {
      if (!isDesktopRuntime()) {
        showToast('Native file save requires the Windows desktop app.');
        return false;
      }

      const defaultName = tab.title.endsWith('.md') ? tab.title : `${tab.title}.md`;
      const chosen = await bridge.saveFileDialog(tab.filePath ?? defaultName, 'markdown');
      if (!chosen) return false;
      targetPath = chosen;
    }

    const content = tab.editorState.doc.toString();

    try {
      const res = await bridge.writeMarkdownFile({
        path: targetPath,
        content,
        hasBom: tab.hasBom,
        lineEnding: tab.lineEnding,
      });

      tab.filePath = res.path;
      tab.title = basename(res.path);
      tab.savedContent = content;
      tab.isDirty = false;
      tab.mtimeMs = res.mtimeMs;
      tab.externalChangeDetected = false;

      this.addRecentFile(res.path);
      await this.sessionManager.deleteBuffer(tab.id);
      this.tabManager.render();

      if (tab.id === this.tabManager.getActiveTabId()) {
        this.updateStatusBar(tab, content);
        this.updateWindowTitle(tab);
        this.updateExternalBanner(tab);
      }

      this.sessionManager.scheduleSnapshot(500);
      return true;
    } catch (err) {
      const choice = await showModal(
        'Could Not Save File',
        `${String(err)}\n\nYour changes are still safe in the editor.`,
        [
          { id: 'save-as', label: 'Save As…', variant: 'primary' },
          { id: 'cancel', label: 'Cancel' },
        ]
      );
      if (choice === 'save-as') {
        return this.saveTab(tab, true);
      }
      return false;
    }
  }

  private async saveActiveTab(): Promise<boolean> {
    const tab = this.tabManager.getActiveTab();
    if (!tab) return false;
    return this.saveTab(tab, false);
  }

  private async saveActiveTabAs(): Promise<boolean> {
    const tab = this.tabManager.getActiveTab();
    if (!tab) return false;
    return this.saveTab(tab, true);
  }

  private async saveAllTabs(): Promise<void> {
    this.syncActiveTabState();
    let savedCount = 0;
    for (const tab of this.tabManager.getTabs()) {
      if (tab.isDirty) {
        const ok = await this.saveTab(tab, false);
        if (ok) savedCount++;
      }
    }
    if (savedCount > 0) {
      showToast(`Saved ${savedCount} file${savedCount === 1 ? '' : 's'}.`);
    }
  }

  private async closeTabWithPrompt(tabId: string): Promise<boolean> {
    const tab = this.tabManager.getTabById(tabId);
    if (!tab) return true;

    if (tab.isDirty) {
      const choice = await showModal(
        'Unsaved Changes',
        `Do you want to save changes to "${tab.title}" before closing?`,
        [
          { id: 'save', label: 'Save', variant: 'primary' },
          { id: 'discard', label: "Don't Save", variant: 'danger' },
          { id: 'cancel', label: 'Cancel' },
        ]
      );

      if (choice === 'cancel') return false;
      if (choice === 'save') {
        const ok = await this.saveTab(tab, false);
        if (!ok) return false;
      }
    }

    await this.sessionManager.deleteBuffer(tab.id);
    this.tabManager.removeTab(tab.id, true);
    return true;
  }

  private async reopenClosedTab(): Promise<void> {
    const rec = this.tabManager.popClosedTab();
    if (!rec) return;

    if (rec.filePath && isDesktopRuntime()) {
      await this.openFilePath(rec.filePath);
    } else {
      this.tabManager.createTab({
        title: rec.title,
        content: rec.content,
        savedContent: '',
        isDirty: rec.content.length > 0,
        encoding: rec.encoding,
        hasBom: rec.hasBom,
        lineEnding: rec.lineEnding,
        activate: true,
      });
    }
  }

  private async checkExternalChange(tab: TabData): Promise<void> {
    if (!tab.filePath || !isDesktopRuntime()) return;
    try {
      const diskMtime = await bridge.getFileMtime(tab.filePath);
      if (diskMtime !== null && tab.mtimeMs !== null && diskMtime !== tab.mtimeMs) {
        tab.externalChangeDetected = true;
        if (tab.id === this.tabManager.getActiveTabId()) {
          this.updateExternalBanner(tab);
        }
      }
    } catch {
      // Ignore transient errors
    }
  }

  private updateExternalBanner(tab: TabData): void {
    if (!tab.externalChangeDetected) {
      this.externalBannerEl.classList.add('hidden');
      return;
    }

    if (tab.isDirty) {
      this.externalBannerTextEl.textContent = `"${tab.title}" changed on disk, and you also have unsaved edits in MarkEdit.`;
    } else {
      this.externalBannerTextEl.textContent = `"${tab.title}" was modified outside MarkEdit.`;
    }
    this.externalBannerEl.classList.remove('hidden');
  }

  private async reloadTabFromDisk(tab: TabData): Promise<void> {
    if (!tab.filePath || !isDesktopRuntime()) return;
    try {
      const res = await bridge.readMarkdownFile(tab.filePath, true);
      tab.savedContent = res.content;
      tab.isDirty = false;
      tab.encoding = res.encoding;
      tab.hasBom = res.hasBom;
      tab.lineEnding = res.lineEnding;
      tab.mtimeMs = res.mtimeMs;
      tab.externalChangeDetected = false;
      tab.editorState = this.editor.createState(res.content, 0, 0);

      await this.sessionManager.deleteBuffer(tab.id);
      this.tabManager.render();

      if (tab.id === this.tabManager.getActiveTabId()) {
        this.editor.setState(tab.editorState, 0);
        void this.preview.renderNow(res.content, tab.filePath);
        this.updateStatusBar(tab, res.content);
        this.updateWindowTitle(tab);
        this.updateExternalBanner(tab);
      }
      showToast(`Reloaded "${tab.title}" from disk.`);
    } catch (err) {
      await showModal('Reload Failed', String(err), [
        { id: 'ok', label: 'OK', variant: 'primary' },
      ]);
    }
  }

  private async copyPath(filePath: string): Promise<void> {
    if (isDesktopRuntime()) {
      await bridge.copyText(filePath);
    } else {
      await navigator.clipboard.writeText(filePath);
    }
    showToast('File path copied to clipboard.');
  }

  private async revealInExplorer(filePath: string): Promise<void> {
    if (!isDesktopRuntime()) return;
    try {
      await bridge.revealInExplorer(filePath);
    } catch (err) {
      showToast(`Could not open Explorer: ${String(err)}`);
    }
  }
  private focusEditorAtStart(): void {
    const activeEl = document.activeElement as HTMLElement | null;
    if (activeEl && !activeEl.closest('.cm-editor')) {
      activeEl.blur();
    }
    if (this.viewMode === 'preview') return;

    this.editor.focusAtStart();
    requestAnimationFrame(() => this.editor.focusAtStart());
    window.setTimeout(() => {
      if (this.viewMode !== 'preview') {
        this.editor.focusAtStart();
      }
    }, 60);
  }

  private applyFormatting(fmt: string): void {
    if (this.viewMode === 'preview') return;
    switch (fmt) {
      case 'bold':
        this.editor.toggleWrap('**', '**');
        break;
      case 'italic':
        this.editor.toggleWrap('*', '*');
        break;
      case 'code':
        this.editor.toggleWrap('`', '`');
        break;
      case 'h1':
        this.editor.toggleLinePrefix('# ');
        break;
      case 'h2':
        this.editor.toggleLinePrefix('## ');
        break;
      case 'list':
        this.editor.toggleLinePrefix('- ');
        break;
      case 'quote':
        this.editor.toggleLinePrefix('> ');
        break;
      case 'link':
        this.editor.insertLink();
        break;
      case 'table':
        this.editor.insertBlock('| Column 1 | Column 2 |\n| --- | --- |\n| Cell 1 | Cell 2 |', 2);
        break;
      case 'hr':
        this.editor.insertBlock('---\n');
        break;
    }
    this.editor.focus();
  }

  private toggleOutline(force?: boolean): void {
    this.outlineVisible = typeof force === 'boolean' ? force : !this.outlineVisible;
    this.outlinePaneEl.classList.toggle('hidden', !this.outlineVisible);
    const btn = document.getElementById('btn-outline');
    btn?.classList.toggle('active', this.outlineVisible);
    btn?.setAttribute('aria-pressed', String(this.outlineVisible));
    if (this.outlineVisible) {
      this.updateOutline(this.editor.getContent());
    }
  }

  private updateOutline(content: string): void {
    if (!this.outlineVisible) return;
    this.outlineListEl.innerHTML = '';

    const lines = content.split(/\r?\n/);
    let inFence = false;
    const headings: Array<{ level: number; text: string; line: number }> = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const match = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
      if (match) {
        headings.push({
          level: match[1].length,
          text: match[2].trim(),
          line: i + 1,
        });
      }
    }

    if (headings.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'outline-empty';
      empty.textContent = 'No headings found';
      this.outlineListEl.appendChild(empty);
      return;
    }

    for (const h of headings) {
      const item = document.createElement('button');
      item.type = 'button';
      item.tabIndex = -1;
      item.className = `outline-item outline-level-${h.level}`;
      item.dataset.line = String(h.line);
      item.textContent = h.text;
      item.title = `${h.text} (Ln ${h.line})`;
      item.addEventListener('mousedown', (e: MouseEvent) => e.preventDefault());
      item.addEventListener('click', () => {
        if (this.viewMode !== 'preview') {
          this.editor.scrollToLine(h.line);
        }
        if (this.viewMode !== 'edit') {
          this.preview.scrollToSourceLine(h.line);
        }
      });
      this.outlineListEl.appendChild(item);
    }

    this.updateActiveOutlineHeading(this.currentCursorLine);
  }

  private updateActiveOutlineHeading(cursorLine: number): void {
    if (!this.outlineVisible) return;
    const items = Array.from(this.outlineListEl.querySelectorAll<HTMLElement>('.outline-item'));
    if (items.length === 0) return;

    let activeItem: HTMLElement | null = null;
    for (const item of items) {
      const line = Number(item.dataset.line || '0');
      if (line <= cursorLine) {
        activeItem = item;
      } else {
        break;
      }
    }

    for (const item of items) {
      item.classList.toggle('active', item === activeItem);
    }
    activeItem?.scrollIntoView({ block: 'nearest' });
  }

  private toggleFormatBar(): void {
    this.formatBarVisible = !this.formatBarVisible;
    localStorage.setItem('markedit.formatBar', String(this.formatBarVisible));
    this.applyFormatBarVisibility();
  }

  private applyFormatBarVisibility(): void {
    this.formatBarEl.classList.toggle('hidden', this.viewMode === 'preview' || !this.formatBarVisible);
    const btn = document.getElementById('btn-format-bar');
    btn?.classList.toggle('active', this.formatBarVisible);
    btn?.setAttribute('aria-pressed', String(this.formatBarVisible));
  }

  private async printDocument(): Promise<void> {
    const tab = this.tabManager.getActiveTab();
    if (!tab) return;
    await this.preview.renderNow(this.editor.getContent(), tab.filePath);
    window.print();
  }
}

const app = new MarkEditApp();
void app.init();
