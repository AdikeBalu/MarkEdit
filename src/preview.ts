import MarkdownIt from 'markdown-it';
import DOMPurify from 'dompurify';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import mermaid from 'mermaid';
import hljs from 'highlight.js/lib/core';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import python from 'highlight.js/lib/languages/python';
import rust from 'highlight.js/lib/languages/rust';
import bash from 'highlight.js/lib/languages/bash';
import json from 'highlight.js/lib/languages/json';
import xml from 'highlight.js/lib/languages/xml';
import css from 'highlight.js/lib/languages/css';
import sql from 'highlight.js/lib/languages/sql';
import yaml from 'highlight.js/lib/languages/yaml';
import markdownLang from 'highlight.js/lib/languages/markdown';
import cpp from 'highlight.js/lib/languages/cpp';
import java from 'highlight.js/lib/languages/java';
import go from 'highlight.js/lib/languages/go';
import powershell from 'highlight.js/lib/languages/powershell';
import diff from 'highlight.js/lib/languages/diff';
import { bridge, isDesktopRuntime } from './bridge';

hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('js', javascript);
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('ts', typescript);
hljs.registerLanguage('python', python);
hljs.registerLanguage('py', python);
hljs.registerLanguage('rust', rust);
hljs.registerLanguage('rs', rust);
hljs.registerLanguage('bash', bash);
hljs.registerLanguage('sh', bash);
hljs.registerLanguage('shell', bash);
hljs.registerLanguage('json', json);
hljs.registerLanguage('html', xml);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('css', css);
hljs.registerLanguage('sql', sql);
hljs.registerLanguage('yaml', yaml);
hljs.registerLanguage('yml', yaml);
hljs.registerLanguage('markdown', markdownLang);
hljs.registerLanguage('md', markdownLang);
hljs.registerLanguage('cpp', cpp);
hljs.registerLanguage('c', cpp);
hljs.registerLanguage('java', java);
hljs.registerLanguage('go', go);
hljs.registerLanguage('powershell', powershell);
hljs.registerLanguage('ps1', powershell);
hljs.registerLanguage('diff', diff);

const MAX_PREVIEW_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MB for live preview

function taskListPlugin(md: MarkdownIt): void {
  md.core.ruler.after('inline', 'markedit_task_lists', (state) => {
    const tokens = state.tokens;
    for (let i = 2; i < tokens.length; i++) {
      if (
        tokens[i].type === 'inline' &&
        tokens[i - 1].type === 'paragraph_open' &&
        tokens[i - 2].type === 'list_item_open'
      ) {
        const inlineToken = tokens[i];
        const match = inlineToken.content.match(/^\[( |x|X)\]\s+/);
        if (match && inlineToken.children && inlineToken.children.length > 0) {
          const checked = match[1].toLowerCase() === 'x';
          const firstChild = inlineToken.children[0];
          if (firstChild.type === 'text') {
            firstChild.content = firstChild.content.replace(/^\[( |x|X)\]\s+/, '');
          }
          inlineToken.content = inlineToken.content.replace(/^\[( |x|X)\]\s+/, '');

          const checkbox = new state.Token('html_inline', '', 0);
          checkbox.content = `<input type="checkbox" disabled${checked ? ' checked' : ''} />`;
          inlineToken.children.unshift(checkbox);

          const liOpen = tokens[i - 2];
          liOpen.attrJoin('class', 'task-list-item');
        }
      }
    }
  });
}

function mathPlugin(md: MarkdownIt): void {
  // Inline math: $...$ (single line, non-empty, not starting/ending with space)
  md.inline.ruler.after('escape', 'markedit_math_inline', (state, silent) => {
    const start = state.pos;
    if (state.src.charCodeAt(start) !== 0x24 /* $ */) return false;
    if (state.src.charCodeAt(start + 1) === 0x24) return false;

    const nextChar = state.src.charCodeAt(start + 1);
    if (!nextChar || nextChar === 0x20 || nextChar === 0x0a) return false;

    let end = start + 1;
    while (end < state.posMax) {
      const ch = state.src.charCodeAt(end);
      if (ch === 0x0a) return false;
      if (ch === 0x5c /* \ */) {
        end += 2;
        continue;
      }
      if (ch === 0x24) break;
      end++;
    }
    if (end >= state.posMax || end === start + 1) return false;
    if (state.src.charCodeAt(end - 1) === 0x20) return false;

    if (!silent) {
      const token = state.push('math_inline', 'span', 0);
      token.content = state.src.slice(start + 1, end);
    }
    state.pos = end + 1;
    return true;
  });

  // Block math: $$...$$
  md.block.ruler.after('fence', 'markedit_math_block', (state, startLine, endLine, silent) => {
    const startPos = state.bMarks[startLine] + state.tShift[startLine];
    const maxPos = state.eMarks[startLine];
    if (startPos + 2 > maxPos) return false;
    if (state.src.slice(startPos, startPos + 2) !== '$$') return false;

    const firstLineRest = state.src.slice(startPos + 2, maxPos).trim();
    if (firstLineRest.endsWith('$$') && firstLineRest.length >= 2) {
      if (silent) return true;
      const token = state.push('math_block', 'div', 0);
      token.content = firstLineRest.slice(0, -2).trim();
      token.map = [startLine, startLine + 1];
      state.line = startLine + 1;
      return true;
    }

    let nextLine = startLine + 1;
    let foundClose = false;
    while (nextLine < endLine) {
      const lineStart = state.bMarks[nextLine] + state.tShift[nextLine];
      const lineEnd = state.eMarks[nextLine];
      if (state.src.slice(lineStart, lineEnd).trim() === '$$') {
        foundClose = true;
        break;
      }
      nextLine++;
    }
    if (!foundClose) return false;
    if (silent) return true;

    const lines: string[] = [];
    if (firstLineRest) lines.push(firstLineRest);
    for (let i = startLine + 1; i < nextLine; i++) {
      lines.push(state.src.slice(state.bMarks[i], state.eMarks[i]));
    }

    const token = state.push('math_block', 'div', 0);
    token.content = lines.join('\n');
    token.map = [startLine, nextLine + 1];
    state.line = nextLine + 1;
    return true;
  });

  md.renderer.rules.math_inline = (tokens, idx) =>
    `<span class="math-inline" data-tex="${md.utils.escapeHtml(tokens[idx].content)}"></span>`;
  md.renderer.rules.math_block = (tokens, idx) =>
    `<div class="math-block" data-tex="${md.utils.escapeHtml(tokens[idx].content)}"></div>\n`;
}

