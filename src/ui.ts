export interface ModalButton {
  id: string;
  label: string;
  variant?: 'primary' | 'danger' | 'default';
}

let toastTimer: number | null = null;

export function showToast(message: string, durationMs = 2800): void {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = message;
  el.classList.remove('hidden');
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
  }
  toastTimer = window.setTimeout(() => {
    el.classList.add('hidden');
    toastTimer = null;
  }, durationMs);
}

export function showModal(
  title: string,
  message: string,
  buttons: ModalButton[]
): Promise<string> {
  return new Promise((resolve) => {
    const backdrop = document.getElementById('modal-backdrop')!;
    const titleEl = document.getElementById('modal-title')!;
    const msgEl = document.getElementById('modal-message')!;
    const actionsEl = document.getElementById('modal-actions')!;

    titleEl.textContent = title;
    msgEl.textContent = message;
    actionsEl.innerHTML = '';

    const cleanup = (result: string) => {
      backdrop.classList.add('hidden');
      window.removeEventListener('keydown', onKeyDown, true);
      resolve(result);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cleanup('cancel');
      }
    };

    buttons.forEach((btn, idx) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.textContent = btn.label;
      el.className = 'modal-btn';
      if (btn.variant === 'primary') el.classList.add('modal-btn-primary');
      if (btn.variant === 'danger') el.classList.add('modal-btn-danger');
      el.addEventListener('click', () => cleanup(btn.id));
      actionsEl.appendChild(el);
      if (idx === 0) {
        queueMicrotask(() => el.focus());
      }
    });

    window.addEventListener('keydown', onKeyDown, true);
    backdrop.classList.remove('hidden');
  });
}

export function basename(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

export function normalizePathKey(filePath: string): string {
  return filePath.replace(/\\/g, '/').toLowerCase();
}
