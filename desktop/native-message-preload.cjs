'use strict';

// Preload for the isolated native message dialog.
// Only exposes ready() and decide({ nonce, index }), requiring a fresh trusted
// click or Enter/Space keydown on the corresponding button (or Escape for cancel).

const { contextBridge, ipcRenderer } = require('electron');

let lastTrusted = null;
const FRESH_MS = 2000;

window.addEventListener('click', e => {
  if (!e.isTrusted) return;
  const btn = e.target?.closest?.('button[data-msg-index]');
  if (!btn || btn.disabled) return;
  const idx = Number(btn.getAttribute('data-msg-index'));
  if (Number.isInteger(idx) && idx >= 0) {
    lastTrusted = { index: idx, at: Date.now() };
  }
}, true);

window.addEventListener('keydown', e => {
  if (!e.isTrusted) return;
  if (e.key === 'Escape') {
    const cancelIdx = Number(document.documentElement.getAttribute('data-cancel-index'));
    if (Number.isInteger(cancelIdx) && cancelIdx >= 0) {
      lastTrusted = { index: cancelIdx, at: Date.now() };
    }
    return;
  }
  if (e.key === 'Enter' || e.key === ' ') {
    const btn = document.activeElement?.closest?.('button[data-msg-index]');
    if (!btn || btn.disabled) return;
    const idx = Number(btn.getAttribute('data-msg-index'));
    if (Number.isInteger(idx) && idx >= 0) {
      lastTrusted = { index: idx, at: Date.now() };
    }
  }
}, true);

contextBridge.exposeInMainWorld('nativeMessage', Object.freeze({
  ready: () => ipcRenderer.invoke('native-message:ready'),
  decide: ({ nonce, index }) => {
    const g = lastTrusted;
    lastTrusted = null;
    if (!g || g.index !== index || Date.now() - g.at > FRESH_MS) {
      return Promise.resolve({
        ok: false,
        error: { code: 'MESSAGE_GESTURE_REQUIRED', message: 'Direct click or key confirmation required' }
      });
    }
    return ipcRenderer.invoke('native-message:decide', { nonce, index });
  }
}));
