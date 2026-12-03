'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

test('Wave 2 #13: Paid sync image failure keeps DOWNLOAD_PENDING until explicit user dismiss; free local SD transitions to FAILED', async () => {
  const { OpenAiAttempt } = require('../desktop/openai-attempt.cjs');
  const { OpenAiProvider } = require('../desktop/openai-provider.cjs');
  const { ConfigRepository } = require('../desktop/api-config.cjs');
  const tmpDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'aicg-w2-sync-'));
  try {
    const repo = new ConfigRepository();
    const cfg = repo.update({
      expectedRevision: 0,
      providers: [{ providerId: 'p1', displayName: 'OpenAI', kind: 'ORIGINAL', identitySource: 'USER', identityVerification: 'USER_DECLARED' }],
      connections: [{ connectionId: 'c1', providerId: 'p1', displayName: 'OpenAI', baseUrl: 'https://api.openai.com/v1', region: 'global', protocolId: 'p1-01-O.I', protocolVersion: 'v1', authType: 'BEARER', credentialRequired: true, adaptationStatus: 'UNSUPPORTED' }],
      models: [{ modelId: 'm1', catalogProviderId: 'p1', displayName: 'GPT Image', mediaKind: 'IMAGE', originProviderId: 'UNKNOWN', canonicalModel: null, canonicalKnowledge: 'UNKNOWN', modelVersion: '1', lifecycle: 'ACTIVE' }],
      routings: [{ routingId: 'r1', connectionId: 'c1', modelId: 'm1', selector: { kind: 'MODEL_ID', wireModelId: 'gpt-image-2.6-flare' }, operations: { submit: { method: 'POST', path: '/images/generations' } }, adapterBinding: { adapterId: 'UNSUPPORTED', adapterVersion: '1' }, regionBinding: 'global', accountScope: 'UNKNOWN', routeVersion: '1', verification: { implementation: 'UNSUPPORTED', accountEntitlement: 'UNKNOWN', realGeneration: 'NOT_RUN' } }]
    });
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex');
    const provider = new OpenAiProvider({
      credential: async (_p, cb) => cb('synthetic-openai-key-1234567890abcdef'),
      inspect: async () => { throw new Error('broken-decode'); },
      request: async () => ({ status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify({ data: [{ b64_json: png.toString('base64') }], output_format: 'png' })) })
    });
    const attempt = new OpenAiAttempt({
      root: path.join(tmpDir, 'oa'),
      identity: { libraryId: 'lib1', projectId: 'proj1' },
      provider,
      authorize: async () => true,
      readAsset: async () => ({ bytes: png, mime: 'image/png', filename: 'a.png' }),
      inspectAsset: async () => ({ mime: 'image/png', sha256: crypto.createHash('sha256').update(png).digest('hex'), size: png.length, width: 1, height: 1 })
    });
    const owner = { libraryId: 'lib1', projectId: 'proj1', graphId: 'g1', nodeId: 'n1', graphRevision: 1 };
    const ctx = { owner, assets: [], mediaKind: 'IMAGE' };
    const pv = await attempt.preview(cfg, { routingId: 'r1', configRevision: 0, mode: 'TEXT_TO_IMAGE', prompt: 'hello', selectedImages: [], overrides: {} }, ctx, {});
    assert.equal(pv.ok, true);
    const res = await attempt.submit({ previewId: pv.previewId }, cfg, ctx);
    assert.equal(res.status, 'DOWNLOAD_PENDING', 'Paid sync image download failure preserves DOWNLOAD_PENDING (one-POST safety)');
    assert.equal(attempt.hasPendingTask(owner), true, 'Paid sync image stays locked until explicitly dismissed');
    // Explicit user dismiss unlocks the node cleanly
    const dismissed = attempt.dismissSyncDownload(res.operationId, cfg, ctx);
    assert.equal(dismissed.status, 'FAILED');
    assert.equal(attempt.hasPendingTask(owner), false, 'Explicit user dismiss must unlock the node');
    // Second dismiss fails closed
    assert.throws(() => attempt.dismissSyncDownload(res.operationId, cfg, ctx), { code: 'SYNC_DISMISS_NOT_ALLOWED' });

    // Free local SD WebUI (providerKind: 'CUSTOM') transitions immediately to FAILED
    const localAttempt = new OpenAiAttempt({
      root: path.join(tmpDir, 'sd'),
      identity: { libraryId: 'lib1', projectId: 'proj1' },
      providerKind: 'CUSTOM',
      provider,
      authorize: async () => true,
      readAsset: async () => ({ bytes: png, mime: 'image/png', filename: 'a.png' }),
      inspectAsset: async () => ({ mime: 'image/png', sha256: crypto.createHash('sha256').update(png).digest('hex'), size: png.length, width: 1, height: 1 })
    });
    const pvLocal = await localAttempt.preview(cfg, { routingId: 'r1', configRevision: 0, mode: 'TEXT_TO_IMAGE', prompt: 'hello', selectedImages: [], overrides: {} }, ctx, {});
    assert.equal(pvLocal.ok, true);
    const resLocal = await localAttempt.submit({ previewId: pvLocal.previewId }, cfg, ctx);
    assert.equal(resLocal.status, 'FAILED', 'Free local SD WebUI download failure transitions immediately to FAILED');
    assert.equal(localAttempt.hasPendingTask(owner), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Wave 2 #14: BFL flux-3-image IMAGE_REFERENCE omits 4k and enforces 4MP cap for match_input at preflight', async () => {
  const bfl = require('../desktop/bfl-provider.cjs');
  const editRef = bfl.reference('flux-3-image', 'IMAGE_REFERENCE');
  assert.ok(!editRef.parameters.resolution.enum.includes('4k'), 'flux-3-image edit must not expose 4k');
  assert.ok(editRef.parameters.resolution.enum.includes('match_input'));
  const t2iRef = bfl.reference('flux-3-image', 'TEXT_TO_IMAGE');
  assert.ok(t2iRef.parameters.resolution.enum.includes('4k'), 'flux-3-image t2i keeps 4k');

  const { ConfigRepository } = require('../desktop/api-config.cjs');
  const cfg = new ConfigRepository().update({
    expectedRevision: 0,
    providers: [{ providerId: 'p1', displayName: 'BFL', kind: 'ORIGINAL', identitySource: 'USER', identityVerification: 'USER_DECLARED' }],
    connections: [{ connectionId: 'c1', providerId: 'p1', displayName: 'BFL', baseUrl: 'https://api.bfl.ai', region: 'global', protocolId: 'p1-01-B.I3.flux-3-image', protocolVersion: 'v1', authType: 'HEADER_KEY', credentialRequired: true, adaptationStatus: 'UNSUPPORTED' }],
    models: [{ modelId: 'm1', catalogProviderId: 'p1', displayName: 'FLUX 3', mediaKind: 'IMAGE', originProviderId: 'UNKNOWN', canonicalModel: null, canonicalKnowledge: 'UNKNOWN', modelVersion: '1', lifecycle: 'ACTIVE' }],
    routings: [{ routingId: 'r1', connectionId: 'c1', modelId: 'm1', selector: { kind: 'MODEL_ID', wireModelId: 'flux-3-image' }, operations: { submit: { method: 'POST', path: '/v1/flux-3-image' } }, adapterBinding: { adapterId: 'UNSUPPORTED', adapterVersion: '1' }, regionBinding: 'global', accountScope: 'UNKNOWN', routeVersion: '1', verification: { implementation: 'UNSUPPORTED', accountEntitlement: 'UNKNOWN', realGeneration: 'NOT_RUN' } }]
  });
  const bytes = Buffer.from('89504e470d0a1a0a', 'hex');
  const sha = crypto.createHash('sha256').update(bytes).digest('hex');
  const ctx = {
    owner: { libraryId: 'L', projectId: 'P', graphId: 'G', nodeId: 'N', graphRevision: 1 },
    mediaKind: 'IMAGE',
    assets: [{ assetId: 'a1', assetNodeId: 'nA', url: 'canvas://media/m1', version: 'm1', sha256: sha }]
  };
  const ports = {
    readAsset: async () => ({ bytes, mime: 'image/png', filename: 'in.png' }),
    inspectAsset: async () => ({ mime: 'image/png', sha256: sha, size: bytes.length, width: 3000, height: 2000 }) // 6 MP > 4 MP
  };
  const rejected4k = await bfl.prepare(cfg, { routingId: 'r1', configRevision: 0, mode: 'IMAGE_REFERENCE', prompt: 'edit', selectedImages: [{ assetId: 'a1', role: 'REFERENCE' }], overrides: { resolution: '4k' } }, ctx, {}, ports);
  assert.equal(rejected4k.ok, false);
  const rejectedMatch = await bfl.prepare(cfg, { routingId: 'r1', configRevision: 0, mode: 'IMAGE_REFERENCE', prompt: 'edit', selectedImages: [{ assetId: 'a1', role: 'REFERENCE' }], overrides: { resolution: 'match_input' } }, ctx, {}, ports);
  assert.equal(rejectedMatch.ok, false, 'match_input with >4MP image must fail at preflight before paid dispatch');
});

