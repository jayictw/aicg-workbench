'use strict';
// V1.2.2 Phase 2.4: main-process dark/dual-theme generation confirmation modal & security invariants.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function makeHarness({ theme = 'dark', closing = false, unlockMs = 800 } = {}) {
  const { GenerationConfirmWindow } = require('../desktop/generation-confirm-window.cjs');
  const handlers = new Map();
  const windows = [];
  let clock = 50_000;
  let curTheme = theme;
  let isClosing = closing;

  class MockBrowserWindow extends EventEmitter {
    constructor(opts) {
      super();
      this.opts = opts;
      this.destroyed = false;
      this.shown = false;
      this.focused = 0;
      this.menuSet = undefined;
      this.blockedRequests = [];
      this.allowedRequests = [];
      const self = this;
      this.webContents = {
        mainFrame: { url: '' },
        session: {
          setPermissionRequestHandler(fn) { self.permHandler = fn; },
          webRequest: { onBeforeRequest(fn) { self.beforeReq = fn; } }
        },
        setWindowOpenHandler(fn) { self.winOpen = fn; },
        on(ev, fn) { (self.wcEvents ??= {})[ev] = fn; }
      };
      windows.push(this);
    }
    setMenu(m) { this.menuSet = m; }
    isDestroyed() { return this.destroyed; }
    show() { this.shown = true; }
    focus() { this.focused++; }
    async loadFile(file) { this.webContents.mainFrame.url = pathToFileURL(file).href; }
    close() {
      if (this.destroyed) return;
      this.destroyed = true;
      this.emit('closed');
    }
  }

  const ipcMain = { handle: (name, fn) => handlers.set(name, fn) };
  const gc = new GenerationConfirmWindow({
    BrowserWindow: MockBrowserWindow,
    ipcMain,
    parent: {},
    getTheme: () => curTheme,
    locale: () => ({ language: 'en', messages: { 取消: 'Cancel', 确认一次提交: 'Confirm single submission' } }),
    isClosing: () => isClosing,
    unlockMs,
    now: () => clock
  });

  const senderEvent = (w, overrides = {}) => ({
    sender: overrides.sender ?? w.webContents,
    senderFrame: overrides.senderFrame ?? w.webContents.mainFrame
  });

  return {
    gc,
    handlers,
    windows,
    senderEvent,
    setClock: v => { clock = v; },
    advance: ms => { clock += ms; },
    setTheme: t => { curTheme = t; },
    setClosing: v => { isClosing = v; }
  };
}

