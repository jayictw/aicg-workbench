# AICG Workbench V1.1.0

[中文](README.md) · English

**Discounted Seedance API access: contact the developer.**

AICG Workbench lets people and Agents create images and videos together on one canvas through an open local MCP interface. You direct the work and review results visually; an authorized Agent reads the canvas, organizes tasks, edits prompts and settings, and helps stage shots and arrange results and clips. This release supports **Windows x64** and **macOS (Apple Silicon `arm64` + Intel `x64`, unsigned)** with same-machine standard stdio MCP and no Agent brand lock-in; actual connections depend on client compatibility and the access you grant.

## What's New in V1.1.0

- **Redesigned Dual-Theme UI v2**: One-click switch in the top bar between **Theme A (LibTV minimal dark frosted glass)** and **Theme B (Lovart minimal light studio)**, paired with a unified single-row Windows titlebar/toolbar seamlessly aligned with native window controls.
- **LibTV-Style Floating Bottom Composer Dock**: Selecting a task card no longer stretches the card downward. Edit prompts directly, manage visual reference thumbnails, pick model-aware aspect ratios, durations, and resolutions, see anti-mischarge warnings, and enjoy **real-time bidirectional canvas wire sync** (picking an image draws the wire; removing a thumbnail disconnects the edge immediately, undoable with `Ctrl+Z`).
- **Redesigned 3D Studio v2**: Full dual-theme UI, top quick manipulator controls (Subject / Camera / Light & Move / Rotate / Joint Pose), dual WebGL viewports, 3-tab right inspector (Subject & Pose / Camera & Framing / Lighting & Backdrop), and instant zero-delay reopen after pose adjustments.
- **30-Second Setup Center & AI Assistant Hub**: Brand-card model onboarding with local encrypted key vault, one-click local AI assistant authorization, and a clean proposal approval hub that retains all human confirmation gates.
- **Complete Bilingual Interface (Simplified Chinese / English)**: Every UI v2 view (Home, Top Bar, Canvas Cards, LibTV Floating Composer Dock, 3D Studio v2, Settings Center, AI Assistant Hub, and modal feedback) switches live between Simplified Chinese and English under **Settings → Appearance & General**, backed by automated zero-CJK-leak regression tests while keeping user project names, prompts, and file names untouched.
- **Core Reliability & Protocol Updates**: Automatic local HTTP/HTTPS proxy routing across all overseas providers, 600s MCP generation submit/recover timeouts, canvas card click-selection stability before first drag, Runway image-to-video `672:1584` vertical ultrawide ratio support, and free-form ratio/resolution controls for non-enum models such as MiniMax H3 Image.

## Install and start

### Windows (x64)
1. Download the Windows x64 package and `SHA256SUMS.txt` from GitHub Releases. Verify SHA-256 and extract the archive.
2. Follow `START-HERE.zh-CN.md` in the package. Use separate directories for the program and project data. Keep your existing projects.
3. Run `START-AICG.cmd`. Start a test project, import a test image, set up a task, and save.
4. See `DEPENDENCIES.md` for the optional media tools. Video probing, decoding, and merging use FFmpeg and ffprobe installed separately. Python may be needed for legacy media validation. The package does not download tools or models.

### macOS (Apple Silicon `arm64` / Intel `x64` · Unsigned Open-Source Build)
1. Download the ZIP matching your Mac architecture and `SHA256SUMS.txt` from GitHub Releases:
   - **Apple Silicon (M1–M4)**: `AICG-Workbench-1.1.0-macOS-arm64-user-native-unsigned-test.zip`
   - **Intel Mac**: `AICG-Workbench-1.1.0-macOS-x64-user-native-unsigned-test.zip`
2. Verify integrity (`shasum -a 256 -c SHA256SUMS.txt`), extract, and move `AICG Workbench.app` to `/Applications` **before first launch**. User data is stored separately in `~/Library/Application Support/AICG Workbench`.
3. **Unsigned Gatekeeper first run**: Because this open-source build is not signed or notarized with an Apple Developer ID, clear quarantine on this app only (without disabling SIP), or allow it via **System Settings → Privacy & Security → Open Anyway**:
   ```sh
   xattr -dr com.apple.quarantine "/Applications/AICG Workbench.app"
   open "/Applications/AICG Workbench.app"
   ```
