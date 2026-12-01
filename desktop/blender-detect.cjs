'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');

const DETECT_TIMEOUT_MS = 5000;
const DOWNLOAD_URL = 'https://www.blender.org/download/';

function installCommandFor(platform = process.platform) {
  if (platform === 'darwin') return 'brew install --cask blender';
  if (platform === 'win32') return 'winget install BlenderFoundation.Blender';
  return 'https://www.blender.org/download/';
}

function parseBlenderVersion(output) {
  if (typeof output !== 'string') return null;
  const match = output.match(/Blender\s+([0-9]+(?:\.[0-9]+){1,2}(?:\s+[A-Za-z0-9._-]+)?)/i);
  return match ? match[1].trim() : null;
}

function defaultExecFile(file, args, options) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { ...options, shell: false, windowsHide: true }, (err, stdout, stderr) => {
      if (err) return reject(err);
      resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
    });
  });
}

function versionSortDesc(a, b) {
  const nums = s => (String(s).match(/\d+/g) ?? []).map(Number);
  const na = nums(a), nb = nums(b);
  const len = Math.max(na.length, nb.length);
  for (let i = 0; i < len; i++) {
    const diff = (nb[i] ?? 0) - (na[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return String(b).localeCompare(String(a));
}

function isRegularFile(fsImpl, filePath) {
  try {
    const st = fsImpl.statSync(filePath);
    return st.isFile();
  } catch {
    return false;
  }
}

async function discoverCandidates({
  platform = process.platform,
  env = process.env,
  homedir = os.homedir(),
  fsImpl = fs,
  execFileImpl = defaultExecFile,
  timeoutMs = DETECT_TIMEOUT_MS
} = {}) {
  const found = [];
  const seen = new Set();
  const add = p => {
    if (typeof p !== 'string' || !p.trim()) return;
    const normalized = path.normalize(p.trim());
    const key = platform === 'win32' ? normalized.toLowerCase() : normalized;
    if (seen.has(key)) return;
    seen.add(key);
    if (isRegularFile(fsImpl, normalized)) found.push(normalized);
  };

  if (platform === 'win32') {
    const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Programs') : null].filter(Boolean);
    for (const root of roots) {
      const base = path.join(root, 'Blender Foundation');
      try {
        const dirs = fsImpl.readdirSync(base, { withFileTypes: true })
          .filter(d => d.isDirectory() && /^Blender/i.test(d.name))
          .map(d => d.name)
          .sort(versionSortDesc);
        for (const dir of dirs) {
          add(path.join(base, dir, 'blender.exe'));
        }
      } catch {}
    }
    try {
      const { stdout } = await execFileImpl('where.exe', ['blender'], { timeout: timeoutMs, maxBuffer: 32 * 1024 });
      for (const line of stdout.split(/\r?\n/)) add(line);
    } catch {}
  } else if (platform === 'darwin') {
    add('/Applications/Blender.app/Contents/MacOS/Blender');
    if (homedir) add(path.join(homedir, 'Applications/Blender.app/Contents/MacOS/Blender'));
    try {
      const { stdout } = await execFileImpl('which', ['blender'], { timeout: timeoutMs, maxBuffer: 32 * 1024 });
      for (const line of stdout.split(/\r?\n/)) add(line);
    } catch {}
  } else {
    try {
      const { stdout } = await execFileImpl('which', ['blender'], { timeout: timeoutMs, maxBuffer: 32 * 1024 });
      for (const line of stdout.split(/\r?\n/)) add(line);
    } catch {}
  }

  return found;
}

/**
 * Strictly read-only, non-blocking optional local Blender detection.
 * Never writes install manifests, never modifies system state, never throws on absence.
 */
async function detectBlender(options = {}) {
  const platform = options.platform ?? process.platform;
  const execFileImpl = options.execFileImpl ?? defaultExecFile;
  const timeoutMs = options.timeoutMs ?? DETECT_TIMEOUT_MS;
  const installCommand = installCommandFor(platform);
  const checkedAt = new Date().toISOString();

  try {
    const candidates = await discoverCandidates({ ...options, platform, execFileImpl, timeoutMs });
    for (const exe of candidates) {
      try {
        const { stdout } = await execFileImpl(exe, ['--version'], { timeout: timeoutMs, maxBuffer: 64 * 1024 });
        const version = parseBlenderVersion(stdout);
        if (version) {
          return {
            installed: true,
            version,
            executablePath: exe,
            platform,
            installCommand,
            downloadUrl: DOWNLOAD_URL,
            checkedAt
          };
        }
      } catch {}
    }
  } catch {}

  return {
    installed: false,
    version: null,
    executablePath: null,
    platform,
    installCommand,
    downloadUrl: DOWNLOAD_URL,
    checkedAt
  };
}

module.exports = { detectBlender, discoverCandidates, parseBlenderVersion, installCommandFor, DETECT_TIMEOUT_MS };
