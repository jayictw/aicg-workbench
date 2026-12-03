# AICG Workbench V1.2.0

[中文](README.md) · English

**Discounted Seedance API access: contact the developer.**

AICG Workbench lets people and Agents create images and videos together on one canvas through an open local MCP interface. You direct the work and review results visually; an authorized Agent reads the canvas, organizes tasks, edits prompts and settings, and helps stage shots and arrange results and clips. This release supports **Windows x64** and **macOS (Apple Silicon `arm64` + Intel `x64`, unsigned)** with same-machine standard stdio MCP and no Agent brand lock-in; actual connections depend on client compatibility and the access you grant.

## What's New in V1.2.0

- **C7 Sharded SQLite Engine & Lossless Auto-Migration**: Replaced single-blob project JSON with an **18-table normalized SQLite engine (Dirty-Row incremental writes)**, raising single-canvas capacity to **512 MiB** with matching `complete.jsonl` v2 full-library backup/restore and automatic 50-step compaction for 3D Studio history. Existing C6 data directories automatically save a verified C6 backup before atomic migration to C7.
- **512 MiB Local MP4 Import & Session-Scoped MCP Dropoff Box**: `asset.import` and local upload pipelines now accept MP4 videos up to **512 MiB** (images up to **64 MiB**) plus optional `previzMeta`. MCP `upload_chunk` chunk size increases from 6 KiB to **128 KiB**, joined by `canvas_dropoff_info` and `canvas_dropoff_stage` (strict single-filename, no-symlink/hardlink, zero-secret guards) with full-frame decode and offline **Seedance 2.5 V2V pre-check** diagnostics.
- **One-Click "Extract Frame 0" on Video Nodes**: Video asset and video generation cards now feature **Extract Frame 0** (backed by MCP `media.extract_first_frame`), deterministically invoking local `ffmpeg` to extract frame 0 PNG into an adjacent image card with `originLinks` provenance, full idempotency, and revision conflict protection.
- **Official `aicg-blender-previz` Skill & Optional Blender Detection**: Added standardized [skills/aicg-blender-previz/SKILL.md](skills/aicg-blender-previz/SKILL.md) and headless template `templates/previz_render.py` (default `clay` + `720p` `1280×720` @ `24fps`, 4 visual modes & `480p` preset), plus bilingual guides ([English](docs/BLENDER-PREVIZ-GUIDE.en.md) · [中文](docs/BLENDER-PREVIZ-GUIDE.zh-CN.md)) and a strictly read-only, non-blocking Blender detection card with one-click previz prompt copy in Settings & AI Assistant Hub. Blender is 100% optional.
- **HomeView UX Polish**: Restored full brightness on the `+ Create Project` button when the input is empty (auto-focusing on empty submit) and added a highlighted dashed **"+ Create Project"** quick-create card directly in the project grid, maintaining 100% zh-CN/English bilingual parity.

> Includes all **V1.1.0** features: Dark LibTV / Light Lovart dual-theme UI v2, full Simplified Chinese / English live switching, LibTV floating bottom dock with bidirectional canvas wire sync, redesigned 3D Studio v2, automatic overseas proxy routing, and 600s MCP generation timeout guards.

## Install and start

### Windows (x64)
1. Download the Windows x64 package and `SHA256SUMS.txt` from GitHub Releases. Verify SHA-256 and extract the archive.
2. Follow `START-HERE.zh-CN.md` in the package. Use separate directories for the program and project data. Keep your existing projects; existing C6 libraries auto-backup and migrate cleanly to C7 on first open.
3. Run `START-AICG.cmd`. Click **+ Create Project** on the home screen, drop in an image or local MP4 (try **Extract Frame 0**), configure a task, and save.
4. See `DEPENDENCIES.md` for optional media tools. Video probing, frame-0 extraction, decoding, and merging use separately installed FFmpeg and ffprobe. Python may be needed for legacy media validation. For AI-driven 3D camera previz, optionally install open-source Blender per `BLENDER-PREVIZ-GUIDE.en.md`. The package does not download tools or models.