4. See [docs/START-HERE.macos-user-native.md](docs/START-HERE.macos-user-native.md) for FFmpeg/ffprobe registration and macOS `Cmd` shortcut details.

## What you can do

- Edit prompts, pick models, and adjust model-aware aspect ratios, durations, and resolution tiers in the floating bottom composer dock. Inspect sources, versions, and history on demand. Toggle dark/light themes from the top bar and switch between Simplified Chinese and English in Settings.
- Use adapted image and video models (Google Gemini, BytePlus Seedance/Seedream, Alibaba Wan 3.0, xAI Grok Imagine, MiniMax H3/Hailuo, Kling 3.0, Runway Gen-4.5/Turbo, BFL FLUX 2/3, OpenAI Image). Video modes include text, first frame, first and last frames, multiple references, and a reference video; available operations and settings depend on the model, account, and official API.
- Connect to AUTOMATIC1111 Stable Diffusion WebUI v1.10.1 at a local unauthenticated `http://127.0.0.1` address. You can list models and request one PNG from text. This connection does not support image references or video. Save settings for unknown protocols as drafts. Ollama and LM Studio are not executable connections in this release.
- Stage up to four mannequins in the redesigned 3D Studio v2 using poses, cameras, and lighting, then send a local reference image back to the canvas. Order and join compatible video clips while preserving their audio tracks.
- Grant and revoke Agent access to a project or library in Settings → AI Assistant (Agent & MCP connections). Use a standard stdio MCP client on the same Windows computer. See `MCP-CLIENT-GUIDE.zh-CN.md` for setup and `AGENT-GUIDE.zh-CN.md` for tools, scopes, and examples. Start by reading status, changing a synthetic prompt, and undoing the edit.

## Open MCP: people and Agents working on one canvas

AICG does more than ask an Agent to write a prompt. Its local **stdio MCP** interface lets an authorized Agent read the current workbench and make changes through the workbench's own operations. You keep using the visual interface; the Agent works with the same tasks, media, model settings, and results rather than a separate plan disconnected from your canvas.

**There is no Codex-only or other brand lock-in.** Clients that can run a local stdio MCP program on the same Windows computer can configure the bundled `AICG-MCP.exe`. This does not mean every Agent has been tested. A cloud-only connector that cannot launch a local program cannot connect directly to this release.

### Implemented collaboration interfaces

These are implemented interface capabilities, not a promise of end-to-end verification for every client or model. Available operations still depend on the granted access, current project, model capabilities, and media state.

| Your goal | How an Agent can help |
| --- | --- |
| Understand the project | Query workbench status; list, create, and open authorized projects; read applied canvas, task, and media state, with paged access to longer fields. |
| Organize tasks | Edit prompts, text, node positions, connections, and selected inputs. Discover the task's actual available models and settings before updating it. Undo supported canvas edits. |
| Inspect and import media | Read validated media information, PNG previews, or paged original bytes. Ask you to choose local files or import explicitly requested inputs. Importing into the workbench is not uploading to a generation service. |
| Prepare generation | Preview the applied model, prompt, parameters, and inputs; request generation for your local confirmation. Inspect original task history, recover downloads, or stop waiting without automatically resubmitting an unknown outcome. |
| Set up a scene | Adjust poses, positions, joints, cameras, and lights for up to four mannequins; render a local reference image; read or save poses. |
| Organize results and clips | Inspect and accept a specific result version, order video tasks, and strictly join compatible existing clips with their audio. Media operations require the relevant external tools. |
| Save and configure | Save, back up, or restore a new copy within the granted scope; manage non-secret model connection settings. Whole-library operations require library-wide authority; a project-scoped connection cannot silently save the whole library. |

Entry points include `aicg_workbench_status`, `canvas_context_read`, `canvas_context_execute`, `canvas_context_undo`, `canvas_task_models`, `canvas_workbench_catalog`, and studio/strict-merge tools. Agents can query the current operation catalog and should read actual state and capabilities instead of guessing project IDs, media versions, or parameters.

### Practical ways to work together

These examples illustrate usage, not completed tests of every client:

