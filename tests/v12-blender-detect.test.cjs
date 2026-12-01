'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  detectBlender,
  discoverCandidates,
  parseBlenderVersion,
  installCommandFor,
  DETECT_TIMEOUT_MS
} = require('../desktop/blender-detect.cjs');

const ROOT = path.resolve(__dirname, '..');

test('V1.2-C10 parseBlenderVersion and installCommandFor handle standard Windows/macOS outputs', () => {
  assert.equal(DETECT_TIMEOUT_MS, 5000);
  assert.equal(parseBlenderVersion('Blender 4.2.1 LTS\n\tbuild date: 2024-08-19'), '4.2.1 LTS');
  assert.equal(parseBlenderVersion('Blender 4.3.0\n'), '4.3.0');
  assert.equal(parseBlenderVersion('not blender output'), null);
  assert.equal(parseBlenderVersion(null), null);

  assert.equal(installCommandFor('win32'), 'winget install BlenderFoundation.Blender');
  assert.equal(installCommandFor('darwin'), 'brew install --cask blender');
});

test('V1.2-C10 detectBlender discovers newest Windows Blender installation read-only and falls back cleanly when missing', async () => {
  const fakeFs = {
    readdirSync: dir => {
      if (dir.endsWith('Blender Foundation')) {
        return [
          { name: 'Blender 3.6', isDirectory: () => true },
          { name: 'Blender 4.2', isDirectory: () => true }
        ];
      }
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    },
    statSync: p => {
      if (p.endsWith('blender.exe')) return { isFile: () => true };
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    }
  };
  const calls = [];
  const fakeExec = async (exe, args) => {
    calls.push({ exe, args });
    if (exe === 'where.exe') return { stdout: '', stderr: '' };
    if (exe.includes('Blender 4.2')) return { stdout: 'Blender 4.2.3 LTS\n', stderr: '' };
    return { stdout: 'Blender 3.6.15\n', stderr: '' };
  };

  const found = await detectBlender({
    platform: 'win32',
    env: { ProgramFiles: 'C:\\Program Files' },
    fsImpl: fakeFs,
    execFileImpl: fakeExec
  });
  assert.equal(found.installed, true);
  assert.equal(found.version, '4.2.3 LTS');
  assert.match(found.executablePath, /Blender 4\.2[\\/]blender\.exe$/i);
  assert.equal(found.installCommand, 'winget install BlenderFoundation.Blender');
  assert.ok(calls.some(c => c.args[0] === '--version'));

  // Missing Blender on macOS returns installed: false without throwing
  const emptyFs = {
    readdirSync: () => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); },
    statSync: () => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); }
  };
  const missingExec = async () => { throw Object.assign(new Error('not found'), { code: 'ENOENT' }); };
  const missingMac = await detectBlender({
    platform: 'darwin',
    homedir: '/Users/tester',
    fsImpl: emptyFs,
    execFileImpl: missingExec
  });
  assert.equal(missingMac.installed, false);
  assert.equal(missingMac.version, null);
  assert.equal(missingMac.executablePath, null);
  assert.equal(missingMac.installCommand, 'brew install --cask blender');

  // macOS Applications bundle discovery
  const macFs = {
    readdirSync: () => [],
    statSync: p => {
      if (p === path.normalize('/Applications/Blender.app/Contents/MacOS/Blender')) return { isFile: () => true };
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    }
  };
  const macCandidates = await discoverCandidates({
    platform: 'darwin',
    homedir: '/Users/tester',
    fsImpl: macFs,
    execFileImpl: missingExec
  });
  assert.equal(macCandidates.length, 1);
  assert.match(macCandidates[0], /Blender\.app[\\/]Contents[\\/]MacOS[\\/]Blender$/);
});

test('V1.2-C9 official Blender Previz Skill, Python template, and bilingual docs exist with zero sensitive leaks and valid specs', () => {
  const skillPath = path.join(ROOT, 'skills', 'aicg-blender-previz', 'SKILL.md');
  const templatePath = path.join(ROOT, 'skills', 'aicg-blender-previz', 'templates', 'previz_render.py');
  const guideZh = path.join(ROOT, 'docs', 'BLENDER-PREVIZ-GUIDE.zh-CN.md');
  const guideEn = path.join(ROOT, 'docs', 'BLENDER-PREVIZ-GUIDE.en.md');
  const agentGuide = path.join(ROOT, 'docs', 'AGENT-GUIDE.zh-CN.md');

  for (const file of [skillPath, templatePath, guideZh, guideEn, agentGuide]) {
    assert.ok(fs.existsSync(file), `Missing expected deliverable: ${file}`);
    const text = fs.readFileSync(file, 'utf8');
    // Zero private endpoint IDs or API secrets in public skills/docs
    assert.doesNotMatch(text, /\bep-\d{14}-[a-z0-9]{5}\b/i, `Private endpoint ID leak in ${file}`);
    assert.doesNotMatch(text, /\bsk-[A-Za-z0-9_-]{16,}\b/, `Secret key leak in ${file}`);
  }

  const skillText = fs.readFileSync(skillPath, 'utf8');
  assert.match(skillText, /canvas_dropoff_info/);
  assert.match(skillText, /canvas_dropoff_stage/);
  assert.match(skillText, /407,696/);
  assert.match(skillText, /854x480/);
  assert.match(skillText, /1280x720/);

  const pyText = fs.readFileSync(templatePath, 'utf8');
  assert.match(pyText, /MIN_PIXELS\s*=\s*407696/);
  assert.match(pyText, /"480p":\s*\(854,\s*480\)/);
  assert.match(pyText, /"720p":\s*\(1280,\s*720\)/);
  assert.match(pyText, /"clay"/);
  assert.match(pyText, /"semantic"/);
  assert.match(pyText, /"freestyle-edges"/);
  assert.match(pyText, /"z-depth"/);

  // Optional Blender MUST NOT pollute install integrity manifests
  const c6Main = fs.readFileSync(path.join(ROOT, 'desktop', 'c6-main.cjs'), 'utf8');
  assert.match(c6Main, /setup:blender-status/);
  const extTools = fs.readFileSync(path.join(ROOT, 'desktop', 'external-tools.cjs'), 'utf8');
  assert.doesNotMatch(extTools, /blender/i);
});
