'use strict';
// Runs only in the disposable CI app bundle. C6 initializes its normal window,
// origin checks, renderer/IPC, deployment protection, and close policy.
const assert = require('node:assert/strict');
const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const configPath = path.resolve(__dirname, '../runtime/cold-smoke.json');
const stopPath = path.resolve(__dirname, '../runtime/cold-smoke-exit');
const { vaultTest, agentTest, rendererEvidence } = require('./darwin-product-smoke.cjs');
const { seedModel, taskUiEvidence } = require('./darwin-task-ui-smoke.cjs');

const phase = process.env.AICG_BOOTSTRAP_SMOKE ?? (fs.existsSync(configPath) ? 'cold' : null);
const projectId = 'project-ci-macos-bootstrap';
const label = 'Mac native smoke task';
const videoLabel = 'Mac native smoke video';
const prompt = 'Synthetic prompt persisted by the workbench';
const savedName = 'Mac native smoke project';
assert.ok(['save', 'reopen', 'cold'].includes(phase));

app.once('browser-window-created', (_event, win) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      const visible = await win.webContents.executeJavaScript(`
        new Promise(resolve => {
          const root = document.getElementById('root');
          if (root?.childElementCount) return resolve(true);
          const watcher = new MutationObserver(() => {
            if (root?.childElementCount) { watcher.disconnect(); resolve(true); }
          });
          if (root) watcher.observe(root, { childList: true });
          setTimeout(() => { watcher.disconnect(); resolve(false); }, 9000);
        })
      `);
      assert.equal(visible, true, 'workbench renderer root is empty');
      const invoke = async (name, arg) => {
        const response = await win.webContents.executeJavaScript(
          `window.canvasAPI[${JSON.stringify(name)}](${JSON.stringify(arg) ?? 'undefined'})`,
        );
        assert.equal(response?.ok, true, `${name} ${JSON.stringify(response?.error)}`);
        return response.value;
      };
      let state = await invoke('read');
      assert.equal(state.loadError ?? null, null, JSON.stringify(state.loadError));
      assert.equal(state.workbench.executionMode, 'offline-test');

      if (phase === 'cold') {
        for (let i = 0; i < 360; i++) {
          if (fs.existsSync(stopPath)) {
            await invoke('exit');
            return;
          }
          await sleep(250);
        }
        throw Error('Cold smoke shutdown was not requested');
      }

      if (phase === 'save') {
        assert.equal(state.workspace.projects.length, 0);
        const created = await invoke('workspaceChange', {
          commandId: 'cmd-ci-macos-project',
          expectedRevision: state.workspace.revision,
          operation: { type: 'project-create', id: projectId, name: savedName, description: '' },
        });
        assert.equal(created.status, 'applied');
      }
      assert.ok((await invoke('read')).workspace.projects.some(p => p.id === projectId && p.name === savedName));
      await invoke('workspaceSelect', projectId);
      state = await invoke('read');
      assert.equal(state.readOnly, false);
      assert.equal(state.graph.projectId, projectId);
      const graphId = state.graph.graphId;
      if (phase === 'save') {
        const edit = await invoke('command', {
          commandVersion: 1, commandId: 'cmd-ci-macos-task', projectId, graphId,
          expectedRevision: state.graph.revision,
          operation: { type: 'node.create', kind: 'generate.image', label, position: { x: 40, y: 50 }, text: prompt },
        });
        assert.equal(edit.status, 'applied');
        state = await invoke('read');
        const video = await invoke('command', {
          commandVersion: 1, commandId: 'cmd-ci-macos-video', projectId, graphId,
          expectedRevision: state.graph.revision,
          operation: { type: 'node.create', kind: 'generate.video', label: videoLabel, position: { x: 420, y: 50 }, text: prompt },
        });
        assert.equal(video.status, 'applied');
        state = await invoke('read');
        assert.equal(state.dirty, true);
        const save = await invoke('save', {
          operationId: 'save-ci-macos-bootstrap', expectedRevision: state.graph.revision,
        });
        assert.equal(save.status, 'committed');
      }

      const receipt = await invoke('querySave', 'save-ci-macos-bootstrap');
      assert.equal(receipt.status, 'committed');
      state = await invoke('read');
      assert.equal(state.dirty, false);
      const task = state.graph.nodes.find(n => n.kind === 'generate.image' && n.label === label);
      assert.ok(task, 'saved task is missing');
      assert.equal(state.graph.textVersions[task.payload.inlineTextVersionId]?.text, prompt);
      assert.deepEqual(task.position, { x: 40, y: 50 });
      console.info('AICG_MACOS_SMOKE', JSON.stringify({
        phase, arch: process.arch, graphId, nodeId: task.id, revision: state.graph.revision, savedRevision: state.savedRevision,
      }));

      // Report each facet even if another facet fails. Receipts above are for
      // the unmodified persisted graph before any disposable MCP edits.
      const failures = [];
      const check = async (name, test) => {
        try { await test(); }
        catch (error) {
          failures.push(name);
          console.error('AICG_MACOS_PRODUCT_FAIL', name, error.code ?? '', error.message);
        }
      };
      await check('credential-vault', () => vaultTest(phase));
      if (phase === 'reopen') await check('renderer', () => rendererEvidence(win, savedName, label));
      await check('task-ui', async () => {
        if (phase === 'save') {
          await seedModel(invoke);
          // The fixture's direct IPC mutations do not update the mounted Home.
          // Reload the normal app origin so its first read sees the saved project.
          assert.equal(win.webContents.getURL(), 'canvas://app/index.html');
          await win.webContents.loadURL('canvas://app/index.html');
        }
        await taskUiEvidence(win, { phase, invoke, projectTitle:savedName, imageLabel:label, videoLabel, originalPrompt:prompt });
      });
      if (phase === 'reopen') {
        await check('local-mcp', () => agentTest(state, task, prompt, () => invoke('read')));
        const current = await invoke('read');
        if (current.dirty) {
          const save = await invoke('save', { operationId: 'save-ci-macos-mcp-undo',
            expectedRevision: current.graph.revision });
          assert.equal(save.status, 'committed');
        }
        if (failures.length === 0) {
          const { create, revoke } = require('./mcp/connection-policy.cjs');
          const base = path.resolve(__dirname, '..');
          const granted = {};
          for (const [name, allowLaunch] of [['launch', true], ['denied', false], ['revoked', true]]) {
            const { connection, configuration } = create(base, { name: 'Synthetic cold smoke ' + name,
              permission: 'read', projectIds: [projectId], workspace: false, allowLaunch, untilRevoked: true });
            granted[name] = { id: connection.id, config: configuration.mcpServers.aicg };
            if (name === 'revoked') revoke(base, connection.id);
          }
          fs.writeFileSync(configPath, JSON.stringify({ granted, projectId, graphId, nodeId: task.id, prompt }), { mode: 0o600, flag: 'wx' });
        }
      }
      console.info('AICG_MACOS_FACETS', JSON.stringify({ phase, failures }));
      await invoke('exit');
    } catch (error) {
      console.error('AICG_MACOS_SMOKE_FAIL', error);
      app.exit(1);
    }
  });
});
require('./c6-main.cjs');
