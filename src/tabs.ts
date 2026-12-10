import type { ClosedTabRecord, LineEnding, TabData } from './types';
import { basename, normalizePathKey } from './ui';
import type { MarkdownEditor } from './editor';

export interface TabManagerCallbacks {
  onActiveTabChanged: (tab: TabData | null) => void;
  onRequestCloseTab: (tabId: string) => Promise<boolean>;
  onCopyFilePath: (filePath: string) => void;
  onRevealInExplorer: (filePath: string) => void;
  onTabsMutated: () => void;
}

export class TabManager {
  private tabs: TabData[] = [];
  private activeTabId: string | null = null;
  private closedStack: ClosedTabRecord[] = [];
  private untitledCounter = 1;
  private draggedTabId: string | null = null;
  private contextTabId: string | null = null;

  private stripEl: HTMLElement;
  private contextMenuEl: HTMLElement;
  private editor: MarkdownEditor;
  private callbacks: TabManagerCallbacks;

  constructor(editor: MarkdownEditor, callbacks: TabManagerCallbacks) {
    this.editor = editor;
    this.callbacks = callbacks;
    this.stripEl = document.getElementById('tab-strip')!;
    this.contextMenuEl = document.getElementById('tab-context-menu')!;

    this.bindGlobalMenus();
  }

  private bindGlobalMenus(): void {
    // Allow horizontal wheel scrolling on the tab strip
    this.stripEl.addEventListener(
      'wheel',
      (e: WheelEvent) => {
        if (Math.abs(e.deltaY) > 0) {
          this.stripEl.scrollLeft += e.deltaY;
        }
      },
      { passive: true }
    );

    // Context menu actions
    this.contextMenuEl.addEventListener('click', (e: MouseEvent) => {
      const btn = (e.target as HTMLElement).closest('button[data-action]') as HTMLButtonElement | null;
      if (!btn || btn.disabled || !this.contextTabId) return;
      const action = btn.dataset.action;
      const targetId = this.contextTabId;
      this.hideContextMenu();

      if (action === 'close') {
        void this.callbacks.onRequestCloseTab(targetId);
      } else if (action === 'close-others') {
        void this.closeOthers(targetId);
      } else if (action === 'close-all') {
        void this.closeAll();
      } else if (action === 'copy-path') {
        const tab = this.getTabById(targetId);
        if (tab?.filePath) this.callbacks.onCopyFilePath(tab.filePath);
      } else if (action === 'reveal') {
        const tab = this.getTabById(targetId);
        if (tab?.filePath) this.callbacks.onRevealInExplorer(tab.filePath);
      } else if (action === 'pin') {
        this.togglePin(targetId);
      }
    });

    document.addEventListener('click', (e: MouseEvent) => {
      if (!this.contextMenuEl.contains(e.target as Node)) {
        this.hideContextMenu();
      }
    });

    window.addEventListener('blur', () => this.hideContextMenu());
  }

  private showContextMenu(x: number, y: number, tab: TabData): void {
    this.contextTabId = tab.id;
    const copyBtn = this.contextMenuEl.querySelector('[data-action="copy-path"]') as HTMLButtonElement | null;
    const revealBtn = this.contextMenuEl.querySelector('[data-action="reveal"]') as HTMLButtonElement | null;
    const pinBtn = this.contextMenuEl.querySelector('[data-action="pin"]') as HTMLButtonElement | null;
    const hasFile = Boolean(tab.filePath);
    if (copyBtn) copyBtn.disabled = !hasFile;
    if (revealBtn) revealBtn.disabled = !hasFile;
    if (pinBtn) pinBtn.textContent = tab.pinned ? 'Unpin Tab' : 'Pin Tab';

    this.contextMenuEl.classList.remove('hidden');
    const rect = this.contextMenuEl.getBoundingClientRect();
    const clampedX = Math.min(x, window.innerWidth - rect.width - 8);
    const clampedY = Math.min(y, window.innerHeight - rect.height - 8);
    this.contextMenuEl.style.left = `${Math.max(4, clampedX)}px`;
    this.contextMenuEl.style.top = `${Math.max(4, clampedY)}px`;
  }

  hideContextMenu(): void {
    this.contextMenuEl.classList.add('hidden');
    this.contextTabId = null;
  }

  getTabs(): TabData[] {
    return this.tabs;
  }

  getActiveTab(): TabData | null {
    return this.tabs.find((t) => t.id === this.activeTabId) ?? null;
  }

  getActiveTabId(): string | null {
    return this.activeTabId;
  }

  getTabById(id: string): TabData | null {
    return this.tabs.find((t) => t.id === id) ?? null;
  }

  findTabByPath(filePath: string): TabData | null {
    const key = normalizePathKey(filePath);
    return this.tabs.find((t) => t.filePath && normalizePathKey(t.filePath) === key) ?? null;
  }