function headingLinePlugin(md: MarkdownIt): void {
  const defaultOpen =
    md.renderer.rules.heading_open ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules.heading_open = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    if (token.map && token.map.length > 0) {
      token.attrSet('data-source-line', String(token.map[0] + 1));
    }
    return defaultOpen(tokens, idx, options, env, self);
  };
}

function mermaidFencePlugin(md: MarkdownIt): void {
  const defaultFence =
    md.renderer.rules.fence ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const info = token.info ? token.info.trim().split(/\s+/)[0].toLowerCase() : '';
    if (info === 'mermaid') {
      return `<div class="mermaid-diagram">${md.utils.escapeHtml(token.content)}</div>\n`;
    }
    return defaultFence(tokens, idx, options, env, self);
  };
}

const md = new MarkdownIt({
  html: true,
  linkify: true,
  typographer: false,
  breaks: false,
  highlight(str: string, lang: string): string {
    if (lang && hljs.getLanguage(lang)) {
      try {
        return `<pre class="hljs"><code>${
          hljs.highlight(str, { language: lang, ignoreIllegals: true }).value
        }</code></pre>`;
      } catch {
        // Fallback below
      }
    }
    return `<pre class="hljs"><code>${md.utils.escapeHtml(str)}</code></pre>`;
  },
});

md.use(taskListPlugin);
md.use(mathPlugin);
md.use(headingLinePlugin);
md.use(mermaidFencePlugin);

export function renderSanitizedHtml(markdownText: string): string {
  const rawHtml = md.render(markdownText);
  return DOMPurify.sanitize(rawHtml, {
    USE_PROFILES: { html: true },
    ADD_TAGS: ['input'],
    ADD_ATTR: ['type', 'checked', 'disabled', 'class', 'data-tex', 'data-mermaid', 'data-source-line'],
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'style', 'form'],
  });
}

let mermaidCounter = 0;

function hydrateMathElements(root: HTMLElement, outputMode: 'htmlAndMathml' | 'mathml' = 'htmlAndMathml'): void {
  root.querySelectorAll<HTMLElement>('.math-inline[data-tex]').forEach((el) => {
    const tex = el.getAttribute('data-tex') || '';
    try {
      katex.render(tex, el, { displayMode: false, throwOnError: false, output: outputMode });
    } catch {
      el.textContent = tex;
    }
  });

  root.querySelectorAll<HTMLElement>('.math-block[data-tex]').forEach((el) => {
    const tex = el.getAttribute('data-tex') || '';
    try {
      katex.render(tex, el, { displayMode: true, throwOnError: false, output: outputMode });
    } catch {
      el.textContent = tex;
    }
  });
}

