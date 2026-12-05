'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { pathToFileURL } = require('node:url');
const { NativeMessageWindow, inferButtonVariants } = require('../desktop/native-message-window.cjs');
const { install: installExitPolicy } = require('../desktop/c6-exit-policy.cjs');

const ROOT = path.resolve(__dirname, '..');

function makeHarness(theme = 'dark') {
  const handlers = new Map();
  const windows = [];
  const ipcMain = { handle: (name, fn) => handlers.set(name, fn) };

  class FakeWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.dead = false;
      this.shown = false;
      this.loadedUrl = '';
      this.permHandler = null;
      this.beforeReq = null;
      this.openHandler = null;
      const self = this;
      this.webContents = Object.assign(new EventEmitter(), {
        mainFrame: { url: '' },
        session: {
          setPermissionRequestHandler(fn) { self.permHandler = fn; },
          webRequest: { onBeforeRequest(fn) { self.beforeReq = fn; } }
        },
        setWindowOpenHandler(fn) { self.openHandler = fn; }
      });
      windows.push(this);
    }
    setMenu() {}
    async loadFile(file) {
      this.loadedUrl = pathToFileURL(file).href;
      this.webContents.mainFrame.url = this.loadedUrl;
    }
    show() { this.shown = true; }
    focus() {}
    isDestroyed() { return this.dead; }
    close() {
      if (this.dead) return;
      this.dead = true;
      this.emit('closed');
    }
  }

  let currentTheme = theme;
  const parent = { isDestroyed: () => false };
  const nm = new NativeMessageWindow({
    BrowserWindow: FakeWindow,
    ipcMain,
    parent,
    getTheme: () => currentTheme,
    uiText: s => s
  });

  const eventFor = win => ({ sender: win.webContents, senderFrame: win.webContents.mainFrame });
  return { nm, handlers, windows, eventFor, setTheme: t => { currentTheme = t; } };
}

test('NativeMessageWindow enforces sandbox/CSP/sender/nonce guards and matches dark & light themes', async () => {
  const h = makeHarness('dark');
  const pending = h.nm.show({
    type: 'warning',
    message: '工程有未保存修改',
    detail: '保存並退出會在保存成功後關閉；不保存並退出會丟失未保存修改。',
    buttons: ['保存並退出', '不保存並退出', '取消'],
    defaultId: 2,
    cancelId: 2
  });
  await new Promise(r => setImmediate(r));
  assert.equal(h.windows.length, 1);
  const w = h.windows[0];
  assert.equal(w.shown, true);
  assert.equal(w.options.backgroundColor, '#15171c');
  assert.equal(w.options.webPreferences.sandbox, true);
  assert.equal(w.options.webPreferences.contextIsolation, true);
  assert.equal(w.options.webPreferences.nodeIntegration, false);
  assert.equal(w.options.webPreferences.devTools, false);
  assert.deepEqual(w.openHandler(), { action: 'deny' });

  let permAllowed = null;
  w.permHandler(null, 'fullscreen', v => { permAllowed = v; });
  assert.equal(permAllowed, false, 'dialog window denies all permissions');

  let blockedExternal = null;
  w.beforeReq({ url: 'https://evil.example/' }, r => { blockedExternal = r.cancel; });
  assert.equal(blockedExternal, true);

  // Foreign sender rejected
  const badReady = await h.handlers.get('native-message:ready')({ sender: {}, senderFrame: w.webContents.mainFrame });
  assert.equal(badReady.ok, false);

  const ready = await h.handlers.get('native-message:ready')(h.eventFor(w));
  assert.equal(ready.ok, true);
  assert.equal(ready.value.theme, 'dark');
  assert.equal(ready.value.payload.defaultId, 2);
  assert.equal(ready.value.payload.cancelId, 2);
  assert.deepEqual(ready.value.payload.buttons.map(b => b.variant), ['primary', 'danger-subtle', 'secondary']);

  // Bad nonce and out-of-range index rejected
  const badNonce = await h.handlers.get('native-message:decide')(h.eventFor(w), { nonce: 'wrong', index: 0 });
  assert.equal(badNonce.ok, false);
  const badIdx = await h.handlers.get('native-message:decide')(h.eventFor(w), { nonce: ready.value.nonce, index: 99 });
  assert.equal(badIdx.ok, false);

  // Window close resolves to cancelId (2)
  w.close();
  assert.deepEqual(await pending, { response: 2 });

  // Light theme
  h.setTheme('light');
  const p2 = h.nm.show({
    type: 'question',
    title: '连接 Agent',
    message: '只授权你选择的 MCP 客户端',
    buttons: ['取消', '允许连接'],
    defaultId: 0,
    cancelId: 0
  });
  await new Promise(r => setImmediate(r));
  const w2 = h.windows[1];
  assert.equal(w2.options.backgroundColor, '#ffffff');
  const r2 = await h.handlers.get('native-message:ready')(h.eventFor(w2));
  assert.equal(r2.value.theme, 'light');
  assert.deepEqual(r2.value.payload.buttons.map(b => b.variant), ['secondary', 'primary']);
  await h.handlers.get('native-message:decide')(h.eventFor(w2), { nonce: r2.value.nonce, index: 1 });
  assert.deepEqual(await p2, { response: 1 });
});