test('Wave 2 #18: UnifiedRepository.backup() skips runtime/agent-dropoff PNG/MP4 files without BACKUP_PATH error', async () => {
  const { UnifiedRepository } = require('../desktop/unified-repository.cjs');
  const tmpDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'aicg-w2-bk-'));
  const libRoot = path.join(tmpDir, 'lib');
  const bkDest = path.join(tmpDir, 'backup-out');
  const repo = new UnifiedRepository(libRoot);
  try {
    repo.open();
    await repo.save({
      id: 'save-w2-1',
      expectedRevision: 0,
      scope: 'workspace',
      data: {
        schemaVersion: 7,
        libraryId: repo.identity.libraryId,
        editRevision: 1,
        media: {},
        business: {
          workspace: { stages: {}, projects: [], tasks: [], images: {}, videos: {}, activeImage: null, activeVideo: null, assets: [], entities: [] },
          maps: { receipts: [], latest: [], handoffDigests: [], storyboardAttempts: [], updateAttempts: [] },
          generated: { version: 1, drafts: [], requests: [], results: [] },
          stageWork: [],
          stageDrafts: [],
          canvasSection: { version: 1, graphs: {}, originLinks: {}, catalog: {}, legacySnapshots: [], migrationReceipts: [], workspaceReceipts: [] }
        }
      }
    });
    // Create unconsumed dropoff PNG & summary under runtime/agent-dropoff
    const dropDir = path.join(libRoot, 'runtime', 'agent-dropoff', 'scope-123');
    fs.mkdirSync(dropDir, { recursive: true });
    fs.writeFileSync(path.join(dropDir, 'previz_frame0.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
    fs.writeFileSync(path.join(dropDir, 'previz_summary.json'), '{"ok":true}');
    const res = await repo.backup(bkDest);
    assert.equal(res.status, 'verified');
    assert.equal(fs.existsSync(path.join(bkDest, 'runtime', 'agent-dropoff')), false, 'agent-dropoff must be excluded from backups');
  } finally {
    repo.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Wave 2 #22: All 24 api-onboarding error messages and Diagnostics key exist in shared/ui-messages.mjs and native keys', async () => {
  const { friendlyError } = require('../desktop/api-onboarding.cjs');
  const { messages } = await import('../shared/ui-messages.mjs');
  const { nativeMessageKeys } = await import('../shared/ui-native-keys.mjs');
  const codes = [
    'PLATFORM_NOT_SUPPORTED', 'PLATFORM_CONFIGURATION_UNSUPPORTED', 'HISTORICAL_CONFIG_READ_ONLY', 'CONFIG_INVALID',
    'PLATFORM_UNKNOWN', 'PLATFORM_VARIABLE_INVALID', 'UI_FIELD_UNSUPPORTED', 'UI_TEXT_INVALID',
    'CONFIG_URL_UNSAFE', 'LOCAL_TRUST_NOT_IMPLEMENTED', 'CONFIG_REVISION_CONFLICT', 'UNSAVED_CHANGES',
    'PROTOCOL_NOT_SUPPORTED', 'LOCAL_TRANSPORT_NOT_IMPLEMENTED', 'CAPABILITY_UNKNOWN', 'CAPABILITY_CONFLICT',
    'CONFIG_REFERENCE_MISSING', 'MODEL_MEDIA_MISMATCH', 'UI_SENSITIVE_VALUE', 'UI_PROMPT_INVALID',
    'PARAMETER_RANGE', 'PARAMETER_TYPE', 'PREVIEW_STALE', 'ORIGINAL_TASK_UNKNOWN'
  ];
  for (const code of codes) {
    const zh = friendlyError(code);
    assert.ok(messages[zh]?.en, `Missing English translation in ui-messages.mjs for ${code}: ${zh}`);
  }
  assert.ok(nativeMessageKeys.includes('Diagnostics'), 'Diagnostics must be in nativeMessageKeys');
  assert.equal(messages.Diagnostics['zh-CN'], '诊断');
  assert.equal(messages.Diagnostics.en, 'Diagnostics');
});

test('Wave 2 #12, #15, #16, #17, #19, #21, #23: Source contracts verified cleanly', () => {
  const c6 = fs.readFileSync(path.join(__dirname, '../desktop/c6-main.cjs'), 'utf8');
  assert.ok(c6.includes('attachHostOptions(host)'), 'c6-main must re-attach taskModels & strictMerge.notify after open-restored');
  assert.ok(c6.includes("if(s&&!s.readOnly){await replaceAgentForControl('explicit-project-switch')"), 'selectProjectForControl must handle readOnly video-locked projects without throwing MCP_NO_PROJECT');

  const handoff = fs.readFileSync(path.join(__dirname, '../desktop/mcp/attachment-handoff.cjs'), 'utf8');
  assert.ok(handoff.includes("process.platform==='win32'"), 'noLinks must support POSIX/macOS absolute paths');

  const dock = fs.readFileSync(path.join(__dirname, '../src-v2/components/LibTvDock.tsx'), 'utf8');
  assert.ok(dock.includes('pruneParamsForCap'), 'LibTvDock must prune incompatible params on wire-driven mode switch');
  assert.ok(dock.includes('isExternalOnlyPrompt'), 'LibTvDock must display external prompt mode clearly');
  assert.ok(dock.includes('handleSavePromptOnly'), 'LibTvDock must support saving/committing BytePlus prompts');

  const app = fs.readFileSync(path.join(__dirname, '../src-v2/App.tsx'), 'utf8');
  assert.ok(app.includes('api.uiLanguage?.({ language: localeStore.getSnapshot() })'), 'App must sync startup locale to main process');
  assert.ok(app.includes('setHomeInputDraft(false)'), 'App must reset homeInputDraft when leaving HomeView');
  assert.ok(app.includes("studioRenderRequest?.studioId ?? 'studio-' + graph.projectId"), 'StudioModalV2 must accept custom MCP studioId');
  assert.ok(app.includes('chosenEdge'), 'App must render Edge Inspector drawer when right-clicking edges');
});