async function hydrateMermaidElements(
  root: HTMLElement,
  tokenCheck: () => boolean,
  forcedTheme?: 'default' | 'dark'
): Promise<void> {
  const nodes = Array.from(root.querySelectorAll<HTMLElement>('.mermaid-diagram'));
  if (nodes.length === 0) return;

  const isLight = document.documentElement.getAttribute('data-theme') === 'light';
  mermaid.initialize({
    startOnLoad: false,
    theme: forcedTheme ?? (isLight ? 'default' : 'dark'),
    securityLevel: 'strict',
  });

  for (const el of nodes) {
    if (!tokenCheck()) return;
    const code = (el.textContent || '').trim();
    if (!code) continue;
    const id = `markedit-mermaid-${++mermaidCounter}`;
    try {
      const { svg } = await mermaid.render(id, code);
      if (!tokenCheck()) return;
      el.innerHTML = svg;
      const svgEl = el.querySelector('svg');
      if (svgEl && !svgEl.getAttribute('height') && svgEl.viewBox?.baseVal?.height) {
        svgEl.style.minHeight = `${Math.min(480, svgEl.viewBox.baseVal.height)}px`;
      }
    } catch (err) {
      el.classList.add('mermaid-error');
      el.textContent = `Mermaid syntax error: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
}

export async function renderRichHtmlForExport(markdownText: string): Promise<string> {
  const container = document.createElement('div');
  container.innerHTML = renderSanitizedHtml(markdownText);
  hydrateMathElements(container, 'mathml');
  await hydrateMermaidElements(container, () => true, 'default');
  return container.innerHTML;
}

export class MarkdownPreview {
  private pane: HTMLElement;
  private contentEl: HTMLElement;
  private debounceTimer: number | null = null;
  private renderToken = 0;
  private suppressScroll = false;
  private onScrollCallback: (scrollTop: number, scrollRatio: number) => void;

  constructor(
    pane: HTMLElement,
    contentEl: HTMLElement,
    onScroll: (scrollTop: number, scrollRatio: number) => void
  ) {
    this.pane = pane;
    this.contentEl = contentEl;
    this.onScrollCallback = onScroll;

    this.contentEl.addEventListener('click', (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const anchor = target?.closest('a') as HTMLAnchorElement | null;
      if (!anchor) return;

      const href = anchor.getAttribute('href');
      if (!href) return;

      e.preventDefault();

      if (href.startsWith('#')) {
        const id = decodeURIComponent(href.slice(1));
        const dest = this.contentEl.querySelector(`[id="${CSS.escape(id)}"]`);
        dest?.scrollIntoView({ behavior: 'smooth' });
        return;
      }

      if (/^(https?:|mailto:)/i.test(href)) {
        if (isDesktopRuntime()) {
          void bridge.openExternalUrl(href);
        } else {
          window.open(href, '_blank', 'noopener,noreferrer');
        }
      }
    });

    this.pane.addEventListener(
      'scroll',
      () => {
        if (this.suppressScroll) return;
        const maxScroll = Math.max(1, this.pane.scrollHeight - this.pane.clientHeight);
        const ratio = Math.min(1, Math.max(0, this.pane.scrollTop / maxScroll));
        this.onScrollCallback(this.pane.scrollTop, ratio);
      },
      { passive: true }
    );
  }

  scheduleRender(markdownText: string, filePath: string | null, delayMs = 100): void {
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null;
      void this.renderNow(markdownText, filePath);
    }, delayMs);
  }

  async renderNow(markdownText: string, filePath: string | null): Promise<void> {
    const token = ++this.renderToken;
    if (markdownText.trim().length === 0) {
      this.contentEl.innerHTML = `
        <div class="preview-empty-hint">
          <div class="preview-empty-title">Empty Document</div>
          <p>Start typing Markdown, <code>$math$</code> equations, or <code>\`\`\`mermaid</code> diagrams.</p>
          <p class="preview-empty-shortcuts">Ctrl+O Open &middot; Ctrl+S Save &middot; Ctrl+Shift+O Outline &middot; Ctrl+P PDF</p>
        </div>
      `;
      return;
    }
    const cleanHtml = renderSanitizedHtml(markdownText);
    this.contentEl.innerHTML = cleanHtml;

    hydrateMathElements(this.contentEl);
    await hydrateMermaidElements(this.contentEl, () => token === this.renderToken);
    if (token !== this.renderToken) return;

    if (filePath && isDesktopRuntime()) {
      const imgs = Array.from(this.contentEl.querySelectorAll('img'));
      for (const img of imgs) {
        const rawSrc = img.getAttribute('src');
        if (!rawSrc || /^(https?:|data:|blob:)/i.test(rawSrc)) {
          continue;
        }
        try {
          const res = await bridge.readImageBase64(
            filePath,
            decodeURIComponent(rawSrc),
            MAX_PREVIEW_IMAGE_BYTES
          );
          if (token !== this.renderToken) return;
          if (res.dataUrl) {
            img.src = res.dataUrl;
          }
        } catch {
          // Keep original src if unreadable
        }
      }
    }
  }

  getScrollTop(): number {
    return this.pane.scrollTop;
  }

  setScrollTop(scrollTop: number): void {
    this.suppressScroll = true;
    this.pane.scrollTop = scrollTop;
    requestAnimationFrame(() => {
      this.suppressScroll = false;
    });
  }

  setScrollRatio(ratio: number): void {
    this.suppressScroll = true;
    const maxScroll = Math.max(0, this.pane.scrollHeight - this.pane.clientHeight);
    this.pane.scrollTop = ratio * maxScroll;
    requestAnimationFrame(() => {
      this.suppressScroll = false;
    });
  }

  scrollToSourceLine(lineNumber: number): void {
    const heading = this.contentEl.querySelector<HTMLElement>(
      `[data-source-line="${lineNumber}"]`
    );
    if (heading) {
      heading.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }
}