test('NativeMessageWindow handles back-to-back unsaved exit -> confirm discard flow cleanly with c6-exit-policy', async () => {
  const h = makeHarness('dark');
  const app = new EventEmitter();
  const ipc = new EventEmitter();
  const mainWin = Object.assign(new EventEmitter(), {
    closed: false,
    webContents: { send() {} },
    isDestroyed() { return this.closed; },
    close() { this.closed = true; }
  });
  let disposed = false;
  const host = {
    activeProjectId: 'p1',
    savedRevision: 0,
    data: { editRevision: 1 },
    services: new Map([['p1', { graph: { graphId: 'g1', revision: 1 }, dirty: true, stages: new Map(), closed: false, readOnly: false }]]),
    isDirty: () => true,
    close: async () => { disposed = true; }
  };

  const policy = installExitPolicy({
    app,
    win: mainWin,
    ipcMain: ipc,
    trusted: () => {},
    host,
    getAgent: () => null,
    nativeWindows: { close() {} },
    memory: { clear() {} },
    busy: () => false,
    hasDraft: () => false,
    showMessageBox: opts => h.nm.show(opts)
  });

  // Trigger close attempt on dirty project
  const reqPromise = policy.request();
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));

  // First dialog: unsaved changes warning (3 buttons) -> user chooses index 1 ("不保存並退出")
  assert.equal(h.windows.length, 1, 'unsaved warning dialog opens');
  const w1 = h.windows[0];
  const r1 = await h.handlers.get('native-message:ready')(h.eventFor(w1));
  assert.equal(r1.value.payload.message, '工程有未保存修改');
  assert.equal(r1.value.payload.buttons.length, 3);
  await h.handlers.get('native-message:decide')(h.eventFor(w1), { nonce: r1.value.nonce, index: 1 });

  // Wait for second dialog ("確認不保存並退出？") to open immediately after first settles
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  assert.equal(h.windows.length, 2, 'discard confirmation dialog opens seamlessly right after first dialog');
  const w2 = h.windows[1];
  const r2 = await h.handlers.get('native-message:ready')(h.eventFor(w2));
  assert.equal(r2.value.payload.message, '確認不保存並退出？');
  assert.deepEqual(r2.value.payload.buttons.map(b => b.variant), ['secondary', 'danger']);
  await h.handlers.get('native-message:decide')(h.eventFor(w2), { nonce: r2.value.nonce, index: 1 });

  const outcome = await reqPromise;
  assert.equal(outcome.approved, true);
  assert.equal(disposed, true);
  assert.equal(mainWin.closed, true);
});

