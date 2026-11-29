'use strict';
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

test('Darwin process probing routes to the platform binding and preserves the host identity contract', () => {
  const fixture = `
    const assert = require('node:assert/strict');
    const Module = require('node:module');
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    const load = Module._load;
    Module._load = function (id, ...args) {
      if (/macos-lock-.*[.]node$/.test(id)) return {
        processIdentity(pid) {
          assert.equal(pid, process.pid);
          return { state: 'alive', pid, createdAtMs: 1760000000123, exe: process.execPath };
        },
      };
      return Reflect.apply(load, this, [id, ...args]);
    };
    const authority = require('./desktop/mcp/authority-policy.cjs');
    const host = authority.ownHostIdentity();
    assert.equal(host.createdAtMs, 1760000000123);
    assert.equal(authority.hostState(host), 'alive');
    assert.equal(authority.hostState({ ...host, createdAtMs: host.createdAtMs - 1 }), 'replaced');
  `;
  const result = spawnSync(process.execPath, ['-e', fixture], { cwd: require('node:path').resolve(__dirname, '..'), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

test('Darwin Electron uses the real kernel identity for self and a second process', { skip: process.platform !== 'darwin' }, () => {
  const fs = require('node:fs');
  const { probe } = require('../desktop/video-lock.cjs');
  const authority = require('../desktop/mcp/authority-policy.cjs');
  const host = authority.ownHostIdentity();
  assert.equal(host.pid, process.pid);
  assert.equal(authority.hostState(host), 'alive');
  assert.equal(authority.hostState({ ...host, createdAtMs: host.createdAtMs - 1 }), 'replaced');
  assert.equal(authority.hostState({ ...host, exeSha256: '0'.repeat(64) }), 'replaced');
  assert.equal(fs.realpathSync(probe(process.pid).exe), fs.realpathSync(process.execPath));
  assert.equal(probe(-1).state, 'unknown');
  const child = spawnSync(process.execPath, ['-e', `
    const assert=require('node:assert/strict'), {probe}=require(process.argv[1]);
    const parent=probe(process.ppid);
    assert.equal(parent.state,'alive');
    console.log(parent.startedAt);
  `, require.resolve('../desktop/video-lock.cjs')], { encoding: 'utf8', timeout: 10000 });
  assert.equal(child.status, 0, child.stderr);
  assert.equal(Date.parse(child.stdout.trim()), host.createdAtMs);
  assert.equal(probe(child.pid).state, 'dead');
});
