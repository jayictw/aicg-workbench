'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');
const { openClient } = require('../tests/fixtures/darwin-stdio-client.cjs');
const { assembleOfflineDeployment } = require('./macos-app-layout.cjs');

const [bundle, dataRoot] = process.argv.slice(2);
assert.equal(process.platform, 'darwin');
const movedBundle = path.join(path.dirname(bundle), 'Spaced Install', path.basename(bundle));
fs.mkdirSync(path.dirname(movedBundle));
fs.renameSync(bundle, movedBundle);
const plan = assembleOfflineDeployment(movedBundle, process.arch, dataRoot, randomUUID());
// A CI-only main shim schedules renderer IPC and then loads the actual C6 main.
// It does not replace handlers, forge approval, allow extra URLs, or load a fake renderer.
const manifestPath = path.join(plan.appDirectory, 'package.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
assert.equal(manifest.main, 'desktop/c6-main.cjs');
const driver = 'desktop/darwin-c6-app-driver.cjs';
fs.copyFileSync(path.join(__dirname, '../tests/fixtures/darwin-c6-app-driver.cjs'), path.join(plan.appDirectory, driver), fs.constants.COPYFILE_EXCL);
const extraDrivers = ['darwin-product-smoke.cjs', 'darwin-stdio-client.cjs', 'darwin-task-ui-smoke.cjs'];
for (const name of extraDrivers) {
  fs.copyFileSync(path.join(__dirname, '../tests/fixtures', name), path.join(plan.appDirectory, 'desktop', name), fs.constants.COPYFILE_EXCL);
}
fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, name: 'aicg-ci-' + randomUUID(), main: driver }));
const env = {};
for (const key of ['HOME', 'TMPDIR', 'PATH', 'LANG', 'LC_ALL']) {
  if (process.env[key]) env[key] = process.env[key];
}

env.AICG_SYNTHETIC_VAULT_VALUE = randomBytes(32).toString('hex');
env.AICG_SYNTHETIC_VAULT_ROTATED = randomBytes(32).toString('hex');
const reports = [], facets = [];
for (const phase of ['save', 'reopen']) {
  const child = spawnSync(plan.electron.path, ['--c6-hidden'], {
    env: { ...env, AICG_BOOTSTRAP_SMOKE: phase },
    encoding: 'utf8',
    timeout: 110000,
  });
  process.stdout.write(child.stdout ?? '');
  process.stderr.write(child.stderr ?? '');
  assert.equal(child.error, undefined, String(child.error));
  assert.equal(child.status, 0, `C6 ${phase} exited ${child.status}`);
  assert.match(child.stdout, /AICG_BOOT ready/);
  const row = child.stdout.match(/^AICG_MACOS_SMOKE (\{.*\})$/m);
  assert.ok(row, `No renderer receipt for ${phase}`);
  const { phase: reportedPhase, ...identity } = JSON.parse(row[1]);
  assert.equal(reportedPhase, phase);
  assert.equal(identity.arch, process.arch);
  assert.ok(identity.graphId && identity.nodeId && identity.savedRevision > 0);
  reports.push(identity);
  const result = child.stdout.match(/^AICG_MACOS_FACETS (\{.*\})$/m);
  assert.ok(result, 'missing product facet report');
  facets.push(...JSON.parse(result[1]).failures);
}
assert.deepEqual(reports[1], reports[0], 'saved graph, revision, or node identity changed on reopen');

console.info('AICG_MACOS_BOOTSTRAP_PASS', JSON.stringify(reports[1]));
assert.deepEqual(facets, [], 'macOS product checks failed');

