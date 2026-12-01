'use strict';
// C7 normalized sharded SQLite storage engine.
// Eliminates monolithic JSON.stringify(library) so a single canvas scales past 512 MiB
// without hitting V8's string limit, while preserving full ACID commits, per-row SHA-256
// integrity, Dirty-Row incremental writes, and existing studio_pose_* tables.
const crypto = require('node:crypto');
const { hash, error } = require('./media.cjs');

const C7_FORMAT = 'AICG-UNIFIED-C7';
const C7_IDENTITY_VERSION = 2;

const C7_TABLES = Object.freeze({
  library_meta: ['id', 'format_version', 'revision', 'edit_revision', 'active_project_id', 'workspace_json', 'sha'],
  projects: ['project_id', 'graph_id', 'name', 'revision', 'topology_revision', 'layout_revision', 'meta_json', 'sha'],
  graph_nodes: ['project_id', 'node_id', 'ord', 'kind', 'payload_json', 'sha'],
  graph_edges: ['project_id', 'edge_id', 'ord', 'payload_json', 'sha'],
  graph_texts: ['project_id', 'text_version_id', 'payload_json', 'sha'],
  graph_media: ['project_id', 'media_version_id', 'sha256', 'payload_json', 'sha'],
  graph_runs_results: ['project_id', 'item_kind', 'item_id', 'ord', 'payload_json', 'sha'],
  graph_operations: ['project_id', 'command_id', 'ord', 'payload_json', 'sha'],
  graph_audit: ['project_id', 'ord', 'audit_id', 'payload_json', 'sha'],
  media_blobs: ['sha256', 'size', 'mime', 'sha'],
  canvas_origin_links: ['project_id', 'node_id', 'payload_json', 'sha'],
  canvas_catalog: ['asset_id', 'payload_json', 'sha'],
  workspace_entries: ['section', 'entry_key', 'ord', 'payload_json', 'sha'],
  studio_scenes: ['project_id', 'studio_id', 'version', 'revision', 'scene_json', 'sha'],
  studio_receipts: ['project_id', 'studio_id', 'request_id', 'seq', 'request_hash', 'kind', 'compacted', 'payload_json', 'sha'],
  save_commits: ['revision', 'digest', 'summary_json', 'at'],
  save_bindings: ['id', 'digest'],
  save_operations: ['id', 'digest', 'revision', 'payload']
});

function canonicalRow(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canonicalRow).join(',') + ']';
  return '{' + Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ':' + canonicalRow(v[k])).join(',') + '}';
}

function updateHashJson(h, tag, value) {
  h.update(tag);
  h.update('\0');
  h.update(canonicalRow(value));
  h.update('\n');
}

function computeStreamingGraphDigest(g) {
  const h = crypto.createHash('sha256');
  updateHashJson(h, 'graph:header', {
    schemaVersion: g.schemaVersion,
    commandVersion: g.commandVersion,
    mediaSchemaVersion: g.mediaSchemaVersion,
    migrationVersion: g.migrationVersion,
    projectId: g.projectId,
    graphId: g.graphId,
    name: g.name,
    revision: g.revision,
    topologyRevision: g.topologyRevision,
    layoutRevision: g.layoutRevision,
    numbering: g.numbering,
    sequence: g.sequence,
    tombstones: g.tombstones
  });
  for (let i = 0; i < (g.nodes?.length ?? 0); i++) updateHashJson(h, 'node:' + i, g.nodes[i]);
  for (let i = 0; i < (g.edges?.length ?? 0); i++) updateHashJson(h, 'edge:' + i, g.edges[i]);
  for (const k of Object.keys(g.textVersions ?? {}).sort()) updateHashJson(h, 'text:' + k, g.textVersions[k]);
  for (const k of Object.keys(g.mediaVersions ?? {}).sort()) updateHashJson(h, 'media:' + k, g.mediaVersions[k]);
  for (const k of Object.keys(g.runs ?? {}).sort()) updateHashJson(h, 'run:' + k, g.runs[k]);
  for (const k of Object.keys(g.results ?? {}).sort()) updateHashJson(h, 'result:' + k, g.results[k]);
  for (const k of Object.keys(g.reviews ?? {}).sort()) updateHashJson(h, 'review:' + k, g.reviews[k]);
  for (let i = 0; i < (g.reviewHistory?.length ?? 0); i++) updateHashJson(h, 'reviewHistory:' + i, g.reviewHistory[i]);
  for (const k of Object.keys(g.operations ?? {}).sort()) updateHashJson(h, 'op:' + k, g.operations[k]);
  for (let i = 0; i < (g.audit?.length ?? 0); i++) updateHashJson(h, 'audit:' + i, g.audit[i]);
  return h.digest('hex');
}