- **You direct; the Agent organizes:** “Read the canvas and make these three video prompts consistent in style. Keep their existing media and models. Do not generate yet.” Review the changes on the canvas and undo them if needed.
- **You select inputs; the Agent prepares:** “Prepare this video task using my selected first and last frames. Check that the model supports them, then show a preview.” You still review and approve any real generation locally.
- **You review the shot; the Agent stages it:** “Move the selected character to the front left, adjust the camera, and render a reference image for review.” This is a local studio reference operation, not an automatic provider generation request.
- **You choose the cut; the Agent checks the clips:** “Arrange the finished clips in this order and check whether they can be joined directly. Tell me if they are incompatible.” Strict joining does not silently become transcoding, music editing, or regeneration.

### Connect your client

1. Install and open the workbench, then go to **Settings → AI Assistant (Agent & MCP connections)**.
2. Create a separate connection for your chosen client. Select read-only, undoable editing, or full workbench access, limited to the current project or library. On-demand launch is a separate option.
3. Copy the generated configuration into your client's local stdio MCP settings. `command` points to this installation's `AICG-MCP.exe`; `args` contains `--stdio --connection` and its connection ID; `cwd` is the installation directory. Use the generated values, not someone else's paths or ID.
4. Start by querying workbench status and reading a test project. For editing, try changing a test prompt and undoing it first.
5. Revoke the connection in the workbench when finished. Do not publish its configuration or share it with an untrusted client.

The connection does not require bundled Codex, Node.js, or PowerShell 7. An Agent cannot read plaintext keys, grant itself a connection, or approve paid generation for you. Enter keys in the local credential dialog. These permissions cannot protect against malware running as the same Windows user, so connect only trusted clients.

See the [client setup guide](docs/MCP-CLIENT-GUIDE.zh-CN.md) and [tools, access scopes, and examples](docs/AGENT-GUIDE.zh-CN.md), currently in Chinese. Historical client results in those guides do not establish that every client was retested against this package.

### What has actually been verified

- **V1.1.0 Windows package:** passed clean-directory `INSTALL.ps1 -Action Install / Verify` full manifest checks, native MCP bridge hash pins (`AICG-MCP.exe`, `c6-main.cjs`, `connect-native-codex.cjs`), and 600s `generation.submit/recover` timeout + cancellation tests.
- **V1.1.0 macOS dual-arch packages (`arm64` + `x64`):** passed full 104-test suites, native `flock` addon compilation, real macOS 15 Electron UI v2 smoke (dual-theme switch, LibTvDock, language switch, `Cmd+Z`/`Cmd+Shift+Z`), macOS Keychain vault rotation, local stdio MCP discovery/edit/undo/reconnect/cold-launch/revoke checks, and packaged first-run / AppKit normal-quit / reopen verification on GitHub-hosted `macos-15` and `macos-15-intel` runners.
- **Earlier installation:** V1.0 verified a Windows native stdio test harness (31 tools, protocol `2025-06-18`) and real Codex CLI synthetic edit/read-back/undo regression; full multi-client retests were not repeated for V1.1.0.
- **Not yet verified:** branded client matrix (including Claude Code), full live paid-provider stress tests, code signing/notarization (both Windows and macOS packages are unsigned), and physical Mac Finder/Gatekeeper acceptance.
- **Transport boundary:** this release supports same-machine Windows and macOS local stdio MCP, not remote HTTPS MCP.

## Generation and fees

Configure your own generation service account. Enter keys in the local dialog (encrypted via Windows DPAPI or macOS Keychain). Check the model, recipient, files, and possible charges before approving generation or uploads in the workbench. Pricing, quotas, and service availability depend on your account. If a submission result is unknown, check the original task before sending another one.

## Verification

V1.1.0 passed TypeScript typechecking, Vite production builds, automated regression suites (`ui-v2-contracts`, `audit-fixes-20261129`, `bugfix-regression-20261128`, `legacy-consent-redaction`, `darwin-platform`, `darwin-runtime-contract`, `darwin-first-run`, `ollama-image-contract`, `task-settings`, `sd-webui-local`, etc.), zero-leak redaction scans, clean-directory Windows `INSTALL.ps1` verification, and macOS `arm64` + `x64` native/Electron/packaged first-run verification. Live paid-provider stress testing, real local model generation, code signing, and multi-machine physical matrices remain unverified.

## License

Project-owned code is licensed under MIT. Copyright © 2026 Jay C. Third-party components retain their own licenses.

[MIT](LICENSE) · [Third-party notices](THIRD-PARTY-NOTICES.md) · [Build from source](BUILDING.en.md)
