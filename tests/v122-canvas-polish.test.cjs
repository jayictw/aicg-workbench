'use strict';
// V1.2.2 Phase 2.1: edge role pill badges + in-card video controls auto-hide.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const makeReact = () => {
  let cursor = 0;
  const slots = [];
  const react = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    Fragment: 'fragment',
    useRef: v => { const i = cursor++; return slots[i] ?? (slots[i] = { current: v }); },
    useState: v => {
      const i = cursor++;
      if (!slots[i]) slots[i] = { value: typeof v === 'function' ? v() : v };
      return [slots[i].value, next => { slots[i].value = typeof next === 'function' ? next(slots[i].value) : next; }];
    },
    useEffect: () => {}
  };
  return { react, render: (comp, props) => { cursor = 0; return comp(props); } };
};

const load = (rel, mocks) => {
  const file = path.join(ROOT, rel);
  const m = new Module(file, module);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  const orig = m.require.bind(m);
  m.require = name => (Object.hasOwn(mocks, name) ? mocks[name] : orig(name));
  m._compile(
    ts.transpileModule(read(rel), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true, target: ts.ScriptTarget.ES2022 }
    }).outputText,
    file
  );
  return m.exports;
};

const find = (tree, pred) => {
  if (!tree || typeof tree !== 'object') return null;
  if (pred(tree)) return tree;
  for (const c of (tree.props?.children ?? []).flat(Infinity)) {
    const hit = find(c, pred);
    if (hit) return hit;
  }
  return null;
};

test('canvas edges use the v2pill custom edge with a variant instead of tiny SVG labels', () => {
  const app = read('src-v2/App.tsx');
  assert.match(app, /import \{ PillEdge \} from '\.\/components\/PillEdge';/);
  assert.match(app, /const edgeTypes = \{ v2pill: PillEdge \};/);
  assert.match(app, /edgeTypes=\{edgeTypes\}/);
  assert.match(app, /type: 'v2pill'/);
  assert.match(app, /variant:[\s\S]{0,200}'composition'[\s\S]{0,120}'unresolved'[\s\S]{0,60}'normal'/);
  assert.doesNotMatch(app, /labelBgStyle|labelBgPadding|type: 'default'/);
});

test('PillEdge counter-scales labels when zoomed out and renders a themed pill', () => {
  let zoom = 1;
  const h = makeReact();
  const xyflow = {
    BaseEdge: 'base-edge',
    EdgeLabelRenderer: 'edge-label-renderer',
    getBezierPath: () => ['M0,0 C1,1 2,2 3,3', 120, 80],
    useStore: sel => sel({ transform: [0, 0, zoom] })
  };
  const { PillEdge, pillScale } = load('src-v2/components/PillEdge.tsx', { react: h.react, '@xyflow/react': xyflow });

  assert.equal(pillScale(1), 1);
  assert.equal(pillScale(0.85), 1);
  assert.ok(Math.abs(pillScale(0.5) - 1.7) < 1e-9);
  assert.equal(pillScale(0.1), 2.4);
  assert.equal(pillScale(Number.NaN), 1);
  assert.equal(pillScale(0), 1);

  const base = { id: 'e1', sourceX: 0, sourceY: 0, targetX: 240, targetY: 160, sourcePosition: 'right', targetPosition: 'left', markerEnd: 'url(#m)' };
  zoom = 0.5;
  let tree = h.render(PillEdge, { ...base, label: 'First frame', style: { opacity: 0.9 }, data: { variant: 'unresolved' }, selected: true });
  const pill = find(tree, n => typeof n.props?.className === 'string' && n.props.className.includes('v2-edge-pill'));
  assert.ok(pill, 'pill rendered');
  assert.match(pill.props.className, /is-unresolved/);
  assert.match(pill.props.className, /is-selected/);
  assert.match(pill.props.className, /nodrag nopan/);
  assert.match(pill.props.style.transform, /translate\(120px, 80px\) scale\(1\.7\)/);
  assert.equal(pill.props.style.opacity, 0.9);
  assert.ok(find(tree, n => n.type === 'base-edge' && n.props.markerEnd === 'url(#m)' && n.props.interactionWidth === 20));

  zoom = 1.2;
  tree = h.render(PillEdge, { ...base, label: 'Ref', style: { opacity: 0.22 } });
  const dim = find(tree, n => typeof n.props?.className === 'string' && n.props.className.includes('v2-edge-pill'));
  assert.match(dim.props.className, /is-normal/);
  assert.match(dim.props.style.transform, /scale\(1\)/);
  assert.equal(dim.props.style.opacity, 0.35, 'dimmed pills stay legible');

  tree = h.render(PillEdge, { ...base, label: '' });
  assert.equal(find(tree, n => n.type === 'edge-label-renderer'), null, 'no label, no pill');
});

