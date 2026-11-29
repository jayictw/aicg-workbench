'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { openClient } = require('./darwin-stdio-client.cjs');
const { setTimeout: sleep } = require('node:timers/promises');
const { app, safeStorage } = require('electron');
const { CredentialVault } = require('./credential-vault.cjs');
const { create, revoke } = require('./mcp/connection-policy.cjs');
const { invoke } = require('./mcp/native-bridge.cjs');
const base = path.resolve(__dirname, '..');

async function vaultTest(phase) {
  const directory = path.join(app.getPath('userData'), 'smoke-credential-vault');
  const vault = new CredentialVault({ directory, safeStorage });
  const c = { connectionId: 'synthetic-mac-vault', kind: 'ORIGINAL', providerId: 'OPENAI',
    protocolId: 'p1-01-O.I', protocolVersion: 'v1', region: 'UNKNOWN',
    baseUrl: 'https://api.openai.com/v1', authType: 'BEARER' };
  // Inputs exist only in the isolated runner. The callback does not contact a provider.
  const token = process.env.AICG_SYNTHETIC_VAULT_VALUE;
  const rotated = process.env.AICG_SYNTHETIC_VAULT_ROTATED;
  assert.ok(token && rotated);
  try {
    if (phase === 'save') {
      assert.equal((await vault.set(c, token, true)).state, 'REMEMBERED');
      const file = createHash('sha256').update(c.connectionId).digest('hex') + '.json';
      const contents = await fs.readFile(path.join(directory, file), 'utf8');
      assert.ok(!contents.includes(token), 'the persisted envelope contains the secret');
      assert.ok(JSON.parse(contents).ciphertext);
    }
    assert.equal((await vault.status(c)).state, 'REMEMBERED');
    assert.ok(await vault.useOpenAi(c, 'image', value => value === token), 'credential read did not match');
    if (phase === 'reopen') {
      assert.equal((await vault.set(c, rotated, true)).state, 'REMEMBERED');
      assert.ok(await vault.useOpenAi(c, 'image', value => value === rotated), 'rotated credential did not match');
      assert.equal((await vault.remove(c)).state, 'EMPTY');
      assert.equal((await vault.status(c)).state, 'EMPTY');
      assert.deepEqual(await fs.readdir(directory), []);
    }
    console.info('AICG_CREDENTIAL_VAULT_PASS', phase, process.arch);
  } finally {
    vault.close();
  }
}

