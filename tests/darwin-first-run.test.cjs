'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resolveLocalBuild } = require('../desktop/deployment-profile.cjs');
const build = { macosLocalInstall: 1, codeRoot: '.', runtimeRoot: 'runtime', offlineOnly: true,
  supplierAPIEnabled: false, formalDataEnabled: false, engineeringRealAPITestsApproved: false };
test('Mac first launch creates a new profile once and preserves the installation binding', () => {
  const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'aicg-first-run-'));
  const base = path.join(home, 'Applications', 'AICG Workbench.app', 'Contents', 'Resources', 'app');
  fs.mkdirSync(base, { recursive: true });
  const profilePath = path.join(home, 'Library', 'Application Support', 'AICG Workbench');
  assert.throws(() => resolveLocalBuild(base, build, home), { code: 'DEPLOYMENT_PROFILE' });
  assert.equal(fs.existsSync(profilePath), false);
  const cfg = resolveLocalBuild(base, build, home, true);
  assert.equal(cfg.installedProfile.executionMode, 'local-only');
  assert.equal(cfg.installedProfile.root, profilePath);
  assert.equal(cfg.runtimeRoot, path.join(profilePath, 'agent-runtime'));
  assert.equal(cfg.codeRoot, base);
  assert.deepEqual(resolveLocalBuild(base, build, home, true), cfg);
  assert.throws(() => resolveLocalBuild(base.replace('Applications', 'Moved'), build, home, true), { code: 'DEPLOYMENT_PROFILE' });
  assert.throws(() => resolveLocalBuild(base, { ...build, supplierAPIEnabled: true }, home, true), { code: 'DEPLOYMENT_PROFILE' });
  assert.deepEqual(fs.readdirSync(base), []);
});
test('Mac initialization refuses to adopt an existing unmarked directory', () => {
  const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'aicg-existing-'));
  const root = path.join(home, 'Library', 'Application Support', 'AICG Workbench');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'existing.txt'), 'preserve this');
  assert.throws(() => resolveLocalBuild(path.join(home, 'AICG.app','Contents','Resources','app'), build, home, true), { code: 'DEPLOYMENT_PROFILE' });
  assert.deepEqual(fs.readdirSync(root), ['existing.txt']);
});

test('local bundle proof protects the complete app and keeps the policy hash pinned', () => {
  const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'aicg-proof-'));
  const bundle = path.join(home,'Applications','AICG Workbench.app');
  const base = path.join(bundle,'Contents','Resources','app'), review = path.join(base,'review');
  fs.mkdirSync(review,{recursive:true});
  const { loadProtection, effectiveRoots, PORTABLE_PROOF_SHA } = require('../desktop/c6-protected-sources.cjs');
  const policy = path.join(review,'PORTABLE-PROTECTION.json');
  fs.copyFileSync(path.join(__dirname,'../review/PORTABLE-PROTECTION.json'), policy);
  fs.writeFileSync(path.join(review,'SOURCE-BEFORE.json'),JSON.stringify({
    version:3,policy:'review/PORTABLE-PROTECTION.json',policySha256:PORTABLE_PROOF_SHA,additionalProtectedRoots:['.'],
  }));
  const profile = resolveLocalBuild(base, build, home, true).installedProfile;
  const roots = effectiveRoots(loadProtection(base,profile));
  assert.ok(roots.includes(bundle) || roots.includes(bundle.toLowerCase()));
  fs.appendFileSync(policy,'changed');
  assert.throws(()=>loadProtection(base,profile),{code:'C6_PROTECTED_SOURCES'});
});


test('Mac user-native bundle uses the Windows confirmation profile and reopens valid owned data', () => {
  const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'aicg-native-first-run-'));
  const base = path.join(home, 'Applications', 'AICG Workbench.app', 'Contents', 'Resources', 'app');
  fs.mkdirSync(base, { recursive: true });
  const previous = resolveLocalBuild(base, build, home, true);
  const { localBundleBuild } = require('../tools/macos-app-layout.cjs');
  const native = { ...build, offlineOnly: false, supplierAPIEnabled: true, distributionExecution: {
    version: 1, mode: 'user-native', requiresNativeGenerationConfirmation: true, realProviderTested: false } };
  assert.deepEqual(native.distributionExecution, { version: 1, mode: 'user-native',
    requiresNativeGenerationConfirmation: true, realProviderTested: false });
  const installed = resolveLocalBuild(base, native, home, true);
  assert.equal(installed.installedProfile.executionMode, 'user-native');
  assert.deepEqual(localBundleBuild('user-native'), native);
  assert.equal(installed.installedProfile.supplierAPIEnabled, true);
  assert.equal(installed.installedProfile.dataId, previous.installedProfile.dataId);
  assert.deepEqual(resolveLocalBuild(base, native, home), installed);
  for (const bad of [
    { ...native, offlineOnly: true }, { ...native, supplierAPIEnabled: false },
    { ...native, distributionExecution: undefined },
    { ...native, distributionExecution: { ...native.distributionExecution, requiresNativeGenerationConfirmation: false } },
    { ...native, engineeringRealAPITestsApproved: true }, { ...native, formalDataEnabled: true },
    { ...native, ownerTestIsolation: {} }, { ...native, deploymentProfile: {} },
  ]) assert.throws(() => resolveLocalBuild(base, bad, home, true), { code: 'DEPLOYMENT_PROFILE' });
  assert.throws(() => localBundleBuild('unexpected'), { code: 'DEPLOYMENT_PROFILE' });
  assert.deepEqual(fs.readdirSync(base), []);
});

test('Mac user-native BytePlus checks approved decoder dependencies before an attempt', t => {
  const metadata = require('../integration-build.json');
  const { assertMediaDependencies } = require('../desktop/byteplus-contract-host.cjs');
  const tool = require('../desktop/external-tools.cjs');
  const prior = { ...metadata };
  const seen = [];
  const missing = Object.assign(Error('synthetic ffprobe unavailable'), { code: 'DEPENDENCY_MISSING' });
  t.mock.method(tool, 'resolveTool', name => {
    seen.push(name);
    if (name === 'ffprobe') throw missing;
  });
  try {
    Object.assign(metadata, build);
    assert.doesNotThrow(assertMediaDependencies);
    assert.deepEqual(seen, []);
    Object.assign(metadata, build, { offlineOnly: false, supplierAPIEnabled: true });
    assert.throws(assertMediaDependencies, missing);
    assert.deepEqual(seen, ['ffmpeg', 'ffprobe']);
  } finally {
    for (const key of Object.keys(metadata)) if (!Object.hasOwn(prior, key)) delete metadata[key];
    Object.assign(metadata, prior);
  }
});