### macOS (Apple Silicon `arm64` / Intel `x64` · Unsigned Open-Source Build)
1. Download the ZIP matching your Mac architecture and `SHA256SUMS.txt` from GitHub Releases:
   - **Apple Silicon (M1–M4)**: `AICG-Workbench-1.2.0-macOS-arm64-user-native-unsigned-test.zip`
   - **Intel Mac**: `AICG-Workbench-1.2.0-macOS-x64-user-native-unsigned-test.zip`
2. Verify integrity (`shasum -a 256 -c SHA256SUMS.txt`), extract, and move `AICG Workbench.app` to `/Applications` **before first launch**. User data is stored separately in `~/Library/Application Support/AICG Workbench`.
3. **Unsigned Gatekeeper first run**: Because this open-source build is not signed or notarized with an Apple Developer ID, clear quarantine on this app only (without disabling SIP), or allow it via **System Settings → Privacy & Security → Open Anyway**:
   ```sh
   xattr -dr com.apple.quarantine "/Applications/AICG Workbench.app"
   open "/Applications/AICG Workbench.app"
   ```
4. See [docs/START-HERE.macos-user-native.md](docs/START-HERE.macos-user-native.md) for FFmpeg/ffprobe registration and macOS `Cmd` shortcut details.

## What you can do

- Edit prompts, pick models, and adjust model-aware aspect ratios, durations, and resolution tiers in the floating bottom composer dock. Extract frame 0 PNG from any verified video card with one click. Toggle dark/light themes from the top bar and switch between Simplified Chinese and English in Settings.
- Use adapted image and video models (Google Gemini, BytePlus Seedance/Seedream, Alibaba Wan 3.0, xAI Grok Imagine, MiniMax H3/Hailuo, Kling 3.0, Runway Gen-4.5/Turbo, BFL FLUX 2/3, OpenAI Image). Video modes include text, first frame, first and last frames, multiple references, and a reference video; available operations and settings depend on the model, account, and official API.
- Connect to AUTOMATIC1111 Stable Diffusion WebUI v1.10.1 at a local unauthenticated `http://127.0.0.1` address, or experimental local Ollama (`v0.15.0`) image generation on Apple Silicon macOS (single-image text-to-image only; no reference images or video). Save settings for unknown protocols as drafts.
- Stage up to 4 mannequins (15-joint poses, positions, and cast order) and up to 8 built-in 3D product props (`box`/`cylinder`/`sphere` with non-uniform scale, marker colors, and pinned canvas reference images) in the built-in 3D Studio v2, adjust camera framing (target, aspect ratio, and focal length), single key spotlight/ambient light, and solid-color backdrop/ground, and export local reference PNGs back to the canvas; for complex geometry and dynamic camera moves, pair with optional local Blender to render whitebox previz MP4 clips through the session dropoff box. Order and strictly join compatible video clips while preserving their audio tracks.
- Grant and revoke Agent access to a project or library in Settings → AI Assistant (Agent & MCP connections), check optional Blender status, and copy ready-to-use previz instructions. Use a standard stdio MCP client on the same computer; see `MCP-CLIENT-GUIDE.zh-CN.md`, `AGENT-GUIDE.zh-CN.md`, and `BLENDER-PREVIZ-GUIDE.en.md`.

## Open MCP: people and Agents working on one canvas

AICG does more than ask an Agent to write a prompt. Its local **stdio MCP** interface lets an authorized Agent read the current workbench and make changes through the workbench's own operations. You keep using the visual interface; the Agent works with the same tasks, media, model settings, and results rather than a separate plan disconnected from your canvas.

**There is no Codex-only or other brand lock-in.** Clients that can run a local stdio MCP program on the same machine can configure the bundled native MCP entry (Windows bundles `AICG-MCP.exe`; macOS uses the built-in Electron native stdio bridge). This does not mean every Agent has been tested. A cloud-only connector that cannot launch a local program cannot connect directly to this release.

### Implemented collaboration interfaces

These are implemented interface capabilities, not a promise of end-to-end verification for every client or model. Available operations still depend on the granted access, current project, model capabilities, and media state.