  createTab(opts?: {
    id?: string;
    filePath?: string | null;
    title?: string;
    content?: string;
    savedContent?: string;
    isDirty?: boolean;
    encoding?: string;
    hasBom?: boolean;
    lineEnding?: LineEnding;
    mtimeMs?: number | null;
    cursorAnchor?: number;
    cursorHead?: number;
    scrollTop?: number;
    previewScrollTop?: number;
    externalChangeDetected?: boolean;
    pinned?: boolean;
    activate?: boolean;
  }): TabData {
    const id = opts?.id ?? `tab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const content = opts?.content ?? '';
    const savedContent = opts?.savedContent ?? content;
    const filePath = opts?.filePath ?? null;
    const title = opts?.title ?? (filePath ? basename(filePath) : this.nextUntitledTitle());

    const tab: TabData = {
      id,
      filePath,
      title,
      savedContent,
      isDirty: opts?.isDirty ?? false,
      encoding: opts?.encoding ?? 'UTF-8',
      hasBom: opts?.hasBom ?? false,
      lineEnding: opts?.lineEnding ?? 'CRLF',
      mtimeMs: opts?.mtimeMs ?? null,
      scrollTop: opts?.scrollTop ?? 0,
      previewScrollTop: opts?.previewScrollTop ?? 0,
      externalChangeDetected: opts?.externalChangeDetected ?? false,
      pinned: Boolean(opts?.pinned),
      editorState: this.editor.createState(content, opts?.cursorAnchor ?? 0, opts?.cursorHead ?? 0),
    };

    if (tab.pinned) {
      const insertIdx = this.tabs.findIndex((t) => !t.pinned);
      if (insertIdx === -1) {
        this.tabs.push(tab);
      } else {
        this.tabs.splice(insertIdx, 0, tab);
      }
    } else {
      this.tabs.push(tab);
    }
    this.render();
    if (opts?.activate !== false) {
      this.activateTab(tab.id);
    }
    this.callbacks.onTabsMutated();
    return tab;
  }

  private nextUntitledTitle(): string {
    const label = this.untitledCounter === 1 ? 'Untitled' : `Untitled-${this.untitledCounter}`;
    this.untitledCounter += 1;
    return label;
  }

  syncActiveTabFromEditor(): void {
    const active = this.getActiveTab();
    if (!active) return;
    active.editorState = this.editor.getState();
    active.scrollTop = this.editor.getScrollTop();
  }

  activateTab(tabId: string): void {
    const target = this.getTabById(tabId);
    if (!target) return;

    if (this.activeTabId && this.activeTabId !== tabId) {
      this.syncActiveTabFromEditor();
    }

    this.activeTabId = tabId;
    this.render();
    this.scrollTabIntoView(tabId);
    this.callbacks.onActiveTabChanged(target);
  }

  cycleTab(direction: 1 | -1): void {
    if (this.tabs.length <= 1) return;
    const idx = this.tabs.findIndex((t) => t.id === this.activeTabId);
    const nextIdx = (idx + direction + this.tabs.length) % this.tabs.length;
    this.activateTab(this.tabs[nextIdx].id);
  }

  activateByIndex(oneBasedIndex: number): void {
    if (oneBasedIndex < 1) return;
    if (oneBasedIndex === 9 && this.tabs.length > 9) {
      this.activateTab(this.tabs[this.tabs.length - 1].id);
      return;
    }
    const target = this.tabs[oneBasedIndex - 1];
    if (target) {
      this.activateTab(target.id);
    }
  }

  removeTab(tabId: string, recordInClosedStack = true): void {
    const idx = this.tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;

    const tab = this.tabs[idx];
    if (tab.id === this.activeTabId) {
      this.syncActiveTabFromEditor();
    }

    if (recordInClosedStack && (tab.filePath || tab.editorState.doc.length > 0)) {
      this.closedStack.push({
        filePath: tab.filePath,
        title: tab.title,
        content: tab.editorState.doc.toString(),
        encoding: tab.encoding,
        hasBom: tab.hasBom,
        lineEnding: tab.lineEnding,
      });
      if (this.closedStack.length > 25) {
        this.closedStack.shift();
      }
    }

    this.tabs.splice(idx, 1);

    if (this.tabs.length === 0) {
      this.activeTabId = null;
      this.createTab({ activate: true });
      return;
    }

    if (this.activeTabId === tabId) {
      const nextIdx = Math.min(idx, this.tabs.length - 1);
      this.activeTabId = null;
      this.activateTab(this.tabs[nextIdx].id);
    } else {
      this.render();
    }

    this.callbacks.onTabsMutated();
  }

  popClosedTab(): ClosedTabRecord | null {
    return this.closedStack.pop() ?? null;
  }

  private async closeOthers(keepTabId: string): Promise<void> {
    const toClose = this.tabs.filter((t) => t.id !== keepTabId && !t.pinned).map((t) => t.id);
    for (const id of toClose) {
      const closed = await this.callbacks.onRequestCloseTab(id);
      if (!closed) break;
    }
  }

  private async closeAll(): Promise<void> {
    const toClose = this.tabs.filter((t) => !t.pinned).map((t) => t.id);
    for (const id of toClose) {
      const closed = await this.callbacks.onRequestCloseTab(id);
      if (!closed) break;
    }
  }

  togglePin(tabId: string): void {
    const idx = this.tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    const [tab] = this.tabs.splice(idx, 1);
    tab.pinned = !tab.pinned;
    if (tab.pinned) {
      const firstUnpinned = this.tabs.findIndex((t) => !t.pinned);
      this.tabs.splice(firstUnpinned === -1 ? this.tabs.length : firstUnpinned, 0, tab);
    } else {
      const firstUnpinned = this.tabs.findIndex((t) => !t.pinned);
      this.tabs.splice(firstUnpinned === -1 ? this.tabs.length : firstUnpinned, 0, tab);
    }
    this.render();
    this.callbacks.onTabsMutated();
  }

  reorderTab(fromId: string, toId: string): void {
    if (fromId === toId) return;
    const fromIdx = this.tabs.findIndex((t) => t.id === fromId);
    const toIdx = this.tabs.findIndex((t) => t.id === toId);
    if (fromIdx === -1 || toIdx === -1) return;

    const [moved] = this.tabs.splice(fromIdx, 1);
    this.tabs.splice(toIdx, 0, moved);
    this.render();
    this.callbacks.onTabsMutated();
  }

  private scrollTabIntoView(tabId: string): void {
    const el = this.stripEl.querySelector(`[data-tab-id="${CSS.escape(tabId)}"]`) as HTMLElement | null;
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  render(): void {
    this.stripEl.innerHTML = '';

    for (const tab of this.tabs) {
      const el = document.createElement('div');
      el.className = 'tab-item';
      if (tab.id === this.activeTabId) el.classList.add('active');
      if (tab.isDirty) el.classList.add('dirty');
      if (tab.pinned) el.classList.add('pinned');
      el.dataset.tabId = tab.id;
      el.role = 'tab';
      el.ariaSelected = String(tab.id === this.activeTabId);
      el.title = tab.filePath ?? tab.title;
      el.draggable = true;

      const titleSpan = document.createElement('span');
      titleSpan.className = 'tab-title';
      titleSpan.textContent = tab.title;

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.tabIndex = -1;
      closeBtn.className = 'tab-close-btn';
      closeBtn.title = 'Close (Ctrl+W)';
      closeBtn.setAttribute('aria-label', `Close ${tab.title}`);
      closeBtn.innerHTML = `<span class="icon-dot"></span><span class="icon-close">&#10005;</span>`;

      closeBtn.addEventListener('mousedown', (e: MouseEvent) => {
        e.preventDefault();
      });

      closeBtn.addEventListener('click', (e: MouseEvent) => {
        e.stopPropagation();
        void this.callbacks.onRequestCloseTab(tab.id);
      });

      el.addEventListener('click', () => {
        this.activateTab(tab.id);
      });

      // Middle-click closes tab
      el.addEventListener('auxclick', (e: MouseEvent) => {
        if (e.button === 1) {
          e.preventDefault();
          void this.callbacks.onRequestCloseTab(tab.id);
        }
      });

      // Right-click context menu
      el.addEventListener('contextmenu', (e: MouseEvent) => {
        e.preventDefault();
        this.showContextMenu(e.clientX, e.clientY, tab);
      });

      // Drag to reorder
      el.addEventListener('dragstart', (e: DragEvent) => {
        this.draggedTabId = tab.id;
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', tab.id);
        }
      });