function computeStreamingLibraryDigest(data, extra = null) {
  const h = crypto.createHash('sha256');
  updateHashJson(h, 'lib:meta', {
    schemaVersion: data.schemaVersion,
    libraryId: data.libraryId,
    editRevision: data.editRevision,
    extra: extra ?? null
  });
  for (const k of Object.keys(data.media ?? {}).sort()) updateHashJson(h, 'mediaBlob:' + k, data.media[k]);
  const b = data.business ?? {}, w = b.workspace ?? {}, sec = b.canvasSection ?? {};
  updateHashJson(h, 'business:scalars', {
    activeImage: w.activeImage ?? null,
    activeVideo: w.activeVideo ?? null,
    maps: b.maps,
    generated: b.generated,
    stageWork: b.stageWork,
    stageDrafts: b.stageDrafts,
    ui: b.ui ?? null,
    canvasSectionVersion: sec.version
  });
  for (let i = 0; i < (w.projects?.length ?? 0); i++) updateHashJson(h, 'w:project:' + i, w.projects[i]);
  for (let i = 0; i < (w.tasks?.length ?? 0); i++) updateHashJson(h, 'w:task:' + i, w.tasks[i]);
  for (let i = 0; i < (w.assets?.length ?? 0); i++) updateHashJson(h, 'w:asset:' + i, w.assets[i]);
  for (let i = 0; i < (w.entities?.length ?? 0); i++) updateHashJson(h, 'w:entity:' + i, w.entities[i]);
  for (const k of Object.keys(w.stages ?? {}).sort()) updateHashJson(h, 'w:stage:' + k, w.stages[k]);
  for (const k of Object.keys(w.images ?? {}).sort()) updateHashJson(h, 'w:image:' + k, w.images[k]);
  for (const k of Object.keys(w.videos ?? {}).sort()) updateHashJson(h, 'w:video:' + k, w.videos[k]);
  for (const pid of Object.keys(w.canvasStudios ?? {}).sort()) {
    for (const sid of Object.keys(w.canvasStudios[pid] ?? {}).sort()) {
      updateHashJson(h, `studio:${pid}:${sid}`, w.canvasStudios[pid][sid]);
    }
  }
  for (let i = 0; i < (w.canvasStudioReceipts?.length ?? 0); i++) updateHashJson(h, 'studioReceipt:' + i, w.canvasStudioReceipts[i]);
  for (const pid of Object.keys(sec.graphs ?? {}).sort()) {
    h.update('graph:' + pid + ':' + computeStreamingGraphDigest(sec.graphs[pid]) + '\n');
  }
  for (const pid of Object.keys(sec.originLinks ?? {}).sort()) {
    for (const nid of Object.keys(sec.originLinks[pid] ?? {}).sort()) {
      updateHashJson(h, `origin:${pid}:${nid}`, sec.originLinks[pid][nid]);
    }
  }
  for (const aid of Object.keys(sec.catalog ?? {}).sort()) updateHashJson(h, 'catalog:' + aid, sec.catalog[aid]);
  for (let i = 0; i < (sec.legacySnapshots?.length ?? 0); i++) updateHashJson(h, 'legacySnap:' + i, sec.legacySnapshots[i]);
  for (let i = 0; i < (sec.migrationReceipts?.length ?? 0); i++) updateHashJson(h, 'migReceipt:' + i, sec.migrationReceipts[i]);
  for (let i = 0; i < (sec.workspaceReceipts?.length ?? 0); i++) updateHashJson(h, 'wsReceipt:' + i, sec.workspaceReceipts[i]);
  return h.digest('hex');
}

