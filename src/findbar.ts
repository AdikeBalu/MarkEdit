import type { MarkdownEditor } from './editor';

export class FindReplaceBar {
  private bar: HTMLElement;
  private replaceRow: HTMLElement;
  private findInput: HTMLInputElement;
  private replaceInput: HTMLInputElement;
  private caseBtn: HTMLButtonElement;
  private wordBtn: HTMLButtonElement;
  private regexBtn: HTMLButtonElement;
  private countEl: HTMLElement;

  private caseSensitive = false;
  private wholeWord = false;
  private regexp = false;
  private editor: MarkdownEditor;

  constructor(editor: MarkdownEditor) {
    this.editor = editor;
    this.bar = document.getElementById('find-bar')!;
    this.replaceRow = document.getElementById('replace-row')!;
    this.findInput = document.getElementById('find-input') as HTMLInputElement;
    this.replaceInput = document.getElementById('replace-input') as HTMLInputElement;
    this.caseBtn = document.getElementById('find-case') as HTMLButtonElement;
    this.wordBtn = document.getElementById('find-word') as HTMLButtonElement;
    this.regexBtn = document.getElementById('find-regex') as HTMLButtonElement;
    this.countEl = document.getElementById('find-count')!;

    this.bindEvents();
  }

  private bindEvents(): void {
    const refresh = () => this.applyQuery();

    this.findInput.addEventListener('input', refresh);
    this.replaceInput.addEventListener('input', refresh);

    this.findInput.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (e.shiftKey) {
          this.findPrev();
        } else {
          this.findNext();
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.close();
      }
    });

    this.replaceInput.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.replaceOne();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.close();
      }
    });

    this.caseBtn.addEventListener('click', () => {
      this.caseSensitive = !this.caseSensitive;
      this.caseBtn.classList.toggle('active', this.caseSensitive);
      this.caseBtn.setAttribute('aria-pressed', String(this.caseSensitive));
      this.applyQuery();
    });

    this.wordBtn.addEventListener('click', () => {
      this.wholeWord = !this.wholeWord;
      this.wordBtn.classList.toggle('active', this.wholeWord);
      this.wordBtn.setAttribute('aria-pressed', String(this.wholeWord));
      this.applyQuery();
    });

    this.regexBtn.addEventListener('click', () => {
      this.regexp = !this.regexp;
      this.regexBtn.classList.toggle('active', this.regexp);
      this.regexBtn.setAttribute('aria-pressed', String(this.regexp));
      this.applyQuery();
    });

    document.getElementById('find-next')?.addEventListener('click', () => this.findNext());
    document.getElementById('find-prev')?.addEventListener('click', () => this.findPrev());
    document.getElementById('find-close')?.addEventListener('click', () => this.close());

    document.getElementById('find-toggle-replace')?.addEventListener('click', () => {
      this.replaceRow.classList.toggle('hidden');
      if (!this.replaceRow.classList.contains('hidden')) {
        this.replaceInput.focus();
      }
    });

    document.getElementById('btn-replace-one')?.addEventListener('click', () => this.replaceOne());
    document.getElementById('btn-replace-all')?.addEventListener('click', () => this.replaceAll());
  }

  open(withReplace = false): void {
    this.bar.classList.remove('hidden');
    this.replaceRow.classList.toggle('hidden', !withReplace);

    const selected = this.editor.getSelectedText();
    if (selected) {
      this.findInput.value = selected;
    }

    this.findInput.focus();
    this.findInput.select();
    this.applyQuery();
  }

  close(): void {
    if (this.bar.classList.contains('hidden')) return;
    this.bar.classList.add('hidden');
    this.editor.clearSearch();
    this.editor.focus();
  }

  isOpen(): boolean {
    return !this.bar.classList.contains('hidden');
  }

  applyQuery(): void {
    const query = this.findInput.value;
    const stats = this.editor.setSearch({
      search: query,
      replace: this.replaceInput.value,
      caseSensitive: this.caseSensitive,
      wholeWord: this.wholeWord,
      regexp: this.regexp,
    });

    if (!query) {
      this.countEl.textContent = '0 of 0';
    } else if (!stats.valid) {
      this.countEl.textContent = 'Invalid regex';
    } else if (stats.total === 0) {
      this.countEl.textContent = 'No results';
    } else {
      this.countEl.textContent = `${stats.current} of ${stats.total}`;
    }
  }

  private findNext(): void {
    this.applyQuery();
    this.editor.findNextMatch();
    this.applyQuery();
  }

  private findPrev(): void {
    this.applyQuery();
    this.editor.findPrevMatch();
    this.applyQuery();
  }

  private replaceOne(): void {
    this.applyQuery();
    this.editor.replaceCurrentMatch();
    this.applyQuery();
  }

  private replaceAll(): void {
    this.applyQuery();
    this.editor.replaceAllMatches();
    this.applyQuery();
  }
}