| Your goal | How an Agent can help |
| --- | --- |
| Understand the project | Query workbench status; list, create, and open authorized projects; read applied canvas, task, and media state, with paged access to longer fields. |
| Organize tasks | Edit prompts, text, node positions, connections, and selected inputs. Discover the task's actual available models and settings before updating it. Undo supported canvas edits. |
| Inspect and import media | Read validated media information, PNG previews, or paged original bytes; upload chunks up to 128 KiB or stage large images (≤ 64 MiB) and MP4 clips (≤ 512 MiB) via the session-scoped dropoff box (`canvas_dropoff_info` / `canvas_dropoff_stage`) with instant Seedance 2.5 V2V pre-check; call `media.extract_first_frame` for frame 0 PNGs. Importing into the workbench is not uploading to a generation service. |
| Prepare generation | Preview the applied model, prompt, parameters, and inputs; request generation for your local confirmation. Inspect original task history, recover downloads, or stop waiting without automatically resubmitting an unknown outcome. |
| Set up a scene & 3D previz | Adjust up to 4 mannequins (poses, 15 joints, positions, and cast order), up to 8 built-in 3D product props (`box`/`cylinder`/`sphere`, non-uniform scale, and pinned `materialRef`), single key spotlight + ambient light (`lighting.set`), solid-color backdrop & ground (`backdrop.set`), and camera framing (`target`/`ratio`/focal length) with conditional undo and local reference PNG rendering (no multi-light rigs, light color temp, or GLB/HDR import via MCP); or follow `skills/aicg-blender-previz/SKILL.md` with optional local Blender to render dynamic whitebox MP4 clips into the canvas. |
| Organize results and clips | Inspect and accept a specific result version, order video tasks, and strictly join compatible existing clips with their audio. Media operations require the relevant external tools. |
| Save and configure | Save, back up, or restore a new copy within the granted scope (C7 sharded SQLite + `complete.jsonl` v2); manage non-secret model connection settings. Whole-library operations require library-wide authority; a project-scoped connection cannot silently save the whole library. |

Declared entry points span 57 tools including `aicg_workbench_status`, `canvas_context_read`, `canvas_context_execute`, `canvas_context_undo`, `canvas_task_models`, `canvas_workbench_catalog`, `canvas_dropoff_info`, `canvas_dropoff_stage`, and studio/strict-merge tools. `canvas_workbench_catalog` lists full action operations including `media.extract_first_frame`; Agents should query actual state and capabilities instead of guessing project IDs, media versions, or parameters.

### Practical ways to work together

These examples illustrate usage, not completed tests of every client:

- **You direct; the Agent organizes:** “Read the canvas and make these three video prompts consistent in style. Keep their existing media and models. Do not generate yet.” Review the changes on the canvas and undo them if needed.
- **You request 3D motion previz:** “Call `canvas_dropoff_info` for our session dropoff folder, render a 5s 24fps clay 720p camera-blocking MP4 and frame-0 PNG via local Blender per `skills/aicg-blender-previz/SKILL.md`, run `canvas_dropoff_stage`, and import them into the canvas.”
- **You select inputs; the Agent prepares:** “Prepare this video task using my selected frames or previz clip. Check that the model supports them, then show a preview.” You still review and approve any real generation locally.
- **You review the shot; the Agent stages it:** “Place the selected character at front-left in a holding pose, add a `0.08×0.16×0.05` cylinder perfume prop pinned to the product reference image, switch to `3:4` framing with a side key light and dark-gray backdrop, and render a reference PNG for review.” This is a local 3D Studio operation (`lighting.set`, `backdrop.set`, `prop.*`, `camera.set`, and conditional undo), not an automatic provider generation request.
- **You choose the cut; the Agent checks the clips:** “Arrange the finished clips in this order and check whether they can be joined directly. Tell me if they are incompatible.” Strict joining does not silently become transcoding, music editing, or regeneration.

### Connect your client

