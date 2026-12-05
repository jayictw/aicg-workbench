'use strict';

(async () => {
  const api = window.nativeMessage;
  if (!api) return;

  const res = await api.ready();
  if (!res || !res.ok || !res.value) return;

  const { nonce, theme, payload } = res.value;
  document.documentElement.setAttribute('data-theme', theme === 'light' ? 'light' : 'dark');
  document.documentElement.setAttribute('data-cancel-index', String(payload.cancelId ?? 0));

  const titleEl = document.getElementById('nm-title');
  const iconEl = document.getElementById('nm-icon');
  const headingEl = document.getElementById('nm-heading');
  const detailEl = document.getElementById('nm-detail');
  const footEl = document.getElementById('nm-foot');

  document.title = payload.title || 'AICG Workbench';
  if (titleEl) titleEl.textContent = payload.title || 'AICG Workbench';
  if (headingEl) headingEl.textContent = payload.message || '';

  if (detailEl) {
    if (payload.detail) {
      detailEl.textContent = payload.detail;
      detailEl.hidden = false;
    } else {
      detailEl.hidden = true;
    }
  }

  if (iconEl) {
    const kind = payload.type || 'info';
    iconEl.className = 'nm-icon is-' + kind;
    iconEl.textContent = kind === 'warning' ? '!' : kind === 'error' ? '×' : kind === 'question' ? '?' : 'i';
  }

  let busy = false;
  const allButtons = [];

  async function choose(index) {
    if (busy) return;
    busy = true;
    for (const b of allButtons) b.disabled = true;
    const reply = await api.decide({ nonce, index });
    if (!reply || !reply.ok) {
      busy = false;
      for (const b of allButtons) b.disabled = false;
    }
  }

  if (footEl && Array.isArray(payload.buttons)) {
    // Visual order: put secondary/cancel on the left, danger-subtle in middle, primary/danger on the right,
    // while keeping each button's exact original data-msg-index for Electron showMessageBox response parity.
    const weight = b => {
      if (b.variant === 'primary' || b.variant === 'danger') return 3;
      if (b.variant === 'danger-subtle') return 2;
      return 1;
    };
    const ordered = [...payload.buttons].sort((a, b) => weight(a) - weight(b) || a.index - b.index);
    let defaultBtn = null;

    for (const item of ordered) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'nm-btn is-' + (item.variant || 'secondary');
      btn.setAttribute('data-msg-index', String(item.index));
      btn.textContent = item.label;
      btn.addEventListener('click', () => {
        void choose(item.index);
      });
      allButtons.push(btn);
      footEl.appendChild(btn);
      if (item.index === payload.defaultId) defaultBtn = btn;
    }

    (defaultBtn || allButtons[0])?.focus();
  }

  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      e.preventDefault();
      void choose(payload.cancelId ?? 0);
    }
  });
})();