test('native-message-preload requires fresh trusted click or Escape/Enter gesture before calling IPC', async () => {
  const listeners = new Map();
  let exposed = null;
  const invoked = [];
  const src = fs.readFileSync(path.join(ROOT, 'desktop/native-message-preload.cjs'), 'utf8');
  const btn = { disabled: false, getAttribute: k => (k === 'data-msg-index' ? '1' : null), closest: () => btn };
  const ctx = {
    require: name => {
      if (name === 'electron') {
        return {
          contextBridge: { exposeInMainWorld: (_k, v) => { exposed = v; } },
          ipcRenderer: { invoke: async (ch, arg) => { invoked.push({ ch, arg }); return { ok: true }; } }
        };
      }
      throw Error('unexpected ' + name);
    },
    window: { addEventListener: (ev, fn) => listeners.set(ev, fn) },
    document: {
      activeElement: btn,
      documentElement: { getAttribute: k => (k === 'data-cancel-index' ? '2' : null) }
    },
    Date
  };
  vm.runInNewContext(src, ctx);
  assert.ok(exposed);

  // Direct call without gesture rejected
  const noGesture = await exposed.decide({ nonce: 'n1', index: 1 });
  assert.equal(noGesture.ok, false);
  assert.equal(noGesture.error.code, 'MESSAGE_GESTURE_REQUIRED');
  assert.equal(invoked.length, 0);

  // Untrusted click rejected
  listeners.get('click')({ isTrusted: false, target: btn });
  assert.equal((await exposed.decide({ nonce: 'n1', index: 1 })).ok, false);

  // Trusted click on index 1 cannot approve index 0
  listeners.get('click')({ isTrusted: true, target: btn });
  assert.equal((await exposed.decide({ nonce: 'n1', index: 0 })).ok, false);

  // Trusted click on index 1 approves index 1
  listeners.get('click')({ isTrusted: true, target: btn });
  assert.equal((await exposed.decide({ nonce: 'n1', index: 1 })).ok, true);
  assert.equal(invoked.length, 1);

  // Trusted Escape approves cancelId (2)
  listeners.get('keydown')({ isTrusted: true, key: 'Escape' });
  assert.equal((await exposed.decide({ nonce: 'n1', index: 2 })).ok, true);
  assert.equal(invoked.length, 2);
});

test('native-message HTML/CSS/JS and c6-main wiring meet CSP, theme, and zero-white-dialog contracts', () => {
  const html = fs.readFileSync(path.join(ROOT, 'desktop/native-message/index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'desktop/native-message/style.css'), 'utf8');
  const js = fs.readFileSync(path.join(ROOT, 'desktop/native-message/app.js'), 'utf8');
  const main = fs.readFileSync(path.join(ROOT, 'desktop/c6-main.cjs'), 'utf8');

  assert.match(html, /default-src 'none'; style-src 'self'; script-src 'self';/);
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML/);
  assert.match(css, /:root\[data-theme="dark"\]/);
  assert.match(css, /:root\[data-theme="light"\]/);
  assert.match(css, /color-scheme:\s*dark;/);
  assert.match(css, /color-scheme:\s*light;/);
  assert.match(main, /nativeMessage=new\(require\('\.\/native-message-window\.cjs'\)\.NativeMessageWindow\)/);
  assert.match(main, /showMessageBox:options=>nativeMessage\.show\(options\)/);
  assert.match(main, /nativeMessage\.show\(opts\)/);
  assert.deepEqual(inferButtonVariants('warning', ['A', 'B', 'C'], 2), ['primary', 'danger-subtle', 'secondary']);
  assert.deepEqual(inferButtonVariants('warning', ['A', 'B'], 0), ['secondary', 'danger']);
  assert.deepEqual(inferButtonVariants('info', ['OK'], 0), ['primary']);
});