async function coldLaunch() {
  const appRoot = plan.appDirectory;
  const runtime = path.join(appRoot, 'runtime');
  const configPath = path.join(runtime, 'cold-smoke.json');
  const marker = path.join(runtime, 'app-active.json');
  const { granted, projectId, graphId, nodeId, prompt } = JSON.parse(fs.readFileSync(configPath));
  const clientEnv = Object.fromEntries(['HOME', 'TMPDIR', 'PATH', 'LANG', 'LC_ALL'].map(key => [key, process.env[key]]).filter(([,value]) => value));
  assert.ok(movedBundle.includes('Spaced Install'));
  assert.equal(fs.existsSync(marker), false, 'previous workbench did not close');
  for (const [name, code] of [['denied', 'MCP_CLIENT_LAUNCH_DENIED'], ['revoked', 'MCP_CLIENT_REVOKED']]) {
    const blocked = await openClient(granted[name].config, clientEnv);
    try {
      const response = await blocked.call('aicg_workbench_open', { requestId: 'cold-negative-' + name });
      assert.equal(response.isError, true);
      assert.equal(response.content[0].text, code);
      assert.equal(fs.existsSync(marker), false);
      console.info('AICG_COLD_LAUNCH_DENIED', name, code);
    } finally {
      await blocked.close();
    }
  }

  const client = await openClient(granted.launch.config, clientEnv);
  let coldIdentity;
  try {
    assert.equal((await client.read('aicg_workbench_status')).view, 'closed');
    const opened = await client.read('aicg_workbench_open', { requestId: 'cold-explicit-open' });
    assert.equal(opened.status, 'opened');
    const now = await client.read('aicg_workbench_status');
    coldIdentity = now.appIdentity;
    assert.ok(Number.isInteger(coldIdentity.pid));
    const again = await client.read('aicg_workbench_open', { requestId: 'cold-explicit-open' });
    assert.equal(again.replayed, true);
    assert.equal(again.appContextId, now.appContextId);
    const focused = await client.read('aicg_workbench_open', { requestId: 'cold-warm-open' });
    assert.deepEqual(focused.appIdentity, coldIdentity);
    const list = await client.read('aicg_project_list');
    assert.equal(list.lastSavedProjectId, projectId);
    assert.ok(list.projects.some(p => p.id === projectId && p.graphId === graphId));
    const selected = await client.read('aicg_project_open', { requestId: 'cold-select-exact-project',
      expectedAppContextId: list.appContextId, expectedAppContextRevision: list.appContextRevision,
      expectedWorkspaceRevision: list.workspaceRevision, selector: { id: projectId } });
    assert.equal(selected.status, 'opened');
    assert.deepEqual({ projectId: selected.current.projectId, graphId: selected.current.graphId }, { projectId, graphId });
    const { scope } = await client.read('scope_select', { projectId, graphId });
    const snapshot = await client.read('canvas_context_read', { scope, projectId, graphId, target: { nodeId } });
    assert.ok(snapshot.nodes.some(n => n.id === nodeId && JSON.stringify(n).includes(prompt)));
    const after = await client.read('aicg_workbench_status');
    assert.deepEqual(after.appIdentity, coldIdentity);
    console.info('AICG_COLD_OPEN_PASS', JSON.stringify({ arch: process.arch, projectId, graphId, nodeId,
      pid: coldIdentity.pid, sameHostOnRepeat: true, pathWithSpaces: true, promptReadBack: true }));
  } finally {
    await client.close();
    if (coldIdentity || fs.existsSync(marker)) {
      const host = coldIdentity ?? JSON.parse(fs.readFileSync(marker)).hostInstance;
      fs.writeFileSync(path.join(runtime, 'cold-smoke-exit'), '', { mode: 0o600, flag: 'wx' });
      const identity = require(path.join(appRoot, 'desktop', 'mcp', 'authority-policy.cjs'));
      const deadline = performance.now() + 10000;
      const observed = new Set();
      let state, markerPresent;
      do {
        state = identity.hostState(host);
        markerPresent = fs.existsSync(marker);
        observed.add(state);
        if (state === 'dead' && !markerPresent) break;
        if (performance.now() >= deadline) break;
        await sleep(100);
      } while (true);
      assert.equal(markerPresent, false, 'cold workbench did not close normally');
      assert.equal(state, 'dead', 'cold workbench process did not exit; observed: ' + [...observed].join(','));
      console.info('AICG_COLD_CLOSE_PASS', process.arch, [...observed].join(','));
    }
  }

  const bridgeFile = path.join(appRoot, 'desktop', 'mcp', 'darwin-local-bridge.cjs');
  for (const { id } of Object.values(granted)) {
    const cleaned = spawnSync(plan.electron.path, [bridgeFile, '--delete-secret', id], {
      env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', timeout: 10000,
    });
    assert.equal(cleaned.status, 0, 'disposable registration credential cleanup failed');
  }
}

coldLaunch().then(() => {
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  for (const file of [driver, ...extraDrivers.map(name => 'desktop/' + name)]) {
    fs.unlinkSync(path.join(plan.appDirectory, file));
  }
  // An already provisioned data profile is still bound to its approved program root.
  const originalBuild = JSON.parse(fs.readFileSync(path.join(plan.appDirectory, 'integration-build.json')));
  const displaced = path.join(path.dirname(movedBundle), 'Moved After Provisioning.app');
  fs.renameSync(movedBundle, displaced);
  const newerRoot = path.join(displaced, 'Contents', 'Resources', 'app');
  const { deploymentProfile } = require(path.join(newerRoot, 'desktop/deployment-profile.cjs'));
  assert.throws(() => deploymentProfile(newerRoot, originalBuild.deploymentProfile), { code: 'DEPLOYMENT_PROFILE' });
  console.info('AICG_PROVISIONED_MOVE_PROTECTION_PASS', process.arch);
}).catch(error => {
  console.error('AICG_MAC_COLD_SMOKE_FAIL', error);
  process.exitCode = 1;
});