async function agentTest(state, task, prompt, readState) {
  const { projectId, graphId } = state.graph;
  const marker = path.join(base, 'runtime/app-active.json');
  for (let t = 0;; t++) {
    try { await fs.access(marker); break; } catch (error) {
      if (t === 100 || error.code !== 'ENOENT') throw error;
      await sleep(100);
    }
  }
  // Provision from the existing policy service for a disposable profile. Do not
  // simulate an approval click, relax policy, or alter the application dialog.
  const { connection, configuration } = create(base, { name: 'Synthetic Mac MCP',
    permission: 'edit', projectIds: [projectId], workspace: false, allowLaunch: false, untilRevoked: true });
  const config = configuration.mcpServers.aicg;
  const env = require('./mcp/native-bridge.cjs').env();
  let client;
  try {
    client = await openClient(config, env);
    const names = [];
    let cursor;
    do {
      const page = await client.rpc('tools/list', cursor ? { cursor } : {});
      names.push(...page.tools.map(t => t.name));
      cursor = page.nextCursor;
      assert.ok(names.length < 500);
    } while (cursor);
    for (const required of ['aicg_workbench_status', 'canvas_context_read', 'canvas_context_execute', 'canvas_context_undo'])
      assert.ok(names.includes(required));
    assert.equal((await client.read('aicg_workbench_status')).projectId, projectId);
    const select = () => client.read('scope_select', { projectId, graphId });
    let { scope } = await select();
    const denial = await client.call('scope_select', { projectId: 'project-outside-grant', graphId });
    assert.equal(denial.isError, true);
    const read = () => client.read('canvas_context_read', { scope, projectId, graphId, target: { nodeId: task.id } });
    const snapshot = await read();
    assert.ok(snapshot.nodes.some(node => node.id === task.id));
    const edited = 'Temporary synthetic edit over MCP';
    const receipt = await client.read('canvas_context_execute', { scope, projectId, graphId,
      snapshotId: snapshot.snapshotId, requestId: 'smoke-edit-' + randomUUID(), summary: edited,
      changes: [{ type: 'prompt', nodeId: task.id, text: edited, promptMode: 'inline' }] });
    assert.ok(receipt.commandId);
    const actualPrompt = async () => {
      const g = (await readState()).graph;
      const node = g.nodes.find(n => n.id === task.id);
      return g.textVersions[node.payload.inlineTextVersionId].text;
    };
    assert.equal(await actualPrompt(), edited);
    const postEdit = await read();
    assert.ok(JSON.stringify(postEdit.nodes).includes(edited), 'MCP did not read back the applied edit');
    await client.read('canvas_context_undo', { scope, projectId, graphId,
      snapshotId: postEdit.snapshotId, requestId: 'smoke-undo-' + randomUUID(),
      summary: 'Restore synthetic prompt', targetCommandId: receipt.commandId });
    assert.equal(await actualPrompt(), prompt);
    await client.close();
    client = await openClient(config, env);
    ({ scope } = await select());
    assert.ok(JSON.stringify((await read()).nodes).includes(prompt), 'new frontend did not reconnect to the same graph');
    revoke(base, connection.id);
    assert.equal((await client.call('canvas_context_read', { scope, projectId, graphId, target: { nodeId: task.id } })).isError, true);
    console.info('AICG_PRODUCT_MCP_PASS', JSON.stringify({ arch: process.arch, discovery: true, edit: true, undo: true,
      reconnect: true, wrongProjectRejected: true, revokedRejected: true, paidCalls: 0 }));
  } finally {
    if (client) await client.close();
    const rows = require('./mcp/client-policy.cjs').read(base).clients;
    if (!rows.find(e => e.id === connection.id)?.revoked) revoke(base, connection.id);
    invoke(['--delete-secret', connection.id]);
  }
}

async function rendererEvidence(win, title, label) {
  const run = script => win.webContents.executeJavaScript(script);
  const wait = async script => {
    for (let i = 0; i < 80; i++) {
      if (await run(script)) return;
      await sleep(100);
    }
    throw Error('No visible control matched: ' + script);
  };
  const capture = async kind => {
    const image = await win.webContents.capturePage(undefined, { stayHidden: true });
    assert.equal(image.isEmpty(), false, kind + ' image is empty');
    const png = image.resize({ width: 600 }).toPNG(), b64 = png.toString('base64');
    assert.ok(png.length <= 240000, kind + ' capture too large');
    console.info('AICG_DARWIN_PNG_BEGIN', process.arch, kind, b64.length);
    for (let i = 0; i < b64.length; i += 4096) console.info('AICG_DARWIN_PNG_CHUNK', b64.slice(i, i + 4096));
    console.info('AICG_DARWIN_PNG_END', process.arch, kind);
  };
  const card = `[...document.querySelectorAll('.v2-project-card')].find(e => e.innerText.includes(${JSON.stringify(title)}))`;
  await wait(`Boolean(${card})`);
  await run(`(${card}).click()`);
  await wait(`[...document.querySelectorAll('.react-flow__node')].some(e => e.innerText.includes(${JSON.stringify(label)}))`);
  await capture('canvas-task');
  const settings = `[...document.querySelectorAll('.v2-topbar-right button')].find(e => /设[置定]|Settings/i.test(e.innerText.trim()))`;
  await wait(`Boolean(${settings})`);
  await run(`(${settings}).click()`);
  await wait("!!document.querySelector('.v2-modal[aria-label=\"设置中心\"] .v2-modal-tabs button')");
  await run("[...document.querySelectorAll('.v2-modal[aria-label=\"设置中心\"] .v2-modal-tabs button')].find(b => /AI 助手接入|Agent/i.test(b.innerText)).click()");
  await wait("!!document.querySelector('.v2-modal[aria-label=\"设置中心\"] .v2-modal-body button.v2-primary')");
  await sleep(300);
  await capture('agent-settings');
  await run("document.querySelector('.v2-modal[aria-label=\"设置中心\"] .v2-modal-head button[aria-label=\"关闭设置\"]').click()");
}

module.exports = { vaultTest, agentTest, rendererEvidence };