      el.addEventListener('dragover', (e: DragEvent) => {
        if (!this.draggedTabId || this.draggedTabId === tab.id) return;
        e.preventDefault();
        el.classList.add('drag-over');
      });

      el.addEventListener('dragleave', () => {
        el.classList.remove('drag-over');
      });

      el.addEventListener('drop', (e: DragEvent) => {
        e.preventDefault();
        el.classList.remove('drag-over');
        if (this.draggedTabId && this.draggedTabId !== tab.id) {
          this.reorderTab(this.draggedTabId, tab.id);
        }
        this.draggedTabId = null;
      });

      el.addEventListener('dragend', () => {
        this.draggedTabId = null;
        this.stripEl.querySelectorAll('.drag-over').forEach((n) => n.classList.remove('drag-over'));
      });

      el.appendChild(titleSpan);
      if (tab.pinned) {
        const pinBadge = document.createElement('span');
        pinBadge.className = 'tab-pin-badge';
        pinBadge.title = 'Pinned tab';
        pinBadge.innerHTML = `<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 2.5l4 4-1.5 1.5-1-.5-2.5 2.5.5 2-1.5 1.5-2.5-2.5L2.5 13.5 5 11 2.5 8.5 4 7l2 .5L8.5 5l-.5-1L9.5 2.5z"/></svg>`;
        el.appendChild(pinBadge);
      } else {
        el.appendChild(closeBtn);
      }
      this.stripEl.appendChild(el);
    }
  }
}
