'use strict';

// These assertions traverse the normal C6 UI v2 renderer with automation inputs.
// Only fixture creation uses preload IPC. No provider call or Agent grant.
const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');
const routeId = 'r-ci-task-ui';
const draftName = 'Mac smoke draft';
const draftModel = 'Mac smoke model';
const draftUrl = 'https://example.invalid/v1';
const editText = 'Synthetic Cmd shortcut edit';
const discardedText = 'Synthetic edit that must not persist';
const dock = '.v2-dock';
const drawer = '.v2-side-drawer';
const setupModal = '.v2-modal[data-v2-modal="setup"]';
const confirmModal = '.v2-modal.is-compact';
const modelSettings = 'dialog.api-settings[open]';

async function seedModel(invoke) {
  const { resolveTemplate } = require('./api-onboarding.cjs');
  const before = await invoke('apiUiRead');
  assert.equal(before.config.routings.length, 0);
  const { patch } = resolveTemplate({ platformId:'SD_LOCAL', variables:{}, connectionCount:before.revision });
  const providerId = 'p-ci-task-ui', modelId = 'm-ci-task-ui', connectionId = 'c-ci-task-ui';
  const snapshot = await invoke('apiUiSave', { expectedRevision:before.revision, change:{
    providers:[{providerId,displayName:patch.providerName,kind:patch.kind,identitySource:'USER',identityVerification:'USER_DECLARED'}],
    connections:[{connectionId,providerId,displayName:'Isolated image configuration',baseUrl:'http://127.0.0.1:1',
      region:patch.region,protocolId:patch.protocolId,protocolVersion:patch.protocolVersion,authType:patch.authType,
      credentialRequired:false,adaptationStatus:'UNSUPPORTED'}],
    models:[{modelId,catalogProviderId:providerId,displayName:'Synthetic image checkpoint',mediaKind:'IMAGE',
      originProviderId:'UNKNOWN',canonicalModel:null,canonicalKnowledge:'UNKNOWN',modelVersion:'UNKNOWN',lifecycle:'UNKNOWN',
      templateRef:{templateId:'UNKNOWN',templateRevision:'1',sourceRef:'USER'}}],
    routings:[{routingId:routeId,connectionId,modelId,selector:{kind:'MODEL_ID',wireModelId:'synthetic.safetensors'},
      operations:{submit:{method:'POST',path:patch.path}},adapterBinding:{adapterId:'UNSUPPORTED',adapterVersion:'1'},
      regionBinding:patch.region,accountScope:'UNKNOWN',routeVersion:'1',
      verification:{implementation:'UNSUPPORTED',accountEntitlement:'UNKNOWN',realGeneration:'NOT_RUN'}}]
  }, defaults:{[routeId]:{}} });
  assert.ok(snapshot.routeCapabilities[routeId]?.TEXT_TO_IMAGE);
}