function createC7Tables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS library_meta(
      id TEXT PRIMARY KEY,
      format_version INTEGER NOT NULL,
      revision INTEGER NOT NULL,
      edit_revision INTEGER NOT NULL,
      active_project_id TEXT,
      workspace_json TEXT NOT NULL,
      sha TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS projects(
      project_id TEXT PRIMARY KEY,
      graph_id TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      revision INTEGER NOT NULL,
      topology_revision INTEGER NOT NULL,
      layout_revision INTEGER NOT NULL,
      meta_json TEXT NOT NULL,
      sha TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS graph_nodes(
      project_id TEXT NOT NULL,
      node_id TEXT NOT NULL,
      ord INTEGER NOT NULL,
      kind TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      sha TEXT NOT NULL,
      PRIMARY KEY(project_id, node_id)
    );
    CREATE TABLE IF NOT EXISTS graph_edges(
      project_id TEXT NOT NULL,
      edge_id TEXT NOT NULL,
      ord INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      sha TEXT NOT NULL,
      PRIMARY KEY(project_id, edge_id)
    );
    CREATE TABLE IF NOT EXISTS graph_texts(
      project_id TEXT NOT NULL,
      text_version_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      sha TEXT NOT NULL,
      PRIMARY KEY(project_id, text_version_id)
    );
    CREATE TABLE IF NOT EXISTS graph_media(
      project_id TEXT NOT NULL,
      media_version_id TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      sha TEXT NOT NULL,
      PRIMARY KEY(project_id, media_version_id)
    );
    CREATE TABLE IF NOT EXISTS graph_runs_results(
      project_id TEXT NOT NULL,
      item_kind TEXT NOT NULL,
      item_id TEXT NOT NULL,
      ord INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      sha TEXT NOT NULL,
      PRIMARY KEY(project_id, item_kind, item_id)
    );
    CREATE TABLE IF NOT EXISTS graph_operations(
      project_id TEXT NOT NULL,
      command_id TEXT NOT NULL,
      ord INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      sha TEXT NOT NULL,
      PRIMARY KEY(project_id, command_id)
    );
    CREATE TABLE IF NOT EXISTS graph_audit(
      project_id TEXT NOT NULL,
      ord INTEGER NOT NULL,
      audit_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      sha TEXT NOT NULL,
      PRIMARY KEY(project_id, ord)
    );
    CREATE TABLE IF NOT EXISTS media_blobs(
      sha256 TEXT PRIMARY KEY,
      size INTEGER NOT NULL,
      mime TEXT NOT NULL,
      sha TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS canvas_origin_links(
      project_id TEXT NOT NULL,
      node_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      sha TEXT NOT NULL,
      PRIMARY KEY(project_id, node_id)
    );
    CREATE TABLE IF NOT EXISTS canvas_catalog(
      asset_id TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      sha TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workspace_entries(
      section TEXT NOT NULL,
      entry_key TEXT NOT NULL,
      ord INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      sha TEXT NOT NULL,
      PRIMARY KEY(section, entry_key)
    );
    CREATE TABLE IF NOT EXISTS studio_scenes(
      project_id TEXT NOT NULL,
      studio_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      revision INTEGER NOT NULL,
      scene_json TEXT NOT NULL,
      sha TEXT NOT NULL,
      PRIMARY KEY(project_id, studio_id)
    );
    CREATE TABLE IF NOT EXISTS studio_receipts(
      project_id TEXT NOT NULL,
      studio_id TEXT NOT NULL,
      request_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      request_hash TEXT NOT NULL,
      kind TEXT NOT NULL,
      compacted INTEGER NOT NULL DEFAULT 0,
      payload_json TEXT NOT NULL,
      sha TEXT NOT NULL,
      PRIMARY KEY(project_id, studio_id, request_id)
    );
    CREATE TABLE IF NOT EXISTS save_commits(
      revision INTEGER PRIMARY KEY,
      digest TEXT NOT NULL,
      summary_json TEXT NOT NULL,
      at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS save_bindings(id TEXT PRIMARY KEY, digest TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS save_operations(id TEXT PRIMARY KEY, digest TEXT NOT NULL, revision INTEGER NOT NULL, payload TEXT NOT NULL);
  `);
}

function verifyC7Schema(db, expectedLibraryId) {
  for (const [table, columns] of Object.entries(C7_TABLES)) {
    const actual = db.prepare('PRAGMA table_info(' + table + ')').all().map(r => r.name);
    if (JSON.stringify(actual) !== JSON.stringify(columns)) {
      throw error('LIBRARY_SCHEMA', '既有整合庫缺表或結構不支援；沒有修補原件');
    }
  }
  const rows = db.prepare('SELECT * FROM library_meta').all();
  if (rows.length !== 1 || rows[0].id !== expectedLibraryId || rows[0].format_version !== 7 || !Number.isSafeInteger(rows[0].revision) || rows[0].revision < 0) {
    throw error('LIBRARY_IDENTITY', '既有整合庫身份／版本不符');
  }
  if (rows[0].revision > 0 && !db.prepare('SELECT revision FROM save_commits WHERE revision=?').get(rows[0].revision)) {
    throw error('LIBRARY_CORRUPT', '既有整合庫缺目前保存快照');
  }
  return rows[0];
}

function initEmptyC7(db, libraryId) {
  createC7Tables(db);
  const wsShell = JSON.stringify({});
  db.prepare('INSERT INTO library_meta VALUES(?,?,?,?,?,?,?)').run(libraryId, 7, 0, 0, null, wsShell, hash(wsShell));
}

function parseVerifiedRow(jsonStr, expectedSha, rowHashes, rowKey) {
  if (hash(jsonStr) !== expectedSha) throw error('LIBRARY_HASH', '保存快照分表列摘要不符');
  if (rowHashes && rowKey) rowHashes.set(rowKey, expectedSha);
  return JSON.parse(jsonStr);
}

function loadC7(db, identity) {
  const meta = verifyC7Schema(db, identity.libraryId);
  if (meta.revision === 0) return { revision: 0, data: null, rowHashes: new Map(), at: null };
  const commitRow = db.prepare('SELECT * FROM save_commits WHERE revision=?').get(meta.revision);
  if (!commitRow) throw error('LIBRARY_CORRUPT', '既有整合庫缺目前保存快照');

  const rowHashes = new Map();
  const shell = parseVerifiedRow(meta.workspace_json, meta.sha, rowHashes, 'library_meta\0' + meta.id);

  const media = {};
  for (const r of db.prepare('SELECT * FROM media_blobs').all()) {
    const obj = { sha256: r.sha256, size: r.size, mime: r.mime };
    const expected = hash(JSON.stringify(obj));
    if (r.sha !== expected) throw error('LIBRARY_HASH', '媒體清單分表摘要不符');
    rowHashes.set('media_blobs\0' + r.sha256, r.sha);
    media[r.sha256] = obj;
  }

  const wsProjects = [], wsTasks = [], wsAssets = [], wsEntities = [];
  const wsStages = {}, wsImages = {}, wsVideos = {};
  const legacySnapshots = [], migrationReceipts = [], workspaceReceipts = [];
  const maps = { receipts: [], latest: [], handoffDigests: [], storyboardAttempts: [], updateAttempts: [] };
  const generated = { version: 1, drafts: [], requests: [], results: [] };
  const stageWork = [], stageDrafts = [];
  let hasCanvasStudios = false, hasCanvasStudioReceipts = false;

  for (const r of db.prepare('SELECT * FROM workspace_entries ORDER BY section ASC, ord ASC, entry_key ASC').all()) {
    const val = parseVerifiedRow(r.payload_json, r.sha);
    rowHashes.set(`workspace_entries\0${r.section}\0${r.entry_key}`, hash(r.ord + ':' + r.sha));
    switch (r.section) {
      case 'project': wsProjects.push(val); break;
      case 'task': wsTasks.push(val); break;
      case 'asset': wsAssets.push(val); break;
      case 'entity': wsEntities.push(val); break;
      case 'stage': wsStages[r.entry_key] = val; break;
      case 'image': wsImages[r.entry_key] = val; break;
      case 'video': wsVideos[r.entry_key] = val; break;
      case 'legacySnapshot': legacySnapshots.push(val); break;
      case 'migrationReceipt': migrationReceipts.push(val); break;
      case 'workspaceReceipt': workspaceReceipts.push(val); break;
      case 'stageWork': stageWork.push(val); break;
      case 'stageDraft': stageDrafts.push(val); break;
      case 'maps': maps[r.entry_key] = val; break;
      case 'generated': generated[r.entry_key] = val; break;
      default: break;
    }
  }

  const catalog = {};
  for (const r of db.prepare('SELECT * FROM canvas_catalog').all()) {
    catalog[r.asset_id] = parseVerifiedRow(r.payload_json, r.sha, rowHashes, 'canvas_catalog\0' + r.asset_id);
  }

  const originLinks = {};
  for (const r of db.prepare('SELECT * FROM canvas_origin_links').all()) {
    originLinks[r.project_id] ??= {};
    originLinks[r.project_id][r.node_id] = parseVerifiedRow(r.payload_json, r.sha, rowHashes, `canvas_origin_links\0${r.project_id}\0${r.node_id}`);
  }

  const graphs = {};
  for (const p of db.prepare('SELECT * FROM projects').all()) {
    const pmeta = parseVerifiedRow(p.meta_json, p.sha);
    rowHashes.set('projects\0' + p.project_id, hash(JSON.stringify([p.graph_id, p.name, p.revision, p.topology_revision, p.layout_revision, p.sha])));
    const g = {
      schemaVersion: pmeta.schemaVersion ?? 2,
      migrationVersion: pmeta.migrationVersion ?? 1,
      numbering: pmeta.numbering,
      runs: {},
      results: {},
      reviews: {},
      reviewHistory: [],
      operations: {},
      audit: [],
      commandVersion: pmeta.commandVersion ?? 1,
      mediaSchemaVersion: pmeta.mediaSchemaVersion ?? 1,
      projectId: p.project_id,
      graphId: p.graph_id,
      name: p.name,
      revision: p.revision,
      topologyRevision: p.topology_revision,
      layoutRevision: p.layout_revision,
      nodes: [],
      edges: [],
      textVersions: {},
      mediaVersions: {},
      sequence: pmeta.sequence,
      tombstones: pmeta.tombstones
    };
    graphs[p.project_id] = g;
    originLinks[p.project_id] ??= {};
  }

  for (const r of db.prepare('SELECT * FROM graph_nodes ORDER BY project_id ASC, ord ASC').all()) {
    const g = graphs[r.project_id];
    if (!g) throw error('LIBRARY_CORRUPT', '畫布節點缺少所屬項目');
    g.nodes.push(parseVerifiedRow(r.payload_json, r.sha));
    rowHashes.set(`graph_nodes\0${r.project_id}\0${r.node_id}`, hash(r.ord + ':' + r.sha));
  }
  for (const r of db.prepare('SELECT * FROM graph_edges ORDER BY project_id ASC, ord ASC').all()) {
    const g = graphs[r.project_id];
    if (!g) throw error('LIBRARY_CORRUPT', '畫布連線缺少所屬項目');
    g.edges.push(parseVerifiedRow(r.payload_json, r.sha));
    rowHashes.set(`graph_edges\0${r.project_id}\0${r.edge_id}`, hash(r.ord + ':' + r.sha));
  }
  for (const r of db.prepare('SELECT * FROM graph_texts').all()) {
    const g = graphs[r.project_id];
    if (!g) throw error('LIBRARY_CORRUPT', '畫布文字版本缺少所屬項目');
    g.textVersions[r.text_version_id] = parseVerifiedRow(r.payload_json, r.sha, rowHashes, `graph_texts\0${r.project_id}\0${r.text_version_id}`);
  }
  for (const r of db.prepare('SELECT * FROM graph_media').all()) {
    const g = graphs[r.project_id];
    if (!g) throw error('LIBRARY_CORRUPT', '畫布媒體版本缺少所屬項目');
    g.mediaVersions[r.media_version_id] = parseVerifiedRow(r.payload_json, r.sha, rowHashes, `graph_media\0${r.project_id}\0${r.media_version_id}`);
  }
  for (const r of db.prepare('SELECT * FROM graph_runs_results ORDER BY project_id ASC, item_kind ASC, ord ASC').all()) {
    const g = graphs[r.project_id];
    if (!g) throw error('LIBRARY_CORRUPT', '畫布執行記錄缺少所屬項目');
    const v = parseVerifiedRow(r.payload_json, r.sha, rowHashes, `graph_runs_results\0${r.project_id}\0${r.item_kind}\0${r.item_id}`);
    if (r.item_kind === 'run') g.runs[r.item_id] = v;
    else if (r.item_kind === 'result') g.results[r.item_id] = v;
    else if (r.item_kind === 'review') g.reviews[r.item_id] = v;
    else if (r.item_kind === 'reviewHistory') g.reviewHistory.push(v);
  }
  for (const r of db.prepare('SELECT * FROM graph_operations ORDER BY project_id ASC, ord ASC').all()) {
    const g = graphs[r.project_id];
    if (!g) throw error('LIBRARY_CORRUPT', '畫布操作記錄缺少所屬項目');
    g.operations[r.command_id] = parseVerifiedRow(r.payload_json, r.sha);
    rowHashes.set(`graph_operations\0${r.project_id}\0${r.command_id}`, hash(r.ord + ':' + r.sha));
  }
  for (const r of db.prepare('SELECT * FROM graph_audit ORDER BY project_id ASC, ord ASC').all()) {
    const g = graphs[r.project_id];
    if (!g) throw error('LIBRARY_CORRUPT', '畫布審計記錄缺少所屬項目');
    g.audit.push(parseVerifiedRow(r.payload_json, r.sha, rowHashes, `graph_audit\0${r.project_id}\0${r.ord}`));
  }

  const canvasStudios = {};
  for (const r of db.prepare('SELECT * FROM studio_scenes').all()) {
    hasCanvasStudios = true;
    canvasStudios[r.project_id] ??= {};
    canvasStudios[r.project_id][r.studio_id] = parseVerifiedRow(r.scene_json, r.sha, rowHashes, `studio_scenes\0${r.project_id}\0${r.studio_id}`);
  }
  const canvasStudioReceipts = [];
  for (const r of db.prepare('SELECT * FROM studio_receipts ORDER BY seq ASC').all()) {
    hasCanvasStudioReceipts = true;
    canvasStudioReceipts.push(parseVerifiedRow(r.payload_json, r.sha));
    rowHashes.set(`studio_receipts\0${r.project_id}\0${r.studio_id}\0${r.request_id}`, hash(r.seq + ':' + r.sha));
  }

  const workspace = {
    stages: wsStages,
    projects: wsProjects,
    tasks: wsTasks,
    images: wsImages,
    videos: wsVideos,
    activeImage: shell.activeImage ?? null,
    activeVideo: shell.activeVideo ?? null,
    assets: wsAssets,
    entities: wsEntities
  };
  if (hasCanvasStudios || shell.hasCanvasStudios) workspace.canvasStudios = canvasStudios;
  if (hasCanvasStudioReceipts || shell.hasCanvasStudioReceipts) workspace.canvasStudioReceipts = canvasStudioReceipts;

  const business = {
    workspace,
    maps,
    generated,
    stageWork,
    stageDrafts,
    canvasSection: {
      version: shell.canvasSectionVersion ?? 1,
      graphs,
      originLinks,
      catalog,
      legacySnapshots,
      migrationReceipts,
      workspaceReceipts
    }
  };
  if (shell.hasUi) business.ui = shell.ui ?? { activeProjectId: meta.active_project_id };

  const data = {
    schemaVersion: shell.schemaVersion ?? 6,
    libraryId: identity.libraryId,
    editRevision: meta.edit_revision,
    media,
    business
  };

  if (computeStreamingLibraryDigest(data) !== commitRow.digest) {
    throw error('LIBRARY_HASH', '保存快照整庫摘要不符');
  }
  return { revision: meta.revision, data, rowHashes, at: commitRow.at };
}

function saveC7Rows(db, data, revision, prevRowHashes = new Map(), { assertSafeRow = () => {} } = {}) {
  const nextRowHashes = new Map();
  let writtenRows = 0, deletedRows = 0, skippedRows = 0;

  function syncSet(table, rows, upsertSql, deleteSql, pkBuilder) {
    const currentKeys = new Set();
    const upsertStmt = db.prepare(upsertSql);
    for (const row of rows) {
      const key = `${table}\0${row.pk}`;
      currentKeys.add(key);
      nextRowHashes.set(key, row.sha);
      if (prevRowHashes.get(key) === row.sha) {
        skippedRows++;
        continue;
      }
      assertSafeRow(row.raw);
      upsertStmt.run(...row.params);
      writtenRows++;
    }
    const prefix = table + '\0';
    let deleteStmt = null;
    for (const oldKey of prevRowHashes.keys()) {
      if (!oldKey.startsWith(prefix) || currentKeys.has(oldKey)) continue;
      if (!deleteStmt) deleteStmt = db.prepare(deleteSql);
      deleteStmt.run(...pkBuilder(oldKey.slice(prefix.length)));
      deletedRows++;
    }
  }

  const b = data.business, w = b.workspace, sec = b.canvasSection;
  const shellObj = {
    schemaVersion: data.schemaVersion,
    activeImage: w.activeImage ?? null,
    activeVideo: w.activeVideo ?? null,
    canvasSectionVersion: sec.version,
    hasCanvasStudios: w.canvasStudios !== undefined,
    hasCanvasStudioReceipts: w.canvasStudioReceipts !== undefined,
    hasUi: b.ui !== undefined,
    ui: b.ui ?? null
  };
  const shellJson = JSON.stringify(shellObj), shellSha = hash(shellJson);
  assertSafeRow(shellObj);
  db.prepare(`
    INSERT INTO library_meta(id,format_version,revision,edit_revision,active_project_id,workspace_json,sha)
    VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET
      format_version=excluded.format_version,
      revision=excluded.revision,
      edit_revision=excluded.edit_revision,
      active_project_id=excluded.active_project_id,
      workspace_json=excluded.workspace_json,
      sha=excluded.sha
  `).run(data.libraryId, 7, revision, data.editRevision, b.ui?.activeProjectId ?? null, shellJson, shellSha);
  nextRowHashes.set('library_meta\0' + data.libraryId, shellSha);
  writtenRows++;

  // media_blobs
  const mediaRows = Object.entries(data.media ?? {}).map(([shaKey, m]) => {
    const obj = { sha256: m.sha256, size: m.size, mime: m.mime };
    const s = hash(JSON.stringify(obj));
    return { pk: shaKey, sha: s, raw: obj, params: [m.sha256, m.size, m.mime, s] };
  });
  syncSet(
    'media_blobs', mediaRows,
    'INSERT INTO media_blobs VALUES(?,?,?,?) ON CONFLICT(sha256) DO UPDATE SET size=excluded.size,mime=excluded.mime,sha=excluded.sha',
    'DELETE FROM media_blobs WHERE sha256=?',
    k => [k]
  );

  // workspace_entries
  const wsRows = [];
  const pushWs = (section, entryKey, ord, raw) => {
    const json = JSON.stringify(raw), s = hash(json);
    wsRows.push({ pk: `${section}\0${entryKey}`, sha: hash(ord + ':' + s), raw, params: [section, entryKey, ord, json, s] });
  };
  (w.projects ?? []).forEach((v, i) => pushWs('project', v.id ?? String(i), i, v));
  (w.tasks ?? []).forEach((v, i) => pushWs('task', v.id ?? String(i), i, v));
  (w.assets ?? []).forEach((v, i) => pushWs('asset', v.id ?? String(i), i, v));
  (w.entities ?? []).forEach((v, i) => pushWs('entity', v.id ?? String(i), i, v));
  Object.entries(w.stages ?? {}).forEach(([k, v], i) => pushWs('stage', k, i, v));
  Object.entries(w.images ?? {}).forEach(([k, v], i) => pushWs('image', k, i, v));
  Object.entries(w.videos ?? {}).forEach(([k, v], i) => pushWs('video', k, i, v));
  (sec.legacySnapshots ?? []).forEach((v, i) => pushWs('legacySnapshot', v.id ?? String(i), i, v));
  (sec.migrationReceipts ?? []).forEach((v, i) => pushWs('migrationReceipt', v.id ?? String(i), i, v));
  (sec.workspaceReceipts ?? []).forEach((v, i) => pushWs('workspaceReceipt', v.commandId ?? String(i), i, v));
  (b.stageWork ?? []).forEach((v, i) => pushWs('stageWork', v?.id ?? String(i), i, v));
  (b.stageDrafts ?? []).forEach((v, i) => pushWs('stageDraft', v?.id ?? String(i), i, v));
  Object.entries(b.maps ?? {}).forEach(([k, v], i) => pushWs('maps', k, i, v));
  Object.entries(b.generated ?? {}).forEach(([k, v], i) => pushWs('generated', k, i, v));
  syncSet(
    'workspace_entries', wsRows,
    'INSERT INTO workspace_entries VALUES(?,?,?,?,?) ON CONFLICT(section,entry_key) DO UPDATE SET ord=excluded.ord,payload_json=excluded.payload_json,sha=excluded.sha',
    'DELETE FROM workspace_entries WHERE section=? AND entry_key=?',
    k => k.split('\0')
  );

  // canvas_catalog
  const catalogRows = Object.entries(sec.catalog ?? {}).map(([aid, val]) => {
    const json = JSON.stringify(val), s = hash(json);
    return { pk: aid, sha: s, raw: val, params: [aid, json, s] };
  });
  syncSet(
    'canvas_catalog', catalogRows,
    'INSERT INTO canvas_catalog VALUES(?,?,?) ON CONFLICT(asset_id) DO UPDATE SET payload_json=excluded.payload_json,sha=excluded.sha',
    'DELETE FROM canvas_catalog WHERE asset_id=?',
    k => [k]
  );

  // canvas_origin_links
  const originRows = [];
  for (const [pid, map] of Object.entries(sec.originLinks ?? {})) {
    for (const [nid, val] of Object.entries(map ?? {})) {
      const json = JSON.stringify(val), s = hash(json);
      originRows.push({ pk: `${pid}\0${nid}`, sha: s, raw: val, params: [pid, nid, json, s] });
    }
  }
  syncSet(
    'canvas_origin_links', originRows,
    'INSERT INTO canvas_origin_links VALUES(?,?,?,?) ON CONFLICT(project_id,node_id) DO UPDATE SET payload_json=excluded.payload_json,sha=excluded.sha',
    'DELETE FROM canvas_origin_links WHERE project_id=? AND node_id=?',
    k => k.split('\0')
  );

  // projects + all graph_* sharded tables
  const projectRows = [], nodeRows = [], edgeRows = [], textRows = [], gMediaRows = [], rrRows = [], opRows = [], auditRows = [];
  for (const [pid, g] of Object.entries(sec.graphs ?? {})) {
    const pmeta = {
      schemaVersion: g.schemaVersion,
      commandVersion: g.commandVersion,
      mediaSchemaVersion: g.mediaSchemaVersion,
      migrationVersion: g.migrationVersion,
      numbering: g.numbering,
      sequence: g.sequence,
      tombstones: g.tombstones
    };
    const pjson = JSON.stringify(pmeta), psha = hash(pjson);
    // Include revision/name in hash comparison key so project header updates always persist
    const pHeaderSha = hash(JSON.stringify([g.graphId, g.name, g.revision, g.topologyRevision, g.layoutRevision, psha]));
    projectRows.push({ pk: pid, sha: pHeaderSha, raw: { ...pmeta, name: g.name }, params: [pid, g.graphId, g.name, g.revision, g.topologyRevision, g.layoutRevision, pjson, psha] });

    (g.nodes ?? []).forEach((n, ord) => {
      const json = JSON.stringify(n), s = hash(json);
      nodeRows.push({ pk: `${pid}\0${n.id}`, sha: hash(ord + ':' + s), raw: n, params: [pid, n.id, ord, n.kind, json, s] });
    });
    (g.edges ?? []).forEach((e, ord) => {
      const json = JSON.stringify(e), s = hash(json);
      edgeRows.push({ pk: `${pid}\0${e.id}`, sha: hash(ord + ':' + s), raw: e, params: [pid, e.id, ord, json, s] });
    });
    for (const [tid, tv] of Object.entries(g.textVersions ?? {})) {
      const json = JSON.stringify(tv), s = hash(json);
      textRows.push({ pk: `${pid}\0${tid}`, sha: s, raw: tv, params: [pid, tid, json, s] });
    }
    for (const [mid, mv] of Object.entries(g.mediaVersions ?? {})) {
      const json = JSON.stringify(mv), s = hash(json);
      gMediaRows.push({ pk: `${pid}\0${mid}`, sha: s, raw: mv, params: [pid, mid, mv.sha256, json, s] });
    }
    Object.entries(g.runs ?? {}).forEach(([id, v], ord) => {
      const json = JSON.stringify(v), s = hash(json);
      rrRows.push({ pk: `${pid}\0run\0${id}`, sha: s, raw: v, params: [pid, 'run', id, ord, json, s] });
    });
    Object.entries(g.results ?? {}).forEach(([id, v], ord) => {
      const json = JSON.stringify(v), s = hash(json);
      rrRows.push({ pk: `${pid}\0result\0${id}`, sha: s, raw: v, params: [pid, 'result', id, ord, json, s] });
    });
    Object.entries(g.reviews ?? {}).forEach(([id, v], ord) => {
      const json = JSON.stringify(v), s = hash(json);
      rrRows.push({ pk: `${pid}\0review\0${id}`, sha: s, raw: v, params: [pid, 'review', id, ord, json, s] });
    });
    (g.reviewHistory ?? []).forEach((v, ord) => {
      const itemId = String(ord).padStart(10, '0');
      const json = JSON.stringify(v), s = hash(json);
      rrRows.push({ pk: `${pid}\0reviewHistory\0${itemId}`, sha: s, raw: v, params: [pid, 'reviewHistory', itemId, ord, json, s] });
    });
    Object.entries(g.operations ?? {}).forEach(([cid, v], ord) => {
      const json = JSON.stringify(v), s = hash(json);
      opRows.push({ pk: `${pid}\0${cid}`, sha: hash(ord + ':' + s), raw: v, params: [pid, cid, ord, json, s] });
    });
    (g.audit ?? []).forEach((v, ord) => {
      const json = JSON.stringify(v), s = hash(json);
      auditRows.push({ pk: `${pid}\0${ord}`, sha: s, raw: v, params: [pid, ord, v.id ?? String(ord), json, s] });
    });
  }

  syncSet(
    'projects', projectRows,
    'INSERT INTO projects VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(project_id) DO UPDATE SET graph_id=excluded.graph_id,name=excluded.name,revision=excluded.revision,topology_revision=excluded.topology_revision,layout_revision=excluded.layout_revision,meta_json=excluded.meta_json,sha=excluded.sha',
    'DELETE FROM projects WHERE project_id=?',
    k => [k]
  );
  syncSet(
    'graph_nodes', nodeRows,
    'INSERT INTO graph_nodes VALUES(?,?,?,?,?,?) ON CONFLICT(project_id,node_id) DO UPDATE SET ord=excluded.ord,kind=excluded.kind,payload_json=excluded.payload_json,sha=excluded.sha',
    'DELETE FROM graph_nodes WHERE project_id=? AND node_id=?',
    k => k.split('\0')
  );
  syncSet(
    'graph_edges', edgeRows,
    'INSERT INTO graph_edges VALUES(?,?,?,?,?) ON CONFLICT(project_id,edge_id) DO UPDATE SET ord=excluded.ord,payload_json=excluded.payload_json,sha=excluded.sha',
    'DELETE FROM graph_edges WHERE project_id=? AND edge_id=?',
    k => k.split('\0')
  );
  syncSet(
    'graph_texts', textRows,
    'INSERT INTO graph_texts VALUES(?,?,?,?) ON CONFLICT(project_id,text_version_id) DO UPDATE SET payload_json=excluded.payload_json,sha=excluded.sha',
    'DELETE FROM graph_texts WHERE project_id=? AND text_version_id=?',
    k => k.split('\0')
  );
  syncSet(
    'graph_media', gMediaRows,
    'INSERT INTO graph_media VALUES(?,?,?,?,?) ON CONFLICT(project_id,media_version_id) DO UPDATE SET sha256=excluded.sha256,payload_json=excluded.payload_json,sha=excluded.sha',
    'DELETE FROM graph_media WHERE project_id=? AND media_version_id=?',
    k => k.split('\0')
  );
  syncSet(
    'graph_runs_results', rrRows,
    'INSERT INTO graph_runs_results VALUES(?,?,?,?,?,?) ON CONFLICT(project_id,item_kind,item_id) DO UPDATE SET ord=excluded.ord,payload_json=excluded.payload_json,sha=excluded.sha',
    'DELETE FROM graph_runs_results WHERE project_id=? AND item_kind=? AND item_id=?',
    k => k.split('\0')
  );
  syncSet(
    'graph_operations', opRows,
    'INSERT INTO graph_operations VALUES(?,?,?,?,?) ON CONFLICT(project_id,command_id) DO UPDATE SET ord=excluded.ord,payload_json=excluded.payload_json,sha=excluded.sha',
    'DELETE FROM graph_operations WHERE project_id=? AND command_id=?',
    k => k.split('\0')
  );
  syncSet(
    'graph_audit', auditRows,
    'INSERT INTO graph_audit VALUES(?,?,?,?,?) ON CONFLICT(project_id,ord) DO UPDATE SET audit_id=excluded.audit_id,payload_json=excluded.payload_json,sha=excluded.sha',
    'DELETE FROM graph_audit WHERE project_id=? AND ord=?',
    k => { const [p, o] = k.split('\0'); return [p, Number(o)]; }
  );

  // studio_scenes
  const studioSceneRows = [];
  for (const [pid, map] of Object.entries(w.canvasStudios ?? {})) {
    for (const [sid, rec] of Object.entries(map ?? {})) {
      const json = JSON.stringify(rec), s = hash(json);
      studioSceneRows.push({ pk: `${pid}\0${sid}`, sha: s, raw: rec, params: [pid, sid, rec.version ?? 1, rec.revision ?? 1, json, s] });
    }
  }
  syncSet(
    'studio_scenes', studioSceneRows,
    'INSERT INTO studio_scenes VALUES(?,?,?,?,?,?) ON CONFLICT(project_id,studio_id) DO UPDATE SET version=excluded.version,revision=excluded.revision,scene_json=excluded.scene_json,sha=excluded.sha',
    'DELETE FROM studio_scenes WHERE project_id=? AND studio_id=?',
    k => k.split('\0')
  );

  // studio_receipts
  const studioReceiptRows = [];
  (w.canvasStudioReceipts ?? []).forEach((rec, seq) => {
    const pid = rec.projectId ?? '_global', sid = rec.studioId ?? '_global', rid = rec.requestId;
    const json = JSON.stringify(rec), s = hash(json);
    studioReceiptRows.push({
      pk: `${pid}\0${sid}\0${rid}`,
      sha: hash(seq + ':' + s),
      raw: rec,
      params: [pid, sid, rid, seq, rec.requestHash ?? '', rec.kind ?? 'apply', rec.compacted ? 1 : 0, json, s]
    });
  });
  syncSet(
    'studio_receipts', studioReceiptRows,
    'INSERT INTO studio_receipts VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(project_id,studio_id,request_id) DO UPDATE SET seq=excluded.seq,request_hash=excluded.request_hash,kind=excluded.kind,compacted=excluded.compacted,payload_json=excluded.payload_json,sha=excluded.sha',
    'DELETE FROM studio_receipts WHERE project_id=? AND studio_id=? AND request_id=?',
    k => k.split('\0')
  );

  return { nextRowHashes, stats: { writtenRows, deletedRows, skippedRows } };
}

module.exports = {
  C7_FORMAT,
  C7_IDENTITY_VERSION,
  C7_TABLES,
  canonicalRow,
  computeStreamingGraphDigest,
  computeStreamingLibraryDigest,
  createC7Tables,
  verifyC7Schema,
  initEmptyC7,
  loadC7,
  saveC7Rows
};
