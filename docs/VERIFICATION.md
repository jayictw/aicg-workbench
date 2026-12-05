# Verification

What has been tested for **v1.2.2** (2026-12-05), and what has not. "Implemented" and "verified end-to-end with a real paid provider" are different things; results below apply only to the stated builds and environments.

## Build and static checks

- TypeScript `tsc --noEmit`: 0 errors.
- Vite 7 production build: passes (`npm run build`, which also compiles `studio-domain` and `workbench-domain`).
- Sanitized public source: zero-leak scan of 979 text files (980 total source files; no private endpoint IDs, local user paths or keys).

## Automated regression

- **Public repository:** `npm test` — 162 passed, 1 optional local-decode test skipped; packaging contract tests `test-portable-package.py` 8/8.
- **macOS CI** (GitHub Actions Run `47468774750`, `macos-15` arm64 and `macos-15-intel` x64): 163 tests (161 passed, 2 skipped, 0 failed) plus 10/10 native / packaging / first-run tests on both architectures.
- `npm test` in the public repository runs: `connection-drafts`, `p3-09-locale`, `p3-09-ui`, `sd-webui-local`, `task-draft-store`, `task-settings`, `audit-fixes-20261129`, `ui-v2-contracts`, `legacy-consent-redaction`, `darwin-platform`, `darwin-first-run`, `ollama-image-contract`, `bugfix-regression-20261128`, `c7-repository-migration`, `c7-large-canvas-budget`, `v12-dropoff-video-mcp`, `v12-extract-first-frame`, `v12-blender-detect`, `setup-center-v2`, `bugfix-wave1a/1b/2/3-20261203` and `v122-canvas-polish`, `v122-agent-hud-enter`, `v122-pending-generation`, `v122-generation-confirm`, `v122-native-message`, `v122-mcp-tempid-wiring`. macOS native tests additionally include `darwin-native-bootstrap` and `darwin-runtime-contract`.

## Packages

- **Windows x64:** fresh-folder `INSTALL.ps1 -Action Install` followed by `UNINSTALL.ps1 -Action Verify` — all 6,471 installed files hash-verified; 4,341 text files leak-scanned with 0 hits.
- **macOS arm64 + x64:** real Electron UI v2 smoke (dual theme, bottom dock, Settings Center `zh-CN → en` with zero-CJK chrome assertions, single main-process dual-theme `GenerationConfirmWindow` English DOM & detail zero-CJK assertion with cancel-on-close, `Cmd+Z` / `Cmd+Shift+Z`), Keychain credential save/reopen rotation, local stdio MCP discovery / edit / undo / reconnect / wrong-project and revoked-connection rejection, packaged first launch / AppKit quit / reopen. All with 0 paid provider calls.

## MCP clients

- v1.0: Windows native stdio harness (protocol `2025-06-18`) and real Codex CLI synthetic edit / read-back / undo.
- v1.1–v1.2.2: automated stdio MCP harness on macOS CI (see Packages); Windows native MCP bridge hash pins verified in the installer. Branded clients were not re-run for every release.

## Not yet verified

- Full matrix of branded MCP clients (including Claude Code).
- Live paid-provider end-to-end and stress tests; real local Stable Diffusion / Ollama generation.
- Code signing and notarization — Windows and macOS packages are unsigned.
- Clean multi-machine Windows 10/11 matrix; physical Mac Finder / Gatekeeper acceptance.
- Remote HTTPS MCP is out of scope: this release supports same-machine stdio only.

---

## 中文摘要

v1.2.2 已通过：TypeScript 类型检查与 Vite 生产构建；脱敏公开库 `npm test` 162 项通过（1 项可选本地解码跳过）与打包契约 8/8；macOS 双架构 CI（Run `47468774750`）163 项（161 通过 / 2 跳过 / 0 失败）及 10/10 原生、打包与首启测试（含主进程双主题生成确认窗英文零中文残留实测）；Windows 全新目录安装后 6,471 个文件哈希校验，以及公开源码与安装包零敏感信息泄漏扫描。

尚未验证：各品牌 MCP 客户端全矩阵（含 Claude Code）、真实付费服务商端到端与压测、真实本机 SD / Ollama 生图、代码签名与公证、干净多机 Windows 10/11 矩阵及实体 Mac Gatekeeper 交互。本版只支持同机 stdio MCP，不提供远程 HTTPS MCP。
