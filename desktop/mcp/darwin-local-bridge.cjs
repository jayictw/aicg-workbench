'use strict';
// Darwin implementation of the existing bridge child protocol.
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const crypto = require('node:crypto');
const { StringDecoder } = require('node:string_decoder');
const { setTimeout: sleep } = require('node:timers/promises');
const { MAX_FRAME } = require('./contracts.cjs');
const authority = require('./authority-policy.cjs');
const policy = require('./client-policy.cjs');
const bridge = require('./native-bridge.cjs');
const base = path.resolve(__dirname, '../..');
const build = require('../deployment-profile.cjs').readBuild(base);
const native = require(bridge.file('desktop/macos-lock-' + process.arch + '.node'));
const service = 'org.aicg.mcp.connection.' + digest(base + '\0' + build.deploymentProfile.dataId);
const emit = value => send(process.stdout, value);

function digest(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function secret(operation, id) {
  if (!/^connection-[a-f0-9-]{36}$/.test(id)) throw Error('MCP_CONNECTION_REQUIRED');
  return native[operation](service, id);
}

function present(pid) {
  const value = native.processIdentity(pid);
  if (value.state !== 'alive' || value.exe !== bridge.node()) throw Error('MCP_PEER_IDENTITY');
  return { ...value, createdAtMs: Math.trunc(value.createdAtMs) };
}

function hostIs(identity, marker) {
  if (identity.pid !== marker.pid || identity.createdAtMs !== marker.createdAtMs ||
      marker.exeSha256 !== bridge.darwinConfig().electronSha256) throw Error('MCP_HOST_IDENTITY');
}

function socketPath(id, pipeName) {
  if (!/^[a-f0-9-]{36}$/.test(id) || pipeName !== 'aicg-c3-' + id) throw Error('MCP_INVITATION');
  return '/private/tmp/aicg-' + process.getuid() + '-' + id + '.sock';
}

async function* messages(stream) {
  const decoder = new StringDecoder('utf8');
  let buffer = '';
  for await (const chunk of stream) {
    buffer += decoder.write(chunk);
    let next;
    while ((next = buffer.indexOf('\n')) !== -1) {
      if (Buffer.byteLength(buffer.slice(0, next)) > MAX_FRAME) throw Error('MCP_PIPE_FRAME');
      const line = buffer.slice(0, next);
      buffer = buffer.slice(next + 1);
      yield JSON.parse(line);
    }
    if (Buffer.byteLength(buffer) > MAX_FRAME) throw Error('MCP_PIPE_FRAME');
  }
}

function send(stream, value) {
  stream.write(JSON.stringify(value) + '\n');
}

function proof(key, id, revision, nonce, pid) {
  return crypto.createHmac('sha256', key).update(JSON.stringify([id, revision, nonce, pid])).digest('hex');
}

function registration(id) {
  const entry = policy.read(base).clients.find(e => e.id === id && e.runtime === 'capability');
  if (!entry) throw Error('MCP_CLIENT_NOT_REGISTERED');
  policy.alive(entry);
  return entry;
}

async function host(input, options) {
  const parent = present(process.ppid);
  hostIs(parent, options.hostInstance);
  if (options.mainPid !== parent.pid || options.clientExe !== bridge.node() ||
      options.testMode !== false || options.registryFile !== policy.registryFile(base)) throw Error('MCP_HOST_IDENTITY');
  const address = socketPath(options.invitationId, options.pipeName);
  const listener = native.listenLocal(address);
  const unlink = () => fs.rmSync(address, { force: true });
  process.once('exit', unlink);
  process.once('SIGTERM', () => process.exit(0));
  // Losing the owning main process also closes stdin while awaiting a client.
  process.stdin.once('end', () => process.exit(0));
  emit({ type: 'ready', serverPid: process.pid });
  let peer;
  while (!(peer = native.acceptLocal(listener))) await sleep(20);
  fs.closeSync(listener);
  unlink();
  process.removeListener('exit', unlink);

  const socket = new net.Socket({ fd: peer.fd, readable: true, writable: true });
  try {
    const transport = present(peer.pid);
    const adapter = present(transport.parentPid);
    const frontend = present(adapter.parentPid);
    const incoming = messages(socket);
    socket.setTimeout(10000, () => socket.destroy(Error('MCP_PEER_TIMEOUT')));
    const nonce = crypto.randomBytes(32).toString('hex');
    send(socket, { type: 'challenge', nonce });
    const { value: auth } = await incoming.next();
    if (!auth || !/^[a-f0-9]{64}$/.test(auth.proof)) throw Error('MCP_CONNECTION_PROOF');
    const entry = registration(auth.id);
    const expected = proof(secret('readSecret', entry.id), entry.id, entry.revision, nonce, peer.pid);
    if (auth.revision !== entry.revision || !crypto.timingSafeEqual(Buffer.from(auth.proof, 'hex'), Buffer.from(expected, 'hex'))) throw Error('MCP_CONNECTION_PROOF');

    emit({ type: 'peer', newOpenIntent: true, clientTransport: 'native-stdio', adapterPid: adapter.pid,
      clientPid: frontend.pid, clientCreatedAtMs: frontend.createdAtMs, clientSha256: options.clientSha256,
      testMode: false, registrationId: entry.id, registrationRevision: entry.revision,
      agentPid: frontend.pid, agentCreatedAtMs: frontend.createdAtMs, agentSha256: 'capability/1' });
    const { value: accepted } = await input.next();
    if (accepted?.type !== 'accept') throw Error('MCP_PEER_IDENTITY');
    socket.setTimeout(0);
    send(socket, { type: 'connected' });
    for await (const value of incoming) {
      if (value.type !== 'query' || !Number.isSafeInteger(value.seq) || value.seq < 1) throw Error('MCP_PIPE_FRAME');
      emit(value);
      const reply = await input.next();
      if (reply.done) break;
      send(socket, reply.value);
    }
    emit({ type: 'disconnected' });
  } finally {
    socket.destroy();
  }
}

async function client(input, invitationId, registry, id) {
  if (!/^[a-f0-9-]{36}$/.test(invitationId) || registry !== policy.registryFile(base)) throw Error('MCP_INVITATION');
  const file = path.join(build.runtimeRoot, 'external-sessions', invitationId + '.json');
  const invitation = JSON.parse(policy.regular(file, 8000));
  if (invitation.version !== 1 || invitation.invitationId !== invitationId || invitation.testMode ||
      authority.expired(invitation)) throw Error('MCP_INVITATION');
  const entry = registration(id);
  const fd = native.connectLocal(socketPath(invitationId, invitation.pipeName));
  const socket = new net.Socket({ fd, readable: true, writable: true });
  socket.once('close', () => process.stdin.destroy());
  try {
    // Query the descriptor while we still own it, never a self-reported PID.
    const { pid } = native.peerLocal(fd);
    if (pid !== invitation.serverPid) throw Error('MCP_SERVER_IDENTITY');
    const server = present(pid);
    const owner = present(server.parentPid);
    hostIs(owner, invitation.hostInstance);
    if (owner.pid !== invitation.mainPid) throw Error('MCP_HOST_IDENTITY');
    const incoming = messages(socket);
    socket.setTimeout(10000, () => socket.destroy(Error('MCP_PEER_TIMEOUT')));
    const { value: challenge } = await incoming.next();
    if (challenge?.type !== 'challenge' || !/^[a-f0-9]{64}$/.test(challenge.nonce)) throw Error('MCP_CONNECTION_PROOF');
    send(socket, { id, revision: entry.revision, proof: proof(secret('readSecret', id), id, entry.revision, challenge.nonce, process.pid) });
    const { value: hello } = await incoming.next();
    if (hello?.type !== 'connected') throw Error('MCP_PEER_IDENTITY');
    socket.setTimeout(0);
    emit(hello);
    for await (const value of input) {
      send(socket, value);
      const reply = await incoming.next();
      if (reply.done) break;
      emit(reply.value);
    }
  } finally {
    socket.destroy();
  }
}

async function run([command, ...args]) {
  if (command === '--create-secret' || command === '--delete-secret') {
    secret(command === '--create-secret' ? 'createSecret' : 'deleteSecret', args[0]);
    emit({ type: 'keychain-ok' });
    return;
  }
  if (command === '--host') {
    const input = messages(process.stdin);
    const { value: options } = await input.next();
    if (!options) throw Error('MCP_PIPE_POLICY');
    await host(input, options);
  } else if (command === '--client') {
    await client(messages(process.stdin), ...args);
  } else {
    throw Error('MCP_NATIVE_ARGUMENTS');
  }
}

if (require.main === module) {
  run(process.argv.slice(2)).then(() => process.stdin.destroy()).catch(error => {
    emit({ type: 'rejected', code: /^MCP_[A-Z_]+$/.test(error.message) ? error.message : 'MCP_EXTERNAL_DISCONNECTED', stage: 'darwin-local' });
    process.stdin.destroy();
    process.exitCode = 1;
  });
}
module.exports = { secret };
