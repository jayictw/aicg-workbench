'use strict';
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');

async function openClient(config, env) {
  const child = spawn(config.command, config.args, {
    cwd: config.cwd, env: { ...env, ...config.env },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  child.stdin.on('error', () => {});
  const exited = new Promise((resolve, reject) => {
    child.once('exit', resolve);
    child.once('error', reject);
  });
  // Mark the Promise as handled even when a spawn failure precedes close().
  exited.catch(() => {});
  const input = createInterface({ input: child.stdout });
  const out = input[Symbol.asyncIterator]();
  let next = 0;
  const send = message => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  const rpc = async (method, params) => {
    const id = ++next;
    send({ id, method, params });
    const { value } = await out.next();
    assert.ok(value, 'stdio closed before ' + (params?.name ?? method));
    const response = JSON.parse(value);
    assert.equal(response.id, id);
    assert.equal(response.error, undefined, JSON.stringify(response.error));
    return response.result;
  };
  const close = async () => { child.stdin.end(); assert.equal(await exited, 0); };
  try {
    assert.equal((await rpc('initialize', { protocolVersion: '2025-06-18',
      capabilities: {}, clientInfo: { name: 'Synthetic standard MCP client', version: '1' } })).protocolVersion, '2025-06-18');
    send({ method: 'notifications/initialized' });
    const call = (name, args = {}) => rpc('tools/call', { name, arguments: args });
    const read = async (name, args) => {
      const value = await call(name, args);
      assert.equal(value.isError, false, name + ' ' + value.content?.[0]?.text);
      assert.ok(value.structuredContent, name + ' did not return data');
      return value.structuredContent;
    };
    return { rpc, call, read, close };
  } catch (error) {
    await close();
    throw error;
  }
}

module.exports = { openClient };
