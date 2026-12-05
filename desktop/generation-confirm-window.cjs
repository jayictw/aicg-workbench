'use strict';

// Main-process dark/dual-theme generation confirmation modal (V1.2.2 2.4).
// Replaces the harsh white OS dialog.showMessageBox() while preserving the trusted main-process
// security boundary: isolated ephemeral BrowserWindow, per-window nonce, preload isTrusted click
// proof, main-process 800 ms anti-misclick unlock, Cancel-by-default (focus/Esc/Enter/close),
// single-instance lock, and { response: 0 | 1 } return shape compatible with all provider authorize() paths.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const secretPolicy = require('./secret-policy.cjs');

const DEFAULT_UNLOCK_MS = 800;
const fail = code => { throw Object.assign(Error(code), { code }); };

class GenerationConfirmWindow {
  constructor({
    BrowserWindow,
    ipcMain,
    parent,
    getTheme = () => 'dark',
    locale = () => ({ language: 'zh-CN', messages: {} }),
    isClosing = () => false,
    unlockMs = DEFAULT_UNLOCK_MS,
    qa = false,
    qaRoot = null,
    now = () => Date.now()
  }) {
    Object.assign(this, {
      BrowserWindow,
      ipcMain,
      parent,
      getTheme,
      locale,
      isClosing,
      unlockMs,
      qa,
      qaRoot,
      now
    });
    this.current = null;

    const handle = (name, fn) =>
      ipcMain.handle(name, async (e, r) => {
        try {
          const c = this.current;
          if (
            !c ||
            c.settled ||
            e.sender !== c.win.webContents ||
            e.senderFrame !== c.win.webContents.mainFrame ||
            e.senderFrame.url !== c.url
          ) {
            fail('CONFIRM_WINDOW_REQUIRED');
          }
          const value = await fn(c, r);
          return { ok: true, value: secretPolicy.sanitize(value) };
        } catch (err) {
          return {
            ok: false,
            error: {
              code: /^CONFIRM_[A-Z_]+$/.test(err.code ?? '') ? err.code : 'CONFIRM_FAILED',
              message: err.message ?? 'Confirmation failed'
            }
          };
        }
      });

    handle('generation-confirm:ready', c => {
      if (!c.shownAt) c.shownAt = this.now();
      return {
        nonce: c.nonce,
        theme: c.theme,
        ui: this.locale(),
        unlockMs: this.unlockMs,
        payload: c.payload
      };
    });

    handle('generation-confirm:decide', (c, r) => {
      if (
        !r ||
        typeof r !== 'object' ||
        Array.isArray(r) ||
        Object.keys(r).sort().join(',') !== 'approved,nonce' ||
        r.nonce !== c.nonce ||
        typeof r.approved !== 'boolean'
      ) {
        fail('CONFIRM_REQUEST_INVALID');
      }
      if (r.approved) {
        if (this.isClosing()) {
          c.settle({ response: 0 });
          if (!c.win.isDestroyed()) c.win.close();
          fail('CONFIRM_CLOSING');
        }
        const elapsed = this.now() - (c.shownAt || c.openedAt);
        if (elapsed < this.unlockMs) {
          fail('CONFIRM_UNLOCK_WAIT');
        }
        c.settle({ response: 1 });
        if (!c.win.isDestroyed()) c.win.close();
        return { response: 1 };
      }
      c.settle({ response: 0 });
      if (!c.win.isDestroyed()) c.win.close();
      return { response: 0 };
    });
  }

  async confirm(payload = {}) {
    if (this.isClosing()) return { response: 0 };
    if (this.qa) {
      let response = 0;
      if (this.qaRoot) {
        try {
          const v = JSON.parse(fs.readFileSync(path.join(this.qaRoot, 'qa-confirm-choice.json'), 'utf8'));
          if (v?.response === 1) response = 1;
        } catch {}
      }
      return { response };
    }
    if (this.current && !this.current.win.isDestroyed()) {
      try { this.current.win.focus(); } catch {}
      return { response: 0, busy: true };
    }

    const theme = this.getTheme?.() === 'light' ? 'light' : 'dark';
    const isLight = theme === 'light';
    const uiDir = path.join(__dirname, 'generation-confirm');
    const htmlFile = path.join(uiDir, 'index.html');
    const url = pathToFileURL(htmlFile).href;
    const prefix = pathToFileURL(uiDir + path.sep).href;

    const parent = this.parent && (typeof this.parent.isDestroyed !== 'function' || !this.parent.isDestroyed()) && (typeof this.parent.isVisible !== 'function' || this.parent.isVisible())
      ? this.parent
      : undefined;
    const win = new this.BrowserWindow({
      parent,
      modal: Boolean(parent),
      width: 520,
      height: 560,
      minWidth: 420,
      minHeight: 440,
      resizable: false,
      minimizable: false,
      maximizable: false,
      show: false,
      title: String(payload.title || '单次生成确认'),
      backgroundColor: isLight ? '#ffffff' : '#15171c',
      ...(process.platform === 'win32'
        ? {
            titleBarStyle: 'hidden',
            titleBarOverlay: {
              color: isLight ? '#f4f4f5' : '#18181b',
              symbolColor: isLight ? '#18181b' : '#e4e4e7',
              height: 38
            }
          }
        : {}),
      webPreferences: {
        partition: 'generation-confirm-' + crypto.randomUUID(),
        preload: path.join(__dirname, 'generation-confirm-preload.cjs'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        devTools: false,
        spellcheck: false
      }
    });

    win.setMenu?.(null);
    win.webContents.session?.setPermissionRequestHandler?.((_wc, _p, cb) => cb(false));
    win.webContents.session?.webRequest?.onBeforeRequest?.((d, cb) =>
      cb({ cancel: !d.url.startsWith(prefix) })
    );
    win.webContents.setWindowOpenHandler?.(() => ({ action: 'deny' }));
    win.webContents.on?.('will-navigate', (e, u) => {
      if (u !== url) e.preventDefault();
    });
    win.webContents.on?.('will-attach-webview', e => e.preventDefault());
    win.webContents.on?.('context-menu', e => e.preventDefault());

    return new Promise(resolve => {
      const c = {
        win,
        url,
        theme,
        nonce: crypto.randomUUID(),
        payload: secretPolicy.sanitize(payload),
        openedAt: this.now(),
        shownAt: 0,
        settled: false,
        settle: result => {
          if (c.settled) return;
          c.settled = true;
          if (this.current === c) this.current = null;
          resolve(result);
        }
      };
      this.current = c;

      win.on('closed', () => {
        c.settle({ response: 0 });
      });

      Promise.resolve(win.loadFile(htmlFile))
        .then(() => {
          if (!c.settled && !win.isDestroyed()) {
            if (!c.shownAt) c.shownAt = this.now();
            win.show();
          }
        })
        .catch(() => {
          c.settle({ response: 0 });
          if (!win.isDestroyed()) win.close();
        });
    });
  }

  close() {
    if (this.current && !this.current.win.isDestroyed()) {
      this.current.win.close();
    }
  }
}

module.exports = { GenerationConfirmWindow, DEFAULT_UNLOCK_MS };
