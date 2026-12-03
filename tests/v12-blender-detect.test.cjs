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

  // Low-VRAM engine guidance documented across Skill and bilingual guides
  assert.match(skillText, /--engine workbench/);
  assert.match(skillText, /--engine cycles/);
  const guideZhText = fs.readFileSync(guideZh, 'utf8');
  assert.match(guideZhText, /--engine workbench/);
  assert.match(guideZhText, /--engine cycles/);
  const guideEnText = fs.readFileSync(guideEn, 'utf8');
  assert.match(guideEnText, /--engine workbench/);
  assert.match(guideEnText, /--engine cycles/);
  // Regression guard: pick_engine must not gate candidates on static RNA enum_items
  assert.doesNotMatch(pyText, /bl_rna\.properties\["engine"\]\.enum_items/);
});

test('V1.2-C9 previz_render.py pick_engine and freestyle-edges handle Blender 4.5 headless quirks', t => {
  const { spawnSync } = require('node:child_process');
  const pythonCmd = ['python3', 'python'].find(cmd => {
    const r = spawnSync(cmd, ['--version'], { encoding: 'utf8', windowsHide: true });
    return !r.error && r.status === 0;
  });
  if (!pythonCmd) {
    t.skip('No system python3/python available in test environment');
    return;
  }

  const templatePath = path.join(ROOT, 'skills', 'aicg-blender-previz', 'templates', 'previz_render.py');
  const harness = `
import importlib.util, sys, types

class FakeRenderSettings:
    # Simulate Blender 4.5.16 LTS headless: static enum_items only exposes BLENDER_EEVEE_NEXT
    # while direct assignment accepts BLENDER_EEVEE_NEXT, BLENDER_WORKBENCH, and CYCLES.
    bl_rna = types.SimpleNamespace(
        properties={"engine": types.SimpleNamespace(enum_items=[types.SimpleNamespace(identifier="BLENDER_EEVEE_NEXT")])}
    )
    def __init__(self, allowed):
        self._allowed = set(allowed)
        self._engine = "BLENDER_EEVEE_NEXT"
        self.use_freestyle = False
        self.line_thickness = 1.0
    @property
    def engine(self):
        return self._engine
    @engine.setter
    def engine(self, val):
        if val not in self._allowed:
            raise TypeError(f'enum "{val}" not found in {tuple(sorted(self._allowed))}')
        self._engine = val

class FakeLineSet:
    def __init__(self, name):
        self.name = name
        self.linestyle = None
        self.select_silhouette = False
        self.select_crease = False
        self.select_border = False

class FakeLineSets(list):
    def new(self, name):
        ls = FakeLineSet(name)
        self.append(ls)
        return ls

class FakeLineStyle:
    def __init__(self, name):
        self.name = name
        self.color = (0.0, 0.0, 0.0)

class FakeLineStyles(list):
    def new(self, name):
        st = FakeLineStyle(name)
        self.append(st)
        return st

class FakeWorld:
    def __init__(self, name):
        self.name = name
        self.use_nodes = False
        bg = types.SimpleNamespace(inputs={
            "Color": types.SimpleNamespace(default_value=None),
            "Strength": types.SimpleNamespace(default_value=None),
        })
        self.node_tree = types.SimpleNamespace(nodes={"Background": bg})

def make_scene(allowed_engines, prefill_lineset=True):
    linesets = FakeLineSets()
    if prefill_lineset:
        # Exact Blender 4.5 read_factory_settings(use_empty=True) state: LineSet exists with linestyle=None
        linesets.append(FakeLineSet("LineSet"))
    vl = types.SimpleNamespace(freestyle_settings=types.SimpleNamespace(linesets=linesets), use_pass_z=False)
    shading = types.SimpleNamespace(color_type="SOLID", light="STUDIO", show_shadows=False, show_cavity=False, cavity_type="WORLD")
    return types.SimpleNamespace(
        render=FakeRenderSettings(allowed_engines),
        cycles=types.SimpleNamespace(device="GPU", samples=128, use_denoising=True),
        eevee=types.SimpleNamespace(taa_render_samples=64),
        display=types.SimpleNamespace(shading=shading),
        view_layers=[vl],
        world=None,
        use_nodes=False,
    )

fake_bpy = types.ModuleType("bpy")
fake_bpy.types = types.SimpleNamespace(RenderSettings=FakeRenderSettings)
fake_bpy.data = types.SimpleNamespace(
    worlds=types.SimpleNamespace(new=lambda name: FakeWorld(name)),
    linestyles=FakeLineStyles(),
)
fake_bpy.context = types.SimpleNamespace(scene=make_scene({"BLENDER_EEVEE_NEXT", "BLENDER_WORKBENCH", "CYCLES"}))
sys.modules["bpy"] = fake_bpy

spec = importlib.util.spec_from_file_location("previz_render", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

# 1. Bug 1: workbench + clay
s = make_scene({"BLENDER_EEVEE_NEXT", "BLENDER_WORKBENCH", "CYCLES"})
fake_bpy.context.scene = s
chosen = mod.pick_engine("workbench", "clay")
assert chosen == "BLENDER_WORKBENCH", f"expected BLENDER_WORKBENCH, got {chosen}"
assert s.render.engine == "BLENDER_WORKBENCH"
assert s.display.shading.color_type == "MATERIAL"
assert s.display.shading.light == "STUDIO"
assert s.display.shading.show_shadows is True
assert s.display.shading.show_cavity is True
assert s.display.shading.cavity_type == "BOTH"

# 2. Bug 1: workbench + semantic
s = make_scene({"BLENDER_EEVEE_NEXT", "BLENDER_WORKBENCH", "CYCLES"})
fake_bpy.context.scene = s
chosen = mod.pick_engine("workbench", "semantic")
assert chosen == "BLENDER_WORKBENCH", f"expected BLENDER_WORKBENCH, got {chosen}"
assert s.display.shading.color_type == "MATERIAL"
assert s.display.shading.light == "FLAT"
assert s.display.shading.show_shadows is False
assert s.display.shading.show_cavity is False

# 3. Bug 1: cycles + freestyle-edges / z-depth
for app in ("freestyle-edges", "z-depth"):
    s = make_scene({"BLENDER_EEVEE_NEXT", "BLENDER_WORKBENCH", "CYCLES"})
    fake_bpy.context.scene = s
    chosen = mod.pick_engine("cycles", app)
    assert chosen == "CYCLES", f"expected CYCLES for {app}, got {chosen}"
    assert s.cycles.device == "CPU"
    assert s.cycles.samples == 16
    assert s.cycles.use_denoising is False

# 4. Bug 1: fallback when BLENDER_EEVEE_NEXT unavailable (Blender 3.6 / 4.1)
s = make_scene({"BLENDER_EEVEE", "BLENDER_WORKBENCH", "CYCLES"})
fake_bpy.context.scene = s
chosen = mod.pick_engine("eevee", "clay")
assert chosen == "BLENDER_EEVEE", f"expected BLENDER_EEVEE fallback, got {chosen}"
assert s.eevee.taa_render_samples == 16

# 5. Bug 2: freestyle-edges when linesets[0].linestyle is None (prefilled & newly created)
for prefill in (True, False):
    fake_bpy.data.linestyles = FakeLineStyles()
    s = make_scene({"BLENDER_EEVEE_NEXT", "BLENDER_WORKBENCH", "CYCLES"}, prefill_lineset=prefill)
    fake_bpy.context.scene = s
    mod.configure_appearance(s, "freestyle-edges")
    ls = s.view_layers[0].freestyle_settings.linesets[0]
    assert ls.linestyle is not None, f"linestyle must be initialized (prefill={prefill})"
    assert ls.linestyle.name == "PrevizLineStyle"
    assert ls.linestyle.color == (0.12, 0.12, 0.14)
    assert ls.select_silhouette is True
    assert ls.select_crease is True
    assert ls.select_border is True

print("PYTHON_PREVIZ_HARNESS_OK")
`;

  const res = spawnSync(pythonCmd, ['-B', '-c', harness, templatePath], {
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
  });
  assert.equal(res.status, 0, `Python harness failed:\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`);
  assert.match(res.stdout, /PYTHON_PREVIZ_HARNESS_OK/);
});