async function taskUiEvidence(win, { phase, invoke, projectTitle, imageLabel, videoLabel, originalPrompt }) {
  assert.equal(process.platform, 'darwin');
  const run = (fn, ...args) => win.webContents.executeJavaScript(
    `(${fn.toString()})(${args.map(arg => JSON.stringify(arg)).join(',')})`);
  const wait = async (description, inspect, ...args) => {
    for (let i = 0; i < 80; i++) {
      if (await run(inspect, ...args)) return;
      await sleep(100);
    }
    const state = await run(() => ({
      readyState:document.readyState,
      language:document.documentElement.lang,
      theme:document.documentElement.dataset.theme,
      home:!!document.querySelector('.workbench-home'),
      projectCards:document.querySelectorAll('.v2-project-card').length,
      canvas:!!document.querySelector('.flow-container'),
      nodes:document.querySelectorAll('.react-flow__node').length,
      selected:document.querySelectorAll('.react-flow__node.selected').length,
      dock:!!document.querySelector('.v2-dock'),
      drawer:!!document.querySelector('.v2-side-drawer'),
      setupModal:!!document.querySelector('.v2-modal[data-v2-modal="setup"]'),
      confirmModal:!!document.querySelector('.v2-modal.is-compact'),
      openDialogs:document.querySelectorAll('dialog[open]').length,
      dockPrompt:document.querySelector('.v2-dock-textarea')?.value ?? null
    }));
    throw Error('Task UI did not show ' + description + ' ' + JSON.stringify(state));
  };
  const visible = (selector, count = 1) => wait(selector, (query, expected) =>
    document.querySelectorAll(query).length === expected, selector, count);
  const click = async (selector, pattern, canvasGesture = false, waitUntilReady = false) => {
    const tryClick = (query, caption, useMouse) => {
      const candidates = [...document.querySelectorAll(query)];
      const element = caption ? candidates.find(row => new RegExp(caption,'i').test(row.innerText)) : candidates[0];
      if (!element || element.matches(':disabled') || element.getClientRects().length === 0) return false;
      element.scrollIntoView({block:'nearest'});
      // With a zero drag threshold, React Flow selects on mouse-down.
      if (useMouse) {
        const { x, y, width, height } = element.getBoundingClientRect();
        const event = { view:window,bubbles:true,cancelable:true,button:0,
          clientX:x+width/2,clientY:y+height/2 };
        element.dispatchEvent(new MouseEvent('mousedown', {...event,buttons:1}));
        element.dispatchEvent(new MouseEvent('mouseup', {...event,buttons:0}));
      }
      element.click();
      return true;
    };
    const control = selector + (pattern ? ' ' + pattern : '');
    if (waitUntilReady) {
      await wait('enabled control ' + control, tryClick, selector, pattern ?? null, canvasGesture);
      return;
    }
    assert.equal(await run(tryClick, selector, pattern ?? null, canvasGesture), true,
      'Missing or disabled control ' + control);
  };
  const change = async (selector, value) => {
    assert.equal(await run((query, val) => {
      const element = document.querySelector(query);
      if (!element || element.disabled) return false;
      const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set;
      set.call(element, val);
      if (element.value !== val) return false;
      element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', {bubbles:true}));
      return true;
    }, selector, value), true, 'Could not edit ' + selector);
  };
  const canvasNode = async label => {
    await wait(label, expected => [...document.querySelectorAll('[data-canvas-node-id]')]
      .some(node => node.getAttribute('aria-label')?.endsWith('｜'+expected)), label);
    const id = await run(expected => [...document.querySelectorAll('[data-canvas-node-id]')]
      .find(node => node.getAttribute('aria-label')?.endsWith('｜'+expected)).dataset.canvasNodeId, label);
    return '[data-canvas-node-id='+JSON.stringify(id)+']';
  };
  const readTask = async () => {
    const {graph} = await invoke('read');
    const node = graph.nodes.find(n => n.label === imageLabel && n.kind === 'generate.image');
    assert.ok(node);
    return {revision:graph.revision,prompt:graph.textVersions[node.payload.inlineTextVersionId]?.text,
      route:node.payload.taskModel?.routingId};
  };
  const shortcuts = async (meta, shift = false) => run((isMeta, isShift) => {
    const target = document.querySelector('.flow-container');
    target.focus();
    const event = new KeyboardEvent('keydown',
      {key:isShift?'Z':'z',code:'KeyZ',metaKey:isMeta,ctrlKey:!isMeta,shiftKey:isShift,bubbles:true,cancelable:true});
    target.dispatchEvent(event);
    target.dispatchEvent(new KeyboardEvent('keyup',{key:event.key,code:event.code,bubbles:true}));
    return event.defaultPrevented;
  }, meta, shift);
  const dockPromptEquals = text => wait('dock prompt equals ' + text, expected =>
    document.querySelector('.v2-dock-textarea')?.value === expected, text);
  const openSettings = async () => {
    await click('.v2-topbar-right button[data-v2-action="open-settings"]');
    await visible(setupModal);
  };
  const openDrafts = async () => {
    await openSettings();
    await click(setupModal + ' button[data-v2-tab="engines"]');
    await click(setupModal + ' button[data-v2-action="open-legacy-models"]', null, false, true);
    await visible(modelSettings + ' nav button:last-child');
    await click(modelSettings + ' nav button', /custom and local connections/.source);
    await visible(modelSettings + ' form');
  };
  const capture = async name => {
    const image = await win.webContents.capturePage(undefined, { stayHidden:true });
    assert.ok(!image.isEmpty(), name + ' image is empty');
    const png=image.resize({width:600}).toPNG(), b64=png.toString('base64');
    assert.ok(png.length <= 160000, name + ' screenshot exceeds log budget');
    console.info('AICG_DARWIN_PNG_BEGIN', process.arch, name, b64.length);
    for (let i=0;i<b64.length;i+=4096) console.info('AICG_DARWIN_PNG_CHUNK',b64.slice(i,i+4096));
    console.info('AICG_DARWIN_PNG_END', process.arch, name);
  };

  // The existing driver may already have opened the project through the UI.
  await wait('project chooser or canvas', () => !!document.querySelector('.v2-project-card,.flow-container'));
  if (await run(() => !!document.querySelector('.v2-project-card'))) {
    assert.equal(await run(() => [...document.querySelectorAll('.ui-language select')]
      .every(node => node.getClientRects().length === 0)), true);
    await click('.v2-project-card', projectTitle);
  }
  const video = await canvasNode(videoLabel);
  await click(video + ' .v2-node-head', null, true);
  await visible(dock + ' select[data-v2-control="model-select"]');
  await visible(drawer, 0);
  const image = await canvasNode(imageLabel);
  await click(image + ' .v2-node-head', null, true);
  await visible(dock);
  await dockPromptEquals(originalPrompt);
  await visible(drawer, 0);

  // Verify dual-theme switching (Theme A dark LibTV <-> Theme B light Lovart)
  const initialTheme = await run(() => document.documentElement.dataset.theme);
  await click('.v2-theme-toggle');
  await wait('switched theme', prev => document.documentElement.dataset.theme !== prev, initialTheme);
  await click('.v2-theme-toggle');
  await wait('restored theme', prev => document.documentElement.dataset.theme === prev, initialTheme);

  // Open on-demand right detail drawer from selected card action bar, verify GenerationInspector, and close
  await click(image + ' .v2-node-actions button:first-child', null, false, true);
  await visible(drawer);
  await visible(drawer + ' .generation-inspector');
  await click(drawer + ' .v2-side-drawer-head button');
  await visible(drawer, 0);
  await visible(dock + ' select[data-v2-control="model-select"]');

  if (phase === 'save') {
    const before = await readTask();
    await change(dock + ' .v2-dock-textarea', discardedText);
    await click(dock + ' button[data-v2-action="reset-draft"]', null, false, true);
    await dockPromptEquals(originalPrompt);
    assert.deepEqual(await readTask(), before, 'A cancelled prompt changed persisted graph state');

    await openSettings();
    await click(setupModal + ' button[data-v2-tab="general"]');
    await visible(setupModal + ' .ui-language select');
    await change(setupModal + ' .ui-language select', 'en');
    await wait('English language applied', () =>
      document.documentElement.lang === 'en' &&
      document.querySelector('.v2-modal[data-v2-modal="setup"] h2')?.innerText.trim() === 'Settings Center'
    );
    const setupEnText = await run(() => document.querySelector('.v2-modal[data-v2-modal="setup"]')?.innerText ?? '');
    assert.ok(setupEnText.includes('Settings Center') && setupEnText.includes('Interface Language'));
    assert.equal(/[\u4e00-\u9fff]/.test(setupEnText.replace(/简体中文|English/g, '')), false,
      'Setup modal leaked CJK in English mode: ' + setupEnText);
    await click(setupModal + ' button[data-v2-action="close-setup"]');
    await visible(setupModal, 0);

    await openDrafts();
    for (const [index, value] of [draftName,draftModel,draftUrl,'synthetic/model'].entries())
      await change(modelSettings + ' fieldset > label:nth-of-type('+(index+1)+') input', value);
    // The form's own button is the only persistence trigger. No generation.
    await click(modelSettings + ' form button[type=submit]');
    await wait('saved draft button', (selector, name) => [...document.querySelectorAll(selector+' button')]
      .some(button => button.innerText.includes(name)), modelSettings, draftName);
    await click(modelSettings + ' header button');
    await visible(modelSettings, 0);
    await capture('task-ui-save');
  } else {
    assert.equal(await run(() => document.documentElement.lang), 'en');
    const enChrome = await run(() => ({
      settingsBtn: document.querySelector('.v2-topbar-right button[data-v2-action="open-settings"]')?.innerText.trim(),
      modelAria: document.querySelector('.v2-dock select[data-v2-control="model-select"]')?.getAttribute('aria-label'),
      ctaText: document.querySelector('.v2-dock .v2-dock-cta button.v2-primary')?.innerText.trim(),
      topbarText: document.querySelector('.v2-topbar')?.innerText ?? ''
    }));
    assert.equal(enChrome.settingsBtn, 'Settings');
    assert.equal(enChrome.modelAria, 'Select model');
    assert.equal(enChrome.ctaText, 'Generate Image');
    assert.equal(/[\u4e00-\u9fff]/.test(enChrome.topbarText.split(projectTitle).join('')), false,
      'TopBar leaked CJK in English mode: ' + enChrome.topbarText);

    assert.equal((await readTask()).prompt, originalPrompt);
    await openDrafts();
    await click(modelSettings + ' .api-body button', draftModel + ' · ' + draftName);
    await wait('persisted connection draft values', (selector,expected) => {
      const fields=[...document.querySelectorAll(selector+' fieldset > label input')];
      return expected.every((value,i)=>fields[i]?.value===value);
    },modelSettings,[draftName,draftModel,draftUrl,'synthetic/model']);
    const cfg = await invoke('apiUiRead');
    assert.equal(cfg.config.routings.length,1,'Draft became an executable route');
    assert.ok(cfg.localDrafts.some(d => d.name === draftName && d.transport === 'NOT_IMPLEMENTED'));
    await click(modelSettings + ' header button');
    await visible(modelSettings, 0);

    // LibTvDock shows the seeded route, goes straight to the single main-process GenerationConfirmWindow
    // (zero duplicate in-renderer confirm modal), renders in English with zero CJK chrome, and cancels cleanly
    await wait('synthetic model option', (selector, id) => !!document.querySelector(selector)?.querySelector('option[value="'+id+'"]'),
      dock+' select[data-v2-control="model-select"]',routeId);
    const priorRuns = (await invoke('read')).graph.runs;
    const { BrowserWindow } = require('electron');
    await click(dock+' .v2-dock-cta button.v2-primary', null, false, true);
    let confirmWin = null;
    for (let i = 0; i < 80; i++) {
      confirmWin = BrowserWindow.getAllWindows().find(w => w !== win && !w.isDestroyed());
      if (confirmWin) break;
      await sleep(100);
    }
    assert.ok(confirmWin, 'Main-process GenerationConfirmWindow did not open');
    try {
      await visible(confirmModal, 0);
      let confirmState = null;
      for (let i = 0; i < 60; i++) {
        confirmState = await confirmWin.webContents.executeJavaScript(`(() => ({
          theme: document.documentElement.dataset.theme,
          title: document.getElementById('gc-title')?.textContent?.trim() ?? '',
          message: document.getElementById('gc-message')?.textContent?.trim() ?? '',
          cancelText: document.getElementById('btn-cancel')?.textContent?.trim() ?? '',
          text: document.body?.innerText ?? '',
          detailText: document.getElementById('gc-detail-text')?.textContent ?? ''
        }))()`).catch(() => null);
        if (confirmState?.title && confirmState?.message && confirmState?.cancelText) break;
        await sleep(50);
      }
      assert.ok(confirmState?.title && confirmState?.message && confirmState?.cancelText,
        'Confirm window failed to render: ' + JSON.stringify(confirmState));
      assert.equal(/[\u4e00-\u9fff]/.test(confirmState.text), false,
        'Main-process confirm modal leaked CJK in English mode: ' + confirmState.text);
      assert.equal(/[\u4e00-\u9fff]/.test(confirmState.detailText), false,
        'Main-process confirm modal detail leaked CJK in English mode: ' + confirmState.detailText);
    } finally {
      if (confirmWin && !confirmWin.isDestroyed()) confirmWin.close();
      for (let i = 0; i < 60; i++) {
        if (!BrowserWindow.getAllWindows().some(w => w !== win && !w.isDestroyed())) break;
        await sleep(50);
      }
    }
    await wait('generate CTA re-enabled after cancel', selector => {
      const btn = document.querySelector(selector);
      return Boolean(btn && !btn.disabled);
    }, dock+' .v2-dock-cta button.v2-primary');
    assert.equal((await readTask()).route, routeId);
    assert.deepEqual((await invoke('read')).graph.runs, priorRuns, 'Confirm cancellation created a run');

    // Edit prompt via LibTvDock, save only, then verify macOS Cmd+Z / Cmd+Shift+Z (rejecting Ctrl+Z)
    await change(dock+' .v2-dock-textarea', editText);
    await click(dock+' button[data-v2-action="save-draft"]', null, false, true);
    await wait('saved prompt in graph', async (label, expected) => {
      const reply = await window.canvasAPI.read();
      const n = reply.ok && reply.value.graph.nodes.find(x => x.label === label && x.kind === 'generate.image');
      return Boolean(n && reply.value.graph.textVersions[n.payload.inlineTextVersionId]?.text === expected);
    }, imageLabel, editText);
    await dockPromptEquals(editText);
    assert.equal((await readTask()).prompt, editText);

    assert.equal(await shortcuts(false), false, 'Ctrl+Z was accepted as a Mac canvas shortcut');
    assert.equal(await shortcuts(true), true, 'Cmd+Z was not handled by the canvas');
    await dockPromptEquals(originalPrompt);
    assert.equal((await readTask()).prompt, originalPrompt);
    assert.equal(await shortcuts(true, true), true, 'Cmd+Shift+Z was not handled by the canvas');
    await dockPromptEquals(editText);
    assert.equal((await readTask()).prompt, editText);
    assert.equal(await shortcuts(true), true);
    await dockPromptEquals(originalPrompt);
    assert.equal((await readTask()).prompt, originalPrompt);
    await capture('task-ui-reopen');
  }
  console.info('AICG_MACOS_TASK_UI_PASS',JSON.stringify({ phase,arch:process.arch,
    realElectronRenderer:true,uiV2:true,automatedInput:true,supplierCalls:0,agentApproval:false }));
}

module.exports = { seedModel, taskUiEvidence };
