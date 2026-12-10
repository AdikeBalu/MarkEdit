import { bridge, isDesktopRuntime } from './bridge';
import { renderRichHtmlForExport, renderSanitizedHtml } from './preview';
import type { TabData } from './types';
import { showToast } from './ui';

const MAX_EMBED_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB

const STANDALONE_LIGHT_CSS = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 40px 24px 72px;
  background: #ffffff;
  color: #1f1f1f;
  font-family: 'Segoe UI Variable', 'Segoe UI', system-ui, -apple-system, sans-serif;
  font-size: 15px;
  line-height: 1.7;
}
.markdown-body { max-width: 820px; margin: 0 auto; word-wrap: break-word; }
.markdown-body > *:first-child { margin-top: 0; }
.markdown-body h1, .markdown-body h2, .markdown-body h3, .markdown-body h4 {
  margin: 1.4em 0 0.6em;
  font-weight: 600;
  line-height: 1.28;
}
.markdown-body h1 { font-size: 1.9em; padding-bottom: 0.3em; border-bottom: 1px solid #e0e0e0; }
.markdown-body h2 { font-size: 1.45em; padding-bottom: 0.25em; border-bottom: 1px solid #e0e0e0; }
.markdown-body h3 { font-size: 1.2em; }
.markdown-body p { margin: 0 0 1em; }
.markdown-body a { color: #2563eb; text-decoration: none; }
.markdown-body a:hover { text-decoration: underline; }
.markdown-body ul, .markdown-body ol { margin: 0 0 1em; padding-left: 1.75em; }
.markdown-body li { margin: 0.25em 0; }
.markdown-body li.task-list-item { list-style: none; margin-left: -1.35em; }
.markdown-body li.task-list-item input[type="checkbox"] { margin-right: 0.5em; vertical-align: middle; }
.markdown-body blockquote {
  margin: 0 0 1em;
  padding: 0.4em 1em;
  border-left: 3px solid #c8c8c8;
  color: #4a4a4a;
  background: #f7f7f7;
  border-radius: 0 4px 4px 0;
}
.markdown-body code {
  font-family: 'Consolas', 'Cascadia Mono', 'JetBrains Mono', monospace;
  font-size: 0.88em;
  padding: 0.16em 0.4em;
  background: #f0f0f0;
  border-radius: 4px;
}
.markdown-body pre {
  margin: 0 0 1.15em;
  padding: 14px 16px;
  overflow-x: auto;
  background: #f0f0f0;
  border: 1px solid #e0e0e0;
  border-radius: 6px;
  line-height: 1.55;
}
.markdown-body pre code { padding: 0; background: transparent; font-size: 13px; }
.markdown-body table { width: 100%; border-collapse: collapse; margin: 0 0 1.15em; font-size: 0.94em; }
.markdown-body th, .markdown-body td { padding: 7px 12px; border: 1px solid #e0e0e0; text-align: left; }
.markdown-body th { font-weight: 600; background: #f3f3f3; }
.markdown-body hr { border: 0; border-top: 1px solid #e0e0e0; margin: 1.5em 0; }
.markdown-body img { max-width: 100%; height: auto; border-radius: 5px; }
.markdown-body .math-block { margin: 1em 0; overflow-x: auto; text-align: center; }
.markdown-body .mermaid-diagram {
  margin: 1.15em 0;
  padding: 12px;
  background: #fafafa;
  border: 1px solid #e0e0e0;
  border-radius: 6px;
  overflow-x: auto;
  text-align: center;
}
.markdown-body .mermaid-diagram svg { max-width: 100%; height: auto; }
.hljs-keyword, .hljs-selector-tag, .hljs-literal, .hljs-tag { color: #cf222e; }
.hljs-string, .hljs-attribute { color: #0a3069; }
.hljs-number, .hljs-built_in, .hljs-symbol { color: #0550ae; }
.hljs-function .hljs-title, .hljs-title.function_, .hljs-title.class_, .hljs-section { color: #8250df; }
.hljs-type, .hljs-attr { color: #116329; }
.hljs-comment, .hljs-quote { color: #6e7781; font-style: italic; }
`.trim();

function escapeTitle(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function defaultHtmlFilename(tab: TabData): string {
  const stem = tab.title.replace(/\.(md|markdown|mdown|mkd)$/i, '');
  return `${stem || 'document'}.html`;
}

export async function copyHtmlToClipboard(markdownText: string): Promise<void> {
  const sanitized = renderSanitizedHtml(markdownText);

  if (isDesktopRuntime()) {
    await bridge.copyText(sanitized);
  } else {
    await navigator.clipboard.writeText(sanitized);
  }

  const btn = document.getElementById('btn-copy-html');
  const label = document.getElementById('copy-html-label');
  if (btn && label) {
    btn.classList.add('copied');
    label.textContent = 'Copied';
    window.setTimeout(() => {
      btn.classList.remove('copied');
      label.textContent = 'Copy HTML';
    }, 1600);
  }
}

export async function downloadStandaloneHtml(
  tab: TabData,
  markdownText: string
): Promise<void> {
  const richHtml = await renderRichHtmlForExport(markdownText);
  const container = document.createElement('div');
  container.innerHTML = richHtml;

  const skippedLarge: string[] = [];

  if (tab.filePath && isDesktopRuntime()) {
    const imgs = Array.from(container.querySelectorAll('img'));
    for (const img of imgs) {
      const src = img.getAttribute('src');
      if (!src || /^(https?:|data:|blob:)/i.test(src)) {
        continue;
      }
      try {
        const res = await bridge.readImageBase64(
          tab.filePath,
          decodeURIComponent(src),
          MAX_EMBED_IMAGE_BYTES
        );
        if (res.dataUrl) {
          img.setAttribute('src', res.dataUrl);
        } else if (res.skippedTooLarge) {
          skippedLarge.push(src);
        }
      } catch {
        // Leave original src if unreadable
      }
    }
  }

  const title = escapeTitle(tab.title.replace(/\.(md|markdown|mdown|mkd)$/i, ''));
  const htmlDocument = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
  <style>
${STANDALONE_LIGHT_CSS}
  </style>
</head>
<body>
  <article class="markdown-body">
${container.innerHTML}
  </article>
</body>
</html>
`;

  if (isDesktopRuntime()) {
    const suggestedPath = tab.filePath
      ? tab.filePath.replace(/\.(md|markdown|mdown|mkd)$/i, '.html')
      : defaultHtmlFilename(tab);

    const targetPath = await bridge.saveFileDialog(suggestedPath, 'html');
    if (!targetPath) return;

    await bridge.writeTextFileAtomic(targetPath, htmlDocument);

    if (skippedLarge.length > 0) {
      showToast(
        `Exported HTML. Skipped embedding ${skippedLarge.length} image(s) larger than 2 MB.`,
        4200
      );
    } else {
      showToast('Exported standalone HTML.');
    }
  } else {
    const blob = new Blob([htmlDocument], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = defaultHtmlFilename(tab);
    a.click();
    URL.revokeObjectURL(url);
    showToast('Exported standalone HTML.');
  }
}