test('GenerationConfirmWindow enforces sender/nonce/unlockMs guards, single instance, and theme matching', async () => {
  const h = makeHarness({ theme: 'dark', unlockMs: 800 });
  const pending = h.gc.confirm({
    title: 'Gemini confirmation',
    message: 'Submit once',
    detail: 'Model: Nano Banana 2.1',
    origin: 'agent',
    agentMeta: { clientName: 'Codex' },
    summary: { modelName: 'Nano Banana 2.1', connection: 'Gemini', mode: 'TEXT_TO_IMAGE', imageCount: 0, parameters: {} }
  });
  await new Promise(r => setImmediate(r));
  assert.equal(h.windows.length, 1);
  const w = h.windows[0];
  assert.equal(w.shown, true);
  assert.equal(w.menuSet, null);
  assert.equal(w.opts.modal, true);
  assert.equal(w.opts.backgroundColor, '#15171c');
  assert.equal(w.opts.webPreferences.sandbox, true);
  assert.equal(w.opts.webPreferences.contextIsolation, true);
  assert.equal(w.opts.webPreferences.nodeIntegration, false);
  assert.equal(w.opts.webPreferences.devTools, false);
  assert.match(w.opts.webPreferences.partition, /^generation-confirm-/);
  assert.deepEqual(w.winOpen(), { action: 'deny' });

  // Network/webRequest lockdown allows only generation-confirm assets
  let reqRes;
  w.beforeReq({ url: 'https://evil.example/x.js' }, r => { reqRes = r; });
  assert.deepEqual(reqRes, { cancel: true });
  w.beforeReq({ url: w.webContents.mainFrame.url }, r => { reqRes = r; });
  assert.deepEqual(reqRes, { cancel: false });

  // Concurrent confirm fails closed without opening a second window
  const second = await h.gc.confirm({ title: 'second' });
  assert.equal(second.response, 0);
  assert.equal(second.busy, true);
  assert.equal(h.windows.length, 1);

  // Ready returns nonce, theme, unlockMs, origin
  const ready = await h.handlers.get('generation-confirm:ready')(h.senderEvent(w));
  assert.equal(ready.ok, true);
  assert.equal(ready.value.theme, 'dark');
  assert.equal(ready.value.unlockMs, 800);
  assert.equal(ready.value.payload.origin, 'agent');
  const nonce = ready.value.nonce;

  // Spoofed sender rejected
  const spoof = await h.handlers.get('generation-confirm:decide')(
    { sender: {}, senderFrame: w.webContents.mainFrame },
    { nonce, approved: true }
  );
  assert.equal(spoof.ok, false);
  assert.equal(spoof.error.code, 'CONFIRM_WINDOW_REQUIRED');

  // Wrong nonce & extra fields rejected
  const badNonce = await h.handlers.get('generation-confirm:decide')(h.senderEvent(w), { nonce: 'wrong', approved: true });
  assert.equal(badNonce.ok, false);
  assert.equal(badNonce.error.code, 'CONFIRM_REQUEST_INVALID');
  const extraField = await h.handlers.get('generation-confirm:decide')(h.senderEvent(w), { nonce, approved: true, extra: 1 });
  assert.equal(extraField.ok, false);
  assert.equal(extraField.error.code, 'CONFIRM_REQUEST_INVALID');

  // Premature approve before 800 ms is rejected in main process
  h.advance(400);
  const early = await h.handlers.get('generation-confirm:decide')(h.senderEvent(w), { nonce, approved: true });
  assert.equal(early.ok, false);
  assert.equal(early.error.code, 'CONFIRM_UNLOCK_WAIT');
  assert.equal(w.isDestroyed(), false);

  // After 800 ms approve succeeds and resolves { response: 1 }
  h.advance(450);
  const approved = await h.handlers.get('generation-confirm:decide')(h.senderEvent(w), { nonce, approved: true });
  assert.equal(approved.ok, true);
  assert.equal(approved.value.response, 1);
  assert.deepEqual(await pending, { response: 1 });
  assert.equal(w.isDestroyed(), true);
});

test('GenerationConfirmWindow cancels on cancel button, window close, and app closing, and supports light theme', async () => {
  const h = makeHarness({ theme: 'light', unlockMs: 800 });

  // 1. Window closed manually => response: 0
  const p1 = h.gc.confirm({ title: 'Light test' });
  await new Promise(r => setImmediate(r));
  const w1 = h.windows[0];
  assert.equal(w1.opts.backgroundColor, '#ffffff');
  w1.close();
  assert.deepEqual(await p1, { response: 0 });

  // 2. Explicit cancel via IPC => response: 0
  const p2 = h.gc.confirm({ title: 'Cancel test' });
  await new Promise(r => setImmediate(r));
  const w2 = h.windows[1];
  const r2 = await h.handlers.get('generation-confirm:ready')(h.senderEvent(w2));
  assert.equal(r2.value.theme, 'light');
  await h.handlers.get('generation-confirm:decide')(h.senderEvent(w2), { nonce: r2.value.nonce, approved: false });
  assert.deepEqual(await p2, { response: 0 });

  // 3. App closing refuses confirm immediately
  h.setClosing(true);
  assert.deepEqual(await h.gc.confirm({ title: 'Closing test' }), { response: 0 });
  assert.equal(h.windows.length, 2);
});

