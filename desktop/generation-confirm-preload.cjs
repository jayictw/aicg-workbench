'use strict';

// Preload for the main-process generation confirmation modal (V1.2.2 2.4).
// Enforces a trusted human pointer click on the unlocked Approve button; Enter key never approves.

const { contextBridge, ipcRenderer } = require('electron');

let nonce = null;
let approveGesture = null;

document.addEventListener(
  'click',
  e => {
    const btn = e.target?.closest?.('button[data-confirm-approve="true"]');
    approveGesture = e.isTrusted && btn && !btn.disabled ? performance.now() : null;
  },
  true
);

contextBridge.exposeInMainWorld(
  'generationConfirm',
  Object.freeze({
    ready: async () => {
      const r = await ipcRenderer.invoke('generation-confirm:ready');
      if (r?.ok && r.value?.nonce) nonce = r.value.nonce;
      return r;
    },
    approve: () => {
      const at = approveGesture;
      approveGesture = null;
      if (!nonce || at === null || performance.now() - at > 2000) {
        return Promise.resolve({
          ok: false,
          error: { code: 'CONFIRM_CLICK_REQUIRED', message: 'Please click the confirm button directly.' }
        });
      }
      return ipcRenderer.invoke('generation-confirm:decide', { nonce, approved: true });
    },
    cancel: () => {
      if (!nonce) return Promise.resolve({ ok: true, value: { response: 0 } });
      return ipcRenderer.invoke('generation-confirm:decide', { nonce, approved: false });
    }
  })
);