test('edge pill styles are defined for both dark (LibTV) and light (Lovart) themes', () => {
  const css = read('src-v2/styles/theme-v2.css');
  const dark = css.slice(css.indexOf(':root,'), css.indexOf(':root[data-theme="light"]'));
  const light = css.slice(css.indexOf(':root[data-theme="light"]'), css.indexOf('*, *::before'));
  for (const v of ['--v2-edge-pill-bg', '--v2-edge-pill-border', '--v2-edge-pill-ink', '--v2-edge-pill-muted-border']) {
    assert.ok(dark.includes(v + ':'), 'dark theme defines ' + v);
    assert.ok(light.includes(v + ':'), 'light theme defines ' + v);
  }
  const pillRule = css.slice(css.indexOf('.v2-edge-pill {'), css.indexOf('}', css.indexOf('.v2-edge-pill {')));
  assert.match(pillRule, /pointer-events: none;/);
  assert.match(pillRule, /font-size: 12px;/);
  assert.match(pillRule, /background: var\(--v2-edge-pill-bg\);/);
  assert.match(pillRule, /border: 1px solid var\(--v2-edge-pill-border\);/);
  assert.match(css, /\.v2-edge-pill\.is-unresolved \{[\s\S]*?border-style: dashed;/);
});

test('in-card video hides native controls and overlay button while playing with the pointer away', () => {
  const h = makeReact();
  const locale = { ui: s => s, useUiLocale: () => {} };
  const { CardVideo } = load('src/CardVideo.tsx', { react: h.react, '../shared/ui-locale.mjs': locale });
  const props = { src: 'blob:x', name: 'clip', onError() {} };
  const parts = tree => ({
    wrap: tree,
    video: find(tree, n => n.type === 'video'),
    button: find(tree, n => n.type === 'button')
  });

  let p = parts(h.render(CardVideo, props));
  assert.equal(p.video.props.controls, false, 'preview mode has no controls');
  assert.ok(p.button.props.title, 'preview mode keeps the hint tooltip');

  p.button.props.onClick({ stopPropagation() {} });
  p = parts(h.render(CardVideo, props));
  assert.equal(p.video.props.controls, true, 'interactive, not yet playing: controls visible');
  assert.equal(p.button.props.title, undefined, 'no tooltip covering the picture while interactive');

  p.video.props.onPlay();
  p = parts(h.render(CardVideo, props));
  assert.match(p.wrap.props.className, /is-idle/, 'playing with pointer away => idle');
  assert.equal(p.video.props.controls, false);
  assert.equal(p.button.props.tabIndex, -1);

  p.wrap.props.onMouseEnter();
  p = parts(h.render(CardVideo, props));
  assert.doesNotMatch(p.wrap.props.className, /is-idle/);
  assert.equal(p.video.props.controls, true, 'hover brings controls back');

  p.wrap.props.onMouseLeave();
  p.video.props.onPause();
  p = parts(h.render(CardVideo, props));
  assert.equal(p.video.props.controls, true, 'paused keeps controls so the user can resume');

  const css = read('src/canvas-menu.css');
  assert.match(css, /\.card-video\.is-idle \.video-preview-action\{opacity:0;pointer-events:none\}/);
});

test('video cards allow canvas wheel zoom, hide broken download menu, sync dark/light native chrome, and grant fullscreen only to main canvas app', () => {
  const h = makeReact();
  const locale = { ui: s => s, useUiLocale: () => {} };
  const { CardVideo } = load('src/CardVideo.tsx', { react: h.react, '../shared/ui-locale.mjs': locale });
  const tree = h.render(CardVideo, { src: 'canvas://media/m1', name: 'clip', onError() {} });
  const video = find(tree, n => n.type === 'video');
  assert.doesNotMatch(tree.props.className, /\bnowheel\b/, 'CardVideo must not swallow canvas scroll-wheel zoom');
  assert.equal(video.props.controlsList, 'nodownload', 'CardVideo hides non-functional browser download menu item');

  const compSrc = read('src/CompositionNode.tsx');
  assert.match(compSrc, /<div className="composition-video">/, 'CompositionNode video container must not block canvas wheel zoom');
  assert.doesNotMatch(compSrc, /composition-video nowheel/);

  const v2Css = read('src-v2/styles/theme-v2.css');
  const darkBlock = v2Css.slice(v2Css.indexOf(':root[data-theme="dark"]'), v2Css.indexOf(':root[data-theme="light"]'));
  const lightBlock = v2Css.slice(v2Css.indexOf(':root[data-theme="light"]'), v2Css.indexOf('/* Base Reset */'));
  assert.match(darkBlock, /color-scheme:\s*dark;/, 'dark theme declares color-scheme: dark for native video overflow menus');
  assert.match(lightBlock, /color-scheme:\s*light;/, 'light theme declares color-scheme: light');
  assert.match(v2Css, /video:fullscreen\s*\{[\s\S]*max-height:\s*none;[\s\S]*object-fit:\s*contain;/, 'fullscreen video overrides 210px card clamp');

  const mainSrc = read('desktop/c6-main.cjs');
  assert.match(mainSrc, /nativeTheme\.themeSource=currentUiTheme;/, 'startup syncs Electron nativeTheme');
  assert.match(mainSrc, /nativeTheme\.themeSource=r\.theme;/, 'ui:theme IPC updates Electron nativeTheme');

  // Verify the exact setPermissionRequestHandler predicate extracted from desktop/c6-main.cjs
  const permLine = mainSrc.split(/\r?\n/).find(l => l.includes('setPermissionRequestHandler('));
  assert.ok(permLine);
  let handler = null;
  const mainWc = { getURL: () => 'canvas://app/index.html' };
  const fakeWin = { isDestroyed: () => false, webContents: mainWc };
  const ctx = {
    nativeTheme: { themeSource: 'system' },
    currentUiTheme: 'dark',
    win: fakeWin,
    session: {
      defaultSession: {
        setPermissionRequestHandler(fn) { handler = fn; },
        webRequest: { onBeforeRequest() {} }
      }
    }
  };
  vm.runInNewContext(permLine, ctx);
  assert.equal(ctx.nativeTheme.themeSource, 'dark');
  const check = (wc, perm) => { let granted = null; handler(wc, perm, v => { granted = v; }); return granted; };
  assert.equal(check(mainWc, 'fullscreen'), true, 'allows fullscreen on main canvas://app/ window');
  assert.equal(check(mainWc, 'media'), false, 'denies camera/mic media');
  assert.equal(check(mainWc, 'notifications'), false, 'denies notifications');
  assert.equal(check(mainWc, 'geolocation'), false, 'denies geolocation');
  assert.equal(check({ getURL: () => 'canvas://app/index.html' }, 'fullscreen'), false, 'denies foreign webContents');
  assert.equal(check({ getURL: () => 'file:///evil.html' }, 'fullscreen'), false, 'denies non-canvas origin');
  fakeWin.isDestroyed = () => true;
  assert.equal(check(mainWc, 'fullscreen'), false, 'denies when main window is destroyed');
});
