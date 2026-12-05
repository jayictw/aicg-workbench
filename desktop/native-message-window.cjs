'use strict';

// Main-process dark/dual-theme native message dialog (V1.2.2).
// Replaces harsh white Windows TaskDialog (dialog.showMessageBox) for exit warnings,
// discard confirmations, error notices, and MCP connection authorization while keeping
// main-process isolation: ephemeral sandboxed modal BrowserWindow, per-window nonce,
// sender/frame/URL gate, preload isTrusted interaction check, Cancel-by-default, and
// exact { response: number } compatibility with Electron dialog.showMessageBox().

const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const secretPolicy = require('./secret-policy.cjs');

const fail = code => { throw Object.assign(Error(code), { code }); };

function clampIndex(n, len, fallback = 0) {
  return Number.isInteger(n) && n >= 0 && n < len ? n : fallback;
}

function inferButtonVariants(type, buttons, cancelId, explicit) {
  if (Array.isArray(explicit) && explicit.length === buttons.length) {
    return explicit.map(v => (['primary', 'danger', 'danger-subtle', 'secondary'].includes(v) ? v : 'secondary'));
  }
  if (buttons.length === 1) return ['primary'];
  if (type === 'warning' && buttons.length === 3 && cancelId === 2) {
    // Unsaved exit prompt: [0: Save & Exit, 1: Exit without saving, 2: Cancel]
    return ['primary', 'danger-subtle', 'secondary'];
  }
  if (type === 'warning' && buttons.length === 2 && cancelId === 0) {
    // Discard confirmation: [0: Cancel, 1: Confirm discard & exit]
    return ['secondary', 'danger'];
  }
  if (type === 'question' && buttons.length === 2 && cancelId === 0) {
    // Authorization prompt: [0: Cancel, 1: Allow]
    return ['secondary', 'primary'];
  }
  return buttons.map((_, i) => (i === cancelId ? 'secondary' : i === 0 ? 'primary' : 'secondary'));
}