1. Install and open the workbench, then go to **Settings → AI Assistant (Agent & MCP connections)**.
2. Create a separate connection for your chosen client. Select read-only, undoable editing, or full workbench access, limited to the current project or library. On-demand launch is a separate option.
3. Copy the generated configuration into your client's local stdio MCP settings. `command` points to this installation's MCP entry (`AICG-MCP.exe` on Windows); `args` contains `--stdio --connection` and its connection ID; `cwd` is the installation directory. Use the generated values, not someone else's paths or ID.
4. Start by querying workbench status and reading a test project. For editing, try changing a test prompt and undoing it first.
5. Revoke the connection in the workbench when finished. Do not publish its configuration or share it with an untrusted client.

The connection does not require bundled Codex, Node.js, or PowerShell 7. An Agent cannot read plaintext keys, grant itself a connection, or approve paid generation for you. Enter keys in the local credential dialog. These permissions cannot protect against malware running as the same OS user, so connect only trusted clients.

See [the client setup guide](docs/MCP-CLIENT-GUIDE.zh-CN.md), [tools, access scopes, and examples](docs/AGENT-GUIDE.zh-CN.md), and the [Blender 3D Previz Guide](docs/BLENDER-PREVIZ-GUIDE.en.md). Historical client results in those guides do not establish that every client was retested against this package.

### What has actually been verified

- **V1.2.0 Windows package:** passed C7 18-table SQLite migration & 260 MiB SQLite capacity tests, 512 MiB MP4 import & `canvas_dropoff_info/stage` + 128 KiB chunk + offline Seedance 2.5 V2V pre-check suites, real `ffmpeg` frame-0 PNG extraction & idempotency checks, read-only Blender detection tests, UI v2 contracts, clean-directory `INSTALL.ps1 -Action Install / Verify` full manifest checks, and native MCP bridge hash pins.
- **V1.2.0 macOS dual-arch packages (`arm64` + `x64`):** passed full unit suites, native `flock` addon compilation, real macOS 15 Electron UI v2 smoke (dual-theme switch, LibTvDock, language switch, `Cmd+Z`/`Cmd+Shift+Z`), macOS Keychain vault rotation, local stdio MCP discovery/edit/undo/reconnect/cold-launch/revoke checks, and packaged first-run / AppKit normal-quit / reopen verification on GitHub-hosted `macos-15` and `macos-15-intel` runners.
- **Earlier installation:** V1.0 verified a Windows native stdio test harness (protocol `2025-06-18`) and real Codex CLI synthetic edit/read-back/undo regression; full multi-client retests were not repeated for V1.2.0.
- **Not yet verified:** branded client matrix (including Claude Code), full live paid-provider stress tests, code signing/notarization (both Windows and macOS packages are unsigned), and physical Mac Finder/Gatekeeper acceptance.
- **Transport boundary:** this release supports same-machine Windows and macOS local stdio MCP, not remote HTTPS MCP.

## Generation and fees

Configure your own generation service account. Enter keys in the local dialog (encrypted via Windows DPAPI or macOS Keychain). Check the model, recipient, files, and possible charges before approving generation or uploads in the workbench. Pricing, quotas, and service availability depend on your account. If a submission result is unknown, check the original task before sending another one.

## Verification

V1.2.0 passed TypeScript typechecking, Vite production builds, automated regression suites (`c7-repository-migration`, `c7-large-canvas-budget`, `v12-dropoff-video-mcp`, `v12-extract-first-frame`, `v12-blender-detect`, `ui-v2-contracts`, `audit-fixes-20261129`, `bugfix-regression-20261128`, `legacy-consent-redaction`, `darwin-platform`, `darwin-runtime-contract`, `darwin-first-run`, `ollama-image-contract`, `task-settings`, `sd-webui-local`, etc.), zero-leak redaction scans, clean-directory Windows `INSTALL.ps1` verification, and macOS `arm64` + `x64` native/Electron/packaged first-run verification. Live paid-provider stress testing, real local model generation, code signing, and multi-machine physical matrices remain unverified.

## License

Project-owned code is licensed under MIT. Copyright © 2026 Jay C. Third-party components retain their own licenses.

[MIT](LICENSE) · [Third-party notices](THIRD-PARTY-NOTICES.md) · [Build from source](BUILDING.en.md)