test('generation-confirm-preload requires a fresh isTrusted click on the unlocked approve button', async () => {
  const listeners = {};
  let exposed = null;
  let nowMs = 1000;
  const invokes = [];
  const sandbox = {
    require: name => {
      assert.equal(name, 'electron');
      return {
        contextBridge: { exposeInMainWorld: (k, v) => { if (k === 'generationConfirm') exposed = v; } },
        ipcRenderer: {
          invoke: async (ch, arg) => {
            invokes.push({ ch, arg });
            if (ch === 'generation-confirm:ready') return { ok: true, value: { nonce: 'n-123' } };
            return { ok: true, value: { response: arg?.approved ? 1 : 0 } };
          }
        }
      };
    },
    document: { addEventListener: (ev, fn) => { listeners[ev] = fn; } },
    performance: { now: () => nowMs }
  };
  vm.runInNewContext(read('desktop/generation-confirm-preload.cjs'), sandbox);
  assert.ok(exposed, 'preload exposes generationConfirm');
  assert.equal(listeners.keydown, undefined, 'Enter keydown must never arm approval');

  await exposed.ready();

  // Without click -> rejected
  let out = await exposed.approve();
  assert.equal(out.ok, false);
  assert.equal(out.error.code, 'CONFIRM_CLICK_REQUIRED');

  // Untrusted click -> rejected
  const btn = { disabled: false, closest: sel => (sel === 'button[data-confirm-approve="true"]' ? btn : null) };
  listeners.click({ isTrusted: false, target: btn });
  out = await exposed.approve();
  assert.equal(out.ok, false);

  // Trusted click on disabled button -> rejected
  btn.disabled = true;
  listeners.click({ isTrusted: true, target: btn });
  out = await exposed.approve();
  assert.equal(out.ok, false);

  // Stale click (> 2000 ms) -> rejected
  btn.disabled = false;
  listeners.click({ isTrusted: true, target: btn });
  nowMs += 2500;
  out = await exposed.approve();
  assert.equal(out.ok, false);

  // Fresh trusted click -> approved with exact nonce
  listeners.click({ isTrusted: true, target: btn });
  nowMs += 100;
  out = await exposed.approve();
  assert.equal(out.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(invokes.at(-1))), { ch: 'generation-confirm:decide', arg: { nonce: 'n-123', approved: true } });
});

test('confirmation dialog HTML/CSS/i18n and LibTvDock single-confirm flow meet contracts', async () => {
  const html = read('desktop/generation-confirm/index.html');
  assert.match(html, /Content-Security-Policy" content="default-src 'self'; style-src 'self'; script-src 'self'; img-src 'none'; connect-src 'none'"/);
  assert.doesNotMatch(html, /<script>[^<]/, 'no inline scripts');

  const css = read('desktop/generation-confirm/style.css');
  assert.match(css, /:root\[data-theme="dark"\]/);
  assert.match(css, /:root\[data-theme="light"\]/);

  const dock = read('src-v2/components/LibTvDock.tsx');
  assert.doesNotMatch(dock, /data-v2-action="cancel-confirm"/, 'duplicate renderer confirmation modal removed');
  assert.doesNotMatch(dock, /confirmPreview/, 'duplicate renderer confirmation state removed');
  assert.match(dock, /api\.apiUiPreview/);
  assert.match(dock, /api\.apiUiSubmit/);

  const { UiLanguage } = require('../desktop/ui-language.cjs');
  const uiLang = new UiLanguage();
  uiLang.set({ language: 'en' });
  const nat = uiLang.native();
  for (const k of ['单次生成确认', '你点击发起', 'AI 助手发起', '单次请求 · 可能计费', '查看完整请求摘要', '请核对', '确认一次提交', '取消']) {
    assert.ok(nat.messages[k], 'native key translated: ' + k);
    assert.ok(!/[\u4e00-\u9fff]/.test(nat.messages[k]), 'no CJK in English native dialog message: ' + k + ' => ' + nat.messages[k]);
  }
});