class NativeMessageWindow {
  constructor({
    BrowserWindow,
    ipcMain,
    parent,
    getTheme = () => 'dark',
    uiText = s => s
  }) {
    Object.assign(this, { BrowserWindow, ipcMain, parent, getTheme, uiText });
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
            fail('MESSAGE_WINDOW_REQUIRED');
          }
          const value = await fn(c, r);
          return { ok: true, value: secretPolicy.sanitize(value) };
        } catch (err) {
          return {
            ok: false,
            error: {
              code: /^MESSAGE_[A-Z_]+$/.test(err.code ?? '') ? err.code : 'MESSAGE_FAILED',
              message: err.message ?? 'Dialog failed'
            }
          };
        }
      });

    handle('native-message:ready', c => ({
      nonce: c.nonce,
      theme: c.theme,
      payload: c.payload
    }));

    handle('native-message:decide', (c, r) => {
      if (
        !r ||
        typeof r !== 'object' ||
        Array.isArray(r) ||
        Object.keys(r).sort().join(',') !== 'index,nonce' ||
        r.nonce !== c.nonce ||
        !Number.isInteger(r.index) ||
        r.index < 0 ||
        r.index >= c.payload.buttons.length
      ) {
        fail('MESSAGE_REQUEST_INVALID');
      }
      const response = r.index;
      const winToClose = c.win;
      c.settle({ response });
      if (winToClose && !winToClose.isDestroyed()) winToClose.close();
      return { response };
    });
  }

  async show(options = {}) {
    const type = ['info', 'warning', 'error', 'question'].includes(options.type) ? options.type : 'info';
    const rawButtons = Array.isArray(options.buttons) && options.buttons.length
      ? options.buttons.map(b => String(b ?? '').slice(0, 80))
      : [this.uiText('确定')];
    const cancelId = clampIndex(options.cancelId, rawButtons.length, 0);
    const defaultId = clampIndex(options.defaultId, rawButtons.length, cancelId);

    // If another message dialog is somehow open, fail closed to cancelId rather than stacking.
    if (this.current && !this.current.settled) {
      return { response: cancelId };
    }

    const theme = this.getTheme() === 'light' ? 'light' : 'dark';
    const isLight = theme === 'light';
    const title = String(options.title || this.uiText('AICG 工作台')).slice(0, 120);
    const message = String(options.message ?? '').slice(0, 400);
    const detail = String(options.detail ?? '').slice(0, 4000);
    const variants = inferButtonVariants(type, rawButtons, cancelId, options.buttonVariants);

    const payload = secretPolicy.sanitize({
      type,
      title,
      message,
      detail,
      buttons: rawButtons.map((label, index) => ({
        index,
        label,
        variant: variants[index]
      })),
      defaultId,
      cancelId
    });

    const dir = path.join(__dirname, 'native-message');
    const htmlFile = path.join(dir, 'index.html');
    const url = pathToFileURL(htmlFile).href;
    const allowedUrls = new Set([
      url,
      pathToFileURL(path.join(dir, 'style.css')).href,
      pathToFileURL(path.join(dir, 'app.js')).href
    ]);

    const detailLines = detail ? detail.split(/\r?\n/).reduce((sum, l) => sum + Math.max(1, Math.ceil(l.length / 44)), 0) : 0;
    const width = rawButtons.length >= 3 ? 500 : 456;
    const height = Math.max(220, Math.min(440, 178 + Math.min(detailLines, 10) * 21 + (detail ? 22 : 0)));

    const nonce = crypto.randomBytes(24).toString('hex');
    const partition = 'native-message-' + crypto.randomUUID();
    const bg = isLight ? '#ffffff' : '#15171c';
    const titleBarBg = isLight ? '#f4f4f5' : '#18181b';
    const titleBarSymbol = isLight ? '#18181b' : '#fafafa';

    const parent = this.parent && typeof this.parent.isDestroyed === 'function' && !this.parent.isDestroyed() && (typeof this.parent.isVisible !== 'function' || this.parent.isVisible())
      ? this.parent
      : undefined;

    const win = new this.BrowserWindow({
      title,
      parent,
      modal: Boolean(parent),
      width,
      height,
      resizable: false,
      minimizable: false,
      maximizable: false,
      skipTaskbar: true,
      show: false,
      backgroundColor: bg,
      ...(process.platform === 'win32'
        ? { titleBarStyle: 'hidden', titleBarOverlay: { color: titleBarBg, symbolColor: titleBarSymbol, height: 36 } }
        : {}),
      webPreferences: {
        preload: path.join(__dirname, 'native-message-preload.cjs'),
        partition,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        spellcheck: false,
        devTools: false
      }
    });

    win.setMenu(null);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.session.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
    win.webContents.session.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !allowedUrls.has(d.url) }));

    return new Promise(resolve => {
      const state = {
        win,
        url,
        nonce,
        theme,
        payload,
        settled: false,
        settle: res => {
          if (state.settled) return;
          state.settled = true;
          if (this.current === state) this.current = null;
          resolve(res);
        }
      };
      this.current = state;

      win.on('closed', () => {
        state.settle({ response: cancelId });
      });
      win.webContents.on('render-process-gone', () => {
        state.settle({ response: cancelId });
        if (!win.isDestroyed()) win.close();
      });

      Promise.resolve(win.loadFile(htmlFile))
        .then(() => {
          if (!state.settled && !win.isDestroyed()) {
            win.show();
            win.focus?.();
          }
        })
        .catch(() => {
          state.settle({ response: cancelId });
          if (!win.isDestroyed()) win.close();
        });
    });
  }

  close() {
    const c = this.current;
    if (!c) return;
    c.settle({ response: c.payload?.cancelId ?? 0 });
    if (c.win && !c.win.isDestroyed()) c.win.close();
  }
}

module.exports = { NativeMessageWindow, inferButtonVariants };
