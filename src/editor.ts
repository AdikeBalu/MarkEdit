import {
  Compartment,
  EditorSelection,
  EditorState,
  type Extension,
} from '@codemirror/state';
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  rectangularSelection,
} from '@codemirror/view';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import {
  HighlightStyle,
  bracketMatching,
  indentOnInput,
  syntaxHighlighting,
} from '@codemirror/language';
import {
  SearchQuery,
  findNext,
  findPrevious,
  getSearchQuery,
  replaceAll,
  replaceNext,
  search,
  selectNextOccurrence,
  setSearchQuery,
} from '@codemirror/search';
import { tags } from '@lezer/highlight';
import type { ResolvedTheme } from './types';

const themeCompartment = new Compartment();
const fontSizeCompartment = new Compartment();

const monokaiDarkHighlight = HighlightStyle.define([
  { tag: tags.heading, color: '#a6e22e', fontWeight: '700' },
  { tag: tags.strong, color: '#fd971f', fontWeight: '700' },
  { tag: tags.emphasis, color: '#e6db74', fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through', color: '#8f908a' },
  { tag: tags.link, color: '#66d9ef', textDecoration: 'underline' },
  { tag: tags.url, color: '#66d9ef' },
  { tag: tags.quote, color: '#a59f85', fontStyle: 'italic' },
  { tag: tags.monospace, color: '#e6db74' },
  { tag: tags.processingInstruction, color: '#f92672' },
  { tag: tags.meta, color: '#75715e' },
  { tag: tags.comment, color: '#75715e', fontStyle: 'italic' },
  { tag: tags.keyword, color: '#f92672' },
  { tag: tags.string, color: '#e6db74' },
  { tag: tags.number, color: '#ae81ff' },
  { tag: tags.bool, color: '#ae81ff' },
  { tag: tags.variableName, color: '#f8f8f2' },
  { tag: tags.function(tags.variableName), color: '#a6e22e' },
  { tag: tags.typeName, color: '#66d9ef' },
  { tag: tags.tagName, color: '#f92672' },
  { tag: tags.attributeName, color: '#a6e22e' },
  { tag: tags.list, color: '#f92672' },
]);

const cleanLightHighlight = HighlightStyle.define([
  { tag: tags.heading, color: '#0550ae', fontWeight: '700' },
  { tag: tags.strong, color: '#9a3412', fontWeight: '700' },
  { tag: tags.emphasis, color: '#7c2d12', fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through', color: '#6e7781' },
  { tag: tags.link, color: '#2563eb', textDecoration: 'underline' },
  { tag: tags.url, color: '#2563eb' },
  { tag: tags.quote, color: '#57606a', fontStyle: 'italic' },
  { tag: tags.monospace, color: '#953800' },
  { tag: tags.processingInstruction, color: '#cf222e' },
  { tag: tags.meta, color: '#6e7781' },
  { tag: tags.comment, color: '#6e7781', fontStyle: 'italic' },
  { tag: tags.keyword, color: '#cf222e' },
  { tag: tags.string, color: '#0a3069' },
  { tag: tags.number, color: '#0550ae' },
  { tag: tags.bool, color: '#0550ae' },
  { tag: tags.variableName, color: '#1f1f1f' },
  { tag: tags.function(tags.variableName), color: '#8250df' },
  { tag: tags.typeName, color: '#116329' },
  { tag: tags.tagName, color: '#116329' },
  { tag: tags.attributeName, color: '#0550ae' },
  { tag: tags.list, color: '#cf222e' },
]);

function buildBaseTheme(isDark: boolean): Extension {
  return EditorView.theme(
    {
      '&': {
        backgroundColor: 'var(--bg-editor)',
        color: 'var(--text-primary)',
        height: '100%',
      },
      '.cm-content': {
        caretColor: 'var(--caret-color)',
        padding: '14px 16px 48px 10px',
        fontFamily: 'var(--font-mono)',
      },
      '.cm-cursor, .cm-dropCursor': {
        borderLeftColor: 'var(--caret-color)',
        borderLeftWidth: '2px',
      },
      '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
        {
          backgroundColor: 'var(--bg-selection)',
        },
      '.cm-activeLine': {
        backgroundColor: 'var(--bg-active-line)',
      },
      '.cm-gutters': {
        backgroundColor: 'var(--bg-editor)',
        color: 'var(--text-gutter)',
        border: 'none',
        paddingRight: '6px',
      },
      '.cm-lineNumbers .cm-gutterElement': {
        padding: '0 8px 0 12px',
        minWidth: '42px',
      },
      '.cm-activeLineGutter': {
        backgroundColor: 'var(--bg-active-line)',
        color: 'var(--text-gutter-active)',
        fontWeight: '600',
      },
      '.cm-searchMatch': {
        backgroundColor: 'var(--bg-search-match)',
        borderRadius: '2px',
      },
      '.cm-searchMatch.cm-searchMatch-selected': {
        backgroundColor: 'var(--bg-search-match-active)',
      },
    },
    { dark: isDark }
  );
}

function buildFontSizeTheme(fontSize: number): Extension {
  return EditorView.theme({
    '.cm-scroller': {
      fontSize: `${fontSize}px`,
    },
  });
}

function buildThemeExtension(resolved: ResolvedTheme): Extension {
  return [
    buildBaseTheme(resolved === 'dark'),
    syntaxHighlighting(
      resolved === 'dark' ? monokaiDarkHighlight : cleanLightHighlight
    ),
  ];
}

export interface EditorCallbacks {
  onDocChanged: (content: string) => void;
  onCursorChanged: (line: number, col: number) => void;
  onScroll: (scrollTop: number, scrollRatio: number) => void;
  onFontSizeChanged?: (fontSize: number) => void;
}

export class MarkdownEditor {
  public view: EditorView;
  private resolvedTheme: ResolvedTheme;
  private fontSize: number;
  private callbacks: EditorCallbacks;
  private isSwappingState = false;

  constructor(
    container: HTMLElement,
    initialTheme: ResolvedTheme,
    initialFontSize: number,
    callbacks: EditorCallbacks
  ) {
    this.resolvedTheme = initialTheme;
    this.fontSize = initialFontSize;
    this.callbacks = callbacks;

    const initialState = this.createState('');
    this.view = new EditorView({
      state: initialState,
      parent: container,
    });

    this.view.scrollDOM.addEventListener(
      'scroll',
      () => {
        if (this.isSwappingState) return;
        const scroller = this.view.scrollDOM;
        const maxScroll = Math.max(1, scroller.scrollHeight - scroller.clientHeight);
        const ratio = Math.min(1, Math.max(0, scroller.scrollTop / maxScroll));
        this.callbacks.onScroll(scroller.scrollTop, ratio);
      },
      { passive: true }
    );

    // Ctrl+Scroll zoom
    this.view.dom.addEventListener(
      'wheel',
      (e: WheelEvent) => {
        if (e.ctrlKey) {
          e.preventDefault();
          this.adjustFontSize(e.deltaY < 0 ? 1 : -1);
        }
      },
      { passive: false }
    );
  }

  createState(doc: string, anchor = 0, head = 0): EditorState {
    const safeAnchor = Math.min(Math.max(0, anchor), doc.length);
    const safeHead = Math.min(Math.max(0, head), doc.length);

    return EditorState.create({
      doc,
      selection: EditorSelection.single(safeAnchor, safeHead),
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        drawSelection(),
        rectangularSelection(),
        indentOnInput(),
        bracketMatching(),
        EditorState.allowMultipleSelections.of(true),
        EditorView.lineWrapping,
        search({ top: false }),
        markdown({ base: markdownLanguage, codeLanguages: languages }),
        keymap.of([
          { key: 'Enter', run: () => this.handleSmartEnter() },
          { key: 'Mod-d', run: selectNextOccurrence, preventDefault: true },
          { key: 'Mod-b', run: () => this.toggleWrap('**', '**') },
          { key: 'Mod-i', run: () => this.toggleWrap('*', '*') },
          { key: 'Mod-e', run: () => this.toggleWrap('`', '`') },
          { key: 'Mod-k', run: () => this.insertLink() },
          indentWithTab,
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        EditorView.domEventHandlers({
          paste: (event, view) => {
            const text = event.clipboardData?.getData('text/plain')?.trim() ?? '';
            if (!/^https?:\/\/\S+$/i.test(text)) return false;
            const sel = view.state.selection.main;
            if (sel.empty) return false;
            const selected = view.state.sliceDoc(sel.from, sel.to);
            if (selected.includes('\n') || /^https?:\/\//i.test(selected.trim())) return false;
            event.preventDefault();
            const mdLink = `[${selected}](${text})`;
            view.dispatch({
              changes: { from: sel.from, to: sel.to, insert: mdLink },
              selection: { anchor: sel.from + mdLink.length },
            });
            return true;
          },
        }),
        themeCompartment.of(buildThemeExtension(this.resolvedTheme)),
        fontSizeCompartment.of(buildFontSizeTheme(this.fontSize)),
        EditorView.updateListener.of((update) => {
          if (this.isSwappingState) return;
          if (update.docChanged) {
            this.callbacks.onDocChanged(update.state.doc.toString());
          }
          if (update.selectionSet || update.docChanged) {
            const headPos = update.state.selection.main.head;
            const line = update.state.doc.lineAt(headPos);
            this.callbacks.onCursorChanged(line.number, headPos - line.from + 1);
          }
        }),
      ],
    });
  }

  setState(state: EditorState, scrollTop = 0): void {
    this.isSwappingState = true;
    this.view.setState(state);
    // Ensure theme and font size match current global settings on tab switch
    this.view.dispatch({
      effects: [
        themeCompartment.reconfigure(buildThemeExtension(this.resolvedTheme)),
        fontSizeCompartment.reconfigure(buildFontSizeTheme(this.fontSize)),
      ],
    });
    requestAnimationFrame(() => {
      this.view.scrollDOM.scrollTop = scrollTop;
      this.isSwappingState = false;
    });

    const headPos = state.selection.main.head;
    const line = state.doc.lineAt(headPos);
    this.callbacks.onCursorChanged(line.number, headPos - line.from + 1);
  }

  getState(): EditorState {
    return this.view.state;
  }

  getContent(): string {
    return this.view.state.doc.toString();
  }

  getScrollTop(): number {
    return this.view.scrollDOM.scrollTop;
  }

  setScrollRatio(ratio: number): void {
    const scroller = this.view.scrollDOM;
    const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    scroller.scrollTop = ratio * maxScroll;
  }

  focus(): void {
    this.view.focus();
  }

  focusAtStart(): void {
    this.view.dispatch({
      selection: { anchor: 0, head: 0 },
      scrollIntoView: true,
    });
    this.view.scrollDOM.scrollTop = 0;
    this.view.focus();
  }

  scrollToLine(lineNumber: number): void {
    const doc = this.view.state.doc;
    const clamped = Math.min(doc.lines, Math.max(1, lineNumber));
    const line = doc.line(clamped);
    this.view.dispatch({
      selection: { anchor: line.from, head: line.from },
      effects: EditorView.scrollIntoView(line.from, { y: 'start', yMargin: 24 }),
    });
    this.view.focus();
  }

  toggleLinePrefix(prefix: string): boolean {
    const { state } = this.view;
    const sel = state.selection.main;
    const startLine = state.doc.lineAt(sel.from).number;
    const endLine = state.doc.lineAt(sel.to).number;
    const changes: Array<{ from: number; to: number; insert: string }> = [];

    let allHavePrefix = true;
    for (let n = startLine; n <= endLine; n++) {
      if (!state.doc.line(n).text.startsWith(prefix)) {
        allHavePrefix = false;
        break;
      }
    }

    for (let n = startLine; n <= endLine; n++) {
      const line = state.doc.line(n);
      if (allHavePrefix) {
        changes.push({ from: line.from, to: line.from + prefix.length, insert: '' });
      } else if (!line.text.startsWith(prefix)) {
        changes.push({ from: line.from, to: line.from, insert: prefix });
      }
    }

    if (changes.length > 0) {
      this.view.dispatch({ changes });
    }
    this.view.focus();
    return true;
  }

  insertBlock(snippet: string, cursorOffset?: number): boolean {
    const { state } = this.view;
    const range = state.selection.main;
    const line = state.doc.lineAt(range.from);
    const needsLeadingNewline = line.text.trim().length > 0;
    const prefix = needsLeadingNewline ? '\n\n' : '';
    const insertText = `${prefix}${snippet}`;
    const anchor = range.from + prefix.length + (cursorOffset ?? snippet.length);

    this.view.dispatch({
      changes: { from: range.from, to: range.to, insert: insertText },
      selection: { anchor, head: anchor },
    });
    this.view.focus();
    return true;
  }

  setTheme(resolved: ResolvedTheme): void {
    this.resolvedTheme = resolved;
    this.view.dispatch({
      effects: themeCompartment.reconfigure(buildThemeExtension(resolved)),
    });
  }

  getFontSize(): number {
    return this.fontSize;
  }

  setFontSize(size: number): void {
    this.fontSize = Math.min(28, Math.max(10, size));
    this.view.dispatch({
      effects: fontSizeCompartment.reconfigure(buildFontSizeTheme(this.fontSize)),
    });
    this.callbacks.onFontSizeChanged?.(this.fontSize);
  }

  private handleSmartEnter(): boolean {
    const { state } = this.view;
    const sel = state.selection.main;
    if (!sel.empty) return false;

    const line = state.doc.lineAt(sel.from);
    // Only auto-continue when cursor is at or after the prefix (e.g. end of line)
    if (sel.from < line.from) return false;

    const textBeforeCursor = state.sliceDoc(line.from, sel.from);
    const textAfterCursor = state.sliceDoc(sel.from, line.to);

    const taskMatch = textBeforeCursor.match(/^(\s*)([-*+])\s+\[[ xX]\]\s+(.*)$/);
    if (taskMatch) {
      const [, indent, bullet, body] = taskMatch;
      if (body.length === 0 && textAfterCursor.trim().length === 0) {
        this.view.dispatch({
          changes: { from: line.from, to: line.to, insert: '' },
          selection: { anchor: line.from },
        });
        return true;
      }
      const nextPrefix = `\n${indent}${bullet} [ ] `;
      this.view.dispatch({
        changes: { from: sel.from, to: sel.to, insert: nextPrefix },
        selection: { anchor: sel.from + nextPrefix.length },
      });
      return true;
    }

    const bulletMatch = textBeforeCursor.match(/^(\s*)([-*+])\s+(.*)$/);
    if (bulletMatch) {
      const [, indent, bullet, body] = bulletMatch;
      if (body.length === 0 && textAfterCursor.trim().length === 0) {
        this.view.dispatch({
          changes: { from: line.from, to: line.to, insert: '' },
          selection: { anchor: line.from },
        });
        return true;
      }
      const nextPrefix = `\n${indent}${bullet} `;
      this.view.dispatch({
        changes: { from: sel.from, to: sel.to, insert: nextPrefix },
        selection: { anchor: sel.from + nextPrefix.length },
      });
      return true;
    }

    const numMatch = textBeforeCursor.match(/^(\s*)(\d+)\.\s+(.*)$/);
    if (numMatch) {
      const [, indent, numStr, body] = numMatch;
      if (body.length === 0 && textAfterCursor.trim().length === 0) {
        this.view.dispatch({
          changes: { from: line.from, to: line.to, insert: '' },
          selection: { anchor: line.from },
        });
        return true;
      }
      const nextNum = Number(numStr) + 1;
      const nextPrefix = `\n${indent}${nextNum}. `;
      this.view.dispatch({
        changes: { from: sel.from, to: sel.to, insert: nextPrefix },
        selection: { anchor: sel.from + nextPrefix.length },
      });
      return true;
    }

    const quoteMatch = textBeforeCursor.match(/^(\s*>\s+)(.*)$/);
    if (quoteMatch) {
      const [, prefix, body] = quoteMatch;
      if (body.length === 0 && textAfterCursor.trim().length === 0) {
        this.view.dispatch({
          changes: { from: line.from, to: line.to, insert: '' },
          selection: { anchor: line.from },
        });
        return true;
      }
      const nextPrefix = `\n${prefix}`;
      this.view.dispatch({
        changes: { from: sel.from, to: sel.to, insert: nextPrefix },
        selection: { anchor: sel.from + nextPrefix.length },
      });
      return true;
    }

    return false;
  }

  adjustFontSize(delta: number): void {
    this.setFontSize(this.fontSize + delta);
  }

  toggleWrap(before: string, after: string): boolean {
    const { state } = this.view;
    const changes = state.changeByRange((range) => {
      const selected = state.sliceDoc(range.from, range.to);
      // Unwrap if already wrapped
      const prevStart = Math.max(0, range.from - before.length);
      const nextEnd = Math.min(state.doc.length, range.to + after.length);
      if (
        state.sliceDoc(prevStart, range.from) === before &&
        state.sliceDoc(range.to, nextEnd) === after
      ) {
        return {
          changes: [
            { from: prevStart, to: range.from, insert: '' },
            { from: range.to, to: nextEnd, insert: '' },
          ],
          range: EditorSelection.range(prevStart, range.to - before.length),
        };
      }
      return {
        changes: { from: range.from, to: range.to, insert: `${before}${selected}${after}` },
        range: EditorSelection.range(
          range.from + before.length,
          range.to + before.length
        ),
      };
    });
    this.view.dispatch(changes);
    return true;
  }

  insertLink(): boolean {
    const { state } = this.view;
    const range = state.selection.main;
    const selected = state.sliceDoc(range.from, range.to);
    const isUrl = /^https?:\/\//i.test(selected.trim());

    if (isUrl) {
      const text = `[link text](${selected.trim()})`;
      this.view.dispatch({
        changes: { from: range.from, to: range.to, insert: text },
        selection: EditorSelection.range(range.from + 1, range.from + 10),
      });
    } else {
      const label = selected || 'link text';
      const text = `[${label}](https://)`;
      const urlStart = range.from + label.length + 3;
      this.view.dispatch({
        changes: { from: range.from, to: range.to, insert: text },
        selection: EditorSelection.range(urlStart, urlStart + 8),
      });
    }
    return true;
  }

  // Search API used by our custom Find / Replace bar
  setSearch(opts: {
    search: string;
    replace: string;
    caseSensitive: boolean;
    wholeWord: boolean;
    regexp: boolean;
  }): { total: number; current: number; valid: boolean } {
    const query = new SearchQuery({
      search: opts.search,
      replace: opts.replace,
      caseSensitive: opts.caseSensitive,
      wholeWord: opts.wholeWord,
      regexp: opts.regexp,
    });

    this.view.dispatch({ effects: setSearchQuery.of(query) });

    if (!opts.search || !query.valid) {
      return { total: 0, current: 0, valid: query.valid };
    }

    const cursor = query.getCursor(this.view.state.doc);
    const sel = this.view.state.selection.main;
    let total = 0;
    let current = 0;
    const maxCount = 5000;

    let item = cursor.next();
    while (!item.done) {
      total++;
      if (item.value.from === sel.from && item.value.to === sel.to) {
        current = total;
      } else if (current === 0 && item.value.from >= sel.from) {
        current = total;
      }
      if (total >= maxCount) break;
      item = cursor.next();
    }

    return { total, current: total > 0 ? Math.max(1, current) : 0, valid: true };
  }

  clearSearch(): void {
    this.view.dispatch({
      effects: setSearchQuery.of(new SearchQuery({ search: '' })),
    });
  }

  findNextMatch(): boolean {
    return findNext(this.view);
  }

  findPrevMatch(): boolean {
    return findPrevious(this.view);
  }

  replaceCurrentMatch(): boolean {
    return replaceNext(this.view);
  }

  replaceAllMatches(): boolean {
    return replaceAll(this.view);
  }

  getSelectedText(): string {
    const sel = this.view.state.selection.main;
    if (sel.empty) return '';
    const text = this.view.state.sliceDoc(sel.from, sel.to);
    return text.includes('\n') ? '' : text;
  }

  getCurrentSearchQuery(): SearchQuery {
    return getSearchQuery(this.view.state);
  }
}
